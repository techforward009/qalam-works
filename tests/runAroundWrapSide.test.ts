import { describe, expect, it } from "vitest";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { applyObjectGeometry } from "../app/tools/document-studio/utils/objectAttributes";
import { deserializeQpg, serializeQpg } from "../app/tools/document-studio/utils/qpgFile";
import { resolvedRunAroundSide, validRunAroundFields } from "../app/tools/document-studio/utils/runAround";
import {
  layoutLineAroundExclusions,
  runAroundExclusionPx,
  planRunAroundWidgets,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

const box = (side?: RunAroundRect["wrapSide"]): RunAroundRect => ({ left: 200, right: 400, top: -2, bottom: 14, ...(side ? { wrapSide: side } : {}) });
const line = { left: 0, right: 600, top: 0, bottom: 12 };
const widths = Array.from({ length: 60 }, (_, i) => (i % 2 ? 6 : 40));

function lanes(side?: RunAroundRect["wrapSide"], direction: "rtl" | "ltr" = "rtl") {
  return layoutLineAroundExclusions(line, widths, [box(side)], 8, 0, direction).pieces.map(p => p.side);
}

describe("Run Around wrap direction", () => {
  it("defaults to both sides and keeps legacy output byte-identical", () => {
    expect(lanes()).toEqual(["right", "left"]);
    expect(lanes("both")).toEqual(lanes());
  });

  it("uses only the requested physical side in RTL and LTR", () => {
    for (const direction of ["rtl", "ltr"] as const) {
      expect(lanes("left", direction)).toEqual(["left"]);
      expect(lanes("right", direction)).toEqual(["right"]);
    }
  });

  it("largest chooses the wider lane", () => {
    const wide = { ...box("largest"), left: 100, right: 250 }; // left 100, right 350
    const pieces = layoutLineAroundExclusions(line, widths, [wide], 8, 0, "rtl").pieces;
    expect(pieces.map(p => p.side)).toEqual(["right"]);
    const mirrored = { ...wide, left: 350, right: 500 }; // left 350, right 100
    expect(layoutLineAroundExclusions(line, widths, [mirrored], 8, 0, "rtl").pieces.map(p => p.side)).toEqual(["left"]);
  });

  it("jump skips every band the object occupies and resumes below it", () => {
    const glyphs = widths.map((width, i) => ({ pos: i, width, space: i % 2 === 1 }));
    const widgets = planRunAroundWidgets(glyphs, 0, 12, () => ({ left: 0, right: 600 }), [{ left: 200, right: 400, top: 0, bottom: 36, wrapSide: "jump" }], "rtl");
    expect(widgets.some(w => w.kind === "skip")).toBe(true);
    expect(widgets.filter(w => w.kind === "gap").length).toBe(0);
  });

  it("never loses or repeats a word whichever direction is used", () => {
    for (const side of ["both", "left", "right", "largest"] as const) {
      const glyphs = widths.map((width, i) => ({ pos: i, width, space: i % 2 === 1 }));
      const widgets = planRunAroundWidgets(glyphs, 0, 12, () => ({ left: 0, right: 600 }), [{ ...box(side), bottom: 60 }], "rtl");
      const breaks = widgets.filter(w => w.kind === "break").map(w => w.pos);
      expect(breaks).toEqual([...breaks].sort((a, b) => a - b));
      expect(new Set(breaks).size).toBe(breaks.length);
    }
  });

  it("propagates from the frame into the exclusion", () => {
    const frame = { page: 1, kind: "picture-rect", xMm: 20, yMm: 20, wMm: 40, hMm: 30, runAround: true } as const;
    expect(runAroundExclusionPx(frame, 1123)?.wrapSide).toBeUndefined();
    expect(runAroundExclusionPx({ ...frame, runAroundSide: "right" }, 1123)?.wrapSide).toBe("right");
  });
});

describe("Run Around wrap direction persistence and validation", () => {
  const frame: StudioFrame = { id: "p", kind: "picture-rect", page: 1, xMm: 20, yMm: 30, wMm: 50, hMm: 35, flip: false, text: "", runAround: true, runAroundSide: "largest" };
  it("round-trips through QPG and defaults safely when absent or invalid", () => {
    const doc = {
      title: "t", content: { type: "doc" as const, content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] },
      frames: [frame], documentSettings: defaultDocumentSettings(), minimumPages: 1, columns: { count: 1, gutterMm: 4.23 }, viewMode: "pages" as const,
    };
    expect(deserializeQpg(serializeQpg(doc)).frames[0].runAroundSide).toBe("largest");
    const legacy = deserializeQpg(serializeQpg({ ...doc, frames: [{ ...frame, runAroundSide: undefined }] })).frames[0];
    expect(legacy.runAroundSide).toBeUndefined();
    expect(resolvedRunAroundSide(legacy.runAroundSide)).toBe("both");
    expect(resolvedRunAroundSide("diagonal")).toBe("both");
    expect(validRunAroundFields({ runAroundSide: "diagonal" })).toBe(false);
  });
  it("applies via the object patch path so history restores it", () => {
    const next = applyObjectGeometry(frame, { runAroundSide: "left" });
    expect(next?.runAroundSide).toBe("left");
    expect(applyObjectGeometry(frame, { runAroundSide: "bogus" as never })).toBeNull();
  });
});

describe("leading gap ordering", () => {
  it("sorts a leading gap after the line break that starts its line", () => {
    const glyphs = widths.map((width, i) => ({ pos: i, width, space: i % 2 === 1 }));
    const widgets = planRunAroundWidgets(glyphs, 0, 12, () => ({ left: 0, right: 600 }), [{ ...box("left"), bottom: 60 }], "rtl", { align: "justify", segments: [] });
    const byPos = new Map<number, typeof widgets>();
    for (const w of widgets) byPos.set(w.pos, [...(byPos.get(w.pos) ?? []), w]);
    let checked = 0;
    for (const list of byPos.values()) {
      const sorted = [...list].sort((a, b) => a.side - b.side);
      const brk = sorted.findIndex(w => w.kind === "break");
      const lead = sorted.findIndex(w => w.kind === "gap" && w.side === -1.5);
      if (brk >= 0 && lead >= 0) { expect(lead).toBeGreaterThan(brk); checked += 1; }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("never expands a tight 2-word lane beyond its own slack when a sibling lane has larger common word-spacing", () => {
    // Reproduces L13 of multi-box document: 3 lanes (right=62px, middle=163px, left=50.5px).
    // Middle lane (5 words) has ~6.8px slack/space; tight left lane (2 words: 36.8 + 0.5 + 10.6 = 47.9px)
    // only has ~0.6px slack after the 2px safety allowance. Expanding left lane to 6.8px would overflow
    // and wrap its second word onto a phantom line.
    const wordList = [36, 31.1, 8.9, 25.9, 21.1, 17.9, 21.9, 36.8, 10.6, 30, 30, 30];
    const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
    wordList.forEach((width, index) => {
      if (index) glyphs.push({ pos: glyphs.length + 1, width: 0.5, space: true });
      glyphs.push({ pos: glyphs.length + 1, width });
    });
    const flow = {
      align: "justify" as const,
      segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }>,
    };
    planRunAroundWidgets(
      glyphs,
      0,
      39.6,
      () => ({ left: 0, right: 697.7 }),
      [
        { left: 50.5, right: 299.3, top: -2, bottom: 42 },   // lower-left box (left lane = 50.5px)
        { left: 462.4, right: 635.5, top: -2, bottom: 42 },  // middle-right box (right lane = 62.2px, middle = 163.1px)
      ],
      "rtl",
      flow,
    );
    const leftSeg = flow.segments.find(s => s.edge === "left" && s.width < 60);
    if (leftSeg) {
      // Must never exceed its own measured capacity slack (~0.6px), preventing overflow onto a phantom line.
      expect(leftSeg.wordSpacing).toBeLessThanOrEqual(1.0);
    }
  });
});
