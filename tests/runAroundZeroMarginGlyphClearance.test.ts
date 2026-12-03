/** @vitest-environment happy-dom */

import { describe, expect, it, vi } from "vitest";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import {
  applyStoryRunAround,
  planRunAroundWidgets,
  runAroundExclusionMm,
  runAroundFrameExclusionsPx,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

function mockRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON() {
      return { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top };
    },
  } as DOMRect;
}

function makeGlyphs(count: number, width = 36, spaceWidth = 5) {
  const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
  for (let i = 0; i < count; i++) {
    if (i > 0) glyphs.push({ pos: glyphs.length + 1, width: spaceWidth, space: true });
    glyphs.push({ pos: glyphs.length + 1, width });
  }
  return glyphs;
}

describe("Phase 6: Zero-margin glyph overhang clearance without cumulative vertical drift", () => {
  it("keeps runAroundTopMm = 0 and runAroundBottomMm = 0 verbatim in exclusion geometry and QPG serialization", () => {
    const frame = {
      id: "zero-box",
      kind: "picture-rect" as const,
      page: 1,
      xMm: 75,
      yMm: 33.5,
      wMm: 56,
      hMm: 22,
      flip: false,
      text: "",
      runAround: true,
      runAroundTopMm: 0,
      runAroundBottomMm: 0,
      runAroundLeftMm: 2,
      runAroundRightMm: 2,
    };
    const mm = runAroundExclusionMm(frame);
    expect(mm).not.toBeNull();
    expect(mm!.top).toBeCloseTo(33.5, 6);
    expect(mm!.bottom).toBeCloseTo(55.5, 6);

    const doc: QpgDocument = {
      title: "zero-margin-persistence",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "يَقِي جِيلُ العَرَبِيَّةِ" }] }] },
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
      frames: [frame],
    };
    const reloaded = deserializeQpg(serializeQpg(doc));
    const saved = reloaded.frames?.find((f) => f.id === "zero-box");
    expect(saved?.runAroundTopMm).toBe(0);
    expect(saved?.runAroundBottomMm).toBe(0);
  });

  it("wraps Amiri 28px / 20px line-height (painted 49px, overhang 14.5px) on Line 1 when runAroundTopMm = 0 without drifting line pitch", () => {
    const glyphs = makeGlyphs(36, 48, 6);
    // Line 1 CSS box: 3..23px. Zero-margin box starts at y = 23.84px (below CSS bottom 23px).
    const box: RunAroundRect = { left: 215, right: 427, top: 23.84, bottom: 114.84 };

    // Without verticalOverhang: Line 1 misses the box (23 < 23.84) and glyphs collide by 13.16px.
    const withoutOverhang = planRunAroundWidgets(
      glyphs, 3, 20, () => ({ left: 3, right: 655 }), [box], "rtl", { verticalOverhang: 0 },
    );
    const firstGapWithout = withoutOverhang.find((w) => w.kind === "gap");
    const firstBreakWithout = withoutOverhang.find((w) => w.kind === "break");
    expect(firstGapWithout && firstBreakWithout && firstGapWithout.pos > firstBreakWithout.pos).toBe(true);

    // With measured Amiri overhang (49 - 20) / 2 = 14.5px: Line 1 wraps immediately before the first break!
    const flowWith = { verticalOverhang: (49 - 20) / 2, endY: 0 };
    const withOverhang = planRunAroundWidgets(
      glyphs, 3, 20, () => ({ left: 3, right: 655 }), [box], "rtl", flowWith,
    );
    const firstGapWith = withOverhang.find((w) => w.kind === "gap");
    const firstBreakWith = withOverhang.find((w) => w.kind === "break");
    expect(firstGapWith).toBeDefined();
    expect(firstBreakWith).toBeDefined();
    expect(firstGapWith!.pos).toBeLessThan(firstBreakWith!.pos);
    // Vertical pitch remains an exact multiple of 20px (zero cumulative vertical drift).
    expect((flowWith.endY - 3) % 20).toBeCloseTo(0, 6);
  });

  it("wraps Amiri 16px / 20px (overhang 4px) and tight Nastaliq 16px / 16px (overhang 3px) on Line 2 when runAroundTopMm = 0, and also clears zero bottom margin", () => {
    const glyphs = makeGlyphs(96, 34, 5);
    // Line 1: 3..23, Line 2: 23..43, box starts at 43.86 (0.86px below Line 2 CSS bottom).
    const box: RunAroundRect = { left: 215, right: 427, top: 43.86, bottom: 126.86 };

    const gapsAmiri = planRunAroundWidgets(
      glyphs, 3, 20, () => ({ left: 3, right: 655 }), [box], "rtl", { verticalOverhang: 4 },
    ).filter((w) => w.kind === "gap");
    // Must wrap Line 2 (bottom 43+4=47 > 43.86) AND lines through bottom overhang (123-4=119 < 126.86).
    expect(gapsAmiri.length).toBeGreaterThanOrEqual(5);

    // Tight Nastaliq 16px / 16px (painted 22px, overhang 3px): Line 2 CSS 19..35, box at 35.17.
    const nastaliqBox: RunAroundRect = { left: 215, right: 427, top: 35.17, bottom: 118.17 };
    const gapsNastaliq = planRunAroundWidgets(
      glyphs, 3, 16, () => ({ left: 3, right: 655 }), [nastaliqBox], "rtl", { verticalOverhang: 3 },
    ).filter((w) => w.kind === "gap");
    expect(gapsNastaliq.length).toBeGreaterThanOrEqual(6);
  });

  it("has zero effect on ordinary Nastaliq (painted 22px <= lineHeight 26.4px => overhang = 0)", () => {
    const glyphs = makeGlyphs(40, 34, 5);
    const box: RunAroundRect = { left: 215, right: 427, top: 56.5, bottom: 130 };
    const baseline = planRunAroundWidgets(glyphs, 3, 26.4, () => ({ left: 3, right: 655 }), [box], "rtl", {});
    const withZeroOverhang = planRunAroundWidgets(
      glyphs, 3, 26.4, () => ({ left: 3, right: 655 }), [box], "rtl", { verticalOverhang: 0 },
    );
    expect(withZeroOverhang).toEqual(baseline);
  });

  it("measures painted glyph height across inline font-size spans in applyStoryRunAround and preserves Skip by Leading and Jump Object", () => {
    const host = document.createElement("div");
    host.setAttribute("dir", "rtl");
    host.style.boxSizing = "border-box";
    host.style.width = "658px";
    host.style.height = "220px";
    host.style.fontSize = "16px";
    host.style.lineHeight = "20px";

    const p = document.createElement("p");
    p.setAttribute("dir", "rtl");
    p.style.margin = "0";
    p.style.padding = "0";
    p.style.whiteSpace = "pre-wrap";
    p.style.fontSize = "16px";
    p.style.lineHeight = "20px";
    const span1 = document.createElement("span");
    span1.textContent = "يَقِي جِيلُ العَرَبِيَّةِ رِسَالَةً عَمِيقَةً فِي قُلُوبِ القُرَّاءِ ";
    const span2 = document.createElement("span");
    span2.style.fontSize = "28px";
    span2.textContent = "مَعَ كِتَابَةٍ دَقِيقَةٍ وَعِبَارَةٍ جَمِيلَةٍ Urdu 2026 ".repeat(3).trim();
    p.append(span1, span2);
    host.appendChild(p);
    document.body.appendChild(host);

    host.getBoundingClientRect = () => mockRect(0, 0, 658, 220);
    p.getBoundingClientRect = () => mockRect(3, 3, 652, 200);

    const origCreateRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
      const range = origCreateRange();
      const origClone = range.cloneRange.bind(range);
      const isLargeSpan = () => {
        try {
          return span2.contains(range.startContainer);
        } catch {
          return false;
        }
      };
      const slice = () => {
        try {
          return range.toString();
        } catch {
          return "";
        }
      };
      range.getClientRects = () => {
        const s = slice();
        const w = !s.trim() ? 5 : Math.max(12, s.length * 6);
        // Simulate 28px painted height on span1 and 49px painted height on inline 28px span2.
        const h = isLargeSpan() ? 49 : 28;
        return [mockRect(100, 0, w, h)] as unknown as DOMRectList;
      };
      range.getBoundingClientRect = () => {
        const s = slice();
        const w = !s.trim() ? 5 : Math.max(12, s.length * 6);
        const h = isLargeSpan() ? 49 : 28;
        return mockRect(100, 0, w, h);
      };
      range.cloneRange = () => {
        const cloned = origClone();
        const s = slice();
        const w = !s.trim() ? 5 : Math.max(12, s.length * 6);
        let toStart = true;
        cloned.collapse = (flag?: boolean) => { toStart = Boolean(flag); };
        cloned.getBoundingClientRect = () => mockRect(toStart ? 100 + w : 100, 0, 0, isLargeSpan() ? 49 : 28);
        return cloned;
      };
      return range;
    });

    try {
      const zeroMarginBox = runAroundFrameExclusionsPx(
        { page: 1, xMm: 18, yMm: 90, wMm: 174, hMm: 62 },
        [{ kind: "picture-rect", page: 1, xMm: 75, yMm: 96.3, wMm: 56, hMm: 24, runAround: true, runAroundTopMm: 0, runAroundBottomMm: 0 }],
      );
      const inserted = applyStoryRunAround(host, zeroMarginBox, "rtl", { allowInsideFrame: true });
      expect(inserted).toBeGreaterThan(0);
      const firstGap = host.querySelector('[data-print-run-around="gap"]');
      const firstBreak = host.querySelector('[data-print-run-around="break"]');
      expect(firstGap).not.toBeNull();
      expect(firstBreak).not.toBeNull();
      // Inline 49px span triggers overhang clearance on Line 1 before the first <br>.
      expect(firstGap!.compareDocumentPosition(firstBreak!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      // Jump Object + Skip by Leading still snaps cleanly to multiples of 20px.
      const jumpBox: RunAroundRect[] = [{ left: 215, right: 427, top: 23.84, bottom: 90, wrapSide: "jump" }];
      applyStoryRunAround(host, jumpBox, "rtl", { allowInsideFrame: true, skipByLeading: true });
      const skip = host.querySelector<HTMLElement>('[data-print-run-around="skip"]');
      expect(skip).not.toBeNull();
      expect(parseFloat(skip!.style.height) % 20).toBeLessThan(0.01);
    } finally {
      spy.mockRestore();
      host.remove();
    }
  });
});
