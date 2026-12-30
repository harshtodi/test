/**
 * Files the OS hands us: command-line arguments, a second instance, macOS
 * `open-file` events and the native open dialog all end up here.
 */
import fs from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileFilter } from 'electron';
import type { OpenedFile } from './types';

/**
 * Extensions accepted from the command line / file associations / a second
 * instance: PDFs plus the image formats pdf-lib embeds natively.
 */
export const OPENABLE_EXTENSIONS: ReadonlySet<string> = new Set(['.pdf', '.png', '.jpg', '.jpeg']);

/** Images the renderer re-encodes to PNG before import (see src/app/image-convert.ts). */
const CONVERTIBLE_IMAGE_EXTENSIONS = ['webp', 'gif', 'bmp', 'avif'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', ...CONVERTIBLE_IMAGE_EXTENSIONS];

export const OPEN_DIALOG_FILTERS: readonly FileFilter[] = [
  { name: 'PDF documents and images', extensions: ['pdf', ...IMAGE_EXTENSIONS] },
  { name: 'PDF documents', extensions: ['pdf'] },
  { name: 'Images', extensions: IMAGE_EXTENSIONS },
  { name: 'All files', extensions: ['*'] },
];

/** File types the renderer may save, by extension. */
const SAVE_FILTERS = {
  '.pdf': { name: 'PDF', extensions: ['pdf'] },
  '.png': { name: 'PNG image', extensions: ['png'] },
  '.jpg': { name: 'JPEG image', extensions: ['jpg', 'jpeg'] },
} satisfies Record<string, FileFilter>;
export type SaveExtension = keyof typeof SAVE_FILTERS;

/** What a suggested file name asks to be saved as; anything unknown is a PDF. */
export function saveExtension(name: string): SaveExtension {
  const ext = path.extname(name).toLowerCase();
  return ext in SAVE_FILTERS ? (ext as SaveExtension) : '.pdf';
}

export function saveFilter(ext: SaveExtension): FileFilter {
  return SAVE_FILTERS[ext];
}

/** Add `ext` unless the chosen path already has it (or `.jpeg` for `.jpg`). */
export function withExtension(file: string, ext: SaveExtension): string {
  const allowed: readonly string[] = SAVE_FILTERS[ext].extensions;
  return allowed.includes(path.extname(file).slice(1).toLowerCase()) ? file : file + ext;
}

export function isOpenableFile(file: string): boolean {
  return OPENABLE_EXTENSIONS.has(path.extname(file).toLowerCase());
}

/** Desktop launchers may pass `file://` URIs (Linux `%U`); turn them into paths. */
function toPath(arg: string, cwd: string): string | null {
  if (/^file:\/\//i.test(arg)) {
    try {
      return fileURLToPath(arg);
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) return null; // some other URL scheme
  return path.resolve(cwd, arg);
}

/**
 * Pick openable file paths out of an argv list. `argv[0]` (the executable) is
 * skipped, as are switches (`--foo`) and anything that is not an existing
 * regular file with a supported extension. Order is preserved, duplicates removed.
 */
export function collectFilePaths(argv: readonly string[], cwd: string = process.cwd()): string[] {
  const out: string[] = [];
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue;
    const full = toPath(arg, cwd);
    if (!full || !isOpenableFile(full)) continue;
    try {
      if (!fs.statSync(full).isFile()) continue;
    } catch {
      continue;
    }
    if (!out.includes(full)) out.push(full);
  }
  return out;
}

export interface ReadFilesResult {
  files: OpenedFile[];
  /** Human-readable messages for files that could not be read. */
  failures: string[];
}

/** Read files from disk into `{ name, bytes }` records for the renderer. */
export async function readOpenedFiles(paths: readonly string[]): Promise<ReadFilesResult> {
  const files: OpenedFile[] = [];
  const failures: string[] = [];
  for (const file of paths) {
    try {
      const buf = await readFile(file);
      // Copy out of Node's Buffer pool so structured clone sends exactly these bytes.
      files.push({ name: path.basename(file), bytes: new Uint8Array(buf) });
    } catch (err) {
      failures.push(`${path.basename(file)}: ${(err as Error).message}`);
    }
  }
  return { files, failures };
}

/** One path component without directories or characters that are illegal on Windows. May be empty. */
function cleanBaseName(name: unknown): string {
  if (typeof name !== 'string') return '';
  const base = path.basename(name.replace(/[\\/]/g, '/')).trim();
  // eslint-disable-next-line no-control-regex
  return base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+$/, '');
}

/** Sanitize a renderer-provided file name (PDF or image) for use in a save dialog. */
export function sanitizeFileName(name: unknown, fallback = 'document.pdf'): string {
  const base = cleanBaseName(name);
  if (!base) return fallback;
  const ext = saveExtension(base);
  const full = withExtension(base, ext);
  return full.length > 200 ? `${full.slice(0, 200 - ext.length)}${ext}` : full;
}

/** Sanitize a renderer-provided folder name. Windows drops trailing dots and spaces, so we do too. */
export function sanitizeFolderName(name: unknown, fallback = 'images'): string {
  return cleanBaseName(name).slice(0, 150).replace(/[. ]+$/, '') || fallback;
}

/** Create a folder that did not exist before: `name`, else `name (2)`, `name (3)` ... */
export async function createNewFolder(parent: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const folder = path.join(parent, n === 1 ? name : `${name} (${n})`);
    try {
      await mkdir(folder);
      return folder;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 1000) throw err;
    }
  }
}
