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

/** Document-level Run Around composition controls (InDesign Composition preferences). */
export interface RunAroundCompositionSettings {
  /** Snap vertical skip height beneath an obstacle to the next leading increment. */
  skipByLeading?: boolean;
  /** Only wrapping objects positioned above a text target in stacking order displace it. */
  textWrapOnlyAffectsTextBeneath?: boolean;
}

export function resolvedRunAroundComposition(raw?: RunAroundCompositionSettings | null): {
  skipByLeading: boolean;
  textWrapOnlyAffectsTextBeneath: boolean;
} {
  return {
    skipByLeading: raw?.skipByLeading === true,
    textWrapOnlyAffectsTextBeneath: raw?.textWrapOnlyAffectsTextBeneath === true,
  };
}

export function validRunAroundComposition(raw: unknown): boolean {
  if (raw === undefined) return true;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (obj.skipByLeading !== undefined && typeof obj.skipByLeading !== "boolean") return false;
  if (obj.textWrapOnlyAffectsTextBeneath !== undefined && typeof obj.textWrapOnlyAffectsTextBeneath !== "boolean") return false;
  return true;
}

export type RunAroundFields = {
  runAroundSide?: RunAroundSideMode;
  runAround?: boolean;
  /** Text-frame opt-out: ignore all wrapping objects when true. */
  ignoreTextWrap?: boolean;
  runAroundLeftMm?: number;
  runAroundRightMm?: number;
  runAroundTopMm?: number;
  runAroundBottomMm?: number;
};

export function resolvedRunAround(frame: RunAroundFields): boolean {
  return frame.runAround ?? DEFAULT_RUN_AROUND;
}

export function resolvedIgnoreTextWrap(frame: Pick<RunAroundFields, "ignoreTextWrap">): boolean {
  return frame.ignoreTextWrap === true;
}

/**
 * Filter wrapping objects affecting a given text target using the document's
 * canonical stacking order (`frames[0]` is bottom-most floating object,
 * `frames[N-1]` is top-most; main story sits at base layer `-1` beneath all
 * floating objects).
 */
export function wrappingFramesForTarget<T extends { id?: string; page: number; runAround?: boolean; ignoreTextWrap?: boolean }>(
  frames: readonly T[],
  targetFrameId: string | null,
  composition?: RunAroundCompositionSettings | null,
): T[] {
  const onlyBeneath = composition?.textWrapOnlyAffectsTextBeneath === true;
  if (targetFrameId === null) {
    // Main story sits beneath all floating frames (stack index -1 < 0..N-1).
    return frames.filter(frame => frame.runAround === true);
  }
  const targetIndex = frames.findIndex(frame => frame.id === targetFrameId);
  if (targetIndex < 0) return [];
  const target = frames[targetIndex];
  if (target.ignoreTextWrap === true) return [];
  return frames.filter((frame, index) => {
    if (index === targetIndex) return false;
    if (frame.page !== target.page) return false;
    if (frame.runAround !== true) return false;
    if (onlyBeneath && index < targetIndex) return false;
    return true;
  });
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
  ignoreTextWrap?: unknown;
  runAroundLeftMm?: unknown;
  runAroundRightMm?: unknown;
  runAroundTopMm?: unknown;
  runAroundBottomMm?: unknown;
}): boolean {
  if (frame.runAround !== undefined && typeof frame.runAround !== "boolean") return false;
  if (frame.ignoreTextWrap !== undefined && typeof frame.ignoreTextWrap !== "boolean") return false;
  if (frame.runAroundSide !== undefined && !RUN_AROUND_SIDE_MODES.includes(frame.runAroundSide as RunAroundSideMode)) return false;
  for (const key of ["runAroundLeftMm", "runAroundRightMm", "runAroundTopMm", "runAroundBottomMm"] as const) {
    const value = frame[key];
    if (value !== undefined && !(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= CLEARANCE_MAX_MM)) return false;
  }
  return true;
}
