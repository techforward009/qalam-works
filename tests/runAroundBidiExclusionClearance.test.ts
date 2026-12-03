/** @vitest-environment happy-dom */

import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import {
  applyStoryRunAround,
  planRunAroundWidgets,
  runAroundBrowserProgram,
  runAroundFrameExclusionsPx,
  type RunAroundRect,
} from "../app/tools/document-studio/utils/runAroundFlow";

const PX_PER_MM = 96 / 25.4;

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

/**
 * Runs `applyStoryRunAround` with a simulated bidi-boundary caret jump on
 * LTR tokens / spaces inside an RTL paragraph (matching Chromium's exact
 * `getBoundingClientRect` behavior for "النص Urdu 2026 کتابت" and Jameel
 * Nastaleeq zero-width spaces) so we can verify every bidi clearance invariant.
 */
function runBidiStory(params: {
  text: string;
  direction?: "rtl" | "ltr";
  whiteSpace?: "pre-wrap" | "normal";
  unicodeBidi?: "plaintext" | "normal";
  widthPx?: number;
  heightPx?: number;
  lineHeightPx?: number;
  zeroWidthRtlSpace?: boolean;
  exclusions: readonly RunAroundRect[];
  skipByLeading?: boolean;
}) {
  const {
    text,
    direction = "rtl",
    whiteSpace = "pre-wrap",
    unicodeBidi = "plaintext",
    widthPx = 650,
    heightPx = 220,
    lineHeightPx = 20,
    zeroWidthRtlSpace = false,
    exclusions,
    skipByLeading = false,
  } = params;

  const host = document.createElement("div");
  host.setAttribute("dir", direction);
  host.style.boxSizing = "border-box";
  host.style.width = `${widthPx}px`;
  host.style.height = `${heightPx}px`;
  host.style.fontSize = "16px";
  host.style.lineHeight = `${lineHeightPx}px`;

  const p = document.createElement("p");
  p.setAttribute("dir", direction);
  p.style.margin = "0";
  p.style.padding = "0";
  p.style.whiteSpace = whiteSpace;
  p.style.unicodeBidi = unicodeBidi;
  p.style.fontSize = "16px";
  p.style.lineHeight = `${lineHeightPx}px`;
  p.textContent = text;
  host.appendChild(p);
  document.body.appendChild(host);

  host.getBoundingClientRect = () => mockRect(0, 0, widthPx, heightPx);
  p.getBoundingClientRect = () => mockRect(3, 3, widthPx - 6, heightPx - 6);

  const origCreateRange = document.createRange.bind(document);
  const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = origCreateRange();
    const origClone = range.cloneRange.bind(range);
    const slice = () => {
      try {
        return range.toString();
      } catch {
        return "";
      }
    };
    const isLatinOrDigit = (s: string) => /^[A-Za-z0-9&]+$/.test(s);
    const tokenWidth = (s: string) => {
      if (!s.trim()) return zeroWidthRtlSpace ? 0 : 5;
      return Math.max(12, s.length * 6);
    };
    range.getClientRects = () => {
      const s = slice();
      const w = tokenWidth(s);
      // Place token rect at x = 100 .. 100 + w
      return [mockRect(100, 0, w, 18)] as unknown as DOMRectList;
    };
    range.getBoundingClientRect = () => {
      const s = slice();
      return mockRect(100, 0, tokenWidth(s), 18);
    };
    range.cloneRange = () => {
      const cloned = origClone();
      const s = slice();
      const w = tokenWidth(s);
      let toStart = true;
      cloned.collapse = (flag?: boolean) => {
        toStart = Boolean(flag);
      };
      cloned.getBoundingClientRect = () => {
        // Simulate Chromium's bidi-boundary caret jump on spaces before LTR runs
        // (advance = 129px when ink = 0 or 5) and on trailing LTR digits ("2026"/"123":
        // endCaret jumps backwards by 70px outside the token's ink box).
        if (!s.trim() && zeroWidthRtlSpace) {
          return mockRect(toStart ? 100 : 229, 0, 0, 18);
        }
        if (isLatinOrDigit(s)) {
          return mockRect(toStart ? 100 : 30, 0, 0, 18);
        }
        return mockRect(toStart ? 100 + w : 100, 0, 0, 18);
      };
      return cloned;
    };
    return range;
  });

  try {
    const inserted = applyStoryRunAround(host, exclusions, direction, {
      allowInsideFrame: true,
      skipByLeading,
    });
    const guards = Array.from(host.querySelectorAll<HTMLElement>('[data-print-run-around="bidi"]'));
    const gaps = Array.from(host.querySelectorAll<HTMLElement>('[data-print-run-around="gap"]')).map((el) =>
      parseFloat(el.style.width || "0"),
    );
    const skips = Array.from(host.querySelectorAll<HTMLElement>('[data-print-run-around="skip"]')).map((el) =>
      parseFloat(el.style.height || "0"),
    );
    const finalText = p.textContent ?? "";
    const finalUnicodeBidi = p.style.unicodeBidi;
    const finalDirection = p.style.direction;
    const styleTag = document.getElementById("qalam-run-around-bidi-guard")?.textContent ?? "";
    return {
      inserted,
      guards: guards.map((g) => g.getAttribute("data-run-around-dir")),
      gaps,
      skips,
      finalText,
      finalUnicodeBidi,
      finalDirection,
      styleTag,
    };
  } finally {
    spy.mockRestore();
    host.remove();
  }
}

describe("Phase 5: Mixed-bidi exclusion clearance around multiple Run Around objects", () => {
  const twoBoxExclusions = runAroundFrameExclusionsPx(
    { page: 1, xMm: 18, yMm: 95, wMm: 174, hMm: 56 },
    [
      { kind: "picture-rect", page: 1, xMm: 52, yMm: 108, wMm: 24, hMm: 20, runAround: true },
      { kind: "picture-rect", page: 1, xMm: 124, yMm: 108, wMm: 24, hMm: 20, runAround: true },
    ],
  );

  it("1. handles two simultaneous wrapping objects with directional bidi guards and zero injected text characters", () => {
    const text = "العربية مع النص Urdu 2026 کتابت توازن حاشیہ عبارت صفحہ قلم زبان علم ادب تاریخ روشنی معیار ".repeat(5).trim();
    const res = runBidiStory({ text, direction: "rtl", exclusions: twoBoxExclusions });

    expect(res.inserted).toBeGreaterThan(0);
    expect(res.gaps.length).toBeGreaterThanOrEqual(4);
    expect(res.guards.length).toBe(res.gaps.length);
    expect(res.guards.every((d) => d === "rtl")).toBe(true);
    // Authored Unicode must remain 100% untouched (no injected RLM/LRM text nodes).
    expect(res.finalText).toBe(text);
    expect(/[\u200E\u200F]/.test(res.finalText)).toBe(false);
    // Bidi guard stylesheet must be injected with real U+200F/U+200E characters.
    expect(res.styleTag).toContain(`content:"${String.fromCharCode(0x200f)}"`);
    expect(res.styleTag).toContain(`content:"${String.fromCharCode(0x200e)}"`);
  });

  it("2. locks unicode-bidi: plaintext blocks to resolved direction so continuation lines starting with LTR words never flip", () => {
    const text = "العربية مع النص Urdu 2026 کتابت توازن حاشیہ عبارت صفحہ قلم زبان علم ادب تاریخ روشنی معیار ".repeat(4).trim();
    const res = runBidiStory({ text, direction: "rtl", unicodeBidi: "plaintext", exclusions: twoBoxExclusions });
    expect(res.finalUnicodeBidi).toBe("isolate");
    expect(res.finalDirection).toBe("rtl");
  });

  it("3. prevents Jameel Noori Nastaleeq zero-width spaces from inflating via bidi caret jumps near tight top boundaries", () => {
    const text = "خُوب\u200Cصورت اُردو عبارت Page 2026 بسمِ اللّٰہِ الرَّحمٰنِ الرَّحِیم، Urdu & English 123 کتابت توازن حاشیہ ".repeat(5).trim();
    const res = runBidiStory({
      text,
      direction: "rtl",
      lineHeightPx: 26.4,
      zeroWidthRtlSpace: true,
      exclusions: twoBoxExclusions,
    });

    expect(res.gaps.length).toBeGreaterThan(0);
    // No gap should ever be shrunk to near-zero or wildly inflated by a 129px phantom space width.
    expect(res.gaps.every((w) => w >= 50 && w <= 300)).toBe(true);
    // ZWNJ and all diacritics must be preserved verbatim.
    expect(res.finalText).toBe(text);
    expect(res.finalText).toContain("\u200C");
  });

  it("4. supports multiple mixed-direction fragments on one line in both RTL and LTR paragraphs", () => {
    const ltrText = "Chapter 1 العربية with Urdu 2026 and نص عربي inside an LTR paragraph wrapping two boxes cleanly. ".repeat(5).trim();
    const res = runBidiStory({ text: ltrText, direction: "ltr", exclusions: twoBoxExclusions });

    expect(res.gaps.length).toBeGreaterThanOrEqual(4);
    expect(res.guards.every((d) => d === "ltr")).toBe(true);
    expect(res.finalText).toBe(ltrText);
    expect(res.finalDirection).toBe("ltr");
  });

  it("5. handles different font sizes and line heights without cumulative pre-wrap trailing-space drift", () => {
    const glyphs = [
      { pos: 1, width: 40 }, { pos: 2, width: 5, space: true },
      { pos: 3, width: 40 }, { pos: 4, width: 5, space: true },
      { pos: 5, width: 40 }, { pos: 6, width: 5, space: true },
      { pos: 7, width: 40 }, { pos: 8, width: 5, space: true },
      { pos: 9, width: 40 }, { pos: 10, width: 5, space: true },
      { pos: 11, width: 40 },
    ];
    const ex1: RunAroundRect = { left: 100, right: 200, top: 0, bottom: 40 };
    const ex2: RunAroundRect = { left: 320, right: 420, top: 0, bottom: 40 };
    for (const lineHeight of [18, 24, 30.8]) {
      const normalGaps = planRunAroundWidgets(
        glyphs, 0, lineHeight, () => ({ left: 0, right: 540 }), [ex1, ex2], "rtl", { preserveSpaces: false },
      ).filter((w) => w.kind === "gap");
      const preWrapGaps = planRunAroundWidgets(
        glyphs, 0, lineHeight, () => ({ left: 0, right: 540 }), [ex1, ex2], "rtl", { preserveSpaces: true },
      ).filter((w) => w.kind === "gap");
      expect(preWrapGaps.length).toBe(normalGaps.length);
      expect(preWrapGaps.length).toBeGreaterThanOrEqual(2);
      // pre-wrap must not add the already-rendered 5px trailing space onto each gap.
      for (let i = 0; i < preWrapGaps.length; i++) {
        expect(preWrapGaps[i].size).toBeLessThanOrEqual(normalGaps[i].size);
      }
    }
  });

  it("6. merges overlapping or closely spaced exclusion regions cleanly", () => {
    const overlapping = runAroundFrameExclusionsPx(
      { page: 1, xMm: 18, yMm: 95, wMm: 174, hMm: 56 },
      [
        { kind: "picture-rect", page: 1, xMm: 70, yMm: 108, wMm: 26, hMm: 20, runAround: true },
        { kind: "picture-rect", page: 1, xMm: 88, yMm: 108, wMm: 26, hMm: 20, runAround: true },
      ],
    );
    expect(overlapping).toHaveLength(2);
    const text = "العربية مع النص Urdu 2026 کتابت توازن حاشیہ عبارت صفحہ قلم زبان علم ".repeat(5).trim();
    const res = runBidiStory({ text, direction: "rtl", exclusions: overlapping });
    expect(res.gaps.length).toBeGreaterThan(0);
    // Merged overlapping boxes produce one unified gap per intersecting line, never two broken gaps.
    expect(res.gaps.every((w) => w >= 150)).toBe(true);
  });

  it("7. preserves Skip by Leading combined with multiple simultaneous objects", () => {
    const fullBlock: RunAroundRect[] = [
      { left: 0, right: 330, top: 20, bottom: 73 },
      { left: 325, right: 650, top: 20, bottom: 73 },
    ];
    const text = "العربية مع النص Urdu 2026 کتابت توازن حاشیہ عبارت ".repeat(4).trim();
    const res = runBidiStory({
      text,
      direction: "rtl",
      lineHeightPx: 24,
      exclusions: fullBlock,
      skipByLeading: true,
    });
    expect(res.skips.length).toBeGreaterThan(0);
    for (const h of res.skips) {
      expect(h % 24).toBeLessThan(0.01);
    }
  });

  it("8. preserves Jump Object combined with mixed-direction text", () => {
    const jumpExclusions: RunAroundRect[] = [
      { left: 200, right: 420, top: 25, bottom: 85, wrapSide: "jump" },
    ];
    const text = "خُوب\u200Cصورت اُردو Page 2026 عبارت کتابت توازن Urdu & English 123 ".repeat(5).trim();
    const res = runBidiStory({
      text,
      direction: "rtl",
      lineHeightPx: 26.4,
      exclusions: jumpExclusions,
      skipByLeading: true,
    });
    expect(res.skips.length).toBeGreaterThan(0);
    expect(res.gaps.length).toBe(0);
    expect(res.finalText).toBe(text);
  });

  it("9. serializes runAroundBrowserProgram() cleanly for Server PDF new Function() evaluation", () => {
    const program = runAroundBrowserProgram();
    // Must not rely on raw backslash CSS escapes that get mangled inside new Function().
    expect(program).not.toContain('content:"\\200F"');
    expect(program).toContain("fromCharCode(8207)");
    // Must compile cleanly via new Function without throwing.
    const fn = new Function(`${program}\nreturn typeof applyStoryRunAround;`);
    expect(fn()).toBe("function");
  });

  it("10. preserves QPG save/reload and legacy QPG compatibility without mutating Unicode", () => {
    const originalText = "خُوب\u200Cصورت اُردو Page 2026 بسمِ اللّٰہِ الرَّحمٰنِ الرَّحِیم، Urdu & English 123";
    const doc: QpgDocument = {
      title: "bidi-clearance-roundtrip",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: originalText }] }] },
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
      frames: [
        { id: "tf-1", kind: "text", page: 1, xMm: 18, yMm: 95, wMm: 174, hMm: 56, flip: false, text: originalText },
        { id: "w-1", kind: "picture-rect", page: 1, xMm: 52, yMm: 108, wMm: 24, hMm: 20, flip: false, text: "", runAround: true },
        { id: "w-2", kind: "picture-rect", page: 1, xMm: 124, yMm: 108, wMm: 24, hMm: 20, flip: false, text: "", runAround: true },
      ],
    };
    const loaded = deserializeQpg(serializeQpg(doc));
    expect(loaded.frames?.find((f) => f.id === "tf-1")?.text).toBe(originalText);

    // Ensure Editor RunAroundLayout also uses the same caretOnToken + bidi guard mechanism.
    const layoutSrc = fs.readFileSync(
      path.resolve("app/tools/document-studio/extensions/RunAroundLayout.ts"),
      "utf8",
    );
    expect(layoutSrc).toContain("caretOnToken");
    expect(layoutSrc).toContain("data-run-around-bidi");
  });
});
