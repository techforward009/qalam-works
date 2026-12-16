import {withCanonicalPages,requestCanonicalFrame} from "../utils/facingPages";
/**
 * Qalam-owned Pages-mode pagination.
 *
 * VIEW-ONLY: decorations never write page nodes, hard breaks, or pagination
 * metadata into persisted document JSON.
 *
 * Mechanics ported (not the package) from RomikMakavana/tiptap-pagination-plus
 * v3.0.6 (MIT): a pos-0 decoration widget whose floated page/breaker elements
 * interrupt inline flow so one paragraph can span sheets. Qalam differences:
 * canonical pageLayout.ts geometry, logical start/end via resolvePhysicalMargins,
 * 12px gutter only (no header/footer chrome), unscaled offset measurements,
 * pointer-events:none on breakers, no hostile table CSS, empty meta
 * transactions with addToHistory:false.
 *
 * Copyright (c) Romik Makavana for the original float/widget approach.
 * See docs/THIRD-PARTY-NOTICES.md.
 */
import { createEmptyLineStrutPlugin } from "./EmptyLineStruts";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  layoutNaturalSizePx,
  mmToPx,
  resolvePhysicalMargins,
  type ResolvedPageLayout,
} from "../utils/pageLayout";
import { PAGE_STACK_GAP_PX } from "../utils/documentView";

export const QALAM_PAGINATION_PLUGIN = "qalamPagination";
export const QALAM_PAGINATION_GEOMETRY_META = "qalamPaginationGeometry";
export const QALAM_PAGINATION_COUNT_META = "qalamPaginationPageCount";
export const QALAM_PAGINATION_REMEASURE_META = "qalamPaginationRemeasure";
export const QALAM_PAGINATION_ATTR = "data-qalam-pagination";
export const QALAM_PAGINATION_CLASS = "qalam-pagination";
export const QALAM_PAGE_UNIT_ATTR = "data-studio-page-sheet";
export const QALAM_CANVAS_COLOR = "#FFFFFF";
export const qalamPaginationKey = new PluginKey<QalamPaginationPluginState>(QALAM_PAGINATION_PLUGIN);

export type QalamPaginationGeometry = {
  enabled: boolean;
  pageWidthPx: number;
  pageHeightPx: number;
  marginTopPx: number;
  marginBottomPx: number;
  marginLeftPx: number;
  marginRightPx: number;
  gapPx: number;
  canvasColor: string;
  /** Blank sheets to keep even when the text has not filled them yet. */
  minimumPages: number;
};

export type QalamPaginationPluginState = {
  geometry: QalamPaginationGeometry;
  pageCount: number;
  decorations: DecorationSet;
  oversized: number[];
  remeasureTick: number;
};

const DISABLED: QalamPaginationGeometry = {
  enabled: false,
  pageWidthPx: 0,
  pageHeightPx: 0,
  marginTopPx: 0,
  marginBottomPx: 0,
  marginLeftPx: 0,
  marginRightPx: 0,
  gapPx: PAGE_STACK_GAP_PX,
  canvasColor: QALAM_CANVAS_COLOR,
  minimumPages: 1,
};

const STYLE_ATTR = "data-qalam-pagination-style";

export function contentAreaHeightPx(geometry: Pick<QalamPaginationGeometry, "pageHeightPx" | "marginTopPx" | "marginBottomPx">): number {
  return Math.max(1, geometry.pageHeightPx - geometry.marginTopPx - geometry.marginBottomPx);
}

export function pageStackHeightPx(pageCount: number, pageHeightPx: number, gapPx: number): number {
  const n = Math.max(1, Math.floor(pageCount) || 1);
  return n * pageHeightPx + Math.max(0, n - 1) * Math.max(0, gapPx);
}

export function extraPagesFromOverflow(overflowPx: number, contentAreaPx: number): number {
  if (!(overflowPx > 0) || !(contentAreaPx > 0)) return 0;
  return Math.ceil(overflowPx / contentAreaPx);
}

export function effectiveMinimumPageCount(
  minimumPages: number,
  frames: readonly { page: number }[] = [],
): number {
  let floor = Math.max(1, Math.floor(Number.isFinite(minimumPages) ? minimumPages : 1) || 1);
  for (const frame of frames) {
    if (Number.isInteger(frame.page) && frame.page > floor) floor = frame.page;
  }
  return Math.min(MAX_PAGES, floor);
}

export function paginationGeometryFromLayout(
  layout: ResolvedPageLayout,
  dir: "rtl" | "ltr",
  enabled: boolean,
  minimumPages = 1,
): QalamPaginationGeometry {
  const physical = resolvePhysicalMargins(layout.margins, dir);
  const size = layoutNaturalSizePx(layout);
  const pages = Math.max(1, Math.min(80, Math.floor(minimumPages) || 1));
  return {
    enabled,
    pageWidthPx: size.widthPx,
    pageHeightPx: size.heightPx,
    marginTopPx: mmToPx(physical.topMm),
    marginBottomPx: mmToPx(physical.bottomMm),
    marginLeftPx: mmToPx(physical.leftMm),
    marginRightPx: mmToPx(physical.rightMm),
    gapPx: PAGE_STACK_GAP_PX,
    canvasColor: QALAM_CANVAS_COLOR,
    minimumPages: pages,
  };
}

export function getQalamPaginationState(editor: { state: { plugins: readonly unknown[] } } | null | undefined): QalamPaginationPluginState | undefined {
  if (!editor) return undefined;
  return qalamPaginationKey.getState((editor as { state: Parameters<typeof qalamPaginationKey.getState>[0] }).state);
}

export function applyQalamPagination(
  editor: { view: EditorView } | null | undefined,
  geometry: QalamPaginationGeometry,
): void {
  if (!editor?.view || editor.view.isDestroyed) return;
  const tr = editor.view.state.tr
    .setMeta(QALAM_PAGINATION_GEOMETRY_META, geometry)
    .setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}

export function requestQalamPaginationRemeasure(
  editor: { view: EditorView } | null | undefined,
): void {
  if (!editor?.view || editor.view.isDestroyed) return;
  const tr = editor.view.state.tr
    .setMeta(QALAM_PAGINATION_REMEASURE_META, true)
    .setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}

function ensurePaginationCss(): void {
  if (typeof document === "undefined") return;
  if (document.head.querySelector(`style[${STYLE_ATTR}]`)) return;
  const style = document.createElement("style");
  style.setAttribute(STYLE_ATTR, "true");
  style.textContent = paginationCss();
  document.head.appendChild(style);
}

export function paginationCss(): string {
  return `
.ProseMirror.${QALAM_PAGINATION_CLASS} {
  box-sizing: border-box;
  width: var(--qalam-page-width);
  min-height: var(--qalam-page-height);
  padding-top: var(--qalam-margin-top);
  padding-bottom: 0;
  padding-left: var(--qalam-margin-left);
  padding-right: var(--qalam-margin-right);
  background: #fff;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  outline: none;
}
.ProseMirror.${QALAM_PAGINATION_CLASS} :is(p,h1,h2,h3,h4,h5,h6):has(> br:first-child)::before {
  content: "";
  display: inline-block;
  width: 1px;
  height: 0;
}
.ProseMirror.${QALAM_PAGINATION_CLASS} [data-studio-empty-line-strut] { display: inline-block !important; }
.ProseMirror.${QALAM_PAGINATION_CLASS} [data-studio-oversized-line] {
  line-height: var(--qalam-content-height) !important;
  max-height: var(--qalam-content-height);
  margin-block: 0 !important;
  overflow: hidden;
  clear: none;
}
.${QALAM_PAGINATION_CLASS}-pages {
  pointer-events: none;
  user-select: none;
}
.${QALAM_PAGINATION_CLASS}-unit {
  pointer-events: none;
  user-select: none;
}
.${QALAM_PAGINATION_CLASS}-page {
  float: left;
  clear: both;
  width: 0;
  height: 0;
  margin: 0;
  margin-top: var(--qalam-content-height);
  padding: 0;
  border: 0;
  pointer-events: none;
  user-select: none;
}
.${QALAM_PAGINATION_CLASS}-breaker {
  float: left;
  clear: both;
  position: relative;
  z-index: 2;
  box-sizing: border-box;
  width: calc(100% + var(--qalam-margin-left) + var(--qalam-margin-right));
  margin-left: calc(-1 * var(--qalam-margin-left));
  margin-right: calc(-1 * var(--qalam-margin-right));
  pointer-events: none !important;
  user-select: none;
}
.${QALAM_PAGINATION_CLASS}-sheet-end,
.${QALAM_PAGINATION_CLASS}-sheet-start {
  width: 100%;
  background: #fff;
  pointer-events: none;
  user-select: none;
}
.${QALAM_PAGINATION_CLASS}-sheet-end {
  height: var(--qalam-margin-bottom);
  border: 0;
}
.${QALAM_PAGINATION_CLASS}-sheet-start {
  height: var(--qalam-margin-top);
  border: 0;
}
.${QALAM_PAGINATION_CLASS}-gutter {
  height: var(--qalam-page-gap);
  width: 100%;
  background: var(--qalam-canvas, ${QALAM_CANVAS_COLOR});
  pointer-events: none !important;
  user-select: none;
  box-shadow: none;
}
.${QALAM_PAGINATION_CLASS}-unit[data-last="true"] .${QALAM_PAGINATION_CLASS}-gutter,
.${QALAM_PAGINATION_CLASS}-unit[data-last="true"] .${QALAM_PAGINATION_CLASS}-sheet-start {
  display: none;
}
`.trim();
}

export function applyPaginationCssVars(dom: HTMLElement, geometry: QalamPaginationGeometry, pageCount: number): void {
  const content = contentAreaHeightPx(geometry);
  dom.style.setProperty("--qalam-page-width", `${geometry.pageWidthPx}px`);
  dom.style.setProperty("--qalam-page-height", `${geometry.pageHeightPx}px`);
  dom.style.setProperty("--qalam-margin-top", `${geometry.marginTopPx}px`);
  dom.style.setProperty("--qalam-margin-bottom", `${geometry.marginBottomPx}px`);
  dom.style.setProperty("--qalam-margin-left", `${geometry.marginLeftPx}px`);
  dom.style.setProperty("--qalam-margin-right", `${geometry.marginRightPx}px`);
  dom.style.setProperty("--qalam-page-gap", `${geometry.gapPx}px`);
  dom.style.setProperty("--qalam-content-height", `${content}px`);
  dom.style.setProperty("--qalam-canvas", geometry.canvasColor);
  dom.style.minHeight = `${pageStackHeightPx(pageCount, geometry.pageHeightPx, geometry.gapPx)}px`;
  if (geometry.enabled && geometry.pageWidthPx > 0) {
    dom.style.width = `${geometry.pageWidthPx}px`;
    dom.style.boxSizing = "border-box";
  }
}

function clearPaginationDom(dom: HTMLElement): void {
  dom.classList.remove(QALAM_PAGINATION_CLASS);
  [
    "--qalam-page-width",
    "--qalam-page-height",
    "--qalam-margin-top",
    "--qalam-margin-bottom",
    "--qalam-margin-left",
    "--qalam-margin-right",
    "--qalam-page-gap",
    "--qalam-content-height",
    "--qalam-canvas",
  ].forEach((name) => dom.style.removeProperty(name));
  dom.style.removeProperty("min-height");
  dom.style.removeProperty("width");
}

function el(tag: string, className: string, attrs?: Record<string, string>): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("contenteditable", "false");
  node.style.pointerEvents = "none";
  node.style.userSelect = "none";
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  }
  return node;
}

export function buildPaginationWidget(pageCount: number): HTMLElement {
  const count = Math.max(1, pageCount);
  const root = el("div", `${QALAM_PAGINATION_CLASS}-pages`, { [QALAM_PAGINATION_ATTR]: "true" });
  root.style.pointerEvents = "none";
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    const unit = el("div", `${QALAM_PAGINATION_CLASS}-unit`, {
      [QALAM_PAGE_UNIT_ATTR]: String(i + 1),
      "data-last": last ? "true" : "false",
    });
    if (last) unit.setAttribute("data-print-sheet-last", "true");
    const page = el("div", `${QALAM_PAGINATION_CLASS}-page`);
    if (i === 0) page.setAttribute("data-first", "true");
    const breaker = el("div", `${QALAM_PAGINATION_CLASS}-breaker`);
    breaker.append(
      el("div", `${QALAM_PAGINATION_CLASS}-sheet-end`),
      el("div", `${QALAM_PAGINATION_CLASS}-gutter`),
      el("div", `${QALAM_PAGINATION_CLASS}-sheet-start`),
    );
    unit.append(page, breaker);
    root.append(unit);
  }
  return root;
}

function decorationSet(doc: EditorView["state"]["doc"], pageCount: number, oversized:number[]=[]): DecorationSet {
  const count = Math.max(1, pageCount);
  return DecorationSet.create(doc, [
    ...oversized.flatMap(pos=>{const node=doc.nodeAt(pos);return node?[Decoration.node(pos,pos+node.nodeSize,{"data-studio-oversized-line":"true"})]:[];}),
    Decoration.widget(0, () => buildPaginationWidget(count), {
      side: -1,
      ignoreSelection: true,
      key: `qalam-pagination-pages-${count}`,
    }),
  ]);
}

function offsetTopIn(el: HTMLElement, ancestor: HTMLElement): number | null {
  let top = 0;
  let node: HTMLElement | null = el;
  let hops = 0;
  while (node && hops < 24) {
    if (node === ancestor) return top;
    top += node.offsetTop;
    const parent = node.offsetParent as HTMLElement | null;
    if (!parent || parent === node) break;
    node = parent;
    hops += 1;
  }
  return node === ancestor ? top : top;
}

function lastContentBottom(dom: HTMLElement): number {
  let bottom = 0;
  for (const child of Array.from(dom.children) as HTMLElement[]) {
    if (child.hasAttribute(QALAM_PAGINATION_ATTR) || child.classList.contains(`${QALAM_PAGINATION_CLASS}-pages`)) continue;
    const y = child.offsetTop + child.offsetHeight;
    if (y > bottom) bottom = y;
  }
  return bottom;
}

const MAX_PAGES = 80;

/** Bound feedback-driven growth by actual block heights and explicit breaks.
 * An oversized, indivisible line belongs on one sheet, not dozens of blanks. */
export function automaticPageLimit(dom: HTMLElement, geometry: QalamPaginationGeometry): number {
  const blocks = Array.from(dom.children).filter(child=>!child.hasAttribute(QALAM_PAGINATION_ATTR)) as HTMLElement[];
  const height = blocks.reduce((sum,block)=>sum+block.offsetHeight,0);
  const breaks = dom.querySelectorAll('[data-document-page-break],[data-document-section-break]').length;
  return Math.min(MAX_PAGES, Math.max(geometry.minimumPages,1) + breaks + Math.ceil(height/contentAreaHeightPx(geometry)));
}
const warnedPageLimits = new WeakSet<HTMLElement>();
export function guardAutomaticPageCount(dom:HTMLElement, geometry:QalamPaginationGeometry, current:number, requested:number):number {
  const limit=Math.min(automaticPageLimit(dom,geometry),Math.max(geometry.minimumPages,1,current+8));
  if(requested>limit && !warnedPageLimits.has(dom)){
    warnedPageLimits.add(dom);console.warn('Qalam Page: automatic pagination growth capped', {requested,limit});
  }
  return Math.min(requested,limit);
}

/**
 * Measure overflow using offsetTop/offsetHeight (unscaled), never
 * transform-affected getBoundingClientRect.
 */
export function measureUnscaledPageCount(dom: HTMLElement, geometry: QalamPaginationGeometry, _currentCount: number): number {
 return withCanonicalPages(dom,()=>measureLinearPageCount(dom,geometry,_currentCount));
}
function measureLinearPageCount(dom: HTMLElement, geometry: QalamPaginationGeometry, _currentCount: number): number {
  const floor = Math.max(1, Math.min(MAX_PAGES, Math.floor(geometry.minimumPages) || 1));
  const atLeast = (count: number) => guardAutomaticPageCount(dom,geometry,_currentCount,Math.max(floor, count));
  if (!geometry.enabled || !(geometry.pageHeightPx > 0)) return 1;
  const contentH = contentAreaHeightPx(geometry);
  const contentBottom = lastContentBottom(dom);
  const pagination = dom.querySelector<HTMLElement>(`[${QALAM_PAGINATION_ATTR}]`);
  const breakers = pagination?.querySelectorAll<HTMLElement>(`.${QALAM_PAGINATION_CLASS}-breaker`);
  if (!breakers || breakers.length === 0) {
    const pages = Math.max(1, Math.ceil(Math.max(contentBottom, 1) / contentH));
    return atLeast(pages);
  }
  const lastBreaker = breakers[breakers.length - 1];
  const breakerTop = offsetTopIn(lastBreaker, dom) ?? lastBreaker.offsetTop;
  const breakerBottom = breakerTop + lastBreaker.offsetHeight;
  const overflow = contentBottom - breakerBottom;
  const existing = breakers.length;
  if (overflow > 1) {
    return atLeast(existing + extraPagesFromOverflow(overflow, contentH));
  }
  // A breaker sits at the end of its sheet, so it is below the text even when
  // that sheet still has words. The previous sheet's breaker is the start of
  // the next one: if the text never reaches it, that sheet is empty and goes.
  let count = existing;
  while (count > 1) {
    const boundary = breakers[count - 2];
    const top = offsetTopIn(boundary, dom) ?? boundary.offsetTop;
    const sheetEndLimit = top + Math.max(0, boundary.offsetHeight);
    if (contentBottom <= sheetEndLimit - 2) count -= 1;
    else break;
  }
  return atLeast(count);
}

function geometryEqual(a: QalamPaginationGeometry, b: QalamPaginationGeometry): boolean {
  return (
    a.enabled === b.enabled &&
    a.pageWidthPx === b.pageWidthPx &&
    a.pageHeightPx === b.pageHeightPx &&
    a.marginTopPx === b.marginTopPx &&
    a.marginBottomPx === b.marginBottomPx &&
    a.marginLeftPx === b.marginLeftPx &&
    a.marginRightPx === b.marginRightPx &&
    a.gapPx === b.gapPx &&
    a.canvasColor === b.canvasColor &&
    (a.minimumPages ?? 1) === (b.minimumPages ?? 1)
  );
}

function createPaginationPlugin() {
  return new Plugin<QalamPaginationPluginState>({
    key: qalamPaginationKey,
    state: {
      init: () => ({ geometry: DISABLED, pageCount: 1, decorations: DecorationSet.empty, oversized: [], remeasureTick: 0 }),
      apply(tr, prev) {
        const nextGeometry = (tr.getMeta(QALAM_PAGINATION_GEOMETRY_META) as QalamPaginationGeometry | undefined) ?? prev.geometry;
        const countMeta = tr.getMeta(QALAM_PAGINATION_COUNT_META);
        const nextCount =
          typeof countMeta === "number" && Number.isFinite(countMeta)
            ? Math.min(MAX_PAGES, Math.max(1, Math.floor(countMeta)))
            : prev.pageCount;
        const oversizedMeta=tr.getMeta('qalamOversizedLines') as number[]|undefined;
        const oversized=oversizedMeta ?? prev.oversized.flatMap(pos=>{const mapped=tr.mapping.mapResult(pos);return mapped.deleted?[]:[mapped.pos];});
        const oversizedChanged=oversized.length!==prev.oversized.length || oversized.some((pos,index)=>pos!==prev.oversized[index]);
        const remeasureTick = tr.getMeta(QALAM_PAGINATION_REMEASURE_META) ? prev.remeasureTick + 1 : prev.remeasureTick;
        const geoChanged = !geometryEqual(nextGeometry, prev.geometry);
        const countChanged = nextCount !== prev.pageCount;
        if (!nextGeometry.enabled) {
          return { geometry: nextGeometry, pageCount: 1, decorations: DecorationSet.empty, oversized: [], remeasureTick };
        }
        if (geoChanged || countChanged || oversizedChanged) {
          return {
            geometry: nextGeometry,
            pageCount: nextCount,
            decorations: decorationSet(tr.doc, nextCount, oversized),
            oversized,
            remeasureTick,
          };
        }
        return {
          geometry: nextGeometry,
          pageCount: nextCount,
          decorations: prev.decorations.map(tr.mapping, tr.doc),
          oversized,
          remeasureTick,
        };
      },
    },
    props: {
      decorations(state) {
        return qalamPaginationKey.getState(state)?.decorations ?? DecorationSet.empty;
      },
    },
    view(view) {
      let scheduled = false;
      let destroyed = false;
      const syncDom = () => {
        const st = qalamPaginationKey.getState(view.state);
        if (!st) return;
        ensurePaginationCss();
        if (st.geometry.enabled) {
          view.dom.classList.add(QALAM_PAGINATION_CLASS);
          applyPaginationCssVars(view.dom as HTMLElement, st.geometry, st.pageCount);
        } else {
          clearPaginationDom(view.dom as HTMLElement);
        }
      };
      const recompute = () => {
        scheduled = false;
        if (destroyed || view.isDestroyed) return;
        if (view.dom.closest("[data-studio-layout-suspended='true']")) return;
        const st = qalamPaginationKey.getState(view.state);
        if (!st) return;
        syncDom();
        if (!st.geometry.enabled) return;
        const contentH=contentAreaHeightPx(st.geometry), oversized:number[]=[];
        view.dom.querySelectorAll<HTMLElement>('p,h1,h2,h3,h4,h5,h6').forEach(block=>{
          const inline=block.style.lineHeight, fontSize=parseFloat(getComputedStyle(block).fontSize);
          const leading=inline.endsWith('pt')?parseFloat(inline)*4/3:inline.endsWith('px')?parseFloat(inline):inline&&Number.isFinite(Number(inline))?Number(inline)*fontSize:parseFloat(getComputedStyle(block).lineHeight);
          if(leading>contentH || [block,...block.querySelectorAll<HTMLElement>('span')].some(node=>parseFloat(getComputedStyle(node).fontSize)>contentH)) {
            oversized.push(view.posAtDOM(block,0)-1);
          }
        });
        if(oversized.length!==st.oversized.length || oversized.some((pos,index)=>pos!==st.oversized[index])){
          // Decoration attributes survive ProseMirror's DOM observer. Mutating
          // these attributes directly is reverted on its next reconciliation.
          view.dispatch(view.state.tr.setMeta('qalamOversizedLines',oversized).setMeta('addToHistory',false));
          schedule();return;
        }
        const measured = measureUnscaledPageCount(view.dom as HTMLElement, st.geometry, st.pageCount);
        if (measured !== st.pageCount) {
          const tr = view.state.tr
            .setMeta(QALAM_PAGINATION_COUNT_META, measured)
            .setMeta("addToHistory", false);
          view.dispatch(tr);
        }
      };
      const schedule = () => {
        if (scheduled || destroyed) return;
        scheduled = true;
        requestCanonicalFrame(view.dom,recompute);
      };
      syncDom();
      schedule();
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
      ro?.observe(view.dom);
      return {
        update(view, prevState) {
          const st = qalamPaginationKey.getState(view.state);
          const prev = qalamPaginationKey.getState(prevState);
          if (!st || !prev) return;
          const geoChanged = !geometryEqual(st.geometry, prev.geometry);
          if (view.state.doc !== prevState.doc || geoChanged || st.pageCount !== prev.pageCount || st.remeasureTick !== prev.remeasureTick) {
            syncDom();
            schedule();
          }
        },
        destroy() {
          destroyed = true;
          ro?.disconnect();
          if (!view.isDestroyed) clearPaginationDom(view.dom as HTMLElement);
        },
      };
    },
  });
}

export const QalamPagination = Extension.create({
  name: QALAM_PAGINATION_PLUGIN,
  addProseMirrorPlugins() {
    return [createPaginationPlugin(), createEmptyLineStrutPlugin()];
  },
});
