/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { DecorationSet, EditorView } from "@tiptap/pm/view";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";
import {
  applyStoryRunAround,
  createRunAroundPlugin,
  setRunAroundFrames,
} from "../app/tools/document-studio/extensions/RunAroundLayout";
import {
  qalamPaginationKey,
  type QalamPaginationPluginState,
} from "../app/tools/document-studio/extensions/QalamPagination";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import { wrappingFramesForTarget } from "../app/tools/document-studio/utils/runAround";
import {
  planRunAroundWidgets,
  runAroundContentExclusionPx,
  runAroundFrameExclusionsPx,
  type RunAroundBox,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

const PX_PER_MM = 96 / 25.4;
const PAGE_W = 210 * PX_PER_MM;
const PAGE_H = 297 * PX_PER_MM;
const MARGIN = 12.7 * PX_PER_MM;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const CONTENT_H = PAGE_H - 2 * MARGIN;
const GAP = 24;
const STRIDE = PAGE_H + GAP;

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: {
      content: "text*",
      group: "block",
      toDOM: () => ["p", { dir: "rtl", "data-text-align": "justify", style: "text-align:justify;line-height:39.6px" }, 0],
    },
    text: { group: "inline" },
  },
});

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function makeGlyphs(widths: number[]) {
  const glyphs: Array<{ pos: number; width: number; space?: boolean }> = [];
  widths.forEach((width, i) => {
    if (i) glyphs.push({ pos: glyphs.length + 1, width: 4, space: true });
    glyphs.push({ pos: glyphs.length + 1, width });
  });
  return glyphs;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

describe("Paged-mode Run Around skip-spacer parity (Editor, Browser Print, Server PDF)", () => {
  it("renders Editor [data-run-around-skip] and Print/PDF [data-print-run-around='skip'] with clear:none (never clear:both) so QalamPagination page floats are never cleared", () => {
    const origRangeBcr = Range.prototype.getBoundingClientRect;
    const origRangeRects = Range.prototype.getClientRects;
    Range.prototype.getBoundingClientRect = function () {
      const w = this.collapsed ? 0 : Math.max(0, (this.endOffset - this.startOffset) * 6);
      return rect(CONTENT_W - this.endOffset * 6, 0, w, 34);
    };
    Range.prototype.getClientRects = function () {
      const r = this.getBoundingClientRect();
      return (r.width > 0 ? [r] : []) as unknown as DOMRectList;
    };

    const rafQueue = new Map<number, FrameRequestCallback>();
    let rafId = 1;
    const rafSpy = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(cb => {
      const id = rafId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cancelRafSpy = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => {
      rafQueue.delete(id);
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const paginationState: QalamPaginationPluginState = {
      geometry: {
        enabled: true,
        pageWidthPx: PAGE_W,
        pageHeightPx: PAGE_H,
        marginTopPx: MARGIN,
        marginBottomPx: MARGIN,
        marginLeftPx: MARGIN,
        marginRightPx: MARGIN,
        gapPx: GAP,
        canvasColor: "#ffffff",
        minimumPages: 1,
      },
      pageCount: 1,
      decorations: DecorationSet.empty,
      oversized: [],
      remeasureTick: 0,
    };
    const stubPagination = new Plugin<QalamPaginationPluginState>({
      key: qalamPaginationKey,
      state: { init: () => paginationState, apply: (_tr, v) => v },
    });

    const urduArabicMixed = "خُوب\u200cصورت اُردو عبارت، بسمِ اللّٰہِ الرَّحمٰنِ الرَّحِیم، mixed English text و ہ\u200dو کے ساتھ۔ ".repeat(8).trim();
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, schema.text(urduArabicMixed)),
      schema.node("paragraph", null, schema.text("دوسرا پیراگراف کتابت توازن حاشیہ مضمون صفحہ۔ ".repeat(4).trim())),
    ]);
    const view = new EditorView(container, { state: EditorState.create({ doc, plugins: [stubPagination, createRunAroundPlugin()] }) });
    const jumpFrame: RunAroundBox = { page: 1, kind: "picture-rect", xMm: 70, yMm: 34, wMm: 60, hMm: 31, runAround: true, runAroundSide: "jump" };
    setRunAroundFrames(view, [jumpFrame], { skipByLeading: true, textWrapOnlyAffectsTextBeneath: true });

    view.dom.getBoundingClientRect = () => rect(0, 0, PAGE_W, PAGE_H);
    const ps = view.dom.querySelectorAll("p");
    ps[0].getBoundingClientRect = () => rect(MARGIN, MARGIN, CONTENT_W, 420);
    ps[1].getBoundingClientRect = () => rect(MARGIN, MARGIN + 430, CONTENT_W, 120);
    const savedGetCS = window.getComputedStyle;
    window.getComputedStyle = ((el: Element) => {
      const cs = savedGetCS(el);
      if (el.tagName === "P") {
        return { ...cs, direction: "rtl", textAlign: "justify", textAlignLast: "auto", paddingLeft: "0px", paddingRight: "0px", paddingTop: "0px", borderLeftWidth: "0px", borderRightWidth: "0px", borderTopWidth: "0px", textIndent: "0px", fontSize: "24px", lineHeight: "39.6px", getPropertyValue: (k: string) => cs.getPropertyValue(k) } as unknown as CSSStyleDeclaration;
      }
      return cs;
    }) as typeof window.getComputedStyle;
    vi.spyOn(view, "coordsAtPos").mockReturnValue({ left: MARGIN + CONTENT_W, right: MARGIN + CONTENT_W, top: MARGIN + 2, bottom: MARGIN + 36 });

    const printRoot = document.createElement("div");
    printRoot.innerHTML = `<p dir="rtl" data-text-align="justify" style="text-align:justify;line-height:39.6px">${urduArabicMixed}</p><p dir="rtl" style="line-height:39.6px">دوسرا پیراگراف کتابت توازن حاشیہ مضمون صفحہ۔</p>`;
    document.body.appendChild(printRoot);
    printRoot.getBoundingClientRect = () => rect(0, 0, CONTENT_W, CONTENT_H);
    const printPs = printRoot.querySelectorAll("p");
    printPs[0].getBoundingClientRect = () => rect(0, 0, CONTENT_W, 420);
    printPs[1].getBoundingClientRect = () => rect(0, 430, CONTENT_W, 120);

    cleanups.push(() => {
      window.getComputedStyle = savedGetCS;
      if (!view.isDestroyed) view.destroy();
      container.remove();
      printRoot.remove();
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      Range.prototype.getBoundingClientRect = origRangeBcr;
      Range.prototype.getClientRects = origRangeRects;
    });

    for (const [, cb] of [...rafQueue.entries()]) {
      rafQueue.clear();
      cb(performance.now());
    }

    const editorSkip = view.dom.querySelector<HTMLElement>("[data-run-around-skip]");
    expect(editorSkip).not.toBeNull();
    expect(editorSkip!.style.clear).toBe("none");
    expect(editorSkip!.getAttribute("style")).not.toContain("clear:both");
    const editorSkipH = parseFloat(editorSkip!.style.height);
    expect(Math.abs(editorSkipH / 39.6 - Math.round(editorSkipH / 39.6))).toBeLessThan(1e-4);

    // Matching Browser Print / Server PDF skip spacer must also use clear:none and identical height.
    const excl = runAroundContentExclusionPx(jumpFrame, CONTENT_H, MARGIN, MARGIN)!;
    applyStoryRunAround(printRoot, [excl], "rtl", { contentHeightPx: CONTENT_H, skipByLeading: true });
    const printSkip = printRoot.querySelector<HTMLElement>("[data-print-run-around='skip']");
    expect(printSkip).not.toBeNull();
    expect(printSkip!.style.clear).toBe("none");
    expect(printSkip!.getAttribute("style")).not.toContain("clear:both");
    expect(parseFloat(printSkip!.style.height)).toBeCloseTo(editorSkipH, 1);
    expect(printPs[0].textContent).toBe(urduArabicMixed);
  });

  it("clamps a Jump Object skip near a page boundary cleanly to pageBottom so Page 2 text starts at Page 2 top without downward shift", () => {
    const lineHeight = 35.2;
    const glyphs = makeGlyphs(Array.from({ length: 600 }, () => 40));
    const pages = { stride: STRIDE, marginTop: MARGIN, contentBottom: PAGE_H - MARGIN };
    // Jump Object near bottom of Page 1 (y = 950..1070px; pageBottom = 1074.5px).
    const nearBoundaryJump: RunAroundRect = { left: 160, right: 420, top: 960, bottom: 1070, wrapSide: "jump" };
    // Second wrapping box on Page 2 to verify multi-page continuation stays aligned.
    const page2Box: RunAroundRect = { left: 200, right: 420, top: STRIDE + MARGIN + 80, bottom: STRIDE + MARGIN + 160 };

    const widgets = planRunAroundWidgets(
      glyphs,
      MARGIN,
      lineHeight,
      () => ({ left: MARGIN, right: PAGE_W - MARGIN }),
      [nearBoundaryJump, page2Box],
      "rtl",
      { align: "justify", skipByLeading: true, pages, segments: [] },
    );
    const skip = widgets.find(w => w.kind === "skip");
    expect(skip).toBeDefined();
    // Skip height must not overshoot pageBottom by a full leading into Page 2.
    expect(skip!.size).toBeLessThanOrEqual(pages.contentBottom - MARGIN + 1);
    // Page 2 box must still be wrapped (gaps emitted for Page 2).
    expect(widgets.some(w => w.kind === "gap")).toBe(true);
  });

  it("handles Jump Object + multiple wrapping objects + Text Wrap Only Affects Text Beneath + multi-frame stacking + legacy QPG compatibility", () => {
    const jumpBox: StudioFrame = { id: "jump", kind: "picture-rect", page: 1, xMm: 60, yMm: 30, wMm: 60, hMm: 30, flip: false, text: "", runAround: true, runAroundSide: "jump" };
    const tfBeneath: StudioFrame = { id: "tf-beneath", kind: "text", page: 1, xMm: 20, yMm: 100, wMm: 120, hMm: 60, flip: false, text: "متن نیچے" };
    const wrapMid: StudioFrame = { id: "wrap-mid", kind: "picture-rect", page: 1, xMm: 60, yMm: 110, wMm: 30, hMm: 30, flip: false, text: "", runAround: true };
    const tfAbove: StudioFrame = { id: "tf-above", kind: "text", page: 1, xMm: 20, yMm: 100, wMm: 120, hMm: 60, flip: false, text: "متن اوپر" };
    const stack = [jumpBox, tfBeneath, wrapMid, tfAbove];

    const comp = { skipByLeading: true, textWrapOnlyAffectsTextBeneath: true };
    expect(wrappingFramesForTarget(stack, "tf-beneath", comp).map(f => f.id)).toEqual(["wrap-mid"]);
    expect(wrappingFramesForTarget(stack, "tf-above", comp)).toEqual([]);
    expect(runAroundFrameExclusionsPx(tfBeneath, wrappingFramesForTarget(stack, "tf-beneath", comp))).toHaveLength(1);
    expect(runAroundFrameExclusionsPx(tfAbove, wrappingFramesForTarget(stack, "tf-above", comp))).toHaveLength(0);

    // Legacy QPG without documentSettings.runAround or ignoreTextWrap keeps default behavior.
    const legacyDoc: QpgDocument = {
      title: "legacy-check",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "اردو متن" }] }] },
      frames: [tfBeneath, wrapMid],
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
    };
    const roundTrip = deserializeQpg(serializeQpg(legacyDoc));
    expect(roundTrip.documentSettings.runAround).toBeUndefined();
    expect(roundTrip.frames[0].ignoreTextWrap).toBeUndefined();
  });
});
