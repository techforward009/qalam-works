/**
 * Qalam Page — Unified Cross-Layer Per-Page Object Stacking & Master Overrides (Phase 0).
 *
 * Supports the owner's permanent white-background masking workflow:
 * - Master Objects (including a locked white background and linked translation frames)
 *   and normal-page objects resolve into ONE unified bottom-to-top paint list per page.
 * - Cross-layer arrangement (`send-to-back`, `bring-to-front`, `send-backward`,
 *   `bring-forward`) reorders items for that specific physical page ONLY.
 * - Sending a linked translation frame behind the white background is strictly
 *   visual masking; it never deletes translation text or alters the link chain.
 * - Per-page overrides (`unlocked`, `deleted`, `xMm/yMm/wMm/hMm`, `angle1Deg`,
 *   `dontPrint`) reference stable `masterFrameId`s and NEVER mutate `DocumentMasterPages`.
 */

import type { StudioFrame } from "../components/StudioObjectLayer";
import {
  isMasterSideDeleted,
  masterSheetForSide,
  resolveMasterSideForPage,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
} from "./masterPages";

export type PageStackItemRef =
  | { source: "master"; masterFrameId: string }
  | { source: "normal"; frameId: string };

export type PageStackArrangeAction =
  | "send-to-back"
  | "bring-to-front"
  | "send-backward"
  | "bring-forward";

export interface MasterInstanceOverride {
  /** Per-page unlock of a locked Master Object (e.g., white background). */
  unlocked?: boolean;
  /** Per-page deletion / suppression (other pages & Master definition stay intact). */
  deleted?: boolean;
  /** Per-page position/size overrides in millimetres. */
  xMm?: number;
  yMm?: number;
  wMm?: number;
  hMm?: number;
  angle1Deg?: number;
  dontPrint?: boolean;
}

export interface DocumentPageOverrides {
  /** Sparse map: 1-based physical page -> masterFrameId -> per-page override. */
  byPage: Record<number, Record<string, MasterInstanceOverride>>;
  /**
   * Sparse per-page unified Z-order (bottom -> top) combining Master & Normal objects.
   * Absent for a page => inherited Master array order followed by normal-page array order.
   */
  zOrderByPage: Record<number, PageStackItemRef[]>;
  /**
   * Optional originating-page accessibility floor (Phase 2).
   * Persisted cleanly in QPG v2 & IndexedDB so Master Page changes that reduce
   * content-derived pagination never make the user's originating physical page inaccessible.
   */
  preservedPageFloor?: number;
}

export type ResolvedPageObjectItem =
  | {
      source: "master";
      ref: { source: "master"; masterFrameId: string };
      masterFrameId: string;
      side: MasterPageSide;
      /** Effective geometry & properties after applying this page's override (never mutates Master). */
      frame: MasterFrame;
      /** Effective lock state on this page (`false` if overridden via `unlocked: true`). */
      effectiveLocked: boolean;
      hasOverride: boolean;
    }
  | {
      source: "normal";
      ref: { source: "normal"; frameId: string };
      frameId: string;
      frame: StudioFrame;
    };

export function createEmptyPageOverrides(): DocumentPageOverrides {
  return {
    byPage: {},
    zOrderByPage: {},
  };
}

export function hasAnyPageOverrides(overrides: DocumentPageOverrides | undefined): boolean {
  if (!overrides) return false;
  return (
    Object.keys(overrides.byPage).length > 0 ||
    Object.keys(overrides.zOrderByPage).length > 0 ||
    (typeof overrides.preservedPageFloor === "number" && overrides.preservedPageFloor > 1)
  );
}

/**
 * Raises (never silently lowers) the document's originating-page accessibility
 * floor so Master Page edits can never remove the user's originating physical page.
 */
export function setPreservedPageFloor(
  overrides: DocumentPageOverrides,
  minPhysicalPage: number,
): DocumentPageOverrides {
  const safeFloor = Math.max(1, Math.min(10000, Math.floor(minPhysicalPage) || 1));
  const current = typeof overrides.preservedPageFloor === "number" ? overrides.preservedPageFloor : 1;
  if (safeFloor <= current) return overrides;
  return {
    ...overrides,
    preservedPageFloor: safeFloor,
  };
}

export function pageStackItemKey(ref: PageStackItemRef): string {
  return ref.source === "master" ? `master::${ref.masterFrameId}` : `normal::${ref.frameId}`;
}

export function samePageStackItemRef(a: PageStackItemRef, b: PageStackItemRef): boolean {
  if (a.source !== b.source) return false;
  return a.source === "master"
    ? a.masterFrameId === (b as { source: "master"; masterFrameId: string }).masterFrameId
    : a.frameId === (b as { source: "normal"; frameId: string }).frameId;
}

/**
 * Resolves the unified bottom-to-top render & stacking order for physical page `page`,
 * combining that page's assigned Master Objects (merged with sparse overrides, minus
 * per-page deletions) and normal-page `StudioFrame`s.
 */
export function resolvePageRenderStack(options: {
  page: number;
  doubleSided: boolean;
  masterPages: DocumentMasterPages;
  normalFrames: readonly StudioFrame[];
  overrides: DocumentPageOverrides;
}): ResolvedPageObjectItem[] {
  const page = Math.max(1, Math.floor(options.page) || 1);
  const side = resolveMasterSideForPage(page, options.doubleSided);
  const sheet = isMasterSideDeleted(options.masterPages, side)
    ? { frames: [] }
    : masterSheetForSide(options.masterPages, side);
  const pageOverrideMap = options.overrides.byPage[page] ?? {};

  const itemsByKey = new Map<string, ResolvedPageObjectItem>();
  const defaultOrder: PageStackItemRef[] = [];

  for (const masterFrame of sheet.frames) {
    const ov = pageOverrideMap[masterFrame.id];
    if (ov?.deleted === true) continue;
    const effectiveFrame: MasterFrame = ov
      ? {
          ...masterFrame,
          page,
          ...(ov.xMm !== undefined ? { xMm: ov.xMm } : {}),
          ...(ov.yMm !== undefined ? { yMm: ov.yMm } : {}),
          ...(ov.wMm !== undefined ? { wMm: ov.wMm } : {}),
          ...(ov.hMm !== undefined ? { hMm: ov.hMm } : {}),
          ...(ov.angle1Deg !== undefined ? { angle1Deg: ov.angle1Deg } : {}),
          ...(ov.dontPrint !== undefined ? { dontPrint: ov.dontPrint } : {}),
        }
      : { ...masterFrame, page };
    const effectiveLocked = ov?.unlocked === true ? false : Boolean(masterFrame.locked);
    const ref: PageStackItemRef = { source: "master", masterFrameId: masterFrame.id };
    const key = pageStackItemKey(ref);
    itemsByKey.set(key, {
      source: "master",
      ref,
      masterFrameId: masterFrame.id,
      side,
      frame: effectiveFrame,
      effectiveLocked,
      hasOverride: Boolean(ov),
    });
    defaultOrder.push(ref);
  }

  for (const normalFrame of options.normalFrames) {
    if (normalFrame.page !== page) continue;
    const ref: PageStackItemRef = { source: "normal", frameId: normalFrame.id };
    const key = pageStackItemKey(ref);
    itemsByKey.set(key, {
      source: "normal",
      ref,
      frameId: normalFrame.id,
      frame: normalFrame,
    });
    defaultOrder.push(ref);
  }

  const customOrder = options.overrides.zOrderByPage[page];
  if (!customOrder || customOrder.length === 0) {
    return defaultOrder
      .map((ref) => itemsByKey.get(pageStackItemKey(ref)))
      .filter((item): item is ResolvedPageObjectItem => Boolean(item));
  }

  const resolved: ResolvedPageObjectItem[] = [];
  const emitted = new Set<string>();
  for (const ref of customOrder) {
    const key = pageStackItemKey(ref);
    if (emitted.has(key)) continue;
    const item = itemsByKey.get(key);
    if (!item) continue;
    emitted.add(key);
    resolved.push(item);
  }
  // Append any newly added Master or normal objects not yet listed in customOrder.
  for (const ref of defaultOrder) {
    const key = pageStackItemKey(ref);
    if (emitted.has(key)) continue;
    const item = itemsByKey.get(key);
    if (!item) continue;
    emitted.add(key);
    resolved.push(item);
  }
  return resolved;
}

/**
 * Reorders `target` within page `page`'s unified cross-layer stack.
 * Enables sending a linked translation frame behind a locked Master white background
 * on one page without modifying Master definitions or any other page.
 */
export function arrangePageStackItem(
  overrides: DocumentPageOverrides,
  page: number,
  currentStackRefs: readonly PageStackItemRef[],
  target: PageStackItemRef,
  action: PageStackArrangeAction,
): DocumentPageOverrides {
  const safePage = Math.max(1, Math.floor(page) || 1);
  const index = currentStackRefs.findIndex((ref) => samePageStackItemRef(ref, target));
  if (index < 0) return overrides;

  const nextOrder = currentStackRefs.map((ref) => ({ ...ref }));
  const [moved] = nextOrder.splice(index, 1);
  if (action === "send-to-back") {
    nextOrder.unshift(moved);
  } else if (action === "bring-to-front") {
    nextOrder.push(moved);
  } else if (action === "send-backward") {
    nextOrder.splice(Math.max(0, index - 1), 0, moved);
  } else {
    nextOrder.splice(Math.min(nextOrder.length, index + 1), 0, moved);
  }

  return {
    ...overrides,
    zOrderByPage: {
      ...overrides.zOrderByPage,
      [safePage]: nextOrder,
    },
  };
}

function patchMasterOverride(
  overrides: DocumentPageOverrides,
  page: number,
  masterFrameId: string,
  patch: Partial<MasterInstanceOverride>,
): DocumentPageOverrides {
  const safePage = Math.max(1, Math.floor(page) || 1);
  const pageMap = overrides.byPage[safePage] ?? {};
  const existing = pageMap[masterFrameId] ?? {};
  return {
    ...overrides,
    byPage: {
      ...overrides.byPage,
      [safePage]: {
        ...pageMap,
        [masterFrameId]: { ...existing, ...patch },
      },
    },
  };
}

export function unlockMasterObjectOnPage(
  overrides: DocumentPageOverrides,
  page: number,
  masterFrameId: string,
): DocumentPageOverrides {
  return patchMasterOverride(overrides, page, masterFrameId, { unlocked: true });
}

export function updateMasterObjectOverrideOnPage(
  overrides: DocumentPageOverrides,
  page: number,
  masterFrameId: string,
  patch: Pick<MasterInstanceOverride, "xMm" | "yMm" | "wMm" | "hMm" | "angle1Deg" | "dontPrint">,
): DocumentPageOverrides {
  return patchMasterOverride(overrides, page, masterFrameId, patch);
}

export function deleteMasterObjectOnPage(
  overrides: DocumentPageOverrides,
  page: number,
  masterFrameId: string,
): DocumentPageOverrides {
  return patchMasterOverride(overrides, page, masterFrameId, { deleted: true });
}

/**
 * Restores a Master Object on `page` back to its inherited Master geometry, lock
 * state, visibility, and default relative stacking order.
 */
export function restoreMasterObjectOnPage(
  overrides: DocumentPageOverrides,
  page: number,
  masterFrameId: string,
): DocumentPageOverrides {
  const safePage = Math.max(1, Math.floor(page) || 1);
  const nextByPage = { ...overrides.byPage };
  if (nextByPage[safePage]) {
    const nextPageMap = { ...nextByPage[safePage] };
    delete nextPageMap[masterFrameId];
    if (Object.keys(nextPageMap).length === 0) delete nextByPage[safePage];
    else nextByPage[safePage] = nextPageMap;
  }

  const nextZOrderByPage = { ...overrides.zOrderByPage };
  if (nextZOrderByPage[safePage]) {
    const filtered = nextZOrderByPage[safePage].filter(
      (ref) => !(ref.source === "master" && ref.masterFrameId === masterFrameId),
    );
    if (filtered.length === 0) delete nextZOrderByPage[safePage];
    else nextZOrderByPage[safePage] = filtered;
  }

  return {
    ...overrides,
    byPage: nextByPage,
    zOrderByPage: nextZOrderByPage,
  };
}

export function hasOverridesOnPage(overrides: DocumentPageOverrides, page: number): boolean {
  const safePage = Math.max(1, Math.floor(page) || 1);
  const pageMap = overrides.byPage[safePage];
  const hasMap = Boolean(pageMap && Object.keys(pageMap).length > 0);
  const hasZ = Boolean(overrides.zOrderByPage[safePage] && overrides.zOrderByPage[safePage].length > 0);
  return hasMap || hasZ;
}

/**
 * Restores only the unified Z-order on `page` back to default stacking order,
 * revealing visually masked objects without losing content or geometry overrides.
 */
export function restorePageZOrder(
  overrides: DocumentPageOverrides,
  page: number,
): DocumentPageOverrides {
  const safePage = Math.max(1, Math.floor(page) || 1);
  if (!overrides.zOrderByPage[safePage]) return overrides;
  const nextZOrderByPage = { ...overrides.zOrderByPage };
  delete nextZOrderByPage[safePage];
  return {
    ...overrides,
    zOrderByPage: nextZOrderByPage,
  };
}

/**
 * Restores every overridden or suppressed Master Object and default stacking on `page`.
 * Never alters other pages, global Master definitions, or `preservedPageFloor`.
 */
export function restoreAllMasterObjectsOnPage(
  overrides: DocumentPageOverrides,
  page: number,
): DocumentPageOverrides {
  const safePage = Math.max(1, Math.floor(page) || 1);
  const nextByPage = { ...overrides.byPage };
  delete nextByPage[safePage];
  const nextZOrderByPage = { ...overrides.zOrderByPage };
  delete nextZOrderByPage[safePage];
  return {
    ...overrides,
    byPage: nextByPage,
    zOrderByPage: nextZOrderByPage,
  };
}

/**
 * Prunes stale override & Z-order entries referencing Master or normal frames
 * that no longer exist, while preserving all valid overrides and `preservedPageFloor`.
 */
export function prunePageOverrides(
  overrides: DocumentPageOverrides,
  masterPages: DocumentMasterPages,
  normalFrames: readonly StudioFrame[],
): DocumentPageOverrides {
  const liveMasterIds = new Set<string>();
  for (const side of ["single", "left", "right"] as const) {
    if (isMasterSideDeleted(masterPages, side)) continue;
    for (const f of masterPages[side].frames) liveMasterIds.add(f.id);
  }
  const liveNormalByPage = new Map<number, Set<string>>();
  for (const nf of normalFrames) {
    let set = liveNormalByPage.get(nf.page);
    if (!set) {
      set = new Set<string>();
      liveNormalByPage.set(nf.page, set);
    }
    set.add(nf.id);
  }

  let changed = false;
  const nextByPage: DocumentPageOverrides["byPage"] = {};
  for (const [pageKey, pageMap] of Object.entries(overrides.byPage)) {
    const page = Number(pageKey);
    const kept: Record<string, MasterInstanceOverride> = {};
    for (const [frameId, ov] of Object.entries(pageMap)) {
      if (liveMasterIds.has(frameId)) kept[frameId] = ov;
      else changed = true;
    }
    if (Object.keys(kept).length > 0) nextByPage[page] = kept;
    else if (Object.keys(pageMap).length > 0) changed = true;
  }

  const nextZOrderByPage: DocumentPageOverrides["zOrderByPage"] = {};
  for (const [pageKey, list] of Object.entries(overrides.zOrderByPage)) {
    const page = Number(pageKey);
    const liveNormals = liveNormalByPage.get(page);
    const kept = list.filter((ref) =>
      ref.source === "master"
        ? liveMasterIds.has(ref.masterFrameId) && nextByPage[page]?.[ref.masterFrameId]?.deleted !== true
        : Boolean(liveNormals?.has(ref.frameId)),
    );
    if (kept.length !== list.length) changed = true;
    if (kept.length > 0) nextZOrderByPage[page] = kept;
  }

  if (!changed) return overrides;
  return {
    ...overrides,
    byPage: nextByPage,
    zOrderByPage: nextZOrderByPage,
  };
}

/**
 * Computes deterministic unified CSS `zIndex` values (starting at `baseZIndex`)
 * for all Master instances (`${page}::${masterFrameId}`) and normal frames (`frameId`)
 * across pages `1..pageCount` from a single `resolvePageRenderStack` pass.
 */
export function buildUnifiedPageZIndexMap(options: {
  pageCount: number;
  doubleSided: boolean;
  masterPages: DocumentMasterPages;
  normalFrames: readonly StudioFrame[];
  overrides: DocumentPageOverrides;
  baseZIndex?: number;
}): {
  masterZIndex: Record<string, number>;
  normalZIndex: Record<string, number>;
} {
  const baseZ = options.baseZIndex ?? 10;
  const masterZIndex: Record<string, number> = {};
  const normalZIndex: Record<string, number> = {};
  const count = Math.max(1, Math.floor(options.pageCount) || 1);
  for (let page = 1; page <= count; page += 1) {
    const stack = resolvePageRenderStack({
      page,
      doubleSided: options.doubleSided,
      masterPages: options.masterPages,
      normalFrames: options.normalFrames,
      overrides: options.overrides,
    });
    stack.forEach((item, idx) => {
      const z = baseZ + idx;
      if (item.source === "master") {
        masterZIndex[`${page}::${item.masterFrameId}`] = z;
      } else {
        normalZIndex[item.frameId] = z;
      }
    });
  }
  return { masterZIndex, normalZIndex };
}

// ---------------------------------------------------------------------------
// Strict Validator
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositivePageKey(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 10000 ? n : null;
}

export function validatePageOverrides(raw: unknown): DocumentPageOverrides {
  if (!isRecord(raw) || !isRecord(raw.byPage) || !isRecord(raw.zOrderByPage)) {
    throw new Error("Invalid DocumentPageOverrides container.");
  }
  const byPage: DocumentPageOverrides["byPage"] = {};
  for (const [pageKey, entries] of Object.entries(raw.byPage)) {
    const page = isPositivePageKey(pageKey);
    if (page === null || !isRecord(entries)) {
      throw new Error(`Invalid page override map for page "${pageKey}".`);
    }
    const pageMap: Record<string, MasterInstanceOverride> = {};
    for (const [frameId, ov] of Object.entries(entries)) {
      if (!frameId.trim() || !isRecord(ov)) {
        throw new Error(`Invalid Master override for "${frameId}".`);
      }
      if (ov.unlocked !== undefined && typeof ov.unlocked !== "boolean") throw new Error("Invalid override unlocked flag.");
      if (ov.deleted !== undefined && typeof ov.deleted !== "boolean") throw new Error("Invalid override deleted flag.");
      if (ov.dontPrint !== undefined && typeof ov.dontPrint !== "boolean") throw new Error("Invalid override dontPrint flag.");
      for (const k of ["xMm", "yMm"] as const) {
        if (ov[k] !== undefined && (typeof ov[k] !== "number" || !Number.isFinite(ov[k]) || Math.abs(ov[k] as number) > 2000)) {
          throw new Error(`Invalid override ${k}.`);
        }
      }
      for (const k of ["wMm", "hMm"] as const) {
        if (ov[k] !== undefined && (typeof ov[k] !== "number" || !Number.isFinite(ov[k]) || (ov[k] as number) <= 0 || (ov[k] as number) > 2000)) {
          throw new Error(`Invalid override ${k}.`);
        }
      }
      if (ov.angle1Deg !== undefined && (typeof ov.angle1Deg !== "number" || !Number.isFinite(ov.angle1Deg) || Math.abs(ov.angle1Deg) > 3600)) {
        throw new Error("Invalid override angle1Deg.");
      }
      pageMap[frameId] = ov as MasterInstanceOverride;
    }
    byPage[page] = pageMap;
  }

  const zOrderByPage: DocumentPageOverrides["zOrderByPage"] = {};
  for (const [pageKey, list] of Object.entries(raw.zOrderByPage)) {
    const page = isPositivePageKey(pageKey);
    if (page === null || !Array.isArray(list)) {
      throw new Error(`Invalid zOrderByPage entry for page "${pageKey}".`);
    }
    const refs: PageStackItemRef[] = list.map((item) => {
      if (!isRecord(item)) throw new Error("Invalid PageStackItemRef.");
      if (item.source === "master" && typeof item.masterFrameId === "string" && item.masterFrameId.trim()) {
        return { source: "master", masterFrameId: item.masterFrameId };
      }
      if (item.source === "normal" && typeof item.frameId === "string" && item.frameId.trim()) {
        return { source: "normal", frameId: item.frameId };
      }
      throw new Error("Invalid PageStackItemRef fields.");
    });
    zOrderByPage[page] = refs;
  }

  let preservedPageFloor: number | undefined;
  if (raw.preservedPageFloor !== undefined) {
    if (
      typeof raw.preservedPageFloor !== "number" ||
      !Number.isInteger(raw.preservedPageFloor) ||
      raw.preservedPageFloor < 1 ||
      raw.preservedPageFloor > 10000
    ) {
      throw new Error("Invalid preservedPageFloor value.");
    }
    if (raw.preservedPageFloor > 1) preservedPageFloor = raw.preservedPageFloor;
  }

  return {
    byPage,
    zOrderByPage,
    ...(preservedPageFloor !== undefined ? { preservedPageFloor } : {}),
  };
}
