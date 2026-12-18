import { STUDIO_FONTS, type FontId } from "./fontRegistry";
import { normalizeSafeHex } from "./studioColors";
import { normalizeSingleLineText } from "./singleLineFrame";
import { PAGE_NUMBER_TOKEN, TOTAL_PAGES_TOKEN, type PageNumberScript } from "./masterPages";
import type { PageNumberStyle } from "./documentSettings";
import { parseTypographicPreferences, type TypographicPreferences } from "./typographicPreferences";

export const MASTER_PAGE_NUMBER_PLACEHOLDER = "#";

export interface FrameCharacterFormat {
  fontId?: FontId;
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
}

export interface FrameTextRun {
  text: string;
  format?: FrameCharacterFormat;
}

export interface InlineFormatPatch {
  fontId?: FontId;
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  toggleBold?: boolean;
  toggleItalic?: boolean;
  toggleUnderline?: boolean;
}

export interface SingleLineAtom {
  token: string;
  displayChar: string;
  isPageField: boolean;
  isTotalPagesField: boolean;
  format?: FrameCharacterFormat;
}

export interface SingleLineVisualRun {
  text: string;
  format?: FrameCharacterFormat;
  isPageField: boolean;
  isTotalPagesField: boolean;
}

export interface SingleLineExpandedVisualRun extends SingleLineVisualRun {
  isLatinCompressed: boolean;
}

/**
 * Resolves Qalam Page's existing Latin/ASCII-digit typographic font-size
 * compression factor (`TypographicPreferences.reduceLatinFontsize`, default 18%
 * -> 0.82 in RTL; 1.0 in LTR or when disabled/legacy).
 */
export function resolveSingleLineLatinFactor(
  preferences?: TypographicPreferences,
  dir: "rtl" | "ltr" = "rtl",
): number {
  if (dir === "ltr") return 1;
  const parsed = parseTypographicPreferences(preferences);
  if (parsed.reduceLatinFontsize <= 0) return 1;
  return Number((1 - parsed.reduceLatinFontsize / 100).toFixed(4));
}

/**
 * Page-number fields using Latin/ASCII digits (`1 2 3`, `i ii iii`, `I II III`)
 * receive the same default Latin font-size compression as ordinary English text.
 * Urdu numeral page numbers (`۱ ۲ ۳`) are Arabic/Urdu script and are never compressed.
 */
export function shouldCompressPageNumberField(
  pageNumberStyle: PageNumberStyle | undefined,
  frameScript: PageNumberScript | undefined,
  defaultScript: PageNumberScript = "urdu",
): boolean {
  const effectiveStyle: PageNumberStyle =
    pageNumberStyle ?? ((frameScript ?? defaultScript) === "urdu" ? "urdu" : "decimal");
  return effectiveStyle !== "urdu";
}

/**
 * Splits a Single-Line text run into Latin/ASCII-digit vs Urdu/Arabic segments,
 * reusing the exact script rule from `typographicPaint.ts` & `LatinScriptRuns.ts`:
 * - Latin letter runs (plus Latin-continuation punctuation/digits, stopping at Arabic)
 * - Standalone ASCII digits `[0-9]+`
 * Never matches Arabic/Urdu letters or Urdu digits (`۰-۹`).
 */
export function splitLatinCompressionSegments(
  text: string,
): Array<{ text: string; isLatin: boolean }> {
  if (!text) return [];
  const latin = new Array<boolean>(text.length).fill(false);
  for (let i = 0; i < text.length; i += 1) {
    if (/\p{Script=Latin}/u.test(text[i])) {
      latin[i] = true;
      for (
        let j = i + 1;
        j < text.length &&
        /[\p{Script=Latin}\p{N}\s.,:;!?'"()/_+%=@#&-]/u.test(text[j]) &&
        !/\p{Script_Extensions=Arabic}/u.test(text[j]);
        j += 1
      ) {
        latin[j] = true;
      }
    }
  }
  for (let i = 0; i < text.length; i += 1) {
    if (/[0-9]/.test(text[i])) latin[i] = true;
  }
  // Keep trailing whitespace before Urdu/Arabic outside the compressed Latin span.
  for (let i = text.length - 1; i >= 0; i -= 1) {
    if (latin[i] && /\s/.test(text[i]) && (i === text.length - 1 || !latin[i + 1])) {
      latin[i] = false;
    }
  }
  const out: Array<{ text: string; isLatin: boolean }> = [];
  let start = 0;
  for (let i = 1; i <= text.length; i += 1) {
    if (i === text.length || latin[i] !== latin[start]) {
      out.push({ text: text.slice(start, i), isLatin: latin[start] });
      start = i;
    }
  }
  return out;
}

export function effectiveCompressedFontSizePt(
  authoredPt: number,
  latinFactor: number,
  compressed: boolean,
): number {
  if (!compressed || !(latinFactor > 0 && latinFactor < 1)) return authoredPt;
  return Number((authoredPt * latinFactor).toFixed(4));
}

export function expandVisualRunsWithLatinCompression(
  runs: readonly SingleLineVisualRun[],
  options: { latinFactor: number; compressPageField: boolean },
): SingleLineExpandedVisualRun[] {
  const active = options.latinFactor > 0 && options.latinFactor < 1;
  const expanded: SingleLineExpandedVisualRun[] = [];
  for (const run of runs) {
    if (!active) {
      expanded.push({ ...run, isLatinCompressed: false });
      continue;
    }
    if (run.isPageField || run.isTotalPagesField) {
      expanded.push({ ...run, isLatinCompressed: options.compressPageField });
      continue;
    }
    for (const seg of splitLatinCompressionSegments(run.text)) {
      expanded.push({
        text: seg.text,
        format: run.format,
        isPageField: false,
        isTotalPagesField: false,
        isLatinCompressed: seg.isLatin,
      });
    }
  }
  return expanded;
}

export interface SingleLineSelectionFormatSummary {
  fontId: FontId | "mixed";
  fontSizePt: number | "mixed";
  color: string | "mixed";
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

const VALID_FONT_IDS = new Set<string>(STUDIO_FONTS.map((f) => f.id));

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function cleanCharacterFormat(fmt?: FrameCharacterFormat | null): FrameCharacterFormat | undefined {
  if (!fmt) return undefined;
  const out: FrameCharacterFormat = {};
  if (fmt.fontId !== undefined && VALID_FONT_IDS.has(fmt.fontId)) out.fontId = fmt.fontId;
  if (typeof fmt.fontSizePt === "number" && Number.isFinite(fmt.fontSizePt) && fmt.fontSizePt >= 4 && fmt.fontSizePt <= 400) {
    out.fontSizePt = Math.round(fmt.fontSizePt * 10) / 10;
  }
  if (fmt.bold === true || fmt.bold === false) out.bold = fmt.bold;
  if (fmt.italic === true || fmt.italic === false) out.italic = fmt.italic;
  if (fmt.underline === true || fmt.underline === false) out.underline = fmt.underline;
  if (fmt.color !== undefined) {
    const safe = normalizeSafeHex(fmt.color);
    if (safe) out.color = safe;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sameCharacterFormat(
  a?: FrameCharacterFormat,
  b?: FrameCharacterFormat,
): boolean {
  return (
    (a?.fontId ?? undefined) === (b?.fontId ?? undefined) &&
    (a?.fontSizePt ?? undefined) === (b?.fontSizePt ?? undefined) &&
    (a?.bold ?? undefined) === (b?.bold ?? undefined) &&
    (a?.italic ?? undefined) === (b?.italic ?? undefined) &&
    (a?.underline ?? undefined) === (b?.underline ?? undefined) &&
    (a?.color ?? undefined) === (b?.color ?? undefined)
  );
}

export function isValidFrameCharacterFormat(value: unknown): value is FrameCharacterFormat {
  if (!isRecord(value)) return false;
  if (value.fontId !== undefined && (typeof value.fontId !== "string" || !VALID_FONT_IDS.has(value.fontId))) {
    return false;
  }
  if (
    value.fontSizePt !== undefined &&
    (typeof value.fontSizePt !== "number" ||
      !Number.isFinite(value.fontSizePt) ||
      value.fontSizePt < 4 ||
      value.fontSizePt > 400)
  ) {
    return false;
  }
  if (value.bold !== undefined && typeof value.bold !== "boolean") return false;
  if (value.italic !== undefined && typeof value.italic !== "boolean") return false;
  if (value.underline !== undefined && typeof value.underline !== "boolean") return false;
  if (value.color !== undefined && normalizeSafeHex(value.color) === null) return false;
  return true;
}

export function isValidFrameTextRuns(value: unknown): value is FrameTextRun[] {
  if (!Array.isArray(value) || value.length > 2000) return false;
  let totalLen = 0;
  for (const item of value) {
    if (!isRecord(item) || typeof item.text !== "string") return false;
    if (item.format !== undefined && !isValidFrameCharacterFormat(item.format)) return false;
    totalLen += item.text.length;
    if (totalLen > 20000) return false;
  }
  return true;
}

/**
 * Merges adjacent runs with identical formatting and strips empty runs.
 */
export function compactFrameTextRuns(runs: readonly FrameTextRun[]): FrameTextRun[] {
  const out: FrameTextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const format = cleanCharacterFormat(run.format);
    const prev = out[out.length - 1];
    if (prev && sameCharacterFormat(prev.format, format)) {
      prev.text += run.text;
    } else {
      out.push(format ? { text: run.text, format } : { text: run.text });
    }
  }
  return out;
}

/**
 * Returns a clean run array synchronized with `text`. If `runs` is missing or
 * disagrees with `text`, gracefully falls back to a single unformatted run.
 */
export function normalizeSingleLineRuns(
  rawText: string,
  runs?: readonly FrameTextRun[],
): FrameTextRun[] {
  const text = normalizeSingleLineText(rawText);
  if (!text) return [];
  if (runs && runs.length > 0) {
    const joined = runs.map((r) => normalizeSingleLineText(r.text)).join("");
    if (joined === text) {
      return compactFrameTextRuns(
        runs.map((r) => ({
          text: normalizeSingleLineText(r.text),
          format: cleanCharacterFormat(r.format),
        })),
      );
    }
  }
  return [{ text }];
}

/**
 * Splits a Single-Line box into display atoms.
 * When `masterFieldPlaceholder` is true, each `{{PAGE}}` / `{{PAGES}}` token becomes
 * a single atomic `#` display unit carrying its authored character format.
 */
export function tokenizeSingleLineToAtoms(
  rawText: string,
  runs?: readonly FrameTextRun[],
  masterFieldPlaceholder = true,
): SingleLineAtom[] {
  const normalized = normalizeSingleLineRuns(rawText, runs);
  const fullText = normalized.map((r) => r.text).join("");
  if (!fullText) return [];

  // Map every UTF-16 code unit in `fullText` to its run format.
  const formatAt: Array<FrameCharacterFormat | undefined> = new Array(fullText.length);
  let pos = 0;
  for (const run of normalized) {
    for (let i = 0; i < run.text.length; i += 1) {
      formatAt[pos + i] = run.format;
    }
    pos += run.text.length;
  }

  const atoms: SingleLineAtom[] = [];
  let i = 0;
  while (i < fullText.length) {
    if (masterFieldPlaceholder && fullText.startsWith(PAGE_NUMBER_TOKEN, i)) {
      atoms.push({
        token: PAGE_NUMBER_TOKEN,
        displayChar: MASTER_PAGE_NUMBER_PLACEHOLDER,
        isPageField: true,
        isTotalPagesField: false,
        format: formatAt[i],
      });
      i += PAGE_NUMBER_TOKEN.length;
      continue;
    }
    if (masterFieldPlaceholder && fullText.startsWith(TOTAL_PAGES_TOKEN, i)) {
      atoms.push({
        token: TOTAL_PAGES_TOKEN,
        displayChar: MASTER_PAGE_NUMBER_PLACEHOLDER,
        isPageField: false,
        isTotalPagesField: true,
        format: formatAt[i],
      });
      i += TOTAL_PAGES_TOKEN.length;
      continue;
    }
    const ch = fullText[i];
    atoms.push({
      token: ch,
      displayChar: ch,
      isPageField: false,
      isTotalPagesField: false,
      format: formatAt[i],
    });
    i += 1;
  }
  return atoms;
}

export function atomsToCanonical(atoms: readonly SingleLineAtom[]): {
  text: string;
  textRuns?: FrameTextRun[];
} {
  const text = atoms.map((a) => a.token).join("");
  const runs = compactFrameTextRuns(
    atoms.map((a) => (a.format ? { text: a.token, format: a.format } : { text: a.token })),
  );
  const hasAnyFormat = runs.some((r) => r.format !== undefined);
  return hasAnyFormat ? { text, textRuns: runs } : { text };
}

export function buildSingleLineDisplayModel(
  rawText: string,
  runs?: readonly FrameTextRun[],
  masterFieldPlaceholder = true,
): {
  displayText: string;
  atoms: SingleLineAtom[];
  visualRuns: SingleLineVisualRun[];
} {
  const atoms = tokenizeSingleLineToAtoms(rawText, runs, masterFieldPlaceholder);
  const displayText = atoms.map((a) => a.displayChar).join("");
  const visualRuns: SingleLineVisualRun[] = [];
  for (const atom of atoms) {
    const prev = visualRuns[visualRuns.length - 1];
    if (
      prev &&
      prev.isPageField === atom.isPageField &&
      prev.isTotalPagesField === atom.isTotalPagesField &&
      !atom.isPageField &&
      !atom.isTotalPagesField &&
      sameCharacterFormat(prev.format, atom.format)
    ) {
      prev.text += atom.displayChar;
    } else {
      visualRuns.push({
        text: atom.displayChar,
        format: atom.format,
        isPageField: atom.isPageField,
        isTotalPagesField: atom.isTotalPagesField,
      });
    }
  }
  return { displayText, atoms, visualRuns };
}

/**
 * Reconciles a user edit performed on the display string (where `{{PAGE}}` is `#`)
 * back into canonical token text + inline runs, preserving untouched dynamic fields
 * and their authored character formatting.
 */
export function applySingleLineDisplayEdit(
  prevText: string,
  prevRuns: readonly FrameTextRun[] | undefined,
  nextDisplayRaw: string,
  masterFieldPlaceholder = true,
  editRange?: { start: number; end: number },
): { text: string; textRuns?: FrameTextRun[] } {
  const nextDisplay = normalizeSingleLineText(nextDisplayRaw);
  const prevAtoms = tokenizeSingleLineToAtoms(prevText, prevRuns, masterFieldPlaceholder);
  const prevDisplay = prevAtoms.map((a) => a.displayChar).join("");
  if (nextDisplay === prevDisplay) {
    return atomsToCanonical(prevAtoms);
  }

  let prefix = 0;
  const maxPrefix = Math.min(
    prevDisplay.length,
    nextDisplay.length,
    editRange ? Math.max(0, editRange.start) : prevDisplay.length,
  );
  while (prefix < maxPrefix && prevDisplay[prefix] === nextDisplay[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  const maxSuffix = Math.min(
    prevDisplay.length - prefix,
    nextDisplay.length - prefix,
    editRange ? Math.max(0, prevDisplay.length - editRange.end) : prevDisplay.length,
  );
  while (
    suffix < maxSuffix &&
    prevDisplay[prevDisplay.length - 1 - suffix] === nextDisplay[nextDisplay.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const inserted = nextDisplay.slice(prefix, nextDisplay.length - suffix);
  // Inherit format from nearest literal neighbor (avoid leaking special page-number format into newly typed literal text).
  const prevNeighbor = prefix > 0 ? prevAtoms[prefix - 1] : undefined;
  const nextNeighbor = prevAtoms.length - suffix < prevAtoms.length ? prevAtoms[prevAtoms.length - suffix] : undefined;
  const inheritedFormat =
    prevNeighbor && !prevNeighbor.isPageField && !prevNeighbor.isTotalPagesField
      ? prevNeighbor.format
      : nextNeighbor && !nextNeighbor.isPageField && !nextNeighbor.isTotalPagesField
        ? nextNeighbor.format
        : undefined;

  const insertedAtoms: SingleLineAtom[] = [];
  for (let i = 0; i < inserted.length; i += 1) {
    const ch = inserted[i];
    insertedAtoms.push({
      token: ch,
      displayChar: ch,
      isPageField: false,
      isTotalPagesField: false,
      format: inheritedFormat,
    });
  }

  const nextAtoms = [
    ...prevAtoms.slice(0, prefix),
    ...insertedAtoms,
    ...prevAtoms.slice(prevAtoms.length - suffix),
  ];
  return atomsToCanonical(nextAtoms);
}

/**
 * Inserts a real dynamic page-number token (`{{PAGE}}` or `{{PAGES}}`) at display
 * selection `[displayStart, displayEnd)`, returning updated canonical text, runs,
 * and next display caret immediately after the inserted `#` placeholder.
 */
export function insertPageNumberTokenInSingleLine(
  prevText: string,
  prevRuns: readonly FrameTextRun[] | undefined,
  displayStart: number,
  displayEnd: number,
  token: string = PAGE_NUMBER_TOKEN,
  masterFieldPlaceholder = true,
): { text: string; textRuns?: FrameTextRun[]; nextDisplayCaret: number } {
  const prevAtoms = tokenizeSingleLineToAtoms(prevText, prevRuns, masterFieldPlaceholder);
  const start = Math.max(0, Math.min(displayStart, prevAtoms.length));
  const end = Math.max(start, Math.min(displayEnd, prevAtoms.length));
  const inheritedFormat =
    (start < prevAtoms.length && end > start ? prevAtoms[start]?.format : undefined) ??
    (start > 0 ? prevAtoms[start - 1]?.format : undefined);

  const insertedAtom: SingleLineAtom = {
    token,
    displayChar: MASTER_PAGE_NUMBER_PLACEHOLDER,
    isPageField: token === PAGE_NUMBER_TOKEN,
    isTotalPagesField: token === TOTAL_PAGES_TOKEN,
    format: inheritedFormat,
  };
  const nextAtoms = [
    ...prevAtoms.slice(0, start),
    insertedAtom,
    ...prevAtoms.slice(end),
  ];
  const canonical = atomsToCanonical(nextAtoms);
  return {
    ...canonical,
    nextDisplayCaret: start + 1,
  };
}

/**
 * Applies inline character formatting ONLY to display range `[displayStart, displayEnd)`
 * without mutating unselected characters or whole-box defaults.
 */
export function applySingleLineSelectionFormat(
  rawText: string,
  runs: readonly FrameTextRun[] | undefined,
  displayStart: number,
  displayEnd: number,
  patch: InlineFormatPatch,
  baseFormat: { fontId: FontId; fontSizePt: number; color: string },
  masterFieldPlaceholder = true,
): { text: string; textRuns?: FrameTextRun[] } {
  const atoms = tokenizeSingleLineToAtoms(rawText, runs, masterFieldPlaceholder);
  const start = Math.max(0, Math.min(displayStart, atoms.length));
  const end = Math.max(start, Math.min(displayEnd, atoms.length));
  if (end <= start) return atomsToCanonical(atoms);

  const selected = atoms.slice(start, end);
  const allBold = selected.every((a) => a.format?.bold === true);
  const allItalic = selected.every((a) => a.format?.italic === true);
  const allUnderline = selected.every((a) => a.format?.underline === true);

  const nextAtoms = atoms.map((atom, index) => {
    if (index < start || index >= end) return atom;
    const nextFmt: FrameCharacterFormat = { ...(atom.format ?? {}) };
    if (patch.fontId !== undefined) {
      if (patch.fontId === baseFormat.fontId) delete nextFmt.fontId;
      else nextFmt.fontId = patch.fontId;
    }
    if (patch.fontSizePt !== undefined) {
      if (Math.abs(patch.fontSizePt - baseFormat.fontSizePt) < 1e-6) delete nextFmt.fontSizePt;
      else nextFmt.fontSizePt = patch.fontSizePt;
    }
    if (patch.color !== undefined) {
      const safe = normalizeSafeHex(patch.color);
      if (safe) {
        if (safe.toLowerCase() === baseFormat.color.toLowerCase()) delete nextFmt.color;
        else nextFmt.color = safe;
      }
    }
    if (patch.bold !== undefined) nextFmt.bold = patch.bold;
    if (patch.toggleBold) nextFmt.bold = !allBold;
    if (patch.italic !== undefined) nextFmt.italic = patch.italic;
    if (patch.toggleItalic) nextFmt.italic = !allItalic;
    if (patch.underline !== undefined) nextFmt.underline = patch.underline;
    if (patch.toggleUnderline) nextFmt.underline = !allUnderline;
    return { ...atom, format: cleanCharacterFormat(nextFmt) };
  });

  return atomsToCanonical(nextAtoms);
}

/**
 * Reads active inline character formatting for the toolbar across `[displayStart, displayEnd)`.
 */
export function readSingleLineSelectionFormat(
  rawText: string,
  runs: readonly FrameTextRun[] | undefined,
  displayStart: number,
  displayEnd: number,
  baseFormat: { fontId: FontId; fontSizePt: number; color: string },
  masterFieldPlaceholder = true,
): SingleLineSelectionFormatSummary {
  const atoms = tokenizeSingleLineToAtoms(rawText, runs, masterFieldPlaceholder);
  if (atoms.length === 0) {
    return {
      fontId: baseFormat.fontId,
      fontSizePt: baseFormat.fontSizePt,
      color: baseFormat.color,
      bold: false,
      italic: false,
      underline: false,
    };
  }
  const start = Math.max(0, Math.min(displayStart, atoms.length));
  const end = Math.max(start, Math.min(displayEnd, atoms.length));
  const sample =
    end > start
      ? atoms.slice(start, end)
      : [atoms[Math.max(0, Math.min(atoms.length - 1, start > 0 ? start - 1 : 0))]];

  const fontIds = new Set(sample.map((a) => a.format?.fontId ?? baseFormat.fontId));
  const sizes = new Set(sample.map((a) => a.format?.fontSizePt ?? baseFormat.fontSizePt));
  const colors = new Set(sample.map((a) => (a.format?.color ?? baseFormat.color).toLowerCase()));

  return {
    fontId: fontIds.size === 1 ? [...fontIds][0] : "mixed",
    fontSizePt: sizes.size === 1 ? [...sizes][0] : "mixed",
    color: colors.size === 1 ? (sample[0].format?.color ?? baseFormat.color) : "mixed",
    bold: sample.every((a) => a.format?.bold === true),
    italic: sample.every((a) => a.format?.italic === true),
    underline: sample.every((a) => a.format?.underline === true),
  };
}

/**
 * Resolves `{{PAGE}}` and `{{PAGES}}` tokens inside a Single-Line box for a normal
 * physical page while preserving every run's exact inline character formatting.
 */
export function resolveSingleLineRunsForPage(
  rawText: string,
  runs: readonly FrameTextRun[] | undefined,
  resolveToken: (token: typeof PAGE_NUMBER_TOKEN | typeof TOTAL_PAGES_TOKEN) => string,
): { text: string; textRuns?: FrameTextRun[] } {
  const normalized = normalizeSingleLineRuns(rawText, runs);
  if (normalized.length === 0) return { text: "" };
  const resolvedRuns: FrameTextRun[] = [];
  for (const run of normalized) {
    const parts = run.text.split(/(\{\{PAGE\}\}|\{\{PAGES\}\})/g).filter((p) => p.length > 0);
    for (const part of parts) {
      const value =
        part === PAGE_NUMBER_TOKEN
          ? resolveToken(PAGE_NUMBER_TOKEN)
          : part === TOTAL_PAGES_TOKEN
            ? resolveToken(TOTAL_PAGES_TOKEN)
            : part;
      resolvedRuns.push(run.format ? { text: value, format: run.format } : { text: value });
    }
  }
  const compacted = compactFrameTextRuns(resolvedRuns);
  const text = compacted.map((r) => r.text).join("");
  const hasAnyFormat = compacted.some((r) => r.format !== undefined);
  return hasAnyFormat ? { text, textRuns: compacted } : { text };
}
