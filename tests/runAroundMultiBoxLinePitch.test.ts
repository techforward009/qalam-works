import { describe, expect, it } from "vitest";
import { resolveRunAroundLinePitch } from "../app/tools/document-studio/utils/runAroundFlow";

describe("Run Around vertical line pitch", () => {
  it("uses explicit paragraph leading when the Nastaliq glyph box is shorter", () => {
    expect(resolveRunAroundLinePitch(39.6, 34, 24)).toBe(39.6);
  });

  it("keeps the explicit pitch when the painted box is taller (Mehr Nastaliq)", () => {
    expect(resolveRunAroundLinePitch(30.8, 32, 18)).toBe(30.8);
  });

  it("falls back to painted height only when CSS line-height is non-numeric", () => {
    expect(resolveRunAroundLinePitch(Number.NaN, 34, 24)).toBe(34);
    expect(resolveRunAroundLinePitch(0, 34, 24)).toBe(34);
  });

  it("uses a stable font-size fallback only when neither CSS nor painted height is usable", () => {
    expect(resolveRunAroundLinePitch(Number.NaN, 0, 24)).toBe(24);
  });
});
