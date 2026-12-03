/** @vitest-environment happy-dom */

import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";
import { renderPrintFrame } from "../app/tools/document-studio/utils/printableFrames";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import {
  applyStoryRunAround,
  runAroundFrameExclusionsPx,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

const PX_PER_MM = 96 / 25.4;

function mockDomRect(left: number, top: number, width: number, height: number): DOMRect {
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

/**
 * Simulates a floating text frame host (`root`) and child `<p>` under an arbitrary
 * CSS zoom transform (`scale`), with deterministic per-word probe widths so we can
 * verify exact scale-invariance and border/padding box alignment across Editor,
 * Browser Print, and Server PDF.
 */
function runFrameAtScale(params: {
  frameWidthPx: number;
  frameHeightPx: number;
  borderPx: number;
  paddingPx: number;
  scale: number;
  text: string;
  direction?: "rtl" | "ltr";
  lineHeightPx?: number;
  exclusions: readonly RunAroundRect[];
}) {
  const {
    frameWidthPx,
    frameHeightPx,
    borderPx,
    paddingPx,
    scale,
    text,
    direction = "rtl",
    lineHeightPx = 26.4,
    exclusions,
  } = params;

  const host = document.createElement("div");
  host.setAttribute("dir", direction);
  host.style.boxSizing = "border-box";
  host.style.width = `${frameWidthPx}px`;
  host.style.height = `${frameHeightPx}px`;
  host.style.borderWidth = `${borderPx}px`;
  host.style.borderStyle = borderPx > 0 ? "solid" : "none";
  host.style.padding = `${paddingPx}px`;
  host.style.fontSize = "16px";
  host.style.lineHeight = `${lineHeightPx}px`;

  const p = document.createElement("p");
  p.setAttribute("dir", direction);
  p.style.margin = "0";
  p.style.padding = "0";
  p.style.fontSize = "16px";
  p.style.lineHeight = `${lineHeightPx}px`;
  p.textContent = text;
  host.appendChild(p);
  document.body.appendChild(host);

  const originX = 120;
  const originY = 80;
  const inset = borderPx + paddingPx;
  const innerWidth = frameWidthPx - 2 * inset;
  const innerHeight = frameHeightPx - 2 * inset;

  // Viewport-scaled bounding boxes (simulating CSS transform: scale(scale))
  host.getBoundingClientRect = () =>
    mockDomRect(originX, originY, frameWidthPx * scale, frameHeightPx * scale);
  p.getBoundingClientRect = () =>
    mockDomRect(
      originX + inset * scale,
      originY + inset * scale,
      innerWidth * scale,
      innerHeight * scale,
    );

  // Mock Range metrics: offscreen probe is unscaled (1.0x), live sample is scaled by `scale`.
  const origCreateRange = document.createRange.bind(document);
  const createRangeSpy = vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = origCreateRange();
    const origClone = range.cloneRange.bind(range);
    const sliceLen = () => {
      try {
        const s = range.toString();
        return s.length;
      } catch {
        return 0;
      }
    };
    const isLiveNode = () => {
      try {
        return host.contains(range.startContainer);
      } catch {
        return false;
      }
    };
    range.getClientRects = () => {
      const len = sliceLen();
      const s = isLiveNode() ? scale : 1;
      const w = Math.max(4, len * 6.5) * s;
      const h = 18 * s;
      const rect = mockDomRect(0, 0, w, h);
      return [rect] as unknown as DOMRectList;
    };
    range.getBoundingClientRect = () => {
      const len = sliceLen();
      const s = isLiveNode() ? scale : 1;
      return mockDomRect(0, 0, Math.max(0, len * 6.5) * s, 18 * s);
    };
    range.cloneRange = () => {
      const cloned = origClone();
      const startOff = range.startOffset;
      const endOff = range.endOffset;
      let collapsedToStart = true;
      cloned.collapse = (toStart?: boolean) => {
        collapsedToStart = Boolean(toStart);
      };
      cloned.getBoundingClientRect = () => {
        const x = collapsedToStart ? startOff * 6.5 : endOff * 6.5;
        return mockDomRect(x, 0, 0, 18);
      };
      return cloned;
    };
    return range;
  });

  try {
    const inserted = applyStoryRunAround(host, exclusions, direction, { allowInsideFrame: true });
    const gaps = Array.from(host.querySelectorAll<HTMLElement>('[data-print-run-around="gap"]')).map((el) =>
      parseFloat(el.style.width || "0"),
    );
    const skips = Array.from(host.querySelectorAll<HTMLElement>('[data-print-run-around="skip"]')).map((el) =>
      parseFloat(el.style.height || "0"),
    );
    return { inserted, gaps, skips };
  } finally {
    createRangeSpy.mockRestore();
    host.remove();
  }
}

describe("Phase 4: Floating text-frame Run Around coordinate parity", () => {
  const urduText = "اردو متن فریم کتابت توازن حاشیہ عبارت صفحہ قلم زبان علم ادب تاریخ روشنی معیار خوبصورتی نشست ".repeat(4).trim();
  const arabicText = "العربية الفصحى في إطار النص العائم مع التفاف دقيق حول الصندوق ".repeat(4).trim();
  const mixedText = "العربية مع النص Urdu 2026 کتابت توازن حاشیہ عبارت Page 123 صفحہ قلم زبان علم ".repeat(4).trim();

  it("produces identical gap widths across zoom scales (0.75, 1.0, 1.25, 1.5) for Urdu Nastaliq frames", () => {
    const frame = { page: 1, xMm: 18, yMm: 120, wMm: 82, hMm: 52 };
    const wrapBox = { kind: "picture-rect" as const, page: 1, xMm: 46, yMm: 132, wMm: 24, hMm: 22, runAround: true, runAroundMarginMm: 2 };
    const exclusions = runAroundFrameExclusionsPx(frame, [wrapBox]);
    expect(exclusions).toHaveLength(1);

    const ref = runFrameAtScale({
      frameWidthPx: frame.wMm * PX_PER_MM,
      frameHeightPx: frame.hMm * PX_PER_MM,
      borderPx: 1,
      paddingPx: 2,
      scale: 1,
      text: urduText,
      direction: "rtl",
      exclusions,
    });
    expect(ref.gaps.length).toBeGreaterThan(0);

    for (const scale of [0.5, 0.75, 1.25, 1.5, 2.0]) {
      const scaled = runFrameAtScale({
        frameWidthPx: frame.wMm * PX_PER_MM,
        frameHeightPx: frame.hMm * PX_PER_MM,
        borderPx: 1,
        paddingPx: 2,
        scale,
        text: urduText,
        direction: "rtl",
        exclusions,
      });
      expect(scaled.gaps.length).toBe(ref.gaps.length);
      scaled.gaps.forEach((w, idx) => {
        expect(Math.abs(w - ref.gaps[idx])).toBeLessThanOrEqual(0.01);
      });
    }
  });

  it("handles narrow floating text frames without snap-induced drift across zoom levels", () => {
    const narrowFrame = { page: 1, xMm: 18, yMm: 165, wMm: 42, hMm: 60 };
    const sideBox = { kind: "picture-rect" as const, page: 1, xMm: 18, yMm: 178, wMm: 14, hMm: 18, runAround: true, runAroundMarginMm: 1.5 };
    const exclusions = runAroundFrameExclusionsPx(narrowFrame, [sideBox]);
    expect(exclusions).toHaveLength(1);

    const at100 = runFrameAtScale({
      frameWidthPx: narrowFrame.wMm * PX_PER_MM,
      frameHeightPx: narrowFrame.hMm * PX_PER_MM,
      borderPx: 1,
      paddingPx: 2,
      scale: 1,
      text: urduText,
      exclusions,
    });
    const at75 = runFrameAtScale({
      frameWidthPx: narrowFrame.wMm * PX_PER_MM,
      frameHeightPx: narrowFrame.hMm * PX_PER_MM,
      borderPx: 1,
      paddingPx: 2,
      scale: 0.75,
      text: urduText,
      exclusions,
    });
    expect(at100.inserted).toBeGreaterThan(0);
    expect(at75.gaps).toEqual(at100.gaps);
    expect(at75.skips).toEqual(at100.skips);
  });

  it("handles wide floating text frames with multiple exclusions and mixed Arabic/Urdu/LTR text", () => {
    const wideFrame = { page: 1, xMm: 18, yMm: 95, wMm: 174, hMm: 56 };
    const box1 = { kind: "picture-rect" as const, page: 1, xMm: 52, yMm: 108, wMm: 24, hMm: 20, runAround: true, runAroundMarginMm: 2 };
    const box2 = { kind: "picture-rect" as const, page: 1, xMm: 124, yMm: 108, wMm: 24, hMm: 20, runAround: true, runAroundMarginMm: 2 };
    const exclusions = runAroundFrameExclusionsPx(wideFrame, [box1, box2]);
    expect(exclusions).toHaveLength(2);

    for (const sampleText of [arabicText, mixedText]) {
      const at100 = runFrameAtScale({
        frameWidthPx: wideFrame.wMm * PX_PER_MM,
        frameHeightPx: wideFrame.hMm * PX_PER_MM,
        borderPx: 1.89,
        paddingPx: 2,
        scale: 1,
        text: sampleText,
        direction: "rtl",
        exclusions,
      });
      const at125 = runFrameAtScale({
        frameWidthPx: wideFrame.wMm * PX_PER_MM,
        frameHeightPx: wideFrame.hMm * PX_PER_MM,
        borderPx: 1.89,
        paddingPx: 2,
        scale: 1.25,
        text: sampleText,
        direction: "rtl",
        exclusions,
      });
      expect(at100.gaps.length).toBeGreaterThan(2);
      expect(at125.gaps).toEqual(at100.gaps);
    }
  });

  it("accounts for thick borders and borderless frames consistently with printableFrames.ts", () => {
    const baseFrame: StudioFrame = {
      id: "tf-border-test",
      kind: "text",
      page: 1,
      xMm: 18,
      yMm: 30,
      wMm: 82,
      hMm: 52,
      flip: false,
      text: urduText,
      borderWidthMm: 1.5,
      borderPattern: "solid",
      borderColor: "#1d4ed8",
    };
    const printThick = renderPrintFrame(baseFrame);
    expect(printThick).toContain("border:1.5mm solid #1d4ed8;");
    expect(printThick).toContain("padding:0.5291666667mm;");

    const printNone = renderPrintFrame({ ...baseFrame, borderPattern: "none" });
    expect(printNone).toContain("border:none;");
    expect(printNone).toContain("padding:0.5291666667mm;");

    const wrapBox = { kind: "picture-rect" as const, page: 1, xMm: 46, yMm: 42, wMm: 22, hMm: 20, runAround: true, runAroundMarginMm: 2 };
    const exclusions = runAroundFrameExclusionsPx(baseFrame, [wrapBox]);

    const thick100 = runFrameAtScale({
      frameWidthPx: baseFrame.wMm * PX_PER_MM,
      frameHeightPx: baseFrame.hMm * PX_PER_MM,
      borderPx: 1.5 * PX_PER_MM,
      paddingPx: 2,
      scale: 1,
      text: urduText,
      exclusions,
    });
    const thick75 = runFrameAtScale({
      frameWidthPx: baseFrame.wMm * PX_PER_MM,
      frameHeightPx: baseFrame.hMm * PX_PER_MM,
      borderPx: 1.5 * PX_PER_MM,
      paddingPx: 2,
      scale: 0.75,
      text: urduText,
      exclusions,
    });
    expect(thick100.gaps.length).toBeGreaterThan(0);
    expect(thick75.gaps).toEqual(thick100.gaps);

    const none100 = runFrameAtScale({
      frameWidthPx: baseFrame.wMm * PX_PER_MM,
      frameHeightPx: baseFrame.hMm * PX_PER_MM,
      borderPx: 0,
      paddingPx: 2,
      scale: 1,
      text: urduText,
      exclusions,
    });
    const none75 = runFrameAtScale({
      frameWidthPx: baseFrame.wMm * PX_PER_MM,
      frameHeightPx: baseFrame.hMm * PX_PER_MM,
      borderPx: 0,
      paddingPx: 2,
      scale: 0.75,
      text: urduText,
      exclusions,
    });
    expect(none100.gaps.length).toBeGreaterThan(0);
    expect(none75.gaps).toEqual(none100.gaps);
  });

  it("preserves legacy QPG documents with omitted border fields and default 1px border", () => {
    const legacyDoc: QpgDocument = {
      title: "legacy-frame-doc",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "مرحبا" }] }] },
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
      frames: [
        {
          id: "legacy-tf",
          kind: "text",
          page: 1,
          xMm: 20,
          yMm: 40,
          wMm: 80,
          hMm: 50,
          flip: false,
          text: urduText,
        },
        {
          id: "legacy-wrap",
          kind: "picture-rect",
          page: 1,
          xMm: 48,
          yMm: 52,
          wMm: 22,
          hMm: 20,
          flip: false,
          text: "",
          runAround: true,
        },
      ],
    };
    const roundTripped = deserializeQpg(serializeQpg(legacyDoc));
    const tf = roundTripped.frames?.find((f) => f.id === "legacy-tf");
    expect(tf).toBeDefined();
    expect(tf?.borderWidthMm).toBeUndefined();
    expect(tf?.borderPattern).toBeUndefined();
    const printHtml = renderPrintFrame(tf!);
    expect(printHtml).toContain("border:0.2645833333mm solid #000;");
  });

  it("keeps StudioTextFrame font-loading re-measurement active for multi-line wrapped frames and uses exact text frame boxes", () => {
    const textFrameSrc = fs.readFileSync(
      path.resolve("app/tools/document-studio/components/StudioTextFrame.tsx"),
      "utf8",
    );
    const objectLayerSrc = fs.readFileSync(
      path.resolve("app/tools/document-studio/components/StudioObjectLayer.tsx"),
      "utf8",
    );
    expect(textFrameSrc).toContain("if (!singleLine && !hasWrap) return;");
    expect(textFrameSrc).toContain('document.fonts?.addEventListener?.("loadingdone", rerun)');
    expect(textFrameSrc).toContain("document.fonts?.ready?.then(rerun)");
    expect(textFrameSrc).toContain("cssBorderStyleForPattern(borderPattern)");
    expect(objectLayerSrc).toContain('const exactTextBox = frame.kind === "text"');
    expect(objectLayerSrc).toContain("borderWidthMm={frame.borderWidthMm}");
    expect(objectLayerSrc).toContain("borderPattern={frame.borderPattern}");
  });

  it("does not drift scale on unscaled content-box roots with fractional CSS width vs integer offsetWidth", () => {
    const runContentBoxRoot = (offsetWidthValue: number) => {
      const root = document.createElement("div");
      root.setAttribute("dir", "rtl");
      root.style.boxSizing = "content-box";
      root.style.width = "601.7px";
      root.style.height = "800px";
      root.style.fontSize = "16px";
      root.style.lineHeight = "26.4px";
      Object.defineProperty(root, "offsetWidth", { value: offsetWidthValue, configurable: true });

      const p = document.createElement("p");
      p.setAttribute("dir", "rtl");
      p.style.margin = "0";
      p.style.padding = "0";
      p.style.boxSizing = "border-box";
      p.style.width = "601.7px";
      p.style.height = "220px";
      p.style.fontSize = "16px";
      p.style.lineHeight = "26.4px";
      p.textContent = urduText;
      root.appendChild(p);
      document.body.appendChild(root);

      root.getBoundingClientRect = () => mockDomRect(0, 0, 601.7, 800);
      p.getBoundingClientRect = () => mockDomRect(0, 0, 601.7, 220);

      const origCreateRange = document.createRange.bind(document);
      const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
        const range = origCreateRange();
        const origClone = range.cloneRange.bind(range);
        const sliceLen = () => {
          try {
            return range.toString().length;
          } catch {
            return 0;
          }
        };
        range.getClientRects = () => [mockDomRect(0, 0, Math.max(4, sliceLen() * 6.5), 18)] as unknown as DOMRectList;
        range.getBoundingClientRect = () => mockDomRect(0, 0, Math.max(0, sliceLen() * 6.5), 18);
        range.cloneRange = () => {
          const cloned = origClone();
          const startOff = range.startOffset;
          const endOff = range.endOffset;
          let collapsedToStart = true;
          cloned.collapse = (toStart?: boolean) => {
            collapsedToStart = Boolean(toStart);
          };
          cloned.getBoundingClientRect = () => mockDomRect(collapsedToStart ? startOff * 6.5 : endOff * 6.5, 0, 0, 18);
          return cloned;
        };
        return range;
      });

      try {
        const exclusions: RunAroundRect[] = [{ left: 200, right: 400, top: 10, bottom: 90 }];
        const inserted = applyStoryRunAround(root, exclusions, "rtl");
        const gaps = Array.from(root.querySelectorAll<HTMLElement>('[data-print-run-around="gap"]')).map(el =>
          parseFloat(el.style.width || "0"),
        );
        return { inserted, gaps };
      } finally {
        spy.mockRestore();
        root.remove();
      }
    };

    const refExact = runContentBoxRoot(601.7);
    const integerOffset = runContentBoxRoot(602);
    expect(refExact.inserted).toBeGreaterThan(0);
    expect(refExact.gaps.length).toBeGreaterThan(0);
    expect(integerOffset.gaps).toEqual(refExact.gaps);
  });
});
