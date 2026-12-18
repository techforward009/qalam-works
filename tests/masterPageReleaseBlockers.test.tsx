// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { Packer } from "docx";
import JSZip from "jszip";
import DocumentCanvas from "../app/tools/document-studio/components/DocumentCanvas";
import {
  createDefaultMasterPages,
  createDefaultMasterWritingFrame,
  createEmptyMasterPages,
  DEFAULT_MASTER_WRITING_FRAME_IDS,
  getActiveDefaultMasterWritingFrame,
  PAGE_NUMBER_TOKEN,
  syncMasterPagesWithPageSetup,
  type DocumentMasterPages,
} from "../app/tools/document-studio/utils/masterPages";
import { StudioTextFrame } from "../app/tools/document-studio/components/StudioTextFrame";
import {
  applySingleLineSelectionFormat,
  effectiveCompressedFontSizePt,
  expandVisualRunsWithLatinCompression,
  buildSingleLineDisplayModel,
  resolveSingleLineLatinFactor,
  shouldCompressPageNumberField,
  splitLatinCompressionSegments,
} from "../app/tools/document-studio/utils/singleLineRuns";
import {
  DEFAULT_TYPOGRAPHIC_PREFERENCES,
  LEGACY_TYPOGRAPHIC_PREFERENCES,
} from "../app/tools/document-studio/utils/typographicPreferences";
import {
  installFormattingSafety,
  updateFormattingFrame,
} from "../app/tools/document-studio/utils/formattingSafety";
import { migrateLegacyDraftIfNeeded, createMemoryDocumentLibrary } from "../app/tools/document-studio/utils/documentLibrary";
import {
  createEmptyMasterStories,
  getMasterBoxParagraphAligns,
  getMasterBoxStoryText,
  migrateMasterBoxStoryId,
  restoreMasterBoxStoryState,
  updateMasterBoxStoryFormatting,
  updateMasterBoxStoryParagraphAligns,
  updateMasterBoxStoryText,
  type DocumentMasterStories,
} from "../app/tools/document-studio/utils/linkedStories";
import { createEmptyPageOverrides } from "../app/tools/document-studio/utils/pageStacking";
import {
  computeDerivedMasterFlowPages,
  materializeDocumentFramesForPages,
} from "../app/tools/document-studio/utils/masterStoryFlow";
import { renderPrintFrame } from "../app/tools/document-studio/utils/printableFrames";
import { buildDocxBlob } from "../app/tools/document-studio/utils/buildDocxDocument";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { resolvePageLayout } from "../app/tools/document-studio/utils/pageLayout";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import {
  createStudioHistoryCoordinator,
  resolveStudioHistoryShortcut,
  type MasterStoryHistorySnapshot,
  type StudioHistoryAdapters,
} from "../app/tools/document-studio/utils/studioHistory";
import type { MasterStorySelectionRequest } from "../app/tools/document-studio/components/StudioMasterOverlay";
import type { FrameRememberOptions } from "../app/tools/document-studio/utils/paragraphAlign";

const BASE_LAYOUT = resolvePageLayout({
  size: "a4",
  orientation: "portrait",
  marginPreset: "normal",
  customMargins: defaultDocumentSettings().page.margins,
});

function MasterStoryHarness({
  initialText = "",
  doubleSided = false,
  onPersistCall,
  onFlushCall,
}: {
  initialText?: string;
  doubleSided?: boolean;
  onPersistCall?: (text: string) => void;
  onFlushCall?: () => void;
}) {
  const settings = {
    ...defaultDocumentSettings(),
    page: { ...defaultDocumentSettings().page, doubleSided },
  };
  const [masterPages, setMasterPages] = useState<DocumentMasterPages>(() =>
    createDefaultMasterPages(settings, "rtl"),
  );
  const defaultId = doubleSided
    ? DEFAULT_MASTER_WRITING_FRAME_IDS.left
    : DEFAULT_MASTER_WRITING_FRAME_IDS.single;
  const [masterStories, setMasterStories] = useState<DocumentMasterStories>(() =>
    initialText
      ? updateMasterBoxStoryText(createEmptyMasterStories(), defaultId, initialText, "rtl")
      : createEmptyMasterStories(),
  );
  const [selectionReq, setSelectionReq] = useState<MasterStorySelectionRequest | null>({
    masterFrameId: defaultId,
    start: 0,
    end: 0,
    version: 1,
    preventScroll: true,
  });
  const [coordinator] = useState(() => createStudioHistoryCoordinator());
  const selectionRef = { current: { start: 0, end: 0 } };
  const [pageOverrides] = useState(() => createEmptyPageOverrides());

  const derivedPages = computeDerivedMasterFlowPages({
    masterPages,
    masterStories,
    doubleSided,
    pageOverrides,
  });

  const makeAdapters = (
    liveStories: DocumentMasterStories,
    applyStories: (next: DocumentMasterStories, snap: MasterStoryHistorySnapshot) => void,
  ): StudioHistoryAdapters => ({
    getStoryUndoDepth: () => 0,
    getStoryRedoDepth: () => 0,
    undoStory: () => false,
    redoStory: () => false,
    closeStoryHistoryGroup: () => undefined,
    getFrames: () => [],
    getSelectedIds: () => [],
    restoreFrames: () => undefined,
    getFrameSnapshot: () => null,
    applyFrameSnapshot: () => undefined,
    getMasterStorySnapshot: (id) => ({
      fullText: getMasterBoxStoryText(liveStories, id),
      paragraphAligns: getMasterBoxParagraphAligns(liveStories, id),
      start: selectionRef.current.start,
      end: selectionRef.current.end,
    }),
    applyMasterStorySnapshot: (id, snap) => {
      const next = restoreMasterBoxStoryState(liveStories, id, snap.fullText, snap.paragraphAligns, "rtl");
      applyStories(next, snap);
    },
  });

  return (
    <div data-studio-root="true">
      <button
        type="button"
        data-testid="trigger-undo"
        onClick={() => {
          coordinator.undoMasterStory(
            defaultId,
            makeAdapters(masterStories, (next, snap) => {
              setMasterStories(next);
              setSelectionReq((prev) => ({
                masterFrameId: defaultId,
                start: snap.start,
                end: snap.end,
                version: (prev?.version ?? 0) + 1,
              }));
            }),
          );
        }}
      >
        Undo
      </button>
      <button
        type="button"
        data-testid="trigger-redo"
        onClick={() => {
          coordinator.redoMasterStory(
            defaultId,
            makeAdapters(masterStories, (next, snap) => {
              setMasterStories(next);
              setSelectionReq((prev) => ({
                masterFrameId: defaultId,
                start: snap.start,
                end: snap.end,
                version: (prev?.version ?? 0) + 1,
              }));
            }),
          );
        }}
      >
        Redo
      </button>
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr
        isEditorEmpty
        documentSettings={settings}
        pageLayout={BASE_LAYOUT}
        viewMode="pages"
        zoom={100}
        rulerVisible={false}
        onLoadExample={() => undefined}
        onWrapperClick={() => undefined}
        tool="text"
        masterPages={masterPages}
        masterStories={masterStories}
        pageOverrides={pageOverrides}
        derivedMasterFlowPages={derivedPages}
        onMasterBoxStoryTextChange={(frameId, fullText) => {
          setMasterStories((prev) => updateMasterBoxStoryText(prev, frameId, fullText, "rtl"));
          onPersistCall?.(fullText);
        }}
        onMasterBoxStoryStyleChange={(side, frameId, startParaIdx, patch) => {
          setMasterPages((prev) => ({
            ...prev,
            [side]: {
              frames: prev[side].frames.map((f) =>
                f.id === frameId
                  ? {
                      ...f,
                      ...(patch.typography ? { typography: { ...patch.typography } } : {}),
                      ...("textColor" in patch ? { textColor: patch.textColor } : {}),
                      ...(patch.textAlign ? { textAlign: patch.textAlign } : {}),
                    }
                  : f,
              ),
            },
          }));
          if (patch.paragraphAligns !== undefined) {
            setMasterStories((prev) =>
              updateMasterBoxStoryParagraphAligns(prev, frameId, startParaIdx, patch.paragraphAligns ?? null, "rtl"),
            );
          }
          if (patch.typography || "textColor" in patch) {
            setMasterStories((prev) =>
              updateMasterBoxStoryFormatting(
                prev,
                frameId,
                { typography: patch.typography, textColor: patch.textColor, hasTextColor: "textColor" in patch },
                "rtl",
              ),
            );
          }
        }}
        onMasterStoryHistoryRecord={(frameId, before, options?: FrameRememberOptions) => {
          coordinator.recordMasterStoryEdit(frameId, before, options, () => undefined);
        }}
        onMasterStoryHistoryCloseGroup={(frameId) => {
          coordinator.closeMasterStoryGroup(frameId);
        }}
        onMasterStoryBlur={() => onFlushCall?.()}
        masterStorySelectionRequest={selectionReq}
        onMasterStorySelectionChange={(_id, start, end) => {
          selectionRef.current = { start, end };
        }}
      />
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Master Page Release Blocker Fixes (Blockers 1 & 2 + Persistence & Page Setup)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1-2: initial focus lands in the Page 1 default Master Writing Frame and immediate typing updates shared Story", () => {
    const onPersist = vi.fn();
    const { container } = render(<MasterStoryHarness onPersistCall={onPersist} />);
    const ta = container.querySelector<HTMLTextAreaElement>(
      `[data-studio-master-page="1"][data-studio-master-frame-id="${DEFAULT_MASTER_WRITING_FRAME_IDS.single}"] textarea`,
    );
    expect(ta).not.toBeNull();
    expect(document.activeElement).toBe(ta);

    fireEvent.change(ta!, { target: { value: "مواہب الرحمن فی تفسیر القرآن" } });
    expect(ta!.value).toBe("مواہب الرحمن فی تفسیر القرآن");
    expect(onPersist).toHaveBeenCalledWith("مواہب الرحمن فی تفسیر القرآن");
  });

  it("4-6: Master Story Undo/Redo restores RTL text, caret, paste/delete coherently and never touches TipTap history", () => {
    const coordinator = createStudioHistoryCoordinator();
    let tipTapUndoCalled = 0;
    let tipTapRedoCalled = 0;
    let story = createEmptyMasterStories();
    const frameId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;
    let caret = { start: 0, end: 0 };

    const adapters: StudioHistoryAdapters = {
      getStoryUndoDepth: () => 2,
      getStoryRedoDepth: () => 1,
      undoStory: () => {
        tipTapUndoCalled += 1;
        return true;
      },
      redoStory: () => {
        tipTapRedoCalled += 1;
        return true;
      },
      closeStoryHistoryGroup: () => undefined,
      getFrames: () => [],
      getSelectedIds: () => [],
      restoreFrames: () => undefined,
      getFrameSnapshot: () => null,
      applyFrameSnapshot: () => undefined,
      getMasterStorySnapshot: (id) => ({
        fullText: getMasterBoxStoryText(story, id),
        paragraphAligns: getMasterBoxParagraphAligns(story, id),
        start: caret.start,
        end: caret.end,
      }),
      applyMasterStorySnapshot: (id, snap) => {
        story = restoreMasterBoxStoryState(story, id, snap.fullText, snap.paragraphAligns, "rtl");
        caret = { start: snap.start, end: snap.end };
      },
    };

    // Edit 1: Word typing (coalesced into one group)
    coordinator.recordMasterStoryEdit(frameId, { fullText: "", start: 0, end: 0 }, { groupKey: "insert", now: 1000 }, () => undefined);
    story = updateMasterBoxStoryText(story, frameId, "م", "rtl");
    coordinator.recordMasterStoryEdit(frameId, { fullText: "م", start: 1, end: 1 }, { groupKey: "insert", now: 1050 }, () => undefined);
    story = updateMasterBoxStoryText(story, frameId, "مواہب", "rtl");
    caret = { start: 5, end: 5 };

    // Edit 2: Paste (distinct non-grouped undo step)
    coordinator.recordMasterStoryEdit(frameId, { fullText: "مواہب", start: 5, end: 5 }, undefined, () => undefined);
    story = updateMasterBoxStoryText(story, frameId, "مواہب الرحمن فی تفسیر القرآن", "rtl");
    caret = { start: 28, end: 28 };

    // Undo paste -> restores exact pre-paste text & caret
    expect(coordinator.undoMasterStory(frameId, adapters)).toBe(true);
    expect(getMasterBoxStoryText(story, frameId)).toBe("مواہب");
    expect(caret).toEqual({ start: 5, end: 5 });
    expect(tipTapUndoCalled).toBe(0);

    // Undo first word -> restores empty text & caret 0
    expect(coordinator.undoMasterStory(frameId, adapters)).toBe(true);
    expect(getMasterBoxStoryText(story, frameId)).toBe("");
    expect(caret).toEqual({ start: 0, end: 0 });

    // Extra Undo inside Master frame must NOT fall through into unrelated TipTap history
    expect(coordinator.undoMasterStory(frameId, adapters)).toBe(false);
    expect(tipTapUndoCalled).toBe(0);

    // Redo x2 -> restores full Urdu phrase
    expect(coordinator.redoMasterStory(frameId, adapters)).toBe(true);
    expect(getMasterBoxStoryText(story, frameId)).toBe("مواہب");
    expect(coordinator.redoMasterStory(frameId, adapters)).toBe(true);
    expect(getMasterBoxStoryText(story, frameId)).toBe("مواہب الرحمن فی تفسیر القرآن");
    expect(caret).toEqual({ start: 28, end: 28 });
    expect(tipTapRedoCalled).toBe(0);
  });

  it("4b: resolveStudioHistoryShortcut ignores Master Mode inputs and handles normal-page Master Story textarea", () => {
    const masterHost = document.createElement("div");
    masterHost.setAttribute("data-studio-master-canvas", "true");
    const masterInput = document.createElement("input");
    masterInput.setAttribute("data-studio-text-frame", "true");
    masterHost.appendChild(masterInput);
    document.body.appendChild(masterHost);

    expect(
      resolveStudioHistoryShortcut({
        defaultPrevented: false,
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        key: "z",
        code: "KeyZ",
        target: masterInput,
      }),
    ).toBeNull();

    const normalHost = document.createElement("div");
    normalHost.setAttribute("data-studio-master-overlay", "true");
    const normalTa = document.createElement("textarea");
    normalTa.setAttribute("data-studio-text-frame", "true");
    normalHost.appendChild(normalTa);
    document.body.appendChild(normalHost);

    expect(
      resolveStudioHistoryShortcut({
        defaultPrevented: false,
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        key: "z",
        code: "KeyZ",
        target: normalTa,
      }),
    ).toBe("undo");
    expect(
      resolveStudioHistoryShortcut({
        defaultPrevented: false,
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: true,
        key: "Z",
        code: "KeyZ",
        target: normalTa,
      }),
    ).toBe("redo");

    masterHost.remove();
    normalHost.remove();
  });

  it("6-8: UI harness Undo/Redo restores typed Urdu text and fires blur flush", () => {
    const onFlush = vi.fn();
    const { container } = render(<MasterStoryHarness onFlushCall={onFlush} />);
    const ta = container.querySelector<HTMLTextAreaElement>(
      `[data-studio-master-page="1"][data-studio-master-frame-id="${DEFAULT_MASTER_WRITING_FRAME_IDS.single}"] textarea`,
    )!;

    fireEvent.change(ta, { target: { value: "مواہب الرحمن" } });
    expect(ta.value).toBe("مواہب الرحمن");

    fireEvent.blur(ta);
    expect(onFlush).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("trigger-undo"));
    expect(ta.value).toBe("");

    fireEvent.click(screen.getByTestId("trigger-redo"));
    expect(ta.value).toBe("مواہب الرحمن");
  });

  it("10: Page Setup sync updates mode, Double Sided Left/Right + story migration, uncustomized bounds, and preserves customized geometry & legacy docs", () => {
    const base = defaultDocumentSettings();
    const singleMp = createDefaultMasterPages(base, "rtl");
    const singleStories = updateMasterBoxStoryText(
      createEmptyMasterStories(),
      DEFAULT_MASTER_WRITING_FRAME_IDS.single,
      "مواہب الرحمن فی تفسیر القرآن",
      "rtl",
    );

    // 1. Margin change updates uncustomized default writing frame bounds
    const widerMargins = {
      ...base,
      page: {
        ...base.page,
        margins: { preset: "custom" as const, topMm: 25, bottomMm: 25, startMm: 20, endMm: 20 },
      },
    };
    const resized = syncMasterPagesWithPageSetup(singleMp, base, widerMargins, "rtl");
    expect(resized.changed).toBe(true);
    const expected = createDefaultMasterWritingFrame("single", widerMargins, "rtl");
    expect(resized.masterPages.single.frames[0]).toMatchObject({
      xMm: expected.xMm,
      yMm: expected.yMm,
      wMm: expected.wMm,
      hMm: expected.hMm,
    });

    // 2. Customized default frame geometry must NOT be overwritten
    const customizedMp: DocumentMasterPages = {
      ...singleMp,
      single: {
        frames: [{ ...singleMp.single.frames[0], xMm: 30, wMm: 120 }],
      },
    };
    const keepCustom = syncMasterPagesWithPageSetup(customizedMp, base, widerMargins, "rtl");
    expect(keepCustom.masterPages.single.frames[0].xMm).toBe(30);
    expect(keepCustom.masterPages.single.frames[0].wMm).toBe(120);

    // 3. Single -> Double Sided updates mode, seeds Left & Right, and preserves story text
    const doubleSettings = { ...widerMargins, page: { ...widerMargins.page, doubleSided: true } };
    const toDouble = syncMasterPagesWithPageSetup(resized.masterPages, widerMargins, doubleSettings, "rtl");
    expect(toDouble.masterPages.mode).toBe("double-sided");
    expect(toDouble.masterPages.left.frames).toHaveLength(1);
    expect(toDouble.masterPages.right.frames).toHaveLength(1);
    expect(toDouble.migratedStoryPairs).toContainEqual({
      from: DEFAULT_MASTER_WRITING_FRAME_IDS.single,
      to: DEFAULT_MASTER_WRITING_FRAME_IDS.left,
    });
    let migratedStories = singleStories;
    for (const pair of toDouble.migratedStoryPairs) {
      migratedStories = migrateMasterBoxStoryId(migratedStories, pair.from, pair.to);
    }
    expect(getMasterBoxStoryText(migratedStories, DEFAULT_MASTER_WRITING_FRAME_IDS.left)).toBe(
      "مواہب الرحمن فی تفسیر القرآن",
    );

    // 4. Legacy single-sided doc without Master objects must NOT acquire unintended Master frames
    const legacyMp = createEmptyMasterPages(false, "rtl");
    const legacySync = syncMasterPagesWithPageSetup(legacyMp, base, doubleSettings, "rtl");
    expect(legacySync.masterPages.mode).toBe("double-sided");
    expect(legacySync.masterPages.single.frames).toHaveLength(0);
    expect(legacySync.masterPages.left.frames).toHaveLength(0);
    expect(legacySync.masterPages.right.frames).toHaveLength(0);
    expect(getActiveDefaultMasterWritingFrame(legacySync.masterPages, true)).toBeNull();
  });

  it("3 & 12: Master Writing Frame formatting (font size, color, paragraph alignment) survives QPG v2 roundtrip, PDF materialization, and DOCX export", async () => {
    const settings = defaultDocumentSettings();
    let mp = createDefaultMasterPages(settings, "rtl");
    const frameId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;
    mp = {
      ...mp,
      single: {
        frames: mp.single.frames.map((f) =>
          f.id === frameId
            ? {
                ...f,
                typography: { ...settings.typography, bodyFontSizePt: 18 },
                textColor: "#1A3A2A",
                textAlign: "center",
              }
            : f,
        ),
      },
    };
    let stories = updateMasterBoxStoryText(
      createEmptyMasterStories(),
      frameId,
      "مواہب الرحمن فی تفسیر القرآن\nدوسری سطر کا ترجمہ",
      "rtl",
    );
    stories = updateMasterBoxStoryParagraphAligns(stories, frameId, 0, ["center", "right"], "rtl");
    stories = updateMasterBoxStoryFormatting(
      stories,
      frameId,
      { typography: { ...settings.typography, bodyFontSizePt: 18 }, textColor: "#1A3A2A", hasTextColor: true },
      "rtl",
    );

    // QPG v2 round-trip
    const qpg: QpgDocument = {
      title: "Formatted Master Story",
      content: { type: "doc", content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [] }] },
      documentSettings: settings,
      frames: [],
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
      masterPages: mp,
      masterStories: stories,
      pageOverrides: createEmptyPageOverrides(),
    };
    const restored = deserializeQpg(serializeQpg(qpg));
    expect(restored.masterPages?.single.frames[0].textColor).toBe("#1A3A2A");
    expect(restored.masterPages?.single.frames[0].typography?.bodyFontSizePt).toBe(18);
    expect(restored.masterStories?.masterBoxStories[frameId].paragraphs[0].align).toBe("center");
    expect(restored.masterStories?.masterBoxStories[frameId].paragraphs[1].align).toBe("right");

    // PDF print materialization preserves exact text, white fill, font size, color, and per-paragraph alignment
    const materialized = materializeDocumentFramesForPages({
      masterPages: restored.masterPages!,
      masterStories: restored.masterStories!,
      pageOverrides: restored.pageOverrides!,
      normalFrames: [],
      doubleSided: false,
      totalPages: 1,
      firstPageNumber: 1,
    });
    expect(materialized).toHaveLength(1);
    expect(materialized[0].text).toBe("مواہب الرحمن فی تفسیر القرآن\nدوسری سطر کا ترجمہ");
    expect(materialized[0].paragraphAligns).toEqual(["center", "right"]);
    const printHtml = renderPrintFrame(materialized[0]);
    expect(printHtml).toContain("مواہب الرحمن فی تفسیر القرآن");
    expect(printHtml).toContain("#1A3A2A");
    expect(printHtml).toContain("18pt");

    // DOCX export preserves full Urdu text, color, 18pt (36 half-pts), and paragraph alignments
    const blob = await buildDocxBlob(qpg.content, "rtl", settings, {
      masterPages: restored.masterPages,
      masterStories: restored.masterStories,
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).toContain("مواہب الرحمن فی تفسیر القرآن");
    expect(docXml).toContain("دوسری سطر کا ترجمہ");
    expect(docXml).toContain('w:val="36"');
    expect(docXml).toContain('w:val="1A3A2A"');
    expect(docXml).toContain('w:val="center"');
    expect(Packer).toBeDefined();
  });

  it("Fresh-profile empty storage does not trigger legacy draft migration and cleanly creates a default Master Writing Frame", async () => {
    window.localStorage.clear();
    const library = createMemoryDocumentLibrary();
    const migrated = await migrateLegacyDraftIfNeeded(library, window.localStorage);
    expect(migrated).toBeNull();
    expect(await library.listDocuments()).toHaveLength(0);

    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    const created = await library.createDocument({
      title: "نئی دستاویز",
      content: { type: "doc", content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [] }] },
      documentSettings: settings,
      masterPages: mp,
    });
    expect(created.masterPages?.single.frames).toHaveLength(1);
    expect(created.masterPages?.single.frames[0].id).toBe(DEFAULT_MASTER_WRITING_FRAME_IDS.single);
    expect(created.masterPages?.single.frames[0].backgroundColor).toBe("#FFFFFF");
    expect(await library.listDocuments()).toHaveLength(1);
  });

  it("English text compression (reduceLatinFontsize=18%) applies identically to ordinary English text and English/Roman page numbers, but never to Urdu/Arabic text or Urdu digits", () => {
    const defaultFactor = resolveSingleLineLatinFactor(DEFAULT_TYPOGRAPHIC_PREFERENCES, "rtl");
    expect(defaultFactor).toBe(0.82);
    expect(resolveSingleLineLatinFactor(LEGACY_TYPOGRAPHIC_PREFERENCES, "rtl")).toBe(1);
    expect(resolveSingleLineLatinFactor(undefined, "rtl")).toBe(1);
    expect(resolveSingleLineLatinFactor(DEFAULT_TYPOGRAPHIC_PREFERENCES, "ltr")).toBe(1);

    expect(shouldCompressPageNumberField("decimal", undefined, "urdu")).toBe(true);
    expect(shouldCompressPageNumberField("roman-lower", undefined, "urdu")).toBe(true);
    expect(shouldCompressPageNumberField("roman-upper", undefined, "urdu")).toBe(true);
    expect(shouldCompressPageNumberField("urdu", undefined, "urdu")).toBe(false);
    expect(shouldCompressPageNumberField(undefined, undefined, "urdu")).toBe(false);
    expect(shouldCompressPageNumberField(undefined, undefined, "english")).toBe(true);

    expect(splitLatinCompressionSegments("صفحہ Page 12")).toEqual([
      { text: "صفحہ ", isLatin: false },
      { text: "Page 12", isLatin: true },
    ]);
    expect(splitLatinCompressionSegments("صفحہ ۵")).toEqual([
      { text: "صفحہ ۵", isLatin: false },
    ]);

    // Compare ordinary English text ("Page") vs dynamic page-number placeholder ("#") in Master Mode
    const settings = defaultDocumentSettings();
    const { container: masterContainer } = render(
      <StudioTextFrame
        frameId="sl-header"
        text={`صفحہ Page ${PAGE_NUMBER_TOKEN}`}
        textRuns={[
          { text: "صفحہ Page " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#CC0000", bold: true } },
        ]}
        singleLine
        masterFieldPlaceholder
        compressPageField
        typographicPreferences={DEFAULT_TYPOGRAPHIC_PREFERENCES}
        typography={settings.typography}
        editable={true}
        onFocus={() => undefined}
        onText={() => undefined}
        onRestore={() => undefined}
        onStyle={() => undefined}
      />,
    );
    const visibleText = masterContainer.querySelector("[data-studio-single-line-text]")!;
    const spans = Array.from(visibleText.querySelectorAll<HTMLElement>("[data-studio-run-index]"));
    const urduSpan = spans.find((s) => s.textContent?.includes("صفحہ"));
    const englishSpan = spans.find((s) => s.textContent?.includes("Page"));
    const pageFieldSpan = spans.find((s) => s.getAttribute("data-studio-page-number-field") === "true");

    expect(urduSpan?.getAttribute("data-studio-typographic-latin")).toBeNull();
    expect(urduSpan?.getAttribute("data-studio-effective-font-size-pt")).toBe("12");

    expect(englishSpan?.getAttribute("data-studio-typographic-latin")).toBe("true");
    expect(englishSpan?.getAttribute("data-studio-effective-font-size-pt")).toBe(
      String(effectiveCompressedFontSizePt(12, 0.82, true)),
    );

    expect(pageFieldSpan?.textContent).toBe("#");
    expect(pageFieldSpan?.getAttribute("data-studio-typographic-latin")).toBe("true");
    expect(pageFieldSpan?.getAttribute("data-studio-run-font-size-pt")).toBe("18");
    expect(pageFieldSpan?.getAttribute("data-studio-effective-font-size-pt")).toBe("14.76");
    expect(pageFieldSpan?.style.fontSize).toBe("14.76pt");
    expect(pageFieldSpan?.style.fontWeight).toBe("700");

    // Normal-page PDF/Print materialization: decimal style compresses "1" (14.76pt), while Urdu text stays 12pt
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames = [
      {
        id: "sl-pn",
        kind: "text",
        page: 1,
        xMm: 20,
        yMm: 10,
        wMm: 100,
        hMm: 10,
        flip: false,
        singleLine: true,
        text: `صفحہ Page ${PAGE_NUMBER_TOKEN}`,
        textRuns: [
          { text: "صفحہ Page " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#CC0000", bold: true } },
        ],
        typography: settings.typography,
      },
    ];
    const decimalPrintFrames = materializeDocumentFramesForPages({
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: createEmptyPageOverrides(),
      normalFrames: [],
      doubleSided: false,
      totalPages: 1,
      firstPageNumber: 1,
      pageNumberStyle: "decimal",
      typographicPreferences: DEFAULT_TYPOGRAPHIC_PREFERENCES,
    });
    const decimalHtml = renderPrintFrame(decimalPrintFrames[0]);
    expect(decimalHtml).toContain('data-typographic-latin="true" style="font-size:9.84pt">Page<');
    expect(decimalHtml).toContain('data-typographic-latin="true" style="font-size:14.76pt;font-weight:700;color:#CC0000">1<');
    expect(decimalHtml).toContain("صفحہ ");

    // Urdu page-number style: Urdu numeral "۱" is NOT compressed (stays 18pt)
    const urduPrintFrames = materializeDocumentFramesForPages({
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: createEmptyPageOverrides(),
      normalFrames: [],
      doubleSided: false,
      totalPages: 1,
      firstPageNumber: 1,
      pageNumberStyle: "urdu",
      typographicPreferences: DEFAULT_TYPOGRAPHIC_PREFERENCES,
    });
    const urduHtml = renderPrintFrame(urduPrintFrames[0]);
    expect(urduHtml).toContain('style="font-size:18pt;font-weight:700;color:#CC0000">۱<');
    expect(urduHtml).not.toContain('data-typographic-latin="true" style="font-size:14.76pt;font-weight:700;color:#CC0000">۱<');

    // Verify helper parity between expanded Master `#` and resolved Normal `1`
    const masterExpanded = expandVisualRunsWithLatinCompression(
      buildSingleLineDisplayModel(`صفحہ ${PAGE_NUMBER_TOKEN}`, [{ text: "صفحہ " }, { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 24 } }], true).visualRuns,
      { latinFactor: 0.82, compressPageField: true },
    );
    expect(masterExpanded.find((r) => r.isPageField)?.isLatinCompressed).toBe(true);
    expect(effectiveCompressedFontSizePt(24, 0.82, true)).toBe(19.68);
  });

  it("Font-size dropdown triangle button is allowed by formattingSafety when a Single-Line Master page-number token is selected, and applies preset sizes without error", () => {
    const settings = defaultDocumentSettings();
    const notices: string[] = [];
    let currentText = `صفحہ ${PAGE_NUMBER_TOKEN}`;
    let currentRuns: Array<{ text: string; format?: { fontSizePt?: number } }> | undefined = undefined;
    let dropdownOpen = false;
    const onSelectSize = (pt: number) => {
      const target = rootEl.querySelector<HTMLTextAreaElement>("textarea[data-studio-text-single-line='true']")!;
      updateFormattingFrame(target, { inlineFormat: { fontSizePt: pt } });
    };

    function TriangleHarness() {
      const [text, setText] = useState(currentText);
      const [runs, setRuns] = useState(currentRuns);
      const [open, setOpen] = useState(false);
      currentText = text;
      currentRuns = runs;
      dropdownOpen = open;
      return (
        <div data-studio-root="true">
          <div data-studio-toolbar="true">
            <div data-studio-geom="size">
              <input data-studio-font-size="true" defaultValue="12pt" />
              <button
                type="button"
                aria-label="Size presets"
                data-studio-font-size-trigger="true"
                onClick={() => setOpen((v) => !v)}
              >
                ▾
              </button>
              {open ? (
                <div role="listbox" data-studio-size-list="true">
                  {[18, 24].map((pt) => (
                    <button key={pt} type="button" role="option" onClick={() => { onSelectSize(pt); setOpen(false); }}>
                      {pt}pt
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          <div className="ProseMirror" />
          <StudioTextFrame
            frameId="sl-triangle-test"
            text={text}
            textRuns={runs}
            singleLine
            masterFieldPlaceholder
            compressPageField
            typographicPreferences={DEFAULT_TYPOGRAPHIC_PREFERENCES}
            typography={settings.typography}
            editable={true}
            onFocus={() => undefined}
            onText={(next, _edit, nextRuns) => {
              setText(next);
              setRuns(nextRuns ?? undefined);
            }}
            onRestore={() => undefined}
            onStyle={(patch) => {
              if (patch.textRuns !== undefined) setRuns(patch.textRuns ?? undefined);
            }}
          />
        </div>
      );
    }

    const { container } = render(<TriangleHarness />);
    const rootEl = container.querySelector<HTMLElement>("[data-studio-root]")!;
    const prose = rootEl.querySelector<HTMLElement>(".ProseMirror")!;
    const safety = installFormattingSafety(
      {
        view: { dom: prose },
        registerPlugin: () => undefined,
        unregisterPlugin: () => undefined,
      } as never,
      () => {
        notices.push("rejected");
      },
      () => undefined,
    );

    try {
      const textarea = rootEl.querySelector<HTMLTextAreaElement>("textarea[data-studio-text-single-line='true']")!;
      fireEvent.focus(textarea);
      // Select only the `#` placeholder at index 5..6 ("صفحہ " is 5 chars, "#" is index 5)
      textarea.setSelectionRange(5, 6);
      fireEvent.select(textarea);

      const trigger = rootEl.querySelector<HTMLButtonElement>('button[aria-label="Size presets"]')!;
      fireEvent.pointerDown(trigger);
      fireEvent.mouseDown(trigger);
      fireEvent.click(trigger);

      expect(notices).toEqual([]);
      expect(dropdownOpen).toBe(true);

      // Select 18pt from dropdown
      const opt18 = rootEl.querySelector<HTMLButtonElement>('[data-studio-size-list] button[role="option"]')!;
      fireEvent.click(opt18);
      expect(notices).toEqual([]);
      expect(currentRuns).toEqual([
        { text: "صفحہ " },
        { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18 } },
      ]);

      // Open dropdown again and select 24pt
      fireEvent.click(trigger);
      expect(dropdownOpen).toBe(true);
      const opt24 = rootEl.querySelectorAll<HTMLButtonElement>('[data-studio-size-list] button[role="option"]')[1]!;
      fireEvent.click(opt24);
      expect(notices).toEqual([]);
      expect(currentRuns).toEqual([
        { text: "صفحہ " },
        { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 24 } },
      ]);

      // Verify manual inline formatting helper also preserves independent surrounding text
      const manual = applySingleLineSelectionFormat(
        currentText,
        currentRuns,
        5,
        6,
        { fontSizePt: 16 },
        { fontId: settings.typography.defaultRtlFontId, fontSizePt: 12, color: "#000000" },
        true,
      );
      expect(manual.textRuns).toEqual([
        { text: "صفحہ " },
        { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 16 } },
      ]);
    } finally {
      safety.dispose();
    }
  });
});
