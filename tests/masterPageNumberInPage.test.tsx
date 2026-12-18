// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import JSZip from "jszip";
import { Packer } from "docx";
import {
  applyDefaultDocumentPageNumberPreferences,
  defaultDocumentSettings,
  DOCUMENT_PAGE_NUMBER_PREFS_KEY,
  loadDefaultDocumentPageNumberPreferences,
  PAGE_NUMBER_STYLES,
  parseDocumentSettings,
  saveDefaultDocumentPageNumberPreferences,
} from "../app/tools/document-studio/utils/documentSettings";
import {
  createDefaultMasterPages,
  createEmptyMasterPages,
  formatPageNumber,
  PAGE_NUMBER_TOKEN,
  resolveMasterSingleLineResolvedRuns,
  resolveMasterSingleLineText,
  resolvePageNumberFieldsForPage,
  type MasterFrame,
} from "../app/tools/document-studio/utils/masterPages";
import {
  applySingleLineDisplayEdit,
  applySingleLineSelectionFormat,
  buildSingleLineDisplayModel,
  insertPageNumberTokenInSingleLine,
  MASTER_PAGE_NUMBER_PLACEHOLDER,
  readSingleLineSelectionFormat,
} from "../app/tools/document-studio/utils/singleLineRuns";
import {
  createEmptyMasterStories,
  guardMasterSideDeletion,
  updateMasterBoxStoryText,
} from "../app/tools/document-studio/utils/linkedStories";
import {
  createEmptyPageOverrides,
  setPreservedPageFloor,
} from "../app/tools/document-studio/utils/pageStacking";
import { materializeDocumentFramesForPages } from "../app/tools/document-studio/utils/masterStoryFlow";
import { frameTextNode, renderPrintFrame, validatePrintFrames } from "../app/tools/document-studio/utils/printableFrames";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import { createDocxDocument } from "../app/tools/document-studio/utils/buildDocxDocument";
import { DOCUMENT_MENU_BAR } from "../app/tools/document-studio/utils/documentMenus";
import { StudioTextFrame } from "../app/tools/document-studio/components/StudioTextFrame";
import { StudioMasterOverlay } from "../app/tools/document-studio/components/StudioMasterOverlay";
import { StudioDocumentPreferencesDialog } from "../app/tools/document-studio/components/StudioDocumentPreferencesDialog";
import DocumentCanvas from "../app/tools/document-studio/components/DocumentCanvas";
import { resolvePageLayout } from "../app/tools/document-studio/utils/pageLayout";
import { insertIntoFormattingFrame, updateFormattingFrame } from "../app/tools/document-studio/utils/formattingSafety";

const a4Layout = resolvePageLayout({ size: "a4", orientation: "portrait", marginPreset: "normal" });

function makeSingleLineMasterBox(overrides: Partial<MasterFrame> = {}): MasterFrame {
  return {
    id: "master-sl-pagenum",
    kind: "text",
    page: 1,
    xMm: 20,
    yMm: 10,
    wMm: 170,
    hMm: 12,
    flip: false,
    text: `صفحہ ${PAGE_NUMBER_TOKEN}`,
    singleLine: true,
    dir: "rtl",
    textAlign: "center",
    typography: { ...defaultDocumentSettings().typography, bodyFontSizePt: 12 },
    textColor: "#000000",
    ...overrides,
  };
}

describe("InPage 2009 Page Number Compatibility, Inline Formatting & Master UI (PN-01..PN-21)", () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("PN-01 & PN-02: inserts dynamic {{PAGE}} token and displays single '#' in Master Mode (never {{PAGE}} or static digit)", () => {
    const inserted = insertPageNumberTokenInSingleLine("صفحہ ", undefined, 5, 5, PAGE_NUMBER_TOKEN, true);
    expect(inserted.text).toBe(`صفحہ ${PAGE_NUMBER_TOKEN}`);
    expect(inserted.nextDisplayCaret).toBe(6);

    const model = buildSingleLineDisplayModel(inserted.text, inserted.textRuns, true);
    expect(model.displayText).toBe(`صفحہ ${MASTER_PAGE_NUMBER_PLACEHOLDER}`);
    expect(model.displayText).not.toContain("{{PAGE}}");
    expect(model.visualRuns.some((r) => r.isPageField && r.text === "#")).toBe(true);

    // Render inside StudioTextFrame in Master Mode (masterFieldPlaceholder=true)
    const onText = vi.fn();
    render(
      <div data-studio-root="true">
        <StudioTextFrame
          frameId="mf-1"
          text="صفحہ "
          singleLine
          masterFieldPlaceholder
          editable
          typography={{ ...defaultDocumentSettings().typography, bodyFontSizePt: 12 }}
          onFocus={vi.fn()}
          onText={onText}
          onRestore={vi.fn()}
          onStyle={vi.fn()}
        />
      </div>,
    );
    const textarea = document.querySelector<HTMLTextAreaElement>("textarea[data-studio-text-single-line='true']")!;
    textarea.focus();
    textarea.setSelectionRange(5, 5);
    const root = document.querySelector<HTMLElement>("[data-studio-root='true']")!;
    expect(insertIntoFormattingFrame(root, PAGE_NUMBER_TOKEN)).toBe(true);
    expect(onText).toHaveBeenCalledWith(`صفحہ ${PAGE_NUMBER_TOKEN}`, { start: 5, end: 5 }, null);
  });

  it("PN-03, PN-04 & PN-05: independent inline formatting (12pt label + 18pt colored bold field) renders '#' in Master and resolved numbers on Normal pages", () => {
    const base = { fontId: "mehr-nastaliq-web" as const, fontSizePt: 12, color: "#000000" };
    const rawText = `صفحہ ${PAGE_NUMBER_TOKEN}`;

    // Select ONLY the '#' placeholder (index 5..6) and set 18pt, Scheherazade New, blue color, bold
    const sized = applySingleLineSelectionFormat(rawText, undefined, 5, 6, { fontSizePt: 18 }, base, true);
    const colored = applySingleLineSelectionFormat(sized.text, sized.textRuns, 5, 6, { color: "#1D4ED8" }, base, true);
    const fonted = applySingleLineSelectionFormat(colored.text, colored.textRuns, 5, 6, { fontId: "scheherazade-new" }, base, true);
    const bolded = applySingleLineSelectionFormat(fonted.text, fonted.textRuns, 5, 6, { toggleBold: true }, base, true);

    expect(bolded.text).toBe(rawText);
    expect(bolded.textRuns).toHaveLength(2);
    expect(bolded.textRuns?.[0]).toEqual({ text: "صفحہ " });
    expect(bolded.textRuns?.[1]).toEqual({
      text: PAGE_NUMBER_TOKEN,
      format: {
        fontSizePt: 18,
        color: "#1D4ED8",
        fontId: "scheherazade-new",
        bold: true,
      },
    });

    // Verify toolbar selection readout distinguishes label vs field vs mixed
    expect(readSingleLineSelectionFormat(bolded.text, bolded.textRuns, 0, 4, base, true).fontSizePt).toBe(12);
    expect(readSingleLineSelectionFormat(bolded.text, bolded.textRuns, 5, 6, base, true)).toMatchObject({
      fontSizePt: 18,
      fontId: "scheherazade-new",
      color: "#1D4ED8",
      bold: true,
    });
    expect(readSingleLineSelectionFormat(bolded.text, bolded.textRuns, 0, 6, base, true).fontSizePt).toBe("mixed");

    // Typing before the field preserves {{PAGE}} and its 18pt formatting
    const edited = applySingleLineDisplayEdit(bolded.text, bolded.textRuns, "باب ۱ صفحہ #", true, { start: 0, end: 0 });
    expect(edited.text).toBe(`باب ۱ صفحہ ${PAGE_NUMBER_TOKEN}`);
    expect(edited.textRuns?.[1]).toEqual({
      text: PAGE_NUMBER_TOKEN,
      format: { fontSizePt: 18, color: "#1D4ED8", fontId: "scheherazade-new", bold: true },
    });

    // Verify interactive StudioTextFrame updateFormattingFrame only updates textRuns (never whole box typography)
    const onStyle = vi.fn();
    render(
      <StudioTextFrame
        frameId="mf-styled"
        text={rawText}
        textRuns={bolded.textRuns}
        singleLine
        masterFieldPlaceholder
        editable
        typography={{ ...defaultDocumentSettings().typography, defaultRtlFontId: "mehr-nastaliq-web", bodyFontSizePt: 12 }}
        textColor="#000000"
        onFocus={vi.fn()}
        onText={vi.fn()}
        onRestore={vi.fn()}
        onStyle={onStyle}
      />,
    );
    const masterVisible = document.querySelector("[data-studio-single-line-text]")!;
    expect(masterVisible.textContent).toBe("صفحہ #");
    const fieldSpan = masterVisible.querySelector<HTMLElement>("[data-studio-page-number-field='true']")!;
    expect(fieldSpan.textContent).toBe("#");
    expect(fieldSpan.getAttribute("data-studio-run-font-size-pt")).toBe("18");
    expect(fieldSpan.getAttribute("data-studio-typographic-latin")).toBe("true");
    expect(fieldSpan.style.fontSize).toBe("14.76pt");
    expect(fieldSpan.style.fontWeight).toBe("700");

    const input = document.querySelector<HTMLTextAreaElement>("textarea[data-studio-text-single-line='true']")!;
    input.focus();
    input.setSelectionRange(5, 6);
    updateFormattingFrame(input, {
      typography: { ...defaultDocumentSettings().typography, bodyFontSizePt: 20 },
      inlineFormat: { fontSizePt: 20 },
    });
    expect(onStyle).toHaveBeenCalledTimes(1);
    const styleArg = onStyle.mock.calls[0][0];
    expect(styleArg.typography).toBeUndefined();
    expect(styleArg.textRuns[0]).toEqual({ text: "صفحہ " });
    expect(styleArg.textRuns[1].format.fontSizePt).toBe(20);

    // Verify Normal Mode overlay resolves page numbers with exact 18pt inline styling and stays read-only
    cleanup();
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames = [makeSingleLineMasterBox({ text: rawText, textRuns: bolded.textRuns })];
    render(
      <StudioMasterOverlay
        masterPages={mp}
        masterStories={createEmptyMasterStories()}
        pageOverrides={createEmptyPageOverrides()}
        doubleSided={false}
        pageCount={3}
        pageWidthPx={794}
        pageHeightPx={1123}
        gapPx={24}
        firstPageNumber={1}
        pageNumberStyle="urdu"
        tool="text"
      />,
    );
    const p1 = document.querySelector("[data-studio-master-page='1'] [data-studio-single-line-text]")!;
    const p2 = document.querySelector("[data-studio-master-page='2'] [data-studio-single-line-text]")!;
    const p3 = document.querySelector("[data-studio-master-page='3'] [data-studio-single-line-text]")!;
    expect(p1.textContent).toBe("صفحہ ۱");
    expect(p2.textContent).toBe("صفحہ ۲");
    expect(p3.textContent).toBe("صفحہ ۳");
    expect(p1.textContent).not.toContain("#");
    expect(p1.textContent).not.toContain("{{PAGE}}");
    const p2Styled = p2.querySelector<HTMLElement>("[data-studio-run-font-size-pt='18']")!;
    expect(p2Styled.textContent).toBe("۲");
    expect(p2Styled.style.fontSize).toBe("18pt");
    // Normal page instance is strictly read-only
    const normalTa = document.querySelector<HTMLTextAreaElement>("[data-studio-master-page='1'] textarea")!;
    expect(normalTa.readOnly).toBe(true);
  });

  it("PN-06..PN-13: Document Preferences dialog supports Start, all 4 styles, OK, Cancel, and Save as Default", () => {
    // Verify formatting helper across all 4 styles and Start = 5
    expect(formatPageNumber(1, "decimal")).toBe("1");
    expect(formatPageNumber(11, "decimal")).toBe("11");
    expect(formatPageNumber(1, "roman-lower")).toBe("i");
    expect(formatPageNumber(4, "roman-lower")).toBe("iv");
    expect(formatPageNumber(15, "roman-lower")).toBe("xv");
    expect(formatPageNumber(1, "roman-upper")).toBe("I");
    expect(formatPageNumber(14, "roman-upper")).toBe("XIV");
    expect(formatPageNumber(1, "urdu")).toBe("۱");
    expect(formatPageNumber(15, "urdu")).toBe("۱۵");

    const frame = makeSingleLineMasterBox({ text: PAGE_NUMBER_TOKEN });
    expect(resolveMasterSingleLineText(frame, { physicalPage: 1, totalPages: 12, firstPageNumber: 5, defaultScript: "english", pageNumberStyle: "decimal" })).toBe("5");
    expect(resolveMasterSingleLineText(frame, { physicalPage: 2, totalPages: 12, firstPageNumber: 5, defaultScript: "english", pageNumberStyle: "decimal" })).toBe("6");
    expect(resolveMasterSingleLineText(frame, { physicalPage: 11, totalPages: 12, firstPageNumber: 5, defaultScript: "english", pageNumberStyle: "decimal" })).toBe("15");
    expect(resolveMasterSingleLineText(frame, { physicalPage: 1, totalPages: 12, firstPageNumber: 5, defaultScript: "english", pageNumberStyle: "roman-lower" })).toBe("v");
    expect(resolveMasterSingleLineText(frame, { physicalPage: 11, totalPages: 12, firstPageNumber: 5, defaultScript: "english", pageNumberStyle: "roman-upper" })).toBe("XV");
    expect(resolveMasterSingleLineText(frame, { physicalPage: 11, totalPages: 12, firstPageNumber: 5, defaultScript: "english", pageNumberStyle: "urdu" })).toBe("۱۵");

    // Verify dialog controls & exact 4 style labels
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <StudioDocumentPreferencesDialog
        editor={null}
        value={{ firstPageNumber: 1, pageNumberStyle: "decimal" }}
        onApply={onApply}
        onClose={onClose}
      />,
    );
    const select = document.querySelector<HTMLSelectElement>("select[name='pageNumberStyle']")!;
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels).toEqual(PAGE_NUMBER_STYLES.map((s) => s.label));
    expect(labels).toEqual(["1 2 3", "i ii iii", "I II III", "Urdu Number"]);

    // PN-12: Cancel discards unapplied changes
    const startInput = document.querySelector<HTMLInputElement>("input[name='pageNumberStart']")!;
    fireEvent.change(startInput, { target: { value: "9" } });
    fireEvent.change(select, { target: { value: "roman-upper" } });
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-doc-prefs-cancel='true']")!);
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    // PN-11 & PN-13: Save as Default + OK
    cleanup();
    const onApply2 = vi.fn();
    const onClose2 = vi.fn();
    render(
      <StudioDocumentPreferencesDialog
        editor={null}
        value={{ firstPageNumber: 1, pageNumberStyle: "decimal" }}
        onApply={onApply2}
        onClose={onClose2}
      />,
    );
    fireEvent.change(document.querySelector("input[name='pageNumberStart']")!, { target: { value: "5" } });
    fireEvent.change(document.querySelector("select[name='pageNumberStyle']")!, { target: { value: "urdu" } });
    fireEvent.click(document.querySelector("[data-doc-prefs-save-default='true']")!);
    expect(localStorage.getItem(DOCUMENT_PAGE_NUMBER_PREFS_KEY)).toBeTruthy();
    expect(loadDefaultDocumentPageNumberPreferences()).toMatchObject({ firstPageNumber: 5, pageNumberStyle: "urdu" });
    fireEvent.click(document.querySelector("[data-doc-prefs-ok='true']")!);
    expect(onApply2).toHaveBeenCalledWith(expect.objectContaining({ firstPageNumber: 5, pageNumberStyle: "urdu" }));

    // New documents inherit saved defaults; existing explicit settings stay untouched
    const newDocSettings = applyDefaultDocumentPageNumberPreferences(defaultDocumentSettings());
    expect(newDocSettings.page.firstPageNumber).toBe(5);
    expect(newDocSettings.page.pageNumberStyle).toBe("urdu");

    const existingSettings = parseDocumentSettings({
      ...defaultDocumentSettings(),
      page: { ...defaultDocumentSettings().page, firstPageNumber: 2, pageNumberStyle: "roman-lower" },
    });
    const preserved = applyDefaultDocumentPageNumberPreferences(existingSettings);
    expect(preserved.page.firstPageNumber).toBe(2);
    expect(preserved.page.pageNumberStyle).toBe("roman-lower");

    // Verify helper directly
    saveDefaultDocumentPageNumberPreferences({ firstPageNumber: 3, pageNumberStyle: "roman-upper" });
    expect(loadDefaultDocumentPageNumberPreferences()).toEqual({ firstPageNumber: 3, pageNumberStyle: "roman-upper" });
  });

  it("PN-14: QPG v2 save/reload preserves pageNumberStyle, firstPageNumber, and inline textRuns with zero schema version bump", () => {
    const settings = defaultDocumentSettings();
    settings.page.firstPageNumber = 5;
    settings.page.pageNumberStyle = "roman-lower";
    const mp = createDefaultMasterPages(settings, "rtl");
    mp.single.frames.push(
      makeSingleLineMasterBox({
        text: `صفحہ ${PAGE_NUMBER_TOKEN}`,
        textRuns: [
          { text: "صفحہ " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#B91C1C", bold: true, fontId: "scheherazade-new" } },
        ],
      }),
    );

    const doc: QpgDocument = {
      title: "Numbering Test",
      content: { type: "doc", content: [{ type: "paragraph", content: [] }] },
      documentSettings: settings,
      frames: [],
      minimumPages: 3,
      columns: { count: 1, gutterMm: 4.2333 },
      viewMode: "pages",
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: setPreservedPageFloor(createEmptyPageOverrides(), 11),
    };

    const json = serializeQpg(doc);
    expect(json).toContain('"version":2');
    const reloaded = deserializeQpg(json);
    const reparsedSettings = parseDocumentSettings(reloaded.documentSettings);
    expect(reparsedSettings.page.firstPageNumber).toBe(5);
    expect(reparsedSettings.page.pageNumberStyle).toBe("roman-lower");
    const reloadedBox = reloaded.masterPages?.single.frames.find((f) => f.id === "master-sl-pagenum")!;
    expect(reloadedBox.text).toBe(`صفحہ ${PAGE_NUMBER_TOKEN}`);
    expect(reloadedBox.textRuns).toEqual([
      { text: "صفحہ " },
      { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#B91C1C", bold: true, fontId: "scheherazade-new" } },
    ]);
    // PN-21: preservedPageFloor & physical identity remain intact independently of Start=5 / Roman style
    expect(reloaded.pageOverrides?.preservedPageFloor).toBe(11);
  });

  it("PN-15 & PN-16: Double Pages Left/Right numbering works with all styles and Start offset independently", () => {
    const mp = createEmptyMasterPages(true, "rtl");
    mp.left.frames = [makeSingleLineMasterBox({ id: "left-num", text: `L-${PAGE_NUMBER_TOKEN}` })];
    mp.right.frames = [makeSingleLineMasterBox({ id: "right-num", text: `R-${PAGE_NUMBER_TOKEN}` })];

    const p1 = resolvePageNumberFieldsForPage({ masterPages: mp, doubleSided: true, physicalPage: 1, totalPages: 4, firstPageNumber: 5, pageNumberStyle: "roman-upper" });
    const p2 = resolvePageNumberFieldsForPage({ masterPages: mp, doubleSided: true, physicalPage: 2, totalPages: 4, firstPageNumber: 5, pageNumberStyle: "roman-upper" });
    const p3 = resolvePageNumberFieldsForPage({ masterPages: mp, doubleSided: true, physicalPage: 3, totalPages: 4, firstPageNumber: 5, pageNumberStyle: "roman-upper" });
    const p4 = resolvePageNumberFieldsForPage({ masterPages: mp, doubleSided: true, physicalPage: 4, totalPages: 4, firstPageNumber: 5, pageNumberStyle: "roman-upper" });

    expect(p1).toEqual([{ masterFrameId: "left-num", side: "left", resolvedText: "L-V" }]);
    expect(p2).toEqual([{ masterFrameId: "right-num", side: "right", resolvedText: "R-VI" }]);
    expect(p3).toEqual([{ masterFrameId: "left-num", side: "left", resolvedText: "L-VII" }]);
    expect(p4).toEqual([{ masterFrameId: "right-num", side: "right", resolvedText: "R-VIII" }]);
  });

  it("PN-17: Print/PDF materialization & renderPrintFrame emit actual styled page numbers (never # or {{PAGE}}) and register per-run fonts", () => {
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames = [
      makeSingleLineMasterBox({
        text: `صفحہ ${PAGE_NUMBER_TOKEN}`,
        textRuns: [
          { text: "صفحہ " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#0055AA", fontId: "scheherazade-new", bold: true } },
        ],
      }),
    ];

    const materialized = materializeDocumentFramesForPages({
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: createEmptyPageOverrides(),
      normalFrames: [],
      doubleSided: false,
      totalPages: 2,
      firstPageNumber: 5,
      pageNumberStyle: "urdu",
    });

    const validated = validatePrintFrames(materialized);
    expect(validated).toHaveLength(2);
    expect(validated[0].text).toBe("صفحہ ۵");
    expect(validated[1].text).toBe("صفحہ ۶");

    const html1 = renderPrintFrame(validated[0]);
    expect(html1).toContain("صفحہ ");
    expect(html1).toContain("۵");
    expect(html1).toContain("font-size:18pt");
    expect(html1).toContain("color:#0055AA");
    expect(html1).toContain("font-weight:700");
    expect(html1).not.toContain("{{PAGE}}");
    expect(html1).not.toContain(">#<");

    // Verify frameTextNode surfaces inline run fontFamily so export-pdf embeds the run's webfont
    const textNode = frameTextNode(validated[0]);
    const fontFamilies = (textNode.content ?? []).map(
      (n) => n.marks?.find((m) => m.type === "textStyle")?.attrs?.fontFamily,
    );
    expect(fontFamilies).toContain("Scheherazade New");
  });

  it("PN-18: DOCX export emits a real dynamic Word PAGE field with preserved inline character formatting and section pgNumType", async () => {
    const settings = defaultDocumentSettings();
    settings.page.firstPageNumber = 5;
    settings.page.pageNumberStyle = "roman-lower";
    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames = [
      makeSingleLineMasterBox({
        yMm: 10,
        text: `صفحہ ${PAGE_NUMBER_TOKEN}`,
        textRuns: [
          { text: "صفحہ " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#CC0000", bold: true, italic: true } },
        ],
      }),
    ];

    const docxDoc = createDocxDocument(
      { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "متن" }] }] },
      "rtl",
      settings,
      { masterPages: mp, masterStories: createEmptyMasterStories() },
    );

    const buffer = await Packer.toBuffer(docxDoc);
    const zip = await JSZip.loadAsync(buffer);
    const headerXml = await zip.file("word/header1.xml")?.async("string");
    const docXml = await zip.file("word/document.xml")?.async("string");

    expect(headerXml).toBeTruthy();
    expect(headerXml).toContain("PAGE");
    expect(headerXml).not.toContain("{{PAGE}}");
    expect(headerXml).not.toContain(">#[<");
    expect(headerXml).not.toContain(">#<");
    // Roman-lower page number under default 18% Latin compression: 18pt × 0.82 = 14.76pt → 30 half-points (15pt);
    // surrounding Urdu label "صفحہ " stays uncompressed 12pt = 24 half-points; color CC0000, bold + italic preserved.
    expect(headerXml).toContain('w:val="30"');
    expect(headerXml).toContain('w:val="24"');
    expect(headerXml).toContain('w:val="CC0000"');
    expect(headerXml).toContain("<w:b");
    expect(headerXml).toContain("<w:i");
    // Word section pageNumbers start=5 and fmt=lowerRoman
    expect(docXml).toContain('w:start="5"');
    expect(docXml).toContain('w:fmt="lowerRoman"');
  });

  it("PN-19 & PN-20: Master Mode omits non-InPage top buttons; Delete Page & Document Preferences exist in Edit menu and deletion guard stays intact", () => {
    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
        editingMaster
        onToggleMasterMode={vi.fn()}
        masterPages={mp}
        masterStories={createEmptyMasterStories()}
        pageOverrides={createEmptyPageOverrides()}
      />,
    );

    expect(document.querySelector("[data-studio-master-banner='true']")).toBeNull();
    expect(document.querySelector("[data-studio-master-number-script='true']")).toBeNull();
    expect(document.querySelector("[data-studio-master-delete]")).toBeNull();
    expect(document.querySelector("[data-studio-master-exit='true']")).toBeNull();
    expect(document.querySelector("[data-studio-master-button='true']")?.getAttribute("aria-pressed")).toBe("true");

    // Edit menu exposes Delete Page… and Preferences -> Document… (Ctrl+F11)
    const editMenu = DOCUMENT_MENU_BAR.find((m) => m.id === "edit")!;
    const deletePageItem = editMenu.items.find((i) => "id" in i && i.id === "edit.deletePage");
    expect(deletePageItem?.type).toBe("action");
    const prefsSub = editMenu.items.find((i) => i.type === "submenu" && i.id === "edit.preferences");
    expect(prefsSub && prefsSub.type === "submenu" && prefsSub.items.some((i) => i.type === "action" && i.id === "preferences.document" && i.shortcut === "Ctrl+F11")).toBe(true);

    // Shared-Story deletion guard still blocks deleting a Master side with non-empty text
    const nonEmptyStories = updateMasterBoxStoryText(
      createEmptyMasterStories(),
      mp.single.frames[0].id,
      "مواہب الرحمن فی تفسیر القرآن",
      "rtl",
    );
    const guard = guardMasterSideDeletion(mp, "single", nonEmptyStories);
    expect(guard.allowed).toBe(false);
    if (!guard.allowed) {
      expect(guard.messageEn).toContain("The textframe on master page contains text");
    }
  });
});
