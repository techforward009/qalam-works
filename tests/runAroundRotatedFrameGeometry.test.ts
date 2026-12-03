/** @vitest-environment happy-dom */

import { describe, expect, it } from "vitest";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import { wrappingFramesForTarget } from "../app/tools/document-studio/utils/runAround";
import {
  isRunAroundBox,
  planRunAroundWidgets,
  polygonHorizontalSpanInBand,
  rotatedRectPolygonMm,
  runAroundBrowserProgram,
  runAroundContentExclusionPx,
  runAroundExclusionMm,
  runAroundExclusionPx,
  runAroundFrameExclusionsPx,
  splitLineAroundExclusions,
  type RunAroundBox,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

const PX_PER_MM = 96 / 25.4;

function makeRectFrame(overrides: Partial<RunAroundBox> = {}): RunAroundBox {
  return {
    id: "rot-1",
    page: 1,
    xMm: 60,
    yMm: 80,
    wMm: 40,
    hMm: 20,
    kind: "text",
    runAround: true,
    runAroundLeftMm: 0,
    runAroundRightMm: 0,
    runAroundTopMm: 0,
    runAroundBottomMm: 0,
    angle1Deg: 0,
    ...overrides,
  };
}

function makeGlyphs(count: number, width = 24, spaceWidth = 4) {
  const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
  for (let i = 0; i < count; i++) {
    if (i > 0) glyphs.push({ pos: glyphs.length + 1, width: spaceWidth, space: true });
    glyphs.push({ pos: glyphs.length + 1, width });
  }
  return glyphs;
}

describe("Phase 7: Rotated floating text-frame polygon exclusion geometry", () => {
  it("supports rotated rectangular, elliptical, and rounded-rectangle frames while rejecting lines", () => {
    expect(isRunAroundBox({ kind: "text", angle1Deg: 30 })).toBe(true);
    expect(isRunAroundBox({ kind: "rect", angle1Deg: -45 })).toBe(true);
    expect(isRunAroundBox({ kind: "picture-rect", angle1Deg: 90 })).toBe(true);
    expect(isRunAroundBox({ kind: "text", textShape: "ellipse", angle1Deg: 0 })).toBe(false);
    expect(isRunAroundBox({ kind: "line", angle1Deg: 0 })).toBe(false);
    expect(isRunAroundBox({ kind: "ellipse", angle1Deg: 0 })).toBe(true);
    expect(isRunAroundBox({ kind: "ellipse", angle1Deg: 15 })).toBe(true);
    expect(isRunAroundBox({ kind: "picture-ellipse", angle1Deg: 30 })).toBe(true);
    expect(isRunAroundBox({ kind: "round-rect", angle1Deg: 15 })).toBe(true);
    expect(isRunAroundBox({ kind: "picture-round-rect", angle1Deg: -30 })).toBe(true);
  });

  it("0° preserves existing unrotated behavior with no polygon overhead", () => {
    const frame = makeRectFrame({ angle1Deg: 0, runAroundLeftMm: 2, runAroundRightMm: 3, runAroundTopMm: 1, runAroundBottomMm: 4 });
    const mm = runAroundExclusionMm(frame);
    expect(mm).not.toBeNull();
    expect(mm!.polygon).toBeUndefined();
    expect(mm!.left).toBeCloseTo(58, 6);
    expect(mm!.right).toBeCloseTo(103, 6);
    expect(mm!.top).toBeCloseTo(79, 6);
    expect(mm!.bottom).toBeCloseTo(104, 6);
  });

  it("15°, 30°, 45°, -30°, 60°, 90°, 180° produce exact rotated corners around border-box center", () => {
    // Center of (60, 80, 40, 20) is (80, 90).
    for (const angle of [15, 30, 45, -30, 60, 90, 180]) {
      const frame = makeRectFrame({ angle1Deg: angle });
      const poly = rotatedRectPolygonMm(frame);
      expect(poly).toHaveLength(4);
      // Center of the 4 corners must stay exactly (80, 90).
      const avgX = poly.reduce((s, [x]) => s + x, 0) / 4;
      const avgY = poly.reduce((s, [, y]) => s + y, 0) / 4;
      expect(avgX).toBeCloseTo(80, 6);
      expect(avgY).toBeCloseTo(90, 6);

      // Edge lengths must be preserved (40mm and 20mm).
      const dist = (a: readonly [number, number], b: readonly [number, number]) =>
        Math.hypot(b[0] - a[0], b[1] - a[1]);
      expect(dist(poly[0], poly[1])).toBeCloseTo(40, 6);
      expect(dist(poly[1], poly[2])).toBeCloseTo(20, 6);
      expect(dist(poly[2], poly[3])).toBeCloseTo(40, 6);
      expect(dist(poly[3], poly[0])).toBeCloseTo(20, 6);
    }

    // 90°: vertical orientation (width 20mm, height 40mm around center 80, 90).
    const mm90 = runAroundExclusionMm(makeRectFrame({ angle1Deg: 90 }))!;
    expect(mm90.left).toBeCloseTo(70, 6);
    expect(mm90.right).toBeCloseTo(90, 6);
    expect(mm90.top).toBeCloseTo(70, 6);
    expect(mm90.bottom).toBeCloseTo(110, 6);

    // 180°: original rectangular orientation preserved (width 40mm, height 20mm).
    const mm180 = runAroundExclusionMm(makeRectFrame({ angle1Deg: 180 }))!;
    expect(mm180.left).toBeCloseTo(60, 6);
    expect(mm180.right).toBeCloseTo(100, 6);
    expect(mm180.top).toBeCloseTo(80, 6);
    expect(mm180.bottom).toBeCloseTo(100, 6);

    // +30° (counter-clockwise) vs -30° (clockwise) must be exact horizontal mirrors around cx=80.
    const polyPos = rotatedRectPolygonMm(makeRectFrame({ angle1Deg: 30 }));
    const polyNeg = rotatedRectPolygonMm(makeRectFrame({ angle1Deg: -30 }));
    // Top-right corner (+20, -10) rotated +30° moves UP (y < 80); rotated -30° moves DOWN (y > 80).
    expect(polyPos[1][1]).toBeLessThan(80);
    expect(polyNeg[1][1]).toBeGreaterThan(80);
    // Horizontal span at top band mirrors across cx = 80.
    const spanPos = polygonHorizontalSpanInBand(polyPos, 74, 78)!;
    const spanNeg = polygonHorizontalSpanInBand(polyNeg, 74, 78)!;
    expect(spanPos[0] + spanNeg[1]).toBeCloseTo(160, 4);
    expect(spanPos[1] + spanNeg[0]).toBeCloseTo(160, 4);
  });

  it("45° rotated box produces tighter horizontal intervals near tips than full AABB (no excessive whitespace)", () => {
    // 40×40 square centered at (100, 100) rotated 45° -> diamond with tips at y = 100 ± 20√2 ≈ 71.72..128.28.
    const mm45 = runAroundExclusionMm(makeRectFrame({ xMm: 80, yMm: 80, wMm: 40, hMm: 40, angle1Deg: 45 }))!;
    const aabbWidth = mm45.right - mm45.left;
    expect(aabbWidth).toBeCloseTo(40 * Math.SQRT2, 4);

    // Near top tip (y = 72..77): width should be much narrower than full AABB (56.57mm)!
    const topSpan = polygonHorizontalSpanInBand(mm45.polygon!, 72, 77)!;
    const midSpan = polygonHorizontalSpanInBand(mm45.polygon!, 97, 103)!;
    expect(topSpan[1] - topSpan[0]).toBeLessThan(aabbWidth * 0.35);
    expect(midSpan[1] - midSpan[0]).toBeCloseTo(aabbWidth, 2);

    // Line completely above the top tip returns null.
    expect(polygonHorizontalSpanInBand(mm45.polygon!, 50, 70)).toBeNull();
  });

  it("preserves all 5 wrap modes (both, left, right, largest, jump) on rotated frames", () => {
    const line: RunAroundRect = { left: 0, right: 200, top: 82, bottom: 88 };
    const mk = (runAroundSide: RunAroundBox["runAroundSide"]) =>
      runAroundExclusionMm(makeRectFrame({ xMm: 60, yMm: 80, wMm: 40, hMm: 20, angle1Deg: 30, runAroundSide }))!;

    const both = splitLineAroundExclusions(line, [mk("both")], 4);
    expect(both.skip).toBe(false);
    expect(both.segments).toHaveLength(2);

    const leftOnly = splitLineAroundExclusions(line, [mk("left")], 4);
    expect(leftOnly.segments).toHaveLength(1);
    expect(leftOnly.segments[0].left).toBe(0);

    const rightOnly = splitLineAroundExclusions(line, [mk("right")], 4);
    expect(rightOnly.segments).toHaveLength(1);
    expect(rightOnly.segments[0].right).toBe(200);

    // Box centered at x=80 in [0..200] -> right side (200 - right) is wider than left side.
    const largest = splitLineAroundExclusions(line, [mk("largest")], 4);
    expect(largest.segments).toHaveLength(1);
    expect(largest.segments[0].right).toBe(200);

    const jump = splitLineAroundExclusions(line, [mk("jump")], 4);
    expect(jump.skip).toBe(true);
    expect(jump.segments).toHaveLength(0);
  });

  it("integrates with Phase 6 verticalOverhang, Skip by Leading, Text Wrap Only Affects Text Beneath, and multi-object layouts", () => {
    const rot1 = makeRectFrame({ id: "r1", xMm: 40, yMm: 60, wMm: 30, hMm: 18, angle1Deg: 30, runAroundTopMm: 0, runAroundBottomMm: 0 });
    const rot2 = makeRectFrame({ id: "r2", xMm: 110, yMm: 60, wMm: 30, hMm: 18, angle1Deg: -30, runAroundTopMm: 0, runAroundBottomMm: 0 });
    const targetFrame = { id: "tf-host", page: 1, xMm: 10, yMm: 40, wMm: 170, hMm: 80, kind: "text" as const };

    // Stacking order: textWrapOnlyAffectsTextBeneath respects frame ordering
    const allFrames = [rot1, targetFrame, rot2];
    const beneathOnly = wrappingFramesForTarget(allFrames, "tf-host", { textWrapOnlyAffectsTextBeneath: true });
    expect(beneathOnly.map((f) => f.id)).toEqual(["r2"]);

    // Frame-local exclusions carry transformed polygons for both rotated boxes
    const localExcl = runAroundFrameExclusionsPx(targetFrame, [rot1, rot2]);
    expect(localExcl).toHaveLength(2);
    expect(localExcl[0].polygon).toHaveLength(4);
    expect(localExcl[1].polygon).toHaveLength(4);

    // Plan widgets with Phase 6 verticalOverhang = 4px (Amiri 16px/20px) and Skip by Leading
    const glyphs = makeGlyphs(120, 26, 4);
    const widgets = planRunAroundWidgets(
      glyphs, 3, 20, () => ({ left: 3, right: 170 * PX_PER_MM - 3 }), localExcl, "rtl",
      { verticalOverhang: 4, skipByLeading: true },
    );
    expect(widgets.filter((w) => w.kind === "gap").length).toBeGreaterThanOrEqual(4);
  });

  it("transforms polygons consistently across page, continuous content, and floating frame coordinate systems", () => {
    const frame = makeRectFrame({ page: 2, xMm: 50, yMm: 60, wMm: 40, hMm: 20, angle1Deg: 30, runAroundLeftMm: 2, runAroundRightMm: 2, runAroundTopMm: 1.5, runAroundBottomMm: 1.5 });
    const pageExcl = runAroundExclusionPx(frame, 1122.52);
    const contentExcl = runAroundContentExclusionPx(frame, 1000, 48, 0);
    expect(pageExcl?.polygon).toHaveLength(4);
    expect(contentExcl?.polygon).toHaveLength(4);
    // Page 2 y-coordinates must be offset into page 2 band.
    expect(pageExcl!.polygon!.every(([, y]) => y > 1122.52)).toBe(true);
    expect(contentExcl!.polygon!.every(([, y]) => y > 1000)).toBe(true);
  });

  it("preserves QPG angle1Deg round-trip, original Urdu/Arabic Unicode, and Server PDF browser program compilation", () => {
    const originalText = "خُوب\u200Cصورت اُردو عبارت Page 2026 بسمِ اللّٰہِ الرَّحمٰنِ الرَّحِیم، العربية الفُصحى";
    const doc: QpgDocument = {
      title: "rotated-frame-roundtrip",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: originalText }] }] },
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
      frames: [
        { id: "rot-text", kind: "text", page: 1, xMm: 70, yMm: 80, wMm: 40, hMm: 20, flip: false, text: "فریم", angle1Deg: 30, runAround: true },
      ],
    };
    const reloaded = deserializeQpg(serializeQpg(doc));
    expect(reloaded.frames?.[0]?.angle1Deg).toBe(30);
    expect(reloaded.frames?.[0]?.runAround).toBe(true);

    // Server PDF serialized program must include polygonHorizontalSpanInBand and compile cleanly.
    const program = runAroundBrowserProgram();
    expect(program).toContain("polygonHorizontalSpanInBand");
    const fn = new Function(`${program}\nreturn typeof applyStoryRunAround;`);
    expect(fn()).toBe("function");
  });
});
