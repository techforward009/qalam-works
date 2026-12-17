"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { facingExtent, facingSlot, type PageProjection } from "../utils/facingPages";
import type { KeyboardLayout } from "../utils/inpageKeyboard";
import {
  EDITOR_MAX_PAGES,
  isDefaultMasterWritingFrameId,
  isMasterSideDeleted,
  isMultiLineMasterTextBox,
  isSingleLineMasterTextBox,
  resolveMasterSingleLineResolvedRuns,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
} from "../utils/masterPages";
import type { PageNumberStyle } from "../utils/documentSettings";
import {
  getMasterBoxStoryText,
  type DocumentMasterStories,
} from "../utils/linkedStories";
import {
  distributeSharedMasterStory,
  resolveMasterStoryPageForOffset,
  spliceMasterStorySliceEdit,
  type DistributedMasterBoxStory,
} from "../utils/masterStoryFlow";
import {
  resolvePageRenderStack,
  type DocumentPageOverrides,
  type MasterInstanceOverride,
} from "../utils/pageStacking";
import type { StudioToolId } from "./InPageToolPalette";
import { FrameShape } from "./StudioObjectLayer";
import { StudioTextFrame } from "./StudioTextFrame";

const PX_PER_MM = 96 / 25.4;
const MIN_MASTER_BOX_MM = 4;

export type SelectedMasterInstance = {
  page: number;
  masterFrameId: string;
};

export type MasterInstanceContextRequest = {
  page: number;
  masterFrameId: string;
  x: number;
  y: number;
};

type ResizeHandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const RESIZE_HANDLES: ReadonlyArray<{
  dir: ResizeHandleDir;
  left: string;
  top: string;
  cursor: string;
}> = [
  { dir: "nw", left: "0%", top: "0%", cursor: "nwse-resize" },
  { dir: "n", left: "50%", top: "0%", cursor: "ns-resize" },
  { dir: "ne", left: "100%", top: "0%", cursor: "nesw-resize" },
  { dir: "e", left: "100%", top: "50%", cursor: "ew-resize" },
  { dir: "se", left: "100%", top: "100%", cursor: "nwse-resize" },
  { dir: "s", left: "50%", top: "100%", cursor: "ns-resize" },
  { dir: "sw", left: "0%", top: "100%", cursor: "nesw-resize" },
  { dir: "w", left: "0%", top: "50%", cursor: "ew-resize" },
];

type ActiveGesture = {
  mode: "move" | "resize";
  handle?: ResizeHandleDir;
  page: number;
  masterFrameId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  origXMm: number;
  origYMm: number;
  origWMm: number;
  origHMm: number;
  currentXMm: number;
  currentYMm: number;
  currentWMm: number;
  currentHMm: number;
  moved: boolean;
};

function roundMm(value: number): number {
  return Math.round(value * 100) / 100;
}

export function StudioMasterOverlay({
  masterPages,
  masterStories,
  pageOverrides,
  doubleSided,
  pageCount,
  pageWidthPx,
  pageHeightPx,
  gapPx,
  firstPageNumber = 1,
  pageNumberStyle,
  projection,
  zoom = 1,
  tool,
  keyboardLayout,
  zIndexByMasterKey,
  selectedMasterInstance = null,
  onSelectMasterInstance,
  onUpdateMasterOverride,
  onMasterContextMenu,
  onMasterBoxStoryTextChange,
}: {
  masterPages: DocumentMasterPages;
  masterStories: DocumentMasterStories;
  pageOverrides: DocumentPageOverrides;
  doubleSided: boolean;
  pageCount: number;
  pageWidthPx: number;
  pageHeightPx: number;
  gapPx: number;
  firstPageNumber?: number;
  pageNumberStyle?: PageNumberStyle;
  projection?: PageProjection;
  zoom?: number;
  tool: StudioToolId;
  keyboardLayout?: KeyboardLayout | null;
  zIndexByMasterKey?: Record<string, number>;
  selectedMasterInstance?: SelectedMasterInstance | null;
  onSelectMasterInstance?: (selection: SelectedMasterInstance | null) => void;
  onUpdateMasterOverride?: (
    page: number,
    masterFrameId: string,
    patch: Pick<MasterInstanceOverride, "xMm" | "yMm" | "wMm" | "hMm">,
  ) => void;
  onMasterContextMenu?: (request: MasterInstanceContextRequest) => void;
  onMasterBoxStoryTextChange?: (masterFrameId: string, fullText: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<ActiveGesture | null>(null);
  const pendingCaretRef = useRef<{ masterFrameId: string; globalOffset: number; preferNext: boolean } | null>(null);
  const [fontEpoch, setFontEpoch] = useState(0);
  const [livePreview, setLivePreview] = useState<{
    page: number;
    masterFrameId: string;
    xMm: number;
    yMm: number;
    wMm: number;
    hMm: number;
  } | null>(null);

  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts) return;
    let cancelled = false;
    const bump = () => {
      if (!cancelled) setFontEpoch((n) => n + 1);
    };
    if (typeof fonts.addEventListener === "function") fonts.addEventListener("loadingdone", bump);
    if (fonts.ready && typeof fonts.ready.then === "function") void fonts.ready.then(bump, () => {});
    return () => {
      cancelled = true;
      if (typeof fonts.removeEventListener === "function") fonts.removeEventListener("loadingdone", bump);
    };
  }, []);

  const distributions = useMemo(() => {
    void fontEpoch;
    const map = new Map<string, DistributedMasterBoxStory>();
    const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
    for (const side of sides) {
      if (isMasterSideDeleted(masterPages, side)) continue;
      for (const frame of masterPages[side].frames) {
        if (!isMultiLineMasterTextBox(frame)) continue;
        const fullText = getMasterBoxStoryText(masterStories, frame.id);
        map.set(
          frame.id,
          distributeSharedMasterStory({
            masterFrame: frame,
            side,
            fullText,
            doubleSided,
            totalPages: pageCount,
            maxPages: Math.max(EDITOR_MAX_PAGES, pageCount),
            pageOverrides,
          }),
        );
      }
    }
    return map;
  }, [doubleSided, fontEpoch, masterPages, masterStories, pageCount, pageOverrides]);

  // Keep synchronous live story/distribution snapshots so rapid consecutive keystrokes
  // never splice against a stale slice before React commits the previous edit.
  const liveStoryRef = useRef<{
    fullTextById: Record<string, string>;
    distributions: Map<string, DistributedMasterBoxStory>;
  }>({ fullTextById: {}, distributions });
  {
    const fullTextById: Record<string, string> = {};
    for (const frameId of distributions.keys()) {
      fullTextById[frameId] = getMasterBoxStoryText(masterStories, frameId);
    }
    liveStoryRef.current = { fullTextById, distributions };
  }

  // After React commits a story edit or expands pageCount for overflow, move focus
  // and caret seamlessly into the exact page slice that now owns `globalOffset`.
  useLayoutEffect(() => {
    const pending = pendingCaretRef.current;
    if (!pending) return;
    const dist = distributions.get(pending.masterFrameId);
    if (!dist) {
      pendingCaretRef.current = null;
      return;
    }
    const target = resolveMasterStoryPageForOffset(dist, pending.globalOffset, pending.preferNext);
    if (!target) {
      pendingCaretRef.current = null;
      return;
    }
    // If the overflow page is not mounted yet (waiting for pageCount state to grow),
    // keep pendingCaretRef armed until the next commit mounts that page.
    if (target.page > pageCount) return;
    const textarea = rootRef.current?.querySelector<HTMLTextAreaElement>(
      `[data-studio-master-page="${target.page}"][data-studio-master-frame-id="${pending.masterFrameId}"] textarea`,
    );
    if (!textarea) return;
    pendingCaretRef.current = null;
    if (document.activeElement !== textarea) {
      textarea.focus({ preventScroll: false });
    }
    const clamped = Math.max(0, Math.min(target.localOffset, textarea.value.length));
    textarea.setSelectionRange(clamped, clamped);
  }, [distributions, masterStories, pageCount]);

  const hasAnyActiveFrames = useMemo(() => {
    const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
    return sides.some((side) => !isMasterSideDeleted(masterPages, side) && masterPages[side].frames.length > 0);
  }, [doubleSided, masterPages]);

  if (!hasAnyActiveFrames) return null;

  const commitMasterStoryEdit = (
    mf: MasterFrame,
    side: MasterPageSide,
    page: number,
    nextSliceText: string,
    explicitLocalCaret?: number,
  ) => {
    if (!onMasterBoxStoryTextChange) return;
    const liveFull = liveStoryRef.current.fullTextById[mf.id] ?? getMasterBoxStoryText(masterStories, mf.id);
    const liveDist = liveStoryRef.current.distributions.get(mf.id) ?? distributions.get(mf.id);
    const liveSlice = liveDist?.slicesByPage[page] ?? {
      page,
      text: "",
      startOffset: liveFull.length,
      endOffset: liveFull.length,
      hasOverflow: false,
    };

    let localCaret = explicitLocalCaret;
    if (localCaret === undefined) {
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement) {
        const host = active.closest("[data-studio-master-frame-id]");
        if (
          host?.getAttribute("data-studio-master-frame-id") === mf.id &&
          Number(host?.getAttribute("data-studio-master-page")) === page
        ) {
          // If the textarea DOM already contains nextSliceText (native typing/paste),
          // selectionStart is the exact post-edit caret; if mapped keyDown prevented default
          // and updated via onText, compute caret from delta when active.value !== nextSliceText.
          if (active.value === nextSliceText && active.selectionStart !== null) {
            localCaret = active.selectionStart;
          } else {
            const delta = nextSliceText.length - liveSlice.text.length;
            const prevPos = active.selectionStart ?? liveSlice.text.length;
            localCaret = Math.max(0, Math.min(nextSliceText.length, prevPos + Math.max(0, delta)));
          }
        }
      }
    }
    if (localCaret === undefined) localCaret = nextSliceText.length;

    const updatedFull = spliceMasterStorySliceEdit(liveFull, liveSlice, nextSliceText);
    const globalCaret = Math.max(0, Math.min(updatedFull.length, liveSlice.startOffset + localCaret));
    const nextTotalPages = Math.max(pageCount, 1);
    const nextDist = distributeSharedMasterStory({
      masterFrame: mf,
      side,
      fullText: updatedFull,
      doubleSided,
      totalPages: Math.max(nextTotalPages, page + 1),
      maxPages: Math.max(EDITOR_MAX_PAGES, nextTotalPages + 1),
      pageOverrides,
    });
    liveStoryRef.current.fullTextById[mf.id] = updatedFull;
    liveStoryRef.current.distributions.set(mf.id, nextDist);

    const target = resolveMasterStoryPageForOffset(nextDist, globalCaret, true);
    if (target && target.page !== page) {
      pendingCaretRef.current = { masterFrameId: mf.id, globalOffset: globalCaret, preferNext: true };
    }
    onMasterBoxStoryTextChange(mf.id, updatedFull);
  };

  const stride = pageHeightPx + gapPx;
  const safeZoom = zoom > 0 ? zoom : 1;

  const startGesture = (
    event: React.PointerEvent<HTMLElement>,
    mode: "move" | "resize",
    page: number,
    masterFrameId: string,
    box: { xMm: number; yMm: number; wMm: number; hMm: number },
    handle?: ResizeHandleDir,
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const g: ActiveGesture = {
      mode,
      handle,
      page,
      masterFrameId,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origXMm: box.xMm,
      origYMm: box.yMm,
      origWMm: box.wMm,
      origHMm: box.hMm,
      currentXMm: box.xMm,
      currentYMm: box.yMm,
      currentWMm: box.wMm,
      currentHMm: box.hMm,
      moved: false,
    };
    gestureRef.current = g;

    const onMove = (ev: PointerEvent) => {
      const cur = gestureRef.current;
      if (!cur || ev.pointerId !== cur.pointerId) return;
      const dxMm = (ev.clientX - cur.startClientX) / (PX_PER_MM * safeZoom);
      const dyMm = (ev.clientY - cur.startClientY) / (PX_PER_MM * safeZoom);
      if (Math.abs(dxMm) > 0.25 || Math.abs(dyMm) > 0.25) cur.moved = true;

      let xMm = cur.origXMm;
      let yMm = cur.origYMm;
      let wMm = cur.origWMm;
      let hMm = cur.origHMm;

      if (cur.mode === "move") {
        xMm = roundMm(cur.origXMm + dxMm);
        yMm = roundMm(cur.origYMm + dyMm);
      } else if (cur.handle) {
        const dir = cur.handle;
        if (dir.includes("e")) wMm = roundMm(Math.max(MIN_MASTER_BOX_MM, cur.origWMm + dxMm));
        if (dir.includes("s")) hMm = roundMm(Math.max(MIN_MASTER_BOX_MM, cur.origHMm + dyMm));
        if (dir.includes("w")) {
          const nextW = Math.max(MIN_MASTER_BOX_MM, cur.origWMm - dxMm);
          xMm = roundMm(cur.origXMm + (cur.origWMm - nextW));
          wMm = roundMm(nextW);
        }
        if (dir.includes("n")) {
          const nextH = Math.max(MIN_MASTER_BOX_MM, cur.origHMm - dyMm);
          yMm = roundMm(cur.origYMm + (cur.origHMm - nextH));
          hMm = roundMm(nextH);
        }
      }

      cur.currentXMm = xMm;
      cur.currentYMm = yMm;
      cur.currentWMm = wMm;
      cur.currentHMm = hMm;
      setLivePreview({ page: cur.page, masterFrameId: cur.masterFrameId, xMm, yMm, wMm, hMm });
    };

    const finish = (ev: PointerEvent) => {
      const cur = gestureRef.current;
      if (!cur || ev.pointerId !== cur.pointerId) return;
      gestureRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setLivePreview(null);
      if (cur.moved && onUpdateMasterOverride) {
        onUpdateMasterOverride(cur.page, cur.masterFrameId, {
          xMm: cur.currentXMm,
          yMm: cur.currentYMm,
          wMm: cur.currentWMm,
          hMm: cur.currentHMm,
        });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  return (
    <div
      ref={rootRef}
      className="studio-no-print absolute inset-0"
      data-studio-master-overlay="true"
      style={{
        pointerEvents: "none",
        left: projection ? 0 : undefined,
        right: projection ? "auto" : undefined,
        bottom: projection ? "auto" : undefined,
        width: projection ? facingExtent(projection).width : undefined,
        height: projection ? facingExtent(projection).height : undefined,
      }}
    >
      {Array.from({ length: pageCount }, (_, index) => {
        const page = index + 1;
        const slot = projection ? facingSlot(index, projection) : { x: 0, y: index * stride };
        const stack = resolvePageRenderStack({
          page,
          doubleSided,
          masterPages,
          normalFrames: [],
          overrides: pageOverrides,
        });

        return stack.map((item, stackIdx) => {
          if (item.source !== "master") return null;
          const previewing =
            livePreview &&
            livePreview.page === page &&
            livePreview.masterFrameId === item.masterFrameId;
          const mf = previewing
            ? {
                ...item.frame,
                xMm: livePreview.xMm,
                yMm: livePreview.yMm,
                wMm: livePreview.wMm,
                hMm: livePreview.hMm,
              }
            : item.frame;

          const left = slot.x + mf.xMm * PX_PER_MM;
          const top = slot.y + mf.yMm * PX_PER_MM;
          const width = Math.max(1, mf.wMm * PX_PER_MM);
          const height = Math.max(1, mf.hMm * PX_PER_MM);
          const rotated = mf.angle1Deg !== undefined && Math.abs(mf.angle1Deg) > 1e-9;
          const zIndex = zIndexByMasterKey?.[`${page}::${mf.id}`] ?? (10 + stackIdx);

          // Inherited Master instances on normal pages start locked by default until
          // explicitly unlocked on THIS page (`ov.unlocked === true`).
          const isPageUnlocked = pageOverrides.byPage[page]?.[mf.id]?.unlocked === true;
          const isOverridden = item.hasOverride;
          const isSelected =
            selectedMasterInstance?.page === page &&
            selectedMasterInstance?.masterFrameId === mf.id;
          const isSelectTool = tool === "select";

          const handleSelectPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
            if (event.button === 2) return;
            if (!isSelectTool) return;
            onSelectMasterInstance?.({ page, masterFrameId: mf.id });
            if (isPageUnlocked) {
              startGesture(event, "move", page, mf.id, {
                xMm: mf.xMm,
                yMm: mf.yMm,
                wMm: mf.wMm,
                hMm: mf.hMm,
              });
            } else {
              event.stopPropagation();
              event.preventDefault();
            }
          };

          const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
            if (!isSelectTool) return;
            event.preventDefault();
            event.stopPropagation();
            onSelectMasterInstance?.({ page, masterFrameId: mf.id });
            onMasterContextMenu?.({
              page,
              masterFrameId: mf.id,
              x: event.clientX,
              y: event.clientY,
            });
          };

          const renderSelectionChrome = () => {
            if (!isSelected) return null;
            if (!isPageUnlocked) {
              return (
                <div
                  aria-hidden="true"
                  data-studio-master-selection="locked"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    outline: "1.5px dashed #1A3A2A",
                    outlineOffset: 1,
                  }}
                >
                  <span
                    className="absolute -top-4 right-0 whitespace-nowrap rounded bg-[#1A3A2A] px-1 text-[9px] leading-tight text-white"
                  >
                    Master (Locked)
                  </span>
                </div>
              );
            }
            return (
              <div
                aria-hidden="true"
                data-studio-master-selection="unlocked"
                className="pointer-events-none absolute inset-0"
                style={{
                  outline: "1.5px solid #B8935A",
                  outlineOffset: 1,
                }}
              >
                <span
                  className="absolute -top-4 right-0 whitespace-nowrap rounded bg-[#B8935A] px-1 text-[9px] leading-tight text-white"
                >
                  Unlocked (P{page})
                </span>
                {RESIZE_HANDLES.map((h) => (
                  <div
                    key={h.dir}
                    data-studio-master-handle={h.dir}
                    style={{
                      position: "absolute",
                      left: h.left,
                      top: h.top,
                      width: 7,
                      height: 7,
                      marginLeft: -3.5,
                      marginTop: -3.5,
                      background: "#B8935A",
                      border: "1px solid #fff",
                      cursor: h.cursor,
                      pointerEvents: "auto",
                    }}
                    onPointerDown={(event) => {
                      if (event.button === 2) return;
                      startGesture(
                        event,
                        "resize",
                        page,
                        mf.id,
                        { xMm: mf.xMm, yMm: mf.yMm, wMm: mf.wMm, hMm: mf.hMm },
                        h.dir,
                      );
                    }}
                  />
                ))}
              </div>
            );
          };

          if (isSingleLineMasterTextBox(mf)) {
            const resolved = resolveMasterSingleLineResolvedRuns(mf, {
              physicalPage: page,
              totalPages: pageCount,
              firstPageNumber,
              defaultScript: masterPages.defaultNumberScript,
              pageNumberStyle,
            });
            return (
              <div
                key={`master-sl-${page}-${mf.id}`}
                data-studio-master-instance="single-line"
                data-studio-master-frame-id={mf.id}
                data-studio-master-side={item.side}
                data-studio-master-page={page}
                data-studio-master-locked={isPageUnlocked ? "false" : "true"}
                data-studio-master-overridden={isOverridden ? "true" : undefined}
                data-studio-z-index={zIndex}
                onPointerDown={handleSelectPointerDown}
                onContextMenu={handleContextMenu}
                style={{
                  position: "absolute",
                  left,
                  top,
                  width,
                  height,
                  zIndex,
                  pointerEvents: isSelectTool ? "auto" : "none",
                  cursor: isSelectTool ? (isPageUnlocked ? "move" : "pointer") : "default",
                  userSelect: "none",
                  transform: rotated ? `rotate(${-mf.angle1Deg!}deg)` : undefined,
                  transformOrigin: "50% 50%",
                }}
              >
                <FrameShape
                  frame={{ ...mf, text: resolved.text, textRuns: resolved.textRuns }}
                  width={width}
                  height={height}
                  active={false}
                  editable={false}
                  masterFieldPlaceholder={false}
                  onTextFocus={() => undefined}
                  onText={() => undefined}
                  onRestore={() => undefined}
                  onStyle={() => undefined}
                />
                {renderSelectionChrome()}
              </div>
            );
          }

          if (isMultiLineMasterTextBox(mf)) {
            const dist = distributions.get(mf.id);
            const slice = dist?.slicesByPage[page] ?? {
              page,
              text: "",
              startOffset: 0,
              endOffset: 0,
              hasOverflow: false,
            };
            const fullText = getMasterBoxStoryText(masterStories, mf.id);
            const editableInNormal = tool === "text";

            return (
              <div
                key={`master-ml-${page}-${mf.id}`}
                data-studio-master-instance="multi-line"
                data-studio-master-default-writing-frame={isDefaultMasterWritingFrameId(mf.id) ? "true" : undefined}
                data-studio-master-bg={mf.backgroundColor ?? undefined}
                data-studio-master-frame-id={mf.id}
                data-studio-master-side={item.side}
                data-studio-master-page={page}
                data-studio-master-locked={isPageUnlocked ? "false" : "true"}
                data-studio-master-overridden={isOverridden ? "true" : undefined}
                data-studio-z-index={zIndex}
                style={{
                  position: "absolute",
                  left,
                  top,
                  width,
                  height,
                  zIndex,
                  background: mf.backgroundColor ?? undefined,
                  pointerEvents: editableInNormal || isSelectTool ? "auto" : "none",
                  cursor: editableInNormal ? "text" : isSelectTool ? (isPageUnlocked ? "move" : "pointer") : "default",
                  transform: rotated ? `rotate(${-mf.angle1Deg!}deg)` : undefined,
                  transformOrigin: "50% 50%",
                }}
                onPointerDown={(event) => {
                  if (editableInNormal) {
                    event.stopPropagation();
                    return;
                  }
                  handleSelectPointerDown(event);
                }}
                onKeyDownCapture={(event) => {
                  if (!editableInNormal || event.key !== "Backspace" || event.altKey || event.ctrlKey || event.metaKey) return;
                  const target = event.target;
                  if (!(target instanceof HTMLTextAreaElement)) return;
                  if ((target.selectionStart ?? 0) !== 0 || (target.selectionEnd ?? 0) !== 0) return;
                  const liveFull = liveStoryRef.current.fullTextById[mf.id] ?? fullText;
                  const liveSlice = liveStoryRef.current.distributions.get(mf.id)?.slicesByPage[page] ?? slice;
                  if (liveSlice.startOffset <= 0 || !onMasterBoxStoryTextChange) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const nextOffset = liveSlice.startOffset - 1;
                  const updatedFull = liveFull.slice(0, nextOffset) + liveFull.slice(liveSlice.startOffset);
                  const nextDist = distributeSharedMasterStory({
                    masterFrame: mf,
                    side: item.side,
                    fullText: updatedFull,
                    doubleSided,
                    totalPages: Math.max(pageCount, 1),
                    maxPages: Math.max(EDITOR_MAX_PAGES, pageCount),
                    pageOverrides,
                  });
                  liveStoryRef.current.fullTextById[mf.id] = updatedFull;
                  liveStoryRef.current.distributions.set(mf.id, nextDist);
                  pendingCaretRef.current = { masterFrameId: mf.id, globalOffset: nextOffset, preferNext: false };
                  onMasterBoxStoryTextChange(mf.id, updatedFull);
                }}
                onContextMenu={handleContextMenu}
              >
                <StudioTextFrame
                  frameId={`master-story-${mf.id}-p${page}`}
                  text={slice.text}
                  singleLine={false}
                  frameWidthMm={mf.wMm}
                  frameHeightMm={mf.hMm}
                  editable={editableInNormal}
                  typography={mf.typography}
                  textColor={mf.textColor}
                  backgroundColor={mf.backgroundColor}
                  borderPattern={mf.borderPattern}
                  textAlign={mf.textAlign}
                  keyboardLayout={keyboardLayout}
                  onFocus={() => undefined}
                  onText={(nextSliceText) => {
                    commitMasterStoryEdit(mf, item.side, page, nextSliceText);
                  }}
                  onRestore={(snap) => {
                    commitMasterStoryEdit(mf, item.side, page, snap.text);
                  }}
                  onStyle={() => undefined}
                />
                {renderSelectionChrome()}
              </div>
            );
          }

          return (
            <div
              key={`master-obj-${page}-${mf.id}`}
              data-studio-master-instance="object"
              data-studio-master-frame-id={mf.id}
              data-studio-master-side={item.side}
              data-studio-master-page={page}
              data-studio-master-locked={isPageUnlocked ? "false" : "true"}
              data-studio-master-overridden={isOverridden ? "true" : undefined}
              data-studio-z-index={zIndex}
              onPointerDown={handleSelectPointerDown}
              onContextMenu={handleContextMenu}
              style={{
                position: "absolute",
                left,
                top,
                width,
                height,
                zIndex,
                pointerEvents: isSelectTool ? "auto" : "none",
                cursor: isSelectTool ? (isPageUnlocked ? "move" : "pointer") : "default",
                userSelect: "none",
                transform: rotated ? `rotate(${-mf.angle1Deg!}deg)` : undefined,
                transformOrigin: "50% 50%",
              }}
            >
              <FrameShape
                frame={mf}
                width={width}
                height={height}
                active={false}
                editable={false}
                onTextFocus={() => undefined}
                onText={() => undefined}
                onRestore={() => undefined}
                onStyle={() => undefined}
              />
              {renderSelectionChrome()}
            </div>
          );
        });
      })}
    </div>
  );
}
