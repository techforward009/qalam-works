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
  resolveMasterSingleLineText,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
} from "./masterPages";
import { getMasterBoxStoryText, type DocumentMasterStories } from "./linkedStories";
import { resolvePageRenderStack, type DocumentPageOverrides } from "./pageStacking";

const PT_PER_MM = 72 / 25.4;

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

  // Urdu/Arabic Nastaliq glyphs average ~0.46em advance; conservative 0.52em avoids clipping.
  const avgCharWidthPt = fontSizePt * 0.52;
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
}): DistributedMasterBoxStory {
  const { masterFrame, side, fullText, doubleSided, pageOverrides } = options;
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

    const cap =
      ov && (ov.wMm !== undefined || ov.hMm !== undefined)
        ? estimateMasterBoxCapacity({
            ...masterFrame,
            wMm: ov.wMm ?? masterFrame.wMm,
            hMm: ov.hMm ?? masterFrame.hMm,
          })
        : defaultCap;

    const startOffset = cursor;
    const endOffset = cursor < fullText.length
      ? consumeOneBoxSlice(fullText, cursor, cap.maxLines, cap.charsPerLine)
      : cursor;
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
      if (isSingleLineMasterTextBox(mf)) {
        resolvedText = resolveMasterSingleLineText(mf, {
          physicalPage: page,
          totalPages,
          firstPageNumber: options.firstPageNumber,
          defaultScript: options.masterPages.defaultNumberScript,
        });
      } else if (isMultiLineMasterTextBox(mf)) {
        resolvedText = distributions.get(mf.id)?.slicesByPage[page]?.text ?? "";
      }
      output.push({
        ...mf,
        id: `__master_p${page}_${mf.id}`,
        page,
        text: resolvedText,
        // Master boxes in Phase 1 are overlays/containers and must not alter normal Run Around.
        runAround: false,
      });
    }
  }
  return output;
}
