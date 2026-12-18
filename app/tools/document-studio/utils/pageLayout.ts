/** Canonical page geometry for Document Studio editor + PDF + DOCX. */

export type PageSizeId = "a4" | "a5" | "letter";
export type PageOrientation = "portrait" | "landscape";
export type MarginPresetId = "normal" | "narrow" | "wide" | "custom";

export interface PageMarginsMm {
  topMm: number;
  bottomMm: number;
  startMm: number;
  endMm: number;
}

export interface ResolvedPageLayout {
  size: PageSizeId;
  orientation: PageOrientation;
  widthMm: number;
  heightMm: number;
  margins: PageMarginsMm;
  /** Content area width (page width minus start/end margins) */
  contentWidthMm: number;
}

/** ISO / US page sizes in millimetres (portrait). */
const PAGE_SIZE_MM: Record<PageSizeId, { widthMm: number; heightMm: number }> = {
  a4: { widthMm: 210, heightMm: 297 },
  a5: { widthMm: 148, heightMm: 210 },
  letter: { widthMm: 215.9, heightMm: 279.4 },
};

const MARGIN_PRESETS: Record<Exclude<MarginPresetId, "custom">, PageMarginsMm> = {
  normal: { topMm: 25.4, bottomMm: 25.4, startMm: 25.4, endMm: 25.4 },
  narrow: { topMm: 12.7, bottomMm: 12.7, startMm: 12.7, endMm: 12.7 },
  wide: { topMm: 25.4, bottomMm: 25.4, startMm: 50.8, endMm: 50.8 },
};

export const MARGIN_MIN_MM = 5;
export const MARGIN_MAX_MM = 50;
/** InPage 2009 new-document default margin (0.5 inch = 12.7 mm) for Left, Right, Top, Bottom. */
export const INPAGE_DEFAULT_MARGIN_MM = 12.7;
/** InPage internal layout unit precision (1/2000 pt, matching utils/inpage/parseInPage.ts). */
export const INPAGE_UNITS_PER_PT = 2000;

export function mmToTwips(mm: number): number {
  // 1 inch = 25.4 mm = 1440 twips
  return Math.round((mm / 25.4) * 1440);
}

export function mmToInPageUnits(mm: number): number {
  // 1 inch = 25.4 mm = 72 pt; 1 pt = 2000 InPage units
  return Math.round(((mm * 72) / 25.4) * INPAGE_UNITS_PER_PT);
}

export function inPageUnitsToMm(units: number): number {
  return (units / INPAGE_UNITS_PER_PT) * (25.4 / 72);
}

export function ptToHalfPoints(pt: number): number {
  return Math.round(pt * 2);
}

export function mmToPx(mm: number, dpi = 96): number {
  return (mm / 25.4) * dpi;
}

export function clampMarginMm(value: number): number {
  if (!Number.isFinite(value)) return MARGIN_PRESETS.normal.topMm;
  return Math.min(MARGIN_MAX_MM, Math.max(MARGIN_MIN_MM, value));
}

export function resolveMargins(
  preset: MarginPresetId,
  custom?: Partial<PageMarginsMm>
): PageMarginsMm {
  if (preset !== "custom") {
    return { ...MARGIN_PRESETS[preset] };
  }
  const base = MARGIN_PRESETS.normal;
  return {
    topMm: clampMarginMm(custom?.topMm ?? base.topMm),
    bottomMm: clampMarginMm(custom?.bottomMm ?? base.bottomMm),
    startMm: clampMarginMm(custom?.startMm ?? base.startMm),
    endMm: clampMarginMm(custom?.endMm ?? base.endMm),
  };
}

export type CustomPageSizeMm = { widthMm: number; heightMm: number };

/** Optional imported paper size, stored in portrait order like the presets. */
export function parseCustomPageSizeMm(value: unknown): CustomPageSizeMm | null {
  if (!value || typeof value !== "object") return null;
  const { widthMm, heightMm } = value as Partial<CustomPageSizeMm>;
  return typeof widthMm === "number" && Number.isFinite(widthMm) && widthMm >= 1 && widthMm <= 2000 &&
    typeof heightMm === "number" && Number.isFinite(heightMm) && heightMm >= 1 && heightMm <= 2000 ? { widthMm, heightMm } : null;
}

export function resolvePageDimensions(
  size: PageSizeId,
  orientation: PageOrientation,
  customSizeMm?: CustomPageSizeMm
): { widthMm: number; heightMm: number } {
  const base = parseCustomPageSizeMm(customSizeMm) ?? PAGE_SIZE_MM[size] ?? PAGE_SIZE_MM.a4;
  if (orientation === "landscape") {
    return { widthMm: base.heightMm, heightMm: base.widthMm };
  }
  return { widthMm: base.widthMm, heightMm: base.heightMm };
}

export function resolvePageLayout(input: {
  size: PageSizeId;
  orientation: PageOrientation;
  marginPreset: MarginPresetId;
  customMargins?: Partial<PageMarginsMm>;
  customSizeMm?: CustomPageSizeMm;
}): ResolvedPageLayout {
  const dims = resolvePageDimensions(input.size, input.orientation, input.customSizeMm);
  let margins = resolveMargins(input.marginPreset, input.customMargins);
  const raw = input.customMargins;
  if (parseCustomPageSizeMm(input.customSizeMm) && input.marginPreset === "custom" && raw &&
      [raw.topMm, raw.bottomMm, raw.startMm, raw.endMm].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0) &&
      raw.topMm! < dims.heightMm / 2 && raw.bottomMm! < dims.heightMm / 2 && raw.startMm! < dims.widthMm / 2 && raw.endMm! < dims.widthMm / 2) {
    margins = { topMm: raw.topMm!, bottomMm: raw.bottomMm!, startMm: raw.startMm!, endMm: raw.endMm! };
  }
  return {
    size: input.size,
    orientation: input.orientation,
    widthMm: dims.widthMm,
    heightMm: dims.heightMm,
    margins,
    contentWidthMm: Math.max(0, dims.widthMm - margins.startMm - margins.endMm),
  };
}

export interface PhysicalMarginsMm {
  topMm: number;
  bottomMm: number;
  leftMm: number;
  rightMm: number;
}

/** Logical start/end → physical left/right. Single source of truth: editor preview, ruler, PDF, DOCX all call this. */
export function resolvePhysicalMargins(margins: PageMarginsMm, dir: "rtl" | "ltr"): PhysicalMarginsMm {
  return {
    topMm: margins.topMm,
    bottomMm: margins.bottomMm,
    leftMm: dir === "rtl" ? margins.endMm : margins.startMm,
    rightMm: dir === "rtl" ? margins.startMm : margins.endMm,
  };
}

export type PhysicalMarginEdge = "left" | "right" | "top" | "bottom";

/** Map a physical paper-edge margin back onto logical start/end/top/bottom. */
export function applyPhysicalPageMargin(
  margins: PageMarginsMm,
  dir: "rtl" | "ltr",
  edge: PhysicalMarginEdge,
  mm: number,
): PageMarginsMm {
  const next: PageMarginsMm = {
    topMm: margins.topMm,
    bottomMm: margins.bottomMm,
    startMm: margins.startMm,
    endMm: margins.endMm,
  };
  const value = clampMarginMm(mm);
  if (edge === "top") next.topMm = value;
  else if (edge === "bottom") next.bottomMm = value;
  else if (edge === "left") {
    if (dir === "rtl") next.endMm = value;
    else next.startMm = value;
  } else if (dir === "rtl") next.startMm = value;
  else next.endMm = value;
  return next;
}

export function commitPhysicalMarginDrag(
  margins: PageMarginsMm & { preset?: MarginPresetId },
  dir: "rtl" | "ltr",
  edge: PhysicalMarginEdge,
  mm: number,
): PageMarginsMm & { preset: "custom" } {
  return { ...applyPhysicalPageMargin(margins, dir, edge, mm), preset: "custom" };
}

export interface ResponsivePagePadding {
  topPct: number;
  bottomPct: number;
  leftPct: number;
  rightPct: number;
}

/**
 * Batch 16B.1 — percentage padding (relative to element width, per the
 * CSS spec, on all four sides) so page margins stay proportional as the
 * rendered width shrinks below its max-width on narrow viewports,
 * without any JS/ResizeObserver.
 */
export function resolveResponsivePagePadding(layout: ResolvedPageLayout, dir: "rtl" | "ltr"): ResponsivePagePadding {
  const physical = resolvePhysicalMargins(layout.margins, dir);
  return {
    topPct: (physical.topMm / layout.widthMm) * 100,
    bottomPct: (physical.bottomMm / layout.widthMm) * 100,
    leftPct: (physical.leftMm / layout.widthMm) * 100,
    rightPct: (physical.rightMm / layout.widthMm) * 100,
  };
}

/** Puppeteer-compatible format string for common sizes (portrait only; landscape uses width/height). */
export function puppeteerPaperFormat(size: PageSizeId): "A4" | "A5" | "Letter" {
  if (size === "a5") return "A5";
  if (size === "letter") return "Letter";
  return "A4";
}

/** Natural CSS pixel size of a page at the given DPI (default 96). */
export function layoutNaturalSizePx(
  layout: Pick<ResolvedPageLayout, "widthMm" | "heightMm">,
  dpi = 96,
): { widthPx: number; heightPx: number } {
  return { widthPx: mmToPx(layout.widthMm, dpi), heightPx: mmToPx(layout.heightMm, dpi) };
}

/** Fit a page into an available CSS width without upscaling past 1×. */
export function scaleLayoutToWidth(
  layout: Pick<ResolvedPageLayout, "widthMm" | "heightMm">,
  availableWidthPx: number,
  dpi = 96,
): { widthPx: number; heightPx: number; scale: number } {
  const natural = layoutNaturalSizePx(layout, dpi);
  if (!(natural.widthPx > 0) || !(availableWidthPx > 0)) {
    return { widthPx: natural.widthPx, heightPx: natural.heightPx, scale: 1 };
  }
  const scale = Math.min(1, availableWidthPx / natural.widthPx);
  return { widthPx: natural.widthPx * scale, heightPx: natural.heightPx * scale, scale };
}
