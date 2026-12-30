/**
 * Platform abstraction: the renderer never touches Node/Electron APIs directly.
 * In Electron the preload script exposes `window.pdfEditor`; in a browser we
 * fall back to the File System Access API or a plain download.
 */

import { Zip, ZipPassThrough } from 'fflate';

export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
}

export interface SaveResult {
  saved: boolean;
  /** File path (Electron) or file name (web) when saved. */
  location?: string;
}

/**
 * Destination for several image files written one by one: a new folder on the
 * desktop, a ZIP file in the browser.
 */
export interface ImageBatch {
  add(name: string, image: Blob): Promise<void>;
  /** All files are in: resolves to where they ended up. */
  finish(): Promise<SaveResult>;
  /** Drop everything added so far. */
  discard(): Promise<void>;
}

export interface Platform {
  readonly isElectron: boolean;
  /** Save one file; the extension of `suggestedName` (pdf, png, jpg) sets its type. */
  saveFile(bytes: Uint8Array, suggestedName: string): Promise<SaveResult>;
  /** Start saving a set of images under `name`; `null` when the user cancels the folder dialog. */
  startImageBatch(name: string): Promise<ImageBatch | null>;
  /** Native open dialog when available; `null` means "use an <input type=file>". */
  openFiles: (() => Promise<OpenedFile[] | null>) | null;
  /** Register for files the host asks us to open (menu, file association, CLI). */
  onOpenFiles?: (handler: (files: OpenedFile[]) => void) => () => void;
  /** Register for host menu commands (save, undo, redo ...). */
  onMenuCommand?: (handler: (command: MenuCommand) => void) => () => void;
  /** Tell the host whether there are unsaved changes (for close confirmation). */
  setDirty?: (dirty: boolean) => void;
}

export type MenuCommand =
  | 'open'
  | 'save'
  | 'export-images'
  | 'images-to-pdf'
  | 'undo'
  | 'redo'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset';

/** Shape of the API exposed by electron/preload.ts via contextBridge. */
export interface ElectronBridge {
  saveFile(bytes: Uint8Array, suggestedName: string): Promise<SaveResult>;
  /** Ask for a folder and create a new subfolder in it. Resolves to its path, or null when cancelled. */
  beginImageFolder(name: string): Promise<string | null>;
  /** Write one image into the folder created by `beginImageFolder`. */
  writeImage(name: string, bytes: Uint8Array): Promise<void>;
  /** Done with the folder; `keep: false` removes it and what was written. */
  endImageFolder(keep: boolean): Promise<void>;
  openFiles(): Promise<OpenedFile[] | null>;
  onOpenFiles(handler: (files: OpenedFile[]) => void): () => void;
  onMenuCommand(handler: (command: MenuCommand) => void): () => void;
  setDirty(dirty: boolean): void;
  readonly versions: { electron: string; chrome: string; node: string };
}

declare global {
  interface Window {
    pdfEditor?: ElectronBridge;
  }
}

function electronPlatform(bridge: ElectronBridge): Platform {
  return {
    isElectron: true,
    saveFile: (bytes, name) => bridge.saveFile(bytes, name),
    async startImageBatch(name) {
      const folder = await bridge.beginImageFolder(name);
      if (folder === null) return null;
      return {
        add: async (file, image) => bridge.writeImage(file, new Uint8Array(await image.arrayBuffer())),
        async finish() {
          await bridge.endImageFolder(true);
          return { saved: true, location: folder };
        },
        discard: () => bridge.endImageFolder(false),
      };
    },
    openFiles: () => bridge.openFiles(),
    onOpenFiles: (h) => bridge.onOpenFiles(h),
    onMenuCommand: (h) => bridge.onMenuCommand(h),
    setDirty: (d) => bridge.setDirty(d),
  };
}

interface FilePickerWindow extends Window {
  showSaveFilePicker?: (opts: {
    suggestedName?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{
    /** The file name the user confirmed in the dialog (may differ from the suggestion). */
    name: string;
    createWritable(): Promise<{ write(d: BufferSource | Blob): Promise<void>; close(): Promise<void> }>;
  }>;
}

/** localStorage key; set to "download" to bypass the native save picker (used by e2e tests). */
export const SAVE_MODE_KEY = 'pdf-editor.save-mode';

function forceDownload(): boolean {
  try {
    return localStorage.getItem(SAVE_MODE_KEY) === 'download';
  } catch {
    return false;
  }
}

/** File types the web build saves, by extension. */
const WEB_FILE_TYPES: Record<string, { description: string; mime: string }> = {
  pdf: { description: 'PDF document', mime: 'application/pdf' },
  png: { description: 'PNG image', mime: 'image/png' },
  jpg: { description: 'JPEG image', mime: 'image/jpeg' },
  zip: { description: 'ZIP archive', mime: 'application/zip' },
};

async function saveOnWeb(parts: BlobPart[], suggestedName: string): Promise<SaveResult> {
  const w = window as FilePickerWindow;
  const extension = suggestedName.split('.').pop()!.toLowerCase();
  const { description, mime } = WEB_FILE_TYPES[extension] ?? WEB_FILE_TYPES.pdf!;
  const blob = new Blob(parts, { type: mime });
  if (typeof w.showSaveFilePicker === 'function' && window.isSecureContext && !forceDownload()) {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName,
        types: [{ description, accept: { [mime]: [`.${extension}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, location: handle.name || suggestedName };
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return { saved: false };
      // fall through to download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { saved: true, location: suggestedName };
}

/** Collect images into a ZIP. They are compressed already, so they are stored as they are. */
function zipBatch(name: string): ImageBatch {
  // Blob parts, not byte arrays: the browser can move those out of memory, and
  // a few hundred pages at print resolution add up to gigabytes.
  let parts: Blob[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else parts.push(new Blob([chunk as BlobPart]));
  });
  return {
    async add(file, image) {
      const entry = new ZipPassThrough(file);
      zip.add(entry);
      entry.push(new Uint8Array(await image.arrayBuffer()), true);
      if (failure) throw failure;
    },
    async finish() {
      zip.end();
      if (failure) throw failure;
      return saveOnWeb(parts, `${name}.zip`);
    },
    async discard() {
      zip.terminate();
      parts = [];
    },
  };
}

const webPlatform: Platform = {
  isElectron: false,
  openFiles: null,
  saveFile: (bytes, suggestedName) => saveOnWeb([bytes as BlobPart], suggestedName),
  startImageBatch: async (name) => zipBatch(name),
};

export function getPlatform(): Platform {
  if (typeof window !== 'undefined' && window.pdfEditor) return electronPlatform(window.pdfEditor);
  return webPlatform;
}
