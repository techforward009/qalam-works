"use client";

import {installTypographicPaint} from "../extensions/TypographicPreferences";
import {parseTypographicPreferences} from "../utils/typographicPreferences";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {useStudioPageAnchor,type StudioPageAnchor} from "./useStudioPageAnchor";
import {FacingPasteboard} from "./FacingPasteboard";
import {StudioFacingLayout} from "./StudioFacingLayout";
import {useFacingPageInteraction} from "./useFacingPageInteraction";
import {facingSlot,facingRow,facingPadding,facingExtent,projectPoint,withCanonicalPages,requestCanonicalFrame,cancelCanonicalFrame} from "../utils/facingPages";
import { StudioLineLayout } from "./StudioLineLayout";
import { StudioRunAround } from "./StudioRunAround";
import { useStudioZoomVisibility } from "./useStudioZoomVisibility";
import { StudioTextSelection } from "./StudioTextSelection";
import { StudioTextEffects } from "./StudioTextEffects";
import { ClassicScrollbar } from "./ClassicScrollbar";
import { EditorContent } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { blockLeadingPt } from "../utils/autoLeading";
import { TABLE_CELL_VERTICAL_ALIGNMENT } from "../utils/tableCellVerticalAlignment";
import { editorFontFamilyStack } from "../utils/fontRegistry";
import { layoutNaturalSizePx, mmToPx, resolvePhysicalMargins, type PhysicalMarginEdge, type ResolvedPageLayout } from "../utils/pageLayout";
import type { DocumentStudioSettings } from "../utils/documentSettings";
import type { KeyboardLayout } from "../utils/inpageKeyboard";
import type { PictureToolDefaults } from "../utils/objectAttributes";
import { BLOCK_STYLE_EDITOR_CSS } from "../utils/documentSchema";
import {
  DOCUMENT_ZOOM_PRESETS,
  parseStoredZoom,
  PAGE_STACK_GAP_PX,
  PAGELESS_MAX_WIDTH_PX,
  resolveZoomFactor,
  documentPrintCss,
  type DocumentViewMode,
  type DocumentZoom,
} from "../utils/documentView";
import {
  applyQalamPagination,
  effectiveMinimumPageCount,
  getQalamPaginationState,
  pageStackHeightPx,
  paginationGeometryFromLayout,
  requestQalamPaginationRemeasure,
} from "../extensions/QalamPagination";
import type { RulerUnit } from "../utils/rulerLayout";
import { MarginGuides } from "./MarginGuides";
import { InPageToolPalette, type StudioToolId } from "./InPageToolPalette";
import { WindowRuler } from "./WindowRuler";
import { StudioObjectLayer, type StudioFrame, type StudioObjectLayerHandle } from "./StudioObjectLayer";
import {
  StudioMasterOverlay,
  type MasterInstanceContextRequest,
  type SelectedMasterInstance,
} from "./StudioMasterOverlay";
import type { StudioFrameHistoryBridge } from "./StudioTextFrame";
import {
  createEmptyMasterPages,
  isMasterSideDeleted,
  masterFacingExtent,
  masterFacingSlot,
  resolveEffectivePageCount,
  resolveMasterNavigationState,
  resolveMasterReturnTargetPage,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
  type MasterReturnPageContext,
  type PageNumberScript,
} from "../utils/masterPages";
import { createEmptyMasterStories, type DocumentMasterStories } from "../utils/linkedStories";
import {
  buildUnifiedPageZIndexMap,
  createEmptyPageOverrides,
  hasOverridesOnPage,
  type DocumentPageOverrides,
  type MasterInstanceOverride,
  type PageStackArrangeAction,
  type PageStackItemRef,
} from "../utils/pageStacking";
import {
  INPAGE_HSCROLL_PX,
  INPAGE_RULER_BAR_PX,
  INPAGE_TOOLBOX_PX,
  INPAGE_VRULER_PX,
  INPAGE_VSCROLL_PX,
  PASTEBOARD_GUIDE_PX,
  PASTEBOARD_TOP_PX,
} from "../utils/windowRuler";

const navButton = { width: 16, height: 16, padding: 0, border: "none", fontFamily: "QalamUITahoma, Tahoma, Arial, sans-serif", fontSize: 11, lineHeight: "16px", color: "#000", background: "#f0f0f0", boxShadow: "inset 1px 1px 0 #fff, inset -1px -1px 0 #696969, inset -2px -2px 0 #a0a0a0" } as const;
const navField = { display: "inline-block", height: 16, textAlign: "center", background: "#fff", boxShadow: "inset 1px 1px 0 #696969, inset -1px -1px 0 #fff", fontSize: 11, lineHeight: "16px" } as const;

export default function DocumentCanvas({
  editor,
  dir,
  isUr,
  documentSettings,
  pageLayout,
  viewMode,
  viewAnchor,
  zoom = 100,
  rulerVisible = true,
  rulerUnit = "cm",
  onPhysicalMarginChange,
  onWrapperClick,
  onPageCountChange,
  onVisiblePageChange,
  onZoomPercentChange,
  onZoomChange,
  onToolAction,
  columnCount = 1,
  columnGutterMm = 0,
  minimumPages = 1,
  frames = [],
  onFramesChange,
  selectedFrameIds,
  onSelectedFramesChange,
  onDoubleClickFrame,
  onObjectGestureBegin,
  onObjectGestureEnd,
  frameHistoryBridge,
  tool: toolProp,
  englishFont = "Arial Unicode MS",
  keyboardLayout = null,
  pictureBoxDefaults,
  editingMaster = false,
  onToggleMasterMode,
  activeMasterSide = "left",
  onActiveMasterSideChange,
  masterPages: masterPagesProp,
  masterStories: masterStoriesProp,
  pageOverrides: pageOverridesProp,
  derivedMasterFlowPages = 1,
  onMasterFramesChange,
  onMasterBoxStoryTextChange,
  onDeleteMasterSide,
  onMasterNumberScriptChange,
  canMigrateLegacyHeaderFooter = false,
  onMigrateLegacyHeaderFooter,
  selectedMasterFrameIds,
  onSelectedMasterFramesChange,
  selectedMasterInstance = null,
  onSelectMasterInstance,
  onUnlockMasterOnPage,
  onLockMasterOnPage,
  onUpdateMasterOverride,
  onDeleteMasterOnPage,
  onRestoreMasterOnPage,
  onRestorePageOverrides,
  onRestorePageZOrder,
  onArrangeStackItem,
  onMasterContextMenu,
}: {
  editor: Editor | null;
  dir: "rtl" | "ltr";
  isUr: boolean;
  isEditorEmpty: boolean;
  documentSettings: DocumentStudioSettings;
  pageLayout: ResolvedPageLayout;
  viewMode: DocumentViewMode;
  viewAnchor?:StudioPageAnchor|null;
  zoom?: DocumentZoom;
  rulerVisible?: boolean;
  rulerUnit?: RulerUnit;
  onPhysicalMarginChange?: (edge: PhysicalMarginEdge, mm: number) => void;
  onLoadExample: () => void;
  onWrapperClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onPageCountChange?: (count: number | null) => void;
  onVisiblePageChange?: (page: number) => void;
  onZoomPercentChange?: (percent: number) => void;
  onZoomChange?: (zoom: DocumentZoom) => void;
  onToolAction?: (id: StudioToolId) => void;
  columnCount?: number;
  columnGutterMm?: number;
  minimumPages?: number;
  frames?: StudioFrame[];
  onFramesChange?: (frames: StudioFrame[], source?: "gesture" | "sync") => void;
  selectedFrameIds?: string[];
  onSelectedFramesChange?: (ids: string[]) => void;
  onDoubleClickFrame?: (frame: StudioFrame) => void;
  onObjectGestureBegin?: () => void;
  onObjectGestureEnd?: () => void;
  frameHistoryBridge?: StudioFrameHistoryBridge;
  tool?: StudioToolId;
  englishFont?: string;
  keyboardLayout?: KeyboardLayout | null;
  pictureBoxDefaults?: PictureToolDefaults;
  editingMaster?: boolean;
  onToggleMasterMode?: () => void;
  activeMasterSide?: "left" | "right";
  onActiveMasterSideChange?: (side: "left" | "right") => void;
  masterPages?: DocumentMasterPages;
  masterStories?: DocumentMasterStories;
  pageOverrides?: DocumentPageOverrides;
  derivedMasterFlowPages?: number;
  onMasterFramesChange?: (side: MasterPageSide, frames: MasterFrame[], source?: "gesture" | "sync") => void;
  onMasterBoxStoryTextChange?: (masterFrameId: string, fullText: string) => void;
  onDeleteMasterSide?: (side: MasterPageSide) => void;
  onMasterNumberScriptChange?: (script: PageNumberScript) => void;
  canMigrateLegacyHeaderFooter?: boolean;
  onMigrateLegacyHeaderFooter?: () => void;
  selectedMasterFrameIds?: string[];
  onSelectedMasterFramesChange?: (ids: string[]) => void;
  selectedMasterInstance?: SelectedMasterInstance | null;
  onSelectMasterInstance?: (selection: SelectedMasterInstance | null) => void;
  onUnlockMasterOnPage?: (page: number, masterFrameId: string) => void;
  onLockMasterOnPage?: (page: number, masterFrameId: string) => void;
  onUpdateMasterOverride?: (
    page: number,
    masterFrameId: string,
    patch: Pick<MasterInstanceOverride, "xMm" | "yMm" | "wMm" | "hMm">,
  ) => void;
  onDeleteMasterOnPage?: (page: number, masterFrameId: string) => void;
  onRestoreMasterOnPage?: (page: number, masterFrameId: string) => void;
  onRestorePageOverrides?: (page: number) => void;
  onRestorePageZOrder?: (page: number) => void;
  onArrangeStackItem?: (page: number, target: PageStackItemRef, action: PageStackArrangeAction) => void;
  onMasterContextMenu?: (request: MasterInstanceContextRequest) => void;
}) {
  const isPages = viewMode !== "pageless";
  const facing=viewMode === "facing";
  const doubleSided = documentSettings.page.doubleSided === true;
  const masterPages = masterPagesProp ?? createEmptyMasterPages(doubleSided, dir);
  const masterStories = masterStoriesProp ?? createEmptyMasterStories();
  const pageOverrides = pageOverridesProp ?? createEmptyPageOverrides();
  const masterNav = resolveMasterNavigationState(doubleSided, facing, activeMasterSide);
  const isMasterDoubleSpread = Boolean(editingMaster && doubleSided && facing);
  const activeSingleMasterSide: MasterPageSide = doubleSided ? activeMasterSide : "single";
  useFacingPageInteraction(editor, facing && !editingMaster);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const objectLayerRef = useRef<StudioObjectLayerHandle>(null);
  const pasteboardMarqueeRef = useRef<number | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const masterReturnContextRef = useRef<MasterReturnPageContext | null>(null);
  const prevEditingMasterRef = useRef(editingMaster);
  const latestPageCountRef = useRef(1);
  const latestActivePageRef = useRef(1);
  const hShiftRef = useRef<HTMLDivElement>(null);
  const vShiftRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ id: number; x: number; y: number; sl: number; st: number } | null>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [scrollerBox, setScrollerBox] = useState({ w: 0, h: 0 });
  const [livePageCount, setLivePageCount] = useState(1);
  const [activePage,setActivePage]=useState(1);
  const preferredPage=useRef<number|null>(null);
  useEffect(()=>{preferredPage.current=facing&&viewAnchor?.page?viewAnchor.page:null;},[facing,viewAnchor?.version]);
  const [toolState, setToolState] = useState<StudioToolId>("select");
  const tool = toolProp ?? toolState;
  const [scrollBox, setScrollBox] = useState({ left: 0, top: 0, sw: 1, sh: 1, cw: 1, ch: 1 });

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      const height = entries[0]?.contentRect.height ?? 0;
      setAvailableWidth(width);
      setAvailableHeight(height);
    });
    ro.observe(el);
    setAvailableWidth(el.clientWidth);
    setAvailableHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setScrollerBox({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, [isPages]);

  const natural = layoutNaturalSizePx(pageLayout);
  const preservedPageFloor = typeof pageOverrides.preservedPageFloor === "number" ? pageOverrides.preservedPageFloor : 1;
  const effectiveMinimumPages = Math.max(effectiveMinimumPageCount(minimumPages, frames), preservedPageFloor);
  const geometry = paginationGeometryFromLayout(pageLayout, dir, isPages, effectiveMinimumPages);

  useEffect(() => {
    applyQalamPagination(editor, geometry);
  }, [
    editor,
    geometry.enabled,
    geometry.pageWidthPx,
    geometry.pageHeightPx,
    geometry.marginTopPx,
    geometry.marginBottomPx,
    geometry.marginLeftPx,
    geometry.marginRightPx,
    geometry.gapPx,
    geometry.minimumPages,
  ]);

  useEffect(() => {
    if (!editor) {
      setLivePageCount(1);
      return;
    }
    let frame=0,lastDoc=editor.state.doc,lastHead=-1,lastCount=-1;
    const sync = () => {
      const st = getQalamPaginationState(editor);
      const flow = st?.geometry.enabled ? st.pageCount : 1;
      setLivePageCount(Math.max(1, flow));
      if(lastDoc===editor.state.doc&&lastHead===editor.state.selection.head&&lastCount===flow)return;
      lastDoc=editor.state.doc;lastHead=editor.state.selection.head;lastCount=flow;
      if(facing&&editor.isFocused&&!frame)frame=requestCanonicalFrame(editor.view.dom,()=>{frame=0;const sample=withCanonicalPages(editor.view.dom,()=>{const rect=editor.view.dom.getBoundingClientRect(),scale=rect.width/natural.widthPx,c=editor.view.coordsAtPos(editor.state.selection.head),point=projectPoint((c.left-rect.left)/scale,(c.top-rect.top)/scale,{width:natural.widthPx,height:natural.heightPx,gap:PAGE_STACK_GAP_PX,count:getQalamPaginationState(editor)?.pageCount??flow}),viewport=scrollerRef.current?.getBoundingClientRect();return {page:point.page+1,visible:viewport&&rect.top+point.y*scale>=viewport.top-1&&rect.top+point.y*scale<=viewport.bottom+1&&rect.left+point.x*scale>=viewport.left-1&&rect.left+point.x*scale<=viewport.right+1};});if(sample.visible){preferredPage.current=sample.page;setActivePage(sample.page);onVisiblePageChange?.(sample.page);}});
    };
    sync();
    editor.on("transaction", sync);
    if(facing)editor.on("focus",sync);
    return () => {
      cancelCanonicalFrame(frame);
      editor.off("transaction", sync);
      if(facing)editor.off("focus",sync);
    };
  }, [editor, isPages,facing,natural.widthPx,natural.heightPx]);

  const showRuler = isPages && rulerVisible;
  const toolboxPx = isPages ? INPAGE_TOOLBOX_PX : 0;
  const vRulerPx = showRuler ? INPAGE_VRULER_PX : 0;
  const hRulerPx = showRuler ? INPAGE_RULER_BAR_PX : 0;
  const vScrollPx = isPages ? INPAGE_VSCROLL_PX : 0;
  const hScrollPx = isPages ? INPAGE_HSCROLL_PX : 0;
  const scrollerWidth = scrollerBox.w > 0 ? scrollerBox.w : Math.max(0, availableWidth - toolboxPx - vRulerPx - vScrollPx);
  const scrollerHeight = scrollerBox.h > 0 ? scrollerBox.h : Math.max(0, availableHeight - hRulerPx - hScrollPx);
  const normalObjectMaxPage = frames.reduce((max, f) => (Number.isInteger(f.page) && f.page > max ? f.page : max), 1);
  const pageCount = isPages
    ? resolveEffectivePageCount({
        userMinimumPages: minimumPages,
        liveMainStoryPages: livePageCount,
        normalObjectMaxPage,
        derivedLinkedFlowPages: derivedMasterFlowPages,
        preservedPageFloor,
      }).effectivePageCount
    : 1;
  latestPageCountRef.current = pageCount;
  latestActivePageRef.current = activePage;
  useEffect(() => {
    onPageCountChange?.(isPages ? pageCount : null);
  }, [isPages, pageCount, onPageCountChange]);
  const stackHeight = isPages ? pageStackHeightPx(pageCount, natural.heightPx, PAGE_STACK_GAP_PX) : undefined;
  const baseWidth = isPages || frames.length ? natural.widthPx : Math.min(PAGELESS_MAX_WIDTH_PX, scrollerWidth || PAGELESS_MAX_WIDTH_PX);
  const projection=facing?{width:natural.widthPx,height:natural.heightPx,gap:PAGE_STACK_GAP_PX,count:pageCount}:undefined;
  const spread=projection?facingExtent(projection):null;
  const bottomPad = 24;
  const zoomFactor = resolveZoomFactor(
    zoom,
    spread?.width ?? baseWidth,
    spread ? natural.heightPx+2*facingPadding(natural.widthPx) : natural.heightPx,
    scrollerWidth,
    Math.max(0, scrollerHeight - PASTEBOARD_TOP_PX - bottomPad),
  );
  useStudioZoomVisibility(editor,zoomFactor,scrollerRef,viewMode,selectedFrameIds,Boolean(editingMaster || masterReturnContextRef.current));
  useStudioPageAnchor(editor,scrollerRef,viewMode,viewAnchor,Boolean(editingMaster || masterReturnContextRef.current));
  const visualWidth = (spread?.width ?? baseWidth) * zoomFactor;
  const visualPageHeight = natural.heightPx * zoomFactor;
  const visualHeight = stackHeight ? (spread?.height ?? stackHeight) * zoomFactor : undefined;
  const pageStride = visualPageHeight + PAGE_STACK_GAP_PX * zoomFactor;
  const guideOutset = Math.round(PASTEBOARD_GUIDE_PX * zoomFactor);
  const contentWidth = Math.max(scrollerWidth, Math.ceil(visualWidth));
  const topPad=isPages&&!facing?24*zoomFactor:0;
  const contentHeight = Math.max(scrollerHeight, Math.ceil(topPad+(visualHeight ?? visualPageHeight)+bottomPad));
  // Centre the painted sheet, including Single's border width, rather than
  // rounding the logical page and leaving an extra two-pixel left bias.
  const centredWidth = isPages&&!facing ? (Math.ceil(natural.widthPx)+1)*zoomFactor : visualWidth;
  const pageLeft = isPages ? Math.max(0, (contentWidth-centredWidth)/2) : Math.max(0,Math.floor((contentWidth-visualWidth)/2)-2);
  const pageTop = topPad;
  const pxPerMmX = pageLayout.widthMm > 0 ? baseWidth*zoomFactor / pageLayout.widthMm : 0;
  const pxPerMmY = pageLayout.heightMm > 0 ? visualPageHeight / pageLayout.heightMm : 0;
  const rulerSlot=projection?facingSlot(Math.min(pageCount-1,activePage-1),projection):{x:0,y:0};
  const rulerPageLeft=pageLeft+rulerSlot.x*zoomFactor,rulerPageTop=pageTop+rulerSlot.y*zoomFactor;
  const hOrigin = dir === "rtl" ? rulerPageLeft + baseWidth*zoomFactor : rulerPageLeft;
  const hDirection: 1 | -1 = dir === "rtl" ? -1 : 1;
  const rulerLength = Math.max(contentWidth, Math.ceil(hOrigin + 80));

  const masterNavLayoutRef = useRef({
    editor,
    facing,
    naturalWidthPx: natural.widthPx,
    onVisiblePageChange,
    pageCount,
    pageStride,
    projection,
    topPad,
    zoomFactor,
  });
  masterNavLayoutRef.current = {
    editor,
    facing,
    naturalWidthPx: natural.widthPx,
    onVisiblePageChange,
    pageCount,
    pageStride,
    projection,
    topPad,
    zoomFactor,
  };

  useEffect(() => {
    const prev = prevEditingMasterRef.current;
    prevEditingMasterRef.current = editingMaster;
    const el = scrollerRef.current;
    if (!el || prev === editingMaster) return;
    const nav = masterNavLayoutRef.current;

    if (editingMaster) {
      const viewport = el.getBoundingClientRect();
      let physicalPage = nav.facing
        ? Math.max(1, Math.min(nav.pageCount, latestActivePageRef.current))
        : Math.max(1, Math.min(nav.pageCount, Math.floor(el.scrollTop / Math.max(1, nav.pageStride) + 0.35) + 1));
      let inPageFraction = -1;
      const papers = Array.from(el.querySelectorAll<HTMLElement>("[data-studio-page-paper]"));
      if (papers.length > 0 && viewport.height > 0) {
        if (!nav.facing) {
          const probeY = viewport.top + Math.min(viewport.height * 0.35, 160);
          for (let i = 0; i < papers.length; i += 1) {
            const r = papers[i].getBoundingClientRect();
            if (r.height > 0 && r.bottom >= probeY) {
              physicalPage = i + 1;
              break;
            }
          }
        }
        const activePaper = papers[Math.max(0, Math.min(papers.length - 1, physicalPage - 1))];
        const pr = activePaper?.getBoundingClientRect();
        if (pr && pr.height > 0) {
          inPageFraction = viewport.top > pr.top
            ? Math.max(0, Math.min(0.98, (viewport.top - pr.top) / pr.height))
            : -1;
        }
      }
      masterReturnContextRef.current = {
        physicalPage,
        inPageFraction,
        fallbackScrollTop: el.scrollTop,
        fallbackScrollLeft: el.scrollLeft,
        wasFacing: nav.facing,
      };
      el.scrollTop = 0;
      el.scrollLeft = 0;
      return;
    }

    const ctx = masterReturnContextRef.current;
    if (!ctx) return;
    requestQalamPaginationRemeasure(nav.editor);

    const applyReturnPosition = () => {
      const live = masterNavLayoutRef.current;
      const targetPage = resolveMasterReturnTargetPage(ctx, latestPageCountRef.current);
      const papers = Array.from(el.querySelectorAll<HTMLElement>("[data-studio-page-paper]"));
      const targetPaper = papers[Math.max(0, Math.min(papers.length - 1, targetPage - 1))];
      const viewport = el.getBoundingClientRect();
      const pr = targetPaper?.getBoundingClientRect();
      if (pr && pr.height > 0 && viewport.height > 0) {
        if (ctx.inPageFraction >= 0) {
          el.scrollTop += pr.top + ctx.inPageFraction * pr.height - viewport.top;
        } else if (live.projection) {
          const slot = facingSlot(targetPage - 1, live.projection);
          el.scrollTop = Math.max(0, slot.y * live.zoomFactor);
        } else {
          el.scrollTop += pr.top - viewport.top - (targetPage === 1 ? live.topPad : 0);
        }
        if (live.projection) {
          const slot = facingSlot(targetPage - 1, live.projection);
          el.scrollLeft = Math.max(0, (slot.x + live.naturalWidthPx / 2) * live.zoomFactor - el.clientWidth / 2);
        } else {
          el.scrollLeft = ctx.fallbackScrollLeft;
        }
      } else {
        el.scrollTop = ctx.fallbackScrollTop;
        el.scrollLeft = ctx.fallbackScrollLeft;
      }
      preferredPage.current = targetPage;
      setActivePage(targetPage);
      live.onVisiblePageChange?.(targetPage);
      setScrollBox({
        left: el.scrollLeft,
        top: el.scrollTop,
        sw: el.scrollWidth,
        sh: el.scrollHeight,
        cw: el.clientWidth,
        ch: el.clientHeight,
      });
    };

    // Apply immediately (handles synchronous DOM & unit tests) and re-verify after
    // pagination / layout settles over animation frames so reflow cannot drift the viewport.
    applyReturnPosition();
    let cancelled = false;
    let rafId = 0;
    const settle = (remaining: number) => {
      if (typeof requestAnimationFrame !== "function") {
        masterReturnContextRef.current = null;
        return;
      }
      rafId = requestAnimationFrame(() => {
        if (cancelled) return;
        applyReturnPosition();
        if (remaining > 0) settle(remaining - 1);
        else masterReturnContextRef.current = null;
      });
    };
    settle(3);
    return () => {
      cancelled = true;
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
    };
  }, [editingMaster]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !isPages) return;
    const sync = () => {
      if (hShiftRef.current) hShiftRef.current.style.transform = `translateX(${-el.scrollLeft}px)`;
      if (vShiftRef.current) vShiftRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
      if (!editingMaster) {
        const row = Math.floor(el.scrollTop / ((natural.heightPx + 2 * facingPadding(natural.widthPx) + PAGE_STACK_GAP_PX) * zoomFactor));
        const page = facing
          ? Math.min(pageCount, Math.max(1, 2 * row))
          : Math.min(pageCount, Math.max(1, Math.floor(el.scrollTop / Math.max(1, pageStride) + 0.35) + 1));
        let report = page;
        if (facing) {
          if (preferredPage.current && facingRow(preferredPage.current - 1) === row) report = Math.min(pageCount, preferredPage.current);
          else preferredPage.current = null;
          const caret = el.querySelector("[data-studio-caret]")?.getBoundingClientRect();
          const viewport = el.getBoundingClientRect();
          if (caret && caret.top >= viewport.top && caret.bottom <= viewport.bottom) {
            const guide = [...el.querySelectorAll("[data-studio-margin-guide]")].find((node) => {
              const rect = node.getBoundingClientRect();
              return caret.left >= rect.left && caret.right <= rect.right && caret.top >= rect.top && caret.bottom <= rect.bottom;
            });
            if (guide) report = Number(guide.getAttribute("data-studio-margin-guide"));
          }
          setActivePage(report);
        } else {
          setActivePage(report);
        }
        onVisiblePageChange?.(report);
      }
      setScrollBox({
        left: el.scrollLeft,
        top: el.scrollTop,
        sw: el.scrollWidth,
        sh: el.scrollHeight,
        cw: el.clientWidth,
        ch: el.clientHeight,
      });
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    return () => el.removeEventListener("scroll", sync);
  }, [isPages, editingMaster, pageCount, pageStride, onVisiblePageChange, contentWidth, contentHeight, facing, natural.heightPx, natural.widthPx, zoomFactor]);

  useEffect(() => {
    if (!(zoomFactor > 0)) return;
    onZoomPercentChange?.(Math.round(zoomFactor * 100));
  }, [zoomFactor, onZoomPercentChange]);

  useEffect(() => {
    if (!editor) return;
    const key = new PluginKey("qalam-auto-leading");
    const typography = documentSettings.typography;
    editor.registerPlugin(new Plugin({
      key,
      props: {
        decorations(state) {
          const decorations: Decoration[] = [];
          state.doc.descendants((node, pos) => {
            if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
            const gap = typeof node.attrs.lineGapPt === "number" && node.attrs.lineGapPt > 0 ? node.attrs.lineGapPt : 0;
            const leading = blockLeadingPt(node.toJSON(), editorFontFamilyStack(typography.defaultRtlFontId), typography, node.attrs.dir ?? dir) + gap;
            decorations.push(Decoration.node(pos, pos + node.nodeSize, { style: `line-height:${leading}pt` }));
            return false;
          });
          return DecorationSet.create(state.doc, decorations);
        },
      },
    }));
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(key); };
  }, [editor, documentSettings.typography, dir]);

  useEffect(()=>{if(!editor)return;return installTypographicPaint(editor,parseTypographicPreferences(documentSettings.typography.preferences));},[editor,documentSettings.typography.preferences]);

  const typeVars = {
    "--qalam-typographic-space-tokens": parseTypographicPreferences(documentSettings.typography.preferences).firstSpaceWidth!==0||parseTypographicPreferences(documentSettings.typography.preferences).subsequentSpaceWidth!==100 ? "1" : "0",
    "--qalam-latin-size-factor": String(1-parseTypographicPreferences(documentSettings.typography.preferences).reduceLatinFontsize/100),
    "--qalam-body-size": `${documentSettings.typography.bodyFontSizePt / 12}rem`,
    "--qalam-line-height": `${blockLeadingPt({ type: "paragraph" }, editorFontFamilyStack(documentSettings.typography.defaultRtlFontId), documentSettings.typography, dir)}pt`,
    "--qalam-rtl-font": editorFontFamilyStack(documentSettings.typography.defaultRtlFontId),
    "--qalam-ltr-font": englishFont === "Inter" ? `${editorFontFamilyStack("inter")}, Arial` : `"${englishFont}", Arial, sans-serif`,
    "--qalam-first-line-indent": `${documentSettings.typography.firstLineIndentMm}mm`,
    "--qalam-paragraph-before": `${documentSettings.typography.paragraphBeforePt}pt`,
    "--qalam-paragraph-after": `${documentSettings.typography.paragraphAfterPt}pt`,
    "--qalam-page-min-height": isPages ? "0px" : "60vh",
  } as React.CSSProperties;

  const printMargins = resolvePhysicalMargins(pageLayout.margins, dir);
  const marginHandlesX = onPhysicalMarginChange
    ? [
        { edge: "left" as const, offsetPx: rulerPageLeft + mmToPx(printMargins.leftMm) * zoomFactor },
        { edge: "right" as const, offsetPx: rulerPageLeft + baseWidth*zoomFactor - mmToPx(printMargins.rightMm) * zoomFactor },
      ]
    : [];
  const marginHandlesY = onPhysicalMarginChange
    ? [
        { edge: "top" as const, offsetPx: rulerPageTop + mmToPx(printMargins.topMm) * zoomFactor },
        { edge: "bottom" as const, offsetPx: rulerPageTop + visualPageHeight - mmToPx(printMargins.bottomMm) * zoomFactor },
      ]
    : [];

  const chooseTool = (id: StudioToolId) => {
    setToolState(id);
    onToolAction?.(id);
  };

  const stepPage = (delta: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    const next = Math.min(pageCount, Math.max(1, Math.floor(el.scrollTop / pageStride + 0.35) + 1 + delta));
    if(projection){const target=Math.min(pageCount,Math.max(1,activePage+delta)),slot=facingSlot(target-1,projection);preferredPage.current=target;setActivePage(target);el.scrollTo({top:slot.y*zoomFactor,left:Math.max(0,(slot.x+natural.widthPx/2)*zoomFactor-el.clientWidth/2)});onVisiblePageChange?.(target);}
    else el.scrollTo({ top: (next - 1) * pageStride });
  };

  const hasActiveMasterFrames = useMemo(() => {
    const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
    return sides.some((side) => !isMasterSideDeleted(masterPages, side) && masterPages[side].frames.length > 0);
  }, [doubleSided, masterPages]);

  const unifiedZ = useMemo(
    () =>
      buildUnifiedPageZIndexMap({
        pageCount,
        doubleSided,
        masterPages,
        normalFrames: frames,
        overrides: pageOverrides,
      }),
    [pageCount, doubleSided, masterPages, frames, pageOverrides],
  );

  const selectedNormalFrame =
    !editingMaster && selectedFrameIds?.length === 1
      ? frames.find((f) => f.id === selectedFrameIds[0]) ?? null
      : null;
  const activePageHasOverrides = !editingMaster && isPages && hasOverridesOnPage(pageOverrides, activePage);
  const showOverrideBar =
    !editingMaster &&
    isPages &&
    Boolean(selectedMasterInstance || (selectedNormalFrame && hasActiveMasterFrames) || activePageHasOverrides);

  const percentLabel = zoom === "fit-width" ? "Width" : zoom === "fit-page" ? "Page" : `${Math.round(zoomFactor * 100)}%`;

  return (
    <div
      ref={workspaceRef}
      dir="ltr"
      className="relative flex h-full min-h-0 overflow-hidden"
      style={{ background: "#FFFFFF" }}
      data-studio-view={viewMode}
      data-studio-tool={tool}
      data-studio-pasteboard="true"
      data-studio-print-root="true"
      data-page-width-mm={pageLayout.widthMm}
      data-page-height-mm={pageLayout.heightMm}
      data-print-page-width-mm={pageLayout.widthMm}
      data-print-page-height-mm={pageLayout.heightMm}
      data-print-margin-top-mm={printMargins.topMm}
      data-print-margin-bottom-mm={printMargins.bottomMm}
      data-print-margin-left-mm={printMargins.leftMm}
      data-print-margin-right-mm={printMargins.rightMm}
      data-print-dir={dir}
      data-print-ignores-zoom="true"
      data-page-count={isPages ? pageCount : undefined}
      data-page-stride-px={isPages ? String(Math.round(pageStride)) : undefined}
      data-studio-zoom={String(zoom)}
      data-studio-zoom-factor={String(zoomFactor)}
      data-ruler-preferred-unit={rulerUnit}
      data-qalam-pagination-owner={isPages ? "extension" : undefined}
    >
      {isPages ? <InPageToolPalette tool={tool} onTool={chooseTool} isUr={isUr} /> : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {editingMaster && isPages ? (
          <div
            data-studio-master-banner="true"
            className="studio-no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1A3A2A]/25 bg-[#EAF2EE] px-3 py-1 text-xs text-[#1A3A2A]"
            dir={dir}
          >
            <div className="flex items-center gap-2 font-semibold">
              <span className="inline-block rounded bg-[#1A3A2A] px-1.5 py-0.5 text-[10px] font-bold text-white">M</span>
              <span data-studio-master-mode-label="true">
                {isUr
                  ? doubleSided
                    ? facing
                      ? "ماسٹر پیج موڈ — بائیں اور دائیں (1-2/2)"
                      : activeMasterSide === "left"
                        ? "ماسٹر پیج موڈ — بایاں ماسٹر (1/2)"
                        : "ماسٹر پیج موڈ — دایاں ماسٹر (2/2)"
                    : "ماسٹر پیج موڈ (1/1)"
                  : doubleSided
                    ? facing
                      ? "Master Page Mode — Left & Right (1-2/2)"
                      : activeMasterSide === "left"
                        ? "Master Page Mode — Left Master (1/2)"
                        : "Master Page Mode — Right Master (2/2)"
                    : "Master Page Mode (1/1)"}
              </span>
              <span className="text-[11px] font-normal text-[#1A3A2A]/80">
                {isUr
                  ? "متن صرف Text Box کے ذریعے درج کریں"
                  : "Object-only canvas — use Single-Line or Multi-Line Text Boxes"}
              </span>
            </div>
            <div className="flex items-center gap-1.5" dir="ltr">
              {canMigrateLegacyHeaderFooter && onMigrateLegacyHeaderFooter ? (
                <button
                  type="button"
                  data-studio-master-migrate-legacy="true"
                  onClick={() => onMigrateLegacyHeaderFooter()}
                  className="rounded border border-[#1A3A2A]/40 bg-white px-2 py-0.5 text-[11px] font-medium text-[#1A3A2A] hover:bg-[#F3F7F2]"
                >
                  {isUr ? "پرانا ہیڈر/فوٹر منتقل کریں" : "Migrate Legacy Header/Footer"}
                </button>
              ) : null}
              <label className="flex items-center gap-1 text-[11px]">
                <span>{isUr ? "ہندسے:" : "Digits:"}</span>
                <select
                  aria-label={isUr ? "صفحہ نمبر کے ہندسے" : "Page number digits"}
                  data-studio-master-number-script="true"
                  value={masterPages.defaultNumberScript}
                  onChange={(e) => onMasterNumberScriptChange?.(e.target.value as PageNumberScript)}
                  className="rounded border border-[#1A3A2A]/30 bg-white px-1 py-0.5 text-[11px] text-black"
                >
                  <option value="urdu">اردو (۰-۹)</option>
                  <option value="english">English (0-9)</option>
                </select>
              </label>
              {isMasterDoubleSpread ? (
                <>
                  <button
                    type="button"
                    data-studio-master-delete="left"
                    disabled={isMasterSideDeleted(masterPages, "left") && masterPages.left.frames.length === 0}
                    onClick={() => onDeleteMasterSide?.("left")}
                    className="rounded border border-red-700/40 bg-white px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50 disabled:opacity-45"
                  >
                    {isUr ? "بایاں ماسٹر حذف کریں" : "Delete Left Master"}
                  </button>
                  <button
                    type="button"
                    data-studio-master-delete="right"
                    disabled={isMasterSideDeleted(masterPages, "right") && masterPages.right.frames.length === 0}
                    onClick={() => onDeleteMasterSide?.("right")}
                    className="rounded border border-red-700/40 bg-white px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50 disabled:opacity-45"
                  >
                    {isUr ? "دایاں ماسٹر حذف کریں" : "Delete Right Master"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-studio-master-delete={activeSingleMasterSide}
                  disabled={isMasterSideDeleted(masterPages, activeSingleMasterSide) && masterPages[activeSingleMasterSide].frames.length === 0}
                  onClick={() => onDeleteMasterSide?.(activeSingleMasterSide)}
                  className="rounded border border-red-700/40 bg-white px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50 disabled:opacity-45"
                >
                  {isUr ? "ماسٹر پیج حذف کریں" : "Delete Master Page"}
                </button>
              )}
              <button
                type="button"
                data-studio-master-exit="true"
                onClick={() => onToggleMasterMode?.()}
                className="rounded bg-[#1A3A2A] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#143022]"
              >
                {isUr ? "نارمل صفحات پر واپس (M)" : "Exit Master Mode (M)"}
              </button>
            </div>
          </div>
        ) : showOverrideBar ? (
          <div
            data-studio-override-bar="true"
            className="studio-no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#B8935A]/30 bg-[#FAF6EE] px-3 py-1 text-xs text-[#2E2416]"
            dir="ltr"
          >
            {selectedMasterInstance ? (() => {
              const { page, masterFrameId } = selectedMasterInstance;
              const ov = pageOverrides.byPage[page]?.[masterFrameId];
              const isUnlocked = ov?.unlocked === true;
              const hasObjOv = Boolean(ov);
              const hasZ = Boolean(pageOverrides.zOrderByPage[page]?.length);
              return (
                <>
                  <span className="font-medium">
                    Master Object (Page {page}) — {isUnlocked ? "Unlocked on This Page" : "Locked (Inherited)"}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isUnlocked ? (
                      <button
                        type="button"
                        data-studio-override-action="lock"
                        onClick={() => onLockMasterOnPage?.(page, masterFrameId)}
                        className="rounded border border-[#1A3A2A]/35 bg-white px-2 py-0.5 text-[11px] hover:bg-[#F3F7F2]"
                      >
                        Lock on This Page
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-studio-override-action="unlock"
                        onClick={() => onUnlockMasterOnPage?.(page, masterFrameId)}
                        className="rounded border border-[#B8935A] bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-[#FDF9F0]"
                      >
                        Unlock on This Page
                      </button>
                    )}
                    <button
                      type="button"
                      data-studio-override-action="send-to-back"
                      onClick={() => onArrangeStackItem?.(page, { source: "master", masterFrameId }, "send-to-back")}
                      className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                    >
                      Send to Back
                    </button>
                    <button
                      type="button"
                      data-studio-override-action="bring-to-front"
                      onClick={() => onArrangeStackItem?.(page, { source: "master", masterFrameId }, "bring-to-front")}
                      className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                    >
                      Bring to Front
                    </button>
                    <button
                      type="button"
                      data-studio-override-action="send-backward"
                      onClick={() => onArrangeStackItem?.(page, { source: "master", masterFrameId }, "send-backward")}
                      className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                    >
                      Send Backward
                    </button>
                    <button
                      type="button"
                      data-studio-override-action="bring-forward"
                      onClick={() => onArrangeStackItem?.(page, { source: "master", masterFrameId }, "bring-forward")}
                      className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                    >
                      Bring Forward
                    </button>
                    <button
                      type="button"
                      data-studio-override-action="delete-on-page"
                      onClick={() => onDeleteMasterOnPage?.(page, masterFrameId)}
                      className="rounded border border-red-700/40 bg-white px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50"
                    >
                      Delete on This Page
                    </button>
                    {hasObjOv ? (
                      <button
                        type="button"
                        data-studio-override-action="restore-object"
                        onClick={() => onRestoreMasterOnPage?.(page, masterFrameId)}
                        className="rounded border border-[#1A3A2A]/40 bg-white px-2 py-0.5 text-[11px] text-[#1A3A2A] hover:bg-[#F3F7F2]"
                      >
                        Restore Master Object
                      </button>
                    ) : null}
                    {hasZ ? (
                      <button
                        type="button"
                        data-studio-override-action="restore-z"
                        onClick={() => onRestorePageZOrder?.(page)}
                        className="rounded border border-[#1A3A2A]/40 bg-white px-2 py-0.5 text-[11px] text-[#1A3A2A] hover:bg-[#F3F7F2]"
                      >
                        Restore Page Stacking
                      </button>
                    ) : null}
                  </div>
                </>
              );
            })() : selectedNormalFrame ? (
              <>
                <span className="font-medium">
                  Object Stacking (Page {selectedNormalFrame.page})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-studio-override-action="send-to-back"
                    onClick={() => onArrangeStackItem?.(selectedNormalFrame.page, { source: "normal", frameId: selectedNormalFrame.id }, "send-to-back")}
                    className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                  >
                    Send to Back
                  </button>
                  <button
                    type="button"
                    data-studio-override-action="bring-to-front"
                    onClick={() => onArrangeStackItem?.(selectedNormalFrame.page, { source: "normal", frameId: selectedNormalFrame.id }, "bring-to-front")}
                    className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                  >
                    Bring to Front
                  </button>
                  <button
                    type="button"
                    data-studio-override-action="send-backward"
                    onClick={() => onArrangeStackItem?.(selectedNormalFrame.page, { source: "normal", frameId: selectedNormalFrame.id }, "send-backward")}
                    className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                  >
                    Send Backward
                  </button>
                  <button
                    type="button"
                    data-studio-override-action="bring-forward"
                    onClick={() => onArrangeStackItem?.(selectedNormalFrame.page, { source: "normal", frameId: selectedNormalFrame.id }, "bring-forward")}
                    className="rounded border border-slate-400 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-50"
                  >
                    Bring Forward
                  </button>
                  {pageOverrides.zOrderByPage[selectedNormalFrame.page]?.length ? (
                    <button
                      type="button"
                      data-studio-override-action="restore-z"
                      onClick={() => onRestorePageZOrder?.(selectedNormalFrame.page)}
                      className="rounded border border-[#1A3A2A]/40 bg-white px-2 py-0.5 text-[11px] text-[#1A3A2A] hover:bg-[#F3F7F2]"
                    >
                      Restore Page Stacking
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <span className="font-medium">
                  Page {activePage} has local Master overrides
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pageOverrides.zOrderByPage[activePage]?.length ? (
                    <button
                      type="button"
                      data-studio-override-action="restore-z"
                      onClick={() => onRestorePageZOrder?.(activePage)}
                      className="rounded border border-[#1A3A2A]/40 bg-white px-2 py-0.5 text-[11px] text-[#1A3A2A] hover:bg-[#F3F7F2]"
                    >
                      Restore Page Stacking
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-studio-override-action="restore-page"
                    onClick={() => onRestorePageOverrides?.(activePage)}
                    className="rounded border border-[#1A3A2A]/40 bg-white px-2 py-0.5 text-[11px] text-[#1A3A2A] hover:bg-[#F3F7F2]"
                  >
                    Restore Master Objects on Page {activePage}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
        {showRuler ? (
          <div className="studio-no-print flex shrink-0 bg-white" data-studio-ruler-frame="true" style={{ height: INPAGE_RULER_BAR_PX }}>
            <div
              data-ruler-corner="true"
              data-ruler-origin-mark="true"
              style={{ position: "relative", width: INPAGE_VRULER_PX, height: INPAGE_RULER_BAR_PX - 2, boxSizing: "border-box", borderRight: "2px solid #000", borderBottom: "2px solid #000", background: "#fff" }}
            >
              <svg width="16" height="16" shapeRendering="crispEdges" aria-hidden="true" style={{ position: "absolute", right: 0, bottom: 0 }}>
                {[3, 5, 7, 9, 11, 13].map((pixel) => <rect key={`h-${pixel}`} x={pixel} y="13" width="1" height="1" fill="#000" />)}
                {[3, 5, 7, 9, 11].map((pixel) => <rect key={`v-${pixel}`} x="13" y={pixel} width="1" height="1" fill="#000" />)}
              </svg>
            </div>
            <div className="min-w-0 flex-1 overflow-hidden">
              <div ref={hShiftRef} style={{ width: Math.max(1, rulerLength) }}>
                <WindowRuler
                  axis="horizontal"
                  lengthPx={Math.max(1, rulerLength)}
                  originPx={hOrigin}
                  pageStartPx={rulerPageLeft}
                  pxPerMm={pxPerMmX}
                  positiveDirection={hDirection}
                  originName={dir === "rtl" ? "right" : "left"}
                  pageWidthMm={pageLayout.widthMm}
                  pageHeightMm={pageLayout.heightMm}
                  pageSize={pageLayout.size}
                  orientation={pageLayout.orientation}
                  handles={marginHandlesX}
                  onPhysicalMarginChange={onPhysicalMarginChange}
                />
              </div>
            </div>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1">
          {showRuler ? (
            <div className="studio-no-print shrink-0 overflow-hidden bg-white" style={{ width: INPAGE_VRULER_PX }} data-ruler-page-gap="vertical">
              <div ref={vShiftRef} style={{ height: Math.max(1, contentHeight) }}>
                <WindowRuler
                  axis="vertical"
                  lengthPx={Math.max(1, contentHeight)}
                  originPx={rulerPageTop}
                  pageStartPx={rulerPageTop}
                  pxPerMm={pxPerMmY}
                  positiveDirection={1}
                  originName="top"
                  pageWidthMm={pageLayout.widthMm}
                  pageHeightMm={pageLayout.heightMm}
                  pageSize={pageLayout.size}
                  orientation={pageLayout.orientation}
                  handles={marginHandlesY}
                  onPhysicalMarginChange={onPhysicalMarginChange}
                />
              </div>
            </div>
          ) : null}
          <div
            ref={scrollerRef}
            className="relative isolate min-h-0 min-w-0 flex-1 overflow-auto"
            data-studio-scroller="true"
            style={{ background: "#FFFFFF", cursor: tool === "hand" ? "grab" : tool === "select" ? "default" : undefined, scrollbarWidth: "none" }}
            onContextMenu={(event) => {
              if (!isPages || tool !== "select") return;
              const target = event.target instanceof Element ? event.target : null;
              if (target?.closest("[data-studio-frame-id], [data-studio-master-instance]")) return;
              event.preventDefault();
              event.stopPropagation();
              const detail = { id: "", x: event.clientX, y: event.clientY, tool: "select-empty" };
              (window as Window & { __studioPictureContextRequest?: typeof detail }).__studioPictureContextRequest = detail;
              window.dispatchEvent(new CustomEvent("studio-picture-context", { detail }));
            }}
            onPointerDown={(event) => {
              if (tool === "hand") {
                const el = scrollerRef.current;
                if (!el) return;
                panRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, sl: el.scrollLeft, st: el.scrollTop };
                el.setPointerCapture?.(event.pointerId);
                return;
              }
              if (isPages && tool === "select" && event.button === 0) {
                const target = event.target instanceof Element ? event.target : null;
                if (target?.closest("[data-studio-frame-id], [data-studio-master-instance]")) return;
                onSelectMasterInstance?.(null);
                event.preventDefault();
                pasteboardMarqueeRef.current = event.pointerId;
                objectLayerRef.current?.startMarquee(event);
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }
            }}
            onPointerMove={(event) => {
              if (pasteboardMarqueeRef.current === event.pointerId) {
                objectLayerRef.current?.moveMarquee(event);
                return;
              }
              const pan = panRef.current;
              const el = scrollerRef.current;
              if (!pan || !el || pan.id !== event.pointerId) return;
              el.scrollLeft = pan.sl - (event.clientX - pan.x);
              el.scrollTop = pan.st - (event.clientY - pan.y);
            }}
            onPointerUp={(event) => {
              if (pasteboardMarqueeRef.current === event.pointerId) {
                pasteboardMarqueeRef.current = null;
                objectLayerRef.current?.endMarquee(event);
                if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                return;
              }
              panRef.current = null;
            }}
            onPointerCancel={() => {
              if (pasteboardMarqueeRef.current !== null) {
                pasteboardMarqueeRef.current = null;
                objectLayerRef.current?.cancelMarquee();
              }
              panRef.current = null;
            }}
            onLostPointerCapture={() => {
              if (pasteboardMarqueeRef.current !== null) {
                pasteboardMarqueeRef.current = null;
                objectLayerRef.current?.cancelMarquee();
              }
              panRef.current = null;
            }}
          >
            <div
              style={{ width: Math.max(contentWidth, 1), minHeight: contentHeight, position: "relative" }}
              data-ruler-gutter={showRuler ? String(PASTEBOARD_TOP_PX) : undefined}
              data-studio-pasteboard-pad={String(topPad)}
            >
              {isPages ? <div data-ruler-page-gap="horizontal" style={{ height: topPad }} /> : null}
              <div
                className="relative"
                style={{ marginLeft: pageLeft, width: visualWidth, height: visualHeight }}
                dir="ltr"
                data-studio-page-column="true"
              >
                {isPages && !facing ? (
                  <>
                    <div
                      className="studio-no-print pointer-events-none absolute z-0"
                      data-studio-pasteboard-guide="left"
                      data-guide-outset={String(guideOutset)}
                      style={{
                        left: -guideOutset,
                        top: -PASTEBOARD_TOP_PX,
                        bottom: -bottomPad,
                        width: 1,
                        backgroundImage: "repeating-linear-gradient(to bottom, transparent 0 1px, #000 1px 2px)",
                        backgroundPosition: "0 0",
                      }}
                      aria-hidden
                    />
                    <div
                      className="studio-no-print pointer-events-none absolute z-0"
                      data-studio-pasteboard-guide="right"
                      data-guide-outset={String(guideOutset)}
                      style={{
                        right: -guideOutset,
                        top: -PASTEBOARD_TOP_PX,
                        bottom: -bottomPad,
                        width: 1,
                        backgroundImage: "repeating-linear-gradient(to bottom, transparent 0 1px, #000 1px 2px)",
                        backgroundPosition: "0 0",
                      }}
                      aria-hidden
                    />
                  </>
                ) : null}
                <div
                  className={`relative min-w-0 ${isPages ? "" : "rounded-lg bg-white shadow-[0_4px_18px_rgba(26,58,42,0.06)] focus-within:ring-2 focus-within:ring-[#B8935A]/40"}`}
                  style={{
                    width: visualWidth,
                    height: visualHeight,
                    overflow: facing ? "clip" : undefined,
                    ...(editingMaster ? { visibility: "hidden", pointerEvents: "none" } : {}),
                  }}
                  data-studio-pages-stack={isPages ? "true" : undefined}
                  data-studio-pageless={isPages ? undefined : "true"}
                  data-studio-print-surface="true"
                  data-studio-facing={facing?"true":undefined}
                  data-studio-layout-suspended={editingMaster ? "true" : undefined}
                  aria-hidden={editingMaster ? "true" : undefined}
                >
                  <div
                    data-studio-zoom-surface="true"
                    style={{
                      width: baseWidth,
                      height: stackHeight,
                      transform: `scale(${zoomFactor})`,
                      transformOrigin: "top left",
                    }}
                  >
                    {isPages && (
                      <>
                        {projection ? Array.from({length:facingRow(pageCount-1)+1},(_,row)=>{
                          const pad=facingPadding(natural.widthPx),first=row===0,top=row*(natural.heightPx+2*pad+PAGE_STACK_GAP_PX),width=(first?natural.widthPx:2*natural.widthPx);
                          return <div key={`row-${row}`} className="studio-no-print pointer-events-none absolute" style={{top,left:first?natural.widthPx/2:0,width:width+2*pad,height:natural.heightPx+2*pad}}>
                            <div data-studio-row-shadow style={{position:'absolute',left:pad,top:pad,width,height:natural.heightPx,boxShadow:'-3px 0 0 #404040, -3px 3px 0 #404040, 0 3px 0 #404040'}}/>
                          </div>;
                        }):null}
                        <div className="studio-no-print pointer-events-none absolute inset-0 z-[3]" data-studio-page-frames="true" aria-hidden>
                          {Array.from({ length: pageCount }, (_, index) => (
                            <div
                              key={index}
                              data-studio-page-sheet={index + 1}
                              data-print-sheet-last={index === pageCount - 1 ? "true" : undefined}
                              className="absolute bg-transparent"
                              style={{
                                top: projection?facingSlot(index,projection).y:index * (natural.heightPx + PAGE_STACK_GAP_PX),
                                left: projection?facingSlot(index,projection).x:0,
                                width: facing?natural.widthPx:Math.ceil(natural.widthPx) + 1,
                                height: natural.heightPx,
                                borderRadius: 0,
                                border: "1px solid #000000",
                                boxShadow: facing?undefined:"-3px 0 0 #404040, -3px 3px 0 #404040, 0 3px 0 #404040",
                              }}
                            />
                          ))}
                        </div>
                        {Array.from({ length: pageCount }, (_, index) => (
                          <div
                            key={`paper-${index}`}
                            className="pointer-events-none absolute z-0 bg-white"
                            data-studio-page-paper={index + 1}
                            style={{
                              top: projection?facingSlot(index,projection).y:index * (natural.heightPx + PAGE_STACK_GAP_PX),
                              left: projection?facingSlot(index,projection).x:0,
                              width: facing?natural.widthPx:Math.ceil(natural.widthPx) + 1,
                              height: natural.heightPx,
                            }}
                            aria-hidden
                          />
                        ))}
                        {projection?<FacingPasteboard geometry={projection} zoom={zoomFactor} firstPage={documentSettings.page.firstPageNumber??1}/>:null}
                        <MarginGuides zoom={zoomFactor} projection={projection}
                          pageCount={pageCount}
                          pageWidthPx={natural.widthPx}
                          pageHeightPx={natural.heightPx}
                          gapPx={PAGE_STACK_GAP_PX}
                          margins={printMargins}
                        />
                        {columnCount > 1
                          ? Array.from({ length: pageCount }, (_, page) => {
                              const left = mmToPx(printMargins.leftMm);
                              const right = mmToPx(printMargins.rightMm);
                              const top = mmToPx(printMargins.topMm);
                              const bottom = mmToPx(printMargins.bottomMm);
                              const gutter = mmToPx(Math.max(0, columnGutterMm));
                              const content = Math.max(0, natural.widthPx - left - right);
                              const count = Math.max(2, Math.min(4, Math.floor(columnCount)));
                              const width = (content - gutter * (count - 1)) / count;
                              const origin = page * (natural.heightPx + PAGE_STACK_GAP_PX);
                              return (
                                <div key={`cols-${page}`} className="studio-no-print pointer-events-none absolute z-[4]" data-studio-columns={count} aria-hidden>
                                  {Array.from({ length: count - 1 }, (_, index) => {
                                    const x = left + (index + 1) * width + index * gutter + gutter / 2;
                                    return (
                                      <div
                                        key={index}
                                        data-studio-column-guide={index + 1}
                                        className="absolute"
                                        style={{
                                          left: x,
                                          top: origin + top,
                                          height: Math.max(0, natural.heightPx - top - bottom),
                                          width: 0,
                                          borderLeft: "1px dashed #8a9096",
                                        }}
                                      />
                                    );
                                  })}
                                </div>
                              );
                            })
                          : null}
                      </>
                    )}
                    <div
                      className="relative z-[1] cursor-text"
                      data-studio-selection-host
                      style={
                        isPages
                          ? { width: "100%", minHeight: stackHeight, cursor: tool === "hand" ? "grab" : tool === "select" ? "default" : "text" }
                          : { width: "100%", minHeight: "60vh" }
                      }
                      dir={dir}
                      onClick={(event) => {
                        if (tool !== "text") return;
                        onWrapperClick(event);
                      }}
                      role="textbox"
                      aria-label={isUr ? "دستاویز ایڈیٹر" : "Document editor"}
                    >
                      <div className={!isPages && !frames.length ? "px-5 py-6 sm:px-8 sm:py-8" : undefined}>
                        <EditorContent
                          editor={editor}
                          className={`qalam-editor-content focus:outline-none ${isPages ? "qalam-doc-page qalam-view-pages" : "qalam-view-pageless"} ${
                            dir === "rtl" ? "font-nastaliq" : ""
                          }`}
                          style={typeVars}
                        />
                        {isPages && !editingMaster ? (
                          <StudioMasterOverlay
                            masterPages={masterPages}
                            masterStories={masterStories}
                            pageOverrides={pageOverrides}
                            doubleSided={doubleSided}
                            pageCount={pageCount}
                            pageWidthPx={natural.widthPx}
                            pageHeightPx={natural.heightPx}
                            gapPx={PAGE_STACK_GAP_PX}
                            firstPageNumber={documentSettings.page.firstPageNumber ?? 1}
                            projection={projection}
                            zoom={zoomFactor}
                            tool={tool}
                            keyboardLayout={keyboardLayout}
                            zIndexByMasterKey={unifiedZ.masterZIndex}
                            selectedMasterInstance={selectedMasterInstance}
                            onSelectMasterInstance={onSelectMasterInstance}
                            onUpdateMasterOverride={onUpdateMasterOverride}
                            onMasterContextMenu={onMasterContextMenu}
                            onMasterBoxStoryTextChange={onMasterBoxStoryTextChange}
                          />
                        ) : null}
                        <StudioObjectLayer zoom={zoomFactor} projection={projection} runAroundComposition={documentSettings.runAround}
                          layerRef={objectLayerRef}
                          onGestureBegin={onObjectGestureBegin}
                          onGestureEnd={onObjectGestureEnd}
                          frameHistoryBridge={frameHistoryBridge}
                          editor={editor} keyboardLayout={keyboardLayout}
                          tool={tool}
                          frames={frames}
                          typography={documentSettings.typography}
                          onFramesChange={onFramesChange ?? (() => undefined)}
                          onToolAction={chooseTool}
                          selectedIds={selectedFrameIds}
                          onSelectedChange={(ids) => {
                            if (ids.length > 0) onSelectMasterInstance?.(null);
                            onSelectedFramesChange?.(ids);
                          }}
                          onDoubleClickFrame={onDoubleClickFrame}
                          pictureBoxDefaults={pictureBoxDefaults}
                          zIndexByFrameId={unifiedZ.normalZIndex}
                          unifiedStacking={hasActiveMasterFrames}
                          pageCount={pageCount}
                          pageWidthPx={natural.widthPx}
                          pageHeightPx={natural.heightPx}
                          gapPx={PAGE_STACK_GAP_PX}
                          marginTopPx={geometry.marginTopPx}
                          marginRightPx={geometry.marginRightPx}
                        />
                      </div>
                    </div>
                  </div>
                </div>
                {editingMaster && isPages ? (() => {
                  const masterSpreadExtent = isMasterDoubleSpread
                    ? masterFacingExtent({ width: natural.widthPx, height: natural.heightPx })
                    : { width: natural.widthPx, height: natural.heightPx };
                  const masterVisualW = masterSpreadExtent.width * zoomFactor;
                  const masterVisualH = masterSpreadExtent.height * zoomFactor;
                  const masterCombinedFrames: StudioFrame[] = isMasterDoubleSpread
                    ? [
                        ...(isMasterSideDeleted(masterPages, "left") ? [] : masterPages.left.frames.map((f) => ({ ...f, page: 1 }))),
                        ...(isMasterSideDeleted(masterPages, "right") ? [] : masterPages.right.frames.map((f) => ({ ...f, page: 2 }))),
                      ]
                    : isMasterSideDeleted(masterPages, activeSingleMasterSide)
                      ? []
                      : masterPages[activeSingleMasterSide].frames.map((f) => ({ ...f, page: 1 }));
                  const handleMasterLayerChange = (nextFrames: StudioFrame[], source?: "gesture" | "sync") => {
                    if (!onMasterFramesChange) return;
                    if (isMasterDoubleSpread) {
                      const nextLeft = nextFrames.filter((f) => f.page !== 2).map((f) => ({ ...f, page: 1 }) as MasterFrame);
                      const nextRight = nextFrames.filter((f) => f.page === 2).map((f) => ({ ...f, page: 1 }) as MasterFrame);
                      onMasterFramesChange("left", nextLeft, source);
                      onMasterFramesChange("right", nextRight, source);
                    } else {
                      onMasterFramesChange(activeSingleMasterSide, nextFrames.map((f) => ({ ...f, page: 1 }) as MasterFrame), source);
                    }
                  };
                  const visibleMasterSides: MasterPageSide[] = isMasterDoubleSpread
                    ? ["left", "right"]
                    : [activeSingleMasterSide];
                  return (
                    <div
                      data-studio-master-canvas="true"
                      data-studio-master-layout={isMasterDoubleSpread ? "double-facing" : doubleSided ? `double-single-${activeMasterSide}` : "single"}
                      className="absolute top-0 left-0 z-[20]"
                      style={{ width: masterVisualW, height: masterVisualH }}
                      onClick={(event) => {
                        // Object-only canvas: clicking blank Master surface never focuses the main story editor.
                        event.stopPropagation();
                      }}
                    >
                      <div
                        data-studio-master-zoom-surface="true"
                        style={{
                          width: masterSpreadExtent.width,
                          height: masterSpreadExtent.height,
                          transform: `scale(${zoomFactor})`,
                          transformOrigin: "top left",
                          position: "relative",
                        }}
                      >
                        {visibleMasterSides.map((side) => {
                          const slot = isMasterDoubleSpread
                            ? masterFacingSlot(side === "right" ? "right" : "left", { width: natural.widthPx, height: natural.heightPx })
                            : { x: 0, y: 0 };
                          const deleted = isMasterSideDeleted(masterPages, side);
                          return (
                            <div
                              key={side}
                              data-studio-master-sheet={side}
                              data-studio-master-deleted={deleted ? "true" : undefined}
                              className="absolute bg-white"
                              style={{
                                left: slot.x,
                                top: slot.y,
                                width: natural.widthPx,
                                height: natural.heightPx,
                                border: "1px solid #1A3A2A",
                                boxShadow: "-3px 0 0 #404040, -3px 3px 0 #404040, 0 3px 0 #404040",
                              }}
                            >
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute"
                                style={{
                                  left: mmToPx(printMargins.leftMm),
                                  right: mmToPx(printMargins.rightMm),
                                  top: mmToPx(printMargins.topMm),
                                  bottom: mmToPx(printMargins.bottomMm),
                                  border: "1px dashed #6b7280",
                                }}
                              />
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute bottom-1 right-2 text-[10px] font-medium text-[#1A3A2A]/60 select-none"
                              >
                                {side === "single"
                                  ? (isUr ? "ماسٹر صفحہ" : "Master Page")
                                  : side === "left"
                                    ? (isUr ? "بایاں ماسٹر (طاق)" : "Left Master (Odd)")
                                    : (isUr ? "دایاں ماسٹر (جفت)" : "Right Master (Even)")}
                              </div>
                              {deleted ? (
                                <div
                                  data-studio-master-deleted-notice={side}
                                  className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#f8fafc]/80 text-xs text-gray-600 select-none"
                                >
                                  {isUr
                                    ? "یہ ماسٹر صفحہ حذف کیا جا چکا ہے۔ نیا Object بنانے سے یہ دوبارہ فعال ہو جائے گا۔"
                                    : "This Master Page was deleted. Draw an object to recreate it."}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                        <StudioObjectLayer
                          masterMode
                          masterSpread={isMasterDoubleSpread}
                          zoom={zoomFactor}
                          editor={null}
                          keyboardLayout={keyboardLayout}
                          tool={tool}
                          frames={masterCombinedFrames}
                          typography={documentSettings.typography}
                          onFramesChange={handleMasterLayerChange}
                          onToolAction={chooseTool}
                          selectedIds={selectedMasterFrameIds}
                          onSelectedChange={onSelectedMasterFramesChange}
                          onDoubleClickFrame={onDoubleClickFrame}
                          pictureBoxDefaults={pictureBoxDefaults}
                          pageCount={isMasterDoubleSpread ? 2 : 1}
                          pageWidthPx={natural.widthPx}
                          pageHeightPx={natural.heightPx}
                          gapPx={PAGE_STACK_GAP_PX}
                          marginTopPx={geometry.marginTopPx}
                          marginRightPx={geometry.marginRightPx}
                        />
                      </div>
                    </div>
                  );
                })() : null}
              </div>
            </div>
          </div>
          {isPages ? <div className="shrink-0" style={{ width: INPAGE_VSCROLL_PX }} /> : null}
        </div>
        {isPages ? (
          <div
            data-studio-hscroll="true"
            className="studio-no-print flex shrink-0 items-center"
            style={{ height: INPAGE_HSCROLL_PX, background: "#f0f0f0", boxShadow: "inset 0 1px 0 #fff, inset 0 -1px 0 #696969" }}
          >
            <div className="flex h-full shrink-0 items-center gap-px px-px" data-studio-page-nav="true" data-latin-control="true" style={{ color: "#000", fontFamily: "QalamUITahoma, Tahoma, Arial, sans-serif", fontSize: 11 }}>
              <button
                type="button"
                data-studio-master-button="true"
                aria-pressed={Boolean(editingMaster)}
                aria-label={isUr ? "ماسٹر صفحات" : "Master pages"}
                title={isUr ? "ماسٹر پیج موڈ کھولیں / بند کریں" : "Toggle Master Page Mode"}
                onClick={() => onToggleMasterMode?.()}
                style={{
                  ...navButton,
                  width: 15,
                  fontWeight: editingMaster ? 700 : 400,
                  color: editingMaster ? "#fff" : "#000",
                  background: editingMaster ? "#1A3A2A" : "#f0f0f0",
                  boxShadow: editingMaster
                    ? "inset 1px 1px 0 #0d1f16, inset -1px -1px 0 #3f6d56"
                    : navButton.boxShadow,
                }}
              >
                M
              </button>
              <button
                type="button"
                aria-label={isUr ? "پچھلا صفحہ" : "Previous page"}
                disabled={editingMaster ? !masterNav.canStepPrev : false}
                style={{ ...navButton, color: editingMaster && !masterNav.canStepPrev ? "#808080" : "#000" }}
                onClick={() => {
                  if (editingMaster) {
                    if (masterNav.canStepPrev) onActiveMasterSideChange?.("left");
                    return;
                  }
                  stepPage(-1);
                }}
              >
                {"<"}
              </button>
              <span style={{ ...navField, width: 78 }} data-studio-page-label="true">
                {editingMaster
                  ? masterNav.label
                  : `${(documentSettings.page.firstPageNumber ?? 1) - 1 + (facing ? activePage : Math.min(pageCount, Math.max(1, Math.floor(scrollBox.top / Math.max(1, pageStride) + 0.35) + 1)))}/${(documentSettings.page.firstPageNumber ?? 1) - 1 + pageCount}`}
              </span>
              <button
                type="button"
                aria-label={isUr ? "اگلا صفحہ" : "Next page"}
                disabled={editingMaster ? !masterNav.canStepNext : false}
                style={{ ...navButton, color: editingMaster && !masterNav.canStepNext ? "#808080" : "#000" }}
                onClick={() => {
                  if (editingMaster) {
                    if (masterNav.canStepNext) onActiveMasterSideChange?.("right");
                    return;
                  }
                  stepPage(1);
                }}
              >
                {">"}
              </button>
              <select aria-label="Zoom" data-studio-zoom-control data-studio-zoom-label="true" value={zoom} onChange={event=>onZoomChange?.(parseStoredZoom(event.target.value))} style={{...navField,width:46,border:0,padding:0,appearance:"none",fontFamily:"QalamUITahoma, Tahoma, Arial, sans-serif",color:"#000"}}>
                {DOCUMENT_ZOOM_PRESETS.map(level=><option key={level} value={level}>{level}%</option>)}
                <option value="fit-width">Width</option><option value="fit-page">Page</option>
              </select>
              <span className="sr-only" data-studio-page-count={pageCount}>Pages {pageCount}</span>
            </div>
            <ClassicScrollbar viewport={scrollBox.cw} extent={scrollBox.sw} offset={scrollBox.left} onScroll={(value) => { if (scrollerRef.current) scrollerRef.current.scrollLeft = value; }} />
            <div className="shrink-0" style={{ width: INPAGE_VSCROLL_PX }} />
          </div>
        ) : null}
      </div>
      {isPages ? <div data-studio-vscroll="true" className="studio-no-print absolute right-0 top-0" style={{ width: INPAGE_VSCROLL_PX, bottom: INPAGE_HSCROLL_PX }}>
        <ClassicScrollbar vertical viewport={scrollBox.ch} extent={scrollBox.sh} offset={scrollBox.top} onScroll={(value) => { if (scrollerRef.current) scrollerRef.current.scrollTop = value; }} />
      </div> : null}
      <StudioFacingLayout editor={editor} geometry={projection??null} zoom={zoomFactor}/><StudioLineLayout editor={editor} /><StudioRunAround editor={editor} frames={frames} composition={documentSettings.runAround} />
      <StudioTextSelection editor={editor} zoom={zoomFactor} revision={viewMode} />
      <StudioTextEffects editor={editor} zoom={zoomFactor} revision={viewMode} />
      <style jsx global>{`
        .qalam-editor-content .ProseMirror {
          font-variant-ligatures: normal;
          font-feature-settings: normal;
          text-rendering: geometricPrecision;
        }
        .qalam-editor-content.qalam-doc-page .ProseMirror,
        .qalam-editor-content.qalam-view-pageless .ProseMirror {
          min-height: var(--qalam-page-min-height, 60vh);
          padding: 0.5rem;
          outline: none;
          text-align: start;
          font-size: var(--qalam-body-size, 1.05rem);
          line-height: var(--qalam-line-height, 1.85);
          color: #1a1a1a;
          background: transparent;
          display: flow-root;
          caret-color: transparent;
        }
        [data-studio-scroller]::-webkit-scrollbar { width: 0; height: 0; display: none; }
        .qalam-editor-content.qalam-view-pages .ProseMirror.qalam-pagination {
          padding: var(--qalam-margin-top) var(--qalam-margin-right) 0 var(--qalam-margin-left);
          min-height: var(--qalam-page-height);
          background: #fff;
          display: flow-root;
        }
        .qalam-editor-content .ProseMirror[dir="rtl"] {
          direction: rtl;
        }
        .qalam-editor-content .ProseMirror[dir="ltr"] {
          direction: ltr;
        }
        @media (min-width: 640px) {
          .qalam-editor-content.qalam-doc-page .ProseMirror,
          .qalam-editor-content.qalam-view-pageless .ProseMirror {
            padding: 0.75rem;
            font-size: var(--qalam-body-size, 1.1rem);
            line-height: var(--qalam-line-height, 1.9);
          }
          .qalam-editor-content.qalam-view-pages .ProseMirror.qalam-pagination {
            padding: var(--qalam-margin-top) var(--qalam-margin-right) 0 var(--qalam-margin-left);
          }
        }
        .qalam-editor-content [data-studio-latin-default],
        .qalam-editor-content [data-studio-latin-default] * {
          font-family: var(--qalam-ltr-font, Arial, sans-serif) !important;
        }
        .qalam-editor-content .ProseMirror p[dir="rtl"],
        .qalam-editor-content .ProseMirror h1[dir="rtl"],
        .qalam-editor-content .ProseMirror h2[dir="rtl"],
        .qalam-editor-content .ProseMirror h3[dir="rtl"],
        .qalam-editor-content .ProseMirror h4[dir="rtl"],
        .qalam-editor-content .ProseMirror p[dir="ltr"],
        .qalam-editor-content .ProseMirror h1[dir="ltr"],
        .qalam-editor-content .ProseMirror h2[dir="ltr"],
        .qalam-editor-content .ProseMirror h3[dir="ltr"],
        .qalam-editor-content .ProseMirror h4[dir="ltr"] {
          unicode-bidi: isolate;
          text-align: start;
          font-family: var(--qalam-rtl-font, "Mehr Nastaliq Web"), var(--qalam-ltr-font, Arial, sans-serif);
        }
        .qalam-editor-content .ProseMirror p[dir="rtl"],
        .qalam-editor-content .ProseMirror h1[dir="rtl"],
        .qalam-editor-content .ProseMirror h2[dir="rtl"],
        .qalam-editor-content .ProseMirror h3[dir="rtl"],
        .qalam-editor-content .ProseMirror h4[dir="rtl"] {
          direction: rtl;
        }
        .qalam-editor-content .ProseMirror p[dir="ltr"],
        .qalam-editor-content .ProseMirror h1[dir="ltr"],
        .qalam-editor-content .ProseMirror h2[dir="ltr"],
        .qalam-editor-content .ProseMirror h3[dir="ltr"],
        .qalam-editor-content .ProseMirror h4[dir="ltr"] {
          direction: ltr;
        }
        .qalam-editor-content .ProseMirror [data-text-align="justify-all"] {
          text-align: justify !important;
          text-align-last: justify !important;
          text-justify: inter-word;
        }
        .qalam-editor-content .ProseMirror [data-run-around-justify="true"] {
          text-justify: inter-word;
        }
        .qalam-editor-content [data-studio-arabic-run] {
          font-family: var(--qalam-rtl-font, "Mehr Nastaliq Web") !important;
        }
        .qalam-editor-content .ProseMirror p:not([dir]),
        .qalam-editor-content .ProseMirror h1:not([dir]),
        .qalam-editor-content .ProseMirror h2:not([dir]),
        .qalam-editor-content .ProseMirror h3:not([dir]),
        .qalam-editor-content .ProseMirror h4:not([dir]) {
          unicode-bidi: plaintext;
          text-align: start;
        }
        ${BLOCK_STYLE_EDITOR_CSS}
        /* Inline font marks paint ink without enlarging the paragraph's point grid. */
        .qalam-editor-content .ProseMirror :is(p,h1,h2,h3,h4,h5,h6) span { line-height: 0; }
        @media screen {
          .qalam-editor-content .ProseMirror[data-studio-effects-painted] { position: relative; z-index: 2; background: transparent !important; }
          .qalam-editor-content .ProseMirror[data-studio-effects-painted] [data-text-effect="box"] { border: 0 !important; padding: 0 !important; }
          .qalam-editor-content .ProseMirror[data-studio-effects-painted] [data-text-effect="overline"] { text-decoration: none !important; }
          .qalam-editor-content .ProseMirror[data-studio-effects-painted] [data-text-effect="pattern"] { background: transparent !important; }
          .qalam-editor-content .ProseMirror[data-studio-effects-painted] [data-text-effect="reverse"] { background: transparent !important; color: #fff !important; }
        }
        .qalam-editor-content p {
          margin-block-start: var(--qalam-paragraph-before, 0);
          margin-block-end: var(--qalam-paragraph-after, 0.55rem);
          text-indent: var(--qalam-first-line-indent, 0);
          line-height: inherit;
        }
        .qalam-editor-content p:lang(en) {
          line-height: inherit;
        }
        .qalam-editor-content h1 {
          font-weight: 700;
          margin: 1rem 0 0.55rem;
          line-height: 1.5;
        }
        .qalam-editor-content h2 {
          font-weight: 700;
          margin: 0.85rem 0 0.45rem;
          line-height: 1.5;
        }
        .qalam-editor-content h3 {
          font-weight: 700;
          margin: 0.7rem 0 0.4rem;
          line-height: 1.5;
        }
        .qalam-editor-content h4 {
          font-weight: 700;
          margin: 0.6rem 0 0.35rem;
          line-height: 1.5;
        }
        .qalam-editor-content ul {
          list-style: disc;
          padding-inline-start: 1.5rem;
          margin: 0.35rem 0;
        }
        .qalam-editor-content ol {
          list-style: decimal;
          padding-inline-start: 1.5rem;
          margin: 0.35rem 0;
        }
        .qalam-editor-content li {
          margin: 0.15rem 0;
          unicode-bidi: plaintext;
          text-align: start;
        }
        .qalam-editor-content blockquote {
          --qalam-quote-border: #d97706;
          border-inline-start: 3px solid var(--qalam-quote-border);
          padding-inline-start: 1rem;
          color: #57534e;
          font-style: italic;
          margin: 0.5rem 0;
          unicode-bidi: plaintext;
          text-align: start;
        }
        .qalam-editor-content a {
          color: #b45309;
          text-decoration: underline;
        }
        /* Table direction is independent of the auto-detected direction of cell text. */
        .qalam-editor-content .ProseMirror table.qalam-document-table:not([dir]):has(tr:first-child > :first-child p[dir="rtl"]) { direction: rtl; }
        .qalam-editor-content .ProseMirror table.qalam-document-table:not([dir]):has(tr:first-child > :first-child p[dir="ltr"]) { direction: ltr; }
        .qalam-editor-content .ProseMirror table.qalam-document-table {
          width: 100%;
          max-width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
          margin: 0.75rem 0;
          overflow-wrap: anywhere;
          direction: inherit;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table[dir="rtl"] { direction: rtl; }
        .qalam-editor-content .ProseMirror table.qalam-document-table[dir="ltr"] { direction: ltr; }
        /* Tall tables must participate in the normal block flow. Native
           display:table is an indivisible float-exclusion box; every
           pagination breaker otherwise pushes it beneath the previous
           breaker, growing pages until the 80-page safety cap. Break the
           large table into normal rows while retaining its cell DOM/JSON. */
        .qalam-editor-content .ProseMirror.qalam-pagination table.qalam-document-table:has(tr:nth-child(18)) {
          display: block;
          border-collapse: separate;
          border-spacing: 0;
        }
        .qalam-editor-content .ProseMirror.qalam-pagination table.qalam-document-table:has(tr:nth-child(18)) tbody {
          display: block;
        }
        .qalam-editor-content .ProseMirror.qalam-pagination table.qalam-document-table:has(tr:nth-child(18)) tr {
          display: flex;
          align-items: center;
          width: 100%;
          break-inside: avoid;
        }
        .qalam-editor-content .ProseMirror.qalam-pagination table.qalam-document-table:has(tr:nth-child(18)) tr > :is(td,th) {
          flex: 1 1 0;
          box-sizing: border-box;
          min-width: 0;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table th,
        .qalam-editor-content .ProseMirror table.qalam-document-table td {
          min-width: 4rem;
          border: 1px solid #95a89a;
          padding: 2px 4px !important;
          vertical-align: ${TABLE_CELL_VERTICAL_ALIGNMENT};
          text-align: start;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table th {
          background: #eaf2eb;
          color: #1a3a2a;
          font-weight: 700;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table p {
          margin-block-start: 0 !important;
          margin-block-end: 0 !important;
          padding-block-start: var(--qalam-space-before, 0);
          padding-block-end: var(--qalam-space-after, 0);
          /* Story-level first-line indentation must not reach a cell.
             Explicit paragraph indentation is still respected inline. */
          text-indent: 0;
        }
        /* Cell text runs honour the paragraph's selected leading, but a
           larger inline font still grows the line via 1em. */
        .qalam-editor-content .ProseMirror table.qalam-document-table :is(td,th) p span {
          line-height: max(1em, 1lh);
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table :is(td,th) p span[style*="font-size"]:not([data-studio-latin-run]):not([data-studio-typographic-latin]) {
          line-height: max(1em, 1lh);
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table :is(td,th) p span[data-studio-preserved-space] {
          line-height: 0;
        }
        .qalam-editor-content .ProseMirror[data-table-resize-hover],
        .qalam-editor-content .ProseMirror[data-table-resize-hover] *,
        .qalam-editor-content .ProseMirror table.qalam-document-table[data-table-resize-hover],
        .qalam-editor-content .ProseMirror table.qalam-document-table[data-table-resize-hover] * {
          cursor: col-resize !important;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table .selectedCell {
          position: relative;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table .selectedCell::after {
          content: "";
          position: absolute;
          inset: 0;
          pointer-events: none;
          z-index: 3;
          background: rgba(30, 99, 185, 0.29) !important;
          outline: 0;
        }
        .qalam-editor-content .ProseMirror table.qalam-document-table .qalam-row-selected {
          background: rgba(30, 99, 185, 0.29) !important;
        }
        .qalam-editor-content .ProseMirror img.qalam-document-image {
          display: block;
          max-width: 100%;
          height: auto;
          border-radius: 0.375rem;
          border: 1px solid rgba(26,58,42,.18);
        }
        .qalam-editor-content .ProseMirror img.qalam-document-image[data-alignment="left"] { margin: .75rem auto .75rem 0; }
        .qalam-editor-content .ProseMirror img.qalam-document-image[data-alignment="center"] { margin: .75rem auto; }
        .qalam-editor-content .ProseMirror img.qalam-document-image[data-alignment="right"] { margin: .75rem 0 .75rem auto; }
        .qalam-editor-content .ProseMirror img.qalam-document-image[data-wrap-mode="wrap"][data-alignment="left"],
        .qalam-editor-content .ProseMirror img.qalam-document-image[data-wrap-mode="wrap"][data-alignment="right"] {
          margin: 0;
        }
        .qalam-editor-content .ProseMirror [data-resize-container] {
          width: 100%;
          max-width: 100%;
          margin-block: .75rem;
        }
        .qalam-editor-content .ProseMirror [data-resize-container]:has(img[data-alignment="left"]) { justify-content: left; }
        .qalam-editor-content .ProseMirror [data-resize-container]:has(img[data-alignment="center"]) { justify-content: center; }
        .qalam-editor-content .ProseMirror [data-resize-container]:has(img[data-alignment="right"]) { justify-content: right; }
        /* Pageless: physical floats wrap following in-flow blocks. Pages mode
           cannot float the image itself — Qalam pagination already uses
           source-order floats, and a later float cannot sit above them —
           so the following paragraph is pulled up over the in-flow image
           and a view-only spacer float reserves the image's column. */
        .qalam-editor-content .ProseMirror:not(.qalam-pagination) [data-resize-container][data-image-float="left"],
        .qalam-editor-content .ProseMirror:not(.qalam-pagination) [data-resize-container]:has(img[data-wrap-mode="wrap"][data-alignment="left"]) {
          float: left;
          width: fit-content;
          max-width: calc(100% - 1.25rem);
          margin: 0.25rem 1rem 0.75rem 0;
        }
        .qalam-editor-content .ProseMirror:not(.qalam-pagination) [data-resize-container][data-image-float="right"],
        .qalam-editor-content .ProseMirror:not(.qalam-pagination) [data-resize-container]:has(img[data-wrap-mode="wrap"][data-alignment="right"]) {
          float: right;
          width: fit-content;
          max-width: calc(100% - 1.25rem);
          margin: 0.25rem 0 0.75rem 1rem;
        }
        .qalam-editor-content .ProseMirror.qalam-pagination [data-resize-container][data-image-float="left"],
        .qalam-editor-content .ProseMirror.qalam-pagination [data-resize-container]:has(img[data-wrap-mode="wrap"][data-alignment="left"]) {
          width: fit-content;
          max-width: calc(100% - 1.25rem);
          margin: 0.25rem auto 0 0;
          position: relative;
          z-index: 1;
        }
        .qalam-editor-content .ProseMirror.qalam-pagination [data-resize-container][data-image-float="right"],
        .qalam-editor-content .ProseMirror.qalam-pagination [data-resize-container]:has(img[data-wrap-mode="wrap"][data-alignment="right"]) {
          width: fit-content;
          max-width: calc(100% - 1.25rem);
          margin: 0.25rem 0 0 auto;
          position: relative;
          z-index: 1;
        }
        .qalam-editor-content .ProseMirror p.qalam-image-wrap-beside {
          display: flow-root;
          margin-top: calc(-1 * var(--qalam-wrap-h, 0px));
        }
        .qalam-editor-content .ProseMirror [data-image-wrap-spacer="left"] { float: left; }
        .qalam-editor-content .ProseMirror [data-image-wrap-spacer="right"] { float: right; }
        .qalam-editor-content .ProseMirror h1,
        .qalam-editor-content .ProseMirror h2,
        .qalam-editor-content .ProseMirror h3,
        .qalam-editor-content .ProseMirror h4,
        .qalam-editor-content .ProseMirror h5,
        .qalam-editor-content .ProseMirror h6,
        .qalam-editor-content .ProseMirror table,
        .qalam-editor-content .ProseMirror hr,
        .qalam-editor-content .ProseMirror blockquote {
          clear: both;
        }
        /* Page breakers are floats. Clearing them moves a heading below ALL
           generated sheets and causes self-feeding page-count growth. */
        .qalam-editor-content .ProseMirror.qalam-pagination :is(h1,h2,h3,h4,h5,h6,blockquote,table,hr) { clear: none; }
        .qalam-editor-content .ProseMirror [data-resize-container].ProseMirror-selectednode [data-resize-wrapper] {
          outline: 2px solid #B8935A;
          outline-offset: 3px;
          border-radius: .5rem;
        }
        .qalam-editor-content .ProseMirror [data-resize-handle] {
          width: .75rem;
          height: .75rem;
          margin: -.375rem;
          border: 2px solid #fff;
          border-radius: 9999px;
          background: #1A3A2A;
          box-shadow: 0 1px 4px rgba(26,58,42,.35);
          opacity: 0;
          transition: opacity .15s ease;
          cursor: nwse-resize;
        }
        .qalam-editor-content .ProseMirror [data-resize-container].ProseMirror-selectednode [data-resize-handle],
        .qalam-editor-content .ProseMirror [data-resize-container]:hover [data-resize-handle] { opacity: 1; }
        .qalam-editor-content .ProseMirror [data-document-page-break="true"],
        .qalam-editor-content .ProseMirror [data-document-section-break="true"] {
          box-sizing: border-box;
          display: flex;
          align-items: center;
          justify-content: center;
          min-height: 1.75rem;
          margin: .75rem 0;
          border-block: 1px dashed rgba(26,58,42,.38);
          color: #52705c;
          background: rgba(234,242,235,.6);
          font-family: Inter, system-ui, sans-serif;
          font-size: .7rem;
          font-weight: 700;
          letter-spacing: .04em;
          text-transform: uppercase;
          user-select: none;
        }
        .qalam-editor-content .ProseMirror [data-document-section-break="true"] {
          border-color: rgba(184,147,90,.55);
          color: #876a3f;
          background: rgba(251,246,236,.78);
        }
        .qalam-editor-content .ProseMirror [data-document-page-break="true"].ProseMirror-selectednode,
        .qalam-editor-content .ProseMirror [data-document-section-break="true"].ProseMirror-selectednode {
          outline: 2px solid #B8935A;
          outline-offset: 2px;
        }
      `}</style>
      <style jsx global>{`
        ${documentPrintCss(pageLayout.widthMm, pageLayout.heightMm, printMargins.topMm, printMargins.bottomMm)}
      `}</style>
    </div>
  );
}
