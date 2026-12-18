/**
 * Qalam Page — Master Multi-Line Shared Story Flow & Export Materializer (Phase 1).
 *
 * Distributes ONE shared continuous story belonging to a single Multi-Line Master
 * Text Box (`masterBoxStories[masterFrameId]`) sequentially across its repeated
 * physical-page instances:
 * - Single-page doc (`single` master): pages 1, 2, 3, ...
 * - Double-page doc (`left` master):   odd pages 1, 3, 5, ...
 * - Double-page doc (`right` master):  even pages 2, 4, 6, ...
 *
 * Distinct Multi-Line Master Objects never auto-link or bleed text into one another.
 */

import type { StudioFrame } from "../components/StudioObjectLayer";
import { blockLeadingPt } from "./autoLeading";
import { defaultDocumentSettings } from "./documentSettings";
import { editorFontFamilyStack } from "./fontRegistry";
import {
  EDITOR_MAX_PAGES,
  isMasterSideDeleted,
  isMultiLineMasterTextBox,
  isSingleLineMasterTextBox,
  resolveMasterSingleLineResolvedRuns,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
} from "./masterPages";
import type { PageNumberStyle } from "./documentSettings";
import type { TypographicPreferences } from "./typographicPreferences";
import { getMasterBoxStoryText, type DocumentMasterStories, type LinkedStory } from "./linkedStories";
import type { ParagraphAlign } from "./paragraphAlign";
import { resolvePageRenderStack, type DocumentPageOverrides } from "./pageStacking";

const PT_PER_MM = 72 / 25.4;
const PX_PER_MM = 96 / 25.4;

let domMeasureHost: HTMLDivElement | null = null;
const domSliceCache = new Map<string, number>();
const DOM_SLICE_CACHE_LIMIT = 400;

function getDomMeasureHost(): HTMLDivElement | null {
  if (typeof document === "undefined" || !document.body) return null;
  if (!domMeasureHost || !domMeasureHost.isConnected) {
    const el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.setAttribute("data-studio-master-measure-host", "true");
    el.style.position = "fixed";
    el.style.left = "-99999px";
    el.style.top = "0px";
    el.style.visibility = "hidden";
    el.style.pointerEvents = "none";
    el.style.boxSizing = "border-box";
    el.style.overflow = "hidden";
    el.style.whiteSpace = "pre-wrap";
    el.style.overflowWrap = "break-word";
    el.style.textIndent = "0";
    el.style.tabSize = "8";
    el.style.fontKerning = "auto";
    el.style.fontVariantLigatures = "normal";
    el.style.fontFeatureSettings = "normal";
    el.style.unicodeBidi = "plaintext";
    el.style.margin = "0";
    document.body.appendChild(el);
    domMeasureHost = el;
  }
  return domMeasureHost;
}

/**
 * Measures the exact end offset in `fullText` (starting at `startOffset`) that visually
 * fits inside a Multi-Line Master Text Box using the browser's actual font shaping and
 * line wrapping (matching `StudioTextFrame.tsx` CSS).
 *
 * Returns `null` in SSR / non-layout environments (e.g. happy-dom where clientHeight === 0),
 * allowing `distributeSharedMasterStory` to fall back cleanly to `consumeOneBoxSlice`.
 */
export function measureMasterBoxSliceEndInDom(
  fullText: string,
  startOffset: number,
  frame: Pick<MasterFrame, "wMm" | "hMm" | "typography" | "borderPattern" | "textAlign" | "dir">,
): number | null {
  const len = fullText.length;
  if (startOffset >= len) return len;
  const host = getDomMeasureHost();
  if (!host) return null;

  const typo = frame.typography ?? {
    ...defaultDocumentSettings().typography,
    defaultRtlFontId: "jameel-noori-nastaleeq" as const,
  };
  const family = editorFontFamilyStack(typo.defaultRtlFontId);
  const leadingPt = Math.max(8, blockLeadingPt({ type: "paragraph" }, family, typo, frame.dir ?? "rtl"));
  const fontSizePt = Math.max(6, typo.bodyFontSizePt || 12);
  const widthPx = Math.max(1, frame.wMm * PX_PER_MM);
  const heightPx = Math.max(1, frame.hMm * PX_PER_MM);
  const borderCss = frame.borderPattern === "none" ? "none" : "1px solid transparent";
  const fontStatus = typeof document !== "undefined" && "fonts" in document ? document.fonts.status : "";

  const cacheKey = `${widthPx.toFixed(2)}|${heightPx.toFixed(2)}|${borderCss}|${family}|${fontSizePt}|${leadingPt.toFixed(2)}|${frame.textAlign ?? ""}|${fontStatus}|${startOffset}|${fullText}`;
  const cached = domSliceCache.get(cacheKey);
  if (cached !== undefined) return cached;

  host.style.width = `${widthPx}px`;
  host.style.height = `${heightPx}px`;
  host.style.border = borderCss;
  host.style.padding = "2px";
  host.style.fontFamily = family;
  host.style.fontSize = `${fontSizePt}pt`;
  host.style.lineHeight = `${leadingPt}pt`;
  host.style.direction = frame.dir === "ltr" ? "ltr" : "rtl";
  host.style.textAlign = frame.textAlign === "justify-all" ? "justify" : (frame.textAlign ?? "");

  // In non-layout test environments (happy-dom/jsdom), clientHeight/scrollHeight are 0.
  const clientH = host.clientHeight;
  if (clientH <= 0 || host.clientWidth <= 0) return null;

  const fits = (end: number): boolean => {
    const chunk = fullText.slice(startOffset, end);
    host.textContent = chunk.endsWith("\n") ? `${chunk}\u200b` : chunk;
    return host.scrollHeight <= clientH + 1;
  };

  let result: number;
  if (fits(len)) {
    result = len;
  } else {
    let lo = startOffset + 1;
    let hi = len;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(mid)) lo = mid;
      else hi = mid - 1;
    }
    let breakAt = lo;
    if (breakAt < len && !/\s/.test(fullText[breakAt])) {
      for (let i = breakAt; i > startOffset; i -= 1) {
        if (/\s/.test(fullText[i - 1])) {
          breakAt = i;
          break;
        }
      }
    }
    result = Math.max(startOffset + 1, Math.min(len, breakAt));
  }

  host.textContent = "";
  if (domSliceCache.size >= DOM_SLICE_CACHE_LIMIT) {
    const oldest = domSliceCache.keys().next().value;
    if (oldest !== undefined) domSliceCache.delete(oldest);
  }
  domSliceCache.set(cacheKey, result);
  return result;
}

export interface MasterBoxSlice {
  page: number;
  text: string;
  startOffset: number;
  endOffset: number;
  hasOverflow: boolean;
}

export interface DistributedMasterBoxStory {
  masterFrameId: string;
  side: MasterPageSide;
  slicesByPage: Record<number, MasterBoxSlice>;
  /** Highest physical page required to display the full shared story without overflow. */
  requiredPages: number;
  hasTrailingOverflow: boolean;
}

/**
 * Returns the ordered 1-based physical pages governed by `side`.
 */
export function assignedPagesForMasterSide(
  side: MasterPageSide,
  totalPages: number,
  doubleSided: boolean,
): number[] {
  const count = Math.max(1, Math.floor(totalPages) || 1);
  if (!doubleSided) {
    if (side !== "single") return [];
    return Array.from({ length: count }, (_, i) => i + 1);
  }
  if (side === "single") return [];
  const pages: number[] = [];
  const start = side === "left" ? 1 : 2;
  for (let p = start; p <= count; p += 2) pages.push(p);
  return pages;
}

/**
 * Estimates deterministic line capacity (maxLines & charsPerLine) from a Multi-Line
 * Master Frame's geometry (mm), insets, typography font size, and Auto/point leading.
 */
export function estimateMasterBoxCapacity(frame: Pick<MasterFrame, "wMm" | "hMm" | "typography" | "textInsetsMm" | "dir">): {
  maxLines: number;
  charsPerLine: number;
} {
  const typo = frame.typography ?? {
    ...defaultDocumentSettings().typography,
    defaultRtlFontId: "jameel-noori-nastaleeq" as const,
  };
  const family = editorFontFamilyStack(typo.defaultRtlFontId);
  const leadingPt = Math.max(8, blockLeadingPt({ type: "paragraph" }, family, typo, frame.dir ?? "rtl"));
  const fontSizePt = Math.max(6, typo.bodyFontSizePt || 12);

  const insets = frame.textInsetsMm ?? { topMm: 0.8, rightMm: 0.8, bottomMm: 0.8, leftMm: 0.8 };
  const innerWidthPt = Math.max(12, (frame.wMm - insets.leftMm - insets.rightMm - 0.6) * PT_PER_MM);
  const innerHeightPt = Math.max(leadingPt, (frame.hMm - insets.topMm - insets.bottomMm - 0.6) * PT_PER_MM);

  // Calibrated fallback when real browser DOM layout isn't available (SSR / PDF / unit tests):
  // Nastaliq ligatures average ~0.26–0.32em advance; Naskh/Latin average ~0.46em.
  const isNastaliq = /nastal/i.test(family) || /nastal/i.test(typo.defaultRtlFontId);
  const avgCharWidthPt = fontSizePt * (isNastaliq ? 0.30 : 0.46);
  const charsPerLine = Math.max(4, Math.floor(innerWidthPt / avgCharWidthPt));
  const maxLines = Math.max(1, Math.floor(innerHeightPt / leadingPt));
  return { maxLines, charsPerLine };
}

/**
 * Consumes up to `maxLines` lines from `fullText` starting at `startOffset`,
 * preferring word boundaries so Urdu/English words are never torn mid-word unless
 * a single token exceeds `charsPerLine`.
 *
 * Guarantees forward progress (`endOffset > startOffset` whenever `startOffset < fullText.length`)
 * and zero lost/duplicated characters across consecutive slices.
 */
function consumeOneBoxSlice(
  fullText: string,
  startOffset: number,
  maxLines: number,
  charsPerLine: number,
): number {
  const len = fullText.length;
  if (startOffset >= len) return len;

  let cursor = startOffset;
  let linesUsed = 0;

  while (cursor < len && linesUsed < maxLines) {
    // Explicit newline immediately consumes a line.
    if (fullText[cursor] === "\n") {
      cursor += 1;
      linesUsed += 1;
      continue;
    }

    const nextNewline = fullText.indexOf("\n", cursor);
    const paraEnd = nextNewline === -1 ? len : nextNewline;
    const remainingInPara = paraEnd - cursor;

    if (remainingInPara <= charsPerLine) {
      cursor = paraEnd;
      if (cursor < len && fullText[cursor] === "\n") {
        // Only consume the trailing newline if another line remains or this closes the paragraph cleanly.
        cursor += 1;
      }
      linesUsed += 1;
      continue;
    }

    // Wrap within `charsPerLine`, backing up to the last whitespace when possible.
    const hardLimit = cursor + charsPerLine;
    let breakAt = hardLimit;
    for (let i = hardLimit; i > cursor; i -= 1) {
      if (/\s/.test(fullText[i - 1])) {
        breakAt = i;
        break;
      }
    }
    if (breakAt <= cursor) breakAt = hardLimit;
    cursor = breakAt;
    linesUsed += 1;
  }

  return Math.max(startOffset + 1, Math.min(len, cursor));
}

/**
 * Distributes ONE shared continuous text story across the repeated physical-page
 * instances of a single Multi-Line Master Text Box.
 */
export function distributeSharedMasterStory(options: {
  masterFrame: MasterFrame;
  side: MasterPageSide;
  fullText: string;
  doubleSided: boolean;
  totalPages: number;
  maxPages?: number;
  pageOverrides?: DocumentPageOverrides;
  useDomMeasurement?: boolean;
}): DistributedMasterBoxStory {
  const { masterFrame, side, fullText, doubleSided, pageOverrides } = options;
  const useDomMeasurement = options.useDomMeasurement !== false;
  const maxPages = Math.max(1, options.maxPages ?? EDITOR_MAX_PAGES);
  const defaultCap = estimateMasterBoxCapacity(masterFrame);

  // Walk demand-driven pages up to maxPages to discover exact requiredPages AND slices.
  const allPossiblePages = assignedPagesForMasterSide(
    side,
    Math.max(options.totalPages, maxPages),
    doubleSided,
  );
  const visiblePages = new Set(assignedPagesForMasterSide(side, options.totalPages, doubleSided));

  const slicesByPage: Record<number, MasterBoxSlice> = {};
  let cursor = 0;
  let requiredPages = 1;

  for (const page of allPossiblePages) {
    const ov = pageOverrides?.byPage[page]?.[masterFrame.id];
    // Per-page suppressed/deleted Multi-Line instance skips this page so the shared
    // story continues seamlessly to the next active repeated instance with zero data loss.
    if (ov?.deleted === true) {
      if (visiblePages.has(page)) {
        slicesByPage[page] = {
          page,
          text: "",
          startOffset: cursor,
          endOffset: cursor,
          hasOverflow: cursor < fullText.length,
        };
      }
      if (cursor >= fullText.length && page >= options.totalPages) break;
      continue;
    }

    const effectiveFrame =
      ov && (ov.wMm !== undefined || ov.hMm !== undefined)
        ? {
            ...masterFrame,
            wMm: ov.wMm ?? masterFrame.wMm,
            hMm: ov.hMm ?? masterFrame.hMm,
          }
        : masterFrame;
    const cap =
      effectiveFrame === masterFrame
        ? defaultCap
        : estimateMasterBoxCapacity(effectiveFrame);

    const startOffset = cursor;
    let endOffset = cursor;
    if (cursor < fullText.length) {
      const domEnd = useDomMeasurement
        ? measureMasterBoxSliceEndInDom(fullText, cursor, effectiveFrame)
        : null;
      endOffset = domEnd ?? consumeOneBoxSlice(fullText, cursor, cap.maxLines, cap.charsPerLine);
    }
    const sliceText = fullText.slice(startOffset, endOffset);
    cursor = endOffset;

    if (endOffset > startOffset && page > requiredPages) {
      requiredPages = page;
    }

    if (visiblePages.has(page)) {
      const hasOverflow = cursor < fullText.length;
      slicesByPage[page] = {
        page,
        text: sliceText,
        startOffset,
        endOffset,
        hasOverflow,
      };
    }

    if (cursor >= fullText.length && page >= options.totalPages) break;
  }

  // Ensure every visible assigned page has an entry (even when empty).
  for (const page of visiblePages) {
    if (!slicesByPage[page]) {
      slicesByPage[page] = {
        page,
        text: "",
        startOffset: fullText.length,
        endOffset: fullText.length,
        hasOverflow: false,
      };
    }
  }

  return {
    masterFrameId: masterFrame.id,
    side,
    slicesByPage,
    requiredPages,
    hasTrailingOverflow: cursor < fullText.length,
  };
}

/**
 * Resolves which physical page slice owns `globalOffset` inside a distributed
 * shared Master Story, returning `{ page, localOffset }` so focus and caret
 * transfer seamlessly when typing or backspacing crosses a page boundary.
 */
export function resolveMasterStoryPageForOffset(
  dist: DistributedMasterBoxStory,
  globalOffset: number,
  preferNextOnBoundary = true,
): { page: number; localOffset: number } | null {
  const ordered = Object.values(dist.slicesByPage).sort((a, b) => a.page - b.page);
  if (!ordered.length) return null;
  const clamped = Math.max(0, globalOffset);

  for (let i = 0; i < ordered.length; i += 1) {
    const slice = ordered[i];
    const next = ordered[i + 1];
    // Skip suppressed zero-width slices in the middle if another active slice follows.
    if (slice.startOffset === slice.endOffset && next && next.startOffset === slice.startOffset) {
      continue;
    }
    if (clamped >= slice.startOffset && clamped < slice.endOffset) {
      return { page: slice.page, localOffset: clamped - slice.startOffset };
    }
    if (clamped === slice.endOffset) {
      if (preferNextOnBoundary && next && next.startOffset === clamped && next.endOffset > next.startOffset) {
        return { page: next.page, localOffset: 0 };
      }
      return { page: slice.page, localOffset: clamped - slice.startOffset };
    }
  }

  const last = ordered[ordered.length - 1];
  return { page: last.page, localOffset: Math.max(0, last.text.length) };
}

/**
 * Splices an edit made inside one repeated page instance back into the single
 * shared story buffer without duplicating text or touching other Master Objects.
 */
export function spliceMasterStorySliceEdit(
  fullText: string,
  slice: Pick<MasterBoxSlice, "startOffset" | "endOffset">,
  nextSliceText: string,
): string {
  const start = Math.max(0, Math.min(slice.startOffset, fullText.length));
  const end = Math.max(start, Math.min(slice.endOffset, fullText.length));
  return fullText.slice(0, start) + nextSliceText + fullText.slice(end);
}

/**
 * Computes the maximum page count demanded across all active Multi-Line Master
 * shared stories (purely acyclic: depends only on Master geometry & story text).
 */
export function computeDerivedMasterFlowPages(options: {
  masterPages: DocumentMasterPages;
  masterStories: DocumentMasterStories;
  doubleSided: boolean;
  maxPages?: number;
  pageOverrides?: DocumentPageOverrides;
}): number {
  const { masterPages, masterStories, doubleSided, pageOverrides } = options;
  const maxPages = Math.max(1, options.maxPages ?? EDITOR_MAX_PAGES);
  const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
  let required = 1;

  for (const side of sides) {
    if (isMasterSideDeleted(masterPages, side)) continue;
    for (const frame of masterPages[side].frames) {
      if (!isMultiLineMasterTextBox(frame)) continue;
      const fullText = getMasterBoxStoryText(masterStories, frame.id);
      if (!fullText.length) continue;
      const dist = distributeSharedMasterStory({
        masterFrame: frame,
        side,
        fullText,
        doubleSided,
        totalPages: 1,
        maxPages,
        pageOverrides,
      });
      if (dist.requiredPages > required) required = dist.requiredPages;
    }
  }
  return Math.min(maxPages, required);
}

/** Returns the 0-based paragraph index containing `offset` inside `fullText`. */
export function paragraphIndexAtOffset(fullText: string, offset: number): number {
  const clamped = Math.max(0, Math.min(offset, fullText.length));
  let count = 0;
  for (let i = 0; i < clamped; i += 1) {
    if (fullText[i] === "\n") count += 1;
  }
  return count;
}

/**
 * Extracts the per-paragraph alignments for a page's `slice` from the shared
 * `LinkedStory.paragraphs`, returning `undefined` if no paragraph in the slice
 * carries an explicit alignment override (so frame-level `textAlign` applies).
 */
export function sliceParagraphAlignsForPage(
  story: Pick<LinkedStory, "paragraphs"> | undefined,
  fullText: string,
  slice: Pick<MasterBoxSlice, "startOffset" | "text">,
  fallbackAlign?: ParagraphAlign,
): ParagraphAlign[] | undefined {
  if (!story || !story.paragraphs.some((p) => p.align !== undefined)) return undefined;
  const startPara = paragraphIndexAtOffset(fullText, slice.startOffset);
  const lineCount = slice.text.split("\n").length;
  const fallback: ParagraphAlign = fallbackAlign ?? "right";
  const result: ParagraphAlign[] = [];
  let hasAny = false;
  for (let i = 0; i < lineCount; i += 1) {
    const explicit = story.paragraphs[startPara + i]?.align;
    if (explicit !== undefined) hasAny = true;
    result.push(explicit ?? fallback);
  }
  return hasAny ? result : undefined;
}

/**
 * Materializes resolved Master Objects + normal frames into concrete per-page
 * `StudioFrame[]` in unified stacking order for Browser Print and Server PDF export.
 *
 * - Single-Line Master boxes resolve `{{PAGE}}` / `{{PAGES}}` per physical page.
 * - Multi-Line Master boxes carry their exact slice from the shared story.
 * - Deleted Master sides & per-page deleted/geometry overrides are honored.
 */
export function materializeDocumentFramesForPages(options: {
  masterPages: DocumentMasterPages;
  masterStories: DocumentMasterStories;
  pageOverrides: DocumentPageOverrides;
  normalFrames: readonly StudioFrame[];
  doubleSided: boolean;
  totalPages: number;
  firstPageNumber?: number;
  pageNumberStyle?: PageNumberStyle;
  typographicPreferences?: TypographicPreferences;
}): StudioFrame[] {
  const totalPages = Math.max(1, Math.floor(options.totalPages) || 1);
  const sides: MasterPageSide[] = options.doubleSided ? ["left", "right"] : ["single"];

  // Precompute shared Multi-Line distributions once per Master Object (not per page).
  const distributions = new Map<string, DistributedMasterBoxStory>();
  for (const side of sides) {
    if (isMasterSideDeleted(options.masterPages, side)) continue;
    for (const frame of options.masterPages[side].frames) {
      if (!isMultiLineMasterTextBox(frame)) continue;
      const fullText = getMasterBoxStoryText(options.masterStories, frame.id);
      distributions.set(
        frame.id,
        distributeSharedMasterStory({
          masterFrame: frame,
          side,
          fullText,
          doubleSided: options.doubleSided,
          totalPages,
          maxPages: Math.max(EDITOR_MAX_PAGES, totalPages),
          pageOverrides: options.pageOverrides,
        }),
      );
    }
  }

  const output: StudioFrame[] = [];
  for (let page = 1; page <= totalPages; page += 1) {
    const stack = resolvePageRenderStack({
      page,
      doubleSided: options.doubleSided,
      masterPages: options.masterPages,
      normalFrames: options.normalFrames,
      overrides: options.pageOverrides,
    });
    for (const item of stack) {
      if (item.source === "normal") {
        output.push(item.frame);
        continue;
      }
      const mf = item.frame;
      let resolvedText = mf.text;
      let resolvedRuns = mf.textRuns;
      let resolvedParagraphAligns = mf.paragraphAligns;
      let resolvedTypography = mf.typography;
      let resolvedTextColor = mf.textColor;
      if (isSingleLineMasterTextBox(mf)) {
        const resolved = resolveMasterSingleLineResolvedRuns(mf, {
          physicalPage: page,
          totalPages,
          firstPageNumber: options.firstPageNumber,
          defaultScript: options.masterPages.defaultNumberScript,
          pageNumberStyle: options.pageNumberStyle,
        });
        resolvedText = resolved.text;
        resolvedRuns = resolved.textRuns;
        if (options.typographicPreferences) {
          const baseTypo = resolvedTypography ?? {
            ...defaultDocumentSettings().typography,
            defaultRtlFontId: "jameel-noori-nastaleeq" as const,
          };
          if (!baseTypo.preferences) {
            resolvedTypography = { ...baseTypo, preferences: options.typographicPreferences };
          }
        }
      } else if (isMultiLineMasterTextBox(mf)) {
        const slice = distributions.get(mf.id)?.slicesByPage[page];
        resolvedText = slice?.text ?? "";
        resolvedRuns = undefined;
        const story = options.masterStories.masterBoxStories[mf.id];
        if (story) {
          const fullText = getMasterBoxStoryText(options.masterStories, mf.id);
          if (slice) {
            resolvedParagraphAligns = sliceParagraphAlignsForPage(
              story,
              fullText,
              slice,
              mf.textAlign ?? (mf.dir === "ltr" ? "left" : "right"),
            );
          }
          if (!resolvedTypography && story.typography) resolvedTypography = story.typography;
          if (!resolvedTextColor && story.textColor) resolvedTextColor = story.textColor;
        }
      }
      output.push({
        ...mf,
        id: `__master_p${page}_${mf.id}`,
        page,
        text: resolvedText,
        ...(resolvedTypography ? { typography: resolvedTypography } : {}),
        ...(resolvedTextColor ? { textColor: resolvedTextColor } : {}),
        ...(resolvedParagraphAligns ? { paragraphAligns: resolvedParagraphAligns } : { paragraphAligns: undefined }),
        ...(resolvedRuns ? { textRuns: resolvedRuns } : { textRuns: undefined }),
        // Master boxes in Phase 1 are overlays/containers and must not alter normal Run Around.
        runAround: false,
      });
    }
  }
  return output;
}
