import { test, expect, type Download, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import {
  openApp,
  uploadPdf,
  uploadFiles,
  dropFiles,
  expectPageCount,
  makePdf,
  downloadBytes,
  imageXObjectSizes,
  pageTexts,
  paintedImage,
  withExifOrientation,
} from './helpers';
import { makePng } from '../helpers/make-png';

const RED: [number, number, number, number] = [255, 0, 0, 255];
const BLUE: [number, number, number, number] = [0, 0, 255, 255];

const png = (name: string, w: number, h: number, color = RED) => ({
  name,
  mimeType: 'image/png',
  buffer: Buffer.from(makePng(w, h, color)),
});

async function clickAndDownload(page: Page, testId: string): Promise<Download> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId(testId).click()]);
  return download;
}

async function openExportDialog(page: Page): Promise<void> {
  await page.getByTestId('tb-menu').click();
  await page.getByTestId('tb-export-images').click();
  await expect(page.getByTestId('to-images-dialog')).toBeVisible();
}

/** Decode an image in the browser; returns its size and the colour at relative positions. */
async function inspectImage(page: Page, bytes: Uint8Array, mime: string, points: [number, number][] = []) {
  return page.evaluate(
    async ({ b64, mime, points }) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type: mime }));
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      let dark = 0;
      const all = ctx.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < all.length; i += 4) if (all[i]! + all[i + 1]! + all[i + 2]! < 120) dark++;
      return {
        width: bmp.width,
        height: bmp.height,
        darkPixels: dark,
        colors: points.map(([x, y]) => Array.from(ctx.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data)),
      };
    },
    { b64: Buffer.from(bytes).toString('base64'), mime, points },
  );
}

test.describe('PDF to images', () => {
  // tall enough for a whole Letter page at fit-to-width, so drags land on screen
  test.use({ viewport: { width: 1280, height: 1600 } });

  test('saves every page in a ZIP, with rotation and markings as in a saved PDF', async ({ page }) => {
    await openApp(page);
    await uploadPdf(page, 'report.pdf', [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }]);
    await expectPageCount(page, 3);
    // a whiteout box over the label of page 1, and page 2 turned to landscape
    const box = (await page.getByTestId('annotation-layer').boundingBox())!;
    await page.getByTestId('tool-whiteout').click();
    await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.03);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.2, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId('annotation')).toHaveCount(1);
    const second = page.getByTestId('page-thumb').nth(1);
    await second.hover();
    await second.getByTestId('thumb-rotate-cw').click();

    await openExportDialog(page);
    await page.getByTestId('to-images-dpi').selectOption('72');
    const download = await clickAndDownload(page, 'to-images-save');
    expect(download.suggestedFilename()).toBe('report-images.zip');
    await expect(page.getByTestId('to-images-dialog')).toHaveCount(0);
    await expect(page.getByTestId('notice')).toContainText('Saved report-images.zip');

    const files = unzipSync(await downloadBytes(download));
    expect(Object.keys(files)).toEqual(['report-page-1.png', 'report-page-2.png', 'report-page-3.png']);
    const [one, two, three] = await Promise.all(Object.values(files).map((f) => inspectImage(page, f, 'image/png')));
    expect([one!.width, one!.height]).toEqual([612, 792]);
    expect([two!.width, two!.height]).toEqual([792, 612]);
    expect([three!.width, three!.height]).toEqual([612, 792]);
    expect(one!.darkPixels).toBe(0); // the label is covered
    expect(two!.darkPixels).toBeGreaterThan(100);
    expect(three!.darkPixels).toBeGreaterThan(100);
  });

  test('saves one selected page as a JPEG at the chosen resolution and leaves the editor working', async ({ page }) => {
    await openApp(page);
    await uploadPdf(page, 'report.pdf', [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }]);
    await expectPageCount(page, 3);
    await page.getByTestId('tb-next-page').click();
    await openExportDialog(page);
    await page.getByTestId('to-images-selected').check();
    await page.getByTestId('to-images-format').selectOption('jpeg');
    await page.getByTestId('to-images-dpi').selectOption('300');
    await expect(page.getByTestId('to-images-save')).toHaveText('Save image…');
    const download = await clickAndDownload(page, 'to-images-save');
    expect(download.suggestedFilename()).toBe('report-page-2.jpg');
    const bytes = await downloadBytes(download);
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    const image = await inspectImage(page, bytes, 'image/jpeg', [[0.9, 0.5]]);
    expect([image.width, image.height]).toEqual([2550, 3300]);
    expect(image.colors[0]).toEqual([255, 255, 255, 255]); // white paper, not black

    // The export used its own pdf.js worker: pages not shown before still render.
    await page.getByTestId('tb-next-page').click();
    await expect(page.getByTestId('tb-page-indicator')).toHaveText('3 / 3');
    await expect(page.getByTestId('page-canvas')).toHaveAttribute('data-render-status', 'done');
  });

  test('converts a PDF straight from the start screen', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('convert-to-images').click();
    await expect(page.getByTestId('to-images-save')).toHaveCount(0);
    await page.getByTestId('to-images-input').setInputFiles({
      name: 'tiny.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await makePdf([{ label: 'Only', width: 200, height: 100 }])),
    });
    const download = await clickAndDownload(page, 'to-images-save');
    expect(download.suggestedFilename()).toBe('tiny-page-1.png');
    const image = await inspectImage(page, await downloadBytes(download), 'image/png');
    expect([image.width, image.height]).toEqual([417, 208]); // 150 dpi
  });

  test('scales a poster down to what the browser can draw, and says so', async ({ page }) => {
    await openApp(page);
    await uploadPdf(page, 'poster.pdf', [{ label: 'Big', width: 2384, height: 3370 }]); // A0
    await openExportDialog(page);
    await page.getByTestId('to-images-dpi').selectOption('600');
    const download = await clickAndDownload(page, 'to-images-save');
    await expect(page.getByTestId('notice')).toContainText('1 very large page was saved at a lower resolution');
    const image = await inspectImage(page, await downloadBytes(download), 'image/png');
    expect(image.width * image.height).toBeGreaterThan(95_000_000);
    expect(image.width * image.height).toBeLessThan(101_000_000);
    expect(image.darkPixels).toBeGreaterThan(1000);
  });

  test('can be stopped half way, saves nothing, and can then be run again', async ({ page }) => {
    await openApp(page);
    await uploadPdf(page, 'long.pdf', Array.from({ length: 30 }, (_, i) => ({ label: `P${i + 1}` })));
    await expectPageCount(page, 30);
    let downloads = 0;
    page.on('download', () => downloads++);
    await openExportDialog(page);
    await page.getByTestId('to-images-dpi').selectOption('300');
    await page.getByTestId('to-images-save').click();
    await expect(page.getByTestId('to-images-progress')).toContainText(/Page [3-9] of 30/);
    await page.keyboard.press('Escape'); // stops the export, does not close the dialog
    await expect(page.getByTestId('to-images-progress')).toHaveCount(0);
    await expect(page.getByTestId('to-images-dialog')).toBeVisible();
    await expect(page.getByTestId('notice')).toHaveCount(0);
    expect(downloads).toBe(0);

    await page.getByTestId('to-images-dpi').selectOption('72');
    const files = unzipSync(await downloadBytes(await clickAndDownload(page, 'to-images-save')));
    expect(Object.keys(files)).toHaveLength(30);
    expect(Object.keys(files)[0]).toBe('long-page-01.png');
  });
});

test.describe('images to PDF', () => {
  test('puts images in name order, lets them be moved and removed, and saves a PDF without touching the open document', async ({ page }) => {
    await openApp(page);
    await uploadPdf(page, 'open.pdf', [{ label: 'Open' }]);
    await expectPageCount(page, 1);
    await page.getByTestId('tb-menu').click();
    await page.getByTestId('tb-images-to-pdf').click();
    await expect(page.getByTestId('to-pdf-save')).toBeDisabled();
    await page.getByTestId('to-pdf-input').setInputFiles([
      png('scan 10.png', 100, 100),
      png('scan 2.png', 400, 100),
      png('scan 1.png', 100, 200),
      png('extra.png', 10, 10),
    ]);
    const items = page.getByTestId('to-pdf-item');
    await expect(items).toHaveText([/extra\.png/, /scan 1\.png/, /scan 2\.png/, /scan 10\.png/]);
    await page.getByRole('button', { name: 'Remove extra.png' }).click();
    await page.getByRole('button', { name: 'Move scan 2.png up' }).click();
    await expect(items).toHaveText([/scan 2\.png/, /scan 1\.png/, /scan 10\.png/]);

    const download = await clickAndDownload(page, 'to-pdf-save');
    expect(download.suggestedFilename()).toBe('scan 2.pdf');
    await expect(page.getByTestId('to-pdf-dialog')).toHaveCount(0);
    const bytes = await downloadBytes(download);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[792, 198], [396, 792], [792, 792]]);
    expect(await imageXObjectSizes(bytes)).toEqual([
      { width: 400, height: 100 },
      { width: 100, height: 200 },
      { width: 100, height: 100 },
    ]);
    await expectPageCount(page, 1);
    await expect(page.getByTestId('tb-filename')).toContainText('open-edited.pdf');
  });

  test('uses the paper size asked for and turns phone photos upright', async ({ page }) => {
    await openApp(page);
    const photo = withExifOrientation(await paintedImage(page, 'image/jpeg'), 6); // shown as 300×200
    await page.getByTestId('convert-to-pdf').click();
    await page.getByTestId('to-pdf-input').setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo) });
    await page.getByTestId('to-pdf-size').selectOption('A4');
    const bytes = await downloadBytes(await clickAndDownload(page, 'to-pdf-save'));
    const [first] = (await PDFDocument.load(bytes)).getPages();
    expect([first!.getWidth(), first!.getHeight()].map(Math.round)).toEqual([842, 595]);
    expect(await imageXObjectSizes(bytes)).toEqual([{ width: 300, height: 200 }]);
  });

  test('opens the images as pages to arrange, or adds them to the open document', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('convert-to-pdf').click();
    await page.getByTestId('to-pdf-input').setInputFiles([png('b.png', 200, 100), png('a.png', 100, 200)]);
    await expect(page.getByTestId('to-pdf-open')).toHaveText('Open to edit');
    await page.getByTestId('to-pdf-open').click();
    await expectPageCount(page, 2);
    await expect(page.getByTestId('tb-view-grid')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('tb-filename')).toContainText('a-edited.pdf');

    await page.getByTestId('tb-menu').click();
    await page.getByTestId('tb-images-to-pdf').click();
    await page.getByTestId('to-pdf-input').setInputFiles([png('c.png', 50, 50, BLUE)]);
    await expect(page.getByTestId('to-pdf-open')).toHaveText('Add to open document');
    await page.getByTestId('to-pdf-open').click();
    await expectPageCount(page, 3);
  });

  test('takes images dropped on the dialog and turns down other files', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('convert-to-pdf').click();
    const drop = (name: string, type: string, bytes: Uint8Array) =>
      page.evaluate(
        ({ name, type, data }) => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(data)], name, { type }));
          const target = document.querySelector('[data-testid="to-pdf-dialog"]')!;
          for (const kind of ['dragenter', 'dragover', 'drop']) {
            target.dispatchEvent(new DragEvent(kind, { dataTransfer: dt, bubbles: true, cancelable: true }));
          }
        },
        { name, type, data: Array.from(bytes) },
      );
    await drop('photo.png', 'image/png', makePng(20, 20));
    await expect(page.getByTestId('to-pdf-item')).toHaveCount(1);
    await drop('notes.pdf', 'application/pdf', await makePdf([{ label: 'x' }]));
    await expect(page.getByTestId('notice')).toContainText('images can be added here, not notes.pdf');
    await drop('IMG_0001.HEIC', 'image/heic', new Uint8Array([1, 2, 3]));
    await expect(page.getByTestId('notice')).toContainText(/Only PNG, JPEG.* not IMG_0001\.HEIC/);
    await expect(page.getByTestId('to-pdf-item')).toHaveCount(1);
    await page.getByTestId('to-pdf-cancel').click();
    // neither drop reached the document or left its overlay up
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expect(page.getByTestId('drop-overlay')).toHaveCount(0);
    // with the dialog closed, drops open files again
    await dropFiles(page, [{ name: 'doc.pdf', bytes: await makePdf([{ label: 'Doc' }]) }]);
    await expectPageCount(page, 1);
  });

  test('names an unreadable image and saves nothing', async ({ page }) => {
    await openApp(page);
    let downloads = 0;
    page.on('download', () => downloads++);
    await page.getByTestId('convert-to-pdf').click();
    await page.getByTestId('to-pdf-input').setInputFiles([
      png('good.png', 20, 20),
      { name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') },
    ]);
    await page.getByTestId('to-pdf-save').click();
    await expect(page.getByTestId('notice')).toContainText('Could not create the PDF: bad.jpg');
    await expect(page.getByTestId('to-pdf-dialog')).toBeVisible();
    await expect(page.getByTestId('to-pdf-item')).toHaveCount(2);
    expect(downloads).toBe(0);
  });
});

test('a PDF survives the trip to images and back', async ({ page }) => {
  await openApp(page);
  await uploadPdf(page, 'trip.pdf', [{ label: 'One' }, { label: 'Two', width: 792, height: 612 }]);
  await expectPageCount(page, 2);
  await openExportDialog(page);
  const files = unzipSync(await downloadBytes(await clickAndDownload(page, 'to-images-save')));
  await page.getByTestId('tb-menu').click();
  await page.getByTestId('tb-images-to-pdf').click();
  await page.getByTestId('to-pdf-input').setInputFiles(
    Object.entries(files).map(([name, bytes]) => ({ name, mimeType: 'image/png', buffer: Buffer.from(bytes) })),
  );
  const pdf = await downloadBytes(await clickAndDownload(page, 'to-pdf-save'));
  expect(strFromU8(pdf.subarray(0, 5))).toBe('%PDF-');
  const doc = await PDFDocument.load(pdf);
  expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([[612, 792], [792, 612]]);
  expect(await pageTexts(pdf)).toEqual(['', '']); // pictures now, no text layer
  await uploadFiles(page, [{ name: 'back.pdf', bytes: pdf }]);
  await expectPageCount(page, 4);
});
