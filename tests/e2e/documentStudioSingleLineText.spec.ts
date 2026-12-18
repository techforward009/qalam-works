import fs from 'fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Editor } from '@tiptap/core';
import { defaultDocumentSettings } from '../../app/tools/document-studio/utils/documentSettings';

const story = (page: Page) => page.locator('.ProseMirror');
const storyJson = (page: Page) => story(page).evaluate(el => (el as HTMLElement & { editor: Editor }).editor.getJSON());
const object = (page: Page, id: string) => page.locator(`[data-studio-frame-id="${id}"]`);
const pxPerMm = 96 / 25.4;

const LONG_URDU_NASTALIQ =
  'پاکستان کی قومی زبان اردو ہے اور قلم پیج میں سنگل لائن ٹیکسٹ باکس اپنی چوڑائی برقرار رکھتے ہوئے نیچے کی طرف خودکار طور پر بڑھتا ہے۔';
const LONG_MIXED_TEXT =
  'Qalam Page سنگل لائن Text Box 2026 میں اردو اور English متن ایک ساتھ خوبصورتی سے wrap ہوتا ہے اور نیچے بڑھتا ہے۔';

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

async function inkBalance(page: Page) {
  return page.locator('[data-studio-single-line-text]').evaluate(el => {
    const node = el as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(node);
    const ink = range.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const above = ink.top - (box.top + (parseFloat(style.borderTopWidth) || 0));
    const below = box.bottom - (parseFloat(style.borderBottomWidth) || 0) - ink.bottom;
    return { above, below, inkTop: ink.top, inkBottom: ink.bottom };
  });
}

async function singleLineDomMetrics(textarea: Locator) {
  return textarea.evaluate(el => {
    const input = el as HTMLTextAreaElement;
    const frameEl = input.closest<HTMLElement>('[data-studio-frame-id]');
    const visibleTextEl = frameEl?.querySelector<HTMLElement>('[data-studio-single-line-text]');
    const range = document.createRange();
    if (visibleTextEl) range.selectNodeContents(visibleTextEl);
    const clientRects = visibleTextEl
      ? [...range.getClientRects()].filter(r => r.width >= 1 && r.height >= 1)
      : [];
    const distinctRows: number[] = [];
    for (const rect of clientRects) {
      if (!distinctRows.some(top => Math.abs(top - rect.top) < 6)) distinctRows.push(rect.top);
    }
    const visibleBox = visibleTextEl?.getBoundingClientRect();
    const inkUnion = visibleTextEl ? range.getBoundingClientRect() : null;
    const computed = getComputedStyle(input);
    const borderBottom = parseFloat(computed.borderBottomWidth) || 0;
    return {
      value: input.value,
      scrollTop: input.scrollTop,
      scrollLeft: input.scrollLeft,
      scrollHeight: input.scrollHeight,
      clientHeight: input.clientHeight,
      offsetHeight: input.offsetHeight,
      offsetWidth: input.offsetWidth,
      overflow: computed.overflow,
      whiteSpace: computed.whiteSpace,
      overflowWrap: computed.overflowWrap,
      lineCount: distinctRows.length,
      inkBottomDeltaPx: visibleBox && inkUnion ? inkUnion.bottom - (visibleBox.bottom - borderBottom) : 0,
    };
  });
}

const LEGACY_TIPTAP_DRAFT = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph' }],
});

async function seedLegacyTipTapLaunch(page: Page) {
  await page.addInitScript((draft) => {
    try {
      localStorage.setItem('qalam-site-language', 'en');
      if (!localStorage.getItem('qalam-document-studio-library-migration-v1')) {
        localStorage.setItem('qalam-document-studio-draft', draft);
      }
    } catch {
      // Ignore non-http opaque origins before navigation.
    }
  }, LEGACY_TIPTAP_DRAFT);
}

test('creates a single-line title box beside an independently styled multiline box', async ({ page }) => {
  // Clicks .ProseMirror directly to verify TipTap story isolation alongside floating frames.
  await seedLegacyTipTapLaunch(page);
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 15000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('qalam-document-studio-active-document-v1'))).not.toBeNull();
  await expect(page.locator('[data-studio-master-default-writing-frame="true"]')).toHaveCount(0);
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' };
  await page.evaluate(typography => {
    const id = localStorage.getItem('qalam-document-studio-active-document-v1')!;
    localStorage.setItem('qalam-studio-frames-v1', JSON.stringify({ [id]: [
      { id: 'multiline', kind: 'text', page: 1, xMm: 25, yMm: 35, wMm: 90, hMm: 25, flip: false, text: 'پہلی سطر', typography },
    ] }));
  }, typography);
  await page.reload();
  const multiline = object(page, 'multiline').locator('textarea[data-studio-text-frame]');
  await expect(multiline).toBeVisible();
  const initialStory = await storyJson(page);

  await page.locator('[data-studio-tool-button="title-text"]').click();
  const objects = page.locator('[data-studio-objects]');
  const bounds = (await objects.boundingBox())!;
  const x = bounds.x + 25 * pxPerMm, y = bounds.y + 75 * pxPerMm;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 90 * pxPerMm, y + 20 * pxPerMm, { steps: 4 }); await page.mouse.up();
  const singleObject = page.locator('[data-studio-text-single-line="true"]').locator('..');
  const single = page.locator('textarea[data-studio-text-frame][data-studio-text-single-line="true"]');
  await expect(single).toBeVisible();
  await expect.poll(async () => (await storedFrames(page)).find(frame => frame.singleLine)?.hMm).toBeCloseTo(8.5725, 3);
  expect((await singleObject.evaluate(el => (el as HTMLElement).offsetHeight))).toBeGreaterThan(28);
  expect((await singleObject.evaluate(el => (el as HTMLElement).offsetHeight))).toBeLessThan(36);
  await single.fill('عنوان ایک سطر');
  await expect.poll(async () => {
    const gap = await inkBalance(page);
    return Math.abs(gap.above - gap.below);
  }).toBeLessThan(2);
  await single.press('Enter');
  await expect(single).toHaveValue('عنوان ایک سطر');
  await single.evaluate(el => {
    const data = new DataTransfer();
    data.setData('text/plain', 'پہلی\nدوسری');
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  });
  await expect(single).toHaveValue(/پہلی دوسری/);
  expect(await storyJson(page)).toEqual(initialStory);

  await single.click();
  const sizeBeforeAmiri = page.getByRole('textbox', { name: 'Size', exact: true });
  await sizeBeforeAmiri.fill('24'); await sizeBeforeAmiri.press('Enter');
  await expect.poll(async () => (await storedFrames(page)).find(frame => frame.singleLine)?.hMm).toBeCloseTo(15.5575, 3);
  await expect.poll(async () => {
    const gap = await inkBalance(page);
    return Math.abs(gap.above - gap.below);
  }).toBeLessThan(2);
  const textBeforeSelect = await single.inputValue();
  await single.press('Control+a');
  await expect(singleObject.locator('[data-studio-line-selection]')).toHaveCount(1);
  const selectionAligned = await singleObject.evaluate(el => {
    const inkNode = el.querySelector('[data-studio-single-line-text]');
    const band = el.querySelector('[data-studio-line-selection]');
    if (!inkNode || !band) return false;
    const range = document.createRange();
    range.selectNodeContents(inkNode);
    const ink = range.getBoundingClientRect();
    const box = band.getBoundingClientRect();
    return box.top < ink.bottom && box.bottom > ink.top && el.querySelectorAll('[data-studio-line-selection]').length === 1;
  });
  expect(selectionAligned).toBe(true);
  await single.evaluate(el => {
    const input = el as HTMLTextAreaElement;
    const end = input.value.length;
    input.setSelectionRange(end, end);
    input.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await expect.poll(() => singleObject.evaluate(el => {
    const inkNode = el.querySelector('[data-studio-single-line-text]');
    const caret = el.querySelector('[data-studio-frame-caret]');
    if (!inkNode || !caret) return false;
    const range = document.createRange();
    range.selectNodeContents(inkNode);
    const ink = range.getBoundingClientRect();
    const box = caret.getBoundingClientRect();
    return box.top < ink.bottom && box.bottom > ink.top;
  })).toBe(true);
  await page.locator('.ProseMirror').click();
  await expect(single).toHaveValue(textBeforeSelect);
  await single.click();
  await expect(single).toHaveValue(textBeforeSelect);
  await page.locator('#studio-font-family').selectOption({ label: 'Amiri' });
  const size = page.getByRole('textbox', { name: 'Size', exact: true });
  await size.fill('24'); await size.press('Enter');
  await page.getByRole('button', { name: 'Colour', exact: true }).click();
  await page.locator('[data-studio-colour-option="Red"]').click();
  await page.locator('[data-studio-geom="align-center"]').click();
  await expect(single).toHaveAttribute('data-studio-frame-font-family', 'Amiri');
  await expect(single).toHaveAttribute('data-studio-frame-font-size-pt', '24');
  await expect(single).toHaveAttribute('data-studio-frame-text-color', '#FF0000');
  await expect(single).toHaveAttribute('data-studio-frame-text-align', 'center');

  await multiline.click(); await multiline.press('End'); await multiline.press('Enter'); await multiline.pressSequentially('دوسری سطر');
  await expect(multiline).toHaveValue(/\n/);
  await page.locator('[data-studio-tool-button="select"]').click();
  await singleObject.click();
  await expect(singleObject.locator('[data-studio-frame-handle]')).toHaveCount(2);
  await expect(singleObject.locator('[data-studio-frame-handle="n"]')).toHaveCount(0);
  await object(page, 'multiline').click();
  await expect(object(page, 'multiline').locator('[data-studio-frame-handle]')).toHaveCount(8);
  await page.locator('[data-studio-tool-button="text"]').click();
  await expect(single).toHaveCSS('white-space', 'pre-wrap');
  await expect(single).toHaveCSS('overflow-wrap', 'break-word');
  await expect(multiline).toHaveCSS('white-space', 'pre-wrap');
  await expect(page.locator('[data-studio-single-line-text]')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(single).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  expect(await storyJson(page)).toEqual(initialStory);
  if (fs.existsSync('/workspace/inpage-reference')) {
    await page.screenshot({ path: '/workspace/inpage-reference/qalam-singleline-multiline-format.png', scale: 'css' });
  }
  expect(await singleObject.count()).toBe(1);
});

test('a horizontal single-line drag is one line tall and a multiline drag keeps its height', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('qalam-site-language', 'en'));
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 15000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('qalam-document-studio-active-document-v1'))).not.toBeNull();
  const objects = page.locator('[data-studio-objects]');
  const bounds = (await objects.boundingBox())!;
  await page.locator('[data-studio-tool-button="title-text"]').click();
  const x = bounds.x + 30 * pxPerMm, y = bounds.y + 110 * pxPerMm;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 70 * pxPerMm, y, { steps: 3 }); await page.mouse.up();
  const single = page.locator('textarea[data-studio-text-single-line="true"]');
  await expect(single).toBeVisible();
  await expect.poll(async () => (await storedFrames(page)).find(frame => frame.singleLine)?.hMm).toBeCloseTo(8.5725, 3);
  expect((await storedFrames(page)).find(frame => frame.singleLine)?.wMm).toBeGreaterThan(60);

  await page.locator('[data-studio-tool-button="textbox"]').click();
  const mx = bounds.x + 30 * pxPerMm, my = bounds.y + 140 * pxPerMm;
  await page.mouse.move(mx, my); await page.mouse.down(); await page.mouse.move(mx + 80 * pxPerMm, my + 20 * pxPerMm, { steps: 4 }); await page.mouse.up();
  const multiline = page.locator('[data-studio-objects]').getByRole('textbox', { name: 'Text box', exact: true });
  await expect(multiline).toBeVisible();
  const multiHeight = (await storedFrames(page)).find(frame => !frame.singleLine)?.hMm ?? 0;
  expect(multiHeight).toBeGreaterThan(18);
  expect(multiHeight).toBeLessThan(22);
});

test('loading a saved single-line frame recalculates natural height without repeated drift', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('qalam-site-language', 'en'));
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 15000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('qalam-document-studio-active-document-v1'))).not.toBeNull();
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await page.evaluate(({ typography, longText }) => {
    const id = localStorage.getItem('qalam-document-studio-active-document-v1')!;
    localStorage.setItem('qalam-studio-frames-v1', JSON.stringify({
      [id]: [
        { id: 'saved-oversized', kind: 'text', page: 1, xMm: 25, yMm: 35, wMm: 80, hMm: 25, flip: false, text: 'محفوظ عنوان', singleLine: true, typography },
        { id: 'saved-clipped', kind: 'text', page: 1, xMm: 25, yMm: 65, wMm: 55, hMm: 8.5725, flip: false, text: longText, singleLine: true, typography },
      ],
    }));
  }, { typography, longText: LONG_URDU_NASTALIQ });
  await page.reload();
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 25000 });

  const shortInput = object(page, 'saved-oversized').locator('textarea[data-studio-text-single-line="true"]');
  const longInput = object(page, 'saved-clipped').locator('textarea[data-studio-text-single-line="true"]');
  await expect(shortInput).toHaveValue('محفوظ عنوان');
  await expect(longInput).toHaveValue(LONG_URDU_NASTALIQ);

  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'saved-oversized')?.hMm).toBeCloseTo(8.5725, 2);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'saved-clipped')?.hMm ?? 0).toBeGreaterThan(20);

  const settledFrames = await storedFrames(page);
  const shortSettled = settledFrames.find(f => f.id === 'saved-oversized')!;
  const longSettled = settledFrames.find(f => f.id === 'saved-clipped')!;
  expect(shortSettled.wMm).toBe(80);
  expect(shortSettled.yMm).toBe(35);
  expect(longSettled.wMm).toBe(55);
  expect(longSettled.yMm).toBe(65);
  const longMetrics = await singleLineDomMetrics(longInput);
  expect(longMetrics.scrollTop).toBe(0);
  expect(longMetrics.scrollHeight).toBeLessThanOrEqual(longMetrics.clientHeight + 1);
  expect(longMetrics.lineCount).toBeGreaterThanOrEqual(3);

  await page.reload();
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 25000 });
  await page.waitForTimeout(250);
  const reloadedFrames = await storedFrames(page);
  const shortReloaded = reloadedFrames.find(f => f.id === 'saved-oversized')!;
  const longReloaded = reloadedFrames.find(f => f.id === 'saved-clipped')!;
  expect(Math.abs(shortReloaded.hMm - shortSettled.hMm)).toBeLessThan(0.05);
  expect(Math.abs(longReloaded.hMm - longSettled.hMm)).toBeLessThan(0.05);
});

test('wraps long Urdu and mixed-script text downward at fixed width, keeps one paragraph, never scrolls, and shrinks on delete', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('qalam-site-language', 'en'));
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 15000 });
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 25000 });

  await page.locator('[data-studio-tool-button="title-text"]').click();
  const bounds = (await page.locator('[data-studio-objects]').boundingBox())!;
  const startX = bounds.x + 30 * pxPerMm;
  const startY = bounds.y + 45 * pxPerMm;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 60 * pxPerMm, startY, { steps: 4 });
  await page.mouse.up();

  const single = page.locator('textarea[data-studio-text-frame][data-studio-text-single-line="true"]');
  await expect(single).toBeVisible();
  await expect.poll(async () => (await storedFrames(page)).find(f => f.singleLine)?.hMm).toBeCloseTo(8.5725, 3);
  const initial = (await storedFrames(page)).find(f => f.singleLine)!;

  await single.fill(LONG_URDU_NASTALIQ);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.singleLine)?.hMm ?? 0).toBeGreaterThan(initial.hMm * 2.2);
  await expect.poll(async () => (await singleLineDomMetrics(single)).scrollHeight <= (await singleLineDomMetrics(single)).clientHeight + 1).toBe(true);

  const urduWrapped = (await storedFrames(page)).find(f => f.singleLine)!;
  const urduMetrics = await singleLineDomMetrics(single);
  expect(Math.abs(urduWrapped.wMm - initial.wMm)).toBeLessThan(0.05);
  expect(Math.abs(urduWrapped.yMm - initial.yMm)).toBeLessThan(0.05);
  expect(urduMetrics.scrollTop).toBe(0);
  expect(urduMetrics.scrollLeft).toBe(0);
  expect(urduMetrics.scrollHeight).toBeLessThanOrEqual(urduMetrics.clientHeight + 1);
  expect(urduMetrics.overflow).toBe('hidden');
  expect(urduMetrics.inkBottomDeltaPx).toBeLessThanOrEqual(2);
  expect(urduMetrics.lineCount).toBeGreaterThanOrEqual(3);
  expect(urduMetrics.value.includes('\n')).toBe(false);

  // Enter never creates a paragraph break; pasted newlines flatten into spaces and continue wrapping downward.
  await single.press('End');
  await single.press('Enter');
  expect((await single.inputValue()).includes('\n')).toBe(false);
  await single.evaluate(el => {
    const data = new DataTransfer();
    data.setData('text/plain', '\nپہلی پٹی\nدوسری پٹی\r\nEnglish 2026');
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  });
  await expect(single).toHaveValue(/پہلی پٹی دوسری پٹی English 2026/);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.singleLine)?.hMm ?? 0).toBeGreaterThan(urduWrapped.hMm);
  const afterPaste = (await storedFrames(page)).find(f => f.singleLine)!;
  const afterPasteMetrics = await singleLineDomMetrics(single);
  expect(Math.abs(afterPaste.wMm - initial.wMm)).toBeLessThan(0.05);
  expect(Math.abs(afterPaste.yMm - initial.yMm)).toBeLessThan(0.05);
  expect(afterPasteMetrics.value.includes('\n')).toBe(false);
  expect(afterPasteMetrics.scrollTop).toBe(0);
  expect(afterPasteMetrics.scrollHeight).toBeLessThanOrEqual(afterPasteMetrics.clientHeight + 1);

  // Deleting back to one short line shrinks the box back down without changing width or top y.
  await single.fill('عنوان');
  await expect.poll(async () => (await storedFrames(page)).find(f => f.singleLine)?.hMm).toBeCloseTo(8.5725, 2);
  const afterDelete = (await storedFrames(page)).find(f => f.singleLine)!;
  expect(Math.abs(afterDelete.wMm - initial.wMm)).toBeLessThan(0.05);
  expect(Math.abs(afterDelete.yMm - initial.yMm)).toBeLessThan(0.05);

  // Mixed Urdu + English wraps smoothly across lines while holding fixed width and growing downward.
  await single.fill(LONG_MIXED_TEXT);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.singleLine)?.hMm ?? 0).toBeGreaterThan(initial.hMm * 1.8);
  await expect.poll(async () => (await singleLineDomMetrics(single)).scrollHeight <= (await singleLineDomMetrics(single)).clientHeight + 1).toBe(true);
  const mixedFrame = (await storedFrames(page)).find(f => f.singleLine)!;
  const mixedMetrics = await singleLineDomMetrics(single);
  expect(Math.abs(mixedFrame.wMm - initial.wMm)).toBeLessThan(0.05);
  expect(Math.abs(mixedFrame.yMm - initial.yMm)).toBeLessThan(0.05);
  expect(mixedMetrics.lineCount).toBeGreaterThanOrEqual(2);
  expect(mixedMetrics.value.includes('\n')).toBe(false);
  expect(mixedMetrics.scrollTop).toBe(0);
  expect(mixedMetrics.scrollHeight).toBeLessThanOrEqual(mixedMetrics.clientHeight + 1);
});

test('recalculates single-line height on horizontal resize, font family, font size, leading, font load, and Undo/Redo', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('qalam-site-language', 'en'));
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 15000 });
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 25000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('qalam-document-studio-active-document-v1'))).not.toBeNull();
  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await page.evaluate(({ typography, longText }) => {
    const id = localStorage.getItem('qalam-document-studio-active-document-v1')!;
    localStorage.setItem('qalam-studio-frames-v1', JSON.stringify({
      [id]: [{ id: 'sl-dynamic', kind: 'text', page: 1, xMm: 25, yMm: 40, wMm: 70, hMm: 8.5725, flip: false, text: longText, singleLine: true, typography }],
    }));
  }, { typography, longText: LONG_URDU_NASTALIQ });
  await page.reload();
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 25000 });

  const frameObj = object(page, 'sl-dynamic');
  const single = frameObj.locator('textarea[data-studio-text-single-line="true"]');
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0).toBeGreaterThan(16);
  const initial = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;

  // Horizontal handles only; narrowing grows height downward and widening shrinks height back.
  await page.locator('[data-studio-tool-button="select"]').click();
  await frameObj.click();
  await expect(frameObj.locator('[data-studio-frame-handle]')).toHaveCount(2);
  await expect(frameObj.locator('[data-studio-frame-handle="e"]')).toHaveCount(1);
  await expect(frameObj.locator('[data-studio-frame-handle="w"]')).toHaveCount(1);
  await expect(frameObj.locator('[data-studio-frame-handle="n"]')).toHaveCount(0);
  await expect(frameObj.locator('[data-studio-frame-handle="s"]')).toHaveCount(0);

  const eHandle = (await frameObj.locator('[data-studio-frame-handle="e"]').boundingBox())!;
  await page.mouse.move(eHandle.x + eHandle.width / 2, eHandle.y + eHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(eHandle.x - 28 * pxPerMm, eHandle.y + eHandle.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.wMm ?? 70).toBeLessThan(50);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0).toBeGreaterThan(initial.hMm + 4);
  const narrowed = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;
  expect(Math.abs(narrowed.yMm - initial.yMm)).toBeLessThan(0.1);

  const widenedHandle = (await frameObj.locator('[data-studio-frame-handle="e"]').boundingBox())!;
  await page.mouse.move(widenedHandle.x + widenedHandle.width / 2, widenedHandle.y + widenedHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(widenedHandle.x + 55 * pxPerMm, widenedHandle.y + widenedHandle.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.wMm ?? 0).toBeGreaterThan(85);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 99).toBeLessThan(narrowed.hMm - 5);
  const widened = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;
  expect(Math.abs(widened.yMm - initial.yMm)).toBeLessThan(0.1);

  // Switch to Text tool and test font family, font size, leading, and font load event.
  await page.locator('[data-studio-tool-button="text"]').click();
  await single.click();
  await page.locator('#studio-font-family').selectOption({ label: 'Amiri' });
  await expect(single).toHaveAttribute('data-studio-frame-font-family', 'Amiri');
  await expect.poll(async () => (await singleLineDomMetrics(single)).scrollHeight <= (await singleLineDomMetrics(single)).clientHeight + 1).toBe(true);
  const amiri12 = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;
  expect(Math.abs(amiri12.wMm - widened.wMm)).toBeLessThan(0.1);

  const sizeInput = page.getByRole('textbox', { name: 'Size', exact: true });
  await sizeInput.fill('24');
  await sizeInput.press('Enter');
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0).toBeGreaterThan(amiri12.hMm * 1.5);
  const amiri24Auto = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;
  expect(Math.abs(amiri24Auto.wMm - widened.wMm)).toBeLessThan(0.1);

  const leadingInput = page.locator('[data-studio-leading]');
  await leadingInput.fill('42');
  await leadingInput.press('Enter');
  await expect(page.locator('[data-studio-formatting-notice]')).toHaveCount(0);
  await expect(leadingInput).toHaveValue('42pt');
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0).toBeGreaterThan(amiri24Auto.hMm + 5);
  const amiri24Lead42 = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;
  expect(Math.abs(amiri24Lead42.wMm - widened.wMm)).toBeLessThan(0.1);

  await leadingInput.fill('Auto');
  await leadingInput.press('Enter');
  await expect(leadingInput).toHaveValue('Auto');
  await expect.poll(async () => Math.abs(((await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0) - amiri24Auto.hMm)).toBeLessThan(0.3);

  await page.evaluate(async () => {
    await document.fonts.ready;
    document.fonts.dispatchEvent(new Event('loadingdone'));
  });
  await page.waitForTimeout(150);
  const afterFontEvent = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!;
  expect(Math.abs(afterFontEvent.hMm - amiri24Auto.hMm)).toBeLessThan(0.3);

  // Undo and Redo restore both text and synchronized height cleanly in a single step.
  await single.click();
  await single.fill('مختصر عنوان');
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 99).toBeLessThan(20);
  const shortHeight = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!.hMm;
  await single.focus();
  await single.press('End');
  await single.evaluate(el => {
    const data = new DataTransfer();
    data.setData('text/plain', ' اور یہ طویل اردو جملہ ہے جو متعدد سطروں میں پھیل کر باکس کی اونچائی بڑھاتا ہے');
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  });
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0).toBeGreaterThan(shortHeight + 10);
  const expandedHeight = (await storedFrames(page)).find(f => f.id === 'sl-dynamic')!.hMm;

  await single.press('Control+z');
  await expect(single).toHaveValue('مختصر عنوان');
  await expect.poll(async () => Math.abs(((await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0) - shortHeight)).toBeLessThan(0.1);

  await single.press('Control+Shift+z');
  await expect(single).toHaveValue(/متعدد سطروں/);
  await expect.poll(async () => Math.abs(((await storedFrames(page)).find(f => f.id === 'sl-dynamic')?.hMm ?? 0) - expandedHeight)).toBeLessThan(0.1);
});

test('QPG round-trip and Editor/Print/Server PDF parity preserve single-line width and wrapped height', async ({ page }, info) => {
  test.setTimeout(120000);
  // Verifies backward-compatible QPG v1 serialization and round-trip without Master Page objects.
  await seedLegacyTipTapLaunch(page);
  await page.goto('/tools/document-studio');
  await expect(story(page)).toBeEditable({ timeout: 25000 });
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 30000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('qalam-document-studio-active-document-v1'))).not.toBeNull();
  await expect(page.locator('[data-studio-master-default-writing-frame="true"]')).toHaveCount(0);

  const typography = { ...defaultDocumentSettings().typography, defaultRtlFontId: 'mehr-nastaliq-web' as const };
  await page.evaluate(({ typography, urduText, mixedText }) => {
    const id = localStorage.getItem('qalam-document-studio-active-document-v1')!;
    localStorage.setItem('qalam-studio-frames-v1', JSON.stringify({
      [id]: [
        { id: 'single-urdu', kind: 'text', page: 1, xMm: 22, yMm: 28, wMm: 58, hMm: 8.5725, flip: false, text: urduText, singleLine: true, typography },
        { id: 'single-mixed', kind: 'text', page: 1, xMm: 22, yMm: 95, wMm: 62, hMm: 8.5725, flip: false, text: mixedText, singleLine: true, typography },
        { id: 'multiline-ref', kind: 'text', page: 1, xMm: 100, yMm: 28, wMm: 60, hMm: 25, flip: false, text: 'پہلی سطر\nدوسری سطر', typography },
      ],
    }));
  }, { typography, urduText: LONG_URDU_NASTALIQ, mixedText: LONG_MIXED_TEXT });
  await page.reload();
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 30000 });

  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'single-urdu')?.hMm ?? 0).toBeGreaterThan(22);
  await expect.poll(async () => (await storedFrames(page)).find(f => f.id === 'single-mixed')?.hMm ?? 0).toBeGreaterThan(16);

  const urduBox = object(page, 'single-urdu').locator('textarea[data-studio-text-single-line="true"]');
  const mixedBox = object(page, 'single-mixed').locator('textarea[data-studio-text-single-line="true"]');
  await expect.poll(async () => (await singleLineDomMetrics(urduBox)).scrollHeight <= (await singleLineDomMetrics(urduBox)).clientHeight + 1).toBe(true);
  await expect.poll(async () => (await singleLineDomMetrics(mixedBox)).scrollHeight <= (await singleLineDomMetrics(mixedBox)).clientHeight + 1).toBe(true);

  const framesBeforeSave = await storedFrames(page);
  const urduBefore = framesBeforeSave.find(f => f.id === 'single-urdu')!;
  const mixedBefore = framesBeforeSave.find(f => f.id === 'single-mixed')!;
  const multiBefore = framesBeforeSave.find(f => f.id === 'multiline-ref')!;
  expect(multiBefore.hMm).toBe(25);
  expect(urduBefore.wMm).toBe(58);
  expect(mixedBefore.wMm).toBe(62);

  const urduEditorMetrics = await singleLineDomMetrics(urduBox);
  const mixedEditorMetrics = await singleLineDomMetrics(mixedBox);

  // QPG Save As and reopen round-trip with no schema changes or repeated drift.
  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.saveAs"]').click();
  const saveDialog = page.locator('[data-studio-qpg-save-as="true"]');
  await expect(saveDialog).toBeVisible();
  await saveDialog.getByRole('textbox', { name: 'QPG file name' }).fill('SingleLine AutoHeight Parity');
  const qpgDownloadPromise = page.waitForEvent('download');
  await saveDialog.getByRole('button', { name: 'Download' }).click();
  const qpgDownload = await qpgDownloadPromise;
  const qpgPath = await qpgDownload.path();
  const qpgBytes = fs.readFileSync(qpgPath!);
  const qpgData = JSON.parse(qpgBytes.toString('utf8')) as { format: string; version: number; frames: Array<Record<string, unknown>> };
  expect(qpgData.format).toBe('qalam-page');
  expect(qpgData.version).toBe(1);
  const qpgUrdu = qpgData.frames.find(f => f.id === 'single-urdu')!;
  expect(qpgUrdu.wMm).toBe(58);
  expect(Math.abs(Number(qpgUrdu.hMm) - urduBefore.hMm)).toBeLessThan(0.05);
  expect('autoHeight' in qpgUrdu).toBe(false);

  // New document clears old boxes; File -> Open -> Browse computer restores identical geometry.
  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.new"]').click();
  await page.getByRole('dialog', { name: 'New Document', exact: true }).getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.locator('[data-studio-frame-id="single-urdu"]')).toHaveCount(0);

  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.open"]').click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Browse computer', exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: 'SingleLine AutoHeight Parity.qpg', mimeType: 'application/octet-stream', buffer: qpgBytes });

  await expect(object(page, 'single-urdu')).toHaveCount(1);
  await expect(object(page, 'single-mixed')).toHaveCount(1);
  await expect(story(page)).toHaveAttribute('data-studio-font-layout', 'ready', { timeout: 30000 });
  await page.waitForTimeout(250);
  const framesAfterReopen = await storedFrames(page);
  const urduReopened = framesAfterReopen.find(f => f.id === 'single-urdu')!;
  const mixedReopened = framesAfterReopen.find(f => f.id === 'single-mixed')!;
  expect(Math.abs(urduReopened.wMm - urduBefore.wMm)).toBeLessThan(0.05);
  expect(Math.abs(urduReopened.yMm - urduBefore.yMm)).toBeLessThan(0.05);
  expect(Math.abs(urduReopened.hMm - urduBefore.hMm)).toBeLessThan(0.05);
  expect(Math.abs(mixedReopened.hMm - mixedBefore.hMm)).toBeLessThan(0.05);

  // Browser Print parity: fixed width, pre-wrap wrapping, matching height & line distribution, 1 logical container.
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

    const measurePrintFrame = async (id: string) =>
      page.locator(`[data-studio-print-portal] [data-print-frame-id="${id}"]`).evaluate(node => {
        const el = node as HTMLElement;
        const pageEl = el.closest<HTMLElement>('[data-studio-print-page]')!;
        const scale = pageEl.getBoundingClientRect().width / (parseFloat(pageEl.style.width) || 210);
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const range = document.createRange();
        range.selectNodeContents(el);
        const rows: number[] = [];
        for (const r of range.getClientRects()) {
          if (r.width >= 1 && r.height >= 1 && !rows.some(t => Math.abs(t - r.top) < 6)) rows.push(r.top);
        }
        return {
          singleLineAttr: el.getAttribute('data-print-frame-single-line'),
          pCount: el.querySelectorAll('p').length,
          whiteSpace: style.whiteSpace,
          overflowWrap: style.overflowWrap,
          wMm: rect.width / scale,
          hMm: rect.height / scale,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          lineCount: rows.length,
          text: el.textContent ?? '',
        };
      });

    const urduPrint = await measurePrintFrame('single-urdu');
    const mixedPrint = await measurePrintFrame('single-mixed');
    expect(urduPrint.singleLineAttr).toBe('true');
    expect(urduPrint.pCount).toBe(0);
    expect(urduPrint.whiteSpace).toBe('pre-wrap');
    expect(urduPrint.overflowWrap).toBe('break-word');
    expect(Math.abs(urduPrint.wMm - urduBefore.wMm)).toBeLessThan(0.25);
    expect(Math.abs(urduPrint.hMm - urduBefore.hMm)).toBeLessThan(0.3);
    expect(urduPrint.scrollHeight).toBeLessThanOrEqual(urduPrint.clientHeight + 2);
    expect(urduPrint.lineCount).toBe(urduEditorMetrics.lineCount);
    expect(urduPrint.text).toContain('خودکار طور پر بڑھتا ہے');

    expect(mixedPrint.singleLineAttr).toBe('true');
    expect(mixedPrint.pCount).toBe(0);
    expect(mixedPrint.whiteSpace).toBe('pre-wrap');
    expect(Math.abs(mixedPrint.wMm - mixedBefore.wMm)).toBeLessThan(0.25);
    expect(Math.abs(mixedPrint.hMm - mixedBefore.hMm)).toBeLessThan(0.3);
    expect(mixedPrint.scrollHeight).toBeLessThanOrEqual(mixedPrint.clientHeight + 2);
    expect(mixedPrint.lineCount).toBe(mixedEditorMetrics.lineCount);
    expect(mixedPrint.text).toContain('Qalam Page');
  } finally {
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('afterprint'));
      const w = window as Window & { __origPrint?: typeof window.print };
      if (w.__origPrint) { window.print = w.__origPrint; delete w.__origPrint; }
    });
  }

  // Server PDF parity: real POST /api/export-pdf with embedded fonts and zero fallbacks.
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
  const pdfDownload = await pdfDownloadPromise;
  const pdfOutPath = info.outputPath('singleline-server.pdf');
  await pdfDownload.saveAs(pdfOutPath);

  expect(pdfHeaders['content-type']).toContain('application/pdf');
  expect(pdfHeaders['x-pdf-font-fallbacks']).toBe('[]');
  expect(pdfHeaders['x-pdf-embedded-fonts']).toContain('MehrNastaliqWeb');
  expect(pdfBuffer).toBeTruthy();
  const loadedPdf = await PDFDocument.load(pdfBuffer!);
  expect(loadedPdf.getPageCount()).toBe(1);
  const extractedPdfText = execFileSync('pdftotext', [pdfOutPath, '-']).toString('utf8');
  expect(extractedPdfText).toContain('Qalam Page');
  expect(extractedPdfText).toContain('Text Box');
  expect(extractedPdfText).toContain('English');
  expect(extractedPdfText).toContain('2026');
  expect(extractedPdfText).toContain('wrap');
  expect(extractedPdfText).toContain('پاکستان');
  expect(extractedPdfText).toContain('اردو');
  // Poppler's pdftotext splits stacked Nastaliq ligatures like خودکار across X/nuqta glyphs ("ودکار").
  expect(extractedPdfText).toContain('ودکار');
});
