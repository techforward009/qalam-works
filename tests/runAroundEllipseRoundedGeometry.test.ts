import { describe, expect, it } from "vitest";
import {
  CONTOUR_MAX_ERROR_MM,
  circumscribedEllipsePolygon,
  circumscribedRoundRectPolygon,
  planRunAroundWidgets,
  polygonHorizontalSpanInBand,
  rotatedEllipsePolygonMm,
  rotatedRoundRectPolygonMm,
  runAroundExclusionMm,
  runAroundExclusionPx,
  runAroundFrameExclusionsPx,
  splitLineAroundExclusions,
} from "../app/tools/document-studio/utils/runAroundFlow";
import { wrappingFramesForTarget } from "../app/tools/document-studio/utils/runAround";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";

const PX_PER_MM = 96 / 25.4;

function makeShapeFrame(overrides: Partial<StudioFrame> & { marginMm?: number } = {}): StudioFrame {
  const { marginMm, ...rest } = overrides;
  const m = marginMm ?? 2;
  return {
    id: rest.id ?? "shape-1",
    kind: rest.kind ?? "ellipse",
    page: rest.page ?? 1,
    xMm: rest.xMm ?? 40,
    yMm: rest.yMm ?? 40,
    wMm: rest.wMm ?? 40,
    hMm: rest.hMm ?? 24,
    flip: rest.flip ?? false,
    text: rest.text ?? "",
    runAround: rest.runAround ?? true,
    runAroundLeftMm: rest.runAroundLeftMm ?? m,
    runAroundRightMm: rest.runAroundRightMm ?? m,
    runAroundTopMm: rest.runAroundTopMm ?? m,
    runAroundBottomMm: rest.runAroundBottomMm ?? m,
    angle1Deg: rest.angle1Deg ?? 0,
    ...rest,
  };
}

/** Point-in-convex-polygon test (allows tiny numerical tolerance on edges). */
function pointInsideOrOnConvexPolygon(
  px: number,
  py: number,
  poly: ReadonlyArray<readonly [number, number]>,
  tol = 1e-6,
): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const cross = (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
    if (Math.abs(cross) <= tol) continue;
    if (sign === 0) sign = cross > 0 ? 1 : -1;
    else if ((cross > 0 ? 1 : -1) !== sign) return false;
  }
  return true;
}

describe("Phase 9 — Rotation-Aware Ellipse and Rounded Rectangle Text Wrapping", () => {
  describe("Ellipse geometry & accuracy", () => {
    const ellipseAngles = [0, 15, 30, 45, 60, 90, -30];

    it.each(ellipseAngles)(
      "strictly contains the true ellipse with max radial error <= CONTOUR_MAX_ERROR_MM at %i°",
      (deg) => {
        const cx = 70;
        const cy = 60;
        const rx = 28;
        const ry = 14;
        const poly = circumscribedEllipsePolygon(cx, cy, rx, ry, deg);
        expect(poly.length).toBeGreaterThanOrEqual(24);
        expect(poly.length).toBeLessThanOrEqual(96);

        const rad = (-deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        // 1. Every sampled point on the true rotated ellipse must lie inside/on the polygon (conservative).
        for (let i = 0; i < 180; i += 1) {
          const theta = (2 * Math.PI * i) / 180;
          const lx = rx * Math.cos(theta);
          const ly = ry * Math.sin(theta);
          const px = cx + lx * cos - ly * sin;
          const py = cy + lx * sin + ly * cos;
          expect(pointInsideOrOnConvexPolygon(px, py, poly)).toBe(true);
        }

        // 2. Every vertex must be within CONTOUR_MAX_ERROR_MM of the true ellipse boundary.
        const invRad = (deg * Math.PI) / 180;
        const icos = Math.cos(invRad);
        const isin = Math.sin(invRad);
        for (const [vx, vy] of poly) {
          const dx = vx - cx;
          const dy = vy - cy;
          const lx = dx * icos - dy * isin;
          const ly = dx * isin + dy * icos;
          // Radial scale factor s = sqrt((lx/rx)^2 + (ly/ry)^2) >= 1
          const s = Math.hypot(lx / rx, ly / ry);
          expect(s).toBeGreaterThanOrEqual(1 - 1e-6);
          const radialOvershootMm = Math.hypot(lx, ly) * (1 - 1 / s);
          expect(radialOvershootMm).toBeLessThanOrEqual(CONTOUR_MAX_ERROR_MM + 1e-4);
        }
      },
    );

    it("supports circle, wide ellipse, tall ellipse, small and large radii without AABB inflation", () => {
      const cases = [
        { name: "circle", wMm: 30, hMm: 30, angle1Deg: 35 },
        { name: "wide", wMm: 60, hMm: 20, angle1Deg: 30 },
        { name: "tall", wMm: 20, hMm: 60, angle1Deg: -30 },
        { name: "small", wMm: 8, hMm: 6, angle1Deg: 45 },
        { name: "large", wMm: 110, hMm: 50, angle1Deg: 20 },
      ];
      for (const c of cases) {
        const frame = makeShapeFrame({ kind: "ellipse", wMm: c.wMm, hMm: c.hMm, angle1Deg: c.angle1Deg, marginMm: 1 });
        const ex = runAroundExclusionPx(frame, 1122);
        expect(ex, c.name).not.toBeNull();
        expect(ex!.polygon?.length).toBeGreaterThanOrEqual(24);
        const fullWidth = ex!.right - ex!.left;
        // Band near the top pole must be significantly narrower than the full AABB width (no AABB inflation).
        const topSpan = polygonHorizontalSpanInBand(ex!.polygon!, ex!.top + 1, ex!.top + 4);
        expect(topSpan, c.name).not.toBeNull();
        expect(topSpan![1] - topSpan![0]).toBeLessThan(fullWidth * 0.65);
      }
    });

    it("handles multiple overlapping ellipses combined with rectangular wrapping objects", () => {
      const e1 = makeShapeFrame({ id: "e1", kind: "ellipse", xMm: 35, yMm: 40, wMm: 32, hMm: 22, angle1Deg: 30 });
      const e2 = makeShapeFrame({ id: "e2", kind: "picture-ellipse", xMm: 55, yMm: 44, wMm: 28, hMm: 24, angle1Deg: -20 });
      const rect = makeShapeFrame({ id: "r1", kind: "rect", xMm: 110, yMm: 42, wMm: 26, hMm: 22, angle1Deg: 15 });
      const exs = [e1, e2, rect].map(f => runAroundExclusionPx(f, 1122)!);
      expect(exs.every(Boolean)).toBe(true);
      const midY = 52 * PX_PER_MM;
      const split = splitLineAroundExclusions(
        { left: 10 * PX_PER_MM, right: 190 * PX_PER_MM, top: midY - 8, bottom: midY + 8 },
        exs,
        16,
      );
      expect(split.skip).toBe(false);
      expect(split.segments.length).toBe(3); // left of e1, between e2 and rect, right of rect
    });
  });

  describe("Rounded rectangle geometry & accuracy", () => {
    it("treats roundnessMm=0 as a backward-compatible exact 4-vertex rectangle", () => {
      const rr0 = makeShapeFrame({ kind: "round-rect", wMm: 40, hMm: 26, roundnessMm: 0, angle1Deg: 30, marginMm: 2 });
      const poly = rotatedRoundRectPolygonMm(rr0);
      expect(poly).toHaveLength(4);
      const unrot = runAroundExclusionMm(makeShapeFrame({ kind: "round-rect", roundnessMm: 0, angle1Deg: 0, marginMm: 2 }));
      expect(unrot!.radius).toBe(0);
    });

    const rrAngles = [0, 30, 45, 90, -30];

    it.each(rrAngles)(
      "preserves straight central edges and conservative curved corners at %i°",
      (deg) => {
        const w = 50;
        const h = 30;
        const r = 8;
        const cx = 80;
        const cy = 65;
        const poly = circumscribedRoundRectPolygon(cx, cy, -w / 2, w / 2, -h / 2, h / 2, r, deg);
        expect(poly.length).toBeGreaterThanOrEqual(16);

        const rad = (-deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const invRad = (deg * Math.PI) / 180;
        const icos = Math.cos(invRad);
        const isin = Math.sin(invRad);

        // Sample boundary of true rounded rectangle (straight edges + 4 corner arcs)
        const truePts: Array<[number, number]> = [
          [0, -h / 2], [0, h / 2], [-w / 2, 0], [w / 2, 0],
        ];
        const cornerCenters: Array<[number, number, number]> = [
          [w / 2 - r, -h / 2 + r, -Math.PI / 2],
          [w / 2 - r, h / 2 - r, 0],
          [-w / 2 + r, h / 2 - r, Math.PI / 2],
          [-w / 2 + r, -h / 2 + r, Math.PI],
        ];
        for (const [ccx, ccy, a0] of cornerCenters) {
          for (let j = 0; j <= 18; j += 1) {
            const a = a0 + (Math.PI / 2) * (j / 18);
            truePts.push([ccx + r * Math.cos(a), ccy + r * Math.sin(a)]);
          }
        }
        for (const [lx, ly] of truePts) {
          const px = cx + lx * cos - ly * sin;
          const py = cy + lx * sin + ly * cos;
          expect(pointInsideOrOnConvexPolygon(px, py, poly)).toBe(true);
        }

        // Verify max radial overshoot on every corner vertex <= CONTOUR_MAX_ERROR_MM
        for (const [vx, vy] of poly) {
          const dx = vx - cx;
          const dy = vy - cy;
          const lx = dx * icos - dy * isin;
          const ly = dx * isin + dy * icos;
          const clampedX = Math.max(-(w / 2 - r), Math.min(w / 2 - r, lx));
          const clampedY = Math.max(-(h / 2 - r), Math.min(h / 2 - r, ly));
          const distFromInnerBox = Math.hypot(lx - clampedX, ly - clampedY);
          expect(distFromInnerBox).toBeGreaterThanOrEqual(r - 1e-5);
          expect(distFromInnerBox - r).toBeLessThanOrEqual(CONTOUR_MAX_ERROR_MM + 1e-4);
        }
      },
    );

    it("supports small, large, and maximum valid corner radii", () => {
      for (const roundnessMm of [1.5, 6.35, 12, 999]) {
        const frame = makeShapeFrame({
          kind: "picture-round-rect",
          wMm: 40,
          hMm: 24,
          roundnessMm,
          angle1Deg: 45,
          marginMm: 2,
        });
        const ex = runAroundExclusionPx(frame, 1122);
        expect(ex).not.toBeNull();
        expect(ex!.polygon!.length).toBeGreaterThanOrEqual(16);
        // Apex band of a 45° rounded rectangle must be narrower than its full rotated AABB
        const fullW = ex!.right - ex!.left;
        const apex = polygonHorizontalSpanInBand(ex!.polygon!, ex!.top + 1, ex!.top + 5);
        expect(apex).not.toBeNull();
        expect(apex![1] - apex![0]).toBeLessThan(fullW * 0.55);
      }
    });

    it("combines multiple rounded rectangles with ellipse and ordinary rectangle", () => {
      const rr1 = makeShapeFrame({ id: "rr1", kind: "round-rect", xMm: 30, yMm: 40, wMm: 26, hMm: 22, roundnessMm: 6, angle1Deg: 30 });
      const ell = makeShapeFrame({ id: "ell", kind: "ellipse", xMm: 82, yMm: 40, wMm: 28, hMm: 22, angle1Deg: -20 });
      const rect = makeShapeFrame({ id: "rect", kind: "rect", xMm: 136, yMm: 40, wMm: 24, hMm: 22, angle1Deg: 0 });
      const exs = [rr1, ell, rect].map(f => runAroundExclusionPx(f, 1122)!);
      const midY = 51 * PX_PER_MM;
      const split = splitLineAroundExclusions(
        { left: 10 * PX_PER_MM, right: 190 * PX_PER_MM, top: midY - 8, bottom: midY + 8 },
        exs,
        16,
      );
      expect(split.segments.length).toBe(4);
    });
  });

  describe("Rotated host frame combined transformations", () => {
    it("projects unrotated ellipse into a 30° rotated host as a true curved polygon (not a 4-corner rect)", () => {
      const host = makeShapeFrame({ id: "host", kind: "text", xMm: 20, yMm: 20, wMm: 140, hMm: 90, runAround: false, angle1Deg: 30 });
      const ell = makeShapeFrame({ id: "ell", kind: "ellipse", xMm: 72, yMm: 50, wMm: 36, hMm: 22, angle1Deg: 0, marginMm: 2 });
      const [ex] = runAroundFrameExclusionsPx(host, [host, ell]);
      expect(ex).toBeDefined();
      expect(ex.shape).toBe("ellipse");
      expect(ex.polygon!.length).toBeGreaterThanOrEqual(24);
      // Verify no AABB collapse
      const fullW = ex.right - ex.left;
      const pole = polygonHorizontalSpanInBand(ex.polygon!, ex.top + 1, ex.top + 5);
      expect(pole).not.toBeNull();
      expect(pole![1] - pole![0]).toBeLessThan(fullW * 0.6);
    });

    it("projects rotated ellipse (-30°) into a 45° rotated host without double rotation", () => {
      const host = makeShapeFrame({ id: "host", kind: "text", xMm: 20, yMm: 20, wMm: 140, hMm: 90, runAround: false, angle1Deg: 45 });
      const ell = makeShapeFrame({ id: "ell", kind: "picture-ellipse", xMm: 70, yMm: 48, wMm: 44, hMm: 20, angle1Deg: -30, marginMm: 2 });
      const [ex] = runAroundFrameExclusionsPx(host, [host, ell]);
      expect(ex).toBeDefined();
      expect(ex.polygon!.length).toBeGreaterThanOrEqual(24);
      // When host and ellipse share the SAME angle (45°, 45°), local width must equal exact expanded width (44 + 4)mm
      const aligned = makeShapeFrame({ ...ell, angle1Deg: 45 });
      const [exAligned] = runAroundFrameExclusionsPx(host, [host, aligned]);
      expect(exAligned.right - exAligned.left).toBeCloseTo(48 * PX_PER_MM, 0);
      expect(exAligned.bottom - exAligned.top).toBeCloseTo(24 * PX_PER_MM, 0);
    });

    it("projects unrotated and differently rotated rounded rectangles into rotated hosts (-30° and 45°)", () => {
      const hostNeg30 = makeShapeFrame({ id: "h1", kind: "text", xMm: 20, yMm: 20, wMm: 140, hMm: 90, runAround: false, angle1Deg: -30 });
      const rrUnrot = makeShapeFrame({ id: "rr0", kind: "round-rect", xMm: 70, yMm: 50, wMm: 36, hMm: 24, roundnessMm: 7, angle1Deg: 0, marginMm: 2 });
      const [ex1] = runAroundFrameExclusionsPx(hostNeg30, [hostNeg30, rrUnrot]);
      expect(ex1.shape).toBe("round-rect");
      expect(ex1.polygon!.length).toBeGreaterThanOrEqual(16);

      const host45 = makeShapeFrame({ id: "h2", kind: "text", xMm: 20, yMm: 20, wMm: 140, hMm: 90, runAround: false, angle1Deg: 45 });
      const rrRot = makeShapeFrame({ id: "rr15", kind: "picture-round-rect", xMm: 70, yMm: 50, wMm: 36, hMm: 24, roundnessMm: 7, angle1Deg: 15, marginMm: 2 });
      const [ex2] = runAroundFrameExclusionsPx(host45, [host45, rrRot]);
      expect(ex2.shape).toBe("round-rect");
      expect(ex2.polygon!.length).toBeGreaterThanOrEqual(16);
    });

    it("supports multiple elliptical and rounded objects inside one rotated host with wrap modes and composition controls", () => {
      const host = makeShapeFrame({ id: "host", kind: "text", xMm: 15, yMm: 15, wMm: 160, hMm: 100, runAround: false, angle1Deg: 25 });
      const ell = makeShapeFrame({ id: "e", kind: "ellipse", xMm: 48, yMm: 45, wMm: 28, hMm: 22, angle1Deg: -15, runAroundSide: "both" });
      const rr = makeShapeFrame({ id: "rr", kind: "round-rect", xMm: 108, yMm: 55, wMm: 30, hMm: 22, roundnessMm: 6, angle1Deg: 40, runAroundSide: "largest" });

      const filtered = wrappingFramesForTarget([host, ell, rr], host.id, { textWrapOnlyAffectsTextBeneath: true });
      const exs = runAroundFrameExclusionsPx(host, filtered);
      expect(exs).toHaveLength(2);
      expect(exs[0].polygon!.length).toBeGreaterThanOrEqual(24);
      expect(exs[1].polygon!.length).toBeGreaterThanOrEqual(16);

      // Zero-margin Phase 6 verticalOverhang triggers gap cleanly around rotated ellipse
      const ellZero = makeShapeFrame({ ...ell, marginMm: 0, runAroundLeftMm: 0, runAroundRightMm: 0, runAroundTopMm: 0, runAroundBottomMm: 0 });
      const [exZero] = runAroundFrameExclusionsPx(host, [host, ellZero]);
      const glyphs = Array.from({ length: 24 }, (_, i) => ({ pos: i, width: 20, space: i % 4 === 3 }));
      const widgets = planRunAroundWidgets(
        glyphs,
        exZero.top - 22,
        20,
        () => ({ left: 10, right: host.wMm * PX_PER_MM - 10 }),
        [exZero],
        "rtl",
        { verticalOverhang: 6, skipByLeading: true },
      );
      expect(widgets.some(w => w.kind === "gap")).toBe(true);
    });
  });

  describe("Cache invalidation & QPG persistence", () => {
    it("invalidates geometry cache when roundnessMm or shape changes", () => {
      const host = makeShapeFrame({ id: "host", kind: "text", xMm: 20, yMm: 20, wMm: 140, hMm: 90, runAround: false, angle1Deg: 30 });
      const rrSmall = makeShapeFrame({ id: "o", kind: "round-rect", xMm: 70, yMm: 50, wMm: 36, hMm: 24, roundnessMm: 2, angle1Deg: 20 });
      const rrLarge = makeShapeFrame({ ...rrSmall, roundnessMm: 10 });
      const [exSmall] = runAroundFrameExclusionsPx(host, [host, rrSmall]);
      const [exLarge] = runAroundFrameExclusionsPx(host, [host, rrLarge]);
      expect(exSmall.polygon).not.toEqual(exLarge.polygon);
    });

    it("preserves rotated ellipse and rounded-rectangle metadata through QPG save/reload", () => {
      const ell = makeShapeFrame({ id: "e-qpg", kind: "picture-ellipse", angle1Deg: 35 });
      const rr = makeShapeFrame({ id: "rr-qpg", kind: "round-rect", roundnessMm: 9.5, angle1Deg: -45 });
      const doc: QpgDocument = {
        title: "Phase 9 QPG Persistence",
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "اردو" }] }] },
        frames: [ell, rr],
        documentSettings: defaultDocumentSettings(),
        minimumPages: 1,
        columns: { count: 1, gutterMm: 4.23 },
        viewMode: "pages",
      };
      const parsed = deserializeQpg(serializeQpg(doc));
      expect(parsed.frames).toHaveLength(2);
      expect(parsed.frames[0]).toMatchObject({ kind: "picture-ellipse", angle1Deg: 35, runAround: true });
      expect(parsed.frames[1]).toMatchObject({ kind: "round-rect", roundnessMm: 9.5, angle1Deg: -45, runAround: true });
    });
  });
});
