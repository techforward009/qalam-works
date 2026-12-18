import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { Packer } from "docx";
import { buildDocxBlob, createDocxDocument } from "../app/tools/document-studio/utils/buildDocxDocument";
import { defaultDocumentSettings, type DocumentStudioSettings } from "../app/tools/document-studio/utils/documentSettings";
import type { DocNode } from "../app/tools/document-studio/utils/extractPlainText";
import {
  createDefaultMasterPages,
  createEmptyMasterPages,
  DEFAULT_MASTER_WRITING_FRAME_IDS,
  PAGE_NUMBER_TOKEN,
  TOTAL_PAGES_TOKEN,
  type MasterFrame,
} from "../app/tools/document-studio/utils/masterPages";
import { createEmptyMasterStories, updateMasterBoxStoryText } from "../app/tools/document-studio/utils/linkedStories";
import { createEmptyPageOverrides } from "../app/tools/document-studio/utils/pageStacking";
import { materializeDocumentFramesForPages } from "../app/tools/document-studio/utils/masterStoryFlow";
import { renderPrintFrame } from "../app/tools/document-studio/utils/printableFrames";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import {
  DEFAULT_TYPOGRAPHIC_PREFERENCES,
  LEGACY_TYPOGRAPHIC_PREFERENCES,
} from "../app/tools/document-studio/utils/typographicPreferences";
import { effectiveCompressedFontSizePt } from "../app/tools/document-studio/utils/singleLineRuns";

interface ParsedRun {
  text: string;
  sz: string | null;
  szCs: string | null;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  rtl: boolean;
  hasPageField: boolean;
  hasNumPagesField: boolean;
  raw: string;
}

function parseDocxRuns(xml: string): ParsedRun[] {
  const runs = xml.match(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g) ?? [];
  return runs.map((raw) => {
    const texts = [...raw.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join("");
    const instrs = [...raw.matchAll(/<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/g)].map((m) => m[1]).join(" ");
    return {
      text: texts,
      sz: raw.match(/<w:sz w:val="(\d+)"\/>/)?.[1] ?? null,
      szCs: raw.match(/<w:szCs w:val="(\d+)"\/>/)?.[1] ?? null,
      color: raw.match(/<w:color w:val="([^"]+)"\/>/)?.[1] ?? null,
      bold: /<w:b(?:\s|\/|>)/.test(raw),
      italic: /<w:i(?:\s|\/|>)/.test(raw),
      underline: /<w:u\b/.test(raw),
      rtl: /<w:rtl(?:\s|\/|>)/.test(raw),
      hasPageField: /\bPAGE\b/.test(instrs),
      hasNumPagesField: /\bNUMPAGES\b/.test(instrs),
      raw,
    };
  });
}

async function unpackDocxXml(
  doc: DocNode,
  dir: "rtl" | "ltr",
  settings: DocumentStudioSettings,
  masterOptions?: Parameters<typeof createDocxDocument>[3],
) {
  const buffer = await Packer.toBuffer(createDocxDocument(doc, dir, settings, masterOptions));
  const zip = await JSZip.loadAsync(buffer);
  const documentXml = (await zip.file("word/document.xml")?.async("string")) ?? "";
  const headerXml = (await zip.file("word/header1.xml")?.async("string")) ?? "";
  const footerXml = (await zip.file("word/footer1.xml")?.async("string")) ?? "";
  return { documentXml, headerXml, footerXml };
}

function makeSingleLineFrame(overrides: Partial<MasterFrame> = {}): MasterFrame {
  return {
    id: "mf-sl-1",
    kind: "text",
    page: 1,
    xMm: 20,
    yMm: 10,
    wMm: 120,
    hMm: 10,
    flip: false,
    singleLine: true,
    text: `صفحہ Page ${PAGE_NUMBER_TOKEN}`,
    typography: { ...defaultDocumentSettings().typography, bodyFontSizePt: 12 },
    ...overrides,
  };
}

describe("DOCX English/Latin Text Compression Parity (TypographicPreferences.reduceLatinFontsize)", () => {
  it("1, 4, 8, 9, 10: applies default 18% compression (0.82x -> nearest half-point) to ordinary English body text and Western digits in RTL, while keeping Urdu/Arabic text and Urdu numerals uncompressed", async () => {
    const settings = defaultDocumentSettings();
    expect(settings.typography.preferences?.reduceLatinFontsize).toBe(18);
    // 12pt * 0.82 = 9.84pt -> 19.68 half-points -> 20 half-points (10pt)
    expect(effectiveCompressedFontSizePt(12, 0.82, true)).toBe(9.84);

    const doc: DocNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { dir: "rtl" },
          content: [{ type: "text", text: "مواہب الرحمن English text 2026 اور اردو ہندسے ۰۱۲۳۴۵۶۷۸۹" }],
        },
      ],
    };

    const { documentXml } = await unpackDocxXml(doc, "rtl", settings);
    const runs = parseDocxRuns(documentXml);

    const urduRun = runs.find((r) => r.text.includes("مواہب الرحمن"));
    const englishRun = runs.find((r) => r.text.includes("English text 2026"));
    const urduDigitsRun = runs.find((r) => r.text.includes("۰۱۲۳۴۵۶۷۸۹"));

    expect(urduRun?.sz).toBe("24"); // 12pt uncompressed
    expect(urduRun?.szCs).toBe("24");
    expect(urduRun?.rtl).toBe(true);

    expect(englishRun?.sz).toBe("20"); // 12pt * 0.82 = 9.84pt -> 20 half-pts (10pt)
    expect(englishRun?.szCs).toBe("20");

    expect(urduDigitsRun?.sz).toBe("24"); // Urdu numerals MUST stay uncompressed
    expect(urduDigitsRun?.szCs).toBe("24");
    expect(urduDigitsRun?.rtl).toBe(true);
  });

  it("4b: does NOT compress English text or Western digits inside LTR paragraphs/documents", async () => {
    const settings = defaultDocumentSettings();
    const doc: DocNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { dir: "ltr" },
          content: [{ type: "text", text: "English body 2026" }],
        },
      ],
    };
    const { documentXml } = await unpackDocxXml(doc, "ltr", settings);
    const runs = parseDocxRuns(documentXml);
    const enRun = runs.find((r) => r.text.includes("English body 2026"));
    expect(enRun?.sz).toBe("24"); // Full 12pt in LTR
  });

  it("2 & 3: explicit 0% compression and legacy documents without typography.preferences keep English text and PAGE fields uncompressed", async () => {
    const zeroSettings: DocumentStudioSettings = {
      ...defaultDocumentSettings(),
      page: { ...defaultDocumentSettings().page, pageNumberStyle: "decimal" },
      typography: {
        ...defaultDocumentSettings().typography,
        preferences: { ...DEFAULT_TYPOGRAPHIC_PREFERENCES, reduceLatinFontsize: 0 },
      },
    };
    const legacySettings: DocumentStudioSettings = {
      ...defaultDocumentSettings(),
      page: { ...defaultDocumentSettings().page, pageNumberStyle: "decimal" },
      typography: {
        ...defaultDocumentSettings().typography,
        preferences: undefined,
      },
    };

    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames = [
      makeSingleLineFrame({
        typography: { ...legacySettings.typography, bodyFontSizePt: 12 },
        text: `صفحہ Page ${PAGE_NUMBER_TOKEN}`,
        textRuns: [
          { text: "صفحہ Page " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18 } },
        ],
      }),
    ];
    const doc: DocNode = {
      type: "doc",
      content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [{ type: "text", text: "سلام English 123" }] }],
    };

    for (const s of [zeroSettings, legacySettings]) {
      const { documentXml, headerXml } = await unpackDocxXml(doc, "rtl", s, {
        masterPages: mp,
        masterStories: createEmptyMasterStories(),
      });
      const bodyRuns = parseDocxRuns(documentXml);
      expect(bodyRuns.find((r) => r.text.includes("English"))?.sz).toBe("24");
      const hdrRuns = parseDocxRuns(headerXml);
      expect(hdrRuns.find((r) => r.text.includes("Page"))?.sz).toBe("24");
      // Dynamic PAGE field remains full 18pt = 36 half-points
      expect(headerXml).toContain("PAGE");
      expect(headerXml).toContain('<w:sz w:val="36"/>');
      expect(headerXml).not.toContain('<w:sz w:val="30"/>');
    }
    expect(LEGACY_TYPOGRAPHIC_PREFERENCES.reduceLatinFontsize).toBe(0);
  });

  it("5: Master Multi-Line Writing Frame compresses English text and Western digits while preserving Urdu/Arabic text and Urdu numerals uncompressed", async () => {
    const settings = defaultDocumentSettings();
    const mp = createDefaultMasterPages(settings, "rtl");
    const frameId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;
    const stories = updateMasterBoxStoryText(
      createEmptyMasterStories(),
      frameId,
      "مواہب الرحمن Chapter 42 اور صفحہ ۵۶۷",
      "rtl",
    );

    const { documentXml } = await unpackDocxXml(
      { type: "doc", content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [] }] },
      "rtl",
      settings,
      { masterPages: mp, masterStories: stories },
    );
    const runs = parseDocxRuns(documentXml);
    const urduLead = runs.find((r) => r.text.includes("مواہب الرحمن"));
    const englishPart = runs.find((r) => r.text.includes("Chapter 42"));
    const urduTail = runs.find((r) => r.text.includes("۵۶۷"));

    expect(urduLead?.sz).toBe("24");
    expect(urduLead?.rtl).toBe(true);
    expect(englishPart?.sz).toBe("20"); // 12pt * 0.82 -> 20 half-pts
    expect(englishPart?.szCs).toBe("20");
    expect(urduTail?.sz).toBe("24");
    expect(urduTail?.rtl).toBe(true);
  });

  it("6, 7, 11, 12: Single-Line Master header/footer compresses English text and Western/Roman Word PAGE fields while preserving real Word fields, independent token formatting, and uncompressed Urdu numbering", async () => {
    const settings = defaultDocumentSettings();
    settings.page.pageNumberStyle = "decimal";
    settings.page.firstPageNumber = 3;

    const mp = createEmptyMasterPages(false, "rtl");
    mp.single.frames = [
      makeSingleLineFrame({
        id: "mf-hdr",
        yMm: 10,
        text: `صفحہ Page ${PAGE_NUMBER_TOKEN} / ${TOTAL_PAGES_TOKEN}`,
        textRuns: [
          { text: "صفحہ " },
          { text: "Page ", format: { fontSizePt: 14, color: "#1A3A2A", italic: true } },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#CC0000", bold: true, underline: true } },
          { text: " / " },
          { text: TOTAL_PAGES_TOKEN, format: { fontSizePt: 16, color: "#0055AA" } },
        ],
      }),
    ];

    const { headerXml } = await unpackDocxXml(
      { type: "doc", content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [{ type: "text", text: "متن" }] }] },
      "rtl",
      settings,
      { masterPages: mp, masterStories: createEmptyMasterStories() },
    );

    expect(headerXml).toContain("PAGE");
    expect(headerXml).toContain("NUMPAGES");
    expect(headerXml).not.toContain("{{PAGE}}");
    expect(headerXml).not.toContain("{{PAGES}}");
    expect(headerXml).not.toContain(">#<");

    const runs = parseDocxRuns(headerXml);
    // "صفحہ " -> 12pt uncompressed (24 half-pts)
    expect(runs.find((r) => r.text.includes("صفحہ"))?.sz).toBe("24");
    // "Page" -> 14pt * 0.82 = 11.48pt -> 23 half-pts (11.5pt), color 1A3A2A, italic
    const pageWord = runs.find((r) => r.text.includes("Page"));
    expect(pageWord?.sz).toBe("23");
    expect(pageWord?.color).toBe("1A3A2A");
    expect(pageWord?.italic).toBe(true);
    // PAGE field -> 18pt * 0.82 = 14.76pt -> 30 half-pts (15pt), color CC0000, bold, underline
    const pageFieldRun = runs.find((r) => r.hasPageField);
    expect(pageFieldRun?.sz).toBe("30");
    expect(pageFieldRun?.szCs).toBe("30");
    expect(pageFieldRun?.color).toBe("CC0000");
    expect(pageFieldRun?.bold).toBe(true);
    expect(pageFieldRun?.underline).toBe(true);
    // NUMPAGES field -> 16pt * 0.82 = 13.12pt -> 26 half-pts (13pt), color 0055AA
    const totalFieldRun = runs.find((r) => r.hasNumPagesField);
    expect(totalFieldRun?.sz).toBe("26");
    expect(totalFieldRun?.color).toBe("0055AA");

    // Switching to Urdu Number style keeps the real Word PAGE field uncompressed at 18pt = 36 half-pts
    const urduSettings: DocumentStudioSettings = {
      ...settings,
      page: { ...settings.page, pageNumberStyle: "urdu" },
    };
    const { headerXml: urduHeaderXml } = await unpackDocxXml(
      { type: "doc", content: [{ type: "paragraph", attrs: { dir: "rtl" }, content: [{ type: "text", text: "متن" }] }] },
      "rtl",
      urduSettings,
      { masterPages: mp, masterStories: createEmptyMasterStories() },
    );
    const urduRuns = parseDocxRuns(urduHeaderXml);
    expect(urduRuns.find((r) => r.hasPageField)?.sz).toBe("36");
    expect(urduRuns.find((r) => r.hasPageField)?.szCs).toBe("36");
    // English word "Page" in the same box STILL compresses to 23 half-pts even when page number is Urdu
    expect(urduRuns.find((r) => r.text.includes("Page"))?.sz).toBe("23");
    expect(urduRuns.find((r) => r.text.includes("صفحہ"))?.sz).toBe("24");
  });

  it("11b: mixed Urdu/English body runs with explicit authored formatting compress only Latin/Western digits and preserve color, bold, italic, underline", async () => {
    const settings = defaultDocumentSettings();
    const doc: DocNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { dir: "rtl" },
          content: [
            {
              type: "text",
              text: "تفسیر ",
              marks: [{ type: "textStyle", attrs: { fontSize: "16pt", color: "#1A3A2A" } }, { type: "bold" }],
            },
            {
              type: "text",
              text: "Volume 2026",
              marks: [
                { type: "textStyle", attrs: { fontSize: "16pt", color: "#B91C1C" } },
                { type: "italic" },
                { type: "underline" },
              ],
            },
          ],
        },
      ],
    };

    const { documentXml } = await unpackDocxXml(doc, "rtl", settings);
    const runs = parseDocxRuns(documentXml);
    const urdu = runs.find((r) => r.text.includes("تفسیر"));
    const eng = runs.find((r) => r.text.includes("Volume 2026"));

    expect(urdu?.sz).toBe("32"); // 16pt uncompressed
    expect(urdu?.color).toBe("1A3A2A");
    expect(urdu?.bold).toBe(true);

    expect(eng?.sz).toBe("26"); // 16pt * 0.82 = 13.12pt -> 26 half-pts (13pt)
    expect(eng?.color).toBe("B91C1C");
    expect(eng?.italic).toBe(true);
    expect(eng?.underline).toBe(true);
  });

  it("13: QPG v2 save/reload roundtrip + real DOCX Blob export + PDF renderPrintFrame parity on identical content", async () => {
    const settings = defaultDocumentSettings();
    settings.page.pageNumberStyle = "decimal";
    const mp = createDefaultMasterPages(settings, "rtl");
    mp.single.frames.push(
      makeSingleLineFrame({
        id: "mf-roundtrip-hdr",
        yMm: 10,
        text: `صفحہ Page ${PAGE_NUMBER_TOKEN}`,
        textRuns: [
          { text: "صفحہ Page " },
          { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#CC0000", bold: true } },
        ],
      }),
    );
    const frameId = DEFAULT_MASTER_WRITING_FRAME_IDS.single;
    const stories = updateMasterBoxStoryText(
      createEmptyMasterStories(),
      frameId,
      "مواہب الرحمن English 2026 اور ۱۲۳",
      "rtl",
    );

    const qpg: QpgDocument = {
      title: "Parity Test",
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

    // Round-trip through QPG v2
    const restored = deserializeQpg(serializeQpg(qpg));

    // Export PDF print HTML from restored document
    const printFrames = materializeDocumentFramesForPages({
      masterPages: restored.masterPages!,
      masterStories: restored.masterStories!,
      pageOverrides: restored.pageOverrides!,
      normalFrames: [],
      doubleSided: false,
      totalPages: 1,
      firstPageNumber: 1,
      pageNumberStyle: restored.documentSettings.page.pageNumberStyle,
      typographicPreferences: restored.documentSettings.typography.preferences,
    });
    const hdrPrintFrame = printFrames.find((f) => f.singleLine)!;
    const pdfHtml = renderPrintFrame(hdrPrintFrame);
    expect(pdfHtml).toContain('data-typographic-latin="true" style="font-size:9.84pt">Page<');
    expect(pdfHtml).toContain('data-typographic-latin="true" style="font-size:14.76pt;font-weight:700;color:#CC0000">1<');

    // Export actual DOCX Blob from restored document and inspect OOXML
    const blob = await buildDocxBlob(restored.content, "rtl", restored.documentSettings, {
      masterPages: restored.masterPages,
      masterStories: restored.masterStories,
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const docXml = await zip.file("word/document.xml")!.async("string");
    const hdrXml = await zip.file("word/header1.xml")!.async("string");

    const docRuns = parseDocxRuns(docXml);
    expect(docRuns.find((r) => r.text.includes("مواہب الرحمن"))?.sz).toBe("24");
    expect(docRuns.find((r) => r.text.includes("English 2026"))?.sz).toBe("20");
    expect(docRuns.find((r) => r.text.includes("۱۲۳"))?.sz).toBe("24");

    const hdrRuns = parseDocxRuns(hdrXml);
    expect(hdrRuns.find((r) => r.text.includes("صفحہ"))?.sz).toBe("24");
    expect(hdrRuns.find((r) => r.text.includes("Page"))?.sz).toBe("20"); // 9.84pt -> 20 half-pts
    const pnRun = hdrRuns.find((r) => r.hasPageField);
    expect(pnRun?.sz).toBe("30"); // 14.76pt -> 30 half-pts
    expect(pnRun?.color).toBe("CC0000");
    expect(pnRun?.bold).toBe(true);
  });
});
