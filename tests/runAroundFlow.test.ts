import { describe, expect, it } from "vitest";
import { planRunAroundWidgets } from "../app/tools/document-studio/extensions/RunAroundLayout";
import {
  RUN_AROUND_MIN_SEGMENT_PX,
  graphemeEnd,
  wordEnd,
  layoutLineAroundExclusions,
  layoutRtlLineAroundExclusions,
  runAroundContentExclusionPx,
  runAroundExclusionMm,
  runAroundExclusionPx,
  splitLineAroundExclusions,
  type RunAroundBox,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

const box = (patch: Partial<RunAroundBox> = {}): RunAroundBox => ({
  page: 1,
  kind: "rect",
  xMm: 10,
  yMm: 20,
  wMm: 30,
  hMm: 40,
  ...patch,
});

const line = (patch: Partial<RunAroundRect> = {}): RunAroundRect => ({ left: 0, right: 200, top: 0, bottom: 12, ...patch });

describe("run-around line splitting", () => {
  it("expands a checked rectangular box by its clearances and ignores the rest", () => {
    expect(runAroundExclusionMm(box())).toBeNull();
    expect(runAroundExclusionMm(box({ runAround: false }))).toBeNull();
    expect(runAroundExclusionMm(box({ runAround: true }))).toEqual({
      page: 1, left: 7.5, right: 42.5, top: 18.5, bottom: 61.5,
    });
    expect(runAroundExclusionMm(box({
      runAround: true, kind: "picture-rect", runAroundLeftMm: 1, runAroundRightMm: 2, runAroundTopMm: 3, runAroundBottomMm: 4,
    }))).toMatchObject({ left: 9, right: 42, top: 17, bottom: 64 });
    expect(runAroundExclusionMm(box({ runAround: true, kind: "text" }))).toMatchObject({ left: 7.5, right: 42.5 });
    for (const kind of ["ellipse", "picture-ellipse"]) {
      expect(runAroundExclusionMm(box({ runAround: true, kind }))).toMatchObject({ shape: "ellipse" });
    }
    for (const kind of ["round-rect", "picture-round-rect"]) {
      expect(runAroundExclusionMm(box({ runAround: true, kind }))?.shape).toBe("round-rect");
    }
    expect(runAroundExclusionMm(box({ runAround: true, kind: "line" }))).toBeNull();
    expect(runAroundExclusionMm(box({ runAround: true, kind: "text", textShape: "ellipse" }))).toBeNull();
    expect(runAroundExclusionMm(box({ runAround: true, angle1Deg: 15 }))).toBeNull();
    expect(runAroundExclusionMm(box({ runAround: true, angle1Deg: 0 }))).not.toBeNull();
  });

  it("uses curved contours instead of rectangular exclusions", () => {
    const ellipse: RunAroundRect = { left: 50, right: 150, top: 0, bottom: 100, shape: "ellipse" };
    const top = splitLineAroundExclusions(line({ top: 0, bottom: 10 }), [ellipse]);
    expect(top.segments[0].right).toBeCloseTo(70, 0);
    expect(top.segments[1].left).toBeCloseTo(130, 0);
    const bottom = splitLineAroundExclusions(line({ top: 90, bottom: 100 }), [ellipse]);
    expect(bottom.segments[0].right).toBeCloseTo(70, 0);
    expect(bottom.segments[1].left).toBeCloseTo(130, 0);
    const middle = splitLineAroundExclusions(line({ top: 45, bottom: 55 }), [ellipse]);
    expect(middle.segments[0].right).toBeCloseTo(50, 0);
    expect(middle.segments[1].left).toBeCloseTo(150, 0);

    const rounded: RunAroundRect = { left: 50, right: 150, top: 0, bottom: 100, shape: "round-rect", radius: 20 };
    const corner = splitLineAroundExclusions(line({ top: 0, bottom: 5 }), [rounded]);
    expect(corner.segments[0].right).toBeGreaterThan(50);
    expect(corner.segments[1].left).toBeLessThan(150);
    const middleBand = splitLineAroundExclusions(line({ top: 20, bottom: 30 }), [rounded]);
    expect(middleBand.segments[0].right).toBe(50);
    expect(middleBand.segments[1].left).toBe(150);
  });

  it("stacks the exclusion on the frame's page", () => {
    const px = runAroundExclusionPx(box({ runAround: true, page: 2, xMm: 0, yMm: 0, wMm: 25.4, hMm: 25.4, runAroundLeftMm: 0, runAroundRightMm: 0, runAroundTopMm: 0, runAroundBottomMm: 0 }), 1000);
    expect(px).toEqual({ left: 0, right: 96, top: 1000, bottom: 1096 });
  });

  it("maps a page-2 box into the continuous content flow", () => {
    const px = (mm: number) => mm * 96 / 25.4;
    const content = px(297 - 25.4 - 25.4);
    const frame = box({
      runAround: true,
      page: 2,
      kind: "picture-rect",
      xMm: 58,
      yMm: 40,
      wMm: 34,
      hMm: 26,
      runAroundLeftMm: 1,
      runAroundRightMm: 2,
      runAroundTopMm: 0.5,
      runAroundBottomMm: 1,
    });
    const flow = runAroundContentExclusionPx(frame, content, px(25.4), px(12.7));
    const fullSheet = runAroundExclusionPx(frame, px(297));
    expect(flow).toBeTruthy();
    expect(flow!.top).toBeCloseTo(content + px(40 - 0.5) - px(25.4), 4);
    expect(flow!.bottom).toBeCloseTo(content + px(40 + 26 + 1) - px(25.4), 4);
    expect(flow!.left).toBeCloseTo(px(58 - 1 - 12.7), 4);
    expect(flow!.top).toBeLessThan(fullSheet!.top - px(25.4));
    expect(runAroundContentExclusionPx(box({ page: 2 }), content, px(25.4))).toBeNull();
  });

  it("clamps content-flow exclusions to their owning physical page band without mutating frame geometry (H1)", () => {
    const px = (mm: number) => (mm * 96) / 25.4;
    const content = px(297 - 25.4 - 25.4);
    const topMargin = px(25.4);

    // 1. Page-2 frame extending into Page 2's top margin must clamp to content (start of Page 2), never bleed into Page 1.
    const page2Margin = box({
      runAround: true,
      page: 2,
      kind: "picture-rect",
      xMm: 60,
      yMm: 10,
      wMm: 40,
      hMm: 30,
      runAroundLeftMm: 0.5,
      runAroundRightMm: 0.5,
      runAroundTopMm: 0.35,
      runAroundBottomMm: 0.35,
    });
    const page2Snapshot = JSON.stringify(page2Margin);
    const ex2 = runAroundContentExclusionPx(page2Margin, content, topMargin, 0);
    expect(ex2).toBeTruthy();
    expect(ex2!.top).toBeCloseTo(content, 4);
    expect(ex2!.bottom).toBeCloseTo(content + px(10 + 30 + 0.35 - 25.4), 4);
    expect(JSON.stringify(page2Margin)).toBe(page2Snapshot);

    // 2. Page-1 frame extending into Page 1's bottom margin must clamp to content (end of Page 1), never bleed into Page 2.
    const page1Margin = box({
      runAround: true,
      page: 1,
      kind: "rect",
      xMm: 50,
      yMm: 255,
      wMm: 40,
      hMm: 30,
      runAroundTopMm: 0.35,
      runAroundBottomMm: 0.35,
    });
    const ex1 = runAroundContentExclusionPx(page1Margin, content, topMargin, 0);
    expect(ex1).toBeTruthy();
    expect(ex1!.top).toBeCloseTo(px(255 - 0.35 - 25.4), 4);
    expect(ex1!.bottom).toBeCloseTo(content, 4);

    // 3. Frame close to Page-1 bottom edge (within 1mm) stays strictly <= content.
    const nearBottom = box({
      runAround: true,
      page: 1,
      xMm: 50,
      yMm: 250,
      wMm: 30,
      hMm: 22,
      runAroundBottomMm: 1,
    });
    const exNear = runAroundContentExclusionPx(nearBottom, content, topMargin, 0);
    expect(exNear).toBeTruthy();
    expect(exNear!.bottom).toBeCloseTo(content, 4);

    // 4. Frames lying wholly inside the top margin or bottom margin clip to empty and return null.
    const whollyTopMargin = box({ runAround: true, page: 2, yMm: 4, hMm: 15, runAroundBottomMm: 0.5 });
    expect(runAroundContentExclusionPx(whollyTopMargin, content, topMargin, 0)).toBeNull();
    const whollyBottomMargin = box({ runAround: true, page: 1, yMm: 274, hMm: 18, runAroundTopMm: 0.5 });
    expect(runAroundContentExclusionPx(whollyBottomMargin, content, topMargin, 0)).toBeNull();
  });

  it("leaves a line alone when the box misses it", () => {
    const split = splitLineAroundExclusions(line(), [{ left: 40, right: 80, top: 20, bottom: 40 }]);
    expect(split).toEqual({ skip: false, segments: [{ left: 0, right: 200, side: "full" }] });
    const touching = splitLineAroundExclusions(line({ bottom: 20 }), [{ left: 40, right: 80, top: 20, bottom: 40 }]);
    expect(touching.segments[0].side).toBe("full");
  });

  it("splits a line onto both sides of a box and skips a band that is too narrow", () => {
    const exclusion = { left: 80, right: 120, top: -2, bottom: 20 };
    expect(splitLineAroundExclusions(line(), [exclusion])).toEqual({
      skip: false,
      segments: [
        { left: 0, right: 80, side: "left" },
        { left: 120, right: 200, side: "right" },
      ],
    });
    expect(splitLineAroundExclusions(line(), [{ left: 0, right: 50, top: 0, bottom: 8 }])).toEqual({
      skip: false,
      segments: [{ left: 50, right: 200, side: "right" }],
    });
    expect(splitLineAroundExclusions(line(), [{ left: 150, right: 220, top: 0, bottom: 8 }])).toEqual({
      skip: false,
      segments: [{ left: 0, right: 150, side: "left" }],
    });
    expect(splitLineAroundExclusions(line({ right: 100 }), [{ left: 4, right: 96, top: 0, bottom: 8 }], RUN_AROUND_MIN_SEGMENT_PX)).toEqual({
      skip: true, segments: [],
    });
    expect(splitLineAroundExclusions(line(), [{ left: 0, right: 200, top: 0, bottom: 30 }]).skip).toBe(true);
  });

  it("merges overlapping boxes and keeps the gap between separate boxes", () => {
    expect(splitLineAroundExclusions(line(), [
      { left: 40, right: 70, top: 0, bottom: 10 },
      { left: 60, right: 90, top: 0, bottom: 10 },
    ]).segments).toEqual([
      { left: 0, right: 40, side: "left" },
      { left: 90, right: 200, side: "right" },
    ]);
    expect(splitLineAroundExclusions(line(), [
      { left: 20, right: 40, top: 0, bottom: 10 },
      { left: 70, right: 90, top: 0, bottom: 10 },
    ]).segments).toEqual([
      { left: 0, right: 20, side: "left" },
      { left: 40, right: 70, side: "right" },
      { left: 90, right: 200, side: "right" },
    ]);
  });

  it("fills the right side first, then the left side of the same line", () => {
    const widths = Array.from({ length: 20 }, () => 10);
    const exclusion = { left: 80, right: 120, top: -2, bottom: 30 };
    const layout = layoutRtlLineAroundExclusions(line(), widths, [exclusion]);
    expect(layout.skip).toBe(false);
    expect(layout.leadingGap).toBe(0);
    expect(layout.pieces.map(piece => [piece.from, piece.to, piece.side, piece.gapAfter])).toEqual([
      [0, 8, "right", 40],
      [8, 16, "left", 0],
    ]);
    expect(layout.next).toBe(16);
    const shortRight = layoutRtlLineAroundExclusions(
      line({ right: 100 }),
      [20, 20, 20],
      [{ left: 40, right: 70, top: 0, bottom: 20 }],
    );
    expect(shortRight.pieces.map(piece => [piece.from, piece.to, piece.side, piece.gapAfter])).toEqual([
      [0, 1, "right", 40],
      [1, 3, "left", 0],
    ]);
  });

  it("gives the hole the width of a space that collapses against it", () => {
    const widgets = planRunAroundWidgets(
      [
        { pos: 1, width: 20 },
        { pos: 2, width: 16, space: true },
        { pos: 3, width: 20 },
      ],
      0,
      12,
      () => ({ left: 0, right: 120 }),
      [{ left: 50, right: 80, top: -2, bottom: 14 }],
    );
    expect(widgets.find(widget => widget.kind === "gap")).toMatchObject({ pos: 3, size: 50 });
  });

  it("pads a left-only line and does not pad a right-only line", () => {
    const widths = Array.from({ length: 20 }, () => 10);
    const leftOnly = layoutRtlLineAroundExclusions(line(), widths, [{ left: 150, right: 240, top: 0, bottom: 20 }]);
    expect(leftOnly.leadingGap).toBe(50);
    expect(leftOnly.pieces[0]).toMatchObject({ from: 0, to: 15, side: "left", gapAfter: 0 });
    const rightOnly = layoutRtlLineAroundExclusions(line(), widths, [{ left: -10, right: 50, top: 0, bottom: 20 }]);
    expect(rightOnly.leadingGap).toBe(0);
    expect(rightOnly.pieces[0]).toMatchObject({ from: 0, to: 15, side: "right", right: 200 });
  });

  it("moves a glyph that does not fit the right side onto the left side", () => {
    const layout = layoutRtlLineAroundExclusions(
      line({ right: 100 }),
      [25, 10, 10],
      [{ left: 50, right: 80, top: 0, bottom: 20 }],
    );
    expect(layout.leadingGap).toBe(50);
    expect(layout.pieces).toEqual([
      { from: 0, to: 3, left: 0, right: 50, side: "left", gapAfter: 0 },
    ]);
    expect(layout.next).toBe(3);
  });

  it("skips the whole covered band and resumes at the bottom of the box", () => {
    const layout = layoutRtlLineAroundExclusions(
      line({ right: 100, bottom: 10 }),
      [10, 10, 10],
      [{ left: 0, right: 100, top: 0, bottom: 48 }],
      RUN_AROUND_MIN_SEGMENT_PX,
    );
    expect(layout.skip).toBe(true);
    expect(layout.pieces).toEqual([]);
    expect(layout.next).toBe(0);
    expect(layout.skipBottom).toBe(48);
  });

  it("plans a hole between the two sides and a break before the leftover", () => {
    const glyphs = Array.from({ length: 20 }, (_, index) => ({ pos: 5 + index, width: 10 }));
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [{ left: 80, right: 120, top: -2, bottom: 30 }],
    );
    expect(widgets).toEqual([
      { pos: 13, kind: "gap", size: 40, side: -1 },
      { pos: 21, kind: "break", size: 0, side: -2 },
    ]);
  });

  it("keeps an Urdu cluster together and fills the left side before the right side for LTR", () => {
    const word = "بِسم";
    expect(graphemeEnd(word, 0)).toBeGreaterThan(1);
    expect(word.slice(0, graphemeEnd(word, 0))).toBe("بِ");
    const joined = `سلام${"\u200d"}علی`;
    const base = joined.indexOf("\u200d") - 1;
    expect(joined.slice(base, graphemeEnd(joined, base)).includes("\u200d")).toBe(true);
    const widths = Array.from({ length: 20 }, () => 10);
    const layout = layoutLineAroundExclusions(line(), widths, [{ left: 80, right: 120, top: -2, bottom: 30 }], 0, 0, "ltr");
    expect(layout.pieces.map(piece => [piece.from, piece.to, piece.side])).toEqual([
      [0, 8, "left"],
      [8, 16, "right"],
    ]);
    expect(layout.pieces[0].gapAfter).toBe(40);
  });

  it("wraps a second object after the story returns to the full line width", () => {
    const glyphs = Array.from({ length: 80 }, (_, index) => ({ pos: index, width: 10 }));
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [
        { left: 80, right: 120, top: -2, bottom: 20 },
        { left: 30, right: 70, top: 36, bottom: 60 },
      ],
    );
    const gaps = widgets.filter(widget => widget.kind === "gap").map(widget => widget.pos);
    expect(gaps).toContain(8);
    expect(gaps.some(pos => pos >= 40)).toBe(true);
    expect(widgets.some(widget => widget.kind === "break")).toBe(true);
  });

  it("keeps a Urdu word and its punctuation on one side of the box", () => {
    const text = "عبادت، انسان، معرفت، محبت، سلام، زندگی، بندگی";
    expect(text.slice(0, wordEnd(text, 0))).toBe("عبادت،");
    expect(text.slice(wordEnd(text, 0), wordEnd(text, wordEnd(text, 0)))).toBe(" ");
    expect(text.slice(7, wordEnd(text, 7))).toBe("انسان،");
    expect(wordEnd("سلام\u200cعلی", 0)).toBe("سلام\u200cعلی".length);
    expect(wordEnd("بِسم", 0)).toBe("بِسم".length);
    expect("Hello 2026 عبادت،".slice(0, wordEnd("Hello 2026 عبادت،", 0))).toBe("Hello");
    const narrow = { left: 40, right: 80, top: -2, bottom: 14 };
    const widgets = planRunAroundWidgets(
      [{ pos: 4, width: 50 }, { pos: 9, width: 20 }],
      0,
      12,
      () => ({ left: 0, right: 120 }),
      [narrow],
    );
    expect(widgets.some(widget => widget.kind === "gap")).toBe(false);
    expect(widgets.filter(widget => widget.kind === "break" && widget.pos === 4).length).toBeGreaterThan(0);
    const overflow = layoutRtlLineAroundExclusions(line({ right: 100 }), [140], [{ left: 40, right: 70, top: 0, bottom: 12 }]);
    expect(overflow.next).toBe(1);
    expect(overflow.pieces).toHaveLength(1);
    expect(overflow.pieces[0]).toMatchObject({ from: 0, to: 1 });
  });

  it("preserves all three original QPG Run Around exclusions and their line splits", () => {
    const sourceBoxes = [
      box({
        kind: "picture-round-rect",
        xMm: 42.86321757618713,
        yMm: 35.19017245452397,
        wMm: 64.29482636428065,
        hMm: 62.44271202456886,
        runAround: true,
      }),
      box({
        kind: "text",
        xMm: 137.0564611386723,
        yMm: 104.51216631230807,
        wMm: 41.275690999291285,
        hMm: 47.09662178124262,
        runAround: true,
      }),
      box({
        kind: "picture-rect",
        xMm: 28.575478384124672,
        yMm: 156.37136782423806,
        wMm: 60.326009922041116,
        hMm: 51.85920151193007,
        runAround: true,
      }),
    ];
    const exclusions = sourceBoxes.map(frame => runAroundExclusionPx(frame, 1122));
    expect(exclusions.every(Boolean)).toBe(true);
    const active = exclusions.filter((item): item is NonNullable<typeof item> => item !== null);
    expect(active).toHaveLength(3);
    expect(active.map(item => item.shape ?? "rect")).toEqual(["round-rect", "rect", "rect"]);

    const mmToPx = 96 / 25.4;
    const centers = sourceBoxes.map(frame => (frame.yMm + frame.hMm / 2) * mmToPx);
    for (const center of centers) {
      const split = splitLineAroundExclusions(
        { left: 0, right: 210 * mmToPx, top: center - 14, bottom: center + 14 },
        active,
        RUN_AROUND_MIN_SEGMENT_PX,
      );
      expect(split.skip).toBe(false);
      expect(split.segments).toHaveLength(2);
      expect(split.segments[0].right).toBeLessThan(split.segments[1].left);
    }
  });

  it("keeps a single word in the 62.2px right sliver beside Object B", () => {
    const wordWidths = [53.5, 34.9, 24, 28, 31, 26, 34, 29, 25, 31, 27, 30, 25, 28, 32, 26];
    const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
    wordWidths.forEach((width, index) => {
      if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
      glyphs.push({ pos: glyphs.length + 1, width });
    });
    const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 697 }),
      [{ left: 460.6, right: 634.8, top: -2, bottom: 14 }],
      "rtl",
      flow,
    );

    // 53.5px fits the 62.2px right lane; adding the next 34.9px word does not.
    // The spacer after the first word proves the narrow lane was used, not skipped.
    expect(widgets.find(widget => widget.kind === "gap" && widget.side === -4)?.pos).toBe(glyphs[2].pos);
    expect(flow.segments.some(segment => segment.edge === "left" && segment.from >= 2)).toBe(true);
  });

  it("justifies a two-word Object B sliver independently across its own lane width", () => {
    const wordWidths = [21.2, 10.6, ...Array(16).fill(33.5)];
    const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
    wordWidths.forEach((width, index) => {
      if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
      glyphs.push({ pos: glyphs.length + 1, width });
    });
    const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 697 }),
      [{ left: 460.6, right: 634.8, top: -2, bottom: 14 }],
      "rtl",
      flow,
    );

    // Right lane [634.8, 697] (62.2px): 21.2 + 5 + 10.6 = 36.8px -> (62.2 - 36.8 - 2) / 1 = 23.4px.
    const rightLane = flow.segments.find(segment => segment.edge === "right");
    const leftLane = flow.segments.find(segment => segment.edge === "left");
    expect(rightLane).toBeDefined();
    expect(leftLane).toBeDefined();
    expect(rightLane!.wordSpacing).toBeCloseTo(23.4, 2);
    expect(leftLane!.wordSpacing).toBeLessThan(5);
  });

  it("composes the 2-word / 6-word / 1-word lanes across Objects B and C as one line", () => {
    const wordWidths = [21.2, 10.6, 25, 20, 20, 20, 20, 20, 45, 30, ...Array(10).fill(30)];
    const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
    wordWidths.forEach((width, index) => {
      if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
      glyphs.push({ pos: glyphs.length + 1, width });
    });
    const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 697 }),
      [
        { left: 460.6, right: 634.8, top: -2, bottom: 14 },
        { left: 50.5, right: 296.8, top: -2, bottom: 14 },
      ],
      "rtl",
      flow,
    );

    // The planner continues through both objects in one paragraph. Each 2+ word
    // lane justifies independently across its own width while 1-word lanes stay packed.
    expect(flow.segments).toHaveLength(3);
    expect(flow.segments[0].wordSpacing).toBeCloseTo(23.4, 2);
    expect(flow.segments[1].wordSpacing).toBeLessThan(4);
    expect(widgets.filter(widget => widget.kind === "gap" && widget.side === -4 && widget.pos < 19)).toHaveLength(2);
  });

  it("preserves exact leading-gap width when the first word cannot fit Object B's right sliver", () => {
    const wordWidths = [70, ...Array(16).fill(30)];
    const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
    wordWidths.forEach((width, index) => {
      if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
      glyphs.push({ pos: glyphs.length + 1, width });
    });
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 697 }),
      [{ left: 460.6, right: 634.8, top: -2, bottom: 14 }],
      "rtl",
    );
    expect(widgets.find(widget => widget.kind === "gap" && widget.side === -1.5)).toMatchObject({
      pos: 1,
    });
    expect(widgets.find(widget => widget.kind === "gap" && widget.side === -1.5)!.size).toBeCloseTo(236.4);
  });

  it("keeps one word in Object C's 50.5px left sliver", () => {
    const wordWidths = [...Array(11).fill(32), 45, 30, ...Array(12).fill(25)];
    const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
    wordWidths.forEach((width, index) => {
      if (index) glyphs.push({ pos: glyphs.length + 1, width: 4, space: true });
      glyphs.push({ pos: glyphs.length + 1, width });
    });
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 697 }),
      [{ left: 50.5, right: 296.8, top: -2, bottom: 14 }],
      "rtl",
    );
    // Eleven words occupy the wide right lane; the following 45px word fits
    // the 50.5px left sliver while the next 30px word cannot join it.
    // A normal inter-lane gap may use the ink-safe -1px adjustment; the key
    // is that it separates the single-word left run from the right run.
    const interLaneGap = widgets.find(widget => widget.kind === "gap" && widget.pos === glyphs[22].pos);
    expect(interLaneGap).toBeDefined();
  });

  it("keeps wrapping a lower pair of boxes after the first pair", () => {
    const px = (mm: number) => mm * 96 / 25.4;
    const glyphs = Array.from({ length: 400 }, (_, index) => ({ pos: index, width: 13 }));
    const widgets = planRunAroundWidgets(glyphs, px(36), 26.4, () => ({ left: px(25.4), right: px(184.6) }), [
      { left: px(57), right: px(96), top: px(41.5), bottom: px(69) },
      { left: px(125), right: px(161), top: px(40), bottom: px(68.4) },
      { left: px(56), right: px(94), top: px(89), bottom: px(113) },
      { left: px(125.5), right: px(165), top: px(89.6), bottom: px(114) },
    ]);
    const gapCount = widgets.filter(widget => widget.kind === "gap").length;
    const breakCount = widgets.filter(widget => widget.kind === "break").length;
    expect(gapCount).toBeGreaterThan(4);
    expect(breakCount).toBeGreaterThan(4);
  });

  it("keeps a word whole when a mark would have split it", () => {
    const slices = (text: string) => {
      const parts: string[] = [];
      for (let offset = 0; offset < text.length;) {
        const end = wordEnd(text, offset);
        parts.push(text.slice(offset, end));
        offset = end;
      }
      return parts;
    };
    expect(slices("عب" + "ادت")).toEqual(["عبادت"]);
    expect(slices("انس" + "ان")).toEqual(["انسان"]);
    expect(slices("معر" + "فت")).toEqual(["معرفت"]);
    expect(slices("مح" + "بت")).toEqual(["محبت"]);
    expect(slices("سل" + "ام")).toEqual(["سلام"]);
    expect(slices("زند" + "گی")).toEqual(["زندگی"]);
    expect(slices("بند" + "گی")).toEqual(["بندگی"]);
    expect(slices("عب" + "ادت" + "،")).toEqual(["عبادت،"]);
    expect(slices("سلام" + "\u200c" + "علی")).toEqual(["سلام\u200cعلی"]);
    expect(slices("زن" + "\u200d" + "دگی")).toEqual(["زن\u200dدگی"]);
    const vowel = "مح" + "ب\u064e" + "ت";
    expect(slices(vowel)).toEqual([vowel]);
    expect(slices("بندگی" + "،")).toEqual(["بندگی،"]);
  });

  it("justifies short two-word wrap lanes and anchors the object hole exactly", () => {
    const glyphs = [
      { pos: 1, width: 20 },
      { pos: 2, width: 10, space: true },
      { pos: 3, width: 20 },
      { pos: 4, width: 30 },
      { pos: 5, width: 10, space: true },
      { pos: 6, width: 20 },
      { pos: 7, width: 40 },
    ];
    const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [{ left: 90, right: 130, top: -2, bottom: 14 }],
      "rtl",
      flow,
    );
    expect(widgets.filter(widget => widget.kind === "space")).toEqual([]);
    expect(widgets.find(widget => widget.side === -3)).toBeUndefined();
    // Right lane [130, 200] (70px): 20+10+20=50px -> wordSpacing=(20-2)/1=18px -> rendered 68px -> gap=(200-68)-90=42px.
    // Left lane [0, 90] (90px): 30+10+20=60px -> wordSpacing=(30-2)/1=28px.
    expect(widgets.find(widget => widget.kind === "gap" && widget.side === -4)).toMatchObject({ pos: 4, size: 42 });
    expect(flow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
      { edge: "right", wordSpacing: 18 },
      { edge: "left", wordSpacing: 28 },
    ]);
    const packed = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [{ left: 90, right: 130, top: -2, bottom: 14 }],
    );
    expect(packed.some(widget => widget.kind === "space")).toBe(false);
    expect(packed.find(widget => widget.kind === "gap" && widget.side === -1)?.size).toBeGreaterThan(40);
  });

  it("justifies two-word lanes independently and accounts for trailing spaces in Run Around gaps", () => {
    // RTL line [0, 220], exclusion [80, 140] -> right lane [140, 220] (80px), left lane [0, 80] (80px).
    // Right lane has two 25px words separated by a 5px space (used = 55px, wordSpacing = (25 - 2)/1 = 23px)
    // plus a 5px trailing space before the gap -> rendered = 55 + 23 + 5 = 83px -> gap = (220 - 83) - 80 = 57px.
    const trailingGlyphs = [
      { pos: 1, width: 25 },
      { pos: 2, width: 5, space: true },
      { pos: 3, width: 25 },
      { pos: 4, width: 5, space: true },
      { pos: 5, width: 25 },
      { pos: 6, width: 5, space: true },
      { pos: 7, width: 25 },
      { pos: 8, width: 5, space: true },
      { pos: 9, width: 40 },
    ];
    const trailingFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    const trailingWidgets = planRunAroundWidgets(
      trailingGlyphs,
      0,
      12,
      () => ({ left: 0, right: 220 }),
      [{ left: 80, right: 140, top: -2, bottom: 14 }],
      "rtl",
      trailingFlow,
    );
    expect(trailingFlow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
      { edge: "right", wordSpacing: 23 },
      { edge: "left", wordSpacing: 23 },
    ]);
    expect(trailingWidgets.find(w => w.kind === "gap" && w.side === -4)).toMatchObject({ pos: 5, size: 57 });

    // Capped spacing: right lane [240, 440] (200px) holds 3 words (20+5+20+5+20 = 70px; raw (130-2)/2 = 64px, capped at 40px)
    // because the next word (135px) won't fit alongside them, while left lane [0, 180] holds 2 words (135+5+25 = 165px).
    const cappedGlyphs = [
      { pos: 1, width: 20 },
      { pos: 2, width: 5, space: true },
      { pos: 3, width: 20 },
      { pos: 4, width: 5, space: true },
      { pos: 5, width: 20 },
      { pos: 6, width: 5, space: true },
      { pos: 7, width: 135 },
      { pos: 8, width: 5, space: true },
      { pos: 9, width: 25 },
      { pos: 10, width: 5, space: true },
      { pos: 11, width: 40 },
    ];
    const cappedFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    const cappedWidgets = planRunAroundWidgets(
      cappedGlyphs,
      0,
      12,
      () => ({ left: 0, right: 440 }),
      [{ left: 180, right: 240, top: -2, bottom: 14 }],
      "rtl",
      cappedFlow,
    );
    expect(cappedFlow.segments[0].wordSpacing).toBe(40);
    // The narrow lane limits the shared line word-space to 13px. The resulting
    // inter-lane gap keeps the second text run anchored against the object's edge.
    expect(cappedWidgets.find(w => w.kind === "gap" && w.side === -4)?.size).toBeCloseTo(105);
  });

  it("does not stretch the last line of a justified paragraph", () => {
    const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    planRunAroundWidgets(
      [
        { pos: 1, width: 20 },
        { pos: 2, width: 8, space: true },
        { pos: 3, width: 20 },
      ],
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [{ left: 90, right: 130, top: -2, bottom: 14 }],
      "rtl",
      flow,
    );
    expect(flow.segments).toEqual([]);
  });

  it("leaves a one-word justified sliver empty", () => {
    const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
    const glyphs = Array.from({ length: 40 }, (_, index) => (
      index % 2 === 1 ? { pos: index, width: 8, space: true } : { pos: index, width: 18 }
    ));
    planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [{ left: 20, right: 40, top: -2, bottom: 14 }],
      "rtl",
      flow,
    );
    expect(flow.segments.some(segment => segment.edge === "right")).toBe(true);
    expect(flow.segments.some(segment => segment.edge === "left")).toBe(false);
    expect(flow.segments.every(segment => segment.to - segment.from >= 3)).toBe(true);
  });

  describe("asymmetric justified lanes", () => {
    // Synthetic widths. Eight short words (35px) fill the wide first lane, so
    // greedy packing leaves one long word (95px) for the narrow lane. One word
    // is a justified sliver, so the narrow lane used to stay empty.
    const asymmetric = (): Array<{ pos: number; width: number; space?: boolean }> => {
      const words = [35, 35, 35, 35, 35, 35, 35, 35, 95, 35, 35];
      const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
      words.forEach((width, index) => {
        if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
        glyphs.push({ pos: glyphs.length + 1, width });
      });
      return glyphs;
    };
    const fitOf = (glyphs: ReadonlyArray<{ space?: boolean }>) => ({ minWords: 2, maxExtraPerSpace: 40, spaceAt: glyphs.map(glyph => !!glyph.space) });
    const covers = (pieces: ReadonlyArray<{ from: number; to: number }>, start: number, next: number) => {
      // Pieces must tile [start, next) in reading order: no gap, overlap or reorder.
      let cursor = start;
      for (const piece of pieces) {
        expect(piece.from).toBe(cursor);
        expect(piece.to).toBeGreaterThan(piece.from);
        cursor = piece.to;
      }
      expect(cursor).toBe(next);
    };

    it("fills a narrow RTL left lane instead of stranding it empty beside the object", () => {
      const glyphs = asymmetric();
      const widths = glyphs.map(glyph => glyph.width);
      // Box near the left edge: left lane 110px, right lane 377px.
      const exclusion = { left: 110, right: 320, top: -2, bottom: 14 };
      const greedy = layoutLineAroundExclusions(line({ right: 697 }), widths, [exclusion], RUN_AROUND_MIN_SEGMENT_PX, 0, "rtl");
      const layout = layoutLineAroundExclusions(line({ right: 697 }), widths, [exclusion], RUN_AROUND_MIN_SEGMENT_PX, 0, "rtl", fitOf(glyphs));
      expect(layout.pieces.map(piece => piece.side)).toEqual(["right", "left"]);
      // Same words on the line as plain packing; only the boundary moves.
      expect(layout.next).toBe(16);
      expect(greedy.next).toBeGreaterThanOrEqual(layout.next);
      covers(layout.pieces, 0, layout.next);
      expect(layout.pieces[0]).toMatchObject({ from: 0, to: 12, left: 320, right: 697 });
      expect(layout.pieces[1]).toMatchObject({ from: 12, to: 16, left: 0, right: 110 });
      // The hole still starts where the right-side ink stops.
      expect(layout.pieces[0].gapAfter).toBeCloseTo(697 - 240 - 110);
    });

    it("mirrors the correction for LTR with a narrow right lane", () => {
      const glyphs = asymmetric();
      const widths = glyphs.map(glyph => glyph.width);
      // Box near the right edge: left lane 377px, right lane 110px.
      const exclusion = { left: 377, right: 587, top: -2, bottom: 14 };
      const layout = layoutLineAroundExclusions(line({ right: 697 }), widths, [exclusion], RUN_AROUND_MIN_SEGMENT_PX, 0, "ltr", fitOf(glyphs));
      expect(layout.pieces.map(piece => piece.side)).toEqual(["left", "right"]);
      expect(layout.next).toBe(16);
      covers(layout.pieces, 0, layout.next);
      expect(layout.pieces[1]).toMatchObject({ from: 12, to: 16, left: 587, right: 697 });
    });

    it("anchors a one-word lane on a complete visual line and keeps every word", () => {
      const glyphs = asymmetric();
      const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const widgets = planRunAroundWidgets(glyphs, 0, 12, () => ({ left: 0, right: 697 }), [{ left: 110, right: 320, top: -2, bottom: 14 }], "rtl", flow);
      // The wide lane takes the packed run; a single long word remains in the
      // narrow lane without receiving artificial word spacing.
      expect(flow.segments.map(segment => [segment.edge, segment.from, segment.to, segment.width])).toEqual([
        ["right", 0, 15, 377],
      ]);
      expect(flow.segments.every(segment => segment.wordSpacing > 0 && segment.wordSpacing <= 40)).toBe(true);
      // A real gap widget proves the one-word lane remains anchored beside the object.
      expect(widgets.some(widget => widget.kind === "gap" && widget.side === -4)).toBe(true);
      // The next line begins after the one-word lane; nothing is dropped or duplicated.
      expect(widgets.filter(widget => widget.kind === "break").map(widget => widget.pos)).toEqual([19]);
    });

    it("keeps greedy packing when the narrow lane cannot take two words without exceeding the cap", () => {
      // Narrow lane 60px: two 35px words never fit, so it stays empty as before.
      const glyphs = asymmetric();
      const widths = glyphs.map(glyph => glyph.width);
      const exclusion = { left: 60, right: 320, top: -2, bottom: 14 };
      const fit = fitOf(glyphs);
      const layout = layoutLineAroundExclusions(line({ right: 697 }), widths, [exclusion], RUN_AROUND_MIN_SEGMENT_PX, 0, "rtl", fit);
      expect(layout.pieces.map(piece => [piece.from, piece.to, piece.side])).toEqual([[0, 16, "right"]]);
    });

    it("leaves non-justified packing unchanged", () => {
      const glyphs = asymmetric();
      const widths = glyphs.map(glyph => glyph.width);
      const layout = layoutLineAroundExclusions(line({ right: 697 }), widths, [{ left: 110, right: 320, top: -2, bottom: 14 }], RUN_AROUND_MIN_SEGMENT_PX, 0, "rtl");
      expect(layout.pieces.map(piece => [piece.from, piece.to, piece.side])).toEqual([[0, 16, "right"], [16, 18, "left"]]);
    });

    it("keeps the paragraph-final line packed", () => {
      const glyphs = asymmetric().slice(0, 17);
      const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      planRunAroundWidgets(glyphs, 0, 12, () => ({ left: 0, right: 697 }), [{ left: 110, right: 320, top: -2, bottom: 14 }], "rtl", flow);
      expect(flow.segments).toEqual([]);
    });

    it("does not let a single trailing space prefer leaving the narrow lane empty", () => {
      // Words 0..6 = 35px, word 7 = 53px, word 8 = 49px, word 9 = 95px (5px spaces).
      // Greedy right (380px) fits 0..8 PLUS trailing space (373px, next=18) and
      // drops the left lane (word 9 alone is too sparse). Moving words 7..8 to
      // the 110px left lane fits 53+5+49=107px (within the 2px safety margin, no
      // trailing space, next=17) for the exact same 9 words across both lanes.
      const words = [35, 35, 35, 35, 35, 35, 35, 53, 49, 95, 35, 35];
      const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
      words.forEach((width, index) => {
        if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
        glyphs.push({ pos: glyphs.length + 1, width });
      });
      const widths = glyphs.map(glyph => glyph.width);
      const layout = layoutLineAroundExclusions(
        line({ right: 700 }),
        widths,
        [{ left: 110, right: 320, top: -2, bottom: 14 }],
        RUN_AROUND_MIN_SEGMENT_PX,
        0,
        "rtl",
        fitOf(glyphs),
      );
      expect(layout.pieces.map(piece => piece.side)).toEqual(["right", "left"]);
      covers(layout.pieces, 0, layout.next);
      expect(layout.pieces[0]).toMatchObject({ from: 0, to: 14 });
      expect(layout.pieces[1]).toMatchObject({ from: 14, to: 17 });
    });

    it("reserves the 2px Nastaliq safety allowance on a tight justified lane instead of packing within subpixel overflow", () => {
      // Models the owner-x-y50 tight-lane failure: right lane 377.24px, left lane
      // 110.15px. Six words on the left lane sum to 110.12px (only 0.03px slack),
      // which wraps the last word in Nastaliq and triggers browser justify drift.
      // Reserving the 2px safety margin keeps the final word off the tight edge.
      // Right lane words sum (with 15 x 0.45px spaces) to 374.23px inside 377.24px;
      // next six words sum (with 5 x 0.45px spaces) to 110.12px inside 110.15px.
      const words = [
        23, 20, 32, 23, 11, 18, 35, 20, 56, 22, 12, 21, 10, 23, 22, 19.48,
        6.03, 15.98, 20.8, 20.8, 9.73, 34.53,
        30, 30,
      ];
      const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
      words.forEach((width, index) => {
        if (index) glyphs.push({ pos: glyphs.length + 1, width: 0.45, space: true });
        glyphs.push({ pos: glyphs.length + 1, width });
      });
      const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const layout = layoutLineAroundExclusions(
        line({ right: 697.69 }),
        glyphs.map(glyph => glyph.width),
        [{ left: 110.15, right: 320.45, top: -2, bottom: 14 }],
        RUN_AROUND_MIN_SEGMENT_PX,
        0,
        "rtl",
        fitOf(glyphs),
      );
      expect(layout.pieces.map(piece => piece.side)).toEqual(["right", "left"]);
      covers(layout.pieces, 0, layout.next);
      // Every justified piece must leave >= 2px of trimmed safety headroom.
      for (const piece of layout.pieces) {
        let from = piece.from;
        let to = piece.to;
        while (from < to && glyphs[from].space) from += 1;
        while (to > from && glyphs[to - 1].space) to -= 1;
        let trimmed = 0;
        for (let i = from; i < to; i += 1) trimmed += glyphs[i].width;
        expect((piece.right - piece.left) - trimmed).toBeGreaterThanOrEqual(2 - 1e-6);
      }
      planRunAroundWidgets(
        glyphs,
        0,
        14,
        () => ({ left: 0, right: 697.69 }),
        [{ left: 110.15, right: 320.45, top: -2, bottom: 14 }],
        "rtl",
        flow,
      );
      expect(flow.segments).toHaveLength(2);
      expect(flow.segments.every(segment => segment.wordSpacing > 0 && segment.wordSpacing <= 40)).toBe(true);
    });

    it("never shortens a lane past the 40px spacing cap just to populate the second lane", () => {
      // Right lane 377px, left lane 110px. Words 0..2 = 25px, 3..4 = 40px, word 5 = 250px.
      // Greedy right takes 0..4 (175px, 5 words, raw=50px, overflow=10px). Shortening
      // right to 0..2 (85px, raw=145px -> capped 40px) would open a ~210px hole just
      // to place words 3..4 in the left lane; the planner must reject that split.
      const words = [25, 25, 25, 40, 40, 250, 35, 35];
      const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
      words.forEach((width, index) => {
        if (index) glyphs.push({ pos: glyphs.length + 1, width: 5, space: true });
        glyphs.push({ pos: glyphs.length + 1, width });
      });
      const widths = glyphs.map(glyph => glyph.width);
      const layout = layoutLineAroundExclusions(
        line({ right: 697 }),
        widths,
        [{ left: 110, right: 320, top: -2, bottom: 14 }],
        RUN_AROUND_MIN_SEGMENT_PX,
        0,
        "rtl",
        fitOf(glyphs),
      );
      expect(layout.pieces).toHaveLength(1);
      expect(layout.pieces[0]).toMatchObject({ from: 0, to: 10, side: "right" });
    });

    it("preserves exact Urdu text, punctuation, combining marks, ZWJ/ZWNJ and continuation across left, center, and right boxes", () => {
      const sentence = "خُوب\u200cصورت اُردو عبارت، ”تَحقیق“ و تَصنیف کے اُصول، می\u200cخواہم اور ہ\u200dو کی مثال کے ساتھ، متوازن فاصلوں اور واضح حاشیوں کو برقرار رکھتی ہے۔";
      const text = `${sentence} ${sentence} ${sentence}`;
      const tokens: Array<{ text: string; space: boolean }> = [];
      for (let cursor = 0; cursor < text.length;) {
        const end = wordEnd(text, cursor);
        const slice = text.slice(cursor, end);
        tokens.push({ text: slice, space: !slice.trim() });
        cursor = end;
      }
      // Concatenating all tokens must reproduce the authored Unicode byte-for-byte.
      expect(tokens.map(token => token.text).join("")).toBe(text);
      expect(tokens.some(token => token.text.includes("\u200c"))).toBe(true);
      expect(tokens.some(token => token.text.includes("\u200d"))).toBe(true);
      expect(tokens.some(token => token.text.includes("تَحقیق"))).toBe(true);

      const glyphs = tokens.map((token, index) => ({
        pos: index + 1,
        width: token.space ? 5 : Math.max(24, token.text.length * 8),
        space: token.space,
      }));
      const boxes: RunAroundRect[] = [
        { left: 110, right: 300, top: 12, bottom: 38 }, // left-shifted
        { left: 250, right: 440, top: 12, bottom: 38 }, // centered
        { left: 390, right: 580, top: 24, bottom: 50 }, // right-shifted, lower vertical band
      ];
      for (const boxRect of boxes) {
        const flow: { align: "justify"; endY?: number; segments: Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> } = { align: "justify", segments: [] };
        const widgets = planRunAroundWidgets(glyphs, 0, 14, () => ({ left: 0, right: 690 }), [boxRect], "rtl", flow);
        expect(flow.segments.length).toBeGreaterThan(0);
        expect(flow.segments.every(segment => segment.wordSpacing > 0 && segment.wordSpacing <= 40)).toBe(true);
        // Every widget position refers to an existing glyph boundary; breaks strictly ascend.
        const breaks = widgets.filter(widget => widget.kind === "break").map(widget => widget.pos);
        for (let i = 1; i < breaks.length; i += 1) expect(breaks[i]).toBeGreaterThan(breaks[i - 1]);
        expect(flow.endY ?? 0).toBeGreaterThan(boxRect.bottom);
      }
    });

    const makeGlyphs = (words: number[], spaceWidth = 4) => {
      const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
      words.forEach((width, index) => {
        if (index) glyphs.push({ pos: glyphs.length + 1, width: spaceWidth, space: true });
        glyphs.push({ pos: glyphs.length + 1, width });
      });
      return glyphs;
    };

    it("justifies unequal complete lanes independently in RTL and LTR while keeping gaps flush", () => {
      // Lane A: 3 x 54 + 2 x 4 = 170px in 200px => (30 - 2) / 2 = 14px/space.
      // Lane B: 3 x 48 + 2 x 4 = 152px in 160px => (8 - 2) / 2 = 3px/space.
      const rtlFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const rtlWidgets = planRunAroundWidgets(
        makeGlyphs([48, 48, 48, 54, 54, 54, 80, 80]),
        0,
        12,
        () => ({ left: 0, right: 440 }),
        [{ left: 200, right: 280, top: -2, bottom: 11 }],
        "rtl",
        rtlFlow,
      );
      expect(rtlFlow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
        { edge: "right", wordSpacing: 3 },
        { edge: "left", wordSpacing: 14 },
      ]);
      // Rendered right lane (152 + 2*3 + 4 trailing space = 162px) leaves 440 - 162 - 200 = 78px to left lane right edge.
      expect(rtlWidgets.find(w => w.kind === "gap" && w.side === -4)?.size).toBeCloseTo(78, 5);

      const ltrFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const ltrWidgets = planRunAroundWidgets(
        makeGlyphs([54, 54, 54, 48, 48, 48, 80, 80]),
        0,
        12,
        () => ({ left: 0, right: 440 }),
        [{ left: 200, right: 280, top: -2, bottom: 11 }],
        "ltr",
        ltrFlow,
      );
      expect(ltrFlow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
        { edge: "left", wordSpacing: 14 },
        { edge: "right", wordSpacing: 3 },
      ]);
      // Rendered left lane (170 + 2*14 + 4 trailing space = 202px) leaves 280 - 202 = 78px to right lane left edge.
      expect(ltrWidgets.find(w => w.kind === "gap" && w.side === -4)?.size).toBeCloseTo(78, 5);
    });

    it("justifies two-word narrow lanes up to the 40px cap while keeping one-word lanes packed", () => {
      // Complete right lane [240, 440] (200px): 3 x 58 + 8 = 182px => (18 - 2) / 2 = 8px/space.
      // Two-word left lane [0, 160] (160px): 2 x 48 + 4 = 100px => raw 58px, capped at 40px/space.
      const sliverFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      planRunAroundWidgets(
        makeGlyphs([58, 58, 58, 48, 48, 100, 100]),
        0,
        12,
        () => ({ left: 0, right: 440 }),
        [{ left: 160, right: 240, top: -2, bottom: 11 }],
        "rtl",
        sliverFlow,
      );
      expect(sliverFlow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
        { edge: "right", wordSpacing: 8 },
        { edge: "left", wordSpacing: 40 },
      ]);

      // One-word left lane stays packed (wordSpacing = 0, no left segment) while right complete lane justifies.
      const oneWordFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const oneWordWidgets = planRunAroundWidgets(
        makeGlyphs([58, 58, 58, 100, 100, 100]),
        0,
        12,
        () => ({ left: 0, right: 440 }),
        [{ left: 160, right: 240, top: -2, bottom: 11 }],
        "rtl",
        oneWordFlow,
      );
      expect(oneWordFlow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
        { edge: "right", wordSpacing: 8 },
      ]);
      expect(oneWordWidgets.find(w => w.kind === "gap" && w.side === -4)?.size).toBeCloseTo(78, 5);

      // Two narrow 2-word lanes ([290, 400] and [0, 110], 110px each) each justify independently:
      // 45 + 4 + 45 = 94px -> (110 - 94 - 2) / 1 = 14px/space.
      const bothSliverFlow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      planRunAroundWidgets(
        makeGlyphs([45, 45, 45, 45, 120, 120]),
        0,
        12,
        () => ({ left: 0, right: 400 }),
        [{ left: 110, right: 290, top: -2, bottom: 11 }],
        "rtl",
        bothSliverFlow,
      );
      expect(bothSliverFlow.segments.map(s => ({ edge: s.edge, wordSpacing: s.wordSpacing }))).toEqual([
        { edge: "right", wordSpacing: 14 },
        { edge: "left", wordSpacing: 14 },
      ]);
    });

    it("prefers placing two justifiable words in a narrow left lane over stranding one word", () => {
      // Wide right lane [200, 700] (500px), narrow left lane [0, 52.5] (52.5px).
      // 18 words of 24px + 17*3px = 483px fits right lane; moving 1 word (20px) onto the left lane
      // pairs it with the next word (20px) so the narrow left lane holds 2 words (20+3+20=43px <= 50.5px)
      // and justifies flush instead of leaving a single stranded word.
      const widths = [...Array(17).fill(24), 20, 20, 30, 30];
      const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      planRunAroundWidgets(
        makeGlyphs(widths, 3),
        0,
        12,
        () => ({ left: 0, right: 700 }),
        [{ left: 52.5, right: 200, top: -2, bottom: 11 }],
        "rtl",
        flow,
      );
      const leftSeg = flow.segments.find(s => s.edge === "left");
      expect(leftSeg).toBeDefined();
      expect(leftSeg!.wordSpacing).toBeCloseTo(7.5, 2);
    });

    it("does not emit spurious clear-line breaks when a non-intersecting exclusion exists below the paragraph", () => {
      // Picture box overlaps lines 1..2 (y = 0..24); paragraph ends on line 4 (y = 48).
      // Adding a Single-Line Text Box below the paragraph (y = 80..112) must not alter
      // widgets, breaks, or justified segments on the paragraph above.
      const glyphs = makeGlyphs(Array(30).fill(32), 4);
      const upperBox = { left: 52, right: 194, top: -2, bottom: 22 };
      const lowerSingleLineBox = { left: 120, right: 380, top: 80, bottom: 112 };

      const flowWithout = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const widgetsWithout = planRunAroundWidgets(
        glyphs,
        0,
        12,
        () => ({ left: 0, right: 400 }),
        [upperBox],
        "rtl",
        flowWithout,
      );

      const flowWithLower = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const widgetsWithLower = planRunAroundWidgets(
        glyphs,
        0,
        12,
        () => ({ left: 0, right: 400 }),
        [upperBox, lowerSingleLineBox],
        "rtl",
        flowWithLower,
      );

      expect(widgetsWithLower).toEqual(widgetsWithout);
      expect(flowWithLower.segments).toEqual(flowWithout.segments);
    });

    it("flushes buffered clear-line breaks only when a later line in the same paragraph intersects a lower exclusion", () => {
      // Upper box on line 1 (y = 0..11), clear full-width line 2 (y = 12..23), lower box on line 3 (y = 24..35).
      const glyphs = makeGlyphs(Array(40).fill(32), 4);
      const flow = { align: "justify" as const, segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> };
      const widgets = planRunAroundWidgets(
        glyphs,
        0,
        12,
        () => ({ left: 0, right: 400 }),
        [
          { left: 150, right: 250, top: -2, bottom: 11 },
          { left: 150, right: 250, top: 24, bottom: 35 },
        ],
        "rtl",
        flow,
      );
      // Both objects emit gaps and the buffered intermediate clear-line break is flushed.
      expect(widgets.filter(w => w.kind === "gap").length).toBeGreaterThanOrEqual(2);
      expect(widgets.filter(w => w.kind === "break").length).toBeGreaterThanOrEqual(2);
    });

    it("justifies three complete lanes independently across two objects and absorbs capped slack in inter-lane gaps", () => {
      // Lane 0 [530, 690] (160px): 32 + 4 + 32 + 4 + 84 = 156px -> (4 - 2) / 2 = 1px/space.
      // Lane 1 [350, 470] (120px): 3 x 9 + 8 = 35px -> raw 41.5px -> capped at 40px/space (5px slack after cap).
      // Lane 2 [0, 290] (290px): 3 x 90 + 8 = 278px -> (12 - 2) / 2 = 5px/space.
      const flow: { align: "justify"; endY?: number; segments: Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }> } = { align: "justify", segments: [] };
      const widgets = planRunAroundWidgets(
        makeGlyphs([32, 32, 84, 9, 9, 9, 90, 90, 90, 160, 160]),
        0,
        12,
        () => ({ left: 0, right: 690 }),
        [
          { left: 290, right: 350, top: -2, bottom: 11 },
          { left: 470, right: 530, top: -2, bottom: 11 },
        ],
        "rtl",
        flow,
      );
      expect(flow.segments.map(s => s.wordSpacing)).toEqual([1, 40, 5]);
      const gaps = widgets.filter(w => w.kind === "gap" && w.side === -4).map(w => w.size);
      expect(gaps).toHaveLength(2);
      expect(gaps[0]).toBeCloseTo(58, 5);
      // Capped Lane 1 renders 35 + 80 + 4 = 119px, leaving (470 - 119) - 290 = 61px to Lane 2.
      expect(gaps[1]).toBeCloseTo(61, 5);
      expect(flow.endY ?? 0).toBeGreaterThan(11);
    });
  });

  it("still wraps two objects when each gap holds one word", () => {
    const glyphs = Array.from({ length: 30 }, (_, index) => (
      index % 2 === 1 ? { pos: index, width: 6, space: true } : { pos: index, width: 22 }
    ));
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      () => ({ left: 0, right: 200 }),
      [
        { left: 30, right: 90, top: -2, bottom: 20 },
        { left: 110, right: 170, top: -2, bottom: 20 },
      ],
      "rtl",
      { align: "justify", segments: [] },
    );
    expect(widgets.some(widget => widget.kind === "gap")).toBe(true);
    expect(widgets.some(widget => widget.kind === "break")).toBe(true);
  });

  it("sends the glyphs that remain after page 1 to the page-2 exclusion", () => {
    const glyphs = Array.from({ length: 30 }, (_, index) => ({ pos: index, width: 40 }));
    const pages = { stride: 100, marginTop: 10, contentBottom: 40 };
    const widgets = planRunAroundWidgets(
      glyphs,
      10,
      10,
      () => ({ left: 0, right: 200 }),
      [{ left: 80, right: 120, top: 110, bottom: 140 }],
      "rtl",
      { pages },
    );
    const gaps = widgets.filter(widget => widget.kind === "gap").map(widget => widget.pos);
    expect(gaps[0]).toBe(17);
    expect(gaps.every(pos => pos >= 15)).toBe(true);
    const without = planRunAroundWidgets(
      glyphs,
      10,
      10,
      () => ({ left: 0, right: 200 }),
      [{ left: 80, right: 120, top: 110, bottom: 140 }],
    );
    expect(without.some(widget => widget.kind === "gap")).toBe(false);
  });

  it("narrows edges around a right DocumentImage float so StudioFrame Run Around avoids both exclusions without double offset", () => {
    const glyphs = Array.from({ length: 12 }, (_, index) => ({ pos: index, width: 35 }));
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      (_first, lineTop, lineBottom) => {
        const overlapsFloat = typeof lineTop === "number" && typeof lineBottom === "number" && lineBottom > 0.5 && lineTop < 24 - 0.5;
        return overlapsFloat ? { left: 0, right: 240 } : { left: 0, right: 300 };
      },
      [{ left: 100, right: 150, top: 0, bottom: 24 }],
      "rtl",
    );
    const gaps = widgets.filter(widget => widget.kind === "gap");
    expect(gaps.length).toBe(2);
    // On line 1 (2 words * 35 = 70 fit in [150, 240] width 90), the gap spans from ink end (240 - 70 = 170) to 150 + hole (50) => >= 50px, never from 300!
    expect(gaps[0].size).toBeGreaterThanOrEqual(50);
    expect(gaps[0].size).toBeLessThan(100);
    // When StudioFrame overlaps the left edge of the right float ([195, 250]), leadingGap is relative to 240 (45px), not 300 (105px).
    const edgeShiftWidgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      (_first, lineTop, lineBottom) => {
        const overlapsFloat = typeof lineTop === "number" && typeof lineBottom === "number" && lineBottom > 0.5 && lineTop < 12 - 0.5;
        return overlapsFloat ? { left: 0, right: 240 } : { left: 0, right: 300 };
      },
      [{ left: 195, right: 250, top: 0, bottom: 12 }],
      "rtl",
    );
    expect(edgeShiftWidgets[0]).toMatchObject({ kind: "gap", size: 45 });
  });

  it("handles a left DocumentImage float alongside a StudioFrame in LTR and RTL", () => {
    const glyphs = Array.from({ length: 10 }, (_, index) => ({ pos: index, width: 30 }));
    const ltrWidgets = planRunAroundWidgets(
      glyphs,
      0,
      12,
      (_first, lineTop, lineBottom) => {
        const overlapsFloat = typeof lineTop === "number" && typeof lineBottom === "number" && lineBottom > 0.5 && lineTop < 14 - 0.5;
        return overlapsFloat ? { left: 60, right: 300 } : { left: 0, right: 300 };
      },
      [{ left: 140, right: 190, top: 0, bottom: 14 }],
      "ltr",
    );
    // Left float takes [0, 60]; LTR starts at left=60, fits 2*30=60 in [60, 140] (leftover 20 + 50 hole = 70), then fits [190, 300] (3*30=90), breaking at glyph index 5 onto clear line y=12..24.
    const gap = ltrWidgets.find(widget => widget.kind === "gap");
    const brk = ltrWidgets.find(widget => widget.kind === "break");
    expect(gap).toMatchObject({ pos: 2, size: 70 });
    expect(brk?.pos).toBe(5);
  });
});
