/** Screen chrome used by Multi-Line text frames (editor-only bottom overset indicator). */
export const MULTI_LINE_OVERSET_TOLERANCE_PX = 1;
export const MULTI_LINE_OVERSET_STRIP_HEIGHT_PX = 3;
export const MULTI_LINE_OVERSET_COLOR = "#DC2626";

/**
 * Determine whether a fixed-size Multi-Line text box has overflowing content
 * beyond its visible client box, with a small subpixel tolerance for font/zoom rounding.
 */
export function isMultiLineTextOverset(options: {
  text: string;
  scrollHeightPx: number;
  clientHeightPx: number;
  tolerancePx?: number;
}): boolean {
  if (!options.text.length) return false;
  if (!Number.isFinite(options.scrollHeightPx) || !Number.isFinite(options.clientHeightPx)) return false;
  if (options.clientHeightPx <= 0) return false;
  const tolerance = options.tolerancePx ?? MULTI_LINE_OVERSET_TOLERANCE_PX;
  return options.scrollHeightPx > options.clientHeightPx + tolerance;
}
