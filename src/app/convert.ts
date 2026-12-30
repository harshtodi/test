/**
 * File conversion: pages of the open document → image files, and image files
 * → a PDF of their own that leaves the open document alone.
 */
import { useEditorStore } from '@/state/store';
import { ACCEPTED_EXTENSIONS, readSource, saveBlocked, saveNotice } from '@/app/actions';
import { prepareTextForExport } from '@/app/text-raster';
import { getPlatform } from '@/platform';
import type { ImageBatch, SaveResult } from '@/platform';
import { exportPdf } from '@/core/export';
import { IMAGE_FORMATS, imageBaseName, imageFileNames } from '@/core/image-export';
import type { ImageDpi, ImageFormat } from '@/core/image-export';
import { newId } from '@/core/ids';
import { renderPdfPages } from '@/core/render';
import type { ImagePageSize, PageId, PageRef, SourceDoc } from '@/core/types';
import { clampPixelRatio } from '@/components/Editor/tools/canvas-limits';

/**
 * Bitmap limits for exported pages. Higher than the editor's (one page at a
 * time, not live on screen): A3 at 600 dpi fits, a poster is scaled down.
 */
const EXPORT_LIMITS = { maxSide: 16_384, maxArea: 100_000_000 };

/** Files dropped during a conversion may be importing by now: leave that state to the import. */
function releaseBusy(): void {
  const state = useEditorStore.getState();
  if (state.busy === 'saving') state.setBusy(null);
}

export type Progress = (done: number, total: number) => void;

export interface ImageExportOptions {
  pageIds: PageId[];
  format: ImageFormat;
  dpi: ImageDpi;
}

/**
 * Save pages as PNG or JPEG files. The pages are first exported to a flattened
 * PDF and that is rendered, so an image shows exactly what a saved PDF would:
 * rotation, text, markings and signatures included. Resolves to whether files
 * were saved; problems are reported as notices.
 */
export async function savePagesAsImages(options: ImageExportOptions, onProgress: Progress, signal: AbortSignal): Promise<boolean> {
  const state = useEditorStore.getState();
  const wanted = new Set(options.pageIds);
  const pages: PageRef[] = [];
  const pageNumbers: number[] = [];
  state.pages.forEach((page, i) => {
    if (!wanted.has(page.id)) return;
    pages.push(page);
    pageNumbers.push(i + 1);
  });
  if (pages.length === 0 || saveBlocked()) return false;

  const { mime, quality } = IMAGE_FORMATS[options.format];
  const base = imageBaseName(state.outputName);
  const names = imageFileNames(base, pageNumbers, state.pages.length, options.format);
  const platform = getPlatform();
  let batch: ImageBatch | null = null;
  state.setBusy('saving');
  try {
    // On the desktop this asks for the folder, before any work is done.
    if (pages.length > 1) {
      batch = await platform.startImageBatch(`${base}-images`);
      if (!batch) return false;
    }
    onProgress(0, pages.length);
    const warnings: string[] = [];
    const pdf = await exportPdf(prepareTextForExport(pages).pages, state.sources, { warnings });

    const images: Blob[] = []; // only for a single page; a batch takes them as they come
    let reduced = 0;
    const scale = options.dpi / 72;
    await renderPdfPages(
      pdf,
      {
        signal,
        scaleFor(width, height) {
          const fitted = clampPixelRatio(width, height, scale, EXPORT_LIMITS);
          if (fitted < scale) reduced++;
          return fitted;
        },
      },
      async (canvas, i) => {
        const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
        if (!image) throw new Error(`page ${pageNumbers[i]} could not be encoded`);
        if (batch) await batch.add(names[i]!, image);
        else images.push(image);
        onProgress(i + 1, pages.length);
      },
    );
    signal.throwIfAborted();
    if (reduced > 0) {
      warnings.push(`${reduced === 1 ? '1 very large page was' : `${reduced} very large pages were`} saved at a lower resolution.`);
    }

    let result: SaveResult;
    if (batch) {
      result = await batch.finish();
      batch = null; // saved: nothing left to discard
    } else {
      result = await platform.saveFile(new Uint8Array(await images[0]!.arrayBuffer()), names[0]!);
    }
    if (!result.saved) return false;
    const what = pages.length === 1 ? names[0]! : `${pages.length} images to ${base}-images`;
    state.notify(...saveNotice(result.location ?? what, warnings));
    return true;
  } catch (err) {
    if (!signal.aborted) state.notify('error', `Could not save the images: ${(err as Error).message}`);
    return false;
  } finally {
    await batch?.discard().catch(() => undefined);
    releaseBusy();
  }
}

/** Image types the browser engine can decode; iPhone HEIC photos and TIFF scans are not among them. */
const READABLE_IMAGE_TYPE = /^image\/(png|jpeg|webp|gif|bmp|avif)$/;

/** Whether a file can go into an images-to-PDF conversion. */
export function isReadableImage(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (ACCEPTED_EXTENSIONS.some((ext) => ext !== '.pdf' && lower.endsWith(ext))) return true;
  return READABLE_IMAGE_TYPE.test(file.type);
}

/** Combine images, one per page in the given order, into a PDF and save it. The open document is not touched. */
export async function saveImagesAsPdf(files: File[], imagePageSize: ImagePageSize, onProgress: Progress): Promise<boolean> {
  const state = useEditorStore.getState();
  if (files.length === 0 || saveBlocked()) return false;
  state.setBusy('saving');
  try {
    const sources: Record<string, SourceDoc> = {};
    const pages: PageRef[] = [];
    for (const [i, file] of files.entries()) {
      onProgress(i, files.length);
      let source: SourceDoc;
      try {
        source = await readSource(file, { imagePageSize });
      } catch (err) {
        // Stop rather than hand over a PDF with a page missing.
        throw new Error(`${file.name}: ${(err as Error).message}`);
      }
      sources[source.id] = source;
      // An image is one page; a PDF that was renamed to .png keeps all of its pages.
      for (let p = 0; p < source.pageCount; p++) {
        pages.push({ id: newId('page'), sourceId: source.id, sourceIndex: p, rotation: 0, annotations: [] });
      }
    }
    onProgress(files.length, files.length);
    const title = files[0]!.name.replace(/\.[^.]+$/, '') || 'images';
    const name = `${title}.pdf`;
    const warnings: string[] = [];
    const bytes = await exportPdf(pages, sources, { title, warnings });
    const result = await getPlatform().saveFile(bytes, name);
    if (result.saved) state.notify(...saveNotice(result.location ?? name, warnings));
    return result.saved;
  } catch (err) {
    state.notify('error', `Could not create the PDF: ${(err as Error).message}`);
    return false;
  } finally {
    releaseBusy();
  }
}
