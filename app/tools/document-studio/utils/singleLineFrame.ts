import { blockLeadingPt } from "./autoLeading";
import type { DocumentStudioSettings } from "./documentSettings";
import { editorFontFamilyStack } from "./fontRegistry";

/** Screen chrome already used by text frames: 1px border and 2px padding on each edge. */
export const SINGLE_LINE_BORDER_PX = 1;
export const SINGLE_LINE_PADDING_PX = 2;
/** Subpixel tolerance (~0.19px at 96 DPI) to avoid layout-feedback loops on synced heights. */
export const SINGLE_LINE_HEIGHT_TOLERANCE_MM = 0.05;

const PX_PER_PT = 96 / 72;
const PX_PER_MM = 96 / 25.4;

export type FrameTypography = DocumentStudioSettings["typography"];

/** Collapse any line/paragraph separator into spaces so Single-Line frames remain one logical paragraph. */
export function normalizeSingleLineText(text: string): string {
  return text.replace(/\r\n|[\r\n\u2028\u2029]/g, " ");
}

/** Leading in points for one title-box line, using the frame font's existing Auto or point rule. */
export function singleLineLeadingPt(typography: FrameTypography): number {
  return blockLeadingPt({ type: "paragraph" }, editorFontFamilyStack(typography.defaultRtlFontId), typography, "rtl");
}

/** Outer border-box height in CSS pixels: both borders, both paddings, and one line. */
export function singleLineOuterHeightPx(leadingPt: number): number {
  return SINGLE_LINE_BORDER_PX * 2 + SINGLE_LINE_PADDING_PX * 2 + leadingPt * PX_PER_PT;
}

/** Outer border-box height in millimetres for the frame's current typography. */
export function singleLineOuterHeightMm(typography: FrameTypography): number {
  return singleLineOuterHeightPx(singleLineLeadingPt(typography)) / PX_PER_MM;
}

/**
 * Outer border-box height in CSS pixels for a Single-Line box whose single logical
 * paragraph wraps visually at the user's fixed frame width.
 */
export function singleLineWrappedOuterHeightPx(options: {
  leadingPt: number;
  contentBoxHeightPx: number;
  inkTopOffsetPx?: number | null;
  inkBottomOffsetPx?: number | null;
}): number {
  const minHeight = singleLineOuterHeightPx(options.leadingPt);
  const linePitchPx = options.leadingPt * PX_PER_PT;
  const chromePx = SINGLE_LINE_BORDER_PX * 2 + SINGLE_LINE_PADDING_PX * 2;
  let measured = Math.max(
    minHeight,
    Number.isFinite(options.contentBoxHeightPx) ? options.contentBoxHeightPx : minHeight,
  );
  const innerContentPx = Math.max(0, measured - chromePx);
  const lineCount = linePitchPx > 0 ? Math.max(1, Math.round(innerContentPx / linePitchPx)) : 1;
  const nominalLinesHeight = chromePx + lineCount * linePitchPx;
  if (Math.abs(measured - nominalLinesHeight) <= 1.0) {
    measured = nominalLinesHeight;
  } else {
    measured = Math.max(measured, nominalLinesHeight);
  }
  const { inkTopOffsetPx, inkBottomOffsetPx } = options;
  if (
    typeof inkTopOffsetPx === "number"
    && typeof inkBottomOffsetPx === "number"
    && Number.isFinite(inkTopOffsetPx)
    && Number.isFinite(inkBottomOffsetPx)
    && inkBottomOffsetPx > inkTopOffsetPx
  ) {
    const inkSpanPx = inkBottomOffsetPx - inkTopOffsetPx;
    if (inkSpanPx + SINGLE_LINE_BORDER_PX * 2 + 2 > measured) {
      measured = Math.ceil(inkSpanPx + SINGLE_LINE_BORDER_PX * 2 + 2);
    }
    if (inkBottomOffsetPx > measured - SINGLE_LINE_BORDER_PX) {
      measured += Math.ceil(inkBottomOffsetPx - (measured - SINGLE_LINE_BORDER_PX) + 1);
    }
  }
  return Math.max(minHeight, measured);
}

/** Wrapped outer border-box height in millimetres for the frame's current typography. */
export function singleLineWrappedOuterHeightMm(options: {
  typography: FrameTypography;
  contentBoxHeightPx: number;
  inkTopOffsetPx?: number | null;
  inkBottomOffsetPx?: number | null;
}): number {
  return singleLineWrappedOuterHeightPx({
    leadingPt: singleLineLeadingPt(options.typography),
    contentBoxHeightPx: options.contentBoxHeightPx,
    inkTopOffsetPx: options.inkTopOffsetPx,
    inkBottomOffsetPx: options.inkBottomOffsetPx,
  }) / PX_PER_MM;
}

/** Guard against floating-point noise when syncing auto-calculated heights into frame geometry. */
export function shouldSyncSingleLineHeightMm(currentHMm: number, nextHMm: number): boolean {
  if (!Number.isFinite(nextHMm) || nextHMm <= 0) return false;
  if (!Number.isFinite(currentHMm) || currentHMm <= 0) return true;
  return Math.abs(nextHMm - currentHMm) > SINGLE_LINE_HEIGHT_TOLERANCE_MM;
}

/**
 * Move the fixed vertical padding so the measured ink is centered inside the border.
 * The two padding values stay a pair: what one side gains, the other gives up.
 */
export function centerSingleLinePadding(
  current: { top: number; bottom: number },
  spaceAboveInk: number,
  spaceBelowInk: number,
): { top: number; bottom: number } {
  const error = (spaceBelowInk - spaceAboveInk) / 2;
  let top = current.top + error;
  let bottom = current.bottom - error;
  if (top < 0) {
    bottom += top;
    top = 0;
  }
  if (bottom < 0) {
    top += bottom;
    bottom = 0;
  }
  return { top, bottom };
}
