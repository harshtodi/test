/**
 * Pure helpers for "PDF to images": formats, resolutions and file names.
 * The rendering itself is in src/core/render.ts (browser only) and the
 * orchestration in src/app/convert.ts.
 */

export type ImageFormat = 'png' | 'jpeg';

export const IMAGE_FORMATS: Record<ImageFormat, { mime: string; extension: string; quality?: number }> = {
  png: { mime: 'image/png', extension: 'png' },
  jpeg: { mime: 'image/jpeg', extension: 'jpg', quality: 0.92 },
};

/** Resolutions offered in the export dialog (pixels per inch of page). */
export const IMAGE_DPI_CHOICES = [72, 150, 300, 600] as const;
export type ImageDpi = (typeof IMAGE_DPI_CHOICES)[number];

/**
 * Base name for exported images: the output name without `.pdf` and without
 * the "-edited" suffix the app adds itself ("report-edited.pdf" → "report").
 */
export function imageBaseName(outputName: string): string {
  const stem = outputName.replace(/\.pdf$/i, '');
  return stem.replace(/-edited$/, '') || stem || 'document';
}

/**
 * One file name per page number (1-based positions in the document), padded to
 * the width of `totalPages` so file managers list them in page order.
 */
export function imageFileNames(base: string, pageNumbers: number[], totalPages: number, format: ImageFormat): string[] {
  const digits = String(totalPages).length;
  const { extension } = IMAGE_FORMATS[format];
  return pageNumbers.map((n) => `${base}-page-${String(n).padStart(digits, '0')}.${extension}`);
}
