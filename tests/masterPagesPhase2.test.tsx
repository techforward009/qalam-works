/** @vitest-environment happy-dom */

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Packer } from "docx";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import DocumentCanvas from "../app/tools/document-studio/components/DocumentCanvas";
import { createDocxDocument } from "../app/tools/document-studio/utils/buildDocxDocument";
import { createMemoryDocumentLibrary } from "../app/tools/document-studio/utils/documentLibrary";
import { dispatchDocumentMenuAction } from "../app/tools/document-studio/utils/documentMenuActions";
import { DOCUMENT_MENU_BAR } from "../app/tools/document-studio/utils/documentMenus";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import {
  createDefaultMasterPages,
  createEmptyMasterPages,
  DEFAULT_MASTER_WRITING_FRAME_IDS,
  isDefaultMasterWritingFrameId,
  MASTER_TEXT_FRAME_NON_EMPTY_WARNING_EN,
  MASTER_TEXT_FRAME_NON_EMPTY_WARNING_UR,
  PAGE_NUMBER_TOKEN,
  resolveEffectivePageCount,
  resolveMasterEntrySideForPage,
  resolveMasterReturnTargetPage,
  type MasterFrame,
} from "../app/tools/document-studio/utils/masterPages";
import { resolvePageLayout } from "../app/tools/document-studio/utils/pageLayout";
import {
  arrangePageStackItem,
  buildUnifiedPageZIndexMap,
  createEmptyPageOverrides,
  deleteMasterObjectOnPage,
  hasAnyPageOverrides,
  hasOverridesOnPage,
  prunePageOverrides,
  resolvePageRenderStack,
  restoreAllMasterObjectsOnPage,
  restoreMasterObjectOnPage,
  restorePageZOrder,
  setPreservedPageFloor,
  unlockMasterObjectOnPage,
  updateMasterObjectOverrideOnPage,
  validatePageOverrides,
} from "../app/tools/document-studio/utils/pageStacking";
import {
  computeDerivedMasterFlowPages,
  distributeSharedMasterStory,
  materializeDocumentFramesForPages,
  resolveMasterStoryPageForOffset,
} from "../app/tools/document-studio/utils/masterStoryFlow";
import { applyObjectGeometry } from "../app/tools/document-studio/utils/objectAttributes";
import { StudioPictureContextMenu } from "../app/tools/document-studio/components/StudioPictureContextMenu";
import { FormatDialog } from "../app/tools/document-studio/components/StudioObjectRibbon";
import {
  createEmptyMasterStories,
  getMasterBoxStoryText,
  guardMasterFramesUpdate,
  guardMasterSideDeletion,
  masterFrameStoryHasText,
  updateMasterBoxStoryText,
} from "../app/tools/document-studio/utils/linkedStories";
import { renderPrintFrame } from "../app/tools/document-studio/utils/printableFrames";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";

afterEach(() => {
  cleanup();
});

const a4Layout = resolvePageLayout({ size: "a4", orientation: "portrait", marginPreset: "normal" });

describe("Phase 2 — Step 2A: Logical Page-Context Restoration & Originating-Page Accessibility Invariant", () => {
  it("P2-01, P2-03, P2-04: preservedPageFloor guarantees Page 11 and Page 17 remain accessible when Master changes shrink derived pagination", () => {
    // Document had 14 derived pages from a Multi-Line Master box; user entered Master Mode from Page 11
    // and resized/deleted the Master box so derived pages dropped to 5.
    const floor11 = setPreservedPageFloor(createEmptyPageOverrides(), 11);
    expect(hasAnyPageOverrides(floor11)).toBe(true);
    expect(validatePageOverrides(floor11)).toEqual(floor11);

    const postReflow11 = resolveEffectivePageCount({
      userMinimumPages: 1,
      liveMainStoryPages: 2,
      normalObjectMaxPage: 1,
      derivedLinkedFlowPages: 5,
      preservedPageFloor: floor11.preservedPageFloor,
    });
    expect(postReflow11.effectivePageCount).toBe(11);
    expect(resolveMasterReturnTargetPage({ physicalPage: 11 }, postReflow11.effectivePageCount)).toBe(11);

    // Generalized invariant for Page 17:
    const floor17 = setPreservedPageFloor(floor11, 17);
    const postReflow17 = resolveEffectivePageCount({
      userMinimumPages: 1,
      liveMainStoryPages: 3,
      normalObjectMaxPage: 1,
      derivedLinkedFlowPages: 4,
      preservedPageFloor: floor17.preservedPageFloor,
    });
    expect(postReflow17.effectivePageCount).toBe(17);
    expect(resolveMasterReturnTargetPage({ physicalPage: 17 }, postReflow17.effectivePageCount)).toBe(17);

    // Preserved floor persists cleanly in QPG v2 without bumping version
    const settings = defaultDocumentSettings();
    const doc: QpgDocument = {
      title: "Page 17 Floor",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "متن" }] }] },
      frames: [],
      documentSettings: settings,
      minimumPages: 1,
      columns: { count: 1, gutterMm: 0 },
      viewMode: "pages",
      pageOverrides: floor17,
    };
    const serialized = serializeQpg(doc);
    expect(serialized).toContain('"version":2');
    const reopened = deserializeQpg(serialized);
    expect(reopened.pageOverrides?.preservedPageFloor).toBe(17);
  });

  it("P2-06: Double Pages auto-focuses Left Master for odd physical pages and Right Master for even physical pages", () => {
    expect(resolveMasterEntrySideForPage(1, true)).toBe("left");
    expect(resolveMasterEntrySideForPage(11, true)).toBe("left");
    expect(resolveMasterEntrySideForPage(12, true)).toBe("right");
    expect(resolveMasterEntrySideForPage(17, true)).toBe("left");
    expect(resolveMasterEntrySideForPage(18, true)).toBe("right");
    expect(resolveMasterEntrySideForPage(12, false)).toBe("left");
  });

  it("P2-01, P2-02, P2-07: DocumentCanvas preserves physical Page 11 across Master Mode entry/exit (even with firstPageNumber=5 and post-reflow page drop)", () => {
    const settings = defaultDocumentSettings();
    settings.page.firstPageNumber = 5; // Physical Page 11 displays as 15, never confused with physical index
    const mp = createEmptyMasterPages(false, "rtl");
    const onVisiblePageChange = vi.fn();

    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={1}
        derivedMasterFlowPages={14}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        onVisiblePageChange={onVisiblePageChange}
        editingMaster={false}
        masterPages={mp}
        pageOverrides={createEmptyPageOverrides()}
      />,
    );

    const scroller = document.querySelector("[data-studio-scroller='true']") as HTMLElement;
    const root = document.querySelector("[data-studio-view='pages']") as HTMLElement;
    const stride = Number(root.getAttribute("data-page-stride-px") || "1147");
    expect(root.getAttribute("data-page-count")).toBe("14");

    // Navigate to physical Page 11
    scroller.scrollTop = 10 * stride;
    scroller.dispatchEvent(new Event("scroll"));
    expect(onVisiblePageChange).toHaveBeenLastCalledWith(11);
    onVisiblePageChange.mockClear();

    // Enter Master Mode -> Master canvas scrolls to (0,0) WITHOUT overwriting normal active/visible page to 1
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={1}
        derivedMasterFlowPages={14}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        onVisiblePageChange={onVisiblePageChange}
        editingMaster
        masterPages={mp}
        pageOverrides={createEmptyPageOverrides()}
      />,
    );
    expect(scroller.scrollTop).toBe(0);
    // Scroll event while in Master Mode must NOT overwrite visiblePage to 1
    scroller.dispatchEvent(new Event("scroll"));
    expect(onVisiblePageChange).not.toHaveBeenCalledWith(1);

    // Simulate Master mutation that drops derived pages from 14 -> 4 while preservedPageFloor latches 11
    const floor11 = setPreservedPageFloor(createEmptyPageOverrides(), 11);
    const updatedMp = createEmptyMasterPages(false, "rtl");
    const newBox: MasterFrame = {
      id: "mf-new",
      kind: "rect",
      page: 1,
      xMm: 10,
      yMm: 10,
      wMm: 40,
      hMm: 20,
      flip: false,
      text: "",
    };
    updatedMp.single.frames.push(newBox);

    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={1}
        derivedMasterFlowPages={4}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        onVisiblePageChange={onVisiblePageChange}
        editingMaster={false}
        masterPages={updatedMp}
        pageOverrides={floor11}
      />,
    );

    // Physical Page 11 STILL EXISTS (page-count = 11) and is restored immediately!
    expect(root.getAttribute("data-page-count")).toBe("11");
    expect(document.querySelectorAll("[data-studio-page-paper]").length).toBe(11);
    expect(onVisiblePageChange).toHaveBeenLastCalledWith(11);
    expect(scroller.scrollTop).toBe(10 * stride);
  });
});

describe("Phase 2 — Step 2B: Per-Page Override-Aware Shared Story Flow, Restoration & Pruning", () => {
  const makeMl = (id: string, yMm = 40): MasterFrame => ({
    id,
    kind: "text",
    page: 1,
    xMm: 12.7,
    yMm,
    wMm: 45,
    hMm: 14,
    flip: false,
    text: "",
    dir: "rtl",
  });

  it("P2-11 & P2-12: local Multi-Line resize changes ONLY that page's capacity and local suppression skips that page with zero lost/duplicated text", () => {
    const ml = makeMl("mf-tr-1");
    const fullText = Array.from({ length: 18 }, (_, i) => `ترجمہ_${i + 1}`).join(" ");

    const baseProbe = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: 1,
    });
    const baseDist = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: baseProbe.requiredPages,
    });

    // Locally enlarge Page 2's instance to 3x height -> Page 2 absorbs significantly more text than before
    let ov = unlockMasterObjectOnPage(createEmptyPageOverrides(), 2, "mf-tr-1");
    ov = updateMasterObjectOverrideOnPage(ov, 2, "mf-tr-1", { hMm: 48, wMm: 90 });
    const resizedProbe = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: 1,
      pageOverrides: ov,
    });
    const resizedDist = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: resizedProbe.requiredPages,
      pageOverrides: ov,
    });
    expect(resizedDist.slicesByPage[2].text.length).toBeGreaterThan(baseDist.slicesByPage[2].text.length);
    expect(resizedDist.slicesByPage[1].text).toBe(baseDist.slicesByPage[1].text);
    const resizedConcat = Object.values(resizedDist.slicesByPage)
      .sort((a, b) => a.page - b.page)
      .map((s) => s.text)
      .join("");
    expect(resizedConcat).toBe(fullText);

    // Suppress Page 2's instance completely (`deleted: true`) -> Page 2 gets empty slice, text continues seamlessly from Page 1 -> Page 3+
    const suppressedOv = deleteMasterObjectOnPage(createEmptyPageOverrides(), 2, "mf-tr-1");
    const supProbe = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: 1,
      pageOverrides: suppressedOv,
    });
    expect(supProbe.requiredPages).toBe(baseProbe.requiredPages + 1);
    const supDist = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: supProbe.requiredPages,
      pageOverrides: suppressedOv,
    });
    expect(supDist.slicesByPage[2].text).toBe("");
    expect(supDist.slicesByPage[3].text).toBe(baseDist.slicesByPage[2].text);
    const supConcat = Object.values(supDist.slicesByPage)
      .sort((a, b) => a.page - b.page)
      .map((s) => s.text)
      .join("");
    expect(supConcat).toBe(fullText);

    // Visually masking via Z-order (White Background Mask) does NOT remove frame from story flow
    const maskedOv = arrangePageStackItem(
      createEmptyPageOverrides(),
      2,
      [{ source: "master", masterFrameId: "mf-bg" }, { source: "master", masterFrameId: "mf-tr-1" }],
      { source: "master", masterFrameId: "mf-tr-1" },
      "send-to-back",
    );
    const maskedDist = distributeSharedMasterStory({
      masterFrame: ml,
      side: "single",
      fullText,
      doubleSided: false,
      totalPages: baseProbe.requiredPages,
      pageOverrides: maskedOv,
    });
    expect(maskedDist.slicesByPage[2].text).toBe(baseDist.slicesByPage[2].text);
  });

  it("P2-13 & cleanup: distinct Multi-Line boxes stay independent, restore/prune helpers work cleanly, and unified zIndex map interleaves Master & Normal items", () => {
    const mp = createEmptyMasterPages(false, "rtl");
    const whiteBg: MasterFrame = {
      id: "mf-bg",
      kind: "rect",
      page: 1,
      xMm: 10,
      yMm: 20,
      wMm: 180,
      hMm: 200,
      flip: false,
      text: "",
      backgroundColor: "#FFFFFF",
      locked: true,
    };
    const mlA = makeMl("mf-a", 40);
    const mlB = makeMl("mf-b", 90);
    mp.single.frames.push(whiteBg, mlA, mlB);

    let stories = updateMasterBoxStoryText(createEmptyMasterStories(), "mf-a", "متن اول ".repeat(14), "rtl");
    stories = updateMasterBoxStoryText(stories, "mf-b", "متن دوم جدا", "rtl");

    const normalRect: StudioFrame = {
      id: "nf-1",
      kind: "rect",
      page: 2,
      xMm: 30,
      yMm: 50,
      wMm: 60,
      hMm: 25,
      flip: false,
      text: "",
    };

    // Send normalRect behind whiteBg on Page 2 ONLY
    let ov = arrangePageStackItem(
      createEmptyPageOverrides(),
      2,
      [
        { source: "master", masterFrameId: "mf-bg" },
        { source: "master", masterFrameId: "mf-a" },
        { source: "master", masterFrameId: "mf-b" },
        { source: "normal", frameId: "nf-1" },
      ],
      { source: "normal", frameId: "nf-1" },
      "send-to-back",
    );
    ov = unlockMasterObjectOnPage(ov, 2, "mf-bg");
    ov = setPreservedPageFloor(ov, 11);

    expect(hasOverridesOnPage(ov, 2)).toBe(true);
    expect(hasOverridesOnPage(ov, 1)).toBe(false);

    const zMap = buildUnifiedPageZIndexMap({
      pageCount: 2,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [normalRect],
      overrides: ov,
    });
    // On Page 2: nf-1 (z=10) sits BELOW mf-bg (z=11)
    expect(zMap.normalZIndex["nf-1"]).toBeLessThan(zMap.masterZIndex["2::mf-bg"]);
    // Derived pages account for overrides
    expect(
      computeDerivedMasterFlowPages({ masterPages: mp, masterStories: stories, doubleSided: false, pageOverrides: ov }),
    ).toBeGreaterThan(1);

    // Restoring Z-order only preserves unlock override & preservedPageFloor while moving nf-1 back above mf-bg
    const zRestored = restorePageZOrder(ov, 2);
    expect(zRestored.byPage[2]?.["mf-bg"]?.unlocked).toBe(true);
    expect(zRestored.preservedPageFloor).toBe(11);
    const zMapAfter = buildUnifiedPageZIndexMap({
      pageCount: 2,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [normalRect],
      overrides: zRestored,
    });
    expect(zMapAfter.normalZIndex["nf-1"]).toBeGreaterThan(zMapAfter.masterZIndex["2::mf-bg"]);

    // Restore single object vs restore all on page
    const restoredAll = restoreAllMasterObjectsOnPage(ov, 2);
    expect(hasOverridesOnPage(restoredAll, 2)).toBe(false);
    expect(restoredAll.preservedPageFloor).toBe(11);

    // Prune removes stale IDs while keeping live overrides & preservedPageFloor
    const withStale = unlockMasterObjectOnPage(ov, 3, "deleted-master-id");
    const pruned = prunePageOverrides(withStale, mp, []);
    expect(pruned.byPage[3]).toBeUndefined();
    expect(pruned.byPage[2]?.["mf-bg"]?.unlocked).toBe(true);
    expect(pruned.zOrderByPage[2]?.some((r) => r.source === "normal" && r.frameId === "nf-1")).toBe(false);
    expect(pruned.preservedPageFloor).toBe(11);

    const restoredOne = restoreMasterObjectOnPage(ov, 2, "mf-bg");
    expect(restoredOne.byPage[2]).toBeUndefined();
  });
});

describe("Phase 2 — Steps 2C, 2D & 2E: Normal-Mode Overrides UI, Unified Cross-Layer Z-Order, White Mask, Persistence & Export", () => {
  it("P2-08, P2-09, P2-10: Master instances default to locked on normal pages, unlock/override/delete/restore locally without mutating global Master, and keep Single-Line read-only", () => {
    const settings = defaultDocumentSettings();
    const mp = createEmptyMasterPages(false, "rtl");
    const hdr: MasterFrame = {
      id: "mf-hdr",
      kind: "text",
      page: 1,
      xMm: 12.7,
      yMm: 4,
      wMm: 140,
      hMm: 8,
      flip: false,
      text: "مستقل ہیڈر",
      singleLine: true,
      dir: "rtl",
    };
    const bg: MasterFrame = {
      id: "mf-white",
      kind: "rect",
      page: 1,
      xMm: 20,
      yMm: 40,
      wMm: 100,
      hMm: 40,
      flip: false,
      text: "",
      backgroundColor: "#FFFFFF",
    };
    mp.single.frames.push(hdr, bg);

    let ov = createEmptyPageOverrides();
    const onSelectMaster = vi.fn();
    const onUnlock = vi.fn((p: number, id: string) => {
      ov = unlockMasterObjectOnPage(ov, p, id);
    });
    const onDelete = vi.fn((p: number, id: string) => {
      ov = deleteMasterObjectOnPage(ov, p, id);
    });
    const onRestore = vi.fn((p: number, id: string) => {
      ov = restoreMasterObjectOnPage(ov, p, id);
    });

    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={2}
        tool="select"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        pageOverrides={ov}
        selectedMasterInstance={{ page: 2, masterFrameId: "mf-hdr" }}
        onSelectMasterInstance={onSelectMaster}
        onUnlockMasterOnPage={onUnlock}
        onDeleteMasterOnPage={onDelete}
        onRestoreMasterOnPage={onRestore}
      />,
    );

    // Locked by default on normal pages
    const p2Hdr = document.querySelector("[data-studio-master-page='2'][data-studio-master-frame-id='mf-hdr']") as HTMLElement;
    expect(p2Hdr.getAttribute("data-studio-master-locked")).toBe("true");
    expect(p2Hdr.querySelector("[data-studio-master-selection='locked']")).toBeTruthy();

    // Click Unlock on This Page in override bar
    const unlockBtn = document.querySelector("[data-studio-override-action='unlock']") as HTMLButtonElement;
    expect(unlockBtn).toBeTruthy();
    fireEvent.click(unlockBtn);
    expect(onUnlock).toHaveBeenCalledWith(2, "mf-hdr");

    // Apply move/resize override on Page 2 ONLY
    ov = updateMasterObjectOverrideOnPage(ov, 2, "mf-hdr", { xMm: 30, yMm: 12 });
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={2}
        tool="select"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        pageOverrides={ov}
        selectedMasterInstance={{ page: 2, masterFrameId: "mf-hdr" }}
        onSelectMasterInstance={onSelectMaster}
        onUnlockMasterOnPage={onUnlock}
        onDeleteMasterOnPage={onDelete}
        onRestoreMasterOnPage={onRestore}
      />,
    );

    // Page 2 is unlocked & overridden (still strictly non-editable Single-Line!), while Page 1 & global Master are untouched
    const p2HdrUnlocked = document.querySelector("[data-studio-master-page='2'][data-studio-master-frame-id='mf-hdr']") as HTMLElement;
    const p1Hdr = document.querySelector("[data-studio-master-page='1'][data-studio-master-frame-id='mf-hdr']") as HTMLElement;
    expect(p2HdrUnlocked.getAttribute("data-studio-master-locked")).toBe("false");
    expect(p2HdrUnlocked.getAttribute("data-studio-master-overridden")).toBe("true");
    expect(p2HdrUnlocked.querySelectorAll("[data-studio-master-handle]").length).toBe(8);
    expect(p2HdrUnlocked.querySelector("textarea:not([readonly])")).toBeNull();
    expect(p1Hdr.getAttribute("data-studio-master-locked")).toBe("true");
    expect(mp.single.frames[0].xMm).toBe(12.7);

    // Delete on Page 2 ONLY -> disappears on Page 2, stays on Page 1 & global Master
    fireEvent.click(document.querySelector("[data-studio-override-action='delete-on-page']") as HTMLButtonElement);
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={2}
        tool="select"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        pageOverrides={ov}
        selectedMasterInstance={null}
        onRestoreMasterOnPage={onRestore}
      />,
    );
    expect(document.querySelector("[data-studio-master-page='2'][data-studio-master-frame-id='mf-hdr']")).toBeNull();
    expect(document.querySelector("[data-studio-master-page='1'][data-studio-master-frame-id='mf-hdr']")).toBeTruthy();
    expect(mp.single.frames).toHaveLength(2);

    // Restore Master Object on Page 2 -> reappears locked with inherited geometry
    onRestore(2, "mf-hdr");
    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={2}
        tool="select"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        pageOverrides={ov}
        selectedMasterInstance={null}
      />,
    );
    const p2Restored = document.querySelector("[data-studio-master-page='2'][data-studio-master-frame-id='mf-hdr']") as HTMLElement;
    expect(p2Restored).toBeTruthy();
    expect(p2Restored.getAttribute("data-studio-master-locked")).toBe("true");
  });

  it("P2-14, P2-15, P2-16, P2-17, P2-18, P2-19: White Background Mask interleaves CSS zIndex in canvas, Edit menu dispatches, QPG/IDB/Print/PDF order match, and DOCX stays non-destructive", async () => {
    // Edit menu promotions exist & dispatch cleanly
    const editMenu = DOCUMENT_MENU_BAR.find((m) => m.id === "edit")!;
    for (const id of ["edit.sendBack", "edit.bringFront", "edit.lockObjects"]) {
      expect(editMenu.items.find((i) => "id" in i && i.id === id)?.type).toBe("action");
    }
    const sendToBack = vi.fn();
    const bringToFront = vi.fn();
    const toggleLockObjects = vi.fn();
    const baseHandlers = {
      newDocument: vi.fn(), openLibrary: vi.fn(), upload: vi.fn(), downloadTxt: vi.fn(),
      downloadDocx: vi.fn(), downloadPdf: vi.fn(), print: vi.fn(), openPageSetup: vi.fn(),
      find: vi.fn(), toggleOutline: vi.fn(), toggleQuality: vi.fn(), toggleGlossary: vi.fn(),
      toggleSettings: vi.fn(), toggleFullscreen: vi.fn(), setViewMode: vi.fn(), setZoom: vi.fn(),
      setRulerUnit: vi.fn(), toggleRuler: vi.fn(), loadExample: vi.fn(), promptLink: vi.fn(),
      setDir: vi.fn(), standardize: vi.fn(), audit: vi.fn(), showStats: vi.fn(),
      startDictation: vi.fn(), openQalamAi: vi.fn(), openHelp: vi.fn(),
      sendToBack, bringToFront, toggleLockObjects,
    };
    dispatchDocumentMenuAction("edit.sendBack", null, baseHandlers);
    dispatchDocumentMenuAction("edit.bringFront", null, baseHandlers);
    dispatchDocumentMenuAction("edit.lockObjects", null, baseHandlers);
    expect(sendToBack).toHaveBeenCalledTimes(1);
    expect(bringToFront).toHaveBeenCalledTimes(1);
    expect(toggleLockObjects).toHaveBeenCalledTimes(1);

    // Unified CSS zIndex in DocumentCanvas (White Background Mask on Page 2 ONLY)
    const settings = defaultDocumentSettings();
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames.push(
      { id: "mf-hdr", kind: "text", page: 1, xMm: 12.7, yMm: 4, wMm: 120, hMm: 7, flip: false, text: `کتاب ${PAGE_NUMBER_TOKEN}`, singleLine: true, dir: "rtl" },
      { id: "mf-white-bg", kind: "rect", page: 1, xMm: 15, yMm: 40, wMm: 160, hMm: 90, flip: false, text: "", backgroundColor: "#FFFFFF", locked: true },
    );
    const normalP1: StudioFrame = { id: "nf-p1", kind: "rect", page: 1, xMm: 30, yMm: 50, wMm: 50, hMm: 20, flip: false, text: "" };
    const normalP2: StudioFrame = { id: "nf-p2", kind: "text", page: 2, xMm: 30, yMm: 50, wMm: 80, hMm: 25, flip: false, text: "محفوظ نارمل متن" };

    // Send nf-p2 behind mf-white-bg on Page 2 ONLY
    const maskedOverrides = arrangePageStackItem(
      createEmptyPageOverrides(),
      2,
      [
        { source: "master", masterFrameId: "mf-hdr" },
        { source: "master", masterFrameId: "mf-white-bg" },
        { source: "normal", frameId: "nf-p2" },
      ],
      { source: "normal", frameId: "nf-p2" },
      "send-to-back",
    );

    render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={2}
        tool="select"
        frames={[normalP1, normalP2]}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        pageOverrides={maskedOverrides}
      />,
    );

    // Verify neither wrapper creates an isolated z-[5]/z-[6] stacking context in unified normal mode
    const overlay = document.querySelector("[data-studio-master-overlay='true']") as HTMLElement;
    const objLayer = document.querySelector("[data-studio-objects='true']") as HTMLElement;
    expect(overlay.className).not.toContain("z-[5]");
    expect(objLayer.className).not.toContain("z-[6]");

    // Verify exact computed cross-layer z-index: on Page 2 nf-p2 < mf-white-bg; on Page 1 nf-p1 > mf-white-bg
    const zNfP2 = Number(document.querySelector("[data-studio-frame-id='nf-p2']")?.getAttribute("data-studio-z-index"));
    const zBgP2 = Number(document.querySelector("[data-studio-master-page='2'][data-studio-master-frame-id='mf-white-bg']")?.getAttribute("data-studio-z-index"));
    const zNfP1 = Number(document.querySelector("[data-studio-frame-id='nf-p1']")?.getAttribute("data-studio-z-index"));
    const zBgP1 = Number(document.querySelector("[data-studio-master-page='1'][data-studio-master-frame-id='mf-white-bg']")?.getAttribute("data-studio-z-index"));
    expect(zNfP2).toBeLessThan(zBgP2);
    expect(zNfP1).toBeGreaterThan(zBgP1);

    // Browser Print & Server PDF unified materialization puts nf-p2 BEFORE mf-white-bg on Page 2, and nf-p1 AFTER mf-white-bg on Page 1
    const materialized = materializeDocumentFramesForPages({
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: maskedOverrides,
      normalFrames: [normalP1, normalP2],
      doubleSided: false,
      totalPages: 2,
    });
    const p2Ids = materialized.filter((f) => f.page === 2).map((f) => f.id);
    const p1Ids = materialized.filter((f) => f.page === 1).map((f) => f.id);
    expect(p2Ids.indexOf("nf-p2")).toBeLessThan(p2Ids.indexOf("__master_p2_mf-white-bg"));
    expect(p1Ids.indexOf("nf-p1")).toBeGreaterThan(p1Ids.indexOf("__master_p1_mf-white-bg"));

    // QPG v2 & DocumentLibrary (IndexedDB model) persistence round-trip
    const qpgDoc: QpgDocument = {
      title: "Mask Test",
      content: { type: "doc", content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [{ type: "text", text: "بنیادی کہانی" }] }] },
      frames: [normalP1, normalP2],
      documentSettings: settings,
      minimumPages: 2,
      columns: { count: 1, gutterMm: 0 },
      viewMode: "pages",
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: maskedOverrides,
    };
    const reopenedQpg = deserializeQpg(serializeQpg(qpgDoc));
    expect(reopenedQpg.pageOverrides).toEqual(maskedOverrides);

    const memLib = createMemoryDocumentLibrary();
    const created = await memLib.createDocument({
      title: "IDB Mask Test",
      content: qpgDoc.content,
      documentSettings: settings,
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: maskedOverrides,
    });
    const fetched = await memLib.getDocument(created.id);
    expect(fetched?.pageOverrides).toEqual(maskedOverrides);

    // DOCX stays non-destructive (preserves body text + Master header + dynamic PAGE field)
    const docx = createDocxDocument(qpgDoc.content, "rtl", settings, {
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
    });
    const buf = await Packer.toBuffer(docx);
    const zip = await JSZip.loadAsync(buf);
    let xml = "";
    for (const [name, entry] of Object.entries(zip.files)) {
      if (name.endsWith(".xml")) xml += await entry.async("text");
    }
    expect(xml).toContain("بنیادی کہانی");
    expect(xml).toContain("کتاب");
    expect(xml).toContain("PAGE");
  });
});

describe("Master Page Phase 2 Correction — Default Writing Frame, White Background & Safe Deletion (MP-C01..MP-C18)", () => {
  it("MP-C01 & MP-C02: new Single Page & Double Pages documents initialize the real default Master Multi-Line Writing Frame with opaque #FFFFFF fill and zero auto-created headers/footers/numbers", () => {
    const singleSettings = defaultDocumentSettings();
    const singleMp = createDefaultMasterPages(singleSettings, "rtl");
    expect(singleMp.mode).toBe("single");
    expect(singleMp.single.frames).toHaveLength(1);
    expect(singleMp.left.frames).toHaveLength(0);
    expect(singleMp.right.frames).toHaveLength(0);

    const wf = singleMp.single.frames[0];
    expect(wf.id).toBe(DEFAULT_MASTER_WRITING_FRAME_IDS.single);
    expect(isDefaultMasterWritingFrameId(wf.id)).toBe(true);
    expect(wf.kind).toBe("text");
    expect(wf.singleLine).toBe(false);
    expect(wf.backgroundColor).toBe("#FFFFFF");
    expect(wf.borderPattern).toBe("none");
    expect(wf.text).toBe("");
    // Matches document's configured A4 margins (25.4mm for default normal preset)
    expect(wf.xMm).toBeCloseTo(25.4, 2);
    expect(wf.yMm).toBeCloseTo(25.4, 2);
    expect(wf.wMm).toBeCloseTo(210 - 50.8, 2);
    expect(wf.hMm).toBeCloseTo(297 - 50.8, 2);

    // And respects InPage 12.7mm New Document margins
    const inpage127Settings = {
      ...singleSettings,
      page: {
        ...singleSettings.page,
        margins: { preset: "custom" as const, topMm: 12.7, bottomMm: 12.7, startMm: 12.7, endMm: 12.7 },
      },
    };
    const inpage127Wf = createDefaultMasterPages(inpage127Settings, "rtl").single.frames[0];
    expect(inpage127Wf.xMm).toBeCloseTo(12.7, 2);
    expect(inpage127Wf.yMm).toBeCloseTo(12.7, 2);
    expect(inpage127Wf.wMm).toBeCloseTo(210 - 25.4, 2);
    expect(inpage127Wf.hMm).toBeCloseTo(297 - 25.4, 2);

    const doubleSettings = {
      ...defaultDocumentSettings(),
      page: { ...defaultDocumentSettings().page, doubleSided: true },
    };
    const doubleMp = createDefaultMasterPages(doubleSettings, "rtl");
    expect(doubleMp.mode).toBe("double-sided");
    expect(doubleMp.single.frames).toHaveLength(0);
    expect(doubleMp.left.frames).toHaveLength(1);
    expect(doubleMp.right.frames).toHaveLength(1);
    expect(doubleMp.left.frames[0].id).toBe(DEFAULT_MASTER_WRITING_FRAME_IDS.left);
    expect(doubleMp.right.frames[0].id).toBe(DEFAULT_MASTER_WRITING_FRAME_IDS.right);
    expect(doubleMp.left.frames[0].backgroundColor).toBe("#FFFFFF");
    expect(doubleMp.right.frames[0].backgroundColor).toBe("#FFFFFF");
  });

  it("MP-C03, MP-C04, MP-C05, MP-C06, MP-C15, MP-C16, MP-C17: typing in default Master Writing Frame edits shared Story across pages, Send to Back places normal object behind the real white writing frame on Page 2 ONLY, and QPG/PDF/DOCX preserve everything", async () => {
    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    const wfId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;
    // Shrink default frame height in this test so moderate text cleanly spans 3 pages
    mp.single.frames[0] = { ...mp.single.frames[0], wMm: 60, hMm: 18 };

    let stories = createEmptyMasterStories();
    const onStoryChange = vi.fn((id: string, full: string) => {
      stories = updateMasterBoxStoryText(stories, id, full, "rtl");
    });

    const normalRectP2: StudioFrame = {
      id: "norm-p2",
      kind: "rect",
      page: 2,
      xMm: 18,
      yMm: 16,
      wMm: 30,
      hMm: 10,
      flip: false,
      text: "",
      backgroundColor: "#1D4ED8",
    };
    const normalRectP3: StudioFrame = {
      id: "norm-p3",
      kind: "rect",
      page: 3,
      xMm: 18,
      yMm: 16,
      wMm: 30,
      hMm: 10,
      flip: false,
      text: "",
      backgroundColor: "#1D4ED8",
    };

    const { rerender } = render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={true}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={3}
        tool="text"
        frames={[normalRectP2, normalRectP3]}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        masterStories={stories}
        pageOverrides={createEmptyPageOverrides()}
        onMasterBoxStoryTextChange={onStoryChange}
      />,
    );

    // Default Master Writing Frame renders on normal Page 1 with opaque white fill
    const p1Default = document.querySelector(`[data-studio-master-page='1'][data-studio-master-frame-id='${wfId}']`) as HTMLElement;
    expect(p1Default).toBeTruthy();
    expect(p1Default.getAttribute("data-studio-master-default-writing-frame")).toBe("true");
    expect(p1Default.getAttribute("data-studio-master-bg")).toBe("#FFFFFF");
    expect(p1Default.querySelector("[data-studio-text-frame-bg='true']")).toBeTruthy();

    // Type multi-page text into Page 1's repeated default Master Writing Frame
    const longBody = Array.from({ length: 24 }, (_, i) => `پیراگراف_${i + 1}`).join(" ");
    const p1Textarea = p1Default.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(p1Textarea, { target: { value: longBody } });
    expect(getMasterBoxStoryText(stories, wfId)).toBe(longBody);

    // Send normalRectP2 to back -> behind the REAL default white Master Writing Frame on Page 2 ONLY!
    const p2Refs = resolvePageRenderStack({
      page: 2,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [normalRectP2, normalRectP3],
      overrides: createEmptyPageOverrides(),
    }).map((item) => item.ref);
    const ov = arrangePageStackItem(
      createEmptyPageOverrides(),
      2,
      p2Refs,
      { source: "normal", frameId: "norm-p2" },
      "send-to-back",
    );

    rerender(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={true}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        rulerVisible={false}
        minimumPages={3}
        tool="select"
        frames={[normalRectP2, normalRectP3]}
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        masterPages={mp}
        masterStories={stories}
        pageOverrides={ov}
        onMasterBoxStoryTextChange={onStoryChange}
      />,
    );

    const p2Wf = document.querySelector(`[data-studio-master-page='2'][data-studio-master-frame-id='${wfId}']`) as HTMLElement;
    const p3Wf = document.querySelector(`[data-studio-master-page='3'][data-studio-master-frame-id='${wfId}']`) as HTMLElement;
    const normP2El = document.querySelector("[data-studio-frame-id='norm-p2']") as HTMLElement;
    const normP3El = document.querySelector("[data-studio-frame-id='norm-p3']") as HTMLElement;

    // Shared Story flowed seamlessly onto Page 2 & Page 3 without loss/duplication
    const p1Text = (document.querySelector(`[data-studio-master-page='1'][data-studio-master-frame-id='${wfId}'] textarea`) as HTMLTextAreaElement).value;
    const p2Text = (p2Wf.querySelector("textarea") as HTMLTextAreaElement).value;
    const p3Text = (p3Wf.querySelector("textarea") as HTMLTextAreaElement).value;
    expect(p1Text.length).toBeGreaterThan(0);
    expect(p2Text.length).toBeGreaterThan(0);
    expect((p1Text + p2Text + p3Text).startsWith(longBody.slice(0, 40))).toBe(true);

    // Page 2: normal object behind real white Master Writing Frame; Page 3: untouched (normal above Master)
    expect(Number(normP2El.getAttribute("data-studio-z-index"))).toBeLessThan(Number(p2Wf.getAttribute("data-studio-z-index")));
    expect(Number(normP3El.getAttribute("data-studio-z-index"))).toBeGreaterThan(Number(p3Wf.getAttribute("data-studio-z-index")));

    // PDF/Print materialization paints norm-p2 BEFORE white default Master Writing Frame on Page 2
    const materialized = materializeDocumentFramesForPages({
      masterPages: mp,
      masterStories: stories,
      pageOverrides: ov,
      normalFrames: [normalRectP2, normalRectP3],
      doubleSided: false,
      totalPages: 3,
    });
    const p2Print = materialized.filter((f) => f.page === 2);
    expect(p2Print[0].id).toBe("norm-p2");
    expect(p2Print[1].id).toBe(`__master_p2_${wfId}`);
    expect(renderPrintFrame(p2Print[1])).toContain("background:#FFFFFF;");
    expect(renderPrintFrame(p2Print[1])).toContain("border:none;");

    // QPG v2 round-trip preserves default writing frame, shared Story, and Page 2 Send-to-Back stacking
    const qpgDoc: QpgDocument = {
      title: "Default Writing Frame Doc",
      content: { type: "doc", content: [{ type: "paragraph", content: [] }] },
      frames: [normalRectP2, normalRectP3],
      documentSettings: settings,
      minimumPages: 3,
      columns: { count: 1, gutterMm: 0 },
      viewMode: "pages",
      masterPages: mp,
      masterStories: stories,
      pageOverrides: ov,
    };
    const reopened = deserializeQpg(serializeQpg(qpgDoc));
    expect(reopened.masterPages?.single.frames[0].id).toBe(wfId);
    expect(reopened.masterPages?.single.frames[0].backgroundColor).toBe("#FFFFFF");
    expect(getMasterBoxStoryText(reopened.masterStories!, wfId)).toBe(longBody);
    expect(reopened.pageOverrides?.zOrderByPage[2]?.[0]).toEqual({ source: "normal", frameId: "norm-p2" });

    // DOCX export preserves full Master Writing Frame Story non-destructively
    const docx = createDocxDocument(qpgDoc.content, "rtl", settings, {
      masterPages: mp,
      masterStories: stories,
    });
    const buf = await Packer.toBuffer(docx);
    const zip = await JSZip.loadAsync(buf);
    const docXml = (await zip.file("word/document.xml")?.async("text")) ?? "";
    const extractedText = [...docXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join("");
    expect(extractedText).toContain("پیراگراف_1");
    expect(extractedText).toContain("پیراگراف_24");
  });

  it("MP-C07..MP-C14: domain deletion guard blocks deleting non-empty Master Multi-Line frames (Page 1, later page, overflow, locally suppressed), isolates independent frames, allows deletion once empty, and supports recreation or page-local frames", () => {
    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    const wfId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;
    const secondEmptyFrame: MasterFrame = {
      id: "mf-secondary-empty",
      kind: "text",
      page: 1,
      xMm: 20,
      yMm: 180,
      wMm: 80,
      hMm: 30,
      flip: false,
      text: "",
      singleLine: false,
      dir: "rtl",
    };
    mp.single.frames.push(secondEmptyFrame);

    // MP-C07: Text on Page 1 -> deletion blocked with exact InPage warning
    let stories = updateMasterBoxStoryText(createEmptyMasterStories(), wfId, "صفحہ اول کا متن", "rtl");
    expect(masterFrameStoryHasText(stories, wfId, mp)).toBe(true);
    const g1 = guardMasterFramesUpdate(mp, "single", [secondEmptyFrame], stories);
    expect(g1.allowed).toBe(false);
    if (!g1.allowed) {
      expect(g1.blockedFrameIds).toEqual([wfId]);
      expect(g1.messageEn).toBe(MASTER_TEXT_FRAME_NON_EMPTY_WARNING_EN);
      expect(g1.messageUr).toBe(MASTER_TEXT_FRAME_NON_EMPTY_WARNING_UR);
    }

    // Independent empty Master Multi-Line frame CAN be deleted even while default frame has text
    const gIndependent = guardMasterFramesUpdate(mp, "single", [mp.single.frames[0]], stories);
    expect(gIndependent.allowed).toBe(true);

    // MP-C08 & MP-C09: Text overflowed across later pages -> deletion of frame & deletion of Master side BOTH blocked
    stories = updateMasterBoxStoryText(stories, wfId, "\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\nمتن آخری صفحے پر", "rtl");
    expect(guardMasterFramesUpdate(mp, "single", [], stories).allowed).toBe(false);
    expect(guardMasterSideDeletion(mp, "single", stories).allowed).toBe(false);

    // MP-C10: Repeated instance locally suppressed on Page 1, but shared Story still contains text -> STILL blocked
    const suppressedOv = deleteMasterObjectOnPage(createEmptyPageOverrides(), 1, wfId);
    expect(suppressedOv.byPage[1][wfId].deleted).toBe(true);
    expect(guardMasterFramesUpdate(mp, "single", [secondEmptyFrame], stories).allowed).toBe(false);

    // MP-C11 & MP-C12: Clear the target Story completely -> deletion succeeds and repeated instances vanish
    stories = updateMasterBoxStoryText(stories, wfId, "", "rtl");
    expect(masterFrameStoryHasText(stories, wfId, mp)).toBe(false);
    expect(guardMasterFramesUpdate(mp, "single", [secondEmptyFrame], stories).allowed).toBe(true);
    const afterDeleteMp = { ...mp, single: { frames: [] } };
    const materializedAfterDelete = materializeDocumentFramesForPages({
      masterPages: afterDeleteMp,
      masterStories: stories,
      pageOverrides: createEmptyPageOverrides(),
      normalFrames: [],
      doubleSided: false,
      totalPages: 3,
    });
    expect(materializedAfterDelete).toHaveLength(0);

    // MP-C13 & MP-C14: Recreated Master Multi-Line frame gets an independent Story; page-local frame stays on Page 2 only
    const recreatedMaster: MasterFrame = {
      id: "mf-recreated-body",
      kind: "text",
      page: 1,
      xMm: 15,
      yMm: 20,
      wMm: 160,
      hMm: 200,
      flip: false,
      text: "",
      singleLine: false,
      backgroundColor: "#FFFFFF",
      dir: "rtl",
    };
    const localFrameP2: StudioFrame = {
      id: "local-p2-text",
      kind: "text",
      page: 2,
      xMm: 30,
      yMm: 100,
      wMm: 90,
      hMm: 40,
      flip: false,
      text: "صرف صفحہ ۲ کا مقامی متن",
    };
    const recreatedMp = { ...afterDeleteMp, single: { frames: [recreatedMaster] } };
    const recreatedStories = updateMasterBoxStoryText(stories, "mf-recreated-body", "نیا ماسٹر متن", "rtl");
    const mats = materializeDocumentFramesForPages({
      masterPages: recreatedMp,
      masterStories: recreatedStories,
      pageOverrides: createEmptyPageOverrides(),
      normalFrames: [localFrameP2],
      doubleSided: false,
      totalPages: 3,
    });
    // Recreated Master repeats on pages 1, 2, 3; local text frame appears ONLY on page 2
    expect(mats.filter((f) => f.id.includes("mf-recreated-body"))).toHaveLength(3);
    expect(mats.filter((f) => f.id === "local-p2-text").map((f) => f.page)).toEqual([2]);
    expect(getMasterBoxStoryText(recreatedStories, wfId)).toBe("");
  });
});

describe("Master Page Phase 2 Bug-Fix Regressions — Issue 1 (Object... Context Menu) & Issue 2 (Urdu Text Integrity)", () => {
  it("Issue 1: Object... context menu is enabled for a single selected Master frame, disabled without a valid single target, and FormatDialog updates the intended Master object only", () => {
    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    const wf = mp.single.frames[0];
    const onAction = vi.fn();

    // 1. Right-click on single selected Master frame -> Object... MUST be enabled!
    const { rerender } = render(
      <StudioPictureContextMenu
        toolMode="arrow"
        getDisabledIds={(mode, frameId) => {
          const disabled = new Set<"zoom" | "importPicture" | "selectAll" | "cut" | "copy" | "clear" | "paste" | "object">();
          if (mode === "arrow-empty") {
            disabled.add("object");
            return disabled;
          }
          const targets = mp.single.frames.filter((f) => f.id === frameId);
          if (targets.length !== 1) disabled.add("object");
          return disabled;
        }}
        onZoom={vi.fn()}
        onAction={onAction}
      />,
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent("studio-picture-context", {
          detail: { id: wf.id, x: 120, y: 120, tool: "select" },
        }),
      );
    });
    const objItem = document.querySelector("[data-picture-menu='object']") as HTMLButtonElement;
    expect(objItem).toBeTruthy();
    expect(objItem.disabled).toBe(false);
    fireEvent.click(objItem);
    expect(onAction).toHaveBeenCalledWith("object", wf.id, "arrow");

    // 2. Without a valid single selection (multi-selected / unknown id) -> Object... stays disabled
    rerender(
      <StudioPictureContextMenu
        toolMode="arrow"
        getDisabledIds={(_mode, frameId) => {
          const disabled = new Set<"zoom" | "importPicture" | "selectAll" | "cut" | "copy" | "clear" | "paste" | "object">();
          const targets = mp.single.frames.filter((f) => f.id === frameId);
          if (targets.length !== 1) disabled.add("object");
          return disabled;
        }}
        onZoom={vi.fn()}
        onAction={onAction}
      />,
    );
    act(() => {
      window.dispatchEvent(
        new CustomEvent("studio-picture-context", {
          detail: { id: "non-existent-id", x: 140, y: 140, tool: "select" },
        }),
      );
    });
    const disabledObj = document.querySelector("[data-picture-menu='object']") as HTMLButtonElement;
    expect(disabledObj).toBeTruthy();
    expect(disabledObj.disabled).toBe(true);

    // 3. FormatDialog edits the Master frame geometry & background without mutating normal frames
    const returnFocus = { current: null as HTMLElement | null };
    let appliedMaster = wf;
    render(
      <FormatDialog
        frame={wf}
        returnFocus={returnFocus}
        onCancel={vi.fn()}
        onApply={(patch) => {
          const updated = applyObjectGeometry(wf, patch);
          if (updated) appliedMaster = { ...wf, ...updated, page: 1 };
        }}
      />,
    );
    const widthInput = document.querySelector("[data-studio-format-object-dialog='true'] input[aria-label='Width']") as HTMLInputElement;
    expect(widthInput).toBeTruthy();
    fireEvent.change(widthInput, { target: { value: "150mm" } });
    const form = document.querySelector("[data-studio-format-object-dialog='true']") as HTMLFormElement;
    fireEvent.submit(form);
    expect(appliedMaster.wMm).toBeCloseTo(150, 2);
    expect(appliedMaster.id).toBe(wf.id);
    expect(appliedMaster.kind).toBe("text");
    expect(appliedMaster.singleLine).toBe(false);
  });

  it("Issue 2: exact Urdu phrase 'مواہب الرحمن فی تفسیر القرآن' never loses words in Nastaliq Master Multi-Line frames, preserves order across genuine overflow, and round-trips through QPG v2", () => {
    const phrase = "مواہب الرحمن فی تفسیر القرآن";
    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    const wfId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;

    // 1. Even in a compact 55mm x 12mm Nastaliq Multi-Line Master frame, the full 28-char phrase stays intact on Page 1
    const compactFrame: MasterFrame = {
      ...mp.single.frames[0],
      wMm: 55,
      hMm: 12,
      typography: { ...settings.typography, defaultRtlFontId: "jameel-noori-nastaleeq", bodyFontSizePt: 12 },
    };
    const compactDist = distributeSharedMasterStory({
      masterFrame: compactFrame,
      side: "single",
      fullText: phrase,
      doubleSided: false,
      totalPages: 2,
      useDomMeasurement: false,
    });
    expect(compactDist.slicesByPage[1].text).toBe(phrase);
    expect(compactDist.requiredPages).toBe(1);

    // 2. When text genuinely overflows a very narrow box onto Page 2, resolveMasterStoryPageForOffset moves caret to Page 2 cleanly (zero reversal)
    const tinyFrame: MasterFrame = { ...compactFrame, wMm: 22, hMm: 10 };
    const overflowDist = distributeSharedMasterStory({
      masterFrame: tinyFrame,
      side: "single",
      fullText: phrase,
      doubleSided: false,
      totalPages: 3,
      useDomMeasurement: false,
    });
    const combined =
      (overflowDist.slicesByPage[1]?.text ?? "") +
      (overflowDist.slicesByPage[2]?.text ?? "") +
      (overflowDist.slicesByPage[3]?.text ?? "");
    expect(combined).toBe(phrase);
    expect(overflowDist.requiredPages).toBeGreaterThan(1);
    const p1End = overflowDist.slicesByPage[1].endOffset;
    const caretTarget = resolveMasterStoryPageForOffset(overflowDist, p1End + 1, true);
    expect(caretTarget?.page).toBe(2);
    expect(caretTarget?.localOffset).toBe(1);

    // 3. Default writing frame + QPG v2 round-trip preserves exact character-for-character phrase
    const stories = updateMasterBoxStoryText(createEmptyMasterStories(), wfId, phrase, "rtl");
    const qpgDoc: QpgDocument = {
      title: "Urdu Integrity",
      content: { type: "doc", content: [{ type: "paragraph", content: [] }] },
      frames: [],
      documentSettings: settings,
      minimumPages: 1,
      columns: { count: 1, gutterMm: 0 },
      viewMode: "pages",
      masterPages: mp,
      masterStories: stories,
      pageOverrides: createEmptyPageOverrides(),
    };
    const reopened = deserializeQpg(serializeQpg(qpgDoc));
    expect(getMasterBoxStoryText(reopened.masterStories!, wfId)).toBe(phrase);
  });
});
