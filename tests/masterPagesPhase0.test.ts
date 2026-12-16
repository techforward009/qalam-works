import { describe, expect, it } from "vitest";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";
import { defaultNewDocumentDraft, settingsFromNewDocument } from "../app/tools/document-studio/components/NewDocumentDialog";
import { defaultDocumentSettings, parseDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { INPAGE_DEFAULT_MARGIN_MM, inPageUnitsToMm, mmToInPageUnits } from "../app/tools/document-studio/utils/pageLayout";
import {
  canEditMasterFrameTextInMode,
  canParticipateInManualLinkChain,
  canPlacePageNumberField,
  createEmptyMasterPages,
  EDITOR_MAX_PAGES,
  formatPageNumberDigits,
  linkMasterFrames,
  masterFacingExtent,
  masterFacingSlot,
  migrateLegacyHeaderFooterToMasterPages,
  PAGE_NUMBER_TOKEN,
  resolveEffectivePageCount,
  resolveMasterNavigationState,
  resolveMasterSideForPage,
  resolveMasterSingleLineText,
  resolvePageNumberFieldsForPage,
  TOTAL_PAGES_TOKEN,
  unlinkMasterFrame,
  validateMasterFrame,
  validateMasterPages,
  type MasterFrame,
} from "../app/tools/document-studio/utils/masterPages";
import {
  createEmptyMasterStories,
  ensureStoriesForLinkChains,
  extractOrderedInPageStories,
  getMasterBoxStoryText,
  linkedStoryPlainText,
  mergeLinkedStoriesForChainJoin,
  updateMasterBoxStoryText,
  validateDocumentMasterStories,
} from "../app/tools/document-studio/utils/linkedStories";
import {
  arrangePageStackItem,
  createEmptyPageOverrides,
  deleteMasterObjectOnPage,
  resolvePageRenderStack,
  restoreMasterObjectOnPage,
  unlockMasterObjectOnPage,
  updateMasterObjectOverrideOnPage,
  validatePageOverrides,
} from "../app/tools/document-studio/utils/pageStacking";

function makeSingleLineMaster(id: string, text: string, patch?: Partial<MasterFrame>): MasterFrame {
  return {
    id,
    kind: "text",
    page: 1,
    xMm: 12.7,
    yMm: 4,
    wMm: 184.6,
    hMm: 7,
    flip: false,
    text,
    singleLine: true,
    dir: "rtl",
    ...patch,
  };
}

function makeMultiLineMaster(id: string, yMm = 40, patch?: Partial<MasterFrame>): MasterFrame {
  return {
    id,
    kind: "text",
    page: 1,
    xMm: 12.7,
    yMm,
    wMm: 184.6,
    hMm: 18,
    flip: false,
    text: "",
    dir: "rtl",
    textInsetsMm: { topMm: 1, rightMm: 1.5, bottomMm: 1, leftMm: 1.5 },
    ...patch,
  };
}

function makeWhiteBgMaster(id = "mf-white-bg"): MasterFrame {
  return {
    id,
    kind: "rect",
    page: 1,
    xMm: 10,
    yMm: 30,
    wMm: 190,
    hMm: 240,
    flip: false,
    text: "",
    backgroundColor: "#FFFFFF",
    locked: true,
  };
}

describe("Phase 0 — Authoritative Single-Line vs Multi-Line Master Text Box rules", () => {
  it("allows text editing for Single-Line boxes ONLY in Master Mode (even when empty)", () => {
    const fixedHeader = makeSingleLineMaster("mf-h1", "تفسیرِ قرآن");
    const emptySingleLine = makeSingleLineMaster("mf-h2", "");

    expect(canEditMasterFrameTextInMode(fixedHeader, "master")).toBe(true);
    expect(canEditMasterFrameTextInMode(fixedHeader, "normal")).toBe(false);
    expect(canEditMasterFrameTextInMode(emptySingleLine, "master")).toBe(true);
    expect(canEditMasterFrameTextInMode(emptySingleLine, "normal")).toBe(false);
    expect(canPlacePageNumberField(fixedHeader)).toBe(true);
    expect(canParticipateInManualLinkChain(fixedHeader)).toBe(false);
  });

  it("blocks text editing for Multi-Line boxes in Master Mode and allows it ONLY on normal pages", () => {
    const trBox = makeMultiLineMaster("mf-tr-1");

    expect(canEditMasterFrameTextInMode(trBox, "master")).toBe(false);
    expect(canEditMasterFrameTextInMode(trBox, "normal")).toBe(true);
    expect(canPlacePageNumberField(trBox)).toBe(false);
    expect(canParticipateInManualLinkChain(trBox)).toBe(true);
  });

  it("rejects Multi-Line Master frames that attempt to store text inside Master definitions", () => {
    const invalid = makeMultiLineMaster("mf-bad", 40, { text: "اردو ترجمہ" });
    expect(() => validateMasterFrame(invalid)).toThrow(/Multi-Line Master Text Boxes/);
  });

  it("validates extensible character, paragraph, and object formatting fields on Master frames", () => {
    const formatted = makeMultiLineMaster("mf-styled", 40, {
      characterFormat: {
        fontFamily: "Jameel Noori Nastaleeq",
        fontSizePt: 16,
        bold: false,
        italic: false,
        color: "#111111",
        letterSpacingPt: 0.2,
        script: "urdu",
        dir: "rtl",
      },
      paragraphFormat: {
        align: "justify",
        dir: "rtl",
        spaceBeforePt: 2,
        spaceAfterPt: 4,
        leading: { mode: "points", value: 24 },
        firstLineIndentMm: 5,
        startIndentMm: 0,
        endIndentMm: 0,
      },
      borderColor: "#000000",
      borderWidthMm: 0.35,
      borderPattern: "solid",
      backgroundColor: "#FFFFFF",
      locked: true,
    });
    expect(validateMasterFrame(formatted)).toEqual(formatted);
  });
});

describe("Phase 0 — Double Pages (structure) vs Facing Pages (display) & Master navigation", () => {
  it("computes InPage-faithful bottom navigation and side visibility across all 3 modes", () => {
    expect(resolveMasterNavigationState(false, false, "left")).toEqual({
      visibleSides: ["single"],
      label: "1/1",
      canStepPrev: false,
      canStepNext: false,
    });
    expect(resolveMasterNavigationState(false, true, "left").label).toBe("1/1");

    expect(resolveMasterNavigationState(true, true, "left")).toEqual({
      visibleSides: ["left", "right"],
      label: "1-2/2",
      canStepPrev: false,
      canStepNext: false,
    });

    expect(resolveMasterNavigationState(true, false, "left")).toEqual({
      visibleSides: ["left"],
      label: "1/2",
      canStepPrev: false,
      canStepNext: true,
    });
    expect(resolveMasterNavigationState(true, false, "right")).toEqual({
      visibleSides: ["right"],
      label: "2/2",
      canStepPrev: true,
      canStepNext: false,
    });
  });

  it("places Left Master (Page 1) and Right Master (Page 2) side by side on row 0 in Master Facing spread", () => {
    const size = { width: 700, height: 1000 };
    const leftSlot = masterFacingSlot("left", size);
    const rightSlot = masterFacingSlot("right", size);
    const extent = masterFacingExtent(size);

    expect(leftSlot.y).toBe(rightSlot.y);
    expect(rightSlot.x - leftSlot.x).toBe(700);
    expect(extent.width).toBe(1600);
    expect(extent.height).toBe(1200);
  });

  it("maps odd physical pages to Left Master and even physical pages to Right Master", () => {
    expect(resolveMasterSideForPage(1, false)).toBe("single");
    expect(resolveMasterSideForPage(2, false)).toBe("single");
    expect(resolveMasterSideForPage(1, true)).toBe("left");
    expect(resolveMasterSideForPage(2, true)).toBe("right");
    expect(resolveMasterSideForPage(3, true)).toBe("left");
    expect(resolveMasterSideForPage(4, true)).toBe("right");
  });
});

describe("Phase 0 — Side-specific automatic page numbering (no manual linking)", () => {
  it("numbers all pages in single-page docs in Urdu or English with firstPageNumber", () => {
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames.push(makeSingleLineMaster("mf-pg", `صفحہ ${PAGE_NUMBER_TOKEN} از ${TOTAL_PAGES_TOKEN}`));

    const page1 = resolvePageNumberFieldsForPage({
      masterPages: mp,
      doubleSided: false,
      physicalPage: 1,
      totalPages: 5,
      firstPageNumber: 10,
    });
    expect(page1).toEqual([{ masterFrameId: "mf-pg", side: "single", resolvedText: "صفحہ ۱۰ از ۱۴" }]);

    const englishBox = makeSingleLineMaster("mf-pg-en", `Page ${PAGE_NUMBER_TOKEN}`, { pageNumberScript: "english" });
    expect(
      resolveMasterSingleLineText(englishBox, {
        physicalPage: 3,
        totalPages: 12,
        firstPageNumber: 1,
        defaultScript: "urdu",
      }),
    ).toBe("Page 3");
    expect(formatPageNumberDigits(2026, "urdu")).toBe("۲۰۲۶");
    expect(formatPageNumberDigits(2026, "english")).toBe("2026");
  });

  it("respects side-specific placement on Double Pages: Left=odd only, Right=even only, absent side=none", () => {
    const leftOnly = createEmptyMasterPages(true, "rtl");
    leftOnly.left.frames.push(makeSingleLineMaster("mf-pg-l", PAGE_NUMBER_TOKEN));

    expect(
      resolvePageNumberFieldsForPage({ masterPages: leftOnly, doubleSided: true, physicalPage: 1, totalPages: 4 }),
    ).toEqual([{ masterFrameId: "mf-pg-l", side: "left", resolvedText: "۱" }]);
    expect(
      resolvePageNumberFieldsForPage({ masterPages: leftOnly, doubleSided: true, physicalPage: 2, totalPages: 4 }),
    ).toEqual([]);
    expect(
      resolvePageNumberFieldsForPage({ masterPages: leftOnly, doubleSided: true, physicalPage: 3, totalPages: 4 }),
    ).toEqual([{ masterFrameId: "mf-pg-l", side: "left", resolvedText: "۳" }]);

    // Adding an independent Right page-number box automatically numbers even pages without manual linking.
    leftOnly.right.frames.push(makeSingleLineMaster("mf-pg-r", PAGE_NUMBER_TOKEN, { pageNumberScript: "english" }));
    expect(
      resolvePageNumberFieldsForPage({ masterPages: leftOnly, doubleSided: true, physicalPage: 2, totalPages: 4 }),
    ).toEqual([{ masterFrameId: "mf-pg-r", side: "right", resolvedText: "2" }]);
    expect(
      resolvePageNumberFieldsForPage({ masterPages: leftOnly, doubleSided: true, physicalPage: 4, totalPages: 4 }),
    ).toEqual([{ masterFrameId: "mf-pg-r", side: "right", resolvedText: "4" }]);
  });
});

describe("Phase 0 — Explicit Link/Unlink chains & independent LinkedStory storage", () => {
  it("links 10+ Multi-Line frames in exact user sequence across Left & Right Masters and guards cycles", () => {
    let mp = createEmptyMasterPages(true, "rtl");
    for (let i = 1; i <= 5; i += 1) mp.left.frames.push(makeMultiLineMaster(`l-${i}`, 30 + i * 22));
    for (let i = 1; i <= 5; i += 1) mp.right.frames.push(makeMultiLineMaster(`r-${i}`, 30 + i * 22));
    mp.left.frames.push(makeSingleLineMaster("hdr-l", "سرخی"));

    let seq = 0;
    const ids = () => ({ chainId: `c-${++seq}`, storyId: `s-${seq}` });

    // Rejects Single-Line box in manual link chain
    const bad = linkMasterFrames(mp, { side: "left", masterFrameId: "hdr-l" }, { side: "left", masterFrameId: "l-1" }, ids);
    expect(bad).toEqual({ ok: false, reason: "not-multi-line" });

    // Chain 10 boxes in non-visual cross-spread order: l-1 -> l-3 -> l-2 -> r-1 -> r-2 -> l-4 -> l-5 -> r-3 -> r-4 -> r-5
    const order = [
      { side: "left" as const, masterFrameId: "l-1" },
      { side: "left" as const, masterFrameId: "l-3" },
      { side: "left" as const, masterFrameId: "l-2" },
      { side: "right" as const, masterFrameId: "r-1" },
      { side: "right" as const, masterFrameId: "r-2" },
      { side: "left" as const, masterFrameId: "l-4" },
      { side: "left" as const, masterFrameId: "l-5" },
      { side: "right" as const, masterFrameId: "r-3" },
      { side: "right" as const, masterFrameId: "r-4" },
      { side: "right" as const, masterFrameId: "r-5" },
    ];
    for (let i = 0; i < order.length - 1; i += 1) {
      const res = linkMasterFrames(mp, order[i], order[i + 1], ids);
      expect(res.ok).toBe(true);
      if (res.ok) mp = res.masterPages;
    }

    expect(mp.linkChains).toHaveLength(1);
    expect(mp.linkChains[0].slots).toEqual(order);
    expect(validateMasterPages(mp)).toEqual(mp);

    // Cycle is rejected
    const cycle = linkMasterFrames(mp, order[order.length - 1], order[0], ids);
    expect(cycle).toEqual({ ok: false, reason: "cycle" });

    // Unlink preserves storyId and removes only the unlinked slot
    const unlinked = unlinkMasterFrame(mp, { side: "left", masterFrameId: "l-3" });
    expect(unlinked.unlinked).toBe(true);
    expect(unlinked.preservedStoryId).toBe(mp.linkChains[0].storyId);
    expect(unlinked.masterPages.linkChains[0].slots).toHaveLength(9);
  });

  it("merges linked stories without text loss when joining two chains and extracts InPage stories", () => {
    let mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames.push(
      makeMultiLineMaster("f1", 30),
      makeMultiLineMaster("f2", 60),
      makeMultiLineMaster("f3", 90),
      makeMultiLineMaster("f4", 120),
    );
    let seq = 0;
    const ids = () => ({ chainId: `c-${++seq}`, storyId: `s-${seq}` });

    const r1 = linkMasterFrames(mp, { side: "single", masterFrameId: "f1" }, { side: "single", masterFrameId: "f2" }, ids);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    mp = r1.masterPages;

    const r2 = linkMasterFrames(mp, { side: "single", masterFrameId: "f3" }, { side: "single", masterFrameId: "f4" }, ids);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    mp = r2.masterPages;

    let stories = ensureStoriesForLinkChains(mp, createEmptyMasterStories(), "rtl");
    stories.linkedStories[r1.storyId].paragraphs = [{ text: "ترجمہ حصہ اول", dir: "rtl" }];
    stories.linkedStories[r2.storyId].paragraphs = [{ text: "ترجمہ حصہ دوم", dir: "rtl" }];

    const joined = linkMasterFrames(mp, { side: "single", masterFrameId: "f2" }, { side: "single", masterFrameId: "f3" }, ids);
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    mp = joined.masterPages;
    expect(joined.absorbedStoryId).toBe(r2.storyId);

    stories = mergeLinkedStoriesForChainJoin(stories, joined.storyId, joined.absorbedStoryId!);
    expect(linkedStoryPlainText(stories.linkedStories[joined.storyId])).toBe("ترجمہ حصہ اول\nترجمہ حصہ دوم");
    expect(validateDocumentMasterStories(stories)).toEqual(stories);

    // Multi-Line Master box shared story stays keyed once by masterFrameId (shared across its repeated instances)
    stories = updateMasterBoxStoryText(stories, "standalone", "حاشیہ مشترک", "rtl");
    expect(getMasterBoxStoryText(stories, "standalone")).toBe("حاشیہ مشترک");
    expect(validateDocumentMasterStories(stories)).toEqual(stories);

    // InPage multi-story interop extraction keeps main Arabic story first, then linked translation stories, then shared Multi-Line Master stories
    const inpageStories = extractOrderedInPageStories(["بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ"], mp, stories);
    expect(inpageStories).toEqual([
      ["بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ"],
      ["ترجمہ حصہ اول", "ترجمہ حصہ دوم"],
      ["حاشیہ مشترک"],
    ]);
  });
});

describe("Phase 0 — Unified cross-layer Z-order, white-background masking & per-page overrides", () => {
  it("supports Send to Back behind Master white background on Page 5 ONLY without altering other pages or Master", () => {
    const mp = createEmptyMasterPages(false, "rtl");
    const whiteBg = makeWhiteBgMaster("mf-white-bg");
    const tr1 = makeMultiLineMaster("mf-tr-1", 40);
    const tr2 = makeMultiLineMaster("mf-tr-2", 70);
    // Master order: whiteBg behind tr1 and tr2
    mp.single.frames.push(whiteBg, tr1, tr2);

    const normalNote: StudioFrame = {
      id: "nf-1",
      kind: "rect",
      page: 5,
      xMm: 20,
      yMm: 20,
      wMm: 30,
      hMm: 10,
      flip: false,
      text: "",
    };

    let overrides = createEmptyPageOverrides();

    // Default stack on Page 5: whiteBg < tr1 < tr2 < nf-1
    const beforeP5 = resolvePageRenderStack({
      page: 5,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [normalNote],
      overrides,
    });
    expect(beforeP5.map((item) => item.ref)).toEqual([
      { source: "master", masterFrameId: "mf-white-bg" },
      { source: "master", masterFrameId: "mf-tr-1" },
      { source: "master", masterFrameId: "mf-tr-2" },
      { source: "normal", frameId: "nf-1" },
    ]);

    // Send mf-tr-2 to back on Page 5 -> now sits BELOW mf-white-bg (visually masked!)
    overrides = arrangePageStackItem(
      overrides,
      5,
      beforeP5.map((item) => item.ref),
      { source: "master", masterFrameId: "mf-tr-2" },
      "send-to-back",
    );

    const afterP5 = resolvePageRenderStack({
      page: 5,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [normalNote],
      overrides,
    });
    expect(afterP5.map((item) => item.ref)).toEqual([
      { source: "master", masterFrameId: "mf-tr-2" },
      { source: "master", masterFrameId: "mf-white-bg" },
      { source: "master", masterFrameId: "mf-tr-1" },
      { source: "normal", frameId: "nf-1" },
    ]);

    // Page 4 remains completely unaffected
    const page4 = resolvePageRenderStack({
      page: 4,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [normalNote],
      overrides,
    });
    expect(page4.map((item) => item.ref)).toEqual([
      { source: "master", masterFrameId: "mf-white-bg" },
      { source: "master", masterFrameId: "mf-tr-1" },
      { source: "master", masterFrameId: "mf-tr-2" },
    ]);

    // Unlock and resize white background on Page 7 ONLY
    overrides = unlockMasterObjectOnPage(overrides, 7, "mf-white-bg");
    overrides = updateMasterObjectOverrideOnPage(overrides, 7, "mf-white-bg", { hMm: 100 });
    const page7 = resolvePageRenderStack({
      page: 7,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [],
      overrides,
    });
    const bgP7 = page7.find((item) => item.source === "master" && item.masterFrameId === "mf-white-bg");
    expect(bgP7 && bgP7.source === "master" ? { locked: bgP7.effectiveLocked, hMm: bgP7.frame.hMm } : null).toEqual({
      locked: false,
      hMm: 100,
    });
    // Original Master whiteBg untouched
    expect(mp.single.frames[0].locked).toBe(true);
    expect(mp.single.frames[0].hMm).toBe(240);

    // Delete white background on Page 8 ONLY, then Restore Page 8
    overrides = deleteMasterObjectOnPage(overrides, 8, "mf-white-bg");
    const page8Deleted = resolvePageRenderStack({
      page: 8,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [],
      overrides,
    });
    expect(page8Deleted.some((i) => i.source === "master" && i.masterFrameId === "mf-white-bg")).toBe(false);

    overrides = restoreMasterObjectOnPage(overrides, 8, "mf-white-bg");
    const page8Restored = resolvePageRenderStack({
      page: 8,
      doubleSided: false,
      masterPages: mp,
      normalFrames: [],
      overrides,
    });
    expect(page8Restored.some((i) => i.source === "master" && i.masterFrameId === "mf-white-bg")).toBe(true);
    expect(validatePageOverrides(overrides)).toEqual(overrides);
  });
});

describe("Phase 0 — Acyclic page count, document settings, InPage units & legacy headerFooter migration", () => {
  it("combines 4 independent page-count inputs without mutating userMinimumPages and shrinks cleanly", () => {
    const userMinimumPages = 2;
    const expanded = resolveEffectivePageCount({
      userMinimumPages,
      liveMainStoryPages: 5,
      normalObjectMaxPage: 3,
      derivedLinkedFlowPages: 24,
    });
    expect(expanded).toEqual({
      effectivePageCount: 24,
      capped: false,
      oversetByPages: 0,
      rawRequiredPages: 24,
    });

    // Shortening linked translation text removes derived pages immediately (zero permanent blank pages)
    const shortened = resolveEffectivePageCount({
      userMinimumPages,
      liveMainStoryPages: 5,
      normalObjectMaxPage: 3,
      derivedLinkedFlowPages: 4,
    });
    expect(shortened.effectivePageCount).toBe(5);
    expect(userMinimumPages).toBe(2);

    // Respects existing 80-page editor limit without silent truncation
    const capped = resolveEffectivePageCount({
      userMinimumPages: 1,
      liveMainStoryPages: 1,
      normalObjectMaxPage: 1,
      derivedLinkedFlowPages: 95,
    });
    expect(capped).toEqual({
      effectivePageCount: EDITOR_MAX_PAGES,
      capped: true,
      oversetByPages: 15,
      rawRequiredPages: 95,
    });
  });

  it("persists doubleSided, automaticTextBox, and 12.7 mm margins cleanly through NewDocumentDialog and parseDocumentSettings", () => {
    const draft = {
      ...defaultNewDocumentDraft(),
      doubleSided: true,
      facingPages: true,
      automaticTextBox: false,
      left: 15,
      right: 18,
    };
    expect(INPAGE_DEFAULT_MARGIN_MM).toBe(12.7);
    const settings = settingsFromNewDocument(draft);
    expect(settings.page.doubleSided).toBe(true);
    expect(settings.page.automaticTextBox).toBe(false);

    const parsed = parseDocumentSettings(JSON.parse(JSON.stringify(settings)));
    expect(parsed.page.doubleSided).toBe(true);
    expect(parsed.page.automaticTextBox).toBe(false);
    expect(parsed.page.margins.topMm).toBe(12.7);
    expect(parsed.page.margins.bottomMm).toBe(12.7);
  });

  it("converts millimetres to and from InPage 1/2000pt units accurately", () => {
    const units = mmToInPageUnits(12.7); // 0.5 inch = 36 pt = 72000 units
    expect(units).toBe(72000);
    expect(inPageUnitsToMm(units)).toBeCloseTo(12.7, 6);
  });

  it("migrates legacy settings.headerFooter into ONE Master Page system without losing data", () => {
    const settings = defaultDocumentSettings();
    settings.page.doubleSided = true;
    settings.headerFooter = {
      headerEnabled: true,
      headerMode: "custom",
      headerText: "کتابِ حکمت",
      footerEnabled: true,
      footerText: "مکتبہ قلم",
      pageNumbers: "current-total",
    };

    const migrated = migrateLegacyHeaderFooterToMasterPages(settings, "rtl", "عنوان");
    expect(migrated.mode).toBe("double-sided");
    expect(migrated.left.frames).toHaveLength(2);
    expect(migrated.right.frames).toHaveLength(2);
    expect(migrated.left.frames[0].text).toBe("کتابِ حکمت");
    expect(migrated.left.frames[1].text).toBe(`مکتبہ قلم — ${PAGE_NUMBER_TOKEN} / ${TOTAL_PAGES_TOKEN}`);
    expect(validateMasterPages(migrated)).toEqual(migrated);
  });
});
