/** @vitest-environment happy-dom */

import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { applyStoryRunAround, runAroundBrowserProgram } from "../app/tools/document-studio/extensions/RunAroundLayout";
import { decodePngPixels, scanStripInkBounds } from "../app/tools/document-studio/utils/pdfInkPagination";
import {
  computeMemoizedFrameExclusions,
  type FrameExclusionCacheEntry,
  type StudioFrame,
} from "../app/tools/document-studio/components/StudioObjectLayer";
import type { RunAroundCompositionSettings } from "../app/tools/document-studio/utils/runAround";

function makeFrame(overrides: Partial<StudioFrame> & { id: string; kind: StudioFrame["kind"] }): StudioFrame {
  return {
    page: 0,
    xMm: 20,
    yMm: 20,
    wMm: 100,
    hMm: 80,
    flip: false,
    text: "",
    ...overrides,
  };
}

describe("StudioObjectLayer exclusion memoization", () => {
  it("reuses identical exclusion arrays on unrelated edits and invalidates on any wrap or geometry change", () => {
    const cache = new Map<string, FrameExclusionCacheEntry>();
    const textP0 = makeFrame({ id: "t-0", kind: "text", page: 0, xMm: 10, yMm: 10, wMm: 120, hMm: 100, text: "initial" });
    const textP1 = makeFrame({ id: "t-1", kind: "text", page: 1, xMm: 10, yMm: 10, wMm: 120, hMm: 100, text: "page two" });
    const boxP0 = makeFrame({
      id: "w-0",
      kind: "picture-round-rect",
      page: 0,
      xMm: 45,
      yMm: 30,
      wMm: 35,
      hMm: 30,
      roundnessMm: 5,
      runAround: true,
    });
    const boxP1 = makeFrame({
      id: "w-1",
      kind: "picture-ellipse",
      page: 1,
      xMm: 40,
      yMm: 30,
      wMm: 30,
      hMm: 30,
      runAround: true,
    });

    const first = computeMemoizedFrameExclusions([textP0, textP1, boxP0, boxP1], undefined, cache);
    const t0First = first.get("t-0");
    const t1First = first.get("t-1");
    expect(t0First?.length).toBeGreaterThan(0);
    expect(t1First?.length).toBeGreaterThan(0);
    expect(cache.size).toBe(2);

    // Unrelated edits (target text change + border color) keep exact array references.
    const second = computeMemoizedFrameExclusions(
      [
        { ...textP0, text: "edited copy", textColor: "#111111" },
        textP1,
        { ...boxP0, borderColor: "#222222" },
        boxP1,
      ],
      undefined,
      cache,
    );
    expect(second.get("t-0")).toBe(t0First);
    expect(second.get("t-1")).toBe(t1First);

    // Moving wrapping object on page 0 invalidates t-0 while keeping t-1 cached.
    const third = computeMemoizedFrameExclusions(
      [textP0, textP1, { ...boxP0, xMm: 52 }, boxP1],
      undefined,
      cache,
    );
    expect(third.get("t-0")).not.toBe(t0First);
    expect(third.get("t-1")).toBe(t1First);

    // Changing roundnessMm, angle1Deg, runAroundSide, margins, or kind invalidates t-0.
    const t0Third = third.get("t-0");
    const fourth = computeMemoizedFrameExclusions(
      [textP0, textP1, { ...boxP0, xMm: 52, roundnessMm: 10 }, boxP1],
      undefined,
      cache,
    );
    expect(fourth.get("t-0")).not.toBe(t0Third);

    const t0Fourth = fourth.get("t-0");
    const fifth = computeMemoizedFrameExclusions(
      [textP0, textP1, { ...boxP0, xMm: 52, roundnessMm: 10, angle1Deg: 25 }, boxP1],
      undefined,
      cache,
    );
    expect(fifth.get("t-0")).not.toBe(t0Fourth);

    const t0Fifth = fifth.get("t-0");
    const sixth = computeMemoizedFrameExclusions(
      [textP0, textP1, { ...boxP0, xMm: 52, roundnessMm: 10, angle1Deg: 25, runAroundLeftMm: 6 }, boxP1],
      undefined,
      cache,
    );
    expect(sixth.get("t-0")).not.toBe(t0Fifth);

    const t0Sixth = sixth.get("t-0");
    const seventh = computeMemoizedFrameExclusions(
      [textP0, textP1, { ...boxP0, xMm: 52, roundnessMm: 10, angle1Deg: 25, runAroundLeftMm: 6, runAroundSide: "left" }, boxP1],
      undefined,
      cache,
    );
    expect(seventh.get("t-0")).not.toBe(t0Sixth);

    // Target ignoreTextWrap & composition setting textWrapOnlyAffectsTextBeneath invalidate cleanly.
    const eighth = computeMemoizedFrameExclusions(
      [{ ...textP0, ignoreTextWrap: true }, textP1, boxP0, boxP1],
      undefined,
      cache,
    );
    expect(eighth.get("t-0")).toEqual([]);

    const compOnlyBeneath: RunAroundCompositionSettings = { textWrapOnlyAffectsTextBeneath: true };
    const ninthAbove = computeMemoizedFrameExclusions([boxP0, textP0], compOnlyBeneath, cache);
    expect(ninthAbove.get("t-0")).toEqual([]);
    const ninthBeneath = computeMemoizedFrameExclusions([textP0, boxP0], compOnlyBeneath, cache);
    expect(ninthBeneath.get("t-0")?.length).toBeGreaterThan(0);

    // Prunes deleted text frames from the cache.
    const pruned = computeMemoizedFrameExclusions([boxP0], undefined, cache);
    expect(pruned.size).toBe(0);
    expect(cache.size).toBe(0);
  });
});

describe("batched DOM measurement in applyStoryRunAround", () => {
  function installRangeGeometryMock() {
    const origBbox = Range.prototype.getBoundingClientRect;
    const origRects = Range.prototype.getClientRects;
    let bboxCalls = 0;
    let rectCalls = 0;

    const charWidth = (ch: string) => (/[A-Za-z0-9]/.test(ch) ? 8 : 10);
    const sliceWidth = (text: string, start: number, end: number) => {
      let sum = 0;
      for (let i = Math.max(0, start); i < Math.min(text.length, end); i++) sum += charWidth(text[i]!);
      return sum;
    };

    Range.prototype.getBoundingClientRect = function () {
      bboxCalls += 1;
      const node = this.startContainer;
      const text = node?.textContent ?? "";
      const total = sliceWidth(text, 0, text.length);
      const hostEl = node instanceof Element ? node : node?.parentElement;
      const rtl = hostEl ? getComputedStyle(hostEl).direction === "rtl" : false;
      if (this.collapsed) {
        const offsetW = sliceWidth(text, 0, this.startOffset);
        const w = rtl ? total - offsetW : offsetW;
        return { left: w, right: w, top: 0, bottom: 20, width: 0, height: 20, x: w, y: 0, toJSON() { return {}; } } as DOMRect;
      }
      const startW = sliceWidth(text, 0, this.startOffset);
      const width = sliceWidth(text, this.startOffset, this.endOffset);
      const left = rtl ? total - startW - width : startW;
      return { left, right: left + width, top: 0, bottom: 20, width, height: 20, x: left, y: 0, toJSON() { return {}; } } as DOMRect;
    };

    Range.prototype.getClientRects = function () {
      rectCalls += 1;
      const node = this.startContainer;
      const text = node?.textContent ?? "";
      const total = sliceWidth(text, 0, text.length);
      const hostEl = node instanceof Element ? node : node?.parentElement;
      const rtl = hostEl ? getComputedStyle(hostEl).direction === "rtl" : false;
      const startW = sliceWidth(text, 0, this.startOffset);
      const width = sliceWidth(text, this.startOffset, this.endOffset);
      const left = rtl ? total - startW - width : startW;
      const rect = { left, right: left + width, top: 0, bottom: 20, width, height: 20, x: left, y: 0, toJSON() { return {}; } };
      return [rect] as unknown as DOMRectList;
    };

    return {
      counts: () => ({ bboxCalls, rectCalls }),
      restore: () => {
        Range.prototype.getBoundingClientRect = origBbox;
        Range.prototype.getClientRects = origRects;
      },
    };
  }

  it("matches unbatched gap placement without probe leaks or injected bidi marks across mixed RTL/LTR blocks", () => {
    const mock = installRangeGeometryMock();
    const rootBox = { left: 0, right: 320, top: 0, bottom: 320, width: 320, height: 320, x: 0, y: 0, toJSON() { return {}; } } as DOMRect;
    const paraBox = { left: 0, right: 320, top: 0, bottom: 50, width: 320, height: 50, x: 0, y: 0, toJSON() { return {}; } } as DOMRect;
    const mixedCopy = "نستعلیق اردو عبارت Qalam2026 mixed text اور عربی الفاظ";
    const pureRtlCopy = "نستعلیق اردو عبارت اور عربی الفاظ مزید متن تحریر";
    const exclusion = [{ left: 110, right: 200, top: 0, bottom: 320 }];

    const singleRoot = document.createElement("div");
    singleRoot.style.direction = "rtl";
    singleRoot.innerHTML = `<p data-idx="0">${mixedCopy}</p>`;
    document.body.append(singleRoot);
    singleRoot.getBoundingClientRect = () => rootBox;
    singleRoot.querySelector("p")!.getBoundingClientRect = () => paraBox;

    const multiRoot = document.createElement("div");
    multiRoot.style.direction = "rtl";
    multiRoot.innerHTML = Array.from({ length: 5 }, (_, i) => `<p data-idx="${i}">${mixedCopy}</p>`).join("");
    document.body.append(multiRoot);
    multiRoot.getBoundingClientRect = () => rootBox;
    multiRoot.querySelectorAll("p").forEach((p, idx) => {
      const top = idx * 60;
      const r = { left: 0, right: 320, top, bottom: top + 50, width: 320, height: 50, x: 0, y: top, toJSON() { return {}; } } as DOMRect;
      p.getBoundingClientRect = () => r;
    });

    const pureRtlRoot = document.createElement("div");
    pureRtlRoot.style.direction = "rtl";
    pureRtlRoot.innerHTML = `<p>${pureRtlCopy}</p>`;
    document.body.append(pureRtlRoot);
    pureRtlRoot.getBoundingClientRect = () => rootBox;
    pureRtlRoot.querySelector("p")!.getBoundingClientRect = () => paraBox;

    try {
      // Self-contained browser bundle evaluation must remain valid.
      const program = runAroundBrowserProgram();
      expect(program).toContain("function applyStoryRunAround");

      const singleCount = applyStoryRunAround(singleRoot, exclusion, "rtl");
      const callsAfterSingle = mock.counts();

      const bodyChildrenBeforeMulti = document.body.children.length;
      const multiCount = applyStoryRunAround(multiRoot, exclusion, "rtl");
      const callsAfterMulti = mock.counts();

      expect(singleCount).toBeGreaterThan(0);
      expect(multiCount).toBe(singleCount * 5);

      // No leftover probe elements remain on document.body.
      expect(document.body.children.length).toBe(bodyChildrenBeforeMulti);

      // First paragraph in 5-block root has identical gap count & width as standalone root.
      const singleGapWidths = Array.from(singleRoot.querySelectorAll<HTMLElement>("[data-print-run-around='gap']")).map((el) => el.style.width);
      const firstMultiGapWidths = Array.from(multiRoot.querySelectorAll<HTMLElement>("[data-idx='0'] [data-print-run-around='gap']")).map((el) => el.style.width);
      expect(firstMultiGapWidths).toEqual(singleGapWidths);

      // Zero injected bidi marks anywhere in the text.
      for (const p of Array.from(multiRoot.querySelectorAll("p"))) {
        expect(p.textContent).not.toMatch(/[\u200e\u200f]/);
        expect(p.textContent).toBe(mixedCopy);
      }

      // Cross-block run caching keeps Range bbox calls across 5 identical runs bounded
      // (less than 2x the single-block run measurement + line probe cost).
      const singleCalls = callsAfterSingle.bboxCalls;
      const multiDelta = callsAfterMulti.bboxCalls - callsAfterSingle.bboxCalls;
      expect(multiDelta).toBeLessThan(singleCalls * 2);

      // Pure RTL run avoids token-level getClientRects() calls when carets advance monotonically right-to-left.
      const rectsBeforePure = mock.counts().rectCalls;
      const pureCount = applyStoryRunAround(pureRtlRoot, exclusion, "rtl");
      const rectsAfterPure = mock.counts().rectCalls;
      expect(pureCount).toBeGreaterThan(0);
      expect(rectsAfterPure - rectsBeforePure).toBeLessThanOrEqual(2);
    } finally {
      singleRoot.remove();
      multiRoot.remove();
      pureRtlRoot.remove();
      mock.restore();
    }
  });
});

function buildTestPng(
  width: number,
  height: number,
  colorType: 2 | 6,
  pixels: Uint8Array,
  filtersPerRow: readonly number[],
  interlace = 0,
): Buffer {
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const filter = filtersPerRow[y] ?? 0;
    const srcRow = y * stride;
    const prevRow = (y - 1) * stride;
    const dstOff = y * (stride + 1);
    raw[dstOff] = filter;
    for (let i = 0; i < stride; i += 1) {
      const cur = pixels[srcRow + i]!;
      const left = i >= bpp ? pixels[srcRow + i - bpp]! : 0;
      const up = y > 0 ? pixels[prevRow + i]! : 0;
      const upLeft = i >= bpp && y > 0 ? pixels[prevRow + i - bpp]! : 0;
      let pred = 0;
      if (filter === 1) pred = left;
      else if (filter === 2) pred = up;
      else if (filter === 3) pred = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      raw[dstOff + 1 + i] = (cur - pred) & 0xff;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    // CRC unused by decodePngPixels
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlace;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("decodePngPixels and strip ink scanner", () => {
  it("decodes RGBA and RGB PNGs across filters 0-4 identically and rejects unsupported PNGs", () => {
    const width = 4;
    const height = 5;
    const rgba = new Uint8Array(width * height * 4);
    rgba.fill(255); // Pure white background
    // Paint dark ink pixels on row 2 col 1 and row 3 col 2.
    for (const [x, y, val] of [[1, 2, 12], [2, 3, 40]] as const) {
      const idx = (y * width + x) * 4;
      rgba[idx] = val;
      rgba[idx + 1] = val + 5;
      rgba[idx + 2] = val + 10;
      rgba[idx + 3] = 255;
    }
    const pngRgba = buildTestPng(width, height, 6, rgba, [0, 1, 2, 3, 4]);
    const decodedRgba = decodePngPixels(pngRgba);
    expect(decodedRgba).not.toBeNull();
    expect(decodedRgba!.width).toBe(width);
    expect(decodedRgba!.height).toBe(height);
    expect(decodedRgba!.bpp).toBe(4);
    expect(Array.from(decodedRgba!.data)).toEqual(Array.from(rgba));

    // Also test 24-bit RGB (colorType=2) with mixed filters 0..4.
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i += 1) {
      rgb[i * 3] = rgba[i * 4]!;
      rgb[i * 3 + 1] = rgba[i * 4 + 1]!;
      rgb[i * 3 + 2] = rgba[i * 4 + 2]!;
    }
    const pngRgb = buildTestPng(width, height, 2, rgb, [4, 3, 2, 1, 0]);
    const decodedRgb = decodePngPixels(pngRgb);
    expect(decodedRgb).not.toBeNull();
    expect(decodedRgb!.bpp).toBe(3);
    expect(Array.from(decodedRgb!.data)).toEqual(Array.from(rgb));

    // Strip scanner returns exact CSS-scaled ink bounds matching painted rows & cols.
    const bounds = scanStripInkBounds(decodedRgba!, 100, height, [
      { index: 0, frameTop: 100, frameBottom: 102 },
      { index: 1, frameTop: 102, frameBottom: 105 },
    ]);
    expect(bounds).toEqual([
      { index: 0, min: null, max: null, left: null, right: null },
      { index: 1, min: 102, max: 104, left: 1, right: 3 },
    ]);

    // Unsupported interlaced or malformed PNG returns null cleanly (falling back to Chromium canvas).
    const interlaced = buildTestPng(width, height, 6, rgba, [0, 0, 0, 0, 0], 1);
    expect(decodePngPixels(interlaced)).toBeNull();
    expect(decodePngPixels(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});
