/** Balanced default Run Around clearances (matching InPage-style breathing room around boxes). */
export const DEFAULT_RUN_AROUND = false;
export const DEFAULT_RUN_AROUND_LEFT_MM = 2.5;
export const DEFAULT_RUN_AROUND_RIGHT_MM = 2.5;
export const DEFAULT_RUN_AROUND_TOP_MM = 1.5;
export const DEFAULT_RUN_AROUND_BOTTOM_MM = 1.5;
const CLEARANCE_MAX_MM = 2000;

/** Physical wrap direction, after InDesign's Wrap To. `jump` is Jump Object. */
export type RunAroundSideMode = "both" | "left" | "right" | "largest" | "jump";
export const RUN_AROUND_SIDE_MODES: readonly RunAroundSideMode[] = ["both", "left", "right", "largest", "jump"];
export const DEFAULT_RUN_AROUND_SIDE: RunAroundSideMode = "both";

export function resolvedRunAroundSide(value: unknown): RunAroundSideMode {
  return RUN_AROUND_SIDE_MODES.includes(value as RunAroundSideMode) ? (value as RunAroundSideMode) : DEFAULT_RUN_AROUND_SIDE;
}

export type RunAroundFields = {
  runAroundSide?: RunAroundSideMode;
  runAround?: boolean;
  runAroundLeftMm?: number;
  runAroundRightMm?: number;
  runAroundTopMm?: number;
  runAroundBottomMm?: number;
};

export function resolvedRunAround(frame: RunAroundFields): boolean {
  return frame.runAround ?? DEFAULT_RUN_AROUND;
}

export function resolvedRunAroundClearance(frame: RunAroundFields): { leftMm: number; rightMm: number; topMm: number; bottomMm: number } {
  return {
    leftMm: frame.runAroundLeftMm ?? DEFAULT_RUN_AROUND_LEFT_MM,
    rightMm: frame.runAroundRightMm ?? DEFAULT_RUN_AROUND_RIGHT_MM,
    topMm: frame.runAroundTopMm ?? DEFAULT_RUN_AROUND_TOP_MM,
    bottomMm: frame.runAroundBottomMm ?? DEFAULT_RUN_AROUND_BOTTOM_MM,
  };
}

export function validRunAroundFields(frame: {
  runAroundSide?: unknown;
  runAround?: unknown;
  runAroundLeftMm?: unknown;
  runAroundRightMm?: unknown;
  runAroundTopMm?: unknown;
  runAroundBottomMm?: unknown;
}): boolean {
  if (frame.runAround !== undefined && typeof frame.runAround !== "boolean") return false;
  if (frame.runAroundSide !== undefined && !RUN_AROUND_SIDE_MODES.includes(frame.runAroundSide as RunAroundSideMode)) return false;
  for (const key of ["runAroundLeftMm", "runAroundRightMm", "runAroundTopMm", "runAroundBottomMm"] as const) {
    const value = frame[key];
    if (value !== undefined && !(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= CLEARANCE_MAX_MM)) return false;
  }
  return true;
}
