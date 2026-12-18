import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { defaultDocumentSettings } from '../../app/tools/document-studio/utils/documentSettings';

const story = (page: Page) => page.locator('.ProseMirror');
const object = (page: Page, id: string) => page.locator(`[data-studio-frame-id="${id}"]`);
const textarea = (page: Page, id: string) => object(page, id).locator('textarea[data-studio-text-frame]');
const pxPerMm = 96 / 25.4;

const SHORT_URDU = 'مختصر اردو عنوان';
const LONG_URDU_OVERFLOW = [
  'پہلا پیراگراف: اردو ادب اور خطِ نستعلیق کی روایت صدیوں پر محیط ہے۔',
  'دوسرا پیراگراف: ملٹی لائن ٹیکسٹ باکس میں اضافی عبارت فریم کے نیچے سے کٹ جاتی ہے۔',
  'تیسرا پیراگراف: اس کی چوڑائی اور اونچائی خودکار طور پر نہیں بڑھتی۔',
  'چوتھا پیراگراف: نیچے سرخ نشان اضافی غیر مرئی عبارت کی اطلاع دیتا ہے۔',
  'پانچواں پیراگراف: مکمل عبارت دستاویز میں محفوظ رہتی ہے۔',
].join('\n');

const LONG_URDU_SINGLE =
  'پاکستان کی قومی زبان اردو ہے اور قلم پیج میں سنگل لائن ٹیکسٹ باکس اپنی چوڑائی برقرار رکھتے ہوئے نیچے کی طرف خودکار طور پر بڑھتا ہے۔';

type StoredFrameRecord = {
  id: string;
  singleLine?: boolean;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  text: string;
};

async function storedFrames(page: Page): Promise<StoredFrameRecord[]> {
  return page.evaluate(() => {
    const id = localStorage.getItem('qalam-document-studio-active-document-v1');
    const map = JSON.parse(localStorage.getItem('qalam-studio-frames-v1') || '{}') as Record<string, StoredFrameRecord[]>;
    return id ? map[id] || [] : [];
  });
}

const LEGACY_TIPTAP_DRAFT = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph' }],
});

async function seedFramesAndReload(
  page: Page,
  frames: Array<Record<string, unknown>>,
  options?: { legacyTipTap?: boolean },
) {
  await page.addInitScript(({ legacyTipTap, draft }) => {
    try {
      localStorage.setItem('qalam-site-language', 'en');
      if (legacyTipTap && !localStorage.getItem('qalam-document-studio-library-migration-v1')) {
        localStorage.setItem('qalam-document-studio-draft', draft);
      }
    } catch {
      // Ignore non-http opaque origins before navigation.
    }
  }, { legacyTipTap: Boolean(options?.legacyTipTap), draft: LEGACY_TIPTAP_DRAFT });
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 25000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('qalam-document-studio-active-document-v1')), { timeout: 20000 }).not.toBeNull();
  if (options?.legacyTipTap) {
    await expect(page.locator('[data-studio-master-default-writing-frame="true"]')).toHaveCount(0);
  }
  await page.evaluate(next => {
    const id = localStorage.getItem('qalam-document-studio-active-document-v1')!;
    localStorage.setItem('qalam-studio-frames-v1', JSON.stringify({ [id]: next }));
  }, frames);
  await page.reload();
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 30000 });
}

test('short vs long Urdu text: fixed dimensions, hidden overflow, zero scroll, red strip, and deletion recovery', async ({ page }) => {
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await seedFramesAndReload(page, [
    { id: 'ml-box', kind: 'text', page: 1, xMm: 25, yMm: 35, wMm: 58, hMm: 22, flip: false, text: SHORT_URDU, typography },
  ]);

  const frameObj = object(page, 'ml-box');
  const box = textarea(page, 'ml-box');
  const strip = frameObj.locator('[data-studio-text-overset="true"]');

  // Short text: fits comfortably with no overset indicator and fixed user geometry.
  await expect(box).toHaveValue(SHORT_URDU);
  await expect(strip).toHaveCount(0);
  await expect(box).toHaveCSS('overflow', 'hidden');
  expect((await storedFrames(page)).find(f => f.id === 'ml-box')).toMatchObject({ wMm: 58, hMm: 22 });

  // Fill long Urdu Nastaliq paragraphs: geometry remains fixed, complete text is preserved, red strip appears.
  await box.click();
  await box.fill(LONG_URDU_OVERFLOW);
  await expect(box).toHaveValue(LONG_URDU_OVERFLOW);
  await expect(strip).toHaveCount(1);
  await expect(strip).toBeVisible();

  const metrics = await frameObj.evaluate(el => {
    const ta = el.querySelector<HTMLTextAreaElement>('textarea[data-studio-text-frame]')!;
    const ind = el.querySelector<HTMLElement>('[data-studio-text-overset="true"]')!;
    const frameRect = el.getBoundingClientRect();
    const indRect = ind.getBoundingClientRect();
    const indStyle = getComputedStyle(ind);
    const taStyle = getComputedStyle(ta);
    return {
      overflowY: taStyle.overflowY,
      overflowX: taStyle.overflowX,
      scrollHeight: ta.scrollHeight,
      clientHeight: ta.clientHeight,
      scrollTop: ta.scrollTop,
      indBg: indStyle.backgroundColor,
      indHeight: indRect.height,
      indBottomDelta: Math.abs(frameRect.bottom - indRect.bottom),
      indWidthDelta: Math.abs(frameRect.width - indRect.width),
    };
  });
  expect(metrics.overflowY).toBe('hidden');
  expect(metrics.overflowX).toBe('hidden');
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight + 1);
  expect(metrics.scrollTop).toBe(0);
  expect(metrics.indBg).toBe('rgb(220, 38, 38)');
  expect(metrics.indHeight).toBeCloseTo(3, 0);
  expect(metrics.indBottomDelta).toBeLessThan(1.5);
  expect(metrics.indWidthDelta).toBeLessThan(1.5);

  const afterOverflow = (await storedFrames(page)).find(f => f.id === 'ml-box')!;
  expect(afterOverflow.wMm).toBe(58);
  expect(afterOverflow.hMm).toBe(22);
  expect(afterOverflow.text).toBe(LONG_URDU_OVERFLOW);

  // Neither mouse wheel, ArrowDown/PageDown/Ctrl+End, nor programmatic scrollTop can reveal hidden lines.
  await box.hover();
  await page.mouse.wheel(0, 180);
  await box.press('Control+End');
  await box.press('PageDown');
  await box.press('ArrowDown');
  await box.evaluate(el => {
    (el as HTMLTextAreaElement).scrollTop = 48;
    el.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(() => box.evaluate(el => (el as HTMLTextAreaElement).scrollTop)).toBe(0);
  expect(await box.inputValue()).toBe(LONG_URDU_OVERFLOW);

  // Deleting excess text removes the overset indicator without changing frame dimensions.
  await box.fill(SHORT_URDU);
  await expect(strip).toHaveCount(0);
  const afterDelete = (await storedFrames(page)).find(f => f.id === 'ml-box')!;
  expect(afterDelete.wMm).toBe(58);
  expect(afterDelete.hMm).toBe(22);
  expect(afterDelete.yMm).toBe(35);
});

test('mixed Urdu/English, Enter/paste newlines, manual south resize, and Undo/Redo update overset safely', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await seedFramesAndReload(page, [
    { id: 'ml-mixed', kind: 'text', page: 1, xMm: 25, yMm: 35, wMm: 62, hMm: 22, flip: false, text: 'Qalam Page', typography },
  ]);

  const frameObj = object(page, 'ml-mixed');
  const box = textarea(page, 'ml-mixed');
  const strip = frameObj.locator('[data-studio-text-overset="true"]');

  // Enter creates real paragraphs and pasted newlines remain intact; geometry stays fixed.
  await box.click();
  await box.press('End');
  await box.press('Enter');
  await expect(box).toHaveValue('Qalam Page\n');
  const pastedTail = 'اردو اور English متن 2026\nتیسری سطر\nچوتھی سطر\nپانچویں سطر';
  await page.evaluate(text => navigator.clipboard.writeText(text), pastedTail);
  await box.press('Control+v');
  await expect(box).toHaveValue(`Qalam Page\n${pastedTail}`);
  const pasted = await box.inputValue();
  expect(pasted.split('\n').length).toBeGreaterThanOrEqual(5);
  await expect(strip).toHaveCount(1);
  expect((await storedFrames(page)).find(f => f.id === 'ml-mixed')).toMatchObject({ wMm: 62, hMm: 22 });

  // Undo reverts paste while keeping geometry fixed and clearing overset; Redo restores it.
  await box.press('Control+z');
  await expect(box).toHaveValue('Qalam Page\n');
  await expect(strip).toHaveCount(0);
  await box.press('Control+Shift+z');
  await expect(box).toHaveValue(pasted);
  await expect(strip).toHaveCount(1);

  // Manual south handle resize preserves all 8 handles, removes indicator once tall enough, and brings it back when shrunk.
  await page.locator('[data-studio-tool-button="select"]').click();
  await frameObj.click();
  await expect(frameObj.locator('[data-studio-frame-handle]')).toHaveCount(8);

  const south = (await frameObj.locator('[data-studio-frame-handle="s"]').boundingBox())!;
  await page.mouse.move(south.x + south.width / 2, south.y + south.height / 2);
  await page.mouse.down();
  await page.mouse.move(south.x + south.width / 2, south.y + 42 * pxPerMm, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'ml-mixed')?.hMm ?? 0).toBeGreaterThan(55);
  await expect(strip).toHaveCount(0);
  expect(await box.inputValue()).toBe(pasted);

  const shrunkHandle = (await frameObj.locator('[data-studio-frame-handle="s"]').boundingBox())!;
  await page.mouse.move(shrunkHandle.x + shrunkHandle.width / 2, shrunkHandle.y + shrunkHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(shrunkHandle.x + shrunkHandle.width / 2, shrunkHandle.y - 40 * pxPerMm, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'ml-mixed')?.hMm ?? 99).toBeLessThan(26);
  await expect(strip).toHaveCount(1);
  expect(await box.inputValue()).toBe(pasted);
});

test('font size, line spacing, font family, and font-load events update overset without altering geometry', async ({ page }) => {
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await seedFramesAndReload(page, [
    { id: 'ml-typo', kind: 'text', page: 1, xMm: 25, yMm: 35, wMm: 62, hMm: 22, flip: false, text: 'پہلی مختصر سطر\nدوسری مختصر سطر', typography },
  ]);

  const frameObj = object(page, 'ml-typo');
  const box = textarea(page, 'ml-typo');
  const strip = frameObj.locator('[data-studio-text-overset="true"]');
  await expect(strip).toHaveCount(0);

  // Font size 24pt causes overflow at the fixed 62x22mm size -> indicator appears without expanding hMm/wMm.
  await box.click();
  const sizeInput = page.getByRole('textbox', { name: 'Size', exact: true });
  await sizeInput.fill('24');
  await sizeInput.press('Enter');
  await expect(box).toHaveAttribute('data-studio-frame-font-size-pt', '24');
  await expect(strip).toHaveCount(1);
  expect((await storedFrames(page)).find(f => f.id === 'ml-typo')).toMatchObject({ wMm: 62, hMm: 22 });

  // Restore 12pt -> indicator clears cleanly.
  await sizeInput.fill('12');
  await sizeInput.press('Enter');
  await expect(strip).toHaveCount(0);

  // Increasing paragraph line spacing to 34pt causes overflow without changing box geometry.
  const leadingInput = page.locator('[data-studio-leading]');
  await leadingInput.fill('34');
  await leadingInput.press('Enter');
  await expect(page.locator('[data-studio-formatting-notice]')).toHaveCount(0);
  await expect(leadingInput).toHaveValue('34pt');
  await expect(strip).toHaveCount(1);
  expect((await storedFrames(page)).find(f => f.id === 'ml-typo')).toMatchObject({ wMm: 62, hMm: 22 });

  // Restoring Auto leading clears indicator.
  await leadingInput.fill('Auto');
  await leadingInput.press('Enter');
  await expect(leadingInput).toHaveValue('Auto');
  await expect(strip).toHaveCount(0);

  // Font family change + loadingdone event keep geometry invariant.
  await page.locator('#studio-font-family').selectOption({ label: 'Amiri' });
  await expect(box).toHaveAttribute('data-studio-frame-font-family', 'Amiri');
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.fonts.dispatchEvent(new Event('loadingdone'));
  });
  await page.waitForTimeout(150);
  expect((await storedFrames(page)).find(f => f.id === 'ml-typo')).toMatchObject({ wMm: 62, hMm: 22 });
});

test('QPG round-trip and Browser Print / Server PDF preserve clipped content without printing the red strip', async ({ page }, info) => {
  test.setTimeout(120000);
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await seedFramesAndReload(page, [
    { id: 'ml-overflow', kind: 'text', page: 1, xMm: 22, yMm: 25, wMm: 58, hMm: 22, flip: false, text: LONG_URDU_OVERFLOW, typography },
    { id: 'ml-short', kind: 'text', page: 1, xMm: 100, yMm: 25, wMm: 58, hMm: 25, flip: false, text: SHORT_URDU, typography },
    { id: 'sl-urdu', kind: 'text', page: 1, xMm: 22, yMm: 95, wMm: 58, hMm: 8.5725, flip: false, text: LONG_URDU_SINGLE, singleLine: true, typography },
  ], { legacyTipTap: true });

  await expect(object(page, 'ml-overflow').locator('[data-studio-text-overset="true"]')).toHaveCount(1);
  await expect(object(page, 'ml-short').locator('[data-studio-text-overset="true"]')).toHaveCount(0);
  await expect(object(page, 'sl-urdu').locator('[data-studio-text-overset="true"]')).toHaveCount(0);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-urdu')?.hMm ?? 0).toBeGreaterThan(20);

  // QPG Save As preserves complete unclipped text and fixed multi-line dimensions with no extra flags.
  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.saveAs"]').click();
  const saveDialog = page.locator('[data-studio-qpg-save-as="true"]');
  await expect(saveDialog).toBeVisible();
  await saveDialog.getByRole('textbox', { name: 'QPG file name' }).fill('MultiLine Overset RoundTrip');
  const qpgDownloadPromise = page.waitForEvent('download');
  await saveDialog.getByRole('button', { name: 'Download' }).click();
  const qpgDownload = await qpgDownloadPromise;
  const qpgBytes = readFileSync((await qpgDownload.path())!);
  const qpgData = JSON.parse(qpgBytes.toString('utf8')) as { format: string; version: number; frames: Array<Record<string, unknown>> };
  expect(qpgData.format).toBe('qalam-page');
  expect(qpgData.version).toBe(1);
  const qpgOverflow = qpgData.frames.find(f => f.id === 'ml-overflow')!;
  expect(qpgOverflow.wMm).toBe(58);
  expect(qpgOverflow.hMm).toBe(22);
  expect(qpgOverflow.text).toBe(LONG_URDU_OVERFLOW);
  expect('overset' in qpgOverflow).toBe(false);
  expect('isOverset' in qpgOverflow).toBe(false);

  // Reopen QPG after File -> New -> OK and confirm identical state.
  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.new"]').click();
  await page.getByRole('dialog', { name: 'New Document', exact: true }).getByRole('button', { name: 'OK', exact: true }).click();
  await expect(object(page, 'ml-overflow')).toHaveCount(0);

  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.open"]').click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Browse computer', exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: 'MultiLine Overset RoundTrip.qpg', mimeType: 'application/octet-stream', buffer: qpgBytes });

  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 30000 });
  await expect(object(page, 'ml-overflow').locator('[data-studio-text-overset="true"]')).toHaveCount(1);
  await expect(object(page, 'ml-short').locator('[data-studio-text-overset="true"]')).toHaveCount(0);
  await expect(object(page, 'sl-urdu').locator('[data-studio-text-overset="true"]')).toHaveCount(0);
  const reopened = (await storedFrames(page)).find(f => f.id === 'ml-overflow')!;
  expect(reopened.wMm).toBe(58);
  expect(reopened.hMm).toBe(22);
  expect(reopened.text).toBe(LONG_URDU_OVERFLOW);

  // Browser Print clips multi-line overflow cleanly without emitting any editor overset indicator.
  await page.evaluate(() => {
    const w = window as Window & { __origPrint?: typeof window.print; __printCalled?: number };
    w.__origPrint = window.print;
    w.__printCalled = 0;
    window.print = () => { w.__printCalled = (w.__printCalled ?? 0) + 1; };
  });
  try {
    await page.locator('[data-menu-root="file"]').click();
    await page.locator('[data-menu-action="file.print"]').click();
    await expect.poll(() => page.evaluate(() => (window as Window & { __printCalled?: number }).__printCalled), { timeout: 30000 }).toBe(1);
    await expect(page.locator('[data-studio-print-portal][data-print-waited-fonts="true"]')).toHaveCount(1);
    await page.emulateMedia({ media: 'print' });

    expect(await page.locator('[data-studio-print-portal] [data-studio-text-overset]').count()).toBe(0);
    const printOverflow = await page.locator('[data-studio-print-portal] [data-print-frame-id="ml-overflow"]').evaluate(el => {
      const pageEl = el.closest<HTMLElement>('[data-studio-print-page]')!;
      const scale = pageEl.getBoundingClientRect().width / (parseFloat(pageEl.style.width) || 210);
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        wMm: rect.width / scale,
        hMm: rect.height / scale,
        overflow: style.overflow,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      };
    });
    expect(printOverflow.wMm).toBeCloseTo(58, 1);
    expect(printOverflow.hMm).toBeCloseTo(22, 1);
    expect(printOverflow.overflow).toBe('hidden');
    expect(printOverflow.scrollHeight).toBeGreaterThan(printOverflow.clientHeight);

    const printSingleLine = await page.locator('[data-studio-print-portal] [data-print-frame-id="sl-urdu"]').evaluate(el => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(printSingleLine.scrollHeight).toBeLessThanOrEqual(printSingleLine.clientHeight + 2);
  } finally {
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('afterprint'));
      const w = window as Window & { __origPrint?: typeof window.print };
      if (w.__origPrint) { window.print = w.__origPrint; delete w.__origPrint; }
    });
  }

  // Server PDF exports cleanly without overset strip markup and embeds Mehr Nastaliq Web.
  let pdfStatus = 0;
  let pdfHeaders: Record<string, string> = {};
  let pdfBuffer: Buffer | null = null;
  await page.route('**/api/export-pdf', async route => {
    const response = await route.fetch();
    pdfStatus = response.status();
    pdfHeaders = response.headers();
    pdfBuffer = Buffer.from(await response.body());
    await route.fulfill({ response, body: pdfBuffer });
  });
  const pdfDownloadPromise = page.waitForEvent('download');
  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.downloadPdf"]').click();
  await expect.poll(() => pdfStatus, { timeout: 45000 }).toBe(200);
  const pdfOutPath = info.outputPath('multiline-server.pdf');
  await (await pdfDownloadPromise).saveAs(pdfOutPath);

  expect(pdfHeaders['content-type']).toContain('application/pdf');
  expect(pdfHeaders['x-pdf-font-fallbacks']).toBe('[]');
  expect(pdfHeaders['x-pdf-embedded-fonts']).toContain('MehrNastaliqWeb');
  expect((await PDFDocument.load(pdfBuffer!)).getPageCount()).toBe(1);
  const extractedText = execFileSync('pdftotext', [pdfOutPath, '-']).toString('utf8');
  expect(extractedText).toContain('اردو');
});
