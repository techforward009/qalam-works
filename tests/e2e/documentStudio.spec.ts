import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { unicodeInpage } from "../fixtures/inpage";
import { TINY_PNG_BASE64 } from "./fixtures/tinyPng";

const URL = "/tools/document-studio";
const ENGLISH = "Document Studio browser acceptance text.";
const URDU = "یہ دستاویز اسٹوڈیو کی براؤزر جانچ ہے۔";

const LEGACY_TIPTAP_DRAFT = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph" }],
});

async function openStudio(page: Page, language: "en" | "ur" = "en", options?: { legacyTipTap?: boolean }) {
  await page.addInitScript(({ value, legacyTipTap, draft }) => {
    try {
      localStorage.setItem("qalam-site-language", value);
      if (legacyTipTap && !localStorage.getItem("qalam-document-studio-library-migration-v1")) {
        localStorage.setItem("qalam-document-studio-draft", draft);
      }
    } catch {
      // Ignore non-http opaque origins before navigation.
    }
  }, { value: language, legacyTipTap: Boolean(options?.legacyTipTap), draft: LEGACY_TIPTAP_DRAFT });
  await page.goto(URL);
  await expect(page.getByRole("textbox", { name: "Document editor" })).toBeVisible();
  await expect(page.locator(".ProseMirror")).toBeEditable();
  // Wait for the initial saved-document load before any test inserts text.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("qalam-document-studio-active-document-v1"))).not.toBeNull();
  if (options?.legacyTipTap) {
    await expect(page.locator('[data-studio-master-default-writing-frame="true"]')).toHaveCount(0);
  }
}

/** Enter and typing only apply after the text tool owns the canvas, matching InPage. */
async function focusStory(page: Page) {
  await page.locator('[data-studio-tool-button="text"]').click();
  await page.locator(".ProseMirror").click();
  await expect(page.locator(".ProseMirror")).toBeFocused();
}

/** File → Open no longer has "Open InPage file…"; use Files of type → InPage → Open. */
async function openInPageThroughLibrary(page: Page, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) {
  await page.locator('[data-menu-root="file"]').click();
  await page.locator('[data-menu-action="file.open"]').click();
  const library = page.locator('[data-studio-open-dialog]');
  const chooserPromise = page.waitForEvent("filechooser");
  await library.getByRole("combobox", { name: "Files of type" }).selectOption("inpage");
  await library.getByRole("button", { name: "Open", exact: true }).click();
  await (await chooserPromise).setFiles(files);
}

/** Insert → Picture opens the native picker; feed it through the filechooser event. */
async function insertPicture(page: Page, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) {
  await page.locator('[data-studio-tool-button="text"]').click();
  await page.locator(".ProseMirror").click();
  await page.locator('[data-menu-root="insert"]').click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.locator('[data-menu-action="insert.image"]').click(),
  ]);
  await chooser.setFiles(files);
}

async function imageAction(page: Page, label: string) {
  await page.locator('[data-studio-tool-button="text"]').click();
  await page.locator(".ProseMirror img.qalam-document-image").click({ button: "right" });
  await page.locator('[data-studio-image-menu="true"]').getByRole("menuitem", { name: label, exact: true }).click();
}

async function replaceEditorContent(page: Page, text: string) {
  const editor = page.locator(".ProseMirror");
  await page.locator('[data-studio-tool-button="text"]').click();
  await editor.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(text);
  await expect(editor).toContainText(text);
  return editor;
}

/** Wide menus open flyouts on mouse hover; below 640px the menu bar renders
 * submenus as tap accordions (DocumentMenuBar `inlineSubmenus`), so phones tap. */
async function openSubmenu(page: Page, id: string) {
  const trigger = page.locator(`[data-menu-submenu="${id}"]`);
  if ((page.viewportSize()?.width ?? Infinity) < 640) await trigger.tap();
  else await trigger.hover();
}

async function downloadAction(page: Page, action: "file.downloadDocx" | "file.downloadPdf") {
  await page.locator('[data-menu-root="file"]').click();
  await openSubmenu(page, "file.download");
  await expect(page.locator(`[data-menu-action="${action}"]`)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(`[data-menu-action="${action}"]`).click(),
  ]);
  const stream = await download.createReadStream();
  let size = 0;
  for await (const chunk of stream ?? []) size += (chunk as Buffer).length;
  expect(size).toBeGreaterThan(0);
  return download;
}

type LayoutBox = { x: number; y: number; right: number; bottom: number; width: number; height: number };

async function imageAndFirstLine(page: Page): Promise<{ image: LayoutBox; line: LayoutBox }> {
  const layout = await page.evaluate(() => {
    const imageEl = document.querySelector(".ProseMirror img.qalam-document-image");
    if (!imageEl) return null;
    const container = (imageEl.closest("[data-resize-container]") ?? imageEl) as HTMLElement;
    const prose = document.querySelector(".ProseMirror");
    if (!prose) return null;
    const imageBox = container.getBoundingClientRect();
    const paragraphs = [...prose.querySelectorAll("p")];
    const paragraph = prose.querySelector("p.qalam-image-wrap-beside")
      ?? paragraphs.find((node) => (node.textContent ?? "").trim().length > 40)
      ?? paragraphs.find((node) => (node.textContent ?? "").trim().length > 0);
    if (!paragraph) return null;
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    let line: DOMRect | null = null;
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!(node.textContent ?? "").trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()];
      line = rects.find((rect) => rect.bottom > imageBox.y + 4 && rect.y < imageBox.bottom - 4) ?? rects[0] ?? null;
      if (line) break;
    }
    if (!line) return null;
    const box = (rect: DOMRectReadOnly) => ({
      x: rect.x,
      y: rect.y,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    });
    return { image: box(imageBox), line: box(line) };
  });
  if (!layout) throw new Error("Could not measure image and wrapping paragraph line box.");
  return layout;
}

const WRAP_PARAGRAPH = "The Qalam Works document wraps this paragraph beside the picture so the first line sits next to the image rather than below it. Additional sentences keep the column of text tall enough to occupy the side of the raster on both desktop and mobile viewports.";

test.describe("Document Studio v1 browser smoke", () => {
  test("new documents focus a blinking first-line caret without a page click", async ({ page }) => {
    await openStudio(page);
    const masterHost = page.locator('[data-studio-master-default-writing-frame="true"]').first();
    const masterInput = masterHost.locator('textarea[data-studio-text-frame="true"]');
    const caret = masterHost.locator("[data-studio-frame-caret]");
    await expect(masterInput).toBeFocused();
    await expect(page.locator(".ProseMirror")).not.toBeFocused();
    await expect(page.locator('[data-studio-tool-button="text"]')).toHaveAttribute("aria-pressed", "true");
    await expect(caret).toBeVisible();
    await expect(caret).not.toHaveCSS("animation-name", "none");
    await expect(caret).toHaveCSS("animation-duration", "1.06s");
    // New must leave Arrow mode, including when it was explicitly chosen.
    await page.locator('[data-studio-tool-button="select"]').click();
    await expect(caret).toHaveCount(0);
    await page.locator('[data-menu-root="file"]').click();
    await page.locator('[data-menu-action="file.new"]').click();
    const dialog = page.getByRole("dialog", { name: "New Document", exact: true });
    await dialog.getByRole("button", { name: "OK", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(masterInput).toBeFocused();
    await expect(page.locator(".ProseMirror")).not.toBeFocused();
    await expect(page.locator('[data-studio-tool-button="text"]')).toHaveAttribute("aria-pressed", "true");
    await expect(caret).toBeVisible();
    await expect(caret).not.toHaveCSS("animation-name", "none");
    await expect.poll(() => masterHost.evaluate((host) => {
      const box = host.getBoundingClientRect();
      const c = host.querySelector("[data-studio-frame-caret]")?.getBoundingClientRect();
      return c ? c.top - box.top : 999;
    })).toBeLessThanOrEqual(8);
  });

  test("blank paragraphs advance the caret onto page two and stay visible", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    const story=page.locator(".ProseMirror");
    await focusStory(page);
    for(let n=0;n<40;n++)await page.keyboard.press("Enter");
    await expect(story.locator("p")).toHaveCount(41);
    await expect(page.locator('[data-studio-page-paper="2"]')).toBeAttached();
    await expect.poll(()=>story.evaluate(root=>{
      const p=root.querySelector("p:last-child")!.getBoundingClientRect();
      const c=document.querySelector("[data-studio-caret]")?.getBoundingClientRect();
      const clip=root.closest("[data-studio-scroller]")!.getBoundingClientRect();
      return c?{aligned:Math.abs(c.top-p.top)<=2,visible:c.top>=clip.top&&c.bottom<=clip.bottom}:{aligned:false,visible:false};
    })).toEqual({aligned:true,visible:true});
  });

  test("clicking a lower blank paragraph places the caret on that line", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    const story=page.locator(".ProseMirror");
    await focusStory(page);
    for(let n=0;n<5;n++)await page.keyboard.press("Enter");
    const lower=story.locator("p").nth(3);
    await story.evaluate(el=>(el as HTMLElement).blur());
    await lower.click();
    await expect(story).toBeFocused();
    await expect.poll(()=>lower.evaluate(p=>{
      const c=document.querySelector("[data-studio-caret]")?.getBoundingClientRect();
      return c?Math.abs(c.top-p.getBoundingClientRect().top):999;
    })).toBeLessThanOrEqual(2);
    await page.keyboard.type("x");
    await expect(lower).toHaveText("x");
  });

  test("Facing Pages is enabled as a view-only choice", async ({ page }) => {
    await openStudio(page,"ur");
    await page.locator('[data-menu-root="file"]').click();
    await page.locator('[data-menu-action="file.new"]').click();
    const dialog=page.getByRole("dialog",{name:"New Document",exact:true});
    await dialog.getByLabel("Double Sided",{exact:true}).check();
    await expect(dialog.getByRole("checkbox",{name:/Facing Pages/})).toBeEnabled();
    await dialog.getByRole("checkbox",{name:/Facing Pages/}).check();
    await dialog.getByRole("button",{name:"OK",exact:true}).click();
    await expect(page.locator("[data-studio-view]")).toHaveAttribute("data-studio-view","facing");
  });

  test("imports InPage fixture page setup as A5 starting at page 77", async ({ page }) => {
    await openStudio(page);
    await openInPageThroughLibrary(page, path.resolve("tests/fixtures/inpage/hadiyat.inp"));
    const imported = page.getByRole("dialog", { name: "Additional InPage stories", exact: true });
    await expect(imported).toBeVisible();
    await imported.getByRole("button", { name: "Close", exact: true }).click();
    const paper = page.locator('[data-studio-page-paper]').first();
    await expect(paper).toBeAttached();
    const box = (await paper.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(839054 / 1190550, 2);
    await expect(page.locator('[data-studio-page-label]')).toHaveText(/^77\//);
    const root = page.locator('[data-studio-print-root]');
    await expect.poll(() => root.getAttribute("data-print-margin-top-mm")).not.toBeNull();
    expect(Number(await root.getAttribute("data-print-margin-top-mm")) * 72 / 25.4).toBeCloseTo(50.976, 3);
    await page.reload();
    await expect(page.locator('[data-studio-page-label]')).toHaveText(/^77\//);
    expect(Number(await page.locator('[data-studio-print-root]').getAttribute("data-page-width-mm")) * 72 / 25.4).toBeCloseTo(419.527, 3);
  });

  test("opens generated InPage text as a new document and offers other stories for copying", async ({ page }) => {
    await openStudio(page, "ur", { legacyTipTap: true });
    await expect.poll(() => page.evaluate(() => localStorage.getItem("qalam-document-studio-active-document-v1"))).not.toBeNull();
    await replaceEditorContent(page, "Existing document stays saved");
    const previousId = await page.evaluate(() => localStorage.getItem("qalam-document-studio-active-document-v1"));
    await openInPageThroughLibrary(page, { name: "sample.inp", mimeType: "application/octet-stream", buffer: unicodeInpage([["سرخی"], [], ["یہ مرکزی کہانی ہے۔", "یہ دوسرا پیراگراف ہے۔"]], "پرانی عبارت جو درآمد نہیں ہونی چاہیے\r") });
    const dialog = page.getByRole("dialog", { name: "Additional InPage stories", exact: true });
    await expect(dialog).toBeVisible();
    const story = page.locator(".ProseMirror");
    await expect(story.locator("p")).toHaveCount(2);
    await expect(story).toContainText("یہ مرکزی کہانی ہے۔");
    await expect(story).toContainText("یہ دوسرا پیراگراف ہے۔");
    await expect(story).not.toContainText("پرانی عبارت");
    await expect(dialog.getByRole("button", { name: "Copy story 1" })).toBeVisible();
    await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (window as unknown as { copiedInpage: string }).copiedInpage = text; } } }); });
    await dialog.getByRole("button", { name: "Copy story 1" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { copiedInpage: string }).copiedInpage)).toBe("سرخی");
    const importedId = await page.evaluate(() => localStorage.getItem("qalam-document-studio-active-document-v1"));
    expect(importedId).not.toBe(previousId);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator('[data-studio-print-root]')).toHaveAttribute("data-page-width-mm", "210");
    await expect(page.locator('[data-studio-page-label]')).toHaveText(/^1\//);
    await page.locator('[data-menu-root="file"]').click();
    await page.locator('[data-menu-action="file.open"]').click();
    await expect(page.getByRole("dialog").getByText("Untitled document", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog").getByText("sample", { exact: true })).toBeVisible();
  });

  for (const pt of [12, 36]) {
    test(`Mehr ${pt}pt Auto uses point line pitch and keeps first ink below the top margin`, async ({ page }) => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await openStudio(page, "ur", { legacyTipTap: true });
      const story = await replaceEditorContent(page, "السلام علیکم اللہ وبرکاتہ");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("السلام علیکم اللہ وبرکاتہ");
      await page.keyboard.press("Control+A");
      await page.locator('[data-studio-font-family]').selectOption({ label: "Mehr Nastaliq Web" });
      await page.locator('[data-studio-font-size]').fill(String(pt));
      await page.locator('[data-studio-font-size]').press("Enter");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await expect.poll(() => story.locator("p").first().evaluate((p) => {
        const root=p.closest<HTMLElement>(".ProseMirror")!,scale=root.getBoundingClientRect().width/root.offsetWidth;
        const margin=root.getBoundingClientRect().top+parseFloat(getComputedStyle(root).paddingTop)*scale;
        const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),ctx=document.createElement("canvas").getContext("2d")!;
        const ink:{top:number;bottom:number}[]=[];
        for(let node=walker.nextNode();node;node=walker.nextNode()){
          const range=document.createRange();range.selectNodeContents(node);ctx.font=getComputedStyle(node.parentElement!).font;
          const m=ctx.measureText(node.textContent!);
          for(const r of range.getClientRects()) if(r.width>1)ink.push({top:r.top+(m.fontBoundingBoxAscent-m.actualBoundingBoxAscent)*scale,bottom:r.top+(m.fontBoundingBoxAscent+m.actualBoundingBoxDescent)*scale});
        }
        ink.sort((a,b)=>a.top-b.top);
        return ink.length>=2&&ink[0].top>=margin-1;
      })).toBe(true);
      await expect.poll(()=>story.locator("p").first().evaluate(el=>parseFloat(getComputedStyle(el).lineHeight))).toBeCloseTo(pt*1.65*4/3,1);
      const leading=page.locator('[data-studio-leading]');await leading.fill("20pt");await leading.press("Enter");
      await expect(story.locator("p").first()).toHaveAttribute("data-leading", JSON.stringify({mode:"points",value:20}));
    });
  }

  test("RTL caret follows the DOM selection at styled line ends and grows at 36pt", async ({ page }) => {
    await openStudio(page, "ur", { legacyTipTap: true });
    const story = await replaceEditorContent(page, "السلام علیکم اللہ وبرکاتہ");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const size = page.locator('[data-studio-font-size]');
    await page.keyboard.press("Control+A");
    await size.fill("18");
    await size.press("Enter");
    await story.click();
    await page.keyboard.press("End");
    const caret = page.locator('[data-studio-caret]');
    await expect(caret).toBeVisible();
    const expectPosition = async () => {
      await expect.poll(() => page.evaluate(() => {
        const selection = window.getSelection();
        if (!selection?.rangeCount || !selection.isCollapsed) return 999;
        const rects = selection.getRangeAt(0).getClientRects();
        const real = rects.length ? rects[rects.length - 1] : null;
        const drawn = document.querySelector('[data-studio-caret]')?.getBoundingClientRect();
        // RTL ink ends one screen pixel before the real caret point; its
        // two-pixel width deliberately extends leftwards.
        return real && drawn ? Math.abs(drawn.right - (real.left - 1)) : 999;
      })).toBeLessThanOrEqual(1);
    };
    await expectPosition();
    const smallHeight = (await caret.boundingBox())!.height;
    await page.keyboard.press("Control+A");
    await size.fill("36");
    await size.press("Enter");
    await story.click();
    await page.keyboard.press("End");
    await expectPosition();
    await expect.poll(async () => (await caret.boundingBox())?.height ?? 0).toBeGreaterThan(smallHeight * 1.5);
    await page.keyboard.press("Control+End");
    await expectPosition();
    await expect(story).toContainText("السلام علیکم اللہ وبرکاتہ");
  });

  test("Arrow is inactive for typing when selected and story ligatures stay enabled", async ({ page }) => {
    await openStudio(page);
    const story = page.locator(".ProseMirror");
    const before = await story.textContent();
    await page.locator('[data-studio-tool-button="select"]').click();
    await expect(page.locator('[data-studio-tool-button="select"]')).toHaveAttribute("aria-pressed", "true");
    await expect(story).not.toBeFocused();
    await expect(page.locator('[data-studio-caret]')).toHaveCount(0);
    await page.keyboard.type("abc");
    await expect(story).toHaveText(before ?? "");
    await expect(story).not.toBeFocused();
    await expect(story).toHaveCSS("font-variant-ligatures", "normal");
    await expect(story).toHaveCSS("font-feature-settings", "normal");
  });

  test("Textbox drag creates a frame and switches to IBEAM for immediate typing", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openStudio(page);
    await page.locator('[data-studio-tool-button="textbox"]').click();
    const layer = page.locator('[data-studio-objects]');
    await expect(layer).toHaveCSS("cursor", "crosshair");
    const box = (await layer.boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + 150);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 250, { steps: 8 });
    await page.mouse.up();
    const frame = page.locator('[data-studio-frame="text"]');
    await expect(frame).toHaveCount(1);
    await expect(page.locator('[data-studio-tool-button="text"]')).toHaveAttribute("aria-pressed", "true");
    await expect(frame.locator("textarea")).toBeFocused();
    await page.keyboard.type("abc");
    await expect(frame.locator("textarea")).toHaveValue("abc");
    await expect(frame.locator("textarea")).toHaveCSS("font-variant-ligatures", "normal");
    await expect(frame.locator("textarea")).toHaveCSS("font-feature-settings", "normal");
    await expect(frame.locator("textarea")).toHaveCSS("border", "1px solid rgb(0, 0, 0)");
    await page.locator('[data-studio-tool-button="select"]').click();
    await page.keyboard.press("Escape");
    await expect(frame.locator('[data-studio-frame-handle]')).toHaveCount(0);
    await expect(frame.locator("textarea")).toHaveCSS("border", "1px solid rgb(0, 0, 0)");
    await expect(page.locator(".ProseMirror")).not.toContainText("abc");
  });

  test("Textbox click without dragging creates nothing", async ({ page }) => {
    await openStudio(page);
    await page.locator('[data-studio-tool-button="textbox"]').click();
    await page.locator('[data-studio-objects]').click({ position: { x: 100, y: 150 } });
    await expect(page.locator('[data-studio-frame]')).toHaveCount(0);
    await expect(page.locator('[data-studio-tool-button="textbox"]')).toHaveAttribute("aria-pressed", "true");
  });

  test("IBEAM edits the story without drawing a text frame", async ({ page }) => {
    await openStudio(page, "ur", { legacyTipTap: true });
    const tool = page.locator('[data-studio-tool-button="text"]');
    await tool.click();
    const editor = page.locator(".ProseMirror");
    const pageArea = page.locator('[data-studio-page-paper]').first();
    const box = (await pageArea.boundingBox())!;
    const x = Math.min(300, box.x + 100);
    const y = box.y + 100;
    await expect(page.locator('[data-studio-objects]')).toHaveCSS("pointer-events", "none");
    await expect.poll(() => page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, { x, y })).toBe("text");
    await page.mouse.click(x, y);
    await expect(editor).toBeFocused();
    await expect(page.locator('[data-studio-frame]')).toHaveCount(0);
    await page.keyboard.type("abc");
    await expect(editor).toContainText("abc");
    await expect(tool).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-studio-frame]')).toHaveCount(0);
  });

  test("IBEAM edits an existing text box without creating another", async ({ page }) => {
    await openStudio(page);
    await page.evaluate(() => {
      const id = localStorage.getItem("qalam-document-studio-active-document-v1")!;
      localStorage.setItem("qalam-studio-frames-v1", JSON.stringify({ [id]: [{
        id: "existing-text-box", kind: "text", page: 1, xMm: 20, yMm: 35,
        wMm: 60, hMm: 30, flip: false, text: "Existing box",
      }] }));
    });
    await page.reload();
    const input = page.locator('[data-studio-objects]').getByRole("textbox", { name: "Text box", exact: true });
    await expect(input).toHaveValue("Existing box");
    const story = await page.locator(".ProseMirror").innerText();
    const tool = page.locator('[data-studio-tool-button="text"]');
    await tool.click();
    await expect(input).toHaveCSS("cursor", "text");
    await input.click();
    await expect(input).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type(" edited");
    await expect(input).toHaveValue("Existing box edited");
    await expect(page.locator('[data-studio-frame]')).toHaveCount(1);
    await expect(page.locator(".ProseMirror")).toHaveText(story);
    await expect(tool).toHaveAttribute("aria-pressed", "true");
  });

  test("Arrow selects and moves a text box without entering text-edit mode", async ({ page }) => {
    await openStudio(page, "ur");
    // Textbox drawing is deferred; load the same saved frame that tool will create.
    await page.evaluate(() => {
      const id = localStorage.getItem("qalam-document-studio-active-document-v1")!;
      localStorage.setItem("qalam-studio-frames-v1", JSON.stringify({ [id]: [{
        id: "movable-text-box", kind: "text", page: 1, xMm: 20, yMm: 35,
        wMm: 60, hMm: 30, flip: false, text: "Keep this text",
      }] }));
    });
    await page.reload();
    const frame = page.locator('[data-studio-frame="text"]');
    const textarea = frame.locator("textarea");
    await expect(textarea).toHaveValue("Keep this text");
    // Enter text mode first so choosing Arrow must also blur the focused textarea.
    await page.locator('[data-studio-tool-button="text"]').click();
    await textarea.click();
    await expect(textarea).toBeFocused();
    await page.locator('[data-studio-tool-button="select"]').click();
    await expect(frame).toHaveCSS("cursor", "move");
    await expect(textarea).toHaveAttribute("readonly", "");
    await expect(textarea).toHaveCSS("pointer-events", "none");
    const box = (await frame.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(textarea).not.toBeFocused();
    await expect(page.locator('[data-studio-caret]')).toHaveCount(0);
    const handles = frame.locator('[data-studio-frame-handle]');
    await expect(handles).toHaveCount(8);
    for (const handle of await handles.all()) await expect(handle).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await expect(textarea).toHaveCSS("border-top-color", "rgb(0, 0, 0)");
    await page.keyboard.type("x");
    await expect(textarea).toHaveValue("Keep this text");
    const selectedBox = (await frame.boundingBox())!;
    await page.mouse.move(selectedBox.x + selectedBox.width / 2, selectedBox.y + selectedBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(selectedBox.x + selectedBox.width / 2 + 40, selectedBox.y + selectedBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await frame.boundingBox())!.x - selectedBox.x)).toBe(40);
    await expect(textarea).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(handles).toHaveCount(0);
  });

  test("Select intercepts page clicks without focusing or typing into the story", async ({ page }) => {
    await openStudio(page, "ur", { legacyTipTap: true });
    const editor = page.locator(".ProseMirror");
    // Set up existing story text without relying on a Select-tool page click.
    await editor.focus();
    await page.keyboard.insertText("The story must stay unchanged.");
    const before = await editor.innerText();
    await page.locator('[data-studio-tool-button="select"]').click();
    const expectNoStoryCaret = async () => {
      await expect.poll(() => page.evaluate(() => document.activeElement?.matches(".ProseMirror"))).toBe(false);
      await expect(page.locator("[data-studio-caret]")).toHaveCount(0);
    };
    await expectNoStoryCaret();
    const layer = page.locator("[data-studio-objects]");
    await expect(layer).toHaveCSS("pointer-events", "auto");
    await expect(layer).toHaveCSS("cursor", "default");
    const box = (await layer.boundingBox())!;
    const x = Math.max(60, box.x + 50);
    const y = box.y + 100;
    await page.mouse.click(x, y);
    await expectNoStoryCaret();
    await page.keyboard.type("x");
    await expect(editor).toHaveText(before);
    // A page drag must not select story text either.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 25, { steps: 4 });
    await page.mouse.up();
    await expectNoStoryCaret();
    await expect(editor).toHaveText(before);
  });

  test("loads an editable English workspace, formats it, and persists after reload", async ({ page }) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await openStudio(page, "en", { legacyTipTap: true });
    const editor = await replaceEditorContent(page, ENGLISH);

    await page.keyboard.press("Control+A");
    await page.getByRole("button", { name: "Bold" }).click();
    await expect(editor.locator("strong")).toContainText(ENGLISH);
    await expect(editor.locator("p").first()).toHaveAttribute("dir", "ltr");

    await expect(page.locator('[data-studio-save-status="saved"]')).toBeVisible({ timeout: 6_000 });
    await page.reload();
    await expect(page.locator(".ProseMirror")).toContainText(ENGLISH);
    expect(errors).toEqual([]);
  });

  test("keeps Urdu and English paragraphs intact with their paragraph directions", async ({ page }) => {
    await openStudio(page, "ur", { legacyTipTap: true });
    await page.locator('[data-studio-tool-button="text"]').click();
    const editor = page.locator(".ProseMirror");
    await editor.click();
    await page.keyboard.type(URDU);
    await page.keyboard.press("Enter");
    await page.keyboard.type(ENGLISH);
    await expect(editor).toContainText(URDU);
    await expect(editor).toContainText(ENGLISH);
    await expect(editor.locator("p").nth(0)).toHaveAttribute("dir", "rtl");
    await expect(editor.locator("p").nth(1)).toHaveAttribute("dir", "ltr");

    await editor.locator("p").nth(1).click();
    await page.getByRole("button", { name: "Left to right", exact: true }).click();
    await expect(editor.locator("p").nth(1)).toContainText(ENGLISH);
    await expect(editor.locator("p").nth(1)).toHaveAttribute("dir", "ltr");
    await expect(editor.locator("p").nth(0)).toHaveAttribute("dir", "rtl");
  });

  test("find and replace updates visible document content", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    const editor = await replaceEditorContent(page, "target target");
    await page.keyboard.press("Control+F");
    await page.getByPlaceholder("Find...").fill("target");
    await page.getByPlaceholder("Replace with...").fill("replaced");
    await page.getByRole("button", { name: "Replace All" }).click();
    await expect(editor).toContainText("replaced replaced");
    await expect(editor).not.toContainText("target");
  });

  test("creates, edits, persists, and exports a multilingual table", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    await page.locator('[data-studio-tool-button="text"]').click();
    await page.locator('[data-menu-root="insert"]').click();
    await page.locator('[data-menu-action="insert.table"]').click();
    const insertTable = page.getByRole("dialog", { name: "Insert Table", exact: true });
    await insertTable.getByRole("spinbutton", { name: "Rows", exact: true }).fill("2");
    await insertTable.getByRole("spinbutton", { name: "Columns", exact: true }).fill("2");
    await insertTable.getByRole("button", { name: "OK", exact: true }).click();

    const table = page.locator(".ProseMirror table");
    await expect(table).toHaveCount(1);
    const cells = table.locator("td, th");
    await cells.nth(0).click();
    await page.keyboard.type("English cell");
    await cells.nth(1).click();
    await page.keyboard.type("اردو خانہ");
    await expect(table).toContainText("English cell");
    await expect(table).toContainText("اردو خانہ");

    await page.locator('[data-menu-root="format"]').click();
    await openSubmenu(page, "insert.tableActions");
    await page.locator('[data-menu-action="table.addRowAfter"]').click();
    await page.locator('[data-menu-root="format"]').click();
    await openSubmenu(page, "insert.tableActions");
    await page.locator('[data-menu-action="table.addColumnAfter"]').click();
    await expect(table.locator("tr")).toHaveCount(3);
    await expect(table.locator("tr").first().locator("td, th")).toHaveCount(3);

    await expect(page.locator('[data-studio-save-status="saved"]')).toBeVisible({ timeout: 6_000 });
    await page.reload();
    await expect(page.locator(".ProseMirror table")).toContainText("English cell");
    await expect(page.locator(".ProseMirror table")).toContainText("اردو خانہ");

    const docx = await downloadAction(page, "file.downloadDocx");
    expect(docx.suggestedFilename()).toMatch(/\.docx$/i);
    const responsePromise = page.waitForResponse((response) => response.url().includes("/api/export-pdf") && response.request().method() === "POST");
    await page.locator('[data-menu-root="file"]').click();
    await openSubmenu(page, "file.download");
    await page.locator('[data-menu-action="file.downloadPdf"]').click();
    expect((await responsePromise).status()).toBe(200);
    const pdf = await page.waitForEvent("download");
    const stream = await pdf.createReadStream();
    let size = 0;
    for await (const chunk of stream ?? []) size += (chunk as Buffer).length;
    expect(size).toBeGreaterThan(0);
  });

  test("inserts, edits, persists, and exports a local raster image", async ({ page }, testInfo) => {
    await openStudio(page, "en", { legacyTipTap: true });
    const editor = await replaceEditorContent(page, "Text before the image.");
    await insertPicture(page, {
      name: "tiny.png", mimeType: "image/png", buffer: Buffer.from(TINY_PNG_BASE64, "base64"),
    });
    const image = page.locator(".ProseMirror img.qalam-document-image");
    await expect(image).toBeVisible();
    await editor.press("End");
    await page.keyboard.type(" Text after the image.");
    await image.click();
    await expect(page.locator('[data-resize-handle]')).toHaveCount(4);
    await expect(page.locator('[data-studio-image-controls="true"]')).toHaveCount(0);
    const initialWidth = Number(await image.getAttribute("data-width"));
    if (testInfo.project.name !== "mobile-android") {
      const resizeHandle = page.locator('[data-resize-handle="bottom-right"]');
      const handleBox = await resizeHandle.boundingBox();
      if (!handleBox) throw new Error("Image resize handle was not rendered.");
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(handleBox.x + 60, handleBox.y + 60);
      await page.mouse.up();
      await expect.poll(async () => Number(await image.getAttribute("data-width"))).toBeGreaterThan(initialWidth);
    }

    const resizedWidth = await image.getAttribute("data-width");
    await imageAction(page, "Left");
    const leftPosition = await image.boundingBox();
    await imageAction(page, "Center");
    const centerPosition = await image.boundingBox();
    await imageAction(page, "Right");
    const rightPosition = await image.boundingBox();
    expect(leftPosition?.x).toBeLessThan(centerPosition?.x ?? 0);
    expect(centerPosition?.x).toBeLessThan(rightPosition?.x ?? 0);
    page.once("dialog", (dialog) => dialog.accept("Qalam mark"));
    await imageAction(page, "Alt text");
    await expect(image).toHaveAttribute("alt", "Qalam mark");
    await expect(page.locator('[data-studio-save-status="saved"]')).toBeVisible({ timeout: 6_000 });
    await page.reload();
    const restoredImage = page.locator(".ProseMirror img.qalam-document-image");
    await expect(restoredImage).toHaveAttribute("alt", "Qalam mark");
    await expect(restoredImage).toHaveAttribute("data-alignment", "right");
    await expect(restoredImage).toHaveAttribute("data-width", resizedWidth!);
    await expect(page.locator(".ProseMirror")).toContainText("Text before the image.");
    await expect(page.locator(".ProseMirror")).toContainText("Text after the image.");
    const docx = await downloadAction(page, "file.downloadDocx");
    expect(docx.suggestedFilename()).toMatch(/\.docx$/i);
    const responsePromise = page.waitForResponse((response) => response.url().includes("/api/export-pdf") && response.request().method() === "POST");
    await page.locator('[data-menu-root="file"]').click();
    await openSubmenu(page, "file.download");
    await page.locator('[data-menu-action="file.downloadPdf"]').click();
    expect((await responsePromise).status()).toBe(200);
    expect(await page.waitForEvent("download")).toBeTruthy();
  });

  test("wraps paragraph text beside left and right images and persists wrap mode", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    await page.locator('[data-studio-tool-button="text"]').click();
    await insertPicture(page, {
      name: "tiny.png", mimeType: "image/png", buffer: Buffer.from(TINY_PNG_BASE64, "base64"),
    });
    const image = page.locator(".ProseMirror img.qalam-document-image");
    await expect(image).toBeVisible();
    await image.click();
    await expect(image).toHaveAttribute("data-wrap-mode", "break");

    await imageAction(page, "Wrap text");
    await imageAction(page, "Left");
    await expect(image).toHaveAttribute("data-wrap-mode", "wrap");
    await expect(image).toHaveAttribute("data-alignment", "left");
    await expect(page.locator("[data-resize-container]")).toHaveAttribute("data-image-float", "left");
    await page.locator(".ProseMirror p").last().click();
    await page.keyboard.type(WRAP_PARAGRAPH);
    await expect(page.locator(".ProseMirror")).toContainText("wraps this paragraph beside the picture");
    const wrapLeft = await imageAndFirstLine(page);
    expect(wrapLeft.line.x).toBeGreaterThan(wrapLeft.image.right - 4);
    expect(wrapLeft.line.y).toBeLessThan(wrapLeft.image.bottom);
    expect(wrapLeft.line.bottom).toBeGreaterThan(wrapLeft.image.y);

    await image.click();
    await imageAction(page, "Right");
    await expect(image).toHaveAttribute("data-alignment", "right");
    await expect(page.locator("[data-resize-container]")).toHaveAttribute("data-image-float", "right");
    const wrapRight = await imageAndFirstLine(page);
    expect(wrapRight.line.right).toBeLessThan(wrapRight.image.x + 4);
    expect(wrapRight.line.y).toBeLessThan(wrapRight.image.bottom);
    expect(wrapRight.line.bottom).toBeGreaterThan(wrapRight.image.y);
    expect(wrapRight.image.x).toBeGreaterThan(wrapLeft.image.x);

    await imageAction(page, "Break text");
    await expect(image).toHaveAttribute("data-wrap-mode", "break");
    await expect(page.locator("[data-resize-container]")).not.toHaveAttribute("data-image-float");
    // Break mode clears float; line-box geometry after wrap→break is unstable across fonts, so attribute checks cover the mode switch.

    await imageAction(page, "Wrap text");
    await imageAction(page, "Left");
    await expect(page.locator('[data-studio-save-status="saved"]')).toBeVisible({ timeout: 6_000 });
    await page.reload();
    const restoredImage = page.locator(".ProseMirror img.qalam-document-image");
    await expect(restoredImage).toHaveAttribute("data-wrap-mode", "wrap");
    await expect(restoredImage).toHaveAttribute("data-alignment", "left");
    const restored = await imageAndFirstLine(page);
    expect(restored.line.x).toBeGreaterThan(restored.image.right - 4);
    expect(restored.line.y).toBeLessThan(restored.image.bottom);
  });

  test("inserts, persists, and exports manual page and section breaks", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    const editor = await replaceEditorContent(page, "Page one text.");

    await page.locator('[data-menu-root="insert"]').click();
    await page.locator('[data-menu-action="insert.pageBreak"]').click();
    await expect(editor.locator('[data-document-page-break="true"]')).toHaveCount(1);
    await page.keyboard.type("Page two text.");
    await expect(editor).toContainText("Page two text.");

    await page.locator('[data-menu-root="insert"]').click();
    await openSubmenu(page, "insert.sectionBreak");
    await page.locator('[data-menu-action="insert.sectionBreakNextPage"]').click();
    await expect(editor.locator('[data-document-section-break="true"]')).toHaveAttribute("data-section-break-type", "nextPage");
    await page.keyboard.type("Section two text.");
    // Wait for the save caused by the inserted section/text rather than a
    // possibly already-visible "Saved" state from the initial document load.
    await expect(page.locator('[data-studio-save-status="saving"]')).toBeVisible();
    await expect(page.locator('[data-studio-save-status="saved"]')).toBeVisible({ timeout: 6_000 });

    await page.reload();
    const restored = page.locator(".ProseMirror");
    await expect(restored.locator('[data-document-page-break="true"]')).toHaveCount(1);
    await expect(restored.locator('[data-document-section-break="true"]')).toHaveAttribute("data-section-break-type", "nextPage");
    await expect(restored).toContainText("Page one text.");
    await expect(restored).toContainText("Page two text.");
    await expect(restored).toContainText("Section two text.");

    const printProbe = await page.evaluate(() => {
      const root = document.querySelector("[data-studio-print-root]");
      const surface = document.querySelector("[data-studio-print-surface]");
      if (!root || !surface) return { text: "", hasPage: false, hasSection: false };
      const source = surface.querySelector(".qalam-editor-content") ?? surface;
      const clone = source.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[data-document-page-break="true"], [data-document-section-break="true"]').forEach((marker) => {
        marker.textContent = "";
      });
      return {
        text: clone.textContent ?? "",
        hasPage: Boolean(clone.querySelector('[data-document-page-break="true"]')),
        hasSection: Boolean(clone.querySelector('[data-document-section-break="true"]')),
      };
    });
    expect(printProbe.hasPage).toBe(true);
    expect(printProbe.hasSection).toBe(true);
    expect(printProbe.text).toContain("Page one text.");
    expect(printProbe.text).toContain("Section two text.");
    expect(printProbe.text).not.toMatch(/page break/i);
    expect(printProbe.text).not.toMatch(/section break/i);

    const docx = await downloadAction(page, "file.downloadDocx");
    expect(docx.suggestedFilename()).toMatch(/\.docx$/i);
    const responsePromise = page.waitForResponse((response) => response.url().includes("/api/export-pdf") && response.request().method() === "POST");
    await page.locator('[data-menu-root="file"]').click();
    await openSubmenu(page, "file.download");
    await page.locator('[data-menu-action="file.downloadPdf"]').click();
    expect((await responsePromise).status()).toBe(200);
    expect(await page.waitForEvent("download")).toBeTruthy();
  });
  test("downloads non-empty DOCX and PDF exports", async ({ page }) => {
    await openStudio(page, "en", { legacyTipTap: true });
    await replaceEditorContent(page, "Small deterministic export document.");
    const docx = await downloadAction(page, "file.downloadDocx");
    expect(docx.suggestedFilename()).toMatch(/\.docx$/i);

    const responsePromise = page.waitForResponse((response) =>
      response.url().includes("/api/export-pdf") && response.request().method() === "POST",
    );
    await page.locator('[data-menu-root="file"]').click();
    await openSubmenu(page, "file.download");
    await expect(page.locator('[data-menu-action="file.downloadPdf"]')).toBeVisible();
    await page.locator('[data-menu-action="file.downloadPdf"]').click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const pdf = await page.waitForEvent("download");
    const stream = await pdf.createReadStream();
    let pdfSize = 0;
    for await (const chunk of stream ?? []) pdfSize += (chunk as Buffer).length;
    expect(pdfSize).toBeGreaterThan(0);
    expect(pdf.suggestedFilename()).toMatch(/\.pdf$/i);
  });

  test.describe("mobile", () => {
    test.use({ viewport: { width: 393, height: 851 } });

    test("has no horizontal overflow and keeps the editor usable", async ({ page }) => {
      await openStudio(page, "en", { legacyTipTap: true });
      const editor = await replaceEditorContent(page, "Mobile editor smoke test.");
      await expect(editor).toBeVisible();
      const dimensions = await page.evaluate(() => ({ scroll: document.body.scrollWidth, client: document.body.clientWidth }));
      expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 2);
    });
  });
});
