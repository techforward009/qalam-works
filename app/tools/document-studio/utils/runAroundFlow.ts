import { resolvedRunAroundClearance, resolvedRunAroundSide, type RunAroundSideMode } from "./runAround";

const PX_PER_MM = 96 / 25.4;

export interface RunAroundRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Optional curved exclusion contour; units follow the bounds. */
  shape?: "ellipse" | "round-rect";
  radius?: number;
  /** Optional rotated convex quadrilateral vertices `[x, y]` in the same coordinate space as the bounds. */
  polygon?: ReadonlyArray<readonly [number, number]>;
  /** Which side(s) of the object text may use. Absent means both. */
  wrapSide?: RunAroundSideMode;
  /** Original contour bounds retained when the usable text area clips the box. */
  contourTop?: number;
  contourBottom?: number;
}

export type RunAroundSide = "left" | "right" | "full";

export interface RunAroundSegment {
  left: number;
  right: number;
  side: RunAroundSide;
}

export interface SplitLine {
  /** Free pieces of the line, left to right. Empty when `skip` is set. */
  segments: RunAroundSegment[];
  /** The band overlaps an exclusion and neither side is wide enough. */
  skip: boolean;
}

export interface RunAroundPiece {
  from: number;
  to: number;
  left: number;
  right: number;
  side: RunAroundSide;
  /** Hole inserted after this piece, before the next piece on the same line. */
  gapAfter: number;
}

export interface RtlLineLayout {
  skip: boolean;
  /** Where skipped text should resume. Null when the band is used. */
  skipBottom: number | null;
  /** Pieces in RTL reading order: the right side, then the left side. */
  pieces: RunAroundPiece[];
  /** First glyph index that did not fit on this line. */
  next: number;
  /** Spacer before the first piece so a left-only run starts beside the box. */
  leadingGap: number;
}

/** Object-box fields the screen wrap needs. Rectangular boxes only. */
export interface RunAroundBox {
  id?: string;
  page: number;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  kind: string;
  textShape?: string;
  roundnessMm?: number;
  angle1Deg?: number;
  dontPrint?: boolean;
  runAround?: boolean;
  runAroundSide?: RunAroundSideMode;
  ignoreTextWrap?: boolean;
  runAroundLeftMm?: number;
  runAroundRightMm?: number;
  runAroundTopMm?: number;
  runAroundBottomMm?: number;
}

function finite(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

function hasNonZeroRotation(angle1Deg?: number): boolean {
  if (angle1Deg === undefined || !finite(angle1Deg)) return false;
  const mod = ((angle1Deg % 360) + 360) % 360;
  return mod > 1e-9 && 360 - mod > 1e-9;
}

/** Supports unrotated and rotated rectangular, elliptical, and rounded-rectangle objects and Text Boxes. */
export function isRunAroundBox(frame: Pick<RunAroundBox, "kind" | "textShape" | "angle1Deg">): boolean {
  if (frame.kind === "line") return false;
  if (frame.kind === "text") return frame.textShape !== "ellipse";
  return ["rect", "picture-rect", "ellipse", "picture-ellipse", "round-rect", "picture-round-rect"].includes(frame.kind);
}

/** Rectangular-only predicate (supports both unrotated and rotated rectangular boxes). */
export function isRectangularRunAroundBox(frame: Pick<RunAroundBox, "kind" | "textShape" | "angle1Deg">): boolean {
  if (frame.kind === "text") return frame.textShape !== "ellipse";
  return frame.kind === "rect" || frame.kind === "picture-rect";
}

/** Maximum radial geometric error (mm) for conservative circumscribed contour polygons (~0.19 CSS px). */
export const CONTOUR_MAX_ERROR_MM = 0.05;

const rotatedExclusionCache = new Map<string, {
  left: number;
  right: number;
  top: number;
  bottom: number;
  polygon: ReadonlyArray<readonly [number, number]>;
}>();

/**
 * Generates a strictly conservative (circumscribed) convex polygon around an
 * ellipse centered at `(cx, cy)` with semi-axes `(rx, ry)`, rotated by CSS
 * `rotate(-angle1Deg)` around `(pivotX, pivotY)`.
 *
 * Every edge is tangent to the true ellipse from the outside, guaranteeing zero
 * interior intrusion while bounding the radial error to `<= maxErrorMm`.
 */
export function circumscribedEllipsePolygon(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle1Deg = 0,
  pivotX = cx,
  pivotY = cy,
  maxErrorMm = CONTOUR_MAX_ERROR_MM,
): ReadonlyArray<readonly [number, number]> {
  const maxR = Math.max(rx, ry);
  const eps = Math.max(1e-4, maxErrorMm);
  const rawSteps = maxR > eps ? Math.ceil(Math.PI / Math.acos(maxR / (maxR + eps))) : 24;
  // Clamp to [24, 96] and round up to a multiple of 4 for axial symmetry.
  const n = Math.min(96, Math.max(24, Math.ceil(rawSteps / 4) * 4));
  const delta = (2 * Math.PI) / n;
  const secHalf = 1 / Math.cos(delta / 2);
  const rad = (-angle1Deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const offsetX = cx - pivotX;
  const offsetY = cy - pivotY;
  const pts: Array<readonly [number, number]> = [];
  for (let i = 0; i < n; i += 1) {
    const phi = (i + 0.5) * delta;
    const lx = offsetX + rx * Math.cos(phi) * secHalf;
    const ly = offsetY + ry * Math.sin(phi) * secHalf;
    pts.push([
      pivotX + lx * cos - ly * sin,
      pivotY + lx * sin + ly * cos,
    ] as const);
  }
  return pts;
}

/**
 * Generates a strictly conservative (circumscribed) convex polygon for a
 * rounded rectangle `[xMin, xMax] x [yMin, yMax]` (relative to `(pivotX, pivotY)`)
 * with corner radius `radius`, rotated by CSS `rotate(-angle1Deg)`.
 *
 * Preserves the 4 exact straight central edges and replaces each 90° corner arc
 * with tangent segments whose max radial error is `<= maxErrorMm`.
 */
export function circumscribedRoundRectPolygon(
  pivotX: number,
  pivotY: number,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  radius: number,
  angle1Deg = 0,
  maxErrorMm = CONTOUR_MAX_ERROR_MM,
): ReadonlyArray<readonly [number, number]> {
  const halfW = (xMax - xMin) / 2;
  const halfH = (yMax - yMin) / 2;
  const r = Math.max(0, Math.min(radius, halfW, halfH));
  const rad = (-angle1Deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const toPage = (lx: number, ly: number): readonly [number, number] => [
    pivotX + lx * cos - ly * sin,
    pivotY + lx * sin + ly * cos,
  ];
  if (r <= 1e-6) {
    return [
      toPage(xMin, yMin),
      toPage(xMax, yMin),
      toPage(xMax, yMax),
      toPage(xMin, yMax),
    ];
  }
  const eps = Math.max(1e-4, maxErrorMm);
  const rawArcSteps = r > eps ? Math.ceil((Math.PI / 2) / (2 * Math.acos(r / (r + eps)))) : 4;
  const k = Math.min(20, Math.max(4, rawArcSteps));
  const delta = (Math.PI / 2) / k;
  const secHalf = 1 / Math.cos(delta / 2);
  const corners: Array<[number, number, number]> = [
    [xMax - r, yMin + r, -Math.PI / 2], // Top-Right: -90° -> 0°
    [xMax - r, yMax - r, 0],            // Bottom-Right: 0° -> 90°
    [xMin + r, yMax - r, Math.PI / 2],  // Bottom-Left: 90° -> 180°
    [xMin + r, yMin + r, Math.PI],      // Top-Left: 180° -> 270°
  ];
  const pts: Array<readonly [number, number]> = [];
  for (const [ccx, ccy, startAngle] of corners) {
    for (let j = 0; j < k; j += 1) {
      const mid = startAngle + (j + 0.5) * delta;
      const lx = ccx + r * Math.cos(mid) * secHalf;
      const ly = ccy + r * Math.sin(mid) * secHalf;
      pts.push(toPage(lx, ly));
    }
  }
  return pts;
}

/**
 * Computes the 4 transformed corners of a rectangular frame expanded by its
 * Run Around clearances, rotated around the frame's unrotated border-box center
 * (`transform-origin: 50% 50%`) using CSS `rotate(-angle1Deg)` (positive angles
 * rotate counter-clockwise in Y-down page coordinates).
 */
export function rotatedRectPolygonMm(
  frame: Pick<RunAroundBox, "xMm" | "yMm" | "wMm" | "hMm" | "angle1Deg" | "runAroundLeftMm" | "runAroundRightMm" | "runAroundTopMm" | "runAroundBottomMm">,
): ReadonlyArray<readonly [number, number]> {
  const clearance = resolvedRunAroundClearance(frame);
  const cx = frame.xMm + frame.wMm / 2;
  const cy = frame.yMm + frame.hMm / 2;
  const xMin = -frame.wMm / 2 - clearance.leftMm;
  const xMax = frame.wMm / 2 + clearance.rightMm;
  const yMin = -frame.hMm / 2 - clearance.topMm;
  const yMax = frame.hMm / 2 + clearance.bottomMm;
  const rad = (-(frame.angle1Deg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners: Array<readonly [number, number]> = [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ];
  return corners.map(([dx, dy]) => [
    cx + dx * cos - dy * sin,
    cy + dx * sin + dy * cos,
  ] as const);
}

/** Computes a conservative circumscribed polygon for a rotated elliptical frame in page millimetres. */
export function rotatedEllipsePolygonMm(
  frame: Pick<RunAroundBox, "xMm" | "yMm" | "wMm" | "hMm" | "angle1Deg" | "runAroundLeftMm" | "runAroundRightMm" | "runAroundTopMm" | "runAroundBottomMm">,
): ReadonlyArray<readonly [number, number]> {
  const clearance = resolvedRunAroundClearance(frame);
  const pivotX = frame.xMm + frame.wMm / 2;
  const pivotY = frame.yMm + frame.hMm / 2;
  const cx = pivotX + (clearance.rightMm - clearance.leftMm) / 2;
  const cy = pivotY + (clearance.bottomMm - clearance.topMm) / 2;
  const rx = (frame.wMm + clearance.leftMm + clearance.rightMm) / 2;
  const ry = (frame.hMm + clearance.topMm + clearance.bottomMm) / 2;
  return circumscribedEllipsePolygon(cx, cy, rx, ry, frame.angle1Deg ?? 0, pivotX, pivotY);
}

/** Computes a conservative circumscribed polygon for a rotated rounded-rectangle frame in page millimetres. */
export function rotatedRoundRectPolygonMm(
  frame: Pick<RunAroundBox, "xMm" | "yMm" | "wMm" | "hMm" | "roundnessMm" | "angle1Deg" | "runAroundLeftMm" | "runAroundRightMm" | "runAroundTopMm" | "runAroundBottomMm">,
): ReadonlyArray<readonly [number, number]> {
  const clearance = resolvedRunAroundClearance(frame);
  const pivotX = frame.xMm + frame.wMm / 2;
  const pivotY = frame.yMm + frame.hMm / 2;
  const xMin = -frame.wMm / 2 - clearance.leftMm;
  const xMax = frame.wMm / 2 + clearance.rightMm;
  const yMin = -frame.hMm / 2 - clearance.topMm;
  const yMax = frame.hMm / 2 + clearance.bottomMm;
  const rawRoundness = frame.roundnessMm ?? 6.35;
  const minClearance = Math.min(clearance.leftMm, clearance.rightMm, clearance.topMm, clearance.bottomMm);
  const effectiveRadius = rawRoundness <= 0
    ? 0
    : Math.min(rawRoundness + minClearance, (xMax - xMin) / 2, (yMax - yMin) / 2);
  return circumscribedRoundRectPolygon(pivotX, pivotY, xMin, xMax, yMin, yMax, effectiveRadius, frame.angle1Deg ?? 0);
}

/** Box expanded by its clearances, in page millimetres. */
export function runAroundExclusionMm(frame: RunAroundBox): (RunAroundRect & { page: number }) | null {
  if (frame.runAround !== true || !isRunAroundBox(frame)) return null;
  if (![frame.page, frame.xMm, frame.yMm, frame.wMm, frame.hMm].every(finite)) return null;
  if (!(frame.wMm > 0) || !(frame.hMm > 0)) return null;
  const clearance = resolvedRunAroundClearance(frame);
  const wrapSide = resolvedRunAroundSide(frame.runAroundSide);
  const shape = frame.kind === "ellipse" || frame.kind === "picture-ellipse"
    ? "ellipse"
    : frame.kind === "round-rect" || frame.kind === "picture-round-rect"
      ? "round-rect"
      : undefined;
  if (hasNonZeroRotation(frame.angle1Deg)) {
    const roundKey = shape === "round-rect" ? (frame.roundnessMm ?? 6.35) : "";
    const cacheKey = `${shape ?? "rect"}|${frame.xMm},${frame.yMm},${frame.wMm},${frame.hMm},${frame.angle1Deg},${roundKey},${clearance.leftMm},${clearance.rightMm},${clearance.topMm},${clearance.bottomMm}`;
    let cached = rotatedExclusionCache.get(cacheKey);
    if (!cached) {
      const polygon = shape === "ellipse"
        ? rotatedEllipsePolygonMm(frame)
        : shape === "round-rect"
          ? rotatedRoundRectPolygonMm(frame)
          : rotatedRectPolygonMm(frame);
      let left = Number.POSITIVE_INFINITY;
      let right = Number.NEGATIVE_INFINITY;
      let top = Number.POSITIVE_INFINITY;
      let bottom = Number.NEGATIVE_INFINITY;
      for (const [x, y] of polygon) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
      cached = { left, right, top, bottom, polygon };
      if (rotatedExclusionCache.size > 256) rotatedExclusionCache.clear();
      rotatedExclusionCache.set(cacheKey, cached);
    }
    return {
      page: frame.page,
      left: cached.left,
      right: cached.right,
      top: cached.top,
      bottom: cached.bottom,
      polygon: cached.polygon,
      ...(shape ? { shape } : {}),
      ...(wrapSide !== "both" ? { wrapSide } : {}),
    };
  }
  const left = frame.xMm - clearance.leftMm;
  const right = frame.xMm + frame.wMm + clearance.rightMm;
  const top = frame.yMm - clearance.topMm;
  const bottom = frame.yMm + frame.hMm + clearance.bottomMm;
  const rawRoundness = frame.roundnessMm ?? 6.35;
  const radius = shape === "round-rect"
    ? (rawRoundness <= 0
      ? 0
      : Math.min(
          rawRoundness + Math.min(clearance.leftMm, clearance.rightMm, clearance.topMm, clearance.bottomMm),
          (right - left) / 2,
          (bottom - top) / 2,
        ))
    : undefined;
  return {
    page: frame.page, left, right, top, bottom,
    ...(shape ? { shape } : {}),
    ...(radius !== undefined ? { radius } : {}),
    ...(wrapSide !== "both" ? { wrapSide } : {}),
  };
}

/** Same exclusion in unscaled page pixels, stacked by `pageStridePx`. */
export function runAroundExclusionPx(frame: RunAroundBox, pageStridePx: number): RunAroundRect | null {
  const mm = runAroundExclusionMm(frame);
  if (!mm || !finite(pageStridePx)) return null;
  const px = (value: number) => value * PX_PER_MM;
  const origin = (mm.page - 1) * pageStridePx;
  return {
    left: px(mm.left),
    right: px(mm.right),
    top: origin + px(mm.top),
    bottom: origin + px(mm.bottom),
    ...(mm.polygon ? { polygon: mm.polygon.map(([x, y]) => [px(x), origin + px(y)] as const) } : {}),
    ...(mm.shape ? { shape: mm.shape, contourTop: origin + px(mm.top), contourBottom: origin + px(mm.bottom) } : {}),
    ...(mm.radius !== undefined ? { radius: px(mm.radius) } : {}),
    ...(mm.wrapSide ? { wrapSide: mm.wrapSide } : {}),
  };
}

/**
 * Exclusion in a continuous content flow. Print and PDF measure the story
 * without stacked sheet margins, so page 2 begins after one content height.
 * Exclusions are vertically clamped to their owning physical page band so
 * margins never bleed phantom holes onto adjacent pages.
 * `leftMarginPx` is 0 when the measured block already includes the left padding.
 */
export function runAroundContentExclusionPx(
  frame: RunAroundBox,
  contentHeightPx: number,
  topMarginPx: number,
  leftMarginPx = 0,
): RunAroundRect | null {
  const mm = runAroundExclusionMm(frame);
  if (!mm || !finite(contentHeightPx) || !(contentHeightPx > 0) || !finite(topMarginPx) || !finite(leftMarginPx)) return null;
  const pageStart = (mm.page - 1) * contentHeightPx;
  const pageEnd = mm.page * contentHeightPx;
  const top = Math.max(pageStart, pageStart + mm.top * PX_PER_MM - topMarginPx);
  const bottom = Math.min(pageEnd, pageStart + mm.bottom * PX_PER_MM - topMarginPx);
  if (!(bottom > top)) return null;
  const contourTop = pageStart + mm.top * PX_PER_MM - topMarginPx;
  const contourBottom = pageStart + mm.bottom * PX_PER_MM - topMarginPx;
  return {
    left: mm.left * PX_PER_MM - leftMarginPx,
    right: mm.right * PX_PER_MM - leftMarginPx,
    top,
    bottom,
    ...(mm.polygon ? { polygon: mm.polygon.map(([x, y]) => [x * PX_PER_MM - leftMarginPx, pageStart + y * PX_PER_MM - topMarginPx] as const) } : {}),
    ...(mm.shape ? { shape: mm.shape, contourTop, contourBottom } : {}),
    ...(mm.radius !== undefined ? { radius: mm.radius * PX_PER_MM } : {}),
    ...(mm.wrapSide ? { wrapSide: mm.wrapSide } : {}),
  };
}

const hostProjectionCache = new Map<string, RunAroundRect | null>();

/**
 * Inverse-projects a page-space exclusion (rotated or unrotated) into a
 * host floating text frame's local border-box pixel coordinates.
 *
 * Host forward transform (CSS `rotate(-hostAngle)` around `(hcx, hcy)`):
 *   x = hcx + (u - w/2) cos(-a) - (v - h/2) sin(-a)
 *   y = hcy + (u - w/2) sin(-a) + (v - h/2) cos(-a)
 * Inverse transform (rotate by `+hostAngle`):
 *   u = w/2 + (x - hcx) cos(a) - (y - hcy) sin(a)
 *   v = h/2 + (x - hcx) sin(a) + (y - hcy) cos(a)
 */
export function projectExclusionToHostFramePx(
  targetFrame: Pick<RunAroundBox, "page" | "xMm" | "yMm" | "wMm" | "hMm" | "angle1Deg">,
  mm: RunAroundRect & { page: number },
): RunAroundRect | null {
  const frameW = targetFrame.wMm * PX_PER_MM;
  const frameH = targetFrame.hMm * PX_PER_MM;
  if (!hasNonZeroRotation(targetFrame.angle1Deg)) {
    const left = (mm.left - targetFrame.xMm) * PX_PER_MM;
    const right = (mm.right - targetFrame.xMm) * PX_PER_MM;
    const top = (mm.top - targetFrame.yMm) * PX_PER_MM;
    const bottom = (mm.bottom - targetFrame.yMm) * PX_PER_MM;
    if (right <= 0 || left >= frameW || bottom <= 0 || top >= frameH) return null;
    return {
      left,
      right,
      top,
      bottom,
      ...(mm.polygon ? { polygon: mm.polygon.map(([x, y]) => [(x - targetFrame.xMm) * PX_PER_MM, (y - targetFrame.yMm) * PX_PER_MM] as const) } : {}),
      ...(mm.shape ? { shape: mm.shape, contourTop: top, contourBottom: bottom } : {}),
      ...(mm.radius !== undefined ? { radius: mm.radius * PX_PER_MM } : {}),
      ...(mm.wrapSide ? { wrapSide: mm.wrapSide } : {}),
    };
  }
  const polyKey = mm.polygon ? mm.polygon.map(([x, y]) => `${x.toFixed(4)}:${y.toFixed(4)}`).join(",") : `${mm.left.toFixed(4)},${mm.top.toFixed(4)},${mm.right.toFixed(4)},${mm.bottom.toFixed(4)}`;
  const cacheKey = `${targetFrame.xMm},${targetFrame.yMm},${targetFrame.wMm},${targetFrame.hMm},${targetFrame.angle1Deg ?? 0}|${mm.shape ?? ""}|${mm.radius !== undefined ? mm.radius.toFixed(4) : ""}|${polyKey}|${mm.wrapSide ?? ""}`;
  if (hostProjectionCache.has(cacheKey)) return hostProjectionCache.get(cacheKey) ?? null;

  let pagePoly: ReadonlyArray<readonly [number, number]>;
  if (mm.polygon && mm.polygon.length >= 3) {
    pagePoly = mm.polygon;
  } else if (mm.shape === "ellipse") {
    const ecx = (mm.left + mm.right) / 2;
    const ecy = (mm.top + mm.bottom) / 2;
    pagePoly = circumscribedEllipsePolygon(ecx, ecy, (mm.right - mm.left) / 2, (mm.bottom - mm.top) / 2, 0);
  } else if (mm.shape === "round-rect" && (mm.radius ?? 0) > 0) {
    const rcx = (mm.left + mm.right) / 2;
    const rcy = (mm.top + mm.bottom) / 2;
    const rhw = (mm.right - mm.left) / 2;
    const rhh = (mm.bottom - mm.top) / 2;
    pagePoly = circumscribedRoundRectPolygon(rcx, rcy, -rhw, rhw, -rhh, rhh, mm.radius ?? 0, 0);
  } else {
    pagePoly = [
      [mm.left, mm.top],
      [mm.right, mm.top],
      [mm.right, mm.bottom],
      [mm.left, mm.bottom],
    ];
  }
  const hcx = targetFrame.xMm + targetFrame.wMm / 2;
  const hcy = targetFrame.yMm + targetFrame.hMm / 2;
  const halfW = targetFrame.wMm / 2;
  const halfH = targetFrame.hMm / 2;
  const invRad = ((targetFrame.angle1Deg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(invRad);
  const sin = Math.sin(invRad);

  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const localPolygon: Array<readonly [number, number]> = pagePoly.map(([x, y]) => {
    const dx = x - hcx;
    const dy = y - hcy;
    const uPx = (halfW + dx * cos - dy * sin) * PX_PER_MM;
    const vPx = (halfH + dx * sin + dy * cos) * PX_PER_MM;
    if (uPx < left) left = uPx;
    if (uPx > right) right = uPx;
    if (vPx < top) top = vPx;
    if (vPx > bottom) bottom = vPx;
    return [uPx, vPx] as const;
  });

  const result: RunAroundRect | null = (right <= 0 || left >= frameW || bottom <= 0 || top >= frameH)
    ? null
    : {
        left,
        right,
        top,
        bottom,
        polygon: localPolygon,
        ...(mm.shape ? { shape: mm.shape } : {}),
        ...(mm.wrapSide ? { wrapSide: mm.wrapSide } : {}),
      };
  if (hostProjectionCache.size > 256) hostProjectionCache.clear();
  hostProjectionCache.set(cacheKey, result);
  return result;
}

/**
 * Exclusions from `wrappingFrames` translated (and inverse-rotated when the
 * host frame itself is rotated) into a floating text frame's local border-box
 * pixel coordinates. Only frames whose projected exclusion intersects the host
 * frame's local bounds are returned.
 */
export function runAroundFrameExclusionsPx(
  targetFrame: Pick<RunAroundBox, "page" | "xMm" | "yMm" | "wMm" | "hMm" | "angle1Deg">,
  wrappingFrames: readonly RunAroundBox[],
): RunAroundRect[] {
  if (![targetFrame.xMm, targetFrame.yMm, targetFrame.wMm, targetFrame.hMm].every(finite)) return [];
  if (!(targetFrame.wMm > 0) || !(targetFrame.hMm > 0)) return [];
  const results: RunAroundRect[] = [];
  for (const frame of wrappingFrames) {
    if (frame.page !== targetFrame.page) continue;
    const mm = runAroundExclusionMm(frame);
    if (!mm) continue;
    const projected = projectExclusionToHostFramePx(targetFrame, mm);
    if (projected) results.push(projected);
  }
  return results;
}

interface FlowGlyph { pos: number; width: number; space?: boolean }
interface FlowWidget { pos: number; kind: "gap" | "break" | "skip" | "space"; size: number; side: number }
interface FlowPlan {
  pages?: { stride: number; marginTop: number; contentBottom: number } | null;
  endY?: number;
  /** `justify` / `justify-all` widen spaces only. Other values keep the packed line. */
  align?: string | null;
  /** Snap vertical skip height beneath an obstacle to the next leading increment. */
  skipByLeading?: boolean;
  /** When true, CSS white-space preserves trailing spaces before inline-block gaps (e.g. pre-wrap). */
  preserveSpaces?: boolean;
  /** Vertical glyph overhang beyond the CSS line box (`max(0, (painted - lineHeight) / 2)`), used only for collision testing so line pitch never drifts. */
  verticalOverhang?: number;
  /** When present, justified segments become fixed boxes and the hole stays put. */
  segments?: Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }>;
}

/**
 * One function the PDF page can eval. Nested helpers stay in its source, so a
 * bundler cannot rewrite them into imports that do not exist in the browser.
 */
function runAroundEngineFactory() {
  const RUN_AROUND_MIN_SEGMENT_PX = 8;
  // A two-word side with more leftover than this looks like a hole of its own.
  const RUN_AROUND_MAX_JUSTIFY_EXTRA_PX = 40;
  // Reserve 2px per justified lane so Nastaliq ink/subpixel rounding cannot wrap a tight lane.
  const RUN_AROUND_JUSTIFY_SAFETY_PX = 2;
  type RunAroundFit = {
    minWords: number;
    maxExtraPerSpace: number;
    spaceAt: readonly boolean[];
    allowShortSegments?: boolean;
  };

  function resolveRunAroundLinePitch(
    cssLineHeight: number,
    paintedLineHeight: number,
    fallbackLineHeight = 16,
  ): number {
    if (Number.isFinite(cssLineHeight) && cssLineHeight > 0) return cssLineHeight;
    if (Number.isFinite(paintedLineHeight) && paintedLineHeight > 0) return paintedLineHeight;
    return Number.isFinite(fallbackLineHeight) && fallbackLineHeight > 0 ? fallbackLineHeight : 16;
  }

  function verticalOverlap(a: RunAroundRect, b: RunAroundRect): boolean {
    return a.top < b.bottom && b.top < a.bottom;
  }

  function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
    const sorted = intervals.filter(([start, end]) => end - start > 1e-6).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: Array<[number, number]> = [];
    for (const [start, end] of sorted) {
      const last = merged[merged.length - 1];
      if (last && start <= last[1] + 1e-6) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  function segmentSide(left: number, right: number, blocked: Array<[number, number]>): RunAroundSide {
    if (!blocked.length) return "full";
    if (blocked.some(([, end]) => Math.abs(left - end) <= 1e-4)) return "right";
    if (blocked.some(([start]) => Math.abs(right - start) <= 1e-4)) return "left";
    return "full";
  }

  function isClusterExtender(code: number): boolean {
    if (code === 0x200c || code === 0x200d || code === 0x200b || code === 0x2060 || code === 0xfeff) return true;
    if (code >= 0xfe00 && code <= 0xfe0f) return true;
    if (code >= 0x0610 && code <= 0x061a) return true;
    if (code >= 0x064b && code <= 0x065f) return true;
    if (code === 0x0670) return true;
    if (code >= 0x06d6 && code <= 0x06dc) return true;
    if (code >= 0x06df && code <= 0x06e4) return true;
    if (code >= 0x06e7 && code <= 0x06e8) return true;
    if (code >= 0x06ea && code <= 0x06ed) return true;
    if (code >= 0x0300 && code <= 0x036f) return true;
    return false;
  }

  /**
   * End offset of the indivisible unit that starts at `index`.
   * A Urdu word, its combining marks, and any punctuation stuck to it move
   * together. Spaces stay separate so a line can still wrap between words.
   * ZWJ and ZWNJ stay inside the segment the word breaker already formed.
   */
  function wordEnd(text: string, index: number): number {
    if (index >= text.length) return text.length;
    const Segmenter = (Intl as { Segmenter?: new (locales?: string, options?: { granularity: "word" }) => { segment: (input: string) => Iterable<{ segment: string; index: number; isWordLike?: boolean }> } }).Segmenter;
    if (!Segmenter) {
      const first = text.codePointAt(index) ?? 0;
      if (first === 0x20 || first === 0x09) {
        let cursor = index;
        while (cursor < text.length && (text[cursor] === " " || text[cursor] === "\t")) cursor += 1;
        return cursor;
      }
      let cursor = graphemeEnd(text, index);
      while (cursor < text.length && text[cursor] !== " " && text[cursor] !== "\t" && text[cursor] !== "\n") cursor = graphemeEnd(text, cursor);
      return cursor;
    }
    const segmenter = new Segmenter("ur", { granularity: "word" });
    let end = index;
    let started = false;
    let attachPunctuation = false;
    for (const part of segmenter.segment(text)) {
      const partEnd = part.index + part.segment.length;
      if (partEnd <= index) continue;
      if (!started) {
        end = partEnd;
        started = true;
        if (!part.segment.trim()) return Math.max(end, graphemeEnd(text, index));
        attachPunctuation = true;
        continue;
      }
      const punctuation = part.segment.trim() && !part.isWordLike && !/\s/.test(part.segment);
      if (attachPunctuation && punctuation) {
        end = partEnd;
        continue;
      }
      break;
    }
    return Math.max(end, graphemeEnd(text, index));
  }

  function graphemeEnd(text: string, index: number): number {
    if (index >= text.length) return text.length;
    const Segmenter = (Intl as { Segmenter?: new (locales?: string, options?: { granularity: "grapheme" }) => { segment: (input: string) => Iterable<{ segment: string }> } }).Segmenter;
    if (Segmenter) {
      const part = new Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(index))[Symbol.iterator]().next().value;
      const size = part?.segment.length ?? 1;
      return Math.min(text.length, index + Math.max(1, size));
    }
    let cursor = index + (text.codePointAt(index)! > 0xffff ? 2 : 1);
    while (cursor < text.length) {
      const code = text.codePointAt(cursor)!;
      if (code === 0x200d) {
        cursor += 1;
        if (cursor < text.length) cursor += text.codePointAt(cursor)! > 0xffff ? 2 : 1;
        continue;
      }
      if (!isClusterExtender(code)) break;
      cursor += code > 0xffff ? 2 : 1;
    }
    return cursor;
  }

  /**
   * Exact horizontal span `[minX, maxX]` of a convex polygon intersected with
   * the horizontal collision band `[bandTop, bandBottom]`.
   */
  function polygonHorizontalSpanInBand(
    polygon: ReadonlyArray<readonly [number, number]>,
    bandTop: number,
    bandBottom: number,
  ): [number, number] | null {
    if (!polygon.length || !(bandBottom > bandTop)) return null;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    const n = polygon.length;
    for (let i = 0; i < n; i += 1) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % n];
      if (y1 >= bandTop - 1e-6 && y1 <= bandBottom + 1e-6) {
        if (x1 < minX) minX = x1;
        if (x1 > maxX) maxX = x1;
      }
      const dy = y2 - y1;
      if (Math.abs(dy) <= 1e-9) continue;
      for (const yCut of [bandTop, bandBottom]) {
        if ((y1 < yCut && y2 > yCut) || (y2 < yCut && y1 > yCut)) {
          const t = (yCut - y1) / dy;
          const x = x1 + t * (x2 - x1);
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    if (!(maxX > minX + 1e-6)) return null;
    return [minX, maxX];
  }

  function exclusionIntervalForLine(line: RunAroundRect, exclusion: RunAroundRect): [number, number] | null {
    const shapeTop = exclusion.contourTop ?? exclusion.top;
    const shapeBottom = exclusion.contourBottom ?? exclusion.bottom;
    const bandTop = Math.max(line.top, shapeTop);
    const bandBottom = Math.min(line.bottom, shapeBottom);
    if (!(bandBottom > bandTop)) return null;
    let left = exclusion.left;
    let right = exclusion.right;
    if (exclusion.polygon && exclusion.polygon.length >= 3) {
      const span = polygonHorizontalSpanInBand(exclusion.polygon, bandTop, bandBottom);
      if (!span) return null;
      left = span[0];
      right = span[1];
    } else if (exclusion.shape === "ellipse") {
      const rx = (exclusion.right - exclusion.left) / 2;
      const ry = (shapeBottom - shapeTop) / 2;
      if (!(rx > 0) || !(ry > 0)) return null;
      const cy = (shapeTop + shapeBottom) / 2;
      const y = Math.max(bandTop, Math.min(bandBottom, cy));
      const ratio = Math.max(0, Math.min(1, Math.abs((y - cy) / ry)));
      const reach = rx * Math.sqrt(Math.max(0, 1 - ratio * ratio));
      const cx = (exclusion.left + exclusion.right) / 2;
      left = cx - reach;
      right = cx + reach;
    } else if (exclusion.shape === "round-rect") {
      const radius = Math.max(0, Math.min(exclusion.radius ?? 0, (exclusion.right - exclusion.left) / 2, (shapeBottom - shapeTop) / 2));
      if (radius > 0) {
        const topFlatEnd = shapeTop + radius;
        const bottomFlatStart = shapeBottom - radius;
        let inset = 0;
        if (bandBottom < topFlatEnd) {
          const distance = Math.min(radius, topFlatEnd - bandBottom);
          inset = radius - Math.sqrt(Math.max(0, radius * radius - distance * distance));
        } else if (bandTop > bottomFlatStart) {
          const distance = Math.min(radius, bandTop - bottomFlatStart);
          inset = radius - Math.sqrt(Math.max(0, radius * radius - distance * distance));
        }
        left += inset;
        right -= inset;
      }
    }
    const clippedLeft = Math.max(line.left, left);
    const clippedRight = Math.min(line.right, right);
    if (!(clippedRight > clippedLeft)) return null;
    // Wrap direction: block the unwanted side of the object as well, so the
    // shared lane splitter simply sees a wider obstacle. Jump Object blocks the band.
    const mode = exclusion.wrapSide;
    if (mode === "jump") return [line.left, line.right];
    if (mode === "left") return [clippedLeft, line.right];
    if (mode === "right") return [line.left, clippedRight];
    if (mode === "largest") {
      return clippedLeft - line.left >= line.right - clippedRight ? [clippedLeft, line.right] : [line.left, clippedRight];
    }
    return [clippedLeft, clippedRight];
  }

  function splitLineAroundExclusions(line: RunAroundRect, exclusions: readonly RunAroundRect[], minWidth = 0): SplitLine {
    if (!(line.right > line.left) || !(line.bottom > line.top)) return { segments: [], skip: false };
    const blocked = mergeIntervals(
      exclusions
        .map(exclusion => exclusionIntervalForLine(line, exclusion))
        .filter((interval): interval is [number, number] => interval !== null),
    );
    if (!blocked.length) return { segments: [{ left: line.left, right: line.right, side: "full" }], skip: false };
    const segments: RunAroundSegment[] = [];
    let cursor = line.left;
    for (const [start, end] of blocked) {
      if (start - cursor >= minWidth && start - cursor > 1e-6) segments.push({ left: cursor, right: start, side: segmentSide(cursor, start, blocked) });
      cursor = Math.max(cursor, end);
    }
    if (line.right - cursor >= minWidth && line.right - cursor > 1e-6) segments.push({ left: cursor, right: line.right, side: segmentSide(cursor, line.right, blocked) });
    if (!segments.length) return { segments: [], skip: true };
    return { segments, skip: false };
  }

  function runAroundSkipBottom(line: RunAroundRect, exclusions: readonly RunAroundRect[], minWidth = 0): number {
    const height = Math.max(0, line.bottom - line.top);
    const bottoms = exclusions
      .filter(exclusion => verticalOverlap(line, exclusion))
      .map(exclusion => exclusion.bottom)
      .filter(bottom => bottom > line.top + 1e-6)
      .sort((a, b) => a - b);
    if (!(height > 0)) return bottoms.length ? bottoms[0] : line.bottom;
    if (exclusions.some(exclusion => exclusion.shape || (exclusion.polygon && exclusion.polygon.length >= 3))) {
      const last = bottoms.length ? bottoms[bottoms.length - 1] : line.bottom;
      for (let top = line.top + height; top < last - 1e-6; top += height) {
        if (!splitLineAroundExclusions({ ...line, top, bottom: top + height }, exclusions, minWidth).skip) return top;
      }
      return last;
    }
    for (const bottom of bottoms) {
      const next = { ...line, top: bottom, bottom: bottom + height };
      if (!splitLineAroundExclusions(next, exclusions, minWidth).skip) return bottom;
    }
    return bottoms.length ? bottoms[bottoms.length - 1] : line.bottom;
  }

  function interiorSpaceCount(spaceAt: readonly boolean[], from: number, to: number): number {
    let count = 0;
    let spaces = 0;
    let started = false;
    for (let i = from; i < to; i++) {
      if (spaceAt[i]) {
        if (started) spaces += 1;
      } else {
        if (started) count += spaces;
        spaces = 0;
        started = true;
      }
    }
    return count;
  }

  function wordCount(spaceAt: readonly boolean[], from: number, to: number): number {
    let words = 0;
    for (let i = from; i < to; i++) if (!spaceAt[i]) words += 1;
    return words;
  }

  function sparseByCounts(fit: RunAroundFit, words: number, spaces: number, slack: number): boolean {
    if (words < fit.minWords) return true;
    // A one/two-word lane is still a valid part of a complete visual line.
    // Keep it packed and let the line-level placement anchor it at the box edge.
    if (fit.allowShortSegments && words <= 2) return false;
    if (spaces < 1) return slack > 1;
    return words <= 2 && slack / spaces > fit.maxExtraPerSpace;
  }

  function tooSparse(fit: RunAroundFit | null | undefined, from: number, to: number, capacity: number, used: number): boolean {
    if (!fit) return false;
    return sparseByCounts(fit, wordCount(fit.spaceAt, from, to), interiorSpaceCount(fit.spaceAt, from, to), Math.max(0, capacity - used));
  }

  function segmentJustify(widths: readonly number[], spaceAt: readonly boolean[], piece: RunAroundPiece): { slack: number; spaces: number; wordSpacing: number; used: number } {
    let from = piece.from;
    let to = piece.to;
    while (from < to && spaceAt[from]) from += 1;
    while (to > from && spaceAt[to - 1]) to -= 1;
    let used = 0;
    for (let i = from; i < to; i++) used += widths[i];
    const spaces = interiorSpaceCount(spaceAt, from, to);
    const slack = Math.max(0, piece.right - piece.left - used);
    // Leave a 2px safety margin so Nastaliq ink cannot spill into the hole or wrap a full lane.
    const raw = spaces > 0 ? Math.max(0, slack - RUN_AROUND_JUSTIFY_SAFETY_PX) / spaces : 0;
    const wordSpacing = Math.min(RUN_AROUND_MAX_JUSTIFY_EXTRA_PX, raw);
    return { slack, spaces, wordSpacing, used };
  }

  function placeGlyphs(
    widths: readonly number[],
    segments: readonly RunAroundSegment[],
    start: number,
    direction: "rtl" | "ltr",
    fit?: RunAroundFit | null,
  ): { pieces: RunAroundPiece[]; next: number } {
    const ordered = direction === "ltr"
      ? [...segments].sort((a, b) => a.left - b.left || a.right - b.right)
      : [...segments].sort((a, b) => b.right - a.right || b.left - a.left);

    // When a justified line spans multiple segments (e.g. unequal left/right lanes
    // around a Picture Box), greedy packing on the first lane can strand a single
    // long word on the second lane, which tooSparse() then drops. Explore bounded
    // word-boundary allocations across the lanes, keeping every non-greedy split
    // within fit.maxExtraPerSpace so moving a boundary never opens a capped hole.
    if (fit && ordered.length > 1 && ordered.length <= 4) {
      const MAX_BOUNDARIES_PER_SEGMENT = 24;
      const MAX_STATES = 64;
      type Candidate = {
        next: number;
        words: number;
        pieces: RunAroundPiece[];
        usedWidth: number[];
        rawSpacing: number[];
        overflow: number;
        leadingSpaces: number;
      };
      const maxOf = (values: readonly number[]) => values.length ? Math.max(...values) : 0;
      const minOf = (values: readonly number[]) => values.length ? Math.min(...values) : 0;
      const sumOf = (values: readonly number[]) => {
        let total = 0;
        for (let i = 0; i < values.length; i += 1) total += values[i];
        return total;
      };
      const better = (a: Candidate, b: Candidate): boolean => {
        if (a.words !== b.words) return a.words > b.words;
        if (Math.abs(a.overflow - b.overflow) > 1e-6) return a.overflow < b.overflow;
        if (a.pieces.length !== b.pieces.length) return a.pieces.length > b.pieces.length;
        if (a.leadingSpaces !== b.leadingSpaces) return a.leadingSpaces < b.leadingSpaces;
        const maxA = maxOf(a.rawSpacing);
        const maxB = maxOf(b.rawSpacing);
        if (Math.abs(maxA - maxB) > 1e-6) return maxA < maxB;
        const spreadA = maxA - minOf(a.rawSpacing);
        const spreadB = maxB - minOf(b.rawSpacing);
        if (Math.abs(spreadA - spreadB) > 1e-6) return spreadA < spreadB;
        const totalA = sumOf(a.rawSpacing);
        const totalB = sumOf(b.rawSpacing);
        if (Math.abs(totalA - totalB) > 1e-6) return totalA < totalB;
        return a.next > b.next;
      };

      let states: Candidate[] = [{
        next: start,
        words: 0,
        pieces: [],
        usedWidth: [],
        rawSpacing: [],
        overflow: 0,
        leadingSpaces: 0,
      }];

      for (const segment of ordered) {
        const nextStates = new Map<number, Candidate>();
        const keep = (candidate: Candidate) => {
          const existing = nextStates.get(candidate.next);
          if (!existing || better(candidate, existing)) nextStates.set(candidate.next, candidate);
        };
        const capacity = segment.right - segment.left;
        for (const state of states) {
          // A lane that cannot carry a valid justified run may stay empty.
          keep(state);
          if (state.next >= widths.length) continue;

          let maxEnd = state.next;
          let measured = 0;
          while (maxEnd < widths.length && measured + widths[maxEnd] <= capacity + 1e-6) {
            measured += widths[maxEnd];
            maxEnd += 1;
          }
          if (maxEnd === state.next) continue;

          const maxWords = wordCount(fit.spaceAt, state.next, maxEnd);
          if (maxWords < fit.minWords) continue;

          // Walk downward from greedy maxEnd; slack/spaces grows monotonically as
          // words are removed, so stop as soon as a shorter split exceeds the cap.
          let used = measured;
          let tried = 0;
          let safeMaxWords = 0;
          for (let end = maxEnd; end > state.next; end -= 1) {
            if (end < maxEnd) used -= widths[end];
            // Only test greedy maxEnd, word endings, or a single space right after a word.
            const isBoundary = end === maxEnd
              || !fit.spaceAt[end - 1]
              || (end - 2 >= state.next && !fit.spaceAt[end - 2]);
            if (!isBoundary) continue;

            let trimFrom = state.next;
            let trimTo = end;
            while (trimFrom < trimTo && fit.spaceAt[trimFrom]) trimFrom += 1;
            while (trimTo > trimFrom && fit.spaceAt[trimTo - 1]) trimTo -= 1;
            if (trimFrom >= trimTo) break;

            const segWords = wordCount(fit.spaceAt, trimFrom, trimTo);
            if (segWords < fit.minWords) break;

            let trimmedUsed = 0;
            for (let i = trimFrom; i < trimTo; i += 1) trimmedUsed += widths[i];
            // Keep the same 2px Nastaliq safety allowance that segmentJustify reserves,
            // so a tightly packed lane never wraps its last word from subpixel drift.
            if (capacity > RUN_AROUND_JUSTIFY_SAFETY_PX && trimmedUsed > capacity - RUN_AROUND_JUSTIFY_SAFETY_PX + 1e-6) {
              continue;
            }
            if (safeMaxWords === 0) safeMaxWords = segWords;

            const spaces = interiorSpaceCount(fit.spaceAt, trimFrom, trimTo);
            const rawSlack = Math.max(0, capacity - used);
            if (sparseByCounts(fit, segWords, spaces, rawSlack)) {
              if (segWords <= 2 && spaces >= 1 && rawSlack / spaces > fit.maxExtraPerSpace) break;
              continue;
            }

            const trimmedSlack = Math.max(0, capacity - trimmedUsed);
            const raw = fit.allowShortSegments && segWords <= 2
              ? 0
              : spaces > 0
                ? Math.max(0, trimmedSlack - RUN_AROUND_JUSTIFY_SAFETY_PX) / spaces
                : trimmedSlack;
            if (segWords < safeMaxWords && raw > fit.maxExtraPerSpace + 1e-6) break;

            const piece: RunAroundPiece = {
              from: state.next,
              to: end,
              left: segment.left,
              right: segment.right,
              side: segment.side,
              gapAfter: 0,
            };
            keep({
              next: end,
              words: state.words + segWords,
              pieces: [...state.pieces, piece],
              usedWidth: [...state.usedWidth, used],
              rawSpacing: [...state.rawSpacing, raw],
              overflow: state.overflow + Math.max(0, raw - fit.maxExtraPerSpace),
              leadingSpaces: state.leadingSpaces + (fit.spaceAt[state.next] ? 1 : 0),
            });
            tried += 1;
            if (tried >= MAX_BOUNDARIES_PER_SEGMENT) break;
          }
        }
        states = [...nextStates.values()];
        if (states.length > MAX_STATES) {
          states.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
          states.length = MAX_STATES;
        }
      }

      let best = states[0];
      for (let i = 1; i < states.length; i += 1) {
        if (better(states[i], best)) best = states[i];
      }
      const bestPieces = best ? best.pieces.map(piece => ({ ...piece })) : [];
      const bestUsed = best ? best.usedWidth : [];
      for (let i = 0; i < bestPieces.length - 1; i += 1) {
        const inkEnd = direction === "ltr"
          ? bestPieces[i].left + bestUsed[i]
          : bestPieces[i].right - bestUsed[i];
        bestPieces[i].gapAfter = direction === "ltr"
          ? Math.max(0, bestPieces[i + 1].left - inkEnd)
          : Math.max(0, inkEnd - bestPieces[i + 1].right);
      }
      return { pieces: bestPieces, next: best ? best.next : start };
    }

    const pieces: RunAroundPiece[] = [];
    const usedWidth: number[] = [];
    let index = start;
    for (const segment of ordered) {
      if (index >= widths.length) break;
      const capacity = segment.right - segment.left;
      const from = index;
      let used = 0;
      let tryIndex = from;
      while (tryIndex < widths.length && used + widths[tryIndex] <= capacity + 1e-6) {
        used += widths[tryIndex];
        tryIndex += 1;
      }
      if (fit && capacity > RUN_AROUND_JUSTIFY_SAFETY_PX) {
        while (tryIndex > from) {
          let trimFrom = from;
          let trimTo = tryIndex;
          while (trimFrom < trimTo && fit.spaceAt[trimFrom]) trimFrom += 1;
          while (trimTo > trimFrom && fit.spaceAt[trimTo - 1]) trimTo -= 1;
          let trimmedUsed = 0;
          for (let i = trimFrom; i < trimTo; i += 1) trimmedUsed += widths[i];
          if (trimmedUsed <= capacity - RUN_AROUND_JUSTIFY_SAFETY_PX + 1e-6) break;
          tryIndex -= 1;
          used -= widths[tryIndex];
        }
      }
      if (tryIndex === from) continue;
      if (tooSparse(fit, from, tryIndex, capacity, used)) continue;
      index = tryIndex;
      pieces.push({ from, to: index, left: segment.left, right: segment.right, side: segment.side, gapAfter: 0 });
      usedWidth.push(used);
    }
    // The hole has to start where the ink stops. A gap the width of the box
    // alone slides toward a short run and the next word lands on the object.
    for (let i = 0; i < pieces.length - 1; i++) {
      const inkEnd = direction === "ltr" ? pieces[i].left + usedWidth[i] : pieces[i].right - usedWidth[i];
      pieces[i].gapAfter = direction === "ltr"
        ? Math.max(0, pieces[i + 1].left - inkEnd)
        : Math.max(0, inkEnd - pieces[i + 1].right);
    }
    return { pieces, next: index };
  }

  function layoutLineAroundExclusions(
    line: RunAroundRect,
    glyphWidths: readonly number[],
    exclusions: readonly RunAroundRect[],
    minWidth = 0,
    start = 0,
    direction: "rtl" | "ltr" = "rtl",
    fit?: RunAroundFit | null,
  ): RtlLineLayout {
    const split = splitLineAroundExclusions(line, exclusions, minWidth);
    if (split.skip) {
      return { skip: true, skipBottom: runAroundSkipBottom(line, exclusions, minWidth), pieces: [], next: start, leadingGap: 0 };
    }
    const placed = placeGlyphs(glyphWidths, split.segments, start, direction, fit);
    if (!placed.pieces.length && start < glyphWidths.length && split.segments.length) {
      const word = glyphWidths[start];
      const full = line.right - line.left;
      // A token wider than the whole column cannot move to a later line either.
      // Keep it in one piece on the widest side instead of splitting it.
      if (word > full + 1e-6) {
        let widest = split.segments[0];
        for (const segment of split.segments) if (segment.right - segment.left > widest.right - widest.left) widest = segment;
        const leadingGap = direction === "ltr" ? Math.max(0, widest.left - line.left) : Math.max(0, line.right - widest.right);
        return {
          skip: false,
          skipBottom: null,
          pieces: [{ from: start, to: start + 1, left: widest.left, right: widest.right, side: widest.side, gapAfter: 0 }],
          next: start + 1,
          leadingGap,
        };
      }
    }
    const first = placed.pieces[0];
    const leadingGap = first
      ? direction === "ltr" ? Math.max(0, first.left - line.left) : Math.max(0, line.right - first.right)
      : 0;
    return { skip: false, skipBottom: null, pieces: placed.pieces, next: placed.next, leadingGap };
  }

  /** Width still free inside a segment after the natural word advances. */
  function segmentSlack(widths: readonly number[], piece: RunAroundPiece): number {
    let used = 0;
    for (let index = piece.from; index < piece.to; index += 1) used += widths[index];
    return Math.max(0, piece.right - piece.left - used);
  }

  /**
   * Screen sheets are stacked with a gutter the float breaker inserts.
   * A line that does not fit the remaining text area continues at the next
   * sheet's text top. Print coordinates are already one continuous column.
   */
  function snapFlowTop(y: number, lineHeight: number, pages: { stride: number; marginTop: number; contentBottom: number } | null | undefined): number {
    if (!pages || !(pages.stride > 0) || !(lineHeight > 0)) return y;
    let page = Math.max(0, Math.floor(Math.max(0, y) / pages.stride));
    let cursor = y;
    for (let guard = 0; guard < 60; guard += 1) {
      const origin = page * pages.stride;
      const top = origin + pages.marginTop;
      const bottom = origin + pages.contentBottom;
      if (bottom - top + 0.5 < lineHeight) {
        page += 1;
        cursor = page * pages.stride + pages.marginTop;
        continue;
      }
      const lineTop = cursor < top ? top : cursor;
      if (lineTop + lineHeight <= bottom + 0.5) return lineTop;
      page += 1;
      cursor = page * pages.stride + pages.marginTop;
    }
    return cursor;
  }

  function flowPastGlyphs(
    glyphs: readonly FlowGlyph[],
    index: number,
    y: number,
    lineHeight: number,
    edges: (firstLine: boolean, lineTop?: number, lineBottom?: number) => { left: number; right: number },
    direction: "rtl" | "ltr",
    pages: { stride: number; marginTop: number; contentBottom: number } | null | undefined,
  ): number {
    const widths = glyphs.map(glyph => glyph.width);
    for (let guard = 0; index < glyphs.length && guard < 400; guard += 1) {
      y = snapFlowTop(y, lineHeight, pages);
      const edge = edges(false, y, y + lineHeight);
      const line = { left: edge.left, right: edge.right, top: y, bottom: y + lineHeight };
      const plain = layoutLineAroundExclusions(line, widths, [], 0, index, direction);
      if (plain.next === index) break;
      index = plain.next;
      y += lineHeight;
    }
    return y;
  }

  function planRunAroundWidgets(
    glyphs: readonly FlowGlyph[],
    overlapTop: number,
    lineHeight: number,
    edges: (firstLine: boolean, lineTop?: number, lineBottom?: number) => { left: number; right: number },
    exclusions: readonly RunAroundRect[],
    direction: "rtl" | "ltr" = "rtl",
    flow?: FlowPlan | null,
  ): FlowWidget[] {
    const widgets: FlowWidget[] = [];
    if (!glyphs.length || !(lineHeight > 0)) {
      if (flow) flow.endY = overlapTop;
      return widgets;
    }
    const lowest = exclusions.reduce((max, exclusion) => Math.max(max, exclusion.bottom), Number.NEGATIVE_INFINITY);
    const overhang = flow?.verticalOverhang && flow.verticalOverhang > 0 ? flow.verticalOverhang : 0;
    let index = 0;
    let y = overlapTop;
    let first = true;
    const widths = glyphs.map(glyph => glyph.width);
    for (let guard = 0; index < glyphs.length && guard < 400; guard += 1) {
      const snapped = snapFlowTop(y, lineHeight, flow?.pages);
      if (snapped > y + 0.5) y = snapped;
      const edge = edges(first, y, y + lineHeight);
      first = false;
      const line = { left: edge.left, right: edge.right, top: y - overhang, bottom: y + lineHeight + overhang };
      const split = splitLineAroundExclusions(line, exclusions, RUN_AROUND_MIN_SEGMENT_PX);
      const hits = split.skip || split.segments.some(segment => segment.side !== "full");
      if (!hits) {
        if (!(y - overhang < lowest - 0.5)) break;
        const plain = layoutLineAroundExclusions(line, widths, [], 0, index, direction);
        if (plain.next === index) break;
        index = plain.next;
        y += lineHeight;
        if (index >= glyphs.length) break;
        widgets.push({ pos: glyphs[index].pos, kind: "break", size: 0, side: -2 });
        continue;
      }
      const align = flow?.align || "";
      const justifyAll = align === "justify-all";
      const justify = justifyAll || align === "justify";
      const spaceAt = glyphs.map(glyph => !!glyph.space);
      const trial = layoutLineAroundExclusions(line, widths, exclusions, RUN_AROUND_MIN_SEGMENT_PX, index, direction);
      const lastLine = trial.next >= glyphs.length;
      const fit = justify && !lastLine
        ? { minWords: 1, maxExtraPerSpace: RUN_AROUND_MAX_JUSTIFY_EXTRA_PX, spaceAt, allowShortSegments: true }
        : null;
      let layout = fit
        ? layoutLineAroundExclusions(line, widths, exclusions, RUN_AROUND_MIN_SEGMENT_PX, index, direction, fit)
        : trial;
      // Two narrow columns can each hold one word. Skipping every side would
      // drop the whole band; keep the packed trial so text still wraps.
      const packedFallback = !!(fit && (!layout.pieces.length || layout.next === index) && trial.pieces.length);
      if (packedFallback) layout = trial;
      if (layout.skip) {
        const bottom = layout.skipBottom ?? y + lineHeight;
        const rawHeight = Math.max(lineHeight, bottom - y);
        // Skip by Leading: snap the vertical jump beneath an obstacle to an exact
        // integer multiple of the resolved line pitch so baselines stay on grid.
        let height = flow?.skipByLeading
          ? Math.max(lineHeight, Math.ceil((rawHeight - 1e-6) / lineHeight) * lineHeight)
          : rawHeight;
        // Clamp a skip spacer that reaches the current page's content bottom so it
        // finishes the current page cleanly without pushing Page N+1 text downward.
        if (flow?.pages && flow.pages.stride > 0) {
          const page = Math.max(0, Math.floor(Math.max(0, y) / flow.pages.stride));
          const pageBottom = page * flow.pages.stride + flow.pages.contentBottom;
          if (y < pageBottom - 0.5 && y + height > pageBottom + 0.5) {
            height = Math.max(lineHeight, pageBottom - y);
          }
        }
        widgets.push({ pos: glyphs[index].pos, kind: "skip", size: height, side: -2 });
        if (!(height > 0.5) || !(y + height < lowest - 0.5)) break;
        y += height;
        continue;
      }
      if (!layout.pieces.length || layout.next === index) {
        const width = widths[index] ?? 0;
        const full = edge.right - edge.left;
        // The whole word fits a clear line, so drop it below this band instead
        // of leaving one letter beside the box.
        if (index < glyphs.length && width <= full + 1e-6 && y + lineHeight < lowest + lineHeight) {
          widgets.push({ pos: glyphs[index].pos, kind: "break", size: 0, side: -2 });
          y += lineHeight;
          continue;
        }
        break;
      }
      // Non-last justified wrap lines fill each side to its box. The last line
      // of the paragraph stays packed. Extra space goes between words only.
      const lock = justifyAll || (align === "justify" && layout.next < glyphs.length);
      const fill = lock && !packedFallback;
      if (fill) {
        const measuredSpacings = layout.pieces.map(piece => segmentJustify(widths, spaceAt, piece));
        // A line split by an object is still one typographic line. Derive its
        // shared word-space from complete lanes (3+ words), not a narrow
        // one/two-word sliver that would otherwise force excessive expansion.
        const completeLaneSpacings = measuredSpacings.filter((spacing, index) =>
          spacing.spaces > 0 && wordCount(spaceAt, layout.pieces[index].from, layout.pieces[index].to) > 2,
        );
        const commonWordSpacing = completeLaneSpacings.length
          ? Math.min(...completeLaneSpacings.map(spacing => spacing.wordSpacing))
          : 0;
        const pieceSpacings = measuredSpacings.map(spacing => ({
          ...spacing,
          wordSpacing: spacing.spaces > 0 ? Math.min(spacing.wordSpacing, commonWordSpacing) : 0,
        }));
        for (let i = 0; i < layout.pieces.length - 1; i++) {
          const a = layout.pieces[i];
          const b = layout.pieces[i + 1];
          const spacing = pieceSpacings[i];
          const appliedExtra = spacing.wordSpacing > 0.05 ? spacing.spaces * spacing.wordSpacing : 0;
          let edgeSpaces = 0;
          let firstNonSpace = a.from;
          while (firstNonSpace < a.to && spaceAt[firstNonSpace]) {
            edgeSpaces += widths[firstNonSpace];
            firstNonSpace += 1;
          }
          for (let cursor = a.to - 1; cursor >= firstNonSpace && spaceAt[cursor]; cursor -= 1) {
            edgeSpaces += widths[cursor];
          }
          const capacity = a.right - a.left;
          const rendered = spacing.used + appliedExtra + edgeSpaces;
          // Keep the 2px Nastaliq safety allowance absorbed when justified, while
          // still absorbing any unspent slack (e.g. single-word or capped lanes)
          // and subtracting edge spaces that already render before the gap widget.
          const unspent = spacing.wordSpacing > 0.05
            ? Math.max(0, capacity - (spacing.used + appliedExtra) - 2)
            : Math.max(0, capacity - spacing.used);
          const boxGap = direction === "ltr"
            ? Math.max(0, b.left - a.right)
            : Math.max(0, a.left - b.right);
          const renderedAdjustment = unspent - edgeSpaces;
          const exactGap = direction === "ltr"
            ? Math.max(0, b.left - (a.left + rendered))
            : Math.max(0, (a.right - rendered) - b.right);
          a.gapAfter = edgeSpaces > 0 || unspent > 0.01 ? exactGap : Math.max(0, boxGap + renderedAdjustment);
        }
        if (flow && flow.segments) {
          for (let i = 0; i < layout.pieces.length; i++) {
            const piece = layout.pieces[i];
            const spacing = pieceSpacings[i];
            let from = piece.from;
            let to = piece.to;
            while (from < to && spaceAt[from]) from += 1;
            while (to > from && spaceAt[to - 1]) to -= 1;
            if (!(from < to) || !(spacing.wordSpacing > 0.05)) continue;
            flow.segments.push({
              from,
              to,
              width: piece.right - piece.left,
              wordSpacing: spacing.wordSpacing,
              edge: piece.side === "left" ? "left" : "right",
            });
          }
        }
      }
      if (layout.leadingGap > 0.5) widgets.push({ pos: glyphs[layout.pieces[0].from].pos, kind: "gap", size: layout.leadingGap, side: -1.5 });
      for (const piece of layout.pieces) {
        if (piece.gapAfter > 0.5 && piece.to < glyphs.length) {
          let size = piece.gapAfter;
          if (!fill && !flow?.preserveSpaces) {
            for (let cursor = piece.to - 1; cursor >= piece.from && glyphs[cursor].space; cursor -= 1) size += glyphs[cursor].width;
          }
          widgets.push({ pos: glyphs[piece.to].pos, kind: "gap", size, side: fill ? -4 : -1 });
        }
      }
      const tailPiece = layout.pieces[layout.pieces.length - 1];
      const tail = lock && !fill && tailPiece ? segmentSlack(widths, tailPiece) : 0;
      if (tail > 0.5 && layout.next < glyphs.length) {
        widgets.push({ pos: glyphs[layout.next].pos, kind: "gap", size: tail, side: -3 });
      }
      index = layout.next;
      y += lineHeight;
      if (index >= glyphs.length) break;
      widgets.push({ pos: glyphs[index].pos, kind: "break", size: 0, side: -2 });
    }
    if (flow) flow.endY = flowPastGlyphs(glyphs, index, y, lineHeight, edges, direction, flow.pages);
    return widgets;
  }

  function ensureRunAroundBidiGuardStyle(doc: Document | null | undefined): void {
    if (!doc || !doc.head) return;
    if (doc.getElementById("qalam-run-around-bidi-guard")) return;
    const style = doc.createElement("style");
    style.id = "qalam-run-around-bidi-guard";
    // Build CSS escapes via String.fromCharCode so runAroundBrowserProgram()
    // serialization (Function.prototype.toString -> new Function) never loses backslashes.
    const rlm = String.fromCharCode(0x200f);
    const lrm = String.fromCharCode(0x200e);
    style.textContent = [
      `[data-print-run-around="bidi"][data-run-around-dir="rtl"]::before,[data-print-run-around="bidi"][data-run-around-dir="rtl"]::after{content:"${rlm}";}`,
      `[data-print-run-around="bidi"][data-run-around-dir="ltr"]::before,[data-print-run-around="bidi"][data-run-around-dir="ltr"]::after{content:"${lrm}";}`,
      `[data-run-around-bidi="true"][data-run-around-dir="rtl"]::before,[data-run-around-bidi="true"][data-run-around-dir="rtl"]::after{content:"${rlm}";}`,
      `[data-run-around-bidi="true"][data-run-around-dir="ltr"]::before,[data-run-around-bidi="true"][data-run-around-dir="ltr"]::after{content:"${lrm}";}`,
    ].join("");
    doc.head.appendChild(style);
  }

  function printSpacer(widget: FlowWidget, direction: "rtl" | "ltr" = "rtl"): HTMLElement {
    if (widget.kind === "break") {
      const rule = document.createElement("br");
      rule.setAttribute("data-print-run-around", "break");
      rule.setAttribute("aria-hidden", "true");
      return rule;
    }
    const span = document.createElement("span");
    span.setAttribute("aria-hidden", "true");
    span.setAttribute(
      "data-print-run-around",
      widget.kind === "gap" && widget.side === -3 ? "tail" : widget.kind,
    );
    if (widget.kind === "skip") {
      // Match RunAroundLayout: avoid `clear: both` so skip spacers never clear
      // unrelated pagination or image floats.
      span.style.cssText = `display:block;clear:none;width:100%;height:${widget.size}px;margin:0;padding:0;border:0;`;
      return span;
    }
    if (widget.kind === "space") {
      span.setAttribute("data-print-run-around", "space");
      span.style.cssText = `display:inline;padding-inline-start:${widget.size}px;line-height:inherit;vertical-align:baseline;`;
      return span;
    }
    const width = widget.side === -3 || widget.side === -4 || widget.side === -1.5 ? widget.size : widget.size > 2 ? widget.size - 1 : widget.size;
    span.style.cssText = `display:inline-block;width:${width}px;height:0;font-size:0;line-height:0;vertical-align:baseline;unicode-bidi:isolate;direction:ltr;`;
    if (widget.side === -3) return span;
    // Wrap horizontal exclusion gaps in a directional inline guard so UAX #9 never
    // merges opposite-direction runs across the gap (e.g. "Urdu" + [gap] + "2026" in RTL).
    const guard = document.createElement("span");
    guard.setAttribute("aria-hidden", "true");
    guard.setAttribute("data-print-run-around", "bidi");
    guard.setAttribute("data-run-around-dir", direction);
    guard.style.cssText = "display:inline;font-size:0;line-height:0;";
    guard.appendChild(span);
    return guard;
  }

  function parseTransformLinear(transform: string): [number, number, number, number] | null {
    if (!transform || transform === "none") return null;
    const mat = /^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),/.exec(transform);
    if (mat) {
      const a = parseFloat(mat[1]);
      const b = parseFloat(mat[2]);
      const c = parseFloat(mat[3]);
      const d = parseFloat(mat[4]);
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d)) {
        return [a, b, c, d];
      }
    }
    const mat3d = /^matrix3d\(\s*([^)]+)\)/.exec(transform);
    if (mat3d) {
      const vals = mat3d[1].split(",").map(v => parseFloat(v.trim()));
      if (vals.length >= 6 && Number.isFinite(vals[0]) && Number.isFinite(vals[1]) && Number.isFinite(vals[4]) && Number.isFinite(vals[5])) {
        return [vals[0], vals[1], vals[4], vals[5]];
      }
    }
    // Fallback for test environments (e.g. happy-dom/jsdom) that do not serialize
    // `rotate(...)` / `scale(...)` into `matrix(...)`.
    const rot = /rotate\(\s*([-+]?\d*\.?\d+)deg\s*\)/.exec(transform);
    if (rot) {
      const rad = (parseFloat(rot[1]) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      return [cos, sin, -sin, cos];
    }
    return null;
  }

  function accumulatedLinearTransform(el: HTMLElement): [number, number, number, number] {
    let a = 1;
    let b = 0;
    let c = 0;
    let d = 1;
    let cur: HTMLElement | null = el;
    while (cur) {
      const parsed = parseTransformLinear(getComputedStyle(cur).transform);
      if (parsed) {
        const [pa, pb, pc, pd] = parsed;
        const na = pa * a + pc * b;
        const nb = pb * a + pd * b;
        const nc = pa * c + pc * d;
        const nd = pb * c + pd * d;
        a = na;
        b = nb;
        c = nc;
        d = nd;
      }
      cur = cur.parentElement;
    }
    return [a, b, c, d];
  }

  function borderBoxSize(el: HTMLElement, style: CSSStyleDeclaration): { width: number; height: number } {
    const rawW = parseFloat(style.width);
    const rawH = parseFloat(style.height);
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH)) {
      return { width: el.offsetWidth, height: el.offsetHeight };
    }
    if (style.boxSizing === "border-box") {
      return { width: rawW, height: rawH };
    }
    const width = rawW
      + (parseFloat(style.paddingLeft) || 0)
      + (parseFloat(style.paddingRight) || 0)
      + (parseFloat(style.borderLeftWidth) || 0)
      + (parseFloat(style.borderRightWidth) || 0);
    const height = rawH
      + (parseFloat(style.paddingTop) || 0)
      + (parseFloat(style.paddingBottom) || 0)
      + (parseFloat(style.borderTopWidth) || 0)
      + (parseFloat(style.borderBottomWidth) || 0);
    return { width, height };
  }

  function applyStoryRunAround(
    root: HTMLElement,
    exclusions: readonly RunAroundRect[],
    direction: "rtl" | "ltr" = "rtl",
    options?: { contentHeightPx?: number; skipByLeading?: boolean; allowInsideFrame?: boolean } | null,
  ): number {
    root.querySelectorAll("[data-print-run-around]").forEach(node => {
      if (node.getAttribute("data-print-run-around") === "segment") {
        node.replaceWith(...node.childNodes);
      } else {
        node.remove();
      }
    });
    root.normalize();
    if (!exclusions.length) return 0;
    ensureRunAroundBidiGuardStyle(root.ownerDocument);
    const contentHeightPx = options && typeof options.contentHeightPx === "number" && options.contentHeightPx > 0
      ? options.contentHeightPx
      : 0;
    const skipByLeading = options?.skipByLeading === true;
    const allowInsideFrame = options?.allowInsideFrame === true;
    const rootBox = root.getBoundingClientRect();
    // Convert viewport-scaled getBoundingClientRect() deltas back to unscaled
    // local CSS pixels so zoomed editors match 100% Print/PDF coordinates.
    // Use exact float borderBoxSize() for both border-box and content-box roots
    // (avoiding integer root.offsetWidth rounding drift on unscaled Print/PDF stories).
    const rootStyle = getComputedStyle(root);
    const exactBorderWidth = borderBoxSize(root, rootStyle).width;
    const unscaledWidth = Number.isFinite(exactBorderWidth) && exactBorderWidth > 0 ? exactBorderWidth : root.offsetWidth;
    const rawScale = unscaledWidth > 0 && rootBox.width > 0 ? rootBox.width / unscaledWidth : 1;
    const scale = Number.isFinite(rawScale) && rawScale > 0.01 ? (Math.abs(rawScale - 1) < 0.002 ? 1 : rawScale) : 1;
    // When a host floating text frame (or its ancestor) is rotated, viewport
    // getBoundingClientRect() returns rotated AABBs. Recover exact untransformed
    // host-local border-box coordinates by inverting the accumulated 2x2 CSS
    // transform on the exact AABB-center delta between `el` and `root`.
    const rootTransform = allowInsideFrame ? accumulatedLinearTransform(root) : [1, 0, 0, 1] as [number, number, number, number];
    const rootDet = rootTransform[0] * rootTransform[3] - rootTransform[1] * rootTransform[2];
    const isRotatedHost = allowInsideFrame
      && Math.abs(rootDet) > 1e-6
      && (Math.abs(rootTransform[1]) > 1e-4 || Math.abs(rootTransform[2]) > 1e-4 || rootTransform[0] < 0 || rootTransform[3] < 0);
    const rootLocalSize = isRotatedHost ? borderBoxSize(root, rootStyle) : { width: 0, height: 0 };
    const rootCenterX = (rootBox.left + rootBox.right) / 2;
    const rootCenterY = (rootBox.top + rootBox.bottom) / 2;
    const invA = isRotatedHost ? rootTransform[3] / rootDet : 1;
    const invB = isRotatedHost ? -rootTransform[1] / rootDet : 0;
    const invC = isRotatedHost ? -rootTransform[2] / rootDet : 0;
    const invD = isRotatedHost ? rootTransform[0] / rootDet : 1;
    const localBoxOf = (el: HTMLElement, elStyle?: CSSStyleDeclaration): { left: number; right: number; top: number; bottom: number } => {
      const box = el.getBoundingClientRect();
      if (!isRotatedHost) {
        return {
          left: (box.left - rootBox.left) / scale,
          right: (box.right - rootBox.left) / scale,
          top: (box.top - rootBox.top) / scale,
          bottom: (box.bottom - rootBox.top) / scale,
        };
      }
      const st = elStyle ?? getComputedStyle(el);
      const size = borderBoxSize(el, st);
      const dx = (box.left + box.right) / 2 - rootCenterX;
      const dy = (box.top + box.bottom) / 2 - rootCenterY;
      const cx = rootLocalSize.width / 2 + invA * dx + invC * dy;
      const cy = rootLocalSize.height / 2 + invB * dx + invD * dy;
      return {
        left: cx - size.width / 2,
        right: cx + size.width / 2,
        top: cy - size.height / 2,
        bottom: cy + size.height / 2,
      };
    };
    let inserted = 0;
    const breakSelector = '.qalam-page-break, .qalam-section-break-next-page, [data-document-page-break="true"], [data-document-section-break="true"][data-section-break-type="nextPage"]';
    const selector = contentHeightPx > 0
      ? `p, h1, h2, h3, h4, li, table, figure.qalam-document-image, [data-resize-container][data-image-float], ${breakSelector}`
      : "p, h1, h2, h3, h4, li, figure.qalam-document-image, [data-resize-container][data-image-float]";
    const elements = Array.from(root.querySelectorAll<HTMLElement>(selector));
    const inlineTags = " SPAN STRONG EM B I A U S SUB SUP MARK FONT CITE ABBR CODE SMALL BDI BDO Q ";
    const pointAt = (nodes: Text[], index: number) => {
      if (nodes.length === 1) {
        return { node: nodes[0], offset: Math.max(0, Math.min(nodes[0].data.length, index)) };
      }
      let cursor = 0;
      for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
        const len = nodes[nodeIndex].data.length;
        if (index < cursor + len || nodeIndex === nodes.length - 1) {
          return { node: nodes[nodeIndex], offset: Math.max(0, Math.min(len, index - cursor)) };
        }
        cursor += len;
      }
      return { node: nodes[0], offset: 0 };
    };
    const collectRuns = (blockEl: HTMLElement): Text[][] => {
      const runs: Text[][] = [];
      let currentRun: Text[] = [];
      const flushRun = () => { if (currentRun.length) { runs.push(currentRun); currentRun = []; } };
      const walkInline = (el: Node) => {
        const children = el.childNodes;
        for (let childIndex = 0; childIndex < children.length; childIndex += 1) {
          const child = children[childIndex];
          if (child.nodeType === 3) {
            if ((child as Text).data.length) currentRun.push(child as Text);
            continue;
          }
          if (child.nodeType !== 1) continue;
          const tag = (child as Element).tagName;
          if (tag === "BR" || tag === "IMG" || tag === "WBR" || tag === "HR") { flushRun(); continue; }
          if (inlineTags.indexOf(` ${tag} `) < 0) { flushRun(); walkInline(child); flushRun(); continue; }
          walkInline(child);
        }
      };
      walkInline(blockEl);
      flushRun();
      return runs;
    };
    const fontKeyOf = (font: CSSStyleDeclaration): string =>
      `${font.fontFamily}\n${font.fontSize}\n${font.fontWeight}\n${font.fontStyle}\n${font.letterSpacing}\n${font.wordSpacing}\n${font.fontFeatureSettings || ""}\n${font.fontVariantLigatures || ""}\n${font.textRendering || ""}`;
    const resolveRunFonts = (run: readonly Text[], blockEl: HTMLElement, blockStyle: CSSStyleDeclaration) => {
      const seenElFont = new Map<Element, CSSStyleDeclaration>();
      const fonts: CSSStyleDeclaration[] = [];
      const fontSigParts: string[] = [blockStyle.direction, blockStyle.textRendering];
      for (const node of run) {
        const parent = node.parentElement;
        let font = blockStyle;
        if (parent && parent !== blockEl) {
          const cachedFont = seenElFont.get(parent);
          if (cachedFont) font = cachedFont;
          else {
            font = getComputedStyle(parent);
            seenElFont.set(parent, font);
          }
        }
        fonts.push(font);
        fontSigParts.push(fontKeyOf(font));
        fontSigParts.push(node.data);
      }
      return { fonts, cacheKey: fontSigParts.join("\n") };
    };
    const buildRunRow = (run: readonly Text[], blockStyle: CSSStyleDeclaration, fonts: readonly CSSStyleDeclaration[]) => {
      const row = document.createElement("div");
      row.setAttribute("aria-hidden", "true");
      row.style.cssText = `white-space:nowrap;direction:${blockStyle.direction};text-align:start;text-rendering:${blockStyle.textRendering};`;
      const copies: Text[] = [];
      for (let i = 0; i < run.length; i += 1) {
        const node = run[i];
        const font = fonts[i] ?? blockStyle;
        const span = document.createElement("span");
        span.style.fontFamily = font.fontFamily;
        span.style.fontSize = font.fontSize;
        span.style.fontWeight = font.fontWeight;
        span.style.fontStyle = font.fontStyle;
        span.style.letterSpacing = font.letterSpacing;
        span.style.wordSpacing = font.wordSpacing;
        if (font.fontFeatureSettings) span.style.fontFeatureSettings = font.fontFeatureSettings;
        if (font.fontVariantLigatures) span.style.fontVariantLigatures = font.fontVariantLigatures;
        if (font.textRendering) span.style.textRendering = font.textRendering;
        span.textContent = node.data;
        row.appendChild(span);
        copies.push(span.firstChild as Text);
      }
      return { row, copies };
    };
    const measureRunWidths = (
      copies: Text[],
      joined: string,
      dirStr: string,
      fontSize: number,
      sharedRange: Range,
    ): { widths: number[]; probePainted: number } => {
      let probePainted = 0;
      if (isRotatedHost) {
        for (const node of copies) {
          if (!node.data.trim()) continue;
          sharedRange.setStart(node, 0);
          sharedRange.setEnd(node, Math.min(1, node.data.length));
          for (const rect of sharedRange.getClientRects()) probePainted = Math.max(probePainted, rect.height);
        }
      }
      const widths: number[] = [];
      if (!copies.length || !joined.length) return { widths, probePainted };
      const bidiRe = dirStr === "ltr"
        ? /[\u0590-\u08FF\uFB1D-\uFEFF\u200F\u202A-\u202E\u2066-\u2069]/
        : /[A-Za-z0-9\u200E\u202A-\u202E\u2066-\u2069]/;
      const hasAnyBidi = bidiRe.test(joined);
      const maxSpaceAdvance = Math.max(12, fontSize);
      const maxWordAdvance = Math.max(240, fontSize * 18);
      const tokens: Array<{ offset: number; end: number; blank: boolean; hasBidi: boolean }> = [];
      for (let offset = 0; offset < joined.length && tokens.length < 8000;) {
        const end = wordEnd(joined, offset);
        const slice = joined.slice(offset, end);
        tokens.push({
          offset,
          end,
          blank: !slice.trim(),
          hasBidi: hasAnyBidi ? bidiRe.test(slice) : false,
        });
        offset = end;
      }
      sharedRange.setStart(copies[0], 0);
      sharedRange.collapse(true);
      let startLeft = sharedRange.getBoundingClientRect().left;
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i];
        const finish = pointAt(copies, tok.end);
        sharedRange.setStart(finish.node, finish.offset);
        sharedRange.collapse(true);
        const endLeft = sharedRange.getBoundingClientRect().left;
        const advance = Math.abs(endLeft - startLeft);
        const reversed = dirStr !== "ltr" ? endLeft > startLeft : endLeft < startLeft;
        const neighborBidi = tok.hasBidi || (i > 0 && tokens[i - 1].hasBidi) || (i + 1 < tokens.length && tokens[i + 1].hasBidi);
        const anomalous = reversed
          || (tok.blank
            ? (advance <= 0 || advance > maxSpaceAdvance)
            : (advance <= 0 || advance > maxWordAdvance));
        if (!neighborBidi && !anomalous) {
          widths.push(advance);
        } else {
          const start = pointAt(copies, tok.offset);
          sharedRange.setStart(start.node, start.offset);
          sharedRange.setEnd(finish.node, finish.offset);
          const rects = [...sharedRange.getClientRects()];
          let ink = 0;
          let minLeft = Number.POSITIVE_INFINITY;
          let maxRight = Number.NEGATIVE_INFINITY;
          const byLine = new Map<number, { min: number; max: number }>();
          for (const rect of rects) {
            if (rect.width <= 0) continue;
            minLeft = Math.min(minLeft, rect.left);
            maxRight = Math.max(maxRight, rect.right);
            const key = Math.round(rect.top);
            const band = byLine.get(key) ?? { min: rect.left, max: rect.right };
            band.min = Math.min(band.min, rect.left);
            band.max = Math.max(band.max, rect.right);
            byLine.set(key, band);
          }
          for (const band of byLine.values()) ink = Math.max(ink, band.max - band.min);
          const caretOnToken = ink > 0
            && startLeft >= minLeft - 6 && startLeft <= maxRight + 6
            && endLeft >= minLeft - 6 && endLeft <= maxRight + 6;
          widths.push(
            tok.blank
              ? (advance > 0 && advance <= maxSpaceAdvance ? advance : ink)
              : (advance > 0 && caretOnToken ? advance : ink),
          );
        }
        startLeft = endLeft;
      }
      return { widths, probePainted };
    };

    // Batch-measure all unique inline runs across potentially wrapping blocks in ONE
    // offscreen probe before mutating any paragraph DOM (eliminates N full-DOM relayouts).
    const runWidthCache = new Map<string, { widths: number[]; probePainted: number }>();
    const preBatch: Array<{ cacheKey: string; copies: Text[]; joined: string; dirStr: string; fontSize: number }> = [];
    const preBatchKeys = new Set<string>();
    const preProbe = document.createElement("div");
    preProbe.setAttribute("aria-hidden", "true");
    preProbe.style.cssText = "position:fixed;left:-100000px;top:0;white-space:nowrap;opacity:0;pointer-events:none;";
    const maxExclLeft = Math.max(...exclusions.map(e => e.right));
    const minExclLeft = Math.min(...exclusions.map(e => e.left));
    const minExclTop = Math.min(...exclusions.map(e => e.top));
    const maxExclBottom = Math.max(...exclusions.map(e => e.bottom));
    for (const el of elements) {
      if (!allowInsideFrame && el.closest("[data-pdf-frame-source], [data-print-frame], [data-print-object-page]")) continue;
      if (el.closest("table") && el.tagName !== "TABLE") continue;
      if (el.tagName === "LI" && el.querySelector("p, h1, h2, h3, h4")) continue;
      if (el.tagName === "TABLE" || el.matches("figure.qalam-document-image, [data-resize-container][data-image-float]")) continue;
      if (contentHeightPx > 0 && el.matches(breakSelector)) continue;
      const b = localBoxOf(el);
      if (b.right <= minExclLeft - 20 || b.left >= maxExclLeft + 20) continue;
      if (b.top - 40 > maxExclBottom || (contentHeightPx === 0 && b.bottom + 40 < minExclTop)) continue;
      const st = getComputedStyle(el);
      const runs = collectRuns(el);
      const fs = parseFloat(st.fontSize) || 16;
      for (const run of runs) {
        const joined = run.map(n => n.data).join("");
        const resolved = resolveRunFonts(run, el, st);
        if (!preBatchKeys.has(resolved.cacheKey)) {
          preBatchKeys.add(resolved.cacheKey);
          const built = buildRunRow(run, st, resolved.fonts);
          preProbe.appendChild(built.row);
          preBatch.push({ cacheKey: resolved.cacheKey, copies: built.copies, joined, dirStr: st.direction, fontSize: fs });
        }
      }
    }
    if (preBatch.length) {
      document.body.appendChild(preProbe);
      const batchRange = document.createRange();
      for (const item of preBatch) {
        runWidthCache.set(
          item.cacheKey,
          measureRunWidths(item.copies, item.joined, item.dirStr, item.fontSize, batchRange),
        );
      }
      preProbe.remove();
    }

    let pageShift = 0;
    let seenContent = false;
    let lastBottomVirtual = 0;
    let forcedPage: number | null = null;
    const imageFloats: Array<{ side: "left" | "right"; left: number; right: number; top: number; bottom: number }> = [];
    const liveSampleRange = document.createRange();
    for (const el of elements) {
      if (!allowInsideFrame && el.closest("[data-pdf-frame-source], [data-print-frame], [data-print-object-page]")) continue;
      if (el.closest("table") && el.tagName !== "TABLE") continue;
      if (el.tagName === "LI" && el.querySelector("p, h1, h2, h3, h4")) continue;
      if (contentHeightPx > 0 && el.matches(breakSelector)) {
        if (seenContent) {
          forcedPage = forcedPage !== null
            ? forcedPage + 1
            : Math.floor(Math.max(0, lastBottomVirtual - 0.5) / contentHeightPx) + 1;
        }
        continue;
      }
      const elStyle = getComputedStyle(el);
      const localBounds = localBoxOf(el, elStyle);
      const domTop = localBounds.top;
      const domBottom = localBounds.bottom;
      if (contentHeightPx > 0 && forcedPage !== null) {
        pageShift = forcedPage * contentHeightPx - domTop;
        forcedPage = null;
      }
      seenContent = true;
      const blockTop = domTop + pageShift;
      const blockBottom = domBottom + pageShift;
      if (el.tagName === "TABLE") {
        lastBottomVirtual = Math.max(lastBottomVirtual, blockBottom);
        continue;
      }
      if (el.matches("figure.qalam-document-image, [data-resize-container][data-image-float]")) {
        const floatStyle = elStyle;
        const side = floatStyle.cssFloat === "left" ? "left" : floatStyle.cssFloat === "right" ? "right" : null;
        if (side) {
          imageFloats.push({
            side,
            left: localBounds.left - (parseFloat(floatStyle.marginLeft) || 0),
            right: localBounds.right + (parseFloat(floatStyle.marginRight) || 0),
            top: blockTop - (parseFloat(floatStyle.marginTop) || 0),
            bottom: blockBottom + (parseFloat(floatStyle.marginBottom) || 0),
          });
        }
        lastBottomVirtual = Math.max(lastBottomVirtual, blockBottom);
        continue;
      }
      const block = el;
      const style = elStyle;
      const padLeft = parseFloat(style.paddingLeft) || 0;
      const padRight = parseFloat(style.paddingRight) || 0;
      const contentLeft = localBounds.left + padLeft;
      const contentRight = localBounds.right - padRight;
      if (!(contentRight > contentLeft)) {
        lastBottomVirtual = Math.max(lastBottomVirtual, blockBottom);
        continue;
      }
      const cssLineHeight = parseFloat(style.lineHeight);
      const fallbackLineHeight = parseFloat(style.fontSize) || 16;
      let lineHeight = resolveRunAroundLinePitch(cssLineHeight, 0, fallbackLineHeight);
      let reachBottom = blockBottom;
      if (contentHeightPx > 0 && lineHeight > 0 && lineHeight < contentHeightPx) {
        const startPage = Math.floor(Math.max(0, blockTop) / contentHeightPx);
        const endPage = Math.floor(Math.max(0, blockBottom - 0.5) / contentHeightPx);
        if (endPage > startPage) {
          reachBottom = blockBottom + (endPage - startPage) * lineHeight;
          const nextEndPage = Math.floor(Math.max(0, reachBottom - 0.5) / contentHeightPx);
          if (nextEndPage > endPage) reachBottom += (nextEndPage - endPage) * lineHeight;
        }
      }
      const coarseOverhang = Math.max(0, fallbackLineHeight);
      if (!exclusions.some(exclusion => exclusion.top < reachBottom + coarseOverhang && exclusion.bottom > blockTop - coarseOverhang && exclusion.left < contentRight && exclusion.right > contentLeft)) {
        lastBottomVirtual = Math.max(lastBottomVirtual, blockBottom);
        continue;
      }
      const glyphs: Array<{ pos: number; width: number; node: Text; offset: number; space?: boolean }> = [];
      let painted = 0;
      const runs = collectRuns(block);
      const fallbackWidth = (parseFloat(style.fontSize) || 16) * 0.5;
      for (const run of runs) {
        if (glyphs.length >= 8000) break;
        const joined = run.map(node => node.data).join("");
        const resolved = resolveRunFonts(run, block, style);
        let measured = runWidthCache.get(resolved.cacheKey);
        if (!measured) {
          const built = buildRunRow(run, style, resolved.fonts);
          const singleProbe = document.createElement("div");
          singleProbe.setAttribute("aria-hidden", "true");
          singleProbe.style.cssText = "position:fixed;left:-100000px;top:0;white-space:nowrap;opacity:0;pointer-events:none;";
          singleProbe.appendChild(built.row);
          document.body.appendChild(singleProbe);
          measured = measureRunWidths(built.copies, joined, style.direction, parseFloat(style.fontSize) || 16, liveSampleRange);
          singleProbe.remove();
          runWidthCache.set(resolved.cacheKey, measured);
        }
        if (isRotatedHost) {
          painted = Math.max(painted, measured.probePainted);
        } else {
          for (const node of run) {
            if (!node.data.trim()) continue;
            liveSampleRange.setStart(node, 0);
            liveSampleRange.setEnd(node, Math.min(1, node.data.length));
            for (const rect of liveSampleRange.getClientRects()) painted = Math.max(painted, rect.height / scale);
          }
        }
        let unit = 0;
        for (let offset = 0; offset < joined.length && glyphs.length < 8000;) {
          const end = wordEnd(joined, offset);
          const live = pointAt(run, offset);
          const slice = joined.slice(offset, end);
          const blank = !slice.trim();
          const shaped = measured.widths[unit] ?? 0;
          glyphs.push({ pos: glyphs.length, width: shaped > 0 ? Math.round(shaped * 100) / 100 : (blank ? 0 : fallbackWidth), node: live.node, offset: live.offset, space: blank });
          offset = end;
          unit += 1;
        }
      }
      lineHeight = resolveRunAroundLinePitch(cssLineHeight, painted, fallbackLineHeight);
      const verticalOverhang = painted > lineHeight + 0.5 ? (painted - lineHeight) / 2 : 0;
      if (
        !glyphs.length
        || !exclusions.some(exclusion =>
          exclusion.top < reachBottom + verticalOverhang
          && exclusion.bottom > blockTop - verticalOverhang
          && exclusion.left < contentRight
          && exclusion.right > contentLeft,
        )
      ) {
        lastBottomVirtual = Math.max(lastBottomVirtual, blockBottom);
        continue;
      }
      const tagged = block.getAttribute("data-text-align");
      const alignName = tagged || (style.textAlign === "justify" && style.textAlignLast === "justify" ? "justify-all" : style.textAlign);
      if (alignName === "justify" || alignName === "justify-all") block.style.setProperty("text-justify", "inter-word");
      const blockDirAttr = block.getAttribute("dir") || block.style.direction || style.direction;
      const blockDirection: "rtl" | "ltr" = blockDirAttr === "ltr" ? "ltr" : blockDirAttr === "rtl" ? "rtl" : direction;
      // If a wrapped paragraph uses `unicode-bidi: plaintext`, UAX #9 treats every
      // inserted `<br>` as a fresh bidi paragraph whose base direction would flip
      // whenever a continuation line happens to begin with an opposite-script word
      // (e.g. "Urdu 2026" at the start of line 4 in an RTL frame). Lock the block
      // to its resolved `blockDirection` so every wrapped line keeps the same base direction.
      if (style.unicodeBidi === "plaintext") {
        block.style.direction = blockDirection;
        block.style.unicodeBidi = "isolate";
      }
      const indent = parseFloat(style.textIndent) || 0;
      const justifySegments: Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> = [];
      const preserveSpaces = allowInsideFrame
        && (style.whiteSpace === "pre-wrap" || style.whiteSpace === "pre" || style.whiteSpace === "break-spaces");
      const flow: FlowPlan = {
        pages: contentHeightPx > 0 ? { stride: contentHeightPx, marginTop: 0, contentBottom: contentHeightPx } : null,
        align: alignName,
        skipByLeading,
        preserveSpaces,
        verticalOverhang,
        segments: justifySegments,
      };
      const planned = planRunAroundWidgets(
        glyphs,
        blockTop,
        lineHeight,
        (firstLine, lineTop, lineBottom) => {
          let left = contentLeft;
          let right = contentRight;
          if (typeof lineTop === "number" && typeof lineBottom === "number" && imageFloats.length) {
            for (const fl of imageFloats) {
              if (lineBottom <= fl.top + 0.5 || lineTop >= fl.bottom - 0.5) continue;
              if (fl.side === "left") left = Math.max(left, fl.right);
              else right = Math.min(right, fl.left);
            }
            if (!(left < right)) {
              left = contentLeft;
              right = contentRight;
            }
          }
          if (!firstLine || !indent) return { left, right };
          return blockDirection === "rtl"
            ? { left, right: right - indent }
            : { left: left + indent, right };
        },
        exclusions,
        blockDirection,
        flow,
      );
      const spaceSpacing = new Map<number, number>();
      for (const seg of justifySegments) {
        for (let i = seg.from; i < seg.to; i += 1) {
          if (glyphs[i]?.space) spaceSpacing.set(i, seg.wordSpacing);
        }
      }
      const widgetsByPos = new Map<number, FlowWidget[]>();
      for (const widget of planned) {
        const list = widgetsByPos.get(widget.pos) ?? [];
        list.push(widget);
        widgetsByPos.set(widget.pos, list);
      }
      // Mutate in strictly descending glyph order so splitting or wrapping a
      // later glyph never invalidates the node/offset of an earlier glyph.
      for (let i = glyphs.length - 1; i >= 0; i -= 1) {
        const glyph = glyphs[i];
        const spacing = spaceSpacing.get(i);
        if (spacing !== undefined && glyph?.space && glyph.node?.parentNode) {
          const startOffset = Math.min(glyph.offset, glyph.node.data.length);
          const end = Math.min(glyph.node.data.length, Math.max(startOffset + 1, wordEnd(glyph.node.data, startOffset)));
          if (end > startOffset) {
            try {
              const range = document.createRange();
              range.setStart(glyph.node, startOffset);
              range.setEnd(glyph.node, end);
              const span = document.createElement("span");
              span.setAttribute("data-print-run-around", "segment");
              span.style.cssText = `padding-inline-start:${spacing}px`;
              range.surroundContents(span);
              inserted += 1;
            } catch {
              /* a non-split boundary could not be wrapped cleanly */
            }
          }
        }
        const atPos = widgetsByPos.get(i);
        if (atPos && glyph?.node?.parentNode) {
          atPos.sort((a, b) => a.side - b.side);
          const splitOffset = Math.min(glyph.offset, glyph.node.data.length);
          const host = splitOffset === 0 ? glyph.node : glyph.node.splitText(splitOffset);
          for (const widget of atPos) {
            host.parentNode?.insertBefore(printSpacer(widget, blockDirection), host);
            inserted += 1;
          }
        }
      }
      const postBottom = localBoxOf(block).bottom + pageShift;
      lastBottomVirtual = Math.max(lastBottomVirtual, postBottom, flow.endY ?? 0);
    }
    return inserted;
  }

  return {
    ["RUN_AROUND_MIN_SEGMENT_PX"]: RUN_AROUND_MIN_SEGMENT_PX,
    ["resolveRunAroundLinePitch"]: resolveRunAroundLinePitch,
    ["verticalOverlap"]: verticalOverlap,
    ["mergeIntervals"]: mergeIntervals,
    ["segmentSide"]: segmentSide,
    ["isClusterExtender"]: isClusterExtender,
    ["graphemeEnd"]: graphemeEnd,
    ["wordEnd"]: wordEnd,
    ["polygonHorizontalSpanInBand"]: polygonHorizontalSpanInBand,
    ["splitLineAroundExclusions"]: splitLineAroundExclusions,
    ["runAroundSkipBottom"]: runAroundSkipBottom,
    ["layoutLineAroundExclusions"]: layoutLineAroundExclusions,
    ["planRunAroundWidgets"]: planRunAroundWidgets,
    ["applyStoryRunAround"]: applyStoryRunAround,
  };
}

const runAroundEngine = runAroundEngineFactory();

export const RUN_AROUND_MIN_SEGMENT_PX: number = runAroundEngine.RUN_AROUND_MIN_SEGMENT_PX;
export const resolveRunAroundLinePitch: (
  cssLineHeight: number,
  paintedLineHeight: number,
  fallbackLineHeight?: number,
) => number = runAroundEngine.resolveRunAroundLinePitch;
export const verticalOverlap: (a: RunAroundRect, b: RunAroundRect) => boolean = runAroundEngine.verticalOverlap;
export const mergeIntervals: (intervals: Array<[number, number]>) => Array<[number, number]> = runAroundEngine.mergeIntervals;
export const segmentSide: (left: number, right: number, blocked: Array<[number, number]>) => RunAroundSide = runAroundEngine.segmentSide;
export const isClusterExtender: (code: number) => boolean = runAroundEngine.isClusterExtender;
export const graphemeEnd: (text: string, index: number) => number = runAroundEngine.graphemeEnd;
export const wordEnd: (text: string, index: number) => number = runAroundEngine.wordEnd;
export const polygonHorizontalSpanInBand: (
  polygon: ReadonlyArray<readonly [number, number]>,
  bandTop: number,
  bandBottom: number,
) => [number, number] | null = runAroundEngine.polygonHorizontalSpanInBand;
export const splitLineAroundExclusions: (line: RunAroundRect, exclusions: readonly RunAroundRect[], minWidth?: number) => SplitLine = runAroundEngine.splitLineAroundExclusions;
export const runAroundSkipBottom: (line: RunAroundRect, exclusions: readonly RunAroundRect[], minWidth?: number) => number = runAroundEngine.runAroundSkipBottom;
export const layoutLineAroundExclusions: (
  line: RunAroundRect,
  glyphWidths: readonly number[],
  exclusions: readonly RunAroundRect[],
  minWidth?: number,
  start?: number,
  direction?: "rtl" | "ltr",
  fit?: { minWords: number; maxExtraPerSpace: number; spaceAt: readonly boolean[] } | null,
) => RtlLineLayout = runAroundEngine.layoutLineAroundExclusions;
export const planRunAroundWidgets: (
  glyphs: readonly FlowGlyph[],
  overlapTop: number,
  lineHeight: number,
  edges: (firstLine: boolean, lineTop?: number, lineBottom?: number) => { left: number; right: number },
  exclusions: readonly RunAroundRect[],
  direction?: "rtl" | "ltr",
  flow?: FlowPlan | null,
) => FlowWidget[] = runAroundEngine.planRunAroundWidgets;
export const applyStoryRunAround: (
  root: HTMLElement,
  exclusions: readonly RunAroundRect[],
  direction?: "rtl" | "ltr",
  options?: { contentHeightPx?: number; skipByLeading?: boolean; allowInsideFrame?: boolean } | null,
) => number = runAroundEngine.applyStoryRunAround;

/** Script for Puppeteer. The factory source includes placeGlyphs and the planner. */
export function runAroundBrowserProgram(): string {
  return `const __runAround=(${runAroundEngineFactory.toString()})();\nfunction applyStoryRunAround(root,exclusions,direction,options){return __runAround["applyStoryRunAround"](root,exclusions,direction,options);}\n`;
}

/** RTL wrapper kept for existing callers. */
export function layoutRtlLineAroundExclusions(
  line: RunAroundRect,
  glyphWidths: readonly number[],
  exclusions: readonly RunAroundRect[],
  minWidth = 0,
  start = 0,
): RtlLineLayout {
  return layoutLineAroundExclusions(line, glyphWidths, exclusions, minWidth, start, "rtl");
}
