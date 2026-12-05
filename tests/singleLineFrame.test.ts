import { describe, expect, it } from "vitest";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import {
  centerSingleLinePadding,
  normalizeSingleLineText,
  shouldSyncSingleLineHeightMm,
  singleLineLeadingPt,
  singleLineOuterHeightMm,
  singleLineOuterHeightPx,
  singleLineWrappedOuterHeightMm,
  singleLineWrappedOuterHeightPx,
} from "../app/tools/document-studio/utils/singleLineFrame";

const typography = (bodyFontSizePt: number, defaultRtlFontId: "mehr-nastaliq-web" | "jameel-noori-nastaleeq" | "amiri") => ({
  ...defaultDocumentSettings().typography,
  bodyFontSizePt,
  defaultRtlFontId,
});

describe("single-line frame height", () => {
  it("uses 1.65 Nastaleeq leading plus the existing 1px border and 2px padding", () => {
    expect(singleLineOuterHeightMm(typography(12, "mehr-nastaliq-web"))).toBeCloseTo(8.5725, 4);
    expect(singleLineOuterHeightMm(typography(24, "mehr-nastaliq-web"))).toBeCloseTo(15.5575, 4);
    expect(singleLineOuterHeightMm(typography(12, "jameel-noori-nastaleeq"))).toBeCloseTo(8.5725, 4);
    expect(singleLineOuterHeightMm(typography(24, "jameel-noori-nastaleeq"))).toBeCloseTo(15.5575, 4);
  });

  it("follows a different font ratio instead of the Nastaleeq constants", () => {
    expect(singleLineOuterHeightMm(typography(12, "amiri"))).toBeCloseTo(6.8791667, 4);
    expect(singleLineOuterHeightMm(typography(24, "amiri"))).not.toBeCloseTo(15.5575, 2);
  });

  it("keeps vertical padding paired while centering measured ink", () => {
    expect(centerSingleLinePadding({ top: 2, bottom: 2 }, 1, 5)).toEqual({ top: 4, bottom: 0 });
    expect(centerSingleLinePadding({ top: 2, bottom: 2 }, 3, 3)).toEqual({ top: 2, bottom: 2 });
  });

  it("derives multi-line wrapped height from resolved leading, border/padding chrome, and painted ink", () => {
    const mehr12 = typography(12, "mehr-nastaliq-web");
    const leading12 = singleLineLeadingPt(mehr12);
    const linePitch12 = (leading12 * 96) / 72;
    const singlePx = singleLineOuterHeightPx(leading12);

    // 1-line subpixel noise stays snapped to exact 1-line height.
    expect(singleLineWrappedOuterHeightPx({ leadingPt: leading12, contentBoxHeightPx: singlePx + 0.4 })).toBeCloseTo(singlePx, 4);
    expect(singleLineWrappedOuterHeightMm({ typography: mehr12, contentBoxHeightPx: singlePx })).toBeCloseTo(8.5725, 4);

    // 3 wrapped lines grow downward by 2 extra line pitches (plus border & padding).
    const threeLinesContentPx = 6 + 3 * linePitch12;
    const threeLinesPx = singleLineWrappedOuterHeightPx({ leadingPt: leading12, contentBoxHeightPx: threeLinesContentPx });
    expect(threeLinesPx).toBeCloseTo(6 + 3 * linePitch12, 4);
    expect(singleLineWrappedOuterHeightMm({ typography: mehr12, contentBoxHeightPx: threeLinesContentPx })).toBeCloseTo(
      (6 + 3 * linePitch12) / (96 / 25.4),
      4,
    );

    // Mixed script taller line box (>1px above nominal multiple) is preserved without clipping.
    expect(singleLineWrappedOuterHeightPx({ leadingPt: leading12, contentBoxHeightPx: singlePx + 4.5 })).toBeCloseTo(singlePx + 4.5, 4);

    // Painted glyph overhang / tight explicit leading grows to keep bottom ink unclipped.
    const clippedPx = singleLineWrappedOuterHeightPx({
      leadingPt: leading12,
      contentBoxHeightPx: singlePx,
      inkTopOffsetPx: 1.5,
      inkBottomOffsetPx: singlePx + 3.2,
    });
    expect(clippedPx).toBeGreaterThanOrEqual(singlePx + 4);
  });

  it("guards height sync against subpixel loop jitter and normalizes pasted breaks", () => {
    expect(shouldSyncSingleLineHeightMm(8.5725, 8.59)).toBe(false);
    expect(shouldSyncSingleLineHeightMm(8.5725, 15.5575)).toBe(true);
    expect(shouldSyncSingleLineHeightMm(0, 8.5725)).toBe(true);
    expect(shouldSyncSingleLineHeightMm(8.5725, Number.NaN)).toBe(false);
    expect(normalizeSingleLineText("سطر1\r\nسطر2\nسطر3\u2028سطر4")).toBe("سطر1 سطر2 سطر3 سطر4");
  });
});
