/** Desktop side of the converters: images into a folder, menu commands, and the IPC behind them. */
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { makeFaxScanPdf, makeLabeledPdf } from '../../helpers/make-pdf';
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

/** Wait until an export has got to page `n`; polls often, since fast machines do several pages a second. */
async function exportReached(page: Page, n: number): Promise<void> {
  const current = async () => Number(/Page (\d+)/.exec((await page.getByTestId('to-images-progress').allTextContents()).join())?.[1] ?? 0);
  await expect.poll(current, { intervals: [30], timeout: 20_000 }).toBeGreaterThanOrEqual(n);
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
  await exportReached(page, 3);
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

test('a running export survives the File menu, and says why Save does nothing', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  await openPdf('long.pdf', 20);
  await clickMenu('export-images');
  await page.getByTestId('to-images-dpi').selectOption('300');
  await answerDialogs({ open: target });
  await page.getByTestId('to-images-save').click();
  await exportReached(page, 2);
  await clickMenu('images-to-pdf');
  await clickMenu('save');
  await expect(page.getByTestId('notice')).toContainText('Another save is still running');
  await expect(page.getByTestId('to-pdf-dialog')).toHaveCount(0);
  await expect(page.getByTestId('to-images-dialog')).toHaveCount(0, { timeout: 40_000 });
  expect(await readdir(path.join(target, 'long-images'))).toHaveLength(20);
});

test('closing the window during an export leaves no half-finished folder', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  await openPdf('long.pdf', 30);
  await clickMenu('export-images');
  await page.getByTestId('to-images-dpi').selectOption('300');
  await answerDialogs({ open: target });
  await page.getByTestId('to-images-save').click();
  await exportReached(page, 3);
  await app.evaluate(({ app: a, dialog, BrowserWindow }) => {
    a.removeAllListeners('window-all-closed');
    a.on('window-all-closed', () => undefined); // stay alive, as on macOS
    dialog.showMessageBoxSync = (() => 1) as typeof dialog.showMessageBoxSync; // Don't save
    BrowserWindow.getAllWindows()[0]!.close();
  });
  await expect.poll(() => readdir(target)).toEqual([]);

  // Without a window the menu item opens one, like Open does.
  await Promise.all([app.waitForEvent('window'), clickMenu('images-to-pdf')]);
});

test('closing the window while a stopped export is still being removed leaves nothing behind', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  await openPdf('long.pdf', 30);
  await clickMenu('export-images');
  await answerDialogs({ open: target });
  // A slow disk: every removal takes a while.
  await app.evaluate(() => {
    const fsp = process.getBuiltinModule('node:fs/promises');
    const { rm: remove } = fsp;
    fsp.rm = async (...args: Parameters<typeof remove>) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return remove(...args);
    };
  });
  await page.getByTestId('to-images-save').click();
  await exportReached(page, 12);
  await page.getByTestId('to-images-cancel').click();
  const folder = path.join(target, 'long-images');
  const before = (await readdir(folder)).length;
  await expect.poll(async () => (await readdir(folder)).length, { intervals: [30] }).toBeLessThan(before);
  expect((await readdir(folder)).length).toBeGreaterThan(2); // still at it
  await app.evaluate(({ app: a, dialog, BrowserWindow }) => {
    dialog.showMessageBoxSync = (() => 1) as typeof dialog.showMessageBoxSync; // Don't save
    a.on('will-quit', () => a.exit(0)); // as when the process ends with removals pending
    BrowserWindow.getAllWindows()[0]!.close();
  }).catch(() => undefined);
  await app.close().catch(() => undefined);
  expect(await readdir(target)).toEqual([]);
});

test('asks before replacing a file whose name was completed with the extension', async () => {
  const existing = path.join(scratch, 'cover.png');
  await writeFile(existing, 'mine');
  await openPdf('one.pdf', 1);
  await clickMenu('export-images');
  await answerDialogs({ save: path.join(scratch, 'cover') });
  const answer = (response: number) =>
    app.evaluate(({ dialog }, r) => {
      dialog.showMessageBox = (async () => ({ response: r, checkboxChecked: false })) as unknown as typeof dialog.showMessageBox;
    }, response);
  await answer(1); // Cancel
  await page.getByTestId('to-images-save').click();
  await expect(page.getByTestId('to-images-save')).toBeEnabled();
  expect(await readFile(existing, 'utf8')).toBe('mine');
  await answer(0); // Replace
  await page.getByTestId('to-images-save').click();
  await expect(page.getByTestId('notice')).toContainText('cover.png');
  expect(pngSize(await readFile(existing))).toEqual([1275, 1650]);
});

test('writes every page of a document with a very long name', async () => {
  const target = path.join(scratch, 'out');
  await mkdir(target);
  await openPdf(`${'very long title '.repeat(14)}.pdf`, 3);
  await clickMenu('export-images');
  await answerDialogs({ open: target });
  await page.getByTestId('to-images-save').click();
  await expect(page.getByTestId('notice')).toContainText('Saved');
  const [folder] = await readdir(target);
  expect(await readdir(path.join(target, folder!))).toHaveLength(3);
});

test('decodes fax-encoded scans over app://', async () => {
  await page.getByTestId('file-input').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await makeFaxScanPdf()) });
  const canvas = page.getByTestId('page-canvas');
  await expect(canvas).toHaveAttribute('data-render-status', 'done');
  const value = await canvas.evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data[0]);
  expect(value).toBeLessThan(20);
});
