/** Desktop side of the converters: images into a folder, menu commands, and the IPC behind them. */
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { makeLabeledPdf } from '../../helpers/make-pdf';
import { makePng } from '../../helpers/make-png';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;

let app: ElectronApplication;
let page: Page;
let scratch: string;

test.beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'pdf-editor-convert-'));
  app = await electron.launch({
    args: ['.', ...(asRoot || process.env.CI ? ['--no-sandbox'] : [])],
    cwd: repoRoot,
    env: { ...process.env, VITE_DEV_SERVER_URL: '', PDF_EDITOR_USER_DATA_DIR: path.join(scratch, 'user-data') },
  });
  page = await app.firstWindow();
  await expect(page.getByTestId('app')).toBeVisible();
});

test.afterEach(async () => {
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined); // skips the unsaved-changes prompt
  await app.close().catch(() => undefined);
  await rm(scratch, { recursive: true, force: true });
});

/** Answer the next native dialogs without showing them. */
async function answerDialogs(answers: { open?: string | null; save?: string | null }): Promise<void> {
  await app.evaluate(({ dialog }, { open, save }) => {
    dialog.showOpenDialog = (async () => ({ canceled: !open, filePaths: open ? [open] : [] })) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async () => ({ canceled: !save, filePath: save ?? '' })) as typeof dialog.showSaveDialog;
  }, answers);
}

const clickMenu = (id: string) => app.evaluate(({ Menu }, item) => Menu.getApplicationMenu()?.getMenuItemById(item)?.click(), id);

async function openPdf(name: string, pages: number): Promise<void> {
  await page.getByTestId('file-input').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(await makeLabeledPdf(pages)) });
  await expect(page.getByTestId('page-thumb')).toHaveCount(pages);
}

const pngSize = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];

test('exports pages into a new folder and never into an existing one', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(path.join(target, 'report-images'), { recursive: true });
  await writeFile(path.join(target, 'report-images', 'report-page-1.png'), 'mine');
  await openPdf('report.pdf', 2);
  await clickMenu('export-images');
  await expect(page.getByTestId('to-images-dialog')).toBeVisible();

  // Cancelling the folder dialog writes nothing and keeps the export dialog.
  await answerDialogs({ open: null });
  await page.getByTestId('to-images-save').click();
  await expect(page.getByTestId('to-images-save')).toBeEnabled();
  expect(await readdir(target)).toEqual(['report-images']);

  await answerDialogs({ open: target });
  await page.getByTestId('to-images-save').click();
  const folder = path.join(target, 'report-images (2)');
  await expect(page.getByTestId('notice')).toContainText(`Saved ${folder}`);
  expect((await readdir(folder)).sort()).toEqual(['report-page-1.png', 'report-page-2.png']);
  for (const f of await readdir(folder)) expect(pngSize(await readFile(path.join(folder, f)))).toEqual([1275, 1650]);
  expect(await readFile(path.join(target, 'report-images', 'report-page-1.png'), 'utf8')).toBe('mine');
});

test('saves a single page through the save dialog with the right extension', async () => {
  await openPdf('one.pdf', 1);
  await clickMenu('export-images');
  await page.getByTestId('to-images-format').selectOption('jpeg');
  await answerDialogs({ save: path.join(scratch, 'cover') });
  await page.getByTestId('to-images-save').click();
  await expect(page.getByTestId('notice')).toContainText('cover.jpg');
  expect(Array.from((await readFile(path.join(scratch, 'cover.jpg'))).subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
});

test('stopping an export removes the folder it had started', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  await openPdf('long.pdf', 30);
  await clickMenu('export-images');
  await page.getByTestId('to-images-dpi').selectOption('300');
  await answerDialogs({ open: target });
  await page.getByTestId('to-images-save').click();
  await expect(page.getByTestId('to-images-progress')).toContainText(/Page [3-9] of 30/);
  expect(await readdir(target)).toEqual(['long-images']);
  await page.getByTestId('to-images-cancel').click();
  await expect(page.getByTestId('to-images-save')).toBeEnabled();
  expect(await readdir(target)).toEqual([]);
});

test('keeps exporting while the window is hidden', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  await openPdf('long.pdf', 6);
  await clickMenu('export-images');
  await answerDialogs({ open: target });
  await page.getByTestId('to-images-save').click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide());
  await expect.poll(async () => (await readdir(path.join(target, 'long-images')).catch(() => [])).length, { timeout: 30_000 }).toBe(6);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.show());
  await expect(page.getByTestId('to-images-dialog')).toHaveCount(0);
});

test('turns images into a PDF', async () => {
  await clickMenu('images-to-pdf');
  await page.getByTestId('to-pdf-input').setInputFiles([
    { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(makePng(40, 20)) },
    { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(makePng(20, 40)) },
  ]);
  const file = path.join(scratch, 'album.pdf');
  await answerDialogs({ save: file });
  await page.getByTestId('to-pdf-save').click();
  await expect(page.getByTestId('notice')).toContainText('album.pdf');
  const doc = await PDFDocument.load(await readFile(file));
  expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[396, 792], [792, 396]]);
});

test('the image IPC stays inside the folder it created', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  const call = (fn: string) =>
    page.evaluate((f) => {
      const bytes = new Uint8Array([1, 2, 3]);
      const b = window.pdfEditor!;
      const calls: Record<string, () => Promise<unknown>> = {
        begin: () => b.beginImageFolder('../../evil/na:me. '),
        escape: () => b.writeImage('../../escape.png', bytes),
        exe: () => b.writeImage('run.exe', bytes),
        empty: () => b.writeImage('a.png', new Uint8Array()),
        discard: () => b.endImageFolder(false),
      };
      return calls[f]!().then((v) => ({ ok: v ?? null }), (err: Error) => ({ error: err.message }));
    }, fn);

  expect(await call('escape')).toEqual({ error: expect.stringContaining('No image folder is open') });
  await answerDialogs({ open: target });
  const folder = path.join(target, 'na_me');
  expect(await call('begin')).toEqual({ ok: folder });
  expect(await call('escape')).toEqual({ ok: null });
  expect(await call('exe')).toEqual({ error: expect.stringContaining('only writes PNG and JPEG') });
  expect(await call('empty')).toEqual({ error: expect.stringContaining('expects image bytes') });
  expect(await readdir(folder)).toEqual(['escape.png']);
  expect(await readdir(scratch)).not.toContain('escape.png');

  // Discarding removes only what the export wrote.
  await writeFile(path.join(folder, 'notes.txt'), 'mine');
  expect(await call('discard')).toEqual({ ok: null });
  expect(await readdir(folder)).toEqual(['notes.txt']);
});
