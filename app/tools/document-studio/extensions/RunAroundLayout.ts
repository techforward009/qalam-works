import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { cancelCanonicalFrame, requestCanonicalFrame, withCanonicalPages } from "../utils/facingPages";
import { getQalamPaginationState, QALAM_PAGINATION_REMEASURE_META } from "./QalamPagination";
import {
  planRunAroundWidgets,
  resolveRunAroundLinePitch,
  wordEnd,
  runAroundExclusionPx,
  type RunAroundBox,
} from "../utils/runAroundFlow";
import type { RunAroundCompositionSettings } from "../utils/runAround";

export { applyStoryRunAround, runAroundBrowserProgram } from "../utils/runAroundFlow";
export { planRunAroundWidgets };

export const runAroundKey = new PluginKey<RunAroundState>("qalam-run-around");
export const RUN_AROUND_REFRESH = "qalam-run-around-refresh";
const META = "qalam-run-around-measure";

interface RunAroundState {
  decorations: DecorationSet;
  signature: string;
}

interface Glyph {
  pos: number;
  width: number;
  space?: boolean;
}

interface PlannedWidget {
  pos: number;
  kind: "gap" | "break" | "skip" | "space";
  size: number;
  side: number;
  dir?: "rtl" | "ltr";
}

const framesOf = new WeakMap<EditorView, RunAroundBox[]>();
const compositionOf = new WeakMap<EditorView, RunAroundCompositionSettings>();

export function runAroundFrameKey(frames: readonly RunAroundBox[], composition?: RunAroundCompositionSettings | null): string {
  const frameKey = frames.map(frame => [
    frame.page, frame.kind, frame.textShape ?? "", frame.roundnessMm ?? "", frame.angle1Deg ?? "",
    frame.xMm, frame.yMm, frame.wMm, frame.hMm, frame.runAround ? 1 : 0, frame.runAroundSide ?? "", frame.ignoreTextWrap ? 1 : 0,
    frame.runAroundLeftMm ?? "", frame.runAroundRightMm ?? "", frame.runAroundTopMm ?? "", frame.runAroundBottomMm ?? "",
  ].join(",")).join(";");
  const compKey = `${composition?.skipByLeading ? 1 : 0},${composition?.textWrapOnlyAffectsTextBeneath ? 1 : 0}`;
  return `${frameKey}#${compKey}`;
}

export function setRunAroundFrames(
  view: EditorView,
  frames: readonly RunAroundBox[],
  composition?: RunAroundCompositionSettings | null,
): void {
  framesOf.set(view, frames.map(frame => ({ ...frame })));
  compositionOf.set(view, {
    skipByLeading: composition?.skipByLeading === true,
    textWrapOnlyAffectsTextBeneath: composition?.textWrapOnlyAffectsTextBeneath === true,
  });
}

function insideTable(doc: PMNode, pos: number): boolean {
  const resolved = doc.resolve(pos);
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    const name = resolved.node(depth).type.name;
    if (name === "table" || name === "tableCell" || name === "tableHeader") return true;
  }
  return false;
}

function ensureEditorRunAroundBidiGuardStyle(doc: Document | null | undefined): void {
  if (!doc || !doc.head) return;
  if (doc.getElementById("qalam-run-around-bidi-guard")) return;
  const style = doc.createElement("style");
  style.id = "qalam-run-around-bidi-guard";
  const rlm = String.fromCharCode(0x200f);
  const lrm = String.fromCharCode(0x200e);
  style.textContent = [
    `[data-print-run-around="bidi"][data-run-around-dir="rtl"]::before,[data-print-run-around="bidi"][data-run-around-dir="rtl"]::after{content:"${rlm}";}`,
    `[data-print-run-around="bidi"][data-run-around-dir="ltr"]::before,[data-print-run-around="bidi"][data-run-around-dir="ltr"]::after{content:"${lrm}";}`,
    `[data-run-around-bidi="true"][data-run-around-dir="rtl"]::before,[data-run-around-bidi="true"][data-run-around-dir="rtl"]::after{content:"${rlm}";}`,
    `[data-run-around-bidi="true"][data-run-around-dir="ltr"]::before,[data-run-around-bidi="true"][data-run-around-dir="ltr"]::after{content:"${lrm}";}`,
  ].join("");
  doc.head.appendChild(style);
}

function widgetElement(widget: PlannedWidget): HTMLElement {
  if (widget.kind === "break") {
    const rule = document.createElement("br");
    rule.setAttribute("data-run-around-break", "true");
    rule.setAttribute("aria-hidden", "true");
    return rule;
  }
  const span = document.createElement("span");
  span.setAttribute("aria-hidden", "true");
  span.setAttribute("contenteditable", "false");
  if (widget.kind === "skip") {
    span.setAttribute("data-run-around-skip", "true");
    span.setAttribute("data-run-around-at", String(widget.pos));
    // Never use `clear: both`: QalamPagination models page sheets with `float: left`
    // breakers in the same BFC, so `clear: both` teleports a Page-1 skip onto Page 2.
    span.style.cssText = `display:block;clear:none;width:100%;height:${widget.size}px;margin:0;padding:0;border:0;pointer-events:none;`;
    return span;
  }
  if (widget.kind === "space") {
    span.setAttribute("data-run-around-space", "true");
    // Padding beside the space, not an isolate, so the word itself is not stretched.
    span.style.cssText = `display:inline;padding-inline-start:${widget.size}px;line-height:inherit;vertical-align:baseline;pointer-events:none;`;
    return span;
  }
  span.setAttribute("data-run-around-gap", "true");
  // One pixel under an ink-based hole so subpixel glyph widths do not wrap the left run.
  // A trailing pad (-3), geometric hole (-4), and leading gap (-1.5, sorts after the line break at -2) keep exact width.
  const width = widget.side === -3 || widget.side === -4 || widget.side === -1.5 ? widget.size : widget.size > 2 ? widget.size - 1 : widget.size;
  // Isolate the hole so the RTL line keeps a run on each side of it.
  span.style.cssText = `display:inline-block;width:${width}px;height:0;font-size:0;line-height:0;vertical-align:baseline;unicode-bidi:isolate;direction:ltr;pointer-events:none;`;
  if (widget.side === -3) return span;
  ensureEditorRunAroundBidiGuardStyle(typeof document !== "undefined" ? document : null);
  const guard = document.createElement("span");
  guard.setAttribute("aria-hidden", "true");
  guard.setAttribute("contenteditable", "false");
  guard.setAttribute("data-run-around-bidi", "true");
  guard.setAttribute("data-run-around-dir", widget.dir ?? "rtl");
  guard.style.cssText = "display:inline;pointer-events:none;";
  guard.appendChild(span);
  return guard;
}

function decorationsFor(
  doc: PMNode,
  widgets: PlannedWidget[],
  justifyBlocks: Array<{ pos: number; size: number }>,
  segments: Array<{ from: number; to: number; style: string }>,
): DecorationSet {
  const decorations = widgets.map(widget => Decoration.widget(widget.pos, () => widgetElement(widget), {
    side: widget.side,
    ignoreSelection: true,
    key: `run-around-${widget.kind}-${widget.pos}-${widget.side}-${widget.size.toFixed(2)}`,
  }));
  for (const segment of segments) {
    if (segment.to <= segment.from) continue;
    decorations.push(Decoration.inline(segment.from, segment.to, {
      "data-run-around-segment": "true",
      style: segment.style,
    }));
  }
  for (const block of justifyBlocks) {
    decorations.push(Decoration.node(block.pos, block.pos + block.size, { "data-run-around-justify": "true" }));
  }
  return DecorationSet.create(doc, decorations);
}

function signatureOf(widgets: readonly PlannedWidget[]): string {
  return widgets.map(widget => `${widget.kind}@${widget.pos}:${widget.side}:${widget.size.toFixed(1)}`).join("|");
}

export function createRunAroundPlugin(): Plugin<RunAroundState> {
  return new Plugin<RunAroundState>({
    key: runAroundKey,
    state: {
      init() {
        return { decorations: DecorationSet.empty, signature: "" };
      },
      apply(tr, previous) {
        const measured = tr.getMeta(META) as RunAroundState | undefined;
        if (measured) return measured;
        if (tr.docChanged) return { decorations: previous.decorations.map(tr.mapping, tr.doc), signature: "" };
        return previous;
      },
    },
    props: {
      decorations(state) {
        return runAroundKey.getState(state)?.decorations ?? DecorationSet.empty;
      },
    },
    view: view => new RunAroundView(view),
  });
}

class RunAroundView {
  private raf = 0;
  private burst = 0;
  private burstKey = "";
  private docEpoch = 0;
  private fontEpoch = 0;
  private destroyed = false;
  private fonts: FontFaceSet | null = null;
  private loadingWidthCache = new Map<string, number[]>();

  constructor(private view: EditorView) {
    ensureEditorRunAroundBidiGuardStyle(view.dom.ownerDocument);
    this.attachFontListeners();
    this.schedule();
  }

  update(view: EditorView, previous: { doc: PMNode }) {
    this.view = view;
    if (previous.doc !== view.state.doc) this.docEpoch += 1;
    this.schedule();
  }

  destroy() {
    this.destroyed = true;
    if (this.raf) cancelCanonicalFrame(this.raf);
    this.raf = 0;
    if (this.fonts && typeof this.fonts.removeEventListener === "function") {
      this.fonts.removeEventListener("loadingdone", this.onFontsDone);
    }
    this.fonts = null;
    this.loadingWidthCache.clear();
  }

  private attachFontListeners() {
    const fonts = this.view.dom.ownerDocument?.fonts ?? (typeof document !== "undefined" ? document.fonts : undefined);
    if (!fonts) return;
    this.fonts = fonts;
    const initiallyLoaded = fonts.status === "loaded";
    if (typeof fonts.addEventListener === "function") {
      fonts.addEventListener("loadingdone", this.onFontsDone);
    }
    if (fonts.ready && typeof fonts.ready.then === "function") {
      void fonts.ready.then(() => {
        if (this.destroyed || this.view.isDestroyed) return;
        if (!initiallyLoaded) {
          intrinsicWidthCache.clear();
          this.loadingWidthCache.clear();
          this.fontEpoch += 1;
        }
        this.schedule();
      }, () => {});
    }
  }

  private onFontsDone = () => {
    if (this.destroyed || this.view.isDestroyed) return;
    intrinsicWidthCache.clear();
    this.loadingWidthCache.clear();
    this.fontEpoch += 1;
    this.schedule();
  };

  private schedule = () => {
    if (this.raf || this.destroyed || this.view.isDestroyed) return;
    this.raf = requestCanonicalFrame(this.view.dom, () => {
      this.raf = 0;
      if (this.destroyed || this.view.isDestroyed || this.view.composing) return;
      withCanonicalPages(this.view.dom, () => this.measure());
    });
  };

  private measure() {
    const view = this.view;
    const state = runAroundKey.getState(view.state);
    const geometry = getQalamPaginationState({ state: view.state })?.geometry;
    const frames = framesOf.get(view) ?? [];
    const composition = compositionOf.get(view);
    const burstKey = `${this.docEpoch}:${this.fontEpoch}:${runAroundFrameKey(frames, composition)}:${geometry?.enabled ? geometry.pageWidthPx : 0}`;
    if (burstKey !== this.burstKey) {
      this.burstKey = burstKey;
      this.burst = 0;
    }
    if (!state || !(geometry && geometry.pageWidthPx > 0)) {
      this.publish(state, []);
      return;
    }
    const root = view.dom.getBoundingClientRect();
    // Pageless keeps the paper width in geometry even when page chrome is off.
    const scale = root.width > 0 ? root.width / geometry.pageWidthPx : 0;
    if (!(scale > 0)) return;
    const stride = geometry.pageHeightPx + geometry.gapPx;
    // Pagination floats insert the bottom margin, gutter, and next top margin
    // between sheets. The planner has to jump that band or a page-1 wrap
    // assigns page-2 holes to the wrong words.
    const pages = geometry.enabled ? {
      stride,
      marginTop: geometry.marginTopPx,
      contentBottom: geometry.pageHeightPx - geometry.marginBottomPx,
    } : null;
    const exclusions = frames.flatMap(frame => {
      const exclusion = runAroundExclusionPx(frame, stride);
      return exclusion ? [exclusion] : [];
    });
    if (!exclusions.length) {
      this.publish(state, []);
      return;
    }
    const toPageX = (clientX: number) => (clientX - root.left) / scale;
    const toPageY = (clientY: number) => (clientY - root.top) / scale;
    const isPaged = view.dom.classList.contains("qalam-pagination");
    const pagelessImageFloats: Array<{ side: "left" | "right"; left: number; right: number; top: number; bottom: number }> = [];
    if (!isPaged) {
      for (const el of view.dom.querySelectorAll<HTMLElement>('[data-resize-container][data-image-float="left"], [data-resize-container][data-image-float="right"]')) {
        const fs = getComputedStyle(el);
        const side = fs.cssFloat === "left" ? "left" : fs.cssFloat === "right" ? "right" : null;
        if (!side) continue;
        const r = el.getBoundingClientRect();
        pagelessImageFloats.push({
          side,
          left: toPageX(r.left) - (parseFloat(fs.marginLeft) || 0),
          right: toPageX(r.right) + (parseFloat(fs.marginRight) || 0),
          top: toPageY(r.top) - (parseFloat(fs.marginTop) || 0),
          bottom: toPageY(r.bottom) + (parseFloat(fs.marginBottom) || 0),
        });
      }
    }

    const canGlobalCache = fontsLoaded(view.dom.ownerDocument);
    const activeCache = canGlobalCache ? intrinsicWidthCache : this.loadingWidthCache;

    type RunPlanItem = {
      isIntrinsic: boolean;
      pieces: TextPiece[];
      joined: string;
      key: string;
      widths?: number[];
    };
    type PendingMeasureItem = {
      key: string;
      isIntrinsic: boolean;
      pieces: TextPiece[];
      joined: string;
      nodes: Text[];
      direction: "rtl" | "ltr";
      fontSize: number;
      targets: RunPlanItem[];
    };
    type CandidateBlock = {
      pos: number;
      nodeSize: number;
      contentEnd: number;
      dom: HTMLElement;
      style: CSSStyleDeclaration;
      contentLeft: number;
      contentRight: number;
      blockTop: number;
      blockBottom: number;
      overlapTop: number;
      painted: number;
      lineHeight: number;
      fallback: number;
      indent: number;
      rtl: boolean;
      runs: RunPlanItem[];
    };

    const candidates: CandidateBlock[] = [];
    const pending: PendingMeasureItem[] = [];
    const pendingByKey = new Map<string, PendingMeasureItem>();
    const probeBox: { el: HTMLDivElement | null } = { el: null };

    view.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return;
      if (insideTable(view.state.doc, pos)) return false;
      const dom = view.nodeDOM(pos) as HTMLElement | null;
      if (!dom) return false;
      const bounds = dom.getBoundingClientRect();
      const style = getComputedStyle(dom);
      const padLeft = parseFloat(style.paddingLeft) || 0;
      const padRight = parseFloat(style.paddingRight) || 0;
      const borderLeft = parseFloat(style.borderLeftWidth) || 0;
      const borderRight = parseFloat(style.borderRightWidth) || 0;
      const contentLeft = toPageX(bounds.left) + padLeft + borderLeft;
      const contentRight = toPageX(bounds.right) - padRight - borderRight;
      const blockTop = toPageY(bounds.top);
      const blockBottom = toPageY(bounds.bottom);
      const coarseOverhang = Math.max(0, parseFloat(style.fontSize) || 16);
      if (!(contentRight > contentLeft) || !exclusions.some(exclusion => exclusion.top < blockBottom + coarseOverhang && exclusion.bottom > blockTop - coarseOverhang && exclusion.left < contentRight && exclusion.right > contentLeft)) return false;
      const contentStart = pos + 1;
      const contentEnd = pos + node.nodeSize - 1;
      const sampleAt = Math.min(contentStart, Math.max(contentStart, contentEnd - 1));
      const sample = view.coordsAtPos(sampleAt);
      const painted = Math.max(1, (sample.bottom - sample.top) / scale);
      const cssHeight = parseFloat(style.lineHeight);
      const lineHeight = resolveRunAroundLinePitch(cssHeight, painted);
      const verticalOverhang = painted > lineHeight + 0.5 ? (painted - lineHeight) / 2 : 0;
      if (!exclusions.some(exclusion => exclusion.top < blockBottom + verticalOverhang && exclusion.bottom > blockTop - verticalOverhang && exclusion.left < contentRight && exclusion.right > contentLeft)) return false;

      const borderTop = parseFloat(style.borderTopWidth) || 0;
      const padTop = parseFloat(style.paddingTop) || 0;
      const overlapTop = toPageY(bounds.top) + borderTop + padTop;
      const fallback = (parseFloat(style.fontSize) || 16) * 0.5;
      const indent = parseFloat(style.textIndent) || 0;
      const rtl = style.direction !== "ltr";
      const baseFontSig = fontSignature(style);

      // Extract PM inline runs first and match once against DOM text spans to avoid O(words) view.domAtPos().
      const pmTextNodes: Array<{ pos: number; text: string; breakBefore: boolean }> = [];
      let totalPmLen = 0;
      let hasMixedInlineText = false;
      let afterBreak = true;
      for (let at = contentStart; at < contentEnd;) {
        const after = view.state.doc.resolve(at).nodeAfter;
        if (!after) break;
        if (!after.isText || !after.text) {
          afterBreak = true;
          at += Math.max(1, after.nodeSize);
          continue;
        }
        pmTextNodes.push({ pos: at, text: after.text, breakBefore: afterBreak });
        totalPmLen += after.text.length;
        if (/[A-Za-z0-9]/.test(after.text)) hasMixedInlineText = true;
        afterBreak = false;
        at += after.nodeSize;
      }
      if (!pmTextNodes.length) return false;

      const domFontInfo = hasMixedInlineText ? collectDomFontSpans(dom, style) : null;
      const domMatchesPm = domFontInfo !== null && domFontInfo.totalLen === totalPmLen;

      const seenFonts = new Map<Element, string>();
      const runs: RunPlanItem[] = [];
      let currentPieces: TextPiece[] = [];
      let pmOffset = 0;
      let totalCharsQueued = 0;

      const flushPieces = () => {
        if (!currentPieces.length) return;
        const pieces = currentPieces;
        currentPieces = [];
        const isIntrinsic = pieces.length === 1 && !/[A-Za-z0-9]/.test(pieces[0].text) && pieces[0].font === baseFontSig;
        const joined = isIntrinsic ? pieces[0].text : pieces.map(p => p.text).join("");
        const key = isIntrinsic
          ? `${style.fontFamily}\n${style.fontSize}\n${style.fontWeight}\n${style.fontStyle}\n${style.direction}\n${style.letterSpacing}\n${style.fontFeatureSettings}\n${style.fontVariantLigatures}\n${style.textRendering}\n${joined}`
          : `${style.direction}\n${pieces.map(p => `${p.font}\n${p.text}`).join("\n")}`;
        const cached = activeCache.get(key);
        const runItem: RunPlanItem = { isIntrinsic, pieces, joined, key, widths: cached };
        runs.push(runItem);
        if (!cached) {
          const existingPending = pendingByKey.get(key);
          if (existingPending) {
            existingPending.targets.push(runItem);
            return;
          }
          if (!probeBox.el) {
            probeBox.el = document.createElement("div");
            probeBox.el.setAttribute("aria-hidden", "true");
            probeBox.el.style.cssText = "position:fixed;left:-100000px;top:0;white-space:nowrap;opacity:0;pointer-events:none;";
          }
          const built = buildProbeRow(style, isIntrinsic ? [{ pos: pieces[0].pos, text: joined, font: baseFontSig }] : pieces, isIntrinsic);
          probeBox.el.appendChild(built.row);
          if (built.nodes.length === (isIntrinsic ? 1 : pieces.length)) {
            const item: PendingMeasureItem = {
              key,
              isIntrinsic,
              pieces: isIntrinsic ? [{ pos: pieces[0].pos, text: joined, font: baseFontSig }] : pieces,
              joined,
              nodes: built.nodes,
              direction: rtl ? "rtl" : "ltr",
              fontSize: parseFloat(style.fontSize) || 16,
              targets: [runItem],
            };
            pending.push(item);
            pendingByKey.set(key, item);
          } else {
            runItem.widths = [];
          }
        }
      };

      for (const pmNode of pmTextNodes) {
        if (totalCharsQueued > 32000) break;
        if (pmNode.breakBefore) flushPieces();
        if (!/[A-Za-z0-9]/.test(pmNode.text)) {
          currentPieces.push({ pos: pmNode.pos, text: pmNode.text, font: fontAtNode(view, pmNode.pos, style) });
        } else {
          let offset = 0;
          while (offset < pmNode.text.length && currentPieces.length < 2000) {
            const end = Math.max(offset + 1, wordEnd(pmNode.text, offset));
            const font = domMatchesPm
              ? fontAtDomOffset(domFontInfo.spans, pmOffset + offset, baseFontSig)
              : fontAt(view, pmNode.pos + offset, style, seenFonts);
            const previous = currentPieces[currentPieces.length - 1];
            const continues = previous && previous.pos + previous.text.length === pmNode.pos + offset && firstFamily(previous.font) === firstFamily(font);
            if (continues) previous.text += pmNode.text.slice(offset, end);
            else currentPieces.push({ pos: pmNode.pos + offset, text: pmNode.text.slice(offset, end), font });
            offset = end;
          }
        }
        pmOffset += pmNode.text.length;
        totalCharsQueued += pmNode.text.length;
      }
      flushPieces();
      if (!runs.length) return false;

      candidates.push({
        pos,
        nodeSize: node.nodeSize,
        contentEnd,
        dom,
        style,
        contentLeft,
        contentRight,
        blockTop,
        blockBottom,
        overlapTop,
        painted,
        lineHeight,
        fallback,
        indent,
        rtl,
        runs,
      });
      return false;
    });

    // Single batched layout pass for all uncached runs across the document.
    const batchProbe = probeBox.el;
    if (batchProbe && pending.length) {
      document.body.appendChild(batchProbe);
      const sharedRange = document.createRange();
      for (const item of pending) {
        const widths = measureProbeTokens(
          item.nodes,
          item.pieces,
          item.joined,
          item.direction,
          item.fontSize,
          sharedRange,
          !item.isIntrinsic,
        );
        if (activeCache.size > 256) activeCache.clear();
        activeCache.set(item.key, widths);
        for (const target of item.targets) target.widths = widths;
      }
      batchProbe.remove();
    } else if (batchProbe) {
      batchProbe.remove();
    }

    const widgets: PlannedWidget[] = [];
    const justifyBlocks: Array<{ pos: number; size: number }> = [];
    const segmentStyles: Array<{ from: number; to: number; style: string }> = [];

    for (const block of candidates) {
      const glyphs: Glyph[] = [];
      for (const run of block.runs) {
        if (glyphs.length >= 8000) break;
        const widths = run.widths ?? activeCache.get(run.key) ?? [];
        const joined = run.joined;
        let unit = 0;
        for (let offset = 0; offset < joined.length && glyphs.length < 8000;) {
          const end = Math.max(offset + 1, wordEnd(joined, offset));
          const slice = joined.slice(offset, end);
          const blank = !slice.trim();
          const measured = widths[unit] ?? 0;
          glyphs.push({
            pos: run.isIntrinsic ? run.pieces[0].pos + offset : documentPos(run.pieces, offset),
            width: measured > 0 ? Math.round(measured * 100) / 100 : blank ? 0 : block.fallback,
            space: blank,
          });
          offset = end;
          unit += 1;
        }
      }
      if (!glyphs.length) continue;
      const tagged = block.dom.getAttribute("data-text-align");
      const alignName = tagged || (block.style.textAlign === "justify" && block.style.textAlignLast === "justify" ? "justify-all" : block.style.textAlign);
      const blockFloats = isPaged
        ? Array.from(block.dom.querySelectorAll<HTMLElement>("[data-image-wrap-spacer]")).map(sp => {
            const sr = sp.getBoundingClientRect();
            return {
              side: sp.getAttribute("data-image-wrap-spacer") === "left" ? "left" as const : "right" as const,
              left: toPageX(sr.left),
              right: toPageX(sr.right),
              top: toPageY(sr.top),
              bottom: toPageY(sr.bottom),
            };
          })
        : pagelessImageFloats;
      const verticalOverhang = block.painted > block.lineHeight + 0.5 ? (block.painted - block.lineHeight) / 2 : 0;
      const flow = {
        pages,
        align: alignName,
        skipByLeading: composition?.skipByLeading === true,
        verticalOverhang,
        segments: [] as Array<{ from: number; to: number; width: number; wordSpacing: number; edge: "left" | "right" }>,
      };
      const planned = planRunAroundWidgets(glyphs, block.overlapTop, block.lineHeight, (firstLine, lineTop, lineBottom) => {
        let left = block.contentLeft;
        let right = block.contentRight;
        if (typeof lineTop === "number" && typeof lineBottom === "number" && blockFloats.length) {
          for (const fl of blockFloats) {
            if (lineBottom <= fl.top + 0.5 || lineTop >= fl.bottom - 0.5) continue;
            if (fl.side === "left") left = Math.max(left, fl.right);
            else right = Math.min(right, fl.left);
          }
          if (!(left < right)) {
            left = block.contentLeft;
            right = block.contentRight;
          }
        }
        if (!firstLine || !block.indent) return { left, right };
        return block.rtl
          ? { left, right: right - block.indent }
          : { left: left + block.indent, right };
      }, exclusions, block.rtl ? "rtl" : "ltr", flow);
      const dir: "rtl" | "ltr" = block.rtl ? "rtl" : "ltr";
      widgets.push(...planned.map(w => ({ ...w, dir })));
      if ((alignName === "justify" || alignName === "justify-all") && planned.length) justifyBlocks.push({ pos: block.pos, size: block.nodeSize });
      for (const seg of flow.segments) {
        const from = glyphs[seg.from]?.pos;
        const toPos = seg.to < glyphs.length ? glyphs[seg.to].pos : block.contentEnd;
        if (from == null || toPos <= from || !(seg.wordSpacing > 0.05)) continue;
        segmentStyles.push({
          from,
          to: toPos,
          style: `word-spacing:${seg.wordSpacing.toFixed(2)}px;letter-spacing:0`,
        });
      }
    }
    this.publish(state, widgets, justifyBlocks, segmentStyles);
  }

  private publish(
    state: RunAroundState | undefined,
    widgets: PlannedWidget[],
    justifyBlocks: Array<{ pos: number; size: number }> = [],
    segments: Array<{ from: number; to: number; style: string }> = [],
  ) {
    const signature = `${signatureOf(widgets)}#${justifyBlocks.map(block => block.pos).join(",")}#${segments.map(segment => `${segment.from}:${segment.to}:${segment.style}`).join("|")}`;
    if (!state || signature === state.signature) {
      this.burst = 0;
      return;
    }
    if (this.burst >= 8) return;
    this.burst += 1;
    const view = this.view;
    view.dispatch(view.state.tr
      .setMeta(META, { decorations: decorationsFor(view.state.doc, widgets, justifyBlocks, segments), signature })
      .setMeta(QALAM_PAGINATION_REMEASURE_META, true)
      .setMeta("addToHistory", false));
  }
}

function shapedWidth(rects: DOMRect[]): number {
  const lines = new Map<number, { min: number; max: number }>();
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const key = Math.round(rect.top);
    const band = lines.get(key) ?? { min: rect.left, max: rect.right };
    band.min = Math.min(band.min, rect.left);
    band.max = Math.max(band.max, rect.right);
    lines.set(key, band);
  }
  let width = 0;
  for (const band of lines.values()) width = Math.max(width, band.max - band.min);
  return width;
}

interface TextPiece {
  pos: number;
  text: string;
  font: string;
}

interface DomFontSpan {
  start: number;
  end: number;
  font: string;
}

function collectDomFontSpans(dom: HTMLElement, fallback: CSSStyleDeclaration): { spans: DomFontSpan[]; totalLen: number } {
  const doc = dom.ownerDocument ?? document;
  const walker = doc.createTreeWalker(dom, 4 /* NodeFilter.SHOW_TEXT */);
  const baseFontSig = fontSignature(fallback);
  const seen = new Map<Element, string>();
  const spans: DomFontSpan[] = [];
  let totalLen = 0;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    if (!text.data.length) continue;
    const parent = text.parentElement;
    if (parent?.closest("[data-run-around-bidi], [data-run-around-gap], [data-run-around-break], [data-run-around-skip], [data-run-around-space]")) {
      continue;
    }
    let font: string;
    if (!parent || parent === dom) {
      font = baseFontSig;
    } else {
      const cached = seen.get(parent);
      if (cached !== undefined) {
        font = cached;
      } else {
        font = elementFontSignature(parent, fallback);
        seen.set(parent, font);
      }
    }
    const start = totalLen;
    totalLen += text.data.length;
    const prev = spans[spans.length - 1];
    if (prev && prev.font === font && prev.end === start) prev.end = totalLen;
    else spans.push({ start, end: totalLen, font });
  }
  return { spans, totalLen };
}

function fontAtDomOffset(spans: readonly DomFontSpan[], offset: number, fallbackFont: string): string {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = spans[mid];
    if (offset < span.start) hi = mid - 1;
    else if (offset >= span.end) lo = mid + 1;
    else return span.font;
  }
  return fallbackFont;
}

function firstFamily(signature: string): string {
  return signature.split("\n")[0].replace(/["']/g, "").split(",")[0].trim().toLowerCase();
}

function elementFontSignature(el: Element | null, fallback: CSSStyleDeclaration): string {
  if (!el || el.closest("[data-run-around-bidi], [data-run-around-gap], [data-run-around-break], [data-run-around-skip]")) return fontSignature(fallback);
  const computed = getComputedStyle(el);
  // ProseMirror merges inline decorations (e.g. LatinScriptRuns font-family/size)
  // onto the same span as data-run-around-segment. Keep the element's font
  // properties and neutralize only the injected word-spacing/letter-spacing.
  if (el.closest("[data-run-around-segment]") && !el.closest("[data-tracking]")) {
    return fontSignature(computed, fallback.letterSpacing, fallback.wordSpacing);
  }
  return fontSignature(computed);
}

function fontAtNode(view: EditorView, pos: number, fallback: CSSStyleDeclaration): string {
  const dom = view.nodeDOM(pos);
  const el = dom instanceof Text ? dom.parentElement : dom instanceof HTMLElement ? dom : null;
  return elementFontSignature(el, fallback);
}

function fontSignature(style: CSSStyleDeclaration, letterSpacing = style.letterSpacing, wordSpacing = style.wordSpacing): string {
  return [style.fontFamily, style.fontSize, style.fontWeight, style.fontStyle, letterSpacing, wordSpacing, style.fontFeatureSettings, style.fontVariantLigatures, style.textRendering].join("\n");
}

function fontAt(view: EditorView, pos: number, fallback: CSSStyleDeclaration, seen: Map<Element, string>): string {
  let el: Element | null = null;
  try {
    const found = view.domAtPos(pos, 1);
    const node = found.node;
    el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node instanceof Element ? node : null;
  } catch {
    el = null;
  }
  if (!el) return fontSignature(fallback);
  const cached = seen.get(el);
  if (cached) return cached;
  const signature = elementFontSignature(el, fallback);
  seen.set(el, signature);
  return signature;
}

function documentPos(pieces: readonly TextPiece[], index: number): number {
  let cursor = 0;
  for (const piece of pieces) {
    if (index < cursor + piece.text.length) return piece.pos + (index - cursor);
    cursor += piece.text.length;
  }
  const last = pieces[pieces.length - 1];
  return last.pos + last.text.length;
}

function buildProbeRow(
  style: CSSStyleDeclaration,
  pieces: readonly TextPiece[],
  isIntrinsic: boolean,
): { row: HTMLDivElement; nodes: Text[] } {
  const row = document.createElement("div");
  if (isIntrinsic) {
    row.style.cssText = [
      "white-space:nowrap",
      `direction:${style.direction}`, `font-family:${style.fontFamily}`, `font-size:${style.fontSize}`,
      `font-weight:${style.fontWeight}`, `font-style:${style.fontStyle}`, `letter-spacing:${style.letterSpacing}`,
      `word-spacing:${style.wordSpacing}`, `line-height:${style.lineHeight}`,
      `font-feature-settings:${style.fontFeatureSettings}`, `font-variant-ligatures:${style.fontVariantLigatures}`,
      `text-rendering:${style.textRendering}`,
    ].join(";");
    row.textContent = pieces[0]?.text ?? "";
    const text = row.firstChild;
    return { row, nodes: text && text.nodeType === Node.TEXT_NODE ? [text as Text] : [] };
  }
  row.style.cssText = `white-space:nowrap;direction:${style.direction};text-rendering:${style.textRendering};`;
  const nodes: Text[] = [];
  for (const piece of pieces) {
    const [family, size, weight, fontStyle, spacing, wordSpacing, features, ligatures, textRendering] = piece.font.split("\n");
    const span = document.createElement("span");
    span.style.fontFamily = family;
    span.style.fontSize = size;
    span.style.fontWeight = weight;
    span.style.fontStyle = fontStyle;
    span.style.letterSpacing = spacing;
    span.style.wordSpacing = wordSpacing;
    if (features) span.style.fontFeatureSettings = features;
    if (ligatures) span.style.fontVariantLigatures = ligatures;
    if (textRendering) span.style.textRendering = textRendering;
    span.textContent = piece.text;
    row.appendChild(span);
    const text = span.firstChild;
    if (text && text.nodeType === Node.TEXT_NODE) nodes.push(text as Text);
  }
  return { row, nodes };
}

/**
 * Measures word/space token widths for one DOM probe row in a single boundary
 * caret pass (`N+1` reads instead of `2N`), invoking `getClientRects()` lazily
 * only on bidi/Latin/digit boundaries or anomalous caret jumps.
 */
function measureProbeTokens(
  nodes: readonly Text[],
  pieces: readonly TextPiece[],
  joined: string,
  direction: "rtl" | "ltr",
  fontSize: number,
  range: Range,
  shapedBidiGuard: boolean,
): number[] {
  const widths: number[] = [];
  if (!nodes.length || nodes.length !== pieces.length || !joined.length) return widths;
  const locate = (index: number) => {
    if (nodes.length === 1) {
      return { node: nodes[0], offset: Math.max(0, Math.min(pieces[0].text.length, index)) };
    }
    let cursor = 0;
    for (let i = 0; i < pieces.length; i += 1) {
      const len = pieces[i].text.length;
      if (index < cursor + len || i === pieces.length - 1) {
        return { node: nodes[i], offset: Math.max(0, Math.min(len, index - cursor)) };
      }
      cursor += len;
    }
    return { node: nodes[0], offset: 0 };
  };

  const bidiRe = direction === "rtl"
    ? /[A-Za-z0-9\u200E\u202A-\u202E\u2066-\u2069]/
    : /[\u0590-\u08FF\uFB1D-\uFEFF\u200F\u202A-\u202E\u2066-\u2069]/;
  const hasAnyBidi = shapedBidiGuard && bidiRe.test(joined);
  const maxSpaceAdvance = Math.max(12, fontSize);
  const maxWordAdvance = Math.max(240, fontSize * 18);

  const tokens: Array<{ offset: number; end: number; blank: boolean; hasBidi: boolean }> = [];
  for (let offset = 0; offset < joined.length;) {
    const end = wordEnd(joined, offset);
    const slice = joined.slice(offset, end);
    tokens.push({
      offset,
      end,
      blank: !slice.trim(),
      hasBidi: hasAnyBidi ? bidiRe.test(slice) : false,
    });
    offset = end;
  }

  range.setStart(nodes[0], 0);
  range.collapse(true);
  let startLeft = range.getBoundingClientRect().left;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const finish = locate(tok.end);
    range.setStart(finish.node, finish.offset);
    range.collapse(true);
    const endLeft = range.getBoundingClientRect().left;
    const advance = Math.abs(endLeft - startLeft);
    const reversed = direction === "rtl" ? endLeft > startLeft : endLeft < startLeft;
    const neighborBidi = tok.hasBidi || (i > 0 && tokens[i - 1].hasBidi) || (i + 1 < tokens.length && tokens[i + 1].hasBidi);
    const anomalous = reversed
      || (tok.blank
        ? (advance <= 0 || advance > maxSpaceAdvance)
        : (advance <= 0 || advance > maxWordAdvance));

    if (!shapedBidiGuard) {
      if (advance > 0) {
        widths.push(advance);
      } else {
        const start = locate(tok.offset);
        range.setStart(start.node, start.offset);
        range.setEnd(finish.node, finish.offset);
        widths.push(shapedWidth([...range.getClientRects()]));
      }
    } else if (!neighborBidi && !anomalous) {
      widths.push(advance);
    } else {
      const start = locate(tok.offset);
      range.setStart(start.node, start.offset);
      range.setEnd(finish.node, finish.offset);
      const rects = [...range.getClientRects()];
      const ink = shapedWidth(rects);
      let minLeft = Number.POSITIVE_INFINITY;
      let maxRight = Number.NEGATIVE_INFINITY;
      for (const rect of rects) {
        if (rect.width <= 0) continue;
        minLeft = Math.min(minLeft, rect.left);
        maxRight = Math.max(maxRight, rect.right);
      }
      // At RTL/LTR bidi boundaries, collapsed carets can jump across the entire
      // opposite-direction run. Allow ±6px Nastaliq cursive overhang, and cap
      // zero-width space advance so bidi-boundary spaces never inflate.
      const caretOnToken = ink > 0
        && startLeft >= minLeft - 6 && startLeft <= maxRight + 6
        && endLeft >= minLeft - 6 && endLeft <= maxRight + 6;
      widths.push(
        tok.blank
          ? (advance > 0 && advance <= maxSpaceAdvance ? advance : ink)
          : (advance > 0 && caretOnToken ? advance : ink),
      );
    }
    startLeft = endLeft;
  }
  return widths;
}

/** One nowrap probe, with each mark's font kept, so a split word is measured as the browser shapes it. */
function pushShapedWords(glyphs: Glyph[], source: HTMLElement, pieces: readonly TextPiece[], fallback: number): void {
  const style = getComputedStyle(source);
  const joined = pieces.map(piece => piece.text).join("");
  const key = `${style.direction}\n${pieces.map(piece => `${piece.font}\n${piece.text}`).join("\n")}`;
  const canCache = fontsLoaded(source.ownerDocument);
  let widths = canCache ? intrinsicWidthCache.get(key) : undefined;
  if (!widths) {
    const probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;left:-100000px;top:0;white-space:nowrap;opacity:0;pointer-events:none;";
    const built = buildProbeRow(style, pieces, false);
    probe.appendChild(built.row);
    document.body.appendChild(probe);
    widths = measureProbeTokens(
      built.nodes,
      pieces,
      joined,
      style.direction === "ltr" ? "ltr" : "rtl",
      parseFloat(style.fontSize) || 16,
      document.createRange(),
      true,
    );
    probe.remove();
    if (canCache) {
      if (intrinsicWidthCache.size > 256) intrinsicWidthCache.clear();
      intrinsicWidthCache.set(key, widths);
    }
  }
  let unit = 0;
  for (let offset = 0; offset < joined.length && glyphs.length < 8000;) {
    const end = Math.max(offset + 1, wordEnd(joined, offset));
    const slice = joined.slice(offset, end);
    const blank = !slice.trim();
    const measured = widths[unit] ?? 0;
    glyphs.push({
      pos: documentPos(pieces, offset),
      width: measured > 0 ? Math.round(measured * 100) / 100 : blank ? 0 : fallback,
      space: blank,
    });
    offset = end;
    unit += 1;
  }
}

const intrinsicWidthCache = new Map<string, number[]>();

function fontsLoaded(doc?: Document | null): boolean {
  const fonts = doc?.fonts ?? (typeof document !== "undefined" ? document.fonts : undefined);
  return !fonts || fonts.status === "loaded";
}
