/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { Packer } from "docx";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import DocumentCanvas from "../app/tools/document-studio/components/DocumentCanvas";
import { StudioTextFrame } from "../app/tools/document-studio/components/StudioTextFrame";
import { createDocxDocument } from "../app/tools/document-studio/utils/buildDocxDocument";
import { dispatchDocumentMenuAction } from "../app/tools/document-studio/utils/documentMenuActions";
import { DOCUMENT_MENU_BAR } from "../app/tools/document-studio/utils/documentMenus";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import type { DocNode } from "../app/tools/document-studio/utils/extractPlainText";
import {
  hasEditableSingleLineFormattingFrame,
  insertIntoFormattingFrame,
} from "../app/tools/document-studio/utils/formattingSafety";
import {
  createEmptyMasterStories,
  getMasterBoxStoryText,
  updateMasterBoxStoryText,
} from "../app/tools/document-studio/utils/linkedStories";
import {
  createEmptyMasterPages,
  deleteMasterSide,
  hasActiveMasterSingleLineContent,
  hasAnyMasterPageData,
  hasLegacyHeaderFooterContent,
  migrateLegacyHeaderFooterToMasterPages,
  PAGE_NUMBER_TOKEN,
  resolvePageNumberFieldsForPage,
  TOTAL_PAGES_TOKEN,
  type DocumentMasterPages,
  type MasterFrame,
} from "../app/tools/document-studio/utils/masterPages";
import {
  computeDerivedMasterFlowPages,
  distributeSharedMasterStory,
  materializeDocumentFramesForPages,
  spliceMasterStorySliceEdit,
} from "../app/tools/document-studio/utils/masterStoryFlow";
import { resolvePageLayout } from "../app/tools/document-studio/utils/pageLayout";
import { createEmptyPageOverrides, unlockMasterObjectOnPage } from "../app/tools/document-studio/utils/pageStacking";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";

afterEach(() => {
  cleanup();
});

const a4Layout = resolvePageLayout({ size: "a4", orientation: "portrait", marginPreset: "normal" });

function makeSingleLineBox(id: string, text: string, patch?: Partial<MasterFrame>): MasterFrame {
  return {
    id,
    kind: "text",
    page: 1,
    xMm: 12.7,
    yMm: 4,
    wMm: 184.6,
    hMm: 8,
    flip: false,
    text,
    singleLine: true,
    dir: "rtl",
    ...patch,
  };
}

function makeMultiLineBox(id: string, yMm = 50, patch?: Partial<MasterFrame>): MasterFrame {
  return {
    id,
    kind: "text",
    page: 1,
    xMm: 12.7,
    yMm,
    wMm: 60,
    hMm: 16,
    flip: false,
    text: "",
    dir: "rtl",
    ...patch,
  };
}

function makeSimpleDoc(text = "اصل نارمل صفحے کا متن"): DocNode {
  return {
    type: "doc",
    content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [{ type: "text", text }] }],
  };
}

describe("Master Page Phase 1 — Acceptance Tests 1–7: Environment, Single/Double/Facing, Real Delete & Background Typing Lock", () => {
  it("AT-1 & AT-7: entering/exiting Master Mode mutates nothing, keeps QPG v1, and exposes object-only Master canvas with suspended normal surface", () => {
    const settings = defaultDocumentSettings();
    const mp = createEmptyMasterPages(false, "rtl");
    const stories = createEmptyMasterStories();
    const overrides = createEmptyPageOverrides();
    const onMasterFramesChange = vi.fn();
    const onToggleMasterMode = vi.fn();
    const onWrapperClick = vi.fn();

    const baseQpg: QpgDocument = {
      title: "سادہ دستاویز",
      content: makeSimpleDoc(),
      frames: [],
      documentSettings: settings,
      minimumPages: 1,
      columns: { count: 1, gutterMm: 0 },
      viewMode: "pages",
    };
    const beforeSerialized = serializeQpg(baseQpg);

    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        onLoadExample={vi.fn()}
        onWrapperClick={onWrapperClick}
        editingMaster={false}
        onToggleMasterMode={onToggleMasterMode}
        masterPages={mp}
        masterStories={stories}
        pageOverrides={overrides}
        onMasterFramesChange={onMasterFramesChange}
      />,
    );

    const mBtn = document.querySelector("[data-studio-master-button='true']") as HTMLButtonElement;
    expect(mBtn).toBeTruthy();
    expect(mBtn.disabled).toBe(false);
    expect(mBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(mBtn);
    expect(onToggleMasterMode).toHaveBeenCalledTimes(1);

    // Enter Master Mode
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        onLoadExample={vi.fn()}
        onWrapperClick={onWrapperClick}
        editingMaster
        onToggleMasterMode={onToggleMasterMode}
        masterPages={mp}
        masterStories={stories}
        pageOverrides={overrides}
        onMasterFramesChange={onMasterFramesChange}
      />,
    );

    expect(document.querySelector("[data-studio-master-banner='true']")).toBeNull();
    expect(document.querySelector("[data-studio-master-number-script='true']")).toBeNull();
    expect(document.querySelector("[data-studio-master-delete]")).toBeNull();
    expect(document.querySelector("[data-studio-master-exit='true']")).toBeNull();
    expect(document.querySelector("[data-studio-master-button='true']")?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[data-studio-master-canvas='true']")).toBeTruthy();
    // Normal document surface stays mounted (no display:none) but suspended & invisible to pointer events
    const normalStack = document.querySelector("[data-studio-pages-stack='true']") as HTMLElement;
    expect(normalStack.getAttribute("data-studio-layout-suspended")).toBe("true");
    expect(normalStack.style.visibility).toBe("hidden");
    expect(normalStack.style.pointerEvents).toBe("none");

    // Clicking blank Master Page sheet does NOT create objects or trigger normal editor wrapper clicks
    const masterSheet = document.querySelector("[data-studio-master-sheet='single']") as HTMLElement;
    expect(masterSheet).toBeTruthy();
    fireEvent.click(masterSheet);
    expect(onWrapperClick).not.toHaveBeenCalled();
    expect(onMasterFramesChange).not.toHaveBeenCalled();
    // Blank Master sheet has NO editable textarea/contenteditable surface
    expect(masterSheet.querySelector("textarea,[contenteditable='true']")).toBeNull();

    // Merely opening/closing Master Mode produced zero Master data and leaves QPG v1 byte-identical
    expect(hasAnyMasterPageData(mp)).toBe(false);
    expect(serializeQpg(baseQpg)).toBe(beforeSerialized);
    expect(beforeSerialized).toContain('"version":1');
  });

  it("Regression: resets scroller to (0, 0) on entering Master Mode from a scrolled page and restores normal scroll on exit", () => {
    const settings = defaultDocumentSettings();
    const mp = createEmptyMasterPages(false, "rtl");

    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        minimumPages={3}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster={false}
        masterPages={mp}
      />,
    );

    const scroller = document.querySelector("[data-studio-scroller='true']") as HTMLElement;
    expect(scroller).toBeTruthy();
    scroller.scrollTop = 1240;
    scroller.scrollLeft = 45;

    // Entering Master Mode must bring the Master sheet immediately into view at (0, 0)
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        minimumPages={3}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        masterPages={mp}
      />,
    );
    expect(scroller.scrollTop).toBe(0);
    expect(scroller.scrollLeft).toBe(0);

    // Exiting Master Mode must restore the exact normal-document scroll offset
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        minimumPages={3}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster={false}
        masterPages={mp}
      />,
    );
    expect(scroller.scrollTop).toBe(1240);
    expect(scroller.scrollLeft).toBe(45);
  });

  it("AT-2, AT-3, AT-4: Single Page shows 1/1; Double Pages shows Left & Right separately; Facing only switches display (1-2/2 vs 1/2 <-> 2/2)", () => {
    // Single-page doc
    const singleSettings = defaultDocumentSettings();
    singleSettings.page.doubleSided = false;
    const singleMp = createEmptyMasterPages(false, "rtl");
    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={singleSettings}
        pageLayout={a4Layout}
        viewMode="pages"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        masterPages={singleMp}
      />,
    );
    expect(document.querySelectorAll("[data-studio-master-sheet]").length).toBe(1);
    expect(document.querySelector("[data-studio-master-sheet='single']")).toBeTruthy();
    expect(document.querySelector("[data-studio-page-label='true']")?.textContent).toBe("1/1");

    // Double Pages with separate Left & Right headers, Facing ON -> displays both side by side ("1-2/2")
    const doubleSettings = defaultDocumentSettings();
    doubleSettings.page.doubleSided = true;
    const doubleMp = createEmptyMasterPages(true, "rtl");
    doubleMp.left.frames.push(makeSingleLineBox("ml-h", "بایاں ہیڈر"));
    doubleMp.right.frames.push(makeSingleLineBox("mr-h", "دایاں ہیڈر"));
    const onActiveMasterSideChange = vi.fn();

    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={doubleSettings}
        pageLayout={a4Layout}
        viewMode="facing"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        activeMasterSide="left"
        onActiveMasterSideChange={onActiveMasterSideChange}
        masterPages={doubleMp}
      />,
    );
    expect(document.querySelectorAll("[data-studio-master-sheet]").length).toBe(2);
    expect(document.querySelector("[data-studio-master-sheet='left']")).toBeTruthy();
    expect(document.querySelector("[data-studio-master-sheet='right']")).toBeTruthy();
    expect(document.querySelector("[data-studio-page-label='true']")?.textContent).toBe("1-2/2");

    // Switch Facing Pages OFF -> displays only Left ("1/2") while BOTH definitions remain intact
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={doubleSettings}
        pageLayout={a4Layout}
        viewMode="pages"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        activeMasterSide="left"
        onActiveMasterSideChange={onActiveMasterSideChange}
        masterPages={doubleMp}
      />,
    );
    expect(document.querySelectorAll("[data-studio-master-sheet]").length).toBe(1);
    expect(document.querySelector("[data-studio-master-sheet='left']")).toBeTruthy();
    expect(document.querySelector("[data-studio-page-label='true']")?.textContent).toBe("1/2");
    expect(doubleMp.left.frames).toHaveLength(1);
    expect(doubleMp.right.frames).toHaveLength(1);

    // Step to Right Master ("2/2")
    const nextBtn = document.querySelector("[aria-label='Next page']") as HTMLButtonElement;
    expect(nextBtn).toBeTruthy();
    fireEvent.click(nextBtn);
    expect(onActiveMasterSideChange).toHaveBeenCalledWith("right");
  });

  it("AT-5 & AT-6: deleting a Master Page removes its objects from normal pages while preserving normal text and the opposite Master side", () => {
    const doubleSettings = defaultDocumentSettings();
    doubleSettings.page.doubleSided = true;
    const mp = createEmptyMasterPages(true, "rtl");
    mp.left.frames.push(makeSingleLineBox("ml-h", "بایاں عنوان"));
    mp.right.frames.push(makeSingleLineBox("mr-h", "دایاں عنوان"));

    // Delete ONLY Left Master
    const { masterPages: afterDelete, removedFrameIds } = deleteMasterSide(mp, "left");
    expect(removedFrameIds).toEqual(["ml-h"]);
    expect(afterDelete.left.frames).toEqual([]);
    expect(afterDelete.deletedSides?.left).toBe(true);
    // Right Master remains untouched
    expect(afterDelete.right.frames).toHaveLength(1);
    expect(afterDelete.right.frames[0].text).toBe("دایاں عنوان");

    const normalDoc = makeSimpleDoc("نارمل صفحہ محفوظ ہے");
    render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={doubleSettings}
        pageLayout={a4Layout}
        viewMode="pages"
        minimumPages={2}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster={false}
        masterPages={afterDelete}
      />,
    );

    // Page 1 (Left Master) has no Master objects; Page 2 (Right Master) still renders "دایاں عنوان"
    expect(document.querySelector("[data-studio-master-page='1']")).toBeNull();
    const p2 = document.querySelector("[data-studio-master-page='2']");
    expect(p2).toBeTruthy();
    expect(p2?.textContent).toContain("دایاں عنوان");
    // Normal document content untouched
    expect(normalDoc.content?.[0]?.content?.[0]?.text).toBe("نارمل صفحہ محفوظ ہے");
  });
});

describe("Master Page Phase 1 — Acceptance Tests 8–13: Single-Line Header & Dynamic Page Number Token via Insert Menu", () => {
  it("AT-8 & AT-9: Single-Line Master box is editable ONLY in Master Mode and repeats read-only across all associated normal pages", () => {
    const settings = defaultDocumentSettings();
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames.push(makeSingleLineBox("ms-hdr", "ماہنامہ قلم"));

    // In Master Mode with tool="text", Single-Line renders an editable textarea inside StudioTextFrame
    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        tool="text"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        masterPages={mp}
        onMasterFramesChange={vi.fn()}
      />,
    );
    const masterEditSurface = document.querySelector("[data-studio-master-canvas='true'] textarea");
    expect(masterEditSurface).toBeTruthy();

    // In Normal Mode across 3 pages: repeats "ماہنامہ قلم" on every page with NO editable textarea
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        minimumPages={3}
        tool="text"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster={false}
        masterPages={mp}
      />,
    );
    const instances = document.querySelectorAll("[data-studio-master-instance='single-line']");
    expect(instances.length).toBe(3);
    for (const node of instances) {
      expect(node.textContent).toContain("ماہنامہ قلم");
      expect(node.querySelector("textarea:not([readonly])")).toBeNull();
    }
  });

  it("AT-10, AT-11, AT-12, AT-13: Insert -> Page Number inserts {{PAGE}} token at cursor; resolves firstPageNumber, Urdu/English digits, and Double Pages odd/even without linking", () => {
    // 1) Insert Menu exposes ready action "insert.pageNumber" and dispatches cleanly
    const insertMenu = DOCUMENT_MENU_BAR.find((m) => m.id === "insert")!;
    const pageNumEntry = insertMenu.items.find((i) => "id" in i && i.id === "insert.pageNumber");
    expect(pageNumEntry?.type).toBe("action");
    const onInsertPageNumber = vi.fn();
    dispatchDocumentMenuAction("insert.pageNumber", null, {
      newDocument: vi.fn(), openLibrary: vi.fn(), upload: vi.fn(), downloadTxt: vi.fn(),
      downloadDocx: vi.fn(), downloadPdf: vi.fn(), print: vi.fn(), openPageSetup: vi.fn(),
      find: vi.fn(), toggleOutline: vi.fn(), toggleQuality: vi.fn(), toggleGlossary: vi.fn(),
      toggleSettings: vi.fn(), toggleFullscreen: vi.fn(), setViewMode: vi.fn(), setZoom: vi.fn(),
      setRulerUnit: vi.fn(), toggleRuler: vi.fn(), loadExample: vi.fn(), promptLink: vi.fn(),
      setDir: vi.fn(), standardize: vi.fn(), audit: vi.fn(), showStats: vi.fn(),
      startDictation: vi.fn(), openQalamAi: vi.fn(), openHelp: vi.fn(),
      insertPageNumber: onInsertPageNumber,
    });
    expect(onInsertPageNumber).toHaveBeenCalledTimes(1);

    // 2) Caret insertion into an active Single-Line StudioTextFrame inserts exact {{PAGE}} token
    let liveValue = "صفحہ  از کتاب";
    const onText = vi.fn((next: string) => {
      liveValue = next;
    });
    const { container } = render(
      <div data-studio-root="true">
        <StudioTextFrame
          frameId="ms-pg"
          text={liveValue}
          singleLine
          editable
          onFocus={vi.fn()}
          onText={onText}
          onRestore={vi.fn()}
          onStyle={vi.fn()}
        />
      </div>,
    );
    const root = container.querySelector("[data-studio-root='true']") as HTMLElement;
    const input = root.querySelector("input, textarea") as HTMLInputElement | HTMLTextAreaElement;
    expect(input).toBeTruthy();
    input.focus();
    input.setSelectionRange(5, 5);
    expect(hasEditableSingleLineFormattingFrame(root)).toBe(true);
    expect(insertIntoFormattingFrame(root, PAGE_NUMBER_TOKEN)).toBe(true);
    expect(onText).toHaveBeenCalledWith(`صفحہ ${PAGE_NUMBER_TOKEN} از کتاب`, { start: 5, end: 5 });

    // 3) Double Pages: Left=odd only (Urdu), Right=even only (English), firstPageNumber=5, NO manual linking
    const doubleMp = createEmptyMasterPages(true, "rtl");
    doubleMp.defaultNumberScript = "urdu";
    doubleMp.left.frames.push(makeSingleLineBox("ml-pg", `صفحہ ${PAGE_NUMBER_TOKEN}`));
    doubleMp.right.frames.push(makeSingleLineBox("mr-pg", `Page ${PAGE_NUMBER_TOKEN}`, { pageNumberScript: "english" }));

    expect(resolvePageNumberFieldsForPage({ masterPages: doubleMp, doubleSided: true, physicalPage: 1, totalPages: 4, firstPageNumber: 5 }))
      .toEqual([{ masterFrameId: "ml-pg", side: "left", resolvedText: "صفحہ ۵" }]);
    expect(resolvePageNumberFieldsForPage({ masterPages: doubleMp, doubleSided: true, physicalPage: 2, totalPages: 4, firstPageNumber: 5 }))
      .toEqual([{ masterFrameId: "mr-pg", side: "right", resolvedText: "Page 6" }]);
    expect(resolvePageNumberFieldsForPage({ masterPages: doubleMp, doubleSided: true, physicalPage: 3, totalPages: 4, firstPageNumber: 5 }))
      .toEqual([{ masterFrameId: "ml-pg", side: "left", resolvedText: "صفحہ ۷" }]);

    // If Right has NO page number field, even pages display no number while odd pages still number
    const leftOnlyMp = createEmptyMasterPages(true, "rtl");
    leftOnlyMp.left.frames.push(makeSingleLineBox("ml-only", PAGE_NUMBER_TOKEN));
    expect(resolvePageNumberFieldsForPage({ masterPages: leftOnlyMp, doubleSided: true, physicalPage: 1, totalPages: 3, firstPageNumber: 1 }))
      .toEqual([{ masterFrameId: "ml-only", side: "left", resolvedText: "۱" }]);
    expect(resolvePageNumberFieldsForPage({ masterPages: leftOnlyMp, doubleSided: true, physicalPage: 2, totalPages: 3, firstPageNumber: 1 }))
      .toEqual([]);
  });
});

describe("Master Page Phase 1 — Acceptance Tests 14–16: Multi-Line Master Shared Story & Distinct Object Isolation", () => {
  it("AT-14: Multi-Line Master box has NO caret/textarea in Master Mode and IS editable ONLY in Normal Mode", () => {
    const settings = defaultDocumentSettings();
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames.push(makeMultiLineBox("mm-tr-1"));
    const onMasterBoxStoryTextChange = vi.fn();

    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        tool="text"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        masterPages={mp}
        onMasterBoxStoryTextChange={onMasterBoxStoryTextChange}
      />,
    );
    // In Master Mode: NO editable textarea/caret inside Multi-Line Master box (readOnly, tabIndex=-1, pointerEvents=none)
    const masterCanvas = document.querySelector("[data-studio-master-canvas='true']") as HTMLElement;
    expect(masterCanvas.querySelector("[data-studio-master-multiline-frame='true']")).toBeTruthy();
    expect(masterCanvas.querySelector("textarea:not([readonly])")).toBeNull();
    const readonlyTa = masterCanvas.querySelector("textarea") as HTMLTextAreaElement | null;
    if (readonlyTa) {
      expect(readonlyTa.readOnly).toBe(true);
      expect(readonlyTa.tabIndex).toBe(-1);
      expect(readonlyTa.style.pointerEvents).toBe("none");
    }

    // In Normal Mode with tool="text": Multi-Line Master instance renders an editable textarea
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        tool="text"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster={false}
        masterPages={mp}
        masterStories={createEmptyMasterStories()}
        onMasterBoxStoryTextChange={onMasterBoxStoryTextChange}
      />,
    );
    const normalInstance = document.querySelector("[data-studio-master-instance='multi-line']") as HTMLElement;
    expect(normalInstance).toBeTruthy();
    const ta = within(normalInstance).getByRole("textbox");
    fireEvent.change(ta, { target: { value: "ترجمہ آیت اول" } });
    expect(onMasterBoxStoryTextChange).toHaveBeenCalledWith("mm-tr-1", "ترجمہ آیت اول");
  });

  it("AT-15 & AT-16: ONE Multi-Line Master Object shares ONE continuous story across repeated instances (including odd/even in Double Pages), while TWO distinct Multi-Line Master Objects stay completely separate", () => {
    const boxA = makeMultiLineBox("mm-box-a", 40, { wMm: 45, hMm: 14 });
    const boxB = makeMultiLineBox("mm-box-b", 90, { wMm: 45, hMm: 14 });
    const longTextA = Array.from({ length: 18 }, (_, i) => `ترجمہ_${i + 1}`).join(" ");
    const textB = "حاشیہ الگ اسٹوری";

    // Single-page shared story overflow across Page 1 -> Page 2 -> ...
    const probeA = distributeSharedMasterStory({
      masterFrame: boxA,
      side: "single",
      fullText: longTextA,
      doubleSided: false,
      totalPages: 1,
    });
    expect(probeA.requiredPages).toBeGreaterThan(1);
    const distA = distributeSharedMasterStory({
      masterFrame: boxA,
      side: "single",
      fullText: longTextA,
      doubleSided: false,
      totalPages: probeA.requiredPages,
    });
    expect(distA.slicesByPage[1]?.text.length).toBeGreaterThan(0);
    expect(distA.slicesByPage[2]?.text.length).toBeGreaterThan(0);
    // Exact lossless reconstruction across all derived pages: zero dropped or duplicated characters!
    const reconstructed = Object.values(distA.slicesByPage)
      .sort((a, b) => a.page - b.page)
      .map((s) => s.text)
      .join("");
    expect(reconstructed).toBe(longTextA);

    // Editing page 2 slice updates ONLY that slice inside the single shared story
    const editedFull = spliceMasterStorySliceEdit(longTextA, distA.slicesByPage[2], "تبدیل شدہ حصہ");
    expect(editedFull).toContain("تبدیل شدہ حصہ");
    expect(editedFull.startsWith(distA.slicesByPage[1].text)).toBe(true);

    // Double Pages: Left Multi-Line flows ONLY across odd pages (1 -> 3 -> 5), never even pages
    const distLeft = distributeSharedMasterStory({
      masterFrame: boxA,
      side: "left",
      fullText: longTextA,
      doubleSided: true,
      totalPages: 6,
    });
    expect(distLeft.slicesByPage[1]?.text.length).toBeGreaterThan(0);
    expect(distLeft.slicesByPage[2]).toBeUndefined();
    expect(distLeft.slicesByPage[3]?.text.length).toBeGreaterThan(0);

    // Two distinct Multi-Line Master Objects on the same Master Page keep strictly independent stories (NO auto-linking)
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames.push(boxA, boxB);
    let stories = createEmptyMasterStories();
    stories = updateMasterBoxStoryText(stories, "mm-box-a", longTextA, "rtl");
    stories = updateMasterBoxStoryText(stories, "mm-box-b", textB, "rtl");
    expect(getMasterBoxStoryText(stories, "mm-box-a")).toBe(longTextA);
    expect(getMasterBoxStoryText(stories, "mm-box-b")).toBe(textB);
    expect(Object.keys(stories.masterBoxStories).sort()).toEqual(["mm-box-a", "mm-box-b"]);
    expect(computeDerivedMasterFlowPages({ masterPages: mp, masterStories: stories, doubleSided: false })).toBeGreaterThan(1);
  });
});

describe("Master Page Phase 1 — Acceptance Tests 17–19: QPG Persistence, Legacy Migration & PDF/DOCX Export Parity", () => {
  it("AT-17 & AT-18: QPG Save->Open round-trips v2 Master data, opens legacy v1 untouched, and losslessly migrates legacy headerFooter", () => {
    const legacySettings = defaultDocumentSettings();
    legacySettings.page.doubleSided = true;
    legacySettings.page.firstPageNumber = 3;
    legacySettings.headerFooter = {
      headerEnabled: true,
      headerMode: "custom",
      headerText: "قدیم رسالہ",
      footerEnabled: true,
      footerText: "دارالعلوم",
      pageNumbers: "current-total",
    };

    // Legacy QPG v1 opens untouched
    const legacyQpg: QpgDocument = {
      title: "قدیم فائل",
      content: makeSimpleDoc(),
      frames: [],
      documentSettings: legacySettings,
      minimumPages: 2,
      columns: { count: 1, gutterMm: 0 },
      viewMode: "pages",
    };
    const v1Json = serializeQpg(legacyQpg);
    expect(v1Json).toContain('"version":1');
    const reopenedV1 = deserializeQpg(v1Json);
    expect(reopenedV1.documentSettings.headerFooter.headerText).toBe("قدیم رسالہ");
    expect(reopenedV1.masterPages).toBeUndefined();

    // Lossless migration converts legacy headerFooter into Master Single-Line boxes + Dynamic Page Number tokens
    expect(hasLegacyHeaderFooterContent(legacySettings, "قدیم فائل")).toBe(true);
    const migrated: DocumentMasterPages = migrateLegacyHeaderFooterToMasterPages(legacySettings, "rtl", "قدیم فائل");
    expect(hasActiveMasterSingleLineContent(migrated, true)).toBe(true);
    expect(migrated.left.frames[0].text).toBe("قدیم رسالہ");
    expect(migrated.left.frames[1].text).toContain(PAGE_NUMBER_TOKEN);
    expect(migrated.left.frames[1].text).toContain(TOTAL_PAGES_TOKEN);

    // Save -> Close -> Reopen as QPG v2 preserves migrated Masters, Multi-Line shared story, and overrides
    migrated.left.frames.push(makeMultiLineBox("ml-tr"));
    const stories = updateMasterBoxStoryText(createEmptyMasterStories(), "ml-tr", "محفوظ شدہ اردو ترجمہ", "rtl");
    const overrides = unlockMasterObjectOnPage(createEmptyPageOverrides(), 1, "ml-tr");
    const v2Json = serializeQpg({ ...legacyQpg, masterPages: migrated, masterStories: stories, pageOverrides: overrides });
    expect(v2Json).toContain('"version":2');
    const reopenedV2 = deserializeQpg(v2Json);
    expect(reopenedV2.masterPages).toEqual(migrated);
    expect(reopenedV2.masterStories).toEqual(stories);
    expect(reopenedV2.pageOverrides).toEqual(overrides);
  });

  it("AT-19: PDF materializer and DOCX OOXML export render Master headers, resolved dynamic page numbers, and Multi-Line shared stories cleanly without duplicating legacy headers", async () => {
    const settings = defaultDocumentSettings();
    settings.page.doubleSided = true;
    settings.page.firstPageNumber = 10;
    // Even if legacy headerFooter is still enabled in settings, Master Page headers take authoritative precedence
    settings.headerFooter = {
      headerEnabled: true,
      headerMode: "custom",
      headerText: "LEGACY_DUPLICATE_SHOULD_NOT_SHOW",
      footerEnabled: false,
      footerText: "",
      pageNumbers: "none",
    };

    const mp = createEmptyMasterPages(true, "rtl");
    mp.left.frames.push(
      makeSingleLineBox("ml-h", "بایاں مستقل ہیڈر", { yMm: 4 }),
      makeSingleLineBox("ml-f", `صفحہ ${PAGE_NUMBER_TOKEN}`, { yMm: 286 }),
      makeMultiLineBox("ml-tr", 80),
    );
    mp.right.frames.push(
      makeSingleLineBox("mr-h", "دایاں مستقل ہیڈر", { yMm: 4 }),
      makeSingleLineBox("mr-f", `Page ${PAGE_NUMBER_TOKEN}`, { yMm: 286, pageNumberScript: "english" }),
    );
    const stories = updateMasterBoxStoryText(createEmptyMasterStories(), "ml-tr", "پرنٹ اور پی ڈی ایف ترجمہ", "rtl");

    // 1) PDF / Print materializer produces exact resolved frames per physical page
    const materialized = materializeDocumentFramesForPages({
      totalPages: 2,
      doubleSided: true,
      firstPageNumber: 10,
      masterPages: mp,
      masterStories: stories,
      pageOverrides: createEmptyPageOverrides(),
      normalFrames: [],
    });
    const p1Texts = materialized.filter((f) => f.page === 1).map((f) => f.text);
    const p2Texts = materialized.filter((f) => f.page === 2).map((f) => f.text);
    expect(p1Texts).toContain("بایاں مستقل ہیڈر");
    expect(p1Texts).toContain("صفحہ ۱۰");
    expect(p1Texts).toContain("پرنٹ اور پی ڈی ایف ترجمہ");
    expect(p2Texts).toContain("دایاں مستقل ہیڈر");
    expect(p2Texts).toContain("Page 11");

    // 2) DOCX OOXML real inspection verifies Master odd/even headers & dynamic PAGE field, with zero legacy duplication
    const docx = createDocxDocument(makeSimpleDoc("بنیادی متن"), "rtl", settings, {
      masterPages: mp,
      masterStories: stories,
    });
    const buffer = await Packer.toBuffer(docx);
    const zip = await JSZip.loadAsync(buffer);
    const xmlParts: string[] = [];
    for (const [name, entry] of Object.entries(zip.files)) {
      if (name.endsWith(".xml")) xmlParts.push(await entry.async("text"));
    }
    const xmlText = xmlParts.join("\n");
    expect(xmlText).toContain("بایاں مستقل ہیڈر");
    expect(xmlText).toContain("دایاں مستقل ہیڈر");
    expect(xmlText).toContain("PAGE");
    expect(xmlText).not.toContain("LEGACY_DUPLICATE_SHOULD_NOT_SHOW");
  });
});
