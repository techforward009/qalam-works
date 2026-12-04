/** @vitest-environment happy-dom */

import { describe, expect, it } from "vitest";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";
import { defaultDocumentSettings, parseDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { applyObjectGeometry } from "../app/tools/document-studio/utils/objectAttributes";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import { validatePrintFrames } from "../app/tools/document-studio/utils/printableFrames";
import {
  resolvedIgnoreTextWrap,
  resolvedRunAroundComposition,
  validRunAroundComposition,
  validRunAroundFields,
  wrappingFramesForTarget,
} from "../app/tools/document-studio/utils/runAround";
import {
  applyStoryRunAround,
  planRunAroundWidgets,
  runAroundFrameExclusionsPx,
  wordEnd,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

function makeGlyphs(widths: number[]) {
  const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
  widths.forEach((width, index) => {
    if (index) glyphs.push({ pos: glyphs.length + 1, width: 4, space: true });
    glyphs.push({ pos: glyphs.length + 1, width });
  });
  return glyphs;
}

describe("Skip by Leading", () => {
  it("snaps Jump Object and full-width skip heights to exact multiples of the resolved line pitch across Nastaliq and LTR leadings", () => {
    const glyphs = makeGlyphs(Array.from({ length: 48 }, () => 38));
    // Box starts at y=35 and ends at y=162.5 (fractional offset against 39.6px and 30.8px leadings).
    const jumpBox: RunAroundRect = { left: 160, right: 380, top: 35, bottom: 162.5, wrapSide: "jump" };

    for (const lineHeight of [39.6, 30.8, 24]) {
      for (const direction of ["rtl", "ltr"] as const) {
        const rawWidgets = planRunAroundWidgets(
          glyphs,
          0,
          lineHeight,
          () => ({ left: 0, right: 697.7 }),
          [jumpBox],
          direction,
          { align: "justify", skipByLeading: false, segments: [] },
        );
        const snappedWidgets = planRunAroundWidgets(
          glyphs,
          0,
          lineHeight,
          () => ({ left: 0, right: 697.7 }),
          [jumpBox],
          direction,
          { align: "justify", skipByLeading: true, segments: [] },
        );
        const rawSkip = rawWidgets.find(w => w.kind === "skip");
        const snappedSkip = snappedWidgets.find(w => w.kind === "skip");
        expect(rawSkip).toBeDefined();
        expect(snappedSkip).toBeDefined();
        // Snapped skip is >= raw skip and an exact integer multiple of lineHeight.
        expect(snappedSkip!.size).toBeGreaterThanOrEqual(rawSkip!.size - 1e-6);
        const multiples = snappedSkip!.size / lineHeight;
        expect(Math.abs(multiples - Math.round(multiples))).toBeLessThan(1e-6);
        // Never adds more than one full leading beyond rawSkip.
        expect(snappedSkip!.size - rawSkip!.size).toBeLessThan(lineHeight + 1e-6);
      }
    }
  });

  it("handles multiple stacked Jump Objects without cumulative vertical drift", () => {
    const glyphs = makeGlyphs(Array.from({ length: 80 }, () => 40));
    const lineHeight = 39.6;
    const boxes: RunAroundRect[] = [
      { left: 150, right: 350, top: 45, bottom: 145, wrapSide: "jump" },
      { left: 250, right: 450, top: 210, bottom: 325, wrapSide: "jump" },
    ];
    const widgets = planRunAroundWidgets(
      glyphs,
      0,
      lineHeight,
      () => ({ left: 0, right: 697.7 }),
      boxes,
      "rtl",
      { align: "justify", skipByLeading: true, segments: [] },
    );
    const skips = widgets.filter(w => w.kind === "skip");
    expect(skips).toHaveLength(2);
    for (const skip of skips) {
      const m = skip.size / lineHeight;
      expect(Math.abs(m - Math.round(m))).toBeLessThan(1e-6);
    }
  });

  it("applies identical Skip by Leading snapping in Print/PDF applyStoryRunAround while preserving exact Urdu/Arabic/mixed Unicode", () => {
    const text = "خُوب\u200cصورت اُردو عبارت، بسمِ اللّٰہِ الرَّحمٰنِ الرَّحِیم، mixed English text و ہ\u200dو کے ساتھ۔ ".repeat(8).trim();
    const root = document.createElement("div");
    root.innerHTML = `<p dir="rtl" data-text-align="justify" style="text-align:justify;line-height:39.6px">${text}</p>`;
    document.body.appendChild(root);
    const p = root.querySelector("p")!;
    const box = { left: 0, right: 697.7, top: 0, bottom: 400, width: 697.7, height: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    root.getBoundingClientRect = () => box;
    p.getBoundingClientRect = () => box;
    const origGetCS = window.getComputedStyle;
    const origRects = Range.prototype.getClientRects;
    const origBcr = Range.prototype.getBoundingClientRect;
    window.getComputedStyle = ((el: Element) => {
      const cs = origGetCS(el);
      if (el === p) {
        return { ...cs, direction: "rtl", textAlign: "justify", textAlignLast: "auto", paddingLeft: "0px", paddingRight: "0px", textIndent: "0px", fontSize: "24px", lineHeight: "39.6px", getPropertyValue: (k: string) => cs.getPropertyValue(k) } as unknown as CSSStyleDeclaration;
      }
      return cs;
    }) as typeof window.getComputedStyle;
    Range.prototype.getBoundingClientRect = function () {
      const w = this.collapsed ? 0 : Math.max(0, (this.endOffset - this.startOffset) * 6);
      return { left: 697.7 - this.endOffset * 6, right: 697.7 - this.startOffset * 6, top: 0, bottom: 34, width: w, height: 34, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
    Range.prototype.getClientRects = function () {
      const r = this.getBoundingClientRect();
      return (r.width > 0 ? [r] : []) as unknown as DOMRectList;
    };
    try {
      const jumpExcl: RunAroundRect[] = [{ left: 150, right: 400, top: 42, bottom: 170, wrapSide: "jump" }];
      applyStoryRunAround(root, jumpExcl, "rtl", { skipByLeading: true });
      const skipEl = root.querySelector<HTMLElement>("[data-print-run-around='skip']");
      expect(skipEl).not.toBeNull();
      const skipH = parseFloat(skipEl!.style.height);
      expect(Math.abs(skipH / 39.6 - Math.round(skipH / 39.6))).toBeLessThan(1e-4);
      // Authored Unicode (diacritics, ZWNJ, ZWJ, Arabic, English) must be preserved byte-for-byte.
      expect(p.textContent).toBe(text);
      // Verify wordEnd preserves ZWJ/ZWNJ inside tokens.
      let rebuilt = "";
      for (let i = 0; i < text.length;) {
        const end = wordEnd(text, i);
        rebuilt += text.slice(i, end);
        i = end;
      }
      expect(rebuilt).toBe(text);
    } finally {
      window.getComputedStyle = origGetCS;
      Range.prototype.getClientRects = origRects;
      Range.prototype.getBoundingClientRect = origBcr;
      root.remove();
    }
  });
});

describe("Text Wrap Only Affects Text Beneath & Ignore Text Wrap (Per Text Frame)", () => {
  const textBeneath: StudioFrame = { id: "t-beneath", kind: "text", page: 1, xMm: 20, yMm: 20, wMm: 140, hMm: 90, flip: false, text: "اردو متن نیچے" };
  const picMiddle: StudioFrame = { id: "p-mid", kind: "picture-rect", page: 1, xMm: 60, yMm: 35, wMm: 45, hMm: 35, flip: false, text: "", runAround: true };
  const picTop: StudioFrame = { id: "p-top", kind: "picture-rect", page: 1, xMm: 80, yMm: 45, wMm: 40, hMm: 30, flip: false, text: "", runAround: true };
  const textAbove: StudioFrame = { id: "t-above", kind: "text", page: 1, xMm: 20, yMm: 20, wMm: 140, hMm: 90, flip: false, text: "اردو متن اوپر" };

  it("respects stacking order when textWrapOnlyAffectsTextBeneath is enabled and wraps both when disabled", () => {
    const stack = [textBeneath, picMiddle, textAbove, picTop];

    // Disabled (default): both text frames are wrapped by both picture boxes.
    expect(wrappingFramesForTarget(stack, "t-beneath", { textWrapOnlyAffectsTextBeneath: false }).map(f => f.id))
      .toEqual(["p-mid", "p-top"]);
    expect(wrappingFramesForTarget(stack, "t-above", { textWrapOnlyAffectsTextBeneath: false }).map(f => f.id))
      .toEqual(["p-mid", "p-top"]);

    // Enabled: t-beneath (index 0) sees p-mid (1) & p-top (3); t-above (index 2) sees ONLY p-top (3), NOT p-mid (1)!
    expect(wrappingFramesForTarget(stack, "t-beneath", { textWrapOnlyAffectsTextBeneath: true }).map(f => f.id))
      .toEqual(["p-mid", "p-top"]);
    expect(wrappingFramesForTarget(stack, "t-above", { textWrapOnlyAffectsTextBeneath: true }).map(f => f.id))
      .toEqual(["p-top"]);

    // Main story (targetFrameId = null, base layer -1) sits beneath all floating objects.
    expect(wrappingFramesForTarget(stack, null, { textWrapOnlyAffectsTextBeneath: true }).map(f => f.id))
      .toEqual(["p-mid", "p-top"]);
  });

  it("allows one text frame to ignore text wrap while another respects the same wrapping object", () => {
    const ignoredFrame: StudioFrame = { ...textBeneath, id: "t-ignore", ignoreTextWrap: true };
    const wrappedFrame: StudioFrame = { ...textBeneath, id: "t-respect", ignoreTextWrap: false };
    const stack = [ignoredFrame, wrappedFrame, picMiddle];

    expect(wrappingFramesForTarget(stack, "t-ignore", { textWrapOnlyAffectsTextBeneath: true })).toEqual([]);
    expect(wrappingFramesForTarget(stack, "t-ignore", { textWrapOnlyAffectsTextBeneath: false })).toEqual([]);
    expect(wrappingFramesForTarget(stack, "t-respect", { textWrapOnlyAffectsTextBeneath: true }).map(f => f.id))
      .toEqual(["p-mid"]);

    // Frame-local exclusions translate accurately into target frame pixel space.
    const localExcl = runAroundFrameExclusionsPx(wrappedFrame, wrappingFramesForTarget(stack, "t-respect"));
    expect(localExcl).toHaveLength(1);
    expect(localExcl[0].left).toBeGreaterThan(0);
    expect(localExcl[0].top).toBeGreaterThan(0);
    expect(localExcl[0].right).toBeLessThan(wrappedFrame.wMm * (96 / 25.4));
  });

  it("applies frame-local wrapping in DOM (allowInsideFrame) only to non-ignored frames", () => {
    const sample = "اردو کتابت توازن حاشیہ عبارت صفحہ ".repeat(12).trim();
    const host = document.createElement("div");
    host.innerHTML = `<div data-print-frame="text" data-print-frame-id="f1"><p dir="rtl">${sample}</p></div><div data-print-frame="text" data-print-frame-id="f2"><p dir="rtl">${sample}</p></div>`;
    document.body.appendChild(host);
    const f1 = host.querySelector<HTMLElement>('[data-print-frame-id="f1"]')!;
    const f2 = host.querySelector<HTMLElement>('[data-print-frame-id="f2"]')!;
    const p1 = f1.querySelector("p")!;
    const p2 = f2.querySelector("p")!;
    const rect500 = { left: 0, right: 500, top: 0, bottom: 260, width: 500, height: 260, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    f1.getBoundingClientRect = () => rect500;
    f2.getBoundingClientRect = () => rect500;
    p1.getBoundingClientRect = () => rect500;
    p2.getBoundingClientRect = () => rect500;
    const origRects = Range.prototype.getClientRects;
    Range.prototype.getClientRects = () => [{ width: 20, height: 24, left: 0, right: 20, top: 0, bottom: 24 }] as unknown as DOMRectList;
    try {
      const f1Frame: StudioFrame = { ...textBeneath, id: "f1", ignoreTextWrap: true };
      const f2Frame: StudioFrame = { ...textBeneath, id: "f2", ignoreTextWrap: false };
      const stack = [f1Frame, f2Frame, picMiddle];
      applyStoryRunAround(f1, runAroundFrameExclusionsPx(f1Frame, wrappingFramesForTarget(stack, "f1")), "rtl", { allowInsideFrame: true });
      applyStoryRunAround(f2, runAroundFrameExclusionsPx(f2Frame, wrappingFramesForTarget(stack, "f2")), "rtl", { allowInsideFrame: true });
      expect(f1.querySelectorAll("[data-print-run-around='gap']").length).toBe(0);
      expect(f2.querySelectorAll("[data-print-run-around='gap']").length).toBeGreaterThan(0);
      expect(p1.textContent).toBe(sample);
      expect(p2.textContent).toBe(sample);
    } finally {
      Range.prototype.getClientRects = origRects;
      host.remove();
    }
  });
});

describe("QPG persistence, validation, history patch, and backward compatibility", () => {
  const baseFrame: StudioFrame = {
    id: "tb-1",
    kind: "text",
    page: 1,
    xMm: 20,
    yMm: 30,
    wMm: 100,
    hMm: 60,
    flip: false,
    text: "متن",
    runAround: false,
    ignoreTextWrap: true,
  };

  it("round-trips ignoreTextWrap and documentSettings.runAround through QPG and printableFrames", () => {
    const settings = {
      ...defaultDocumentSettings(),
      runAround: { skipByLeading: true, textWrapOnlyAffectsTextBeneath: true },
    };
    const doc: QpgDocument = {
      title: "composition-controls",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "سلام" }] }] },
      frames: [baseFrame],
      documentSettings: settings,
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
    };
    const restored = deserializeQpg(serializeQpg(doc));
    expect(restored.documentSettings.runAround).toEqual({ skipByLeading: true, textWrapOnlyAffectsTextBeneath: true });
    expect(restored.frames[0].ignoreTextWrap).toBe(true);
    expect(validatePrintFrames(restored.frames)[0].ignoreTextWrap).toBe(true);
    expect(parseDocumentSettings(restored.documentSettings).runAround).toEqual({
      skipByLeading: true,
      textWrapOnlyAffectsTextBeneath: true,
    });
  });

  it("preserves backward compatibility for legacy QPG documents without the new fields", () => {
    const legacyFrame: StudioFrame = { ...baseFrame, ignoreTextWrap: undefined };
    const doc: QpgDocument = {
      title: "legacy",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "سلام" }] }] },
      frames: [legacyFrame],
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
    };
    const restored = deserializeQpg(serializeQpg(doc));
    expect(restored.documentSettings.runAround).toBeUndefined();
    expect(restored.frames[0].ignoreTextWrap).toBeUndefined();
    expect(resolvedRunAroundComposition(restored.documentSettings.runAround)).toEqual({
      skipByLeading: false,
      textWrapOnlyAffectsTextBeneath: false,
    });
    expect(resolvedIgnoreTextWrap(restored.frames[0])).toBe(false);
  });

  it("validates fields and applies ignoreTextWrap through applyObjectGeometry (Undo/Redo path)", () => {
    expect(validRunAroundComposition(undefined)).toBe(true);
    expect(validRunAroundComposition({ skipByLeading: true, textWrapOnlyAffectsTextBeneath: false })).toBe(true);
    expect(validRunAroundComposition({ skipByLeading: "yes" })).toBe(false);
    expect(validRunAroundComposition(null)).toBe(false);
    expect(validRunAroundFields({ ignoreTextWrap: true })).toBe(true);
    expect(validRunAroundFields({ ignoreTextWrap: "true" })).toBe(false);

    const toggledOff = applyObjectGeometry(baseFrame, { ignoreTextWrap: false });
    expect(toggledOff?.ignoreTextWrap).toBe(false);
    expect(applyObjectGeometry(baseFrame, { ignoreTextWrap: "bad" as never })).toBeNull();
  });
});
