import { blockLeadingPt } from "./autoLeading";
// Phase 3C adapter — see docs/PHASE-3C-DOCX-SPEC.md for the full mapping
// table and the evidence behind each choice below (verified against the
// installed docx package by generating and inspecting real OOXML, not
// assumed from documentation alone).
//
// Two functions, deliberately kept separate (per Sajjad's 2026-08-07
// review): createDocxDocument is sync/pure/testable — no I/O, easy to
// assert against directly in tests. buildDocxBlob is the thin async
// wrapper around Packer.toBlob(), which is genuinely asynchronous.

import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HorizontalPositionAlign,
  HorizontalPositionRelativeFrom,
  ImageRun,
  HeadingLevel,
  LevelFormat,
  LineRuleType,
  NumberFormat,
  PageNumber,
  PageBreak,
  PageOrientation,
  Packer,
  ShadingType,
  TabStopPosition,
  TabStopType,
  Paragraph,
  SectionType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  TextWrappingSide,
  TextWrappingType,
  UnderlineType,
  VerticalPositionAlign,
  VerticalPositionRelativeFrom,
  WidthType,
  type IFloating,
  type ParagraphChild,
} from "docx";
import type { DocNode, Direction } from "./extractPlainText";
import { deriveDocumentTitle } from "./extractPlainText";
import { resolveFontSizePt, type DocumentStudioSettings, defaultDocumentSettings, validateIndentMm, validateSpacingPt } from "./documentSettings";
import { hexToDocxColor } from "./studioColors";
import { BLOCK_STYLES, isBlockStyleId } from "./documentStyles";
import { imageFloatsBesideText, parseImageAlignment, parseImageWrapMode } from "./documentImages";
import { resolvePageLayout, resolvePageDimensions, mmToTwips, ptToHalfPoints, resolvePhysicalMargins } from "./pageLayout";
import {
  directionForNode,
  exportFamilyForSegment,
  resolveEditorFontFamily,
  getFontById,
  type FontResolution,
} from "./fontRegistry";
import { segmentLine } from "../../../utils/bidi/segmentDirection";
import {
  hasActiveMasterSingleLineContent,
  isMasterSideDeleted,
  isMultiLineMasterTextBox,
  isSingleLineMasterTextBox,
  PAGE_NUMBER_TOKEN,
  TOTAL_PAGES_TOKEN,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
} from "./masterPages";
import { getMasterBoxStoryText, type DocumentMasterStories } from "./linkedStories";
import {
  effectiveCompressedFontSizePt,
  normalizeSingleLineRuns,
  resolveSingleLineLatinFactor,
  shouldCompressPageNumberField,
  splitLatinCompressionSegments,
} from "./singleLineRuns";
import type { PageNumberScript } from "./masterPages";

// Matches app/layout.tsx's next/font Noto_Nastaliq_Urdu (the same family
// the editor itself uses for RTL content via the `font-nastaliq` CSS
// class) and a standard, universally-installed LTR fallback. v1 does not
// embed the font file — see PHASE-3C-DOCX-SPEC.md §5 for the accepted
// fallback-rendering risk this carries.
//
// UNCHANGED in v1.1 Phase 1 (2026-08-09, per Sajjad's explicit
// instruction) — font strategy is deliberately deferred to a separate
// pass after real Word compatibility testing. Do not edit these two
// lines as part of page-layout/heading work.
const FONT_RTL = "Noto Nastaliq Urdu";
const FONT_LTR = "Inter";

// v1.1 Phase 1 — professional page layout. A4 and 1-inch margins in
// twips (1440 twips = 1 inch; A4 = 210mm × 297mm ≈ 11906 × 16838 twips,
// the same standard value docx itself already defaults to — set here
// explicitly rather than relying on the library's default, per the
// audit's finding that page size was previously entirely unset).
const PAGE_SIZE_A4 = { width: 11906, height: 16838 };
const PAGE_MARGIN = { top: 1440, bottom: 1440, left: 1440, right: 1440 };

// v1.1 Phase 1 — paragraph and line spacing. `before`/`after` are twips.
// Line spacing itself is computed by wordLineSpacing() from the user's
// line-height and the block's point size. Do not switch it back to AUTO.

// Absolute point leading is exported as exact twips, including intentional overlap.
function wordLineSpacing(lineHeight: number) {
  return {
    line: Math.max(20, Math.round(lineHeight * 20)),
    lineRule: LineRuleType.EXACT,
  };
}

function docxFontSlots(family: string) {
  return { ascii: family, hAnsi: family, cs: family, eastAsia: family };
}

/**
 * Converts an authored point size to WordprocessingML half-points (`w:sz` / `w:szCs`),
 * applying Qalam Page's `TypographicPreferences.reduceLatinFontsize` factor when
 * `compressed` is true. OOXML `ST_HpsMeasure` only supports integer half-points
 * (`0.5pt` increments), so `ptToHalfPoints` rounds to the nearest valid half-point
 * (max quantization delta <= 0.25pt; minimum floor 1pt = 2 half-points).
 */
function docxHalfPointsForRun(
  authoredPt: number,
  latinFactor: number,
  compressed: boolean,
): number {
  const effectivePt = effectiveCompressedFontSizePt(authoredPt, latinFactor, compressed);
  return Math.max(2, ptToHalfPoints(effectivePt));
}

function buildDocxCompressedTextRuns(
  text: string,
  options: {
    authoredPt: number;
    latinFactor: number;
    dir: Direction;
    typography: DocumentStudioSettings["typography"];
    explicitFontFamily?: string;
    color?: string;
    bold?: boolean;
    italics?: boolean;
    underline?: boolean;
  },
): TextRun[] {
  const { authoredPt, latinFactor, dir, typography, explicitFontFamily, color, bold, italics, underline } = options;
  const segments = latinFactor < 1 ? splitLatinCompressionSegments(text) : [{ text, isLatin: false }];
  return segments
    .filter((seg) => seg.text.length > 0)
    .map((seg) => {
      const segSize = docxHalfPointsForRun(authoredPt, latinFactor, seg.isLatin);
      const family =
        explicitFontFamily ??
        (seg.isLatin
          ? resolveEditorFontFamily(getFontById(typography.defaultLtrFontId).editorFamily, "ltr").docxFamily
          : resolveHFFont(seg.text, dir, typography));
      return new TextRun({
        text: seg.text,
        ...(dir === "rtl" && !seg.isLatin ? { rightToLeft: true } : {}),
        font: docxFontSlots(family),
        size: segSize,
        sizeComplexScript: segSize,
        ...(color ? { color } : {}),
        ...(bold ? { bold: true, boldComplexScript: true } : {}),
        ...(italics ? { italics: true, italicsComplexScript: true } : {}),
        ...(underline ? { underline: { type: UnderlineType.SINGLE } } : {}),
      });
    });
}

// Batch 16A — resolves a body PARAGRAPH's spacing/indent following
// EXPLICIT TIPTAP FORMAT > DOCUMENT SETTINGS DEFAULT > SYSTEM FALLBACK:
// an explicit per-block attr (set via the editor's real schema attrs)
// always wins; otherwise falls back to documentSettings.typography;
// otherwise the original PARAGRAPH_SPACING constant (so callers that
// still pass the default settings object see identical output to
// before this change). Headings keep their own canonical HEADING_SPACING
// unaffected — this only applies to plain body paragraphs, matching the
// brief's "Headings may still have canonical heading spacing."
function resolveParagraphSpacingAndIndent(
  node: DocNode,
  typography: DocumentStudioSettings["typography"],
  dir: Direction = "rtl",
): {
  spacing: { before: number; after: number; line: number; lineRule: (typeof LineRuleType)[keyof typeof LineRuleType] };
  indent?: { start?: number; end?: number; firstLine?: number };
} {
  const mmToTwips = (mm: number) => Math.round((mm / 25.4) * 1440);
  const ptToTwips = (pt: number) => Math.round(pt * 20);

  const beforePt = (typeof node.attrs?.spaceBeforePt === "number" ? validateSpacingPt(node.attrs.spaceBeforePt) : null) ?? typography.paragraphBeforePt;
  const afterPt = (typeof node.attrs?.spaceAfterPt === "number" ? validateSpacingPt(node.attrs.spaceAfterPt) : null) ?? typography.paragraphAfterPt;
  const lineHeight = blockLeadingPt(node, getFontById(typography.defaultRtlFontId)?.editorFamily ?? "Mehr Nastaliq Web", typography, dir);
  const firstLineIndentMm =
    (typeof node.attrs?.firstLineIndentMm === "number" ? validateIndentMm(node.attrs.firstLineIndentMm) : null) ?? typography.firstLineIndentMm;
  const indentStartMm = typeof node.attrs?.indentStartMm === "number" ? validateIndentMm(node.attrs.indentStartMm) : null;
  const indentEndMm = typeof node.attrs?.indentEndMm === "number" ? validateIndentMm(node.attrs.indentEndMm) : null;

  const spacing = {
    before: ptToTwips(beforePt),
    after: ptToTwips(afterPt),
    ...wordLineSpacing(lineHeight),
  };

  const indent: { start?: number; end?: number; firstLine?: number } = {};
  if (indentStartMm !== null) indent.start = mmToTwips(indentStartMm);
  if (indentEndMm !== null) indent.end = mmToTwips(indentEndMm);
  if (firstLineIndentMm > 0) indent.firstLine = mmToTwips(firstLineIndentMm);

  return { spacing, indent: Object.keys(indent).length > 0 ? indent : undefined };
}

// v1.3 Phase — Professional Polish: heading-specific spacing, larger for
// higher-level headings, tapering down for H3/H4, distinct from plain
// body before/after. Line height stays the editor's heading 1.5 unless
// the user overrides that heading.
const HEADING_SPACING: Record<number, { before: number; after: number }> = {
  1: { before: 480, after: 240 }, // H1 — most visual separation
  2: { before: 360, after: 200 }, // H2 — medium
  3: { before: 240, after: 160 }, // H3 — smaller
  4: { before: 200, after: 120 }, // H4 — smallest, closest to body text
};

// Batch 16A.1 correction (item 4) — headings can now carry explicit
// lineHeight/spaceBeforePt/spaceAfterPt (added to the schema in Batch
// 16A), but this always ignored them in favor of the canonical
// per-level HEADING_SPACING. Precedence is now: EXPLICIT HEADING ATTR >
// CANONICAL HEADING DEFAULT > SYSTEM FALLBACK — canonical heading
// spacing remains the default (document body paragraph spacing never
// substitutes for it), but a genuine user override on that specific
// heading is honored.
function headingSpacingFor(
  level: unknown,
  node: DocNode,
  typography: DocumentStudioSettings["typography"],
  dir: Direction,
): { before: number; after: number; line: number; lineRule: (typeof LineRuleType)[keyof typeof LineRuleType] } {
  const canonical = typeof level === "number" && level in HEADING_SPACING ? HEADING_SPACING[level] : HEADING_SPACING[4];
  const beforePt = typeof node.attrs?.spaceBeforePt === "number" ? validateSpacingPt(node.attrs.spaceBeforePt) : null;
  const afterPt = typeof node.attrs?.spaceAfterPt === "number" ? validateSpacingPt(node.attrs.spaceAfterPt) : null;
  const lineHeight = blockLeadingPt(node, getFontById(typography.defaultRtlFontId)?.editorFamily ?? "Mehr Nastaliq Web", typography, dir);
  return {
    before: beforePt !== null ? Math.round(beforePt * 20) : canonical.before,
    after: afterPt !== null ? Math.round(afterPt * 20) : canonical.after,
    // Headings use their own 1.5 line-height in the editor unless the user sets one.
    ...wordLineSpacing(lineHeight),
  };
}

// v1.2 Phase 2A — Enhanced Blockquote Styling. Matches the editor's own
// visual language (DocumentStudioEditor.tsx's .qalam-editor-content CSS
// uses `border-inline-start: 3px solid #d97706` — the same amber-600
// accent color used throughout the site's UI — plus a light amber tint).
// Corrects an earlier, incorrect assumption in this file's own comment
// ("DOCX doesn't render CSS-style borders the same way, out of scope") —
// verified 2026-08-09 by generating real OOXML: docx's Paragraph border/
// shading options work correctly and produce real <w:pBdr>/<w:shd>.
const BLOCKQUOTE_BORDER_COLOR = "D97706"; // amber-600, no leading '#'
const BLOCKQUOTE_SHADING_FILL = "FEF3C7"; // amber-100, subtle tint
const BLOCKQUOTE_INDENT = 720; // unchanged from v1 — 0.5in

// v1.3 Phase — blockquote text is always italic and slightly smaller than
// body text (10pt = 20 half-points; docx run sizes are in half-points),
// regardless of the DocNode's own bold/italic marks — a quotation's
// visual identity, matching common professional document conventions.
const BLOCKQUOTE_FONT_SIZE_HALF_POINTS = 20;

function fontFor(dir: Direction): string {
  return dir === "rtl" ? FONT_RTL : FONT_LTR;
}

// Batch 16A correction — resolves a run's font family following EXPLICIT
// FONTFAMILY MARK > DOCUMENT SETTINGS DEFAULT > SYSTEM FALLBACK, without
// bypassing fontRegistry: when no explicit mark exists, this substitutes
// the SETTINGS default font's own editorFamily string as the "requested"
// value into the exact same resolveEditorFontFamily() the explicit-mark
// path already uses — so unsupported/misconfigured default fonts still
// fall back exactly the way an explicit but unsupported font choice
// always has. Existing callers that don't pass typography see identical
// behavior to before (falls through to resolveEditorFontFamily's own
// hardcoded default).
function resolveEffectiveFontFamily(
  rawFontFamily: unknown,
  blockDir: Direction,
  typography?: DocumentStudioSettings["typography"]
): FontResolution {
  if (typeof rawFontFamily === "string" && rawFontFamily.trim().length > 0) {
    return resolveEditorFontFamily(rawFontFamily, blockDir);
  }
  if (typography) {
    const defaultId = blockDir === "rtl" ? typography.defaultRtlFontId : typography.defaultLtrFontId;
    const def = getFontById(defaultId);
    if (def?.editorFamily) {
      return resolveEditorFontFamily(def.editorFamily, blockDir);
    }
  }
  return resolveEditorFontFamily(null, blockDir);
}

function runFont(node: DocNode, blockDir: Direction, typography?: DocumentStudioSettings["typography"]): string {
  const styleMark = node.marks?.find((m) => m.type === "textStyle");
  return resolveEffectiveFontFamily(styleMark?.attrs?.fontFamily, blockDir, typography).docxFamily;
}

// Returns true when text contains only ASCII/Latin characters (no RTL codepoints).
// Used to ensure that a pure-English header such as "Qalam Works" is always
// rendered LTR regardless of the surrounding document direction, preventing
// strange character spacing caused by inheriting RTL/Nastaliq bidi attributes.
function isPureLatinText(text: string): boolean {
  return /^[\u0000-\u024F\s]*$/.test(text);
}

// v1.1 Phase 1 — fixes a real bug found during the DOCX audit: any
// heading level other than exactly 2 previously collapsed to HEADING_1,
// silently mis-exporting H3/H4 (reachable today via TipTap's markdown
// input rules — e.g. typing "### " — even with no H3/H4 toolbar button)
// as H1. Levels 5/6, if they ever occur, fall back to HEADING_4 rather
// than silently becoming H1 again.
const HEADING_MAP: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
};

function headingLevelFor(level: unknown): (typeof HeadingLevel)[keyof typeof HeadingLevel] {
  if (typeof level === "number" && level in HEADING_MAP) {
    return HEADING_MAP[level];
  }
  // Unrecognized/higher level (5, 6, or missing) — HEADING_4 is a safer
  // fallback than HEADING_1, since a deeper heading is visually closer
  // in intent to H4 than to a top-level H1.
  return HeadingLevel.HEADING_4;
}

const ALIGNMENT_MAP: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
  "justify-all": AlignmentType.DISTRIBUTE,
};

// In Word, generic "both" justification can produce extreme inter-word gaps
// in an Arabic book face. Keep the user's explicit justify intent, but use
// Word's low-kashida mode only when Arabic-family runs dominate the paragraph.
// Urdu/Nastaliq and mixed paragraphs retain the existing alignment mapping.
function hasPredominantlyArabicBookRuns(node: DocNode): boolean {
  let arabicFontCharacters = 0;
  let otherCharacters = 0;
  for (const child of node.content ?? []) {
    if (child.type !== "text" || !child.text) continue;
    const count = child.text.replace(/\s/g, "").length;
    const mark = child.marks?.find((m) => m.type === "textStyle");
    const family = mark?.attrs?.fontFamily;
    const font = typeof family === "string" && family.trim()
      ? getFontById(resolveEditorFontFamily(family, "rtl").fontId)
      : null;
    if (font?.category === "arabic") arabicFontCharacters += count;
    else otherCharacters += count;
  }
  return arabicFontCharacters > 0 && arabicFontCharacters >= otherCharacters * 4;
}

function alignmentFor(node: DocNode): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const textAlign = node.attrs?.textAlign;
  if (textAlign === "justify" && hasPredominantlyArabicBookRuns(node)) {
    return AlignmentType.LOW_KASHIDA;
  }
  return typeof textAlign === "string" ? ALIGNMENT_MAP[textAlign] : undefined;
}

/** 12 CSS pixels in EMUs (96 CSS px = 1 in = 914400 EMU). */
const IMAGE_WRAP_MARGIN_EMU = 114300;

function imageWrapFloating(alignment: "left" | "right"): IFloating {
  return {
    horizontalPosition: {
      relative: HorizontalPositionRelativeFrom.MARGIN,
      align: alignment === "right" ? HorizontalPositionAlign.RIGHT : HorizontalPositionAlign.LEFT,
    },
    verticalPosition: {
      relative: VerticalPositionRelativeFrom.PARAGRAPH,
      align: VerticalPositionAlign.TOP,
    },
    wrap: {
      type: TextWrappingType.SQUARE,
      side: alignment === "right" ? TextWrappingSide.LEFT : TextWrappingSide.RIGHT,
    },
    margins: {
      top: Math.round(IMAGE_WRAP_MARGIN_EMU / 2.5),
      bottom: IMAGE_WRAP_MARGIN_EMU,
      left: alignment === "right" ? IMAGE_WRAP_MARGIN_EMU : 0,
      right: alignment === "left" ? IMAGE_WRAP_MARGIN_EMU : 0,
    },
  };
}

// Tracks list-numbering config entries as they're discovered while walking
// the document, since docx needs each distinct list registered once on the
// Document itself (numbering.config), not per-paragraph.
interface NumberingContext {
  configs: Array<{
    reference: string;
    levels: Array<{
      level: number;
      format: (typeof LevelFormat)[keyof typeof LevelFormat];
      text: string;
      alignment: (typeof AlignmentType)[keyof typeof AlignmentType];
      style?: { paragraph?: { indent?: { start: number } } };
    }>;
  }>;
  counter: number;
}

// v1.2 Phase 2A — one list level's definition. Indent increases 720
// twips (0.5in) per depth, matching Word's own default multi-level list
// indent convention — verified empirically that a single numbering
// reference can mix formats across levels (e.g. bullet at level 0,
// decimal at level 1) for correctly nested "mixed" lists.
function levelDefinition(depth: number, kind: "bullet" | "ordered") {
  return {
    level: depth,
    format: kind === "bullet" ? LevelFormat.BULLET : LevelFormat.DECIMAL,
    text: kind === "bullet" ? "•" : `%${depth + 1}.`,
    alignment: AlignmentType.START,
    style: { paragraph: { indent: { start: 720 + depth * 720 } } },
  };
}

// Registers a brand-new, independent list — used only for a TOP-LEVEL
// bulletList/orderedList (one that isn't nested inside another list's
// item). Unchanged behavior from v1: each top-level list still gets its
// own reference, starting at level 0.
function registerList(ctx: NumberingContext, kind: "bullet" | "ordered"): string {
  ctx.counter += 1;
  const reference = `qalam-list-${ctx.counter}`;
  ctx.configs.push({ reference, levels: [levelDefinition(0, kind)] });
  return reference;
}

// v1.2 Phase 2A — adds a new nesting level to an ALREADY-registered list
// reference (rather than creating a whole separate, unrelated list), so
// a nested bulletList/orderedList found inside a listItem visually nests
// under its parent using the same coherent numbering definition. A
// no-op if that depth is already defined (e.g. a second nested list at
// the same depth reuses the existing level).
function ensureLevel(ctx: NumberingContext, reference: string, depth: number, kind: "bullet" | "ordered"): void {
  const config = ctx.configs.find((c) => c.reference === reference);
  if (!config) return;
  if (!config.levels.some((l) => l.level === depth)) {
    config.levels.push(levelDefinition(depth, kind));
  }
}

// Walks a paragraph/heading's inline content (text nodes with marks,
// hardBreak) into docx run objects. Link hrefs are preserved as real
// hyperlinks (approved 2026-08-07); an invalid/missing href falls back to
// plain formatted text rather than dropping the content.
//
// v1.3 Phase: `overrides` is optional and only passed by the blockquote
// case below — every other call site (paragraph, heading, list item)
// omits it, so their output is byte-for-byte unchanged from before.
function convertInline(
  nodes: DocNode[] | undefined,
  dir: Direction,
  typography: DocumentStudioSettings["typography"],
  overrides?: { forceItalic?: boolean; size?: number },
  blockDefaults?: { fontSizePt?: number; bold?: boolean }
): ParagraphChild[] {
  if (!nodes) return [];
  const runs: ParagraphChild[] = [];
  // Batch 16A correction — EXPLICIT FONTSIZE MARK > BLOCK STYLE DEFAULT >
  // SETTINGS DEFAULT > SYSTEM FALLBACK.
  const blockDefaultSizeHalfPoints = blockDefaults?.fontSizePt ? ptToHalfPoints(blockDefaults.fontSizePt) : null;
  const defaultSizeHalfPoints = blockDefaultSizeHalfPoints ?? ptToHalfPoints(typography.bodyFontSizePt);

  for (const node of nodes) {
    if (node.type === "hardBreak") {
      // TipTap may style a hard break itself (including a leading break).
      // Keep its font/complex-script size and direction, rather than
      // silently falling back to the document body's 12pt line metrics.
      const mark = node.marks?.find((m) => m.type === "textStyle");
      const pt = resolveFontSizePt(mark?.attrs?.fontSize);
      const size = overrides?.size ?? (pt != null ? ptToHalfPoints(pt) : defaultSizeHalfPoints);
      runs.push(new TextRun({
        text: "",
        break: 1,
        rightToLeft: dir === "rtl",
        font: docxFontSlots(runFont(node, dir, typography)),
        size,
        sizeComplexScript: size,
      }));
      continue;
    }
    if (node.type !== "text" || typeof node.text !== "string" || node.text.length === 0) {
      continue;
    }

    // Block-style bold (e.g. Title) applies as a default for every run in
    // the block — same ceiling the editor's own [data-block-style] CSS
    // rule imposes (it also can't selectively un-bold one run within a
    // Title paragraph, since presentation is applied at the block level
    // in both places identically).
    const bold = (node.marks?.some((m) => m.type === "bold") ?? false) || (blockDefaults?.bold ?? false);
    const italics = overrides?.forceItalic || (node.marks?.some((m) => m.type === "italic") ?? false);
    const underline = node.marks?.some((m) => m.type === "underline") ?? false;
    const linkMark = node.marks?.find((m) => m.type === "link");
    const href = linkMark?.attrs?.href;
    const styleMark = node.marks?.find((m) => m.type === "textStyle");
    const sizePt = resolveFontSizePt(styleMark?.attrs?.fontSize);
    const authoredPt = overrides?.size != null ? overrides.size / 2 : (sizePt ?? blockDefaults?.fontSizePt ?? typography.bodyFontSizePt);
    const size = overrides?.size ?? (sizePt != null ? ptToHalfPoints(sizePt) : defaultSizeHalfPoints);
    const latinFactor = resolveSingleLineLatinFactor(typography.preferences, dir);
    const runColor = hexToDocxColor(styleMark?.attrs?.color);
    const highlightMark = node.marks?.find((m) => m.type === "highlight");
    const highlightFill = hexToDocxColor(highlightMark?.attrs?.color);
    const shading = highlightFill ? { type: ShadingType.CLEAR, fill: highlightFill } : undefined;
    const explicitFont = typeof styleMark?.attrs?.fontFamily === "string" && styleMark.attrs.fontFamily.trim().length > 0
      ? styleMark.attrs.fontFamily
      : null;
    // Split only for export. Saved document text is not rewritten and no
    // bidi control characters are inserted.
    const segments = segmentLine(node.text, dir);
    const pieces = segments.length > 0 ? segments : [{ text: node.text, dir }];
    const runChildren: TextRun[] = [];
    for (const piece of pieces) {
      if (!piece.text.length) continue;
      const choice = exportFamilyForSegment(explicitFont, piece.dir, dir);
      const subSegments = latinFactor < 1
        ? splitLatinCompressionSegments(piece.text)
        : [{ text: piece.text, isLatin: false }];
      for (const sub of subSegments) {
        if (!sub.text.length) continue;
        const subSize = latinFactor < 1
          ? docxHalfPointsForRun(authoredPt, latinFactor, sub.isLatin)
          : size;
        const subFontDir: Direction = sub.isLatin && !explicitFont ? "ltr" : choice.fontDir;
        runChildren.push(new TextRun({
          text: sub.text,
          ...(piece.dir === "rtl" && !sub.isLatin ? { rightToLeft: true } : {}),
          ...(bold ? { bold: true, boldComplexScript: true } : {}),
          ...(italics ? { italics: true, italicsComplexScript: true } : {}),
          underline: underline ? {} : undefined,
          ...(typeof href === "string" && href.trim().length > 0 ? { style: "Hyperlink" } : {}),
          font: docxFontSlots(resolveEffectiveFontFamily(choice.family, subFontDir, typography).docxFamily),
          size: subSize,
          sizeComplexScript: subSize,
          color: runColor,
          shading,
        }));
      }
    }

    if (typeof href === "string" && href.trim().length > 0) {
      runs.push(
        new ExternalHyperlink({
          link: href,
          children: runChildren,
        })
      );
    } else {
      runs.push(...runChildren);
    }
  }

  return runs;
}

function convertNode(
  node: DocNode,
  dir: Direction,
  ctx: NumberingContext,
  typography: DocumentStudioSettings["typography"],
  listRef?: { reference: string }
): Paragraph[] {
  switch (node.type) {
    case "paragraph": {
      const blockDir = directionForNode(node, dir);
      const { spacing, indent } = resolveParagraphSpacingAndIndent(node, typography, blockDir);
      // Batch 16A correction — canonical block-style presentation
      // (Title/Subtitle/Caption), sourced from documentStyles.ts's
      // BLOCK_STYLES (same single source of truth the editor CSS and PDF
      // exporter both use). Applied as computed OUTPUT formatting for
      // this export only — never written back into the source document
      // as a stamped mark, so it stays a clean, non-destructive default
      // exactly like the editor's own CSS-driven presentation.
      const blockStyleId = typeof node.attrs?.blockStyle === "string" && isBlockStyleId(node.attrs.blockStyle) ? node.attrs.blockStyle : null;
      const styleDef = blockStyleId ? BLOCK_STYLES[blockStyleId] : null;
      return [
        new Paragraph({
          bidirectional: blockDir === "rtl",
          alignment: alignmentFor(node) ?? (styleDef?.align ? ALIGNMENT_MAP[styleDef.align] : (blockDir === "rtl" ? AlignmentType.RIGHT : AlignmentType.LEFT)),
          spacing,
          indent,
          numbering: listRef ? { reference: listRef.reference, level: 0 } : undefined,
          children: convertInline(node.content, blockDir, typography, undefined, {
            fontSizePt: styleDef?.defaultFontSizePt,
            bold: styleDef?.bold,
          }),
        }),
      ];
    }
    case "heading": {
      const blockDir = directionForNode(node, dir);
      const level = node.attrs?.level;
      const heading = headingLevelFor(level);
      const headingStyle = BLOCK_STYLES[`heading-${level}` as keyof typeof BLOCK_STYLES];
      return [
        new Paragraph({
          heading,
          bidirectional: blockDir === "rtl",
          alignment: alignmentFor(node) ?? (blockDir === "rtl" ? AlignmentType.RIGHT : AlignmentType.LEFT),
          spacing: headingSpacingFor(level, node, typography, blockDir),
          children: convertInline(node.content, blockDir, typography, undefined, {
            fontSizePt: headingStyle?.defaultFontSizePt,
            bold: headingStyle?.bold,
          }),
        }),
      ];
    }
    case "blockquote": {
      // Border and bidi follow each child's resolved direction, not only
      // the document-level dir — mixed RTL/LTR quotes export correctly.
      const out: Paragraph[] = [];
      (node.content ?? []).forEach((child) => {
        if (child.type === "paragraph") {
          const blockDir = directionForNode(child, dir);
          // Batch 16A correction — line-height/before/after now come from
          // the shared resolver (explicit attr > typography default),
          // same as ordinary paragraphs. BLOCKQUOTE_INDENT is kept as-is
          // (the quote's own established visual indent, distinct from the
          // new user-configurable indentStartMm/indentEndMm concept) —
          // preserving existing quote styling exactly.
          const { spacing: quoteSpacing } = resolveParagraphSpacingAndIndent(child, typography, blockDir);
          out.push(
            new Paragraph({
              bidirectional: blockDir === "rtl",
              alignment: alignmentFor(child),
              indent: { start: BLOCKQUOTE_INDENT },
              spacing: quoteSpacing,
              border: {
                [blockDir === "rtl" ? "right" : "left"]: {
                  style: BorderStyle.SINGLE,
                  size: 12,
                  color: BLOCKQUOTE_BORDER_COLOR,
                },
              },
              shading: { fill: BLOCKQUOTE_SHADING_FILL },
              children: convertInline(child.content, blockDir, typography, {
                forceItalic: true,
                size: BLOCKQUOTE_FONT_SIZE_HALF_POINTS,
              }),
            })
          );
        } else {
          out.push(...convertNode(child, dir, ctx, typography));
        }
      });
      return out;
    }
    case "bulletList": {
      const reference = registerList(ctx, "bullet");
      const out: Paragraph[] = [];
      (node.content ?? []).forEach((item) => {
        out.push(...convertListItem(item, dir, ctx, reference, 0, typography));
      });
      return out;
    }
    case "orderedList": {
      const reference = registerList(ctx, "ordered");
      const out: Paragraph[] = [];
      (node.content ?? []).forEach((item) => {
        out.push(...convertListItem(item, dir, ctx, reference, 0, typography));
      });
      return out;
    }
    case "image": {
      const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
      const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/i.exec(src);
      if (!match || typeof globalThis.atob !== "function") return [];
      const binary = globalThis.atob(match[2]);
      const data = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const width = Math.max(80, Math.min(720, Number(node.attrs?.width) || 480));
      const height = Math.max(1, Math.round(Number(node.attrs?.height) || width * 0.667));
      const imageAlignment = parseImageAlignment(node.attrs?.alignment);
      const floats = imageFloatsBesideText(parseImageWrapMode(node.attrs?.wrapMode), imageAlignment);
      const alignment = imageAlignment === "left" ? AlignmentType.LEFT : imageAlignment === "right" ? AlignmentType.RIGHT : AlignmentType.CENTER;
      return [new Paragraph({
        alignment,
        children: [new ImageRun({
          type: match[1].toLowerCase() === "jpeg" ? "jpg" : "png",
          data,
          transformation: { width, height },
          altText: { title: typeof node.attrs?.title === "string" ? node.attrs.title : "", description: typeof node.attrs?.alt === "string" ? node.attrs.alt : "", name: typeof node.attrs?.alt === "string" ? node.attrs.alt : "Image" },
          ...(floats && imageAlignment !== "center" ? { floating: imageWrapFloating(imageAlignment) } : {}),
        })],
      })];
    }
    case "pageBreak":
      return [new Paragraph({ children: [new PageBreak()] })];
    case "sectionBreak":
      return [];
    default: {
      // Unknown/unsupported node type (tables, images — out of v1 scope
      // per the spec) — walk children defensively rather than throwing,
      // so an unexpected node doesn't fail the whole export.
      const out: Paragraph[] = [];
      (node.content ?? []).forEach((child) => out.push(...convertNode(child, dir, ctx, typography)));
      return out;
    }
  }
}

// v1.2 Phase 2A: `depth` (default 0, unchanged for existing flat lists)
// tracks nesting level. A nested bulletList/orderedList found inside a
// listItem's content — previously fell through to convertNode's default
// case and flattened to the SAME level with a brand-new, unrelated
// numbering reference — now correctly adds a new level to the PARENT
// list's own reference and recurses at depth+1, so it visually nests
// under its parent with proper indent, supporting mixed bullet/numbered
// nesting too.
function convertListItem(item: DocNode, dir: Direction, ctx: NumberingContext, reference: string, depth: number, typography: DocumentStudioSettings["typography"]): Paragraph[] {
  const out: Paragraph[] = [];
  (item.content ?? []).forEach((child, i) => {
    if (i === 0 && child.type === "paragraph") {
      const blockDir = directionForNode(child, dir);
      // Batch 16A correction — list-item paragraphs previously used the
      // hardcoded PARAGRAPH_SPACING unconditionally, silently ignoring
      // both an explicit per-block lineHeight the editor can genuinely
      // set on a list-item paragraph, and the document-wide typography
      // defaults. Only spacing/line-height come from the shared
      // resolver — the numbering indent stays list-numbering's own
      // (untouched), matching "preserve existing list numbering styling."
      const { spacing } = resolveParagraphSpacingAndIndent(child, typography, blockDir);
      out.push(
        new Paragraph({
          bidirectional: blockDir === "rtl",
          numbering: { reference, level: depth },
          spacing,
          children: convertInline(child.content, blockDir, typography),
        })
      );
    } else if (child.type === "bulletList" || child.type === "orderedList") {
      const nestedKind = child.type === "bulletList" ? "bullet" : "ordered";
      const nestedDepth = depth + 1;
      ensureLevel(ctx, reference, nestedDepth, nestedKind);
      (child.content ?? []).forEach((nestedItem) => {
        out.push(...convertListItem(nestedItem, dir, ctx, reference, nestedDepth, typography));
      });
    } else {
      // Any other extra content inside a list item (e.g. a second
      // paragraph that isn't a nested list) — out of v1 scope, same as
      // before; walk without a numbering reference rather than
      // silently dropping it.
      out.push(...convertNode(child, dir, ctx, typography));
    }
  });
  return out;
}

/** Maps a real TipTap table structure to a real DOCX table; v2.1 deliberately
 * omits merged cells, nested tables, and advanced sizing UI. */
function convertDocxTable(node: DocNode, dir: Direction, ctx: NumberingContext, typography: DocumentStudioSettings["typography"]): Table {
  const rows = (node.content ?? []).filter((row) => row.type === "tableRow").map((row, rowIndex) => {
    const cells = (row.content ?? []).filter((cell) => cell.type === "tableCell" || cell.type === "tableHeader").map((cell) => {
      const header = cell.type === "tableHeader";
      const children: Paragraph[] = [];
      for (const child of cell.content ?? []) {
        if (child.type === "paragraph") {
          const blockDir = directionForNode(child, dir);
          const { spacing, indent } = resolveParagraphSpacingAndIndent(child, typography, blockDir);
          children.push(new Paragraph({
            bidirectional: blockDir === "rtl",
            alignment: alignmentFor(child) ?? (blockDir === "rtl" ? AlignmentType.RIGHT : AlignmentType.LEFT),
            spacing,
            indent,
            children: convertInline(child.content, blockDir, typography, undefined, { bold: header }),
          }));
        } else {
          children.push(...convertNode(child, dir, ctx, typography));
        }
      }
      if (children.length === 0) children.push(new Paragraph({ children: [] }));
      return new TableCell({
        children,
        shading: header ? { fill: "EAF2EB" } : undefined,
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
      });
    });
    return new TableRow({ children: cells, tableHeader: rowIndex === 0 && row.content?.every((cell) => cell.type === "tableHeader") });
  });
  return new Table({
    rows,
    width: { size: 100, type: WidthType.PERCENTAGE },
    visuallyRightToLeft: dir === "rtl",
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: "789080" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "789080" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "789080" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "789080" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "789080" },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "789080" },
    },
  });
}

// v1.3 Phase — derives a document title from the DocNode itself (the
// first H1 heading's plain text), falling back to "Qalam Works" if none
// exists. No new parameter added to createDocxDocument's signature — the
// title comes entirely from data already present in `doc`, so no other
// file needs to change to supply it.
// v1.4 (2026-08-09) — fixes a documented limitation from v1.3: title
// detection only checked doc.content[0], so a document starting with a
// plain paragraph (or anything other than an H1) always fell back to
// "Qalam Works" even when a real H1 existed further down. Now searches
// the entire top-level node list and uses the FIRST H1 found anywhere,
// preserving the same "Qalam Works" fallback when none exists at all.
/**
 * Sync, pure mapping from a TipTap-shaped DocNode to a docx.Document.
 * No I/O — safe to call directly in tests and assert on the result.
 */
/** Resolves an effective DOCX font family through fontRegistry for header/footer text. */
function resolveHFFont(text: string, docDir: Direction, typography: DocumentStudioSettings["typography"]): string {
  const isLatin = isPureLatinText(text);
  if (isLatin) return resolveEditorFontFamily(getFontById(typography.defaultLtrFontId).editorFamily, "ltr").docxFamily;
  return resolveEditorFontFamily(getFontById(typography.defaultRtlFontId).editorFamily, docDir).docxFamily;
}

/** Builds the DOCX footer paragraph supporting footerText + pageNumbers together. */
function buildDocxFooterParagraph(settings: DocumentStudioSettings, dir: Direction): Paragraph {
  const { footerText, pageNumbers } = settings.headerFooter;
  const hasText = footerText.trim().length > 0;
  const hasNumbers = pageNumbers !== "none";
  const font = resolveHFFont(footerText || "x", dir, settings.typography);
  const HF_PT = 9;
  const SZ = ptToHalfPoints(HF_PT);
  const latinFactor = resolveSingleLineLatinFactor(settings.typography.preferences, dir);
  const compressPageField = settings.page.pageNumberStyle !== "urdu";
  const pageFieldSize = docxHalfPointsForRun(HF_PT, latinFactor, compressPageField);

  if (!hasText && !hasNumbers) {
    return new Paragraph({ children: [new TextRun({ text: "", font, size: SZ, sizeComplexScript: SZ })] });
  }
  const footerRuns = hasText
    ? buildDocxCompressedTextRuns(footerText, {
        authoredPt: HF_PT,
        latinFactor,
        dir,
        typography: settings.typography,
      })
    : [];
  if (hasText && !hasNumbers) {
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: !isPureLatinText(footerText) && dir === "rtl",
      children: footerRuns,
    });
  }
  // Footers with page numbers use tab layout: text at start side, number at end side.
  const pageRunFont = docxFontSlots(resolveHFFont(compressPageField ? "1" : "۱", dir, settings.typography));
  const pageRun =
    pageNumbers === "current"
      ? new TextRun({ children: [PageNumber.CURRENT], font: pageRunFont, size: pageFieldSize, sizeComplexScript: pageFieldSize })
      : new TextRun({ children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], font: pageRunFont, size: pageFieldSize, sizeComplexScript: pageFieldSize });

  if (!hasText) {
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [pageRun],
    });
  }
  // Text + numbers: text flush start, number flush end via tab stop.
  return new Paragraph({
    bidirectional: !isPureLatinText(footerText) && dir === "rtl",
    tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
    children: [
      ...footerRuns,
      new TextRun({ text: "\t", font, size: SZ, sizeComplexScript: SZ }),
      pageRun,
    ],
  });
}

export interface DocxMasterOptions {
  masterPages?: DocumentMasterPages;
  masterStories?: DocumentMasterStories;
}

function buildMasterSingleLineDocxParagraph(
  frame: MasterFrame,
  dir: Direction,
  settings: DocumentStudioSettings,
  defaultNumberScript: PageNumberScript = dir === "rtl" ? "urdu" : "english",
): Paragraph {
  const frameDir: Direction = frame.dir ?? dir;
  const baseFontSizePt = frame.typography?.bodyFontSizePt ?? 10;
  const baseColor = hexToDocxColor(frame.textColor);
  const alignment =
    frame.textAlign === "left"
      ? AlignmentType.LEFT
      : frame.textAlign === "right"
        ? AlignmentType.RIGHT
        : frame.textAlign === "justify" || frame.textAlign === "justify-all"
          ? AlignmentType.BOTH
          : AlignmentType.CENTER;
  const bidirectional = frameDir === "rtl" && !isPureLatinText(frame.text.replaceAll(PAGE_NUMBER_TOKEN, "").replaceAll(TOTAL_PAGES_TOKEN, ""));
  const baseTypo = frame.typography ?? settings.typography;
  const effectivePrefs = frame.typography?.preferences ?? settings.typography.preferences;
  const latinFactor = resolveSingleLineLatinFactor(effectivePrefs, frameDir);
  const compressPageField = shouldCompressPageNumberField(
    settings.page.pageNumberStyle,
    frame.pageNumberScript,
    defaultNumberScript,
  );
  const fallbackFont = docxFontSlots(resolveHFFont(frame.text, frameDir, baseTypo));

  const normalizedRuns = normalizeSingleLineRuns(frame.text, frame.textRuns);
  const children: ParagraphChild[] = [];
  for (const run of normalizedRuns) {
    const fmt = run.format;
    const explicitRunFontFamily = fmt?.fontId
      ? resolveEditorFontFamily(getFontById(fmt.fontId).editorFamily, frameDir).docxFamily
      : undefined;
    const authoredPt = fmt?.fontSizePt ?? baseFontSizePt;
    const runColor = hexToDocxColor(fmt?.color) ?? baseColor;
    const fieldSize = docxHalfPointsForRun(authoredPt, latinFactor, compressPageField);
    const fieldFont = docxFontSlots(
      explicitRunFontFamily ?? resolveHFFont(compressPageField ? "1" : "۱", frameDir, baseTypo),
    );
    const sharedDecor = {
      ...(runColor ? { color: runColor } : {}),
      ...(fmt?.bold ? { bold: true, boldComplexScript: true } : {}),
      ...(fmt?.italic ? { italics: true, italicsComplexScript: true } : {}),
      ...(fmt?.underline ? { underline: { type: UnderlineType.SINGLE } } : {}),
    };
    const tokens = run.text.split(/(\{\{PAGE\}\}|\{\{PAGES\}\})/g).filter((part) => part.length > 0);
    for (const part of tokens) {
      if (part === PAGE_NUMBER_TOKEN) {
        children.push(
          new TextRun({
            children: [PageNumber.CURRENT],
            font: fieldFont,
            size: fieldSize,
            sizeComplexScript: fieldSize,
            ...sharedDecor,
          }),
        );
      } else if (part === TOTAL_PAGES_TOKEN) {
        children.push(
          new TextRun({
            children: [PageNumber.TOTAL_PAGES],
            font: fieldFont,
            size: fieldSize,
            sizeComplexScript: fieldSize,
            ...sharedDecor,
          }),
        );
      } else {
        children.push(
          ...buildDocxCompressedTextRuns(part, {
            authoredPt,
            latinFactor,
            dir: frameDir,
            typography: baseTypo,
            explicitFontFamily: explicitRunFontFamily,
            color: runColor,
            bold: fmt?.bold,
            italics: fmt?.italic,
            underline: fmt?.underline,
          }),
        );
      }
    }
  }

  return new Paragraph({
    alignment,
    bidirectional,
    children: children.length
      ? children
      : [new TextRun({ text: "", font: fallbackFont, size: ptToHalfPoints(baseFontSizePt), sizeComplexScript: ptToHalfPoints(baseFontSizePt) })],
  });
}

function masterZoneParagraphs(
  masterPages: DocumentMasterPages,
  side: MasterPageSide,
  zone: "header" | "footer",
  midYmm: number,
  dir: Direction,
  settings: DocumentStudioSettings,
): Paragraph[] {
  if (isMasterSideDeleted(masterPages, side)) return [];
  const matches = masterPages[side].frames
    .filter((frame) => {
      if (!isSingleLineMasterTextBox(frame) || !frame.text.trim()) return false;
      return zone === "header" ? frame.yMm < midYmm : frame.yMm >= midYmm;
    })
    .sort((a, b) => a.yMm - b.yMm || a.xMm - b.xMm);
  return matches.map((frame) =>
    buildMasterSingleLineDocxParagraph(frame, dir, settings, masterPages.defaultNumberScript),
  );
}

export function createDocxDocument(
  doc: DocNode,
  dir: Direction,
  settings: DocumentStudioSettings = defaultDocumentSettings(),
  masterOptions?: DocxMasterOptions,
): Document {
  const ctx: NumberingContext = { configs: [], counter: 0 };
  type DocxChild = Paragraph | Table;
  type SectionChunk = { children: DocxChild[]; breakType?: "nextPage" | "continuous" };
  const chunks: SectionChunk[] = [{ children: [] }];

  (doc.content ?? []).forEach((node) => {
    if (node.type === "sectionBreak") {
      const type = node.attrs?.type === "continuous" ? "continuous" : "nextPage";
      chunks[chunks.length - 1].breakType = type;
      chunks.push({ children: [] });
      return;
    }
    const hasStructuredRows = node.type === "table" && (node.content ?? []).some((row) => row.type === "tableRow" && (row.content ?? []).some((cell) => cell.type === "tableCell" || cell.type === "tableHeader"));
    if (hasStructuredRows) chunks[chunks.length - 1].children.push(convertDocxTable(node, dir, ctx, settings.typography));
    else chunks[chunks.length - 1].children.push(...convertNode(node, dir, ctx, settings.typography));
  });

  const title = deriveDocumentTitle(doc);
  const doubleSided = settings.page.doubleSided === true;
  const masterPages = masterOptions?.masterPages;
  const masterStories = masterOptions?.masterStories;

  // Non-destructive Master Multi-Line Story export: append active non-empty
  // Master Multi-Line shared Stories so text typed in the default or custom
  // Master Writing Frames is fully preserved in exported DOCX files.
  if (masterPages && masterStories) {
    const activeSides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
    const emittedFrameIds = new Set<string>();
    for (const side of activeSides) {
      if (isMasterSideDeleted(masterPages, side)) continue;
      for (const frame of masterPages[side].frames) {
        if (!isMultiLineMasterTextBox(frame) || emittedFrameIds.has(frame.id)) continue;
        emittedFrameIds.add(frame.id);
        const story = masterStories.masterBoxStories[frame.id];
        const storyText = getMasterBoxStoryText(masterStories, frame.id);
        if (!storyText.length) continue;
        const frameDir: Direction = frame.dir ?? dir;
        const frameTypo = frame.typography ?? story?.typography ?? settings.typography;
        const authoredPt = frameTypo.bodyFontSizePt ?? 12;
        const fontSizeHalfPt = ptToHalfPoints(authoredPt);
        const effectivePrefs = frame.typography?.preferences ?? story?.typography?.preferences ?? settings.typography.preferences;
        const latinFactor = resolveSingleLineLatinFactor(effectivePrefs, frameDir);
        const color = hexToDocxColor(frame.textColor ?? story?.textColor);
        const mapAlign = (value?: string) =>
          value === "left"
            ? AlignmentType.LEFT
            : value === "center"
              ? AlignmentType.CENTER
              : value === "justify" || value === "justify-all"
                ? AlignmentType.BOTH
                : value === "right"
                  ? AlignmentType.RIGHT
                  : frameDir === "rtl"
                    ? AlignmentType.RIGHT
                    : AlignmentType.LEFT;
        const lines = storyText.split("\n");
        lines.forEach((line, lineIndex) => {
          const paraAlign = story?.paragraphs[lineIndex]?.align ?? frame.textAlign;
          const alignment = mapAlign(paraAlign);
          const lineRuns = line.length > 0
            ? buildDocxCompressedTextRuns(line, {
                authoredPt,
                latinFactor,
                dir: frameDir,
                typography: frameTypo,
                color,
              })
            : [
                new TextRun({
                  text: "",
                  font: docxFontSlots(resolveHFFont("", frameDir, frameTypo)),
                  size: fontSizeHalfPt,
                  sizeComplexScript: fontSizeHalfPt,
                  ...(color ? { color } : {}),
                }),
              ];
          chunks[chunks.length - 1].children.push(
            new Paragraph({
              alignment,
              bidirectional: frameDir === "rtl" && !isPureLatinText(line),
              children: lineRuns,
            }),
          );
        });
      }
    }
  }
  const useMasterHeaderFooter = hasActiveMasterSingleLineContent(masterPages, doubleSided);
  const pageLayoutForZones = resolvePageLayout({
    size: settings.page.size,
    orientation: settings.page.orientation,
    marginPreset: settings.page.margins.preset,
    customMargins: settings.page.margins,
    customSizeMm: settings.page.customSizeMm,
  });
  const midYmm = pageLayoutForZones.heightMm / 2;

  const masterHeaders = (() => {
    if (!useMasterHeaderFooter || !masterPages) return undefined;
    if (!doubleSided) {
      const p = masterZoneParagraphs(masterPages, "single", "header", midYmm, dir, settings);
      return p.length ? { default: new Header({ children: p }) } : undefined;
    }
    const oddP = masterZoneParagraphs(masterPages, "left", "header", midYmm, dir, settings);
    const evenP = masterZoneParagraphs(masterPages, "right", "header", midYmm, dir, settings);
    if (!oddP.length && !evenP.length) return undefined;
    return {
      default: new Header({ children: oddP.length ? oddP : [new Paragraph({ children: [] })] }),
      even: new Header({ children: evenP.length ? evenP : [new Paragraph({ children: [] })] }),
    };
  })();

  const masterFooters = (() => {
    if (!useMasterHeaderFooter || !masterPages) return undefined;
    if (!doubleSided) {
      const p = masterZoneParagraphs(masterPages, "single", "footer", midYmm, dir, settings);
      return p.length ? { default: new Footer({ children: p }) } : undefined;
    }
    const oddP = masterZoneParagraphs(masterPages, "left", "footer", midYmm, dir, settings);
    const evenP = masterZoneParagraphs(masterPages, "right", "footer", midYmm, dir, settings);
    if (!oddP.length && !evenP.length) return undefined;
    return {
      default: new Footer({ children: oddP.length ? oddP : [new Paragraph({ children: [] })] }),
      even: new Footer({ children: evenP.length ? evenP : [new Paragraph({ children: [] })] }),
    };
  })();

  return new Document({
    // v1.3 Phase — Professional Polish: document metadata. Subject and
    // Keywords are Qalam Works' own reasonable defaults (not derivable
    // from the DocNode) — Subject describes the export's origin, and
    // Keywords reflects the language direction actually used.
    title,
    creator: "Qalam Works",
    subject: "Document exported from Qalam Works Qalam Page: Urdu Editor",
    keywords: dir === "rtl" ? "Urdu, Arabic, Persian, RTL" : "English, LTR",
    evenAndOddHeaderAndFooters: Boolean(useMasterHeaderFooter && doubleSided),
    numbering: ctx.configs.length > 0 ? { config: ctx.configs } : undefined,
    sections: chunks.map((chunk) => ({
        properties: {
          type: chunk.breakType === "continuous" ? SectionType.CONTINUOUS : chunk.breakType === "nextPage" ? SectionType.NEXT_PAGE : undefined,
          page: (() => {
            const layout = resolvePageLayout({
              size: settings.page.size,
              orientation: settings.page.orientation,
              marginPreset: settings.page.margins.preset,
              customMargins: settings.page.margins,
              customSizeMm: settings.page.customSizeMm,
            });
            return {
              size: {
                // Batch 16B — docx.js's own PageSize internally swaps
                // width/height based on `orientation` (verified in its
                // source: width uses height's value when orientation is
                // landscape, and vice versa). Passing already-swapped
                // dimensions here would double-swap. Always pass PORTRAIT
                // base dimensions and let the library's real API do the
                // swap for w:orient.
                width: mmToTwips(resolvePageDimensions(layout.size, "portrait").widthMm),
                height: mmToTwips(resolvePageDimensions(layout.size, "portrait").heightMm),
                orientation: layout.orientation === "landscape" ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
              },
              ...(() => {
                const start = settings.page.firstPageNumber && settings.page.firstPageNumber > 1 ? settings.page.firstPageNumber : undefined;
                const formatType =
                  settings.page.pageNumberStyle === "roman-lower"
                    ? NumberFormat.LOWER_ROMAN
                    : settings.page.pageNumberStyle === "roman-upper"
                      ? NumberFormat.UPPER_ROMAN
                      : settings.page.pageNumberStyle
                        ? NumberFormat.DECIMAL
                        : undefined;
                if (start === undefined && formatType === undefined) return {};
                return {
                  pageNumbers: {
                    ...(start !== undefined ? { start } : {}),
                    ...(formatType !== undefined ? { formatType } : {}),
                  },
                };
              })(),
              margin: (() => {
                const physical = resolvePhysicalMargins(layout.margins, dir);
                return {
                  top: mmToTwips(layout.margins.topMm),
                  bottom: mmToTwips(layout.margins.bottomMm),
                  left: mmToTwips(physical.leftMm),
                  right: mmToTwips(physical.rightMm),
                };
              })(),
            };
          })(),
        },
        headers: useMasterHeaderFooter
          ? masterHeaders
          : settings.headerFooter.headerEnabled
          ? (() => {
              const headerText =
                settings.headerFooter.headerMode === "custom" && settings.headerFooter.headerText
                  ? settings.headerFooter.headerText
                  : title;
              const headerLatinFactor = resolveSingleLineLatinFactor(settings.typography.preferences, dir);
              const headerRuns = headerText.length > 0
                ? buildDocxCompressedTextRuns(headerText, {
                    authoredPt: 9,
                    latinFactor: headerLatinFactor,
                    dir,
                    typography: settings.typography,
                  })
                : [new TextRun({ text: "", font: docxFontSlots(resolveHFFont("", dir, settings.typography)), size: 18, sizeComplexScript: 18 })];
              return {
                default: new Header({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      bidirectional: !isPureLatinText(headerText) && dir === "rtl",
                      children: headerRuns,
                    }),
                  ],
                }),
              };
            })()
          : undefined,
        footers: useMasterHeaderFooter
          ? masterFooters
          : settings.headerFooter.footerEnabled
          ? {
              default: new Footer({
                children: [buildDocxFooterParagraph(settings, dir)],
              }),
            }
          : undefined,
        children: chunk.children,
      })),
  });
}

/**
 * Async — the only step that actually touches Packer/ZIP generation.
 * Kept thin on purpose so it needs no dedicated tests beyond "does this
 * resolve to a Blob"; the real mapping coverage lives in
 * createDocxDocument's tests.
 */
export async function buildDocxBlob(
  doc: DocNode,
  dir: Direction,
  settings?: DocumentStudioSettings,
  masterOptions?: DocxMasterOptions,
): Promise<Blob> {
  return Packer.toBlob(createDocxDocument(doc, dir, settings ?? defaultDocumentSettings(), masterOptions));
}
