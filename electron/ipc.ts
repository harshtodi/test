/**
 * Main-process side of the preload bridge: native dialogs, file I/O and the
 * per-window "unsaved changes" flag.
 */
import { BrowserWindow, app, dialog, ipcMain } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import { mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  OPEN_DIALOG_FILTERS,
  createNewFolder,
  readOpenedFiles,
  sanitizeFileName,
  sanitizeFolderName,
  saveExtension,
  saveFilter,
  withExtension,
} from './files';
import type { FileOpener } from './opener';
import { readPrefs, writePrefs } from './prefs';
import { IPC } from './types';
import type { OpenedFile, SaveResult } from './types';

/** webContents ids whose document has unsaved changes. */
const dirty = new Set<number>();

export function isWindowDirty(win: BrowserWindow): boolean {
  return !win.isDestroyed() && dirty.has(win.webContents.id);
}

export function clearDirty(win: BrowserWindow): void {
  if (!win.isDestroyed()) dirty.delete(win.webContents.id);
}

function defaultDirectory(): string {
  // preferences.json is user-editable: only trust a string naming an existing directory.
  const last = readPrefs().lastDir;
  if (typeof last === 'string' && last && isDirectory(last)) return last;
  try {
    return app.getPath('documents');
  } catch {
    return app.getPath('home');
  }
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Only the main frame of a page we loaded ourselves may drive the bridge.
 * (Electron's recommended check; see "Validate the sender of all IPC messages".)
 */
type TrustedUrlPredicate = (url: string) => boolean;
let isTrustedUrl: TrustedUrlPredicate = () => false;

function isTrustedSender(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const frame = event.senderFrame;
  if (!frame || frame.parent !== null) return false;
  return isTrustedUrl(frame.url);
}

function rejectUntrusted(event: IpcMainInvokeEvent, channel: string): void {
  if (!isTrustedSender(event)) {
    console.warn(`[ipc] rejected ${channel} from ${event.senderFrame?.url ?? 'unknown frame'}`);
    throw new Error(`Untrusted sender for ${channel}`);
  }
}

function rememberDirectory(file: string): void {
  writePrefs({ lastDir: path.dirname(file) });
}

function windowOf(event: IpcMainInvokeEvent | IpcMainEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

async function handleOpenFiles(event: IpcMainInvokeEvent): Promise<OpenedFile[] | null> {
  rejectUntrusted(event, IPC.openFiles);
  const win = windowOf(event);
  const options = {
    title: 'Open files',
    defaultPath: defaultDirectory(),
    properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
    filters: [...OPEN_DIALOG_FILTERS],
  };
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) return null;
  const first = result.filePaths[0];
  if (first) rememberDirectory(first);
  const { files, failures } = await readOpenedFiles(result.filePaths);
  if (failures.length) {
    const box = {
      type: 'error' as const,
      title: 'Could not open files',
      message: failures.length === 1 ? 'One file could not be read.' : `${failures.length} files could not be read.`,
      detail: failures.join('\n'),
    };
    void (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box));
  }
  return files;
}

async function confirmReplace(win: BrowserWindow | null, file: string): Promise<boolean> {
  const box = {
    type: 'warning' as const,
    title: 'Replace file?',
    message: `"${path.basename(file)}" already exists. Do you want to replace it?`,
    buttons: ['Replace', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const { response } = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box);
  return response === 0;
}

async function handleSaveFile(event: IpcMainInvokeEvent, bytes: unknown, suggestedName: unknown): Promise<SaveResult> {
  rejectUntrusted(event, IPC.saveFile);
  if (!(bytes instanceof Uint8Array)) throw new TypeError('saveFile expects a Uint8Array');
  if (bytes.byteLength === 0) throw new TypeError('saveFile refuses to write an empty file');
  const win = windowOf(event);
  const fileName = sanitizeFileName(suggestedName);
  const ext = saveExtension(fileName);
  const options = {
    title: ext === '.pdf' ? 'Save PDF' : 'Save image',
    defaultPath: path.join(defaultDirectory(), fileName),
    filters: [saveFilter(ext)],
    properties: ['createDirectory', 'showOverwriteConfirmation'] as Array<'createDirectory' | 'showOverwriteConfirmation'>,
  };
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { saved: false };
  const filePath = withExtension(result.filePath, ext);
  // The dialog asked about the name as typed; with the extension added (GTK
  // leaves that to us) it may be another file's.
  if (filePath !== result.filePath && fs.existsSync(filePath) && !(await confirmReplace(win, filePath))) return { saved: false };
  await mkdir(path.dirname(filePath), { recursive: true });
  // Write a sibling and rename it over the target: writeFile truncates first,
  // so a failed write (disk full, drive unplugged) would otherwise destroy the
  // PDF the user is saving over. rename replaces atomically on POSIX and with
  // MOVEFILE_REPLACE_EXISTING on Windows; on failure the old file is untouched.
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, filePath);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  rememberDirectory(filePath);
  return { saved: true, location: filePath };
}

/**
 * Image export into a folder, one per window. The renderer only ever names
 * files inside a folder that the user picked and we created, so it cannot
 * overwrite or remove anything that was there before.
 */
const imageFolders = new Map<number, { folder: string; written: string[] }>();

/**
 * The page exporting into a folder is gone (window closed, reloaded): remove
 * the half-finished set. Synchronous, because the app may be about to quit.
 */
export function discardImageFolder(webContentsId: number): void {
  const target = imageFolders.get(webContentsId);
  if (!target) return;
  imageFolders.delete(webContentsId);
  try {
    for (const file of target.written) fs.rmSync(file, { force: true });
    fs.rmdirSync(target.folder);
  } catch (err) {
    console.warn(`[ipc] could not remove ${target.folder}: ${(err as Error).message}`);
  }
}

async function handleBeginImageFolder(event: IpcMainInvokeEvent, name: unknown): Promise<string | null> {
  rejectUntrusted(event, IPC.beginImageFolder);
  const win = windowOf(event);
  const options = {
    title: 'Choose where to save the images',
    buttonLabel: 'Save here',
    defaultPath: defaultDirectory(),
    properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
  };
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  const parent = result.filePaths[0];
  if (result.canceled || !parent) return null;
  const folder = await createNewFolder(parent, sanitizeFolderName(name));
  imageFolders.set(event.sender.id, { folder, written: [] });
  rememberDirectory(folder);
  return folder;
}

async function handleWriteImage(event: IpcMainInvokeEvent, name: unknown, bytes: unknown): Promise<void> {
  rejectUntrusted(event, IPC.writeImage);
  const target = imageFolders.get(event.sender.id);
  if (!target) throw new Error('No image folder is open');
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new TypeError('writeImage expects image bytes');
  const fileName = sanitizeFileName(name);
  if (saveExtension(fileName) === '.pdf') throw new TypeError('writeImage only writes PNG and JPEG files');
  const file = path.join(target.folder, fileName);
  target.written.push(file);
  await writeFile(file, bytes);
}

async function handleEndImageFolder(event: IpcMainInvokeEvent, keep: unknown): Promise<void> {
  rejectUntrusted(event, IPC.endImageFolder);
  const id = event.sender.id; // not readable any more if the window closes meanwhile
  const target = imageFolders.get(id);
  if (!target) return;
  try {
    if (keep === true) return;
    for (const file of target.written) await rm(file, { force: true });
    // Not recursive: if anything else was put in the folder meanwhile, it stays.
    await rmdir(target.folder).catch(() => undefined);
  } finally {
    // Only now: if the window closes during the cleanup, discardImageFolder finishes it.
    if (imageFolders.get(id) === target) imageFolders.delete(id);
  }
}

/**
 * Register every IPC handler. Call once, after app ready. `trustedUrl` says
 * which page URLs may talk to us (the app:// origin, or the dev server).
 */
export function registerIpc(opener: FileOpener, trustedUrl: TrustedUrlPredicate): void {
  isTrustedUrl = trustedUrl;
  ipcMain.handle(IPC.openFiles, handleOpenFiles);
  ipcMain.handle(IPC.saveFile, handleSaveFile);
  ipcMain.handle(IPC.beginImageFolder, handleBeginImageFolder);
  ipcMain.handle(IPC.writeImage, handleWriteImage);
  ipcMain.handle(IPC.endImageFolder, handleEndImageFolder);
  ipcMain.on(IPC.setDirty, (event, value: unknown) => {
    if (!isTrustedSender(event)) return;
    if (value === true) dirty.add(event.sender.id);
    else dirty.delete(event.sender.id);
    const win = windowOf(event);
    if (win && !win.isDestroyed()) win.setDocumentEdited(value === true);
  });
  ipcMain.on(IPC.rendererReady, (event) => {
    if (!isTrustedSender(event)) return;
    dirty.delete(event.sender.id);
    discardImageFolder(event.sender.id);
    opener.markReady(event.sender);
  });
}
