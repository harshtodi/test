// Copies pdf.js's standard-font and CMap data and its image decoders into
// public/pdfjs so the renderer can display PDFs that rely on non-embedded fonts,
// CJK encodings, or the image formats scanners use (CCITT fax, JBIG2, JPEG
// 2000: without the decoders those pages are silently blank). Runs on
// postinstall and before dev/build; the output directory is git-ignored.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules', 'pdfjs-dist');
const dest = path.join(root, 'public', 'pdfjs');

if (!existsSync(src)) {
  console.error('pdfjs-dist is not installed; run npm install first');
  process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const dir of ['standard_fonts', 'cmaps', 'wasm']) {
  cpSync(path.join(src, dir), path.join(dest, dir), { recursive: true });
}
console.log(`copied pdf.js fonts, cmaps and image decoders to ${path.relative(root, dest)}`);
