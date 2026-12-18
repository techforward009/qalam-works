import type { StudioFrame } from "../components/StudioObjectLayer";
import {
  beginObjectGesture,
  clearObjectFuture,
  closeObjectHistoryGroup,
  createObjectFrameHistory,
  endObjectGesture,
  nextSelectionAfterObjectHistory,
  recordObjectFrames,
  redoObjectFrames,
  undoObjectFrames,
  type ObjectFrameHistory,
  type ObjectHistoryGroupOptions,
} from "./objectFrameHistory";
import {
  createFrameHistory,
  type FrameAlignSnapshot,
  type FrameHistory,
  type FrameRememberOptions,
  type ParagraphAlign,
} from "./paragraphAlign";

export type MasterStoryHistorySnapshot = {
  fullText: string;
  paragraphAligns?: (ParagraphAlign | undefined)[];
  start: number;
  end: number;
};

export type MasterStoryHistory = {
  remember: (snapshot: MasterStoryHistorySnapshot, options?: FrameRememberOptions) => boolean;
  undo: (current: MasterStoryHistorySnapshot) => MasterStoryHistorySnapshot | null;
  redo: (current: MasterStoryHistorySnapshot) => MasterStoryHistorySnapshot | null;
  closeGroup: () => void;
  clearFuture: () => void;
  pastLength: () => number;
  futureLength: () => number;
};

const MAX_MASTER_STORY_HISTORY = 100;

function cloneMasterStorySnapshot(snap: MasterStoryHistorySnapshot): MasterStoryHistorySnapshot {
  return {
    fullText: snap.fullText,
    ...(snap.paragraphAligns ? { paragraphAligns: [...snap.paragraphAligns] } : {}),
    start: snap.start,
    end: snap.end,
  };
}

export function createMasterStoryHistory(): MasterStoryHistory {
  const past: MasterStoryHistorySnapshot[] = [];
  const future: MasterStoryHistorySnapshot[] = [];
  let activeGroupKey: string | null = null;
  let lastGroupAt = 0;

  return {
    remember(snapshot, options) {
      const now = options?.now ?? Date.now();
      const groupKey = options?.groupKey ?? null;
      const windowMs = options?.groupWindowMs ?? 700;
      if (groupKey && activeGroupKey === groupKey && now - lastGroupAt <= windowMs && past.length > 0) {
        lastGroupAt = now;
        future.length = 0;
        return false;
      }
      past.push(cloneMasterStorySnapshot(snapshot));
      if (past.length > MAX_MASTER_STORY_HISTORY) past.shift();
      future.length = 0;
      activeGroupKey = groupKey;
      lastGroupAt = now;
      return true;
    },
    undo(current) {
      activeGroupKey = null;
      const prev = past.pop();
      if (!prev) return null;
      future.push(cloneMasterStorySnapshot(current));
      return cloneMasterStorySnapshot(prev);
    },
    redo(current) {
      activeGroupKey = null;
      const next = future.pop();
      if (!next) return null;
      past.push(cloneMasterStorySnapshot(current));
      return cloneMasterStorySnapshot(next);
    },
    closeGroup() {
      activeGroupKey = null;
    },
    clearFuture() {
      future.length = 0;
    },
    pastLength() {
      return past.length;
    },
    futureLength() {
      return future.length;
    },
  };
}

export type HistoryTimelineEntry =
  | { surface: "story" }
  | { surface: "objects" }
  | { surface: "frame"; frameId: string }
  | { surface: "masterStory"; masterFrameId: string };

export type StudioHistoryAdapters = {
  getStoryUndoDepth: () => number;
  getStoryRedoDepth: () => number;
  undoStory: () => boolean;
  redoStory: () => boolean;
  closeStoryHistoryGroup: () => void;
  getFrames: () => readonly StudioFrame[];
  getSelectedIds: () => readonly string[];
  restoreFrames: (frames: StudioFrame[], selectedIds: string[] | null) => void;
  getFrameSnapshot: (frameId: string) => FrameAlignSnapshot | null;
  applyFrameSnapshot: (frameId: string, snapshot: FrameAlignSnapshot) => void;
  getMasterStorySnapshot?: (masterFrameId: string) => MasterStoryHistorySnapshot | null;
  applyMasterStorySnapshot?: (masterFrameId: string, snapshot: MasterStoryHistorySnapshot) => void;
};

/**
 * Coordinates chronological Undo/Redo across three editing surfaces:
 * 1. Main TipTap story text ("story")
 * 2. Text-frame text/alignment ("frame")
 * 3. Object-frame geometry/order/pictures ("objects")
 */
export function createStudioHistoryCoordinator() {
  let objectHistory: ObjectFrameHistory = createObjectFrameHistory();
  const frameHistories = new Map<string, FrameHistory>();
  const masterStoryHistories = new Map<string, MasterStoryHistory>();
  let past: HistoryTimelineEntry[] = [];
  let future: HistoryTimelineEntry[] = [];
  let lastStoryUndoDepth = 0;
  let storyRedoInvalidated = false;

  const getFrameHistory = (frameId: string): FrameHistory => {
    let fh = frameHistories.get(frameId);
    if (!fh) {
      fh = createFrameHistory();
      frameHistories.set(frameId, fh);
    }
    return fh;
  };

  const getMasterStoryHistory = (masterFrameId: string): MasterStoryHistory => {
    let mh = masterStoryHistories.get(masterFrameId);
    if (!mh) {
      mh = createMasterStoryHistory();
      masterStoryHistories.set(masterFrameId, mh);
    }
    return mh;
  };

  const closeAllFrameGroups = (exceptFrameId?: string) => {
    for (const [id, fh] of frameHistories) {
      if (id !== exceptFrameId) fh.closeGroup();
    }
  };

  const closeAllMasterStoryGroups = (exceptMasterFrameId?: string) => {
    for (const [id, mh] of masterStoryHistories) {
      if (id !== exceptMasterFrameId) mh.closeGroup();
    }
  };

  const clearOtherFutures = (keep?: "story" | "objects" | string, keepMasterId?: string) => {
    future.length = 0;
    if (keep !== "objects") objectHistory = clearObjectFuture(objectHistory);
    for (const [id, fh] of frameHistories) {
      if (id !== keep) fh.clearFuture();
    }
    for (const [id, mh] of masterStoryHistories) {
      if (id !== keepMasterId) mh.clearFuture();
    }
    if (keep !== "story") storyRedoInvalidated = true;
  };

  const trimSurfacePast = (predicate: (entry: HistoryTimelineEntry) => boolean, maxCount: number) => {
    let count = 0;
    for (const entry of past) {
      if (predicate(entry)) count += 1;
    }
    if (count <= maxCount) return;
    let toRemove = count - maxCount;
    past = past.filter((entry) => {
      if (toRemove > 0 && predicate(entry)) {
        toRemove -= 1;
        return false;
      }
      return true;
    });
  };

  const recordObjectSnapshot = (
    next: ObjectFrameHistory,
    closeStoryHistoryGroup: () => void,
  ): boolean => {
    const merged = next !== objectHistory && next.revision === objectHistory.revision;
    const recorded = next.revision !== objectHistory.revision;
    objectHistory = next;
    if (!recorded && !merged) return false;
    closeAllFrameGroups();
    closeAllMasterStoryGroups();
    closeStoryHistoryGroup();
    clearOtherFutures("objects");
    if (recorded) {
      past.push({ surface: "objects" });
      trimSurfacePast((e) => e.surface === "objects", objectHistory.past.length);
    }
    return true;
  };

  return {
    getFrameHistory,
    getMasterStoryHistory,

    recordStoryEdit(storyUndoDepth: number): boolean {
      objectHistory = closeObjectHistoryGroup(objectHistory);
      closeAllFrameGroups();
      closeAllMasterStoryGroups();
      clearOtherFutures("story");
      storyRedoInvalidated = false;
      const pushed = storyUndoDepth > lastStoryUndoDepth || (storyUndoDepth > 0 && past.at(-1)?.surface !== "story");
      if (pushed && storyUndoDepth > 0) {
        past.push({ surface: "story" });
      }
      trimSurfacePast((e) => e.surface === "story", storyUndoDepth);
      lastStoryUndoDepth = storyUndoDepth;
      return pushed;
    },

    recordFrameEdit(
      frameId: string,
      before: FrameAlignSnapshot,
      options: FrameRememberOptions | undefined,
      closeStoryHistoryGroup: () => void,
    ): boolean {
      objectHistory = closeObjectHistoryGroup(objectHistory);
      const fh = getFrameHistory(frameId);
      const pushed = fh.remember(before, options);
      if (!pushed) return false;
      closeAllFrameGroups(frameId);
      closeAllMasterStoryGroups();
      closeStoryHistoryGroup();
      clearOtherFutures(frameId);
      past.push({ surface: "frame", frameId });
      trimSurfacePast((e) => e.surface === "frame" && e.frameId === frameId, fh.pastLength());
      return true;
    },

    recordMasterStoryEdit(
      masterFrameId: string,
      before: MasterStoryHistorySnapshot,
      options: FrameRememberOptions | undefined,
      closeStoryHistoryGroup: () => void,
    ): boolean {
      objectHistory = closeObjectHistoryGroup(objectHistory);
      const mh = getMasterStoryHistory(masterFrameId);
      const pushed = mh.remember(before, options);
      if (!pushed) return false;
      closeAllFrameGroups();
      closeAllMasterStoryGroups(masterFrameId);
      closeStoryHistoryGroup();
      clearOtherFutures(undefined, masterFrameId);
      past.push({ surface: "masterStory", masterFrameId });
      trimSurfacePast(
        (e) => e.surface === "masterStory" && e.masterFrameId === masterFrameId,
        mh.pastLength(),
      );
      return true;
    },

    closeMasterStoryGroup(masterFrameId: string): void {
      masterStoryHistories.get(masterFrameId)?.closeGroup();
    },

    undoMasterStory(masterFrameId: string, adapters: StudioHistoryAdapters): boolean {
      const mh = masterStoryHistories.get(masterFrameId);
      if (!mh || !adapters.getMasterStorySnapshot || !adapters.applyMasterStorySnapshot) return false;
      mh.closeGroup();
      const currentSnap = adapters.getMasterStorySnapshot(masterFrameId);
      if (!currentSnap) return false;
      const prevSnap = mh.undo(currentSnap);
      if (!prevSnap) return false;
      for (let i = past.length - 1; i >= 0; i -= 1) {
        const entry = past[i];
        if (entry.surface === "masterStory" && entry.masterFrameId === masterFrameId) {
          past.splice(i, 1);
          future.push(entry);
          break;
        }
      }
      adapters.applyMasterStorySnapshot(masterFrameId, prevSnap);
      return true;
    },

    redoMasterStory(masterFrameId: string, adapters: StudioHistoryAdapters): boolean {
      const mh = masterStoryHistories.get(masterFrameId);
      if (!mh || !adapters.getMasterStorySnapshot || !adapters.applyMasterStorySnapshot) return false;
      mh.closeGroup();
      const currentSnap = adapters.getMasterStorySnapshot(masterFrameId);
      if (!currentSnap) return false;
      const nextSnap = mh.redo(currentSnap);
      if (!nextSnap) return false;
      for (let i = future.length - 1; i >= 0; i -= 1) {
        const entry = future[i];
        if (entry.surface === "masterStory" && entry.masterFrameId === masterFrameId) {
          future.splice(i, 1);
          past.push(entry);
          break;
        }
      }
      adapters.applyMasterStorySnapshot(masterFrameId, nextSnap);
      return true;
    },

    recordObjectChange(
      before: readonly StudioFrame[],
      after: readonly StudioFrame[],
      closeStoryHistoryGroup: () => void,
      options?: ObjectHistoryGroupOptions,
    ): boolean {
      const allowMerge = past.at(-1)?.surface === "objects";
      const next = recordObjectFrames(objectHistory, before, after, options, allowMerge);
      return recordObjectSnapshot(next, closeStoryHistoryGroup);
    },

    beginObjectGesture(frames: readonly StudioFrame[], closeStoryHistoryGroup: () => void): boolean {
      let recorded = false;
      if (objectHistory.gesture) {
        recorded = recordObjectSnapshot(endObjectGesture(objectHistory, frames), closeStoryHistoryGroup);
      }
      objectHistory = beginObjectGesture(objectHistory, frames);
      return recorded;
    },

    endObjectGesture(frames: readonly StudioFrame[], closeStoryHistoryGroup: () => void): boolean {
      return recordObjectSnapshot(endObjectGesture(objectHistory, frames), closeStoryHistoryGroup);
    },

    canUndo(storyUndoDepth: number): boolean {
      return past.length > 0 || objectHistory.past.length > 0 || storyUndoDepth > 0;
    },

    canRedo(storyRedoDepth: number): boolean {
      return future.length > 0 || (!storyRedoInvalidated && storyRedoDepth > 0);
    },

    undo(adapters: StudioHistoryAdapters): boolean {
      closeAllFrameGroups();
      closeAllMasterStoryGroups();
      while (past.length > 0) {
        const entry = past.pop()!;
        if (entry.surface === "objects") {
          const current = adapters.getFrames();
          const res = undoObjectFrames(objectHistory, current);
          if (!res) continue;
          objectHistory = res.state;
          const nextSel = nextSelectionAfterObjectHistory(current, res.frames, adapters.getSelectedIds());
          future.push(entry);
          adapters.restoreFrames(res.frames, nextSel);
          return true;
        }
        if (entry.surface === "frame") {
          const fh = frameHistories.get(entry.frameId);
          const currentSnap = adapters.getFrameSnapshot(entry.frameId);
          if (!fh || !currentSnap) continue;
          const prevSnap = fh.undo(currentSnap);
          if (!prevSnap) continue;
          future.push(entry);
          adapters.applyFrameSnapshot(entry.frameId, prevSnap);
          return true;
        }
        if (entry.surface === "masterStory") {
          const mh = masterStoryHistories.get(entry.masterFrameId);
          const currentSnap = adapters.getMasterStorySnapshot?.(entry.masterFrameId) ?? null;
          if (!mh || !currentSnap || !adapters.applyMasterStorySnapshot) continue;
          const prevSnap = mh.undo(currentSnap);
          if (!prevSnap) continue;
          future.push(entry);
          adapters.applyMasterStorySnapshot(entry.masterFrameId, prevSnap);
          return true;
        }
        if (entry.surface === "story") {
          if (adapters.getStoryUndoDepth() <= 0) continue;
          const ok = adapters.undoStory();
          if (!ok) continue;
          lastStoryUndoDepth = adapters.getStoryUndoDepth();
          storyRedoInvalidated = false;
          future.push(entry);
          return true;
        }
      }
      if (adapters.getStoryUndoDepth() > 0 && adapters.undoStory()) {
        lastStoryUndoDepth = adapters.getStoryUndoDepth();
        storyRedoInvalidated = false;
        future.push({ surface: "story" });
        return true;
      }
      return false;
    },

    redo(adapters: StudioHistoryAdapters): boolean {
      closeAllFrameGroups();
      closeAllMasterStoryGroups();
      while (future.length > 0) {
        const entry = future.pop()!;
        if (entry.surface === "objects") {
          const current = adapters.getFrames();
          const res = redoObjectFrames(objectHistory, current);
          if (!res) continue;
          objectHistory = res.state;
          const nextSel = nextSelectionAfterObjectHistory(current, res.frames, adapters.getSelectedIds());
          past.push(entry);
          adapters.restoreFrames(res.frames, nextSel);
          return true;
        }
        if (entry.surface === "frame") {
          const fh = frameHistories.get(entry.frameId);
          const currentSnap = adapters.getFrameSnapshot(entry.frameId);
          if (!fh || !currentSnap) continue;
          const nextSnap = fh.redo(currentSnap);
          if (!nextSnap) continue;
          past.push(entry);
          adapters.applyFrameSnapshot(entry.frameId, nextSnap);
          return true;
        }
        if (entry.surface === "masterStory") {
          const mh = masterStoryHistories.get(entry.masterFrameId);
          const currentSnap = adapters.getMasterStorySnapshot?.(entry.masterFrameId) ?? null;
          if (!mh || !currentSnap || !adapters.applyMasterStorySnapshot) continue;
          const nextSnap = mh.redo(currentSnap);
          if (!nextSnap) continue;
          past.push(entry);
          adapters.applyMasterStorySnapshot(entry.masterFrameId, nextSnap);
          return true;
        }
        if (entry.surface === "story") {
          if (storyRedoInvalidated || adapters.getStoryRedoDepth() <= 0) continue;
          const ok = adapters.redoStory();
          if (!ok) continue;
          lastStoryUndoDepth = adapters.getStoryUndoDepth();
          past.push(entry);
          return true;
        }
      }
      if (!storyRedoInvalidated && adapters.getStoryRedoDepth() > 0 && adapters.redoStory()) {
        lastStoryUndoDepth = adapters.getStoryUndoDepth();
        past.push({ surface: "story" });
        return true;
      }
      return false;
    },

    reset(storyUndoDepth = 0): void {
      objectHistory = createObjectFrameHistory();
      frameHistories.clear();
      masterStoryHistories.clear();
      past = [];
      future = [];
      lastStoryUndoDepth = storyUndoDepth;
      storyRedoInvalidated = false;
    },

    getObjectHistory(): ObjectFrameHistory {
      return objectHistory;
    },

    getPastTimeline(): readonly HistoryTimelineEntry[] {
      return past;
    },

    getFutureTimeline(): readonly HistoryTimelineEntry[] {
      return future;
    },
  };
}

export type StudioHistoryShortcutAction = "undo" | "redo";

export function resolveStudioHistoryShortcut(
  event: Pick<KeyboardEvent, "defaultPrevented" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key" | "target"> & { code?: string },
): StudioHistoryShortcutAction | null {
  if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const isZKey = event.code === "KeyZ" || event.key.toLowerCase() === "z";
  const action: StudioHistoryShortcutAction | null = isZKey ? (event.shiftKey ? "redo" : "undo") : null;
  if (!action) return null;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("[role='dialog'], [role='alertdialog']")) return null;
  // Never intercept Master Mode input shortcuts into normal-page TipTap/object history.
  if (target?.closest("[data-studio-master-canvas]")) return null;
  if (
    target?.closest("input, textarea, select, [contenteditable='true']")
    && !target.closest(".ProseMirror, [data-studio-text-frame]")
    && !(target.closest("[data-studio-object-ribbon]") && !target.closest('[data-ribbon-dirty="true"]'))
  ) {
    return null;
  }
  return action;
}
