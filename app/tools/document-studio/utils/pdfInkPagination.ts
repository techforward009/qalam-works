import { inflateSync } from "node:zlib";
import { firstLinePaintShift, topEdgeInkShift } from "./firstLinePaint";
import { filterPrintableFrames } from "./printableFrames";
import { runAroundBrowserProgram } from "../extensions/RunAroundLayout";
import { runAroundContentExclusionPx, type RunAroundBox, type RunAroundRect } from "./runAroundFlow";
import type { Page } from "puppeteer-core";
export const PDF_TABLE_SELECTOR = "table.qalam-document-table,table[data-pdf-table]";
export const isPdfTableBlock = (tagName: string) => tagName.toUpperCase() === "TABLE";

export interface DecodedPngPixels {
  width: number;
  height: number;
  bpp: 3 | 4;
  data: Uint8Array;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * Decodes an uncompressed-metadata RGB/RGBA 8-bit PNG directly in Node.js so
 * strip ink scanning avoids base64 IPC and Chromium Canvas GC pauses.
 */
export function decodePngPixels(buf: Uint8Array): DecodedPngPixels | null {
  if (buf.length < 33) return null;
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    if (buf[i] !== PNG_MAGIC[i]) return null;
  }
  try {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let pos = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let compression = -1;
    let filterMethod = -1;
    let interlace = -1;
    let sawIhdr = false;
    const idats: Uint8Array[] = [];
    while (pos + 12 <= buf.length) {
      const len = view.getUint32(pos);
      const dataStart = pos + 8;
      if (dataStart + len + 4 > buf.length) return null;
      const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
      if (type === "IHDR") {
        if (len < 13) return null;
        width = view.getUint32(dataStart);
        height = view.getUint32(dataStart + 4);
        bitDepth = buf[dataStart + 8];
        colorType = buf[dataStart + 9];
        compression = buf[dataStart + 10];
        filterMethod = buf[dataStart + 11];
        interlace = buf[dataStart + 12];
        sawIhdr = true;
      } else if (type === "IDAT") {
        idats.push(buf.subarray(dataStart, dataStart + len));
      } else if (type === "IEND") {
        break;
      }
      pos = dataStart + len + 4;
    }
    if (
      !sawIhdr ||
      width <= 0 ||
      height <= 0 ||
      bitDepth !== 8 ||
      (colorType !== 2 && colorType !== 6) ||
      compression !== 0 ||
      filterMethod !== 0 ||
      interlace !== 0 ||
      !idats.length
    ) {
      return null;
    }
    const bpp: 3 | 4 = colorType === 6 ? 4 : 3;
    const stride = width * bpp;
    const raw = inflateSync(Buffer.concat(idats));
    if (raw.length < height * (stride + 1)) return null;
    const out = new Uint8Array(height * stride);
    for (let y = 0; y < height; y += 1) {
      const srcOff = y * (stride + 1);
      const filter = raw[srcOff];
      const rowOff = y * stride;
      const prevOff = (y - 1) * stride;
      if (filter === 0) {
        out.set(raw.subarray(srcOff + 1, srcOff + 1 + stride), rowOff);
      } else if (filter === 1) {
        for (let i = 0; i < stride; i += 1) {
          out[rowOff + i] = (raw[srcOff + 1 + i] + (i >= bpp ? out[rowOff + i - bpp] : 0)) & 0xff;
        }
      } else if (filter === 2) {
        for (let i = 0; i < stride; i += 1) {
          out[rowOff + i] = (raw[srcOff + 1 + i] + (y > 0 ? out[prevOff + i] : 0)) & 0xff;
        }
      } else if (filter === 3) {
        for (let i = 0; i < stride; i += 1) {
          const a = i >= bpp ? out[rowOff + i - bpp] : 0;
          const b = y > 0 ? out[prevOff + i] : 0;
          out[rowOff + i] = (raw[srcOff + 1 + i] + ((a + b) >> 1)) & 0xff;
        }
      } else if (filter === 4) {
        for (let i = 0; i < stride; i += 1) {
          const a = i >= bpp ? out[rowOff + i - bpp] : 0;
          const b = y > 0 ? out[prevOff + i] : 0;
          const c = i >= bpp && y > 0 ? out[prevOff + i - bpp] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          out[rowOff + i] = (raw[srcOff + 1 + i] + pr) & 0xff;
        }
      } else {
        return null;
      }
    }
    return { width, height, bpp, data: out };
  } catch {
    return null;
  }
}

export function scanStripInkBounds(
  decoded: DecodedPngPixels,
  top: number,
  h: number,
  stripLines: ReadonlyArray<{ index: number; frameTop: number; frameBottom: number }>,
): Array<{ index: number; min: number | null; max: number | null; left: number | null; right: number | null }> {
  const { width: canvasWidth, height: canvasHeight, bpp, data } = decoded;
  const scale = canvasHeight / h;
  const u32 = bpp === 4 && (data.byteOffset & 3) === 0
    ? new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2)
    : null;
  return stripLines.map(line => {
    const yStart = Math.max(0, Math.floor((line.frameTop - top) * scale));
    const yEnd = Math.min(canvasHeight, Math.ceil((line.frameBottom - top) * scale));
    let minY = -1, maxY = -1, minX = canvasWidth, maxX = -1;
    for (let y = yStart; y < yEnd; y += 1) {
      const rowOffset = y * canvasWidth;
      for (let x = 0; x < canvasWidth; x += 1) {
        const idx = rowOffset + x;
        if (u32 && u32[idx] === 0xffffffff) continue;
        const at = u32 ? idx << 2 : idx * bpp;
        if (data[at] < 250 || data[at + 1] < 250 || data[at + 2] < 250) {
          if (minY === -1) minY = y;
          maxY = y;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    return minY === -1
      ? { index: line.index, min: null, max: null, left: null, right: null }
      : { index: line.index, min: top + minY / scale, max: top + (maxY + 1) / scale, left: minX / scale, right: (maxX + 1) / scale };
  });
}


export interface InkLine {
  block: number; heading: boolean; baseline: number; offset: number;
  frameTop: number; frameBottom: number; frameLeft: number; frameRight: number;
  inkTop: number; inkBottom: number; inkLeft: number; inkRight: number;
  metricTop: number; metricBottom: number;
  boxTop?: number; boxBottom?: number;
  paintBoxTop?: number;
  horizontalShift?: number;
  blank?: boolean;
  text?: string;
  forceBreak?: boolean;
  image?: boolean;
  tableCells?: Array<{
    index: number;
    text: string;
    frameLeft: number;
    frameRight: number;
    width: number;
    top: number;
    bottom: number;
  }>;
}
export interface InkPlacement { page: number; baseline: number }
/** CSS top used when painting a measured line back onto the PDF page. */
export function inkLinePaintTop(line: Pick<InkLine, "offset">, placement: InkPlacement): number {
  return placement.baseline - line.offset;
}
/** Use the visual line box, not the parent block, so wrap beside a float is preserved. */
export function visualLineFrame(
  originLeft: number,
  blockLeft: number,
  blockWidth: number,
  lineLeft: number,
  lineWidth: number,
): { left: number; width: number } {
  if (!(lineWidth > 1) || !Number.isFinite(lineLeft) || !Number.isFinite(lineWidth)) {
    return { left: blockLeft - originLeft, width: blockWidth };
  }
  return { left: lineLeft - originLeft, width: lineWidth };
}
/** Float exclusion includes margins. getBoundingClientRect is border-box only. */
export function floatExclusionBox(
  border: { top: number; right: number; bottom: number; left: number },
  margin: { top: number; right: number; bottom: number; left: number },
): { top: number; right: number; bottom: number; left: number } {
  return {
    top: border.top - margin.top,
    right: border.right + margin.right,
    bottom: border.bottom + margin.bottom,
    left: border.left - margin.left,
  };
}
export function baselineBesideFloat(baseline: number, exclusionTop: number, exclusionBottom: number): boolean {
  return baseline >= exclusionTop - 1 && baseline <= exclusionBottom + 1;
}
/** Wrap column beside a float. Independent of glyph-ink client rects, which hang through Nastaliq. */
export function wrapFrameBesideFloat(
  originLeft: number,
  blockLeft: number,
  blockWidth: number,
  exclusionLeft: number,
  exclusionRight: number,
  side: "left" | "right",
): { left: number; width: number } | null {
  if (side === "right") {
    const width = exclusionLeft - blockLeft;
    if (!(width > 8) || width >= blockWidth - 8) return null;
    return { left: blockLeft - originLeft, width };
  }
  const width = blockLeft + blockWidth - exclusionRight;
  if (!(width > 8) || width >= blockWidth - 8) return null;
  return { left: exclusionRight - originLeft, width };
}
export const PDF_MEASUREMENT_LIMITS = { visualLines: 300, stagingHeight: 40_000 } as const;
export const PDF_INK_EDGE_GUARD = 1;
/** Allow up to 1 CSS pixel of rasterization overshoot without treating it as overflow. */
export const PDF_INK_HORIZONTAL_EPSILON = 1;
const CSS_PX_PER_MM = 96 / 25.4;

export function mmToCssPx(mm: number): number {
  return mm * CSS_PX_PER_MM;
}

export function assertPdfMeasurementLimits(visualLines: number, stagingHeight: number): void {
  if (visualLines > PDF_MEASUREMENT_LIMITS.visualLines) throw new Error(`PDF measurement exceeds the supported ${PDF_MEASUREMENT_LIMITS.visualLines} visual-line limit; export blocked`);
  if (stagingHeight > PDF_MEASUREMENT_LIMITS.stagingHeight) throw new Error(`PDF measurement exceeds the supported ${PDF_MEASUREMENT_LIMITS.stagingHeight}px staging limit; export blocked`);
}

export function fitHorizontalInk(
  inkLeft: number,
  inkRight: number,
  contentWidthPx: number,
  index: number,
  text?: string,
  frameLeft = inkLeft,
  frameRight = inkRight,
  leftMarginPx = 0,
  rightMarginPx = 0,
): number {
  const epsilon = PDF_INK_HORIZONTAL_EPSILON;
  if (frameLeft < -epsilon || frameRight > contentWidthPx + epsilon) {
    throw new Error(`PDF glyph ink cannot fit the printable horizontal boundary for line ${index} (${JSON.stringify(text)}): ${inkLeft}..${inkRight} in 0..${contentWidthPx}; export blocked`);
  }
  if (inkLeft < -leftMarginPx - epsilon || inkRight > contentWidthPx + rightMarginPx + epsilon) {
    throw new Error(`PDF glyph ink cannot fit the printable horizontal boundary for line ${index} (${JSON.stringify(text)}): ${inkLeft}..${inkRight} in 0..${contentWidthPx}; export blocked`);
  }
  return 0;
}

/** Fit the authored line boxes, allowing ink overlap for small point leading; paint only the first line differently.
 *  Body paragraphs fill the remaining page and may split. Headings stay with the next line.
 *  A trailing blank caret paragraph must not mint an extra last page. */
export function placeInkLines(lines: InkLine[], height: number): InkPlacement[] {
  const edgeGuard = 1;
  let page = 0, shift = 0;
  const placements = lines.map((line, index) => {
    const relativeTop = line.boxTop ?? line.inkTop;
    const relativeBottom = line.boxBottom ?? line.inkBottom;
    const top = line.baseline + relativeTop, bottom = line.baseline + relativeBottom;
    if (!line.image && relativeBottom - relativeTop > height - edgeGuard * 2) throw new Error("PDF visual line is taller than the configured printable page; export blocked");
    // Fit follows line pitch, never glyph overflow. Paint-only offsets cannot
    // change page membership, heading keeps, or authored page breaks.
    if (index === 0 && top < edgeGuard) shift = edgeGuard - top;
    let end = index;
    if (line.heading) {
      while (end + 1 < lines.length && lines[end + 1].block === line.block) end++;
      if (end + 1 < lines.length) end++;
    }
    const groupBottom = lines[end].baseline + (lines[end].boxBottom ?? lines[end].inkBottom);
    const keepHeading = line.heading && (index === 0 || lines[index - 1].block !== line.block) && groupBottom - top <= height / 3;
    const trailingBlank = Boolean(line.blank) && !line.image && lines.slice(index).every(item => item.blank && !item.image);
    let placedBaseline = line.baseline + shift;
    if (index > 0 && line.forceBreak) {
      page++;
      shift = edgeGuard - top;
      placedBaseline = line.baseline + shift;
    } else if (index > 0 && trailingBlank) {
      if (bottom + shift > height - edgeGuard) placedBaseline = height - edgeGuard - relativeBottom;
    } else if (index > 0 && (bottom + shift > height - edgeGuard || (keepHeading && groupBottom + shift > height - edgeGuard))) {
      page++;
      shift = edgeGuard - top;
      placedBaseline = line.baseline + shift;
    }
    return { page, baseline: placedBaseline };
  });
  return placements.map((placement, index) => {
    if (index > 0 && placements[index - 1].page === placement.page) {
      const line=lines[index];
      if(line.image)return placement;
      return {...placement,baseline:placement.baseline+topEdgeInkShift(placement.baseline+line.inkTop,placement.baseline+line.inkBottom,0,height,edgeGuard)};
    }
    const line = lines[index], boxTop = line.paintBoxTop ?? line.boxTop;
    if (boxTop === undefined || line.image) return placement;
    const next = placements[index + 1];
    const nextTop = next?.page === placement.page ? next.baseline + (lines[index + 1].boxTop ?? lines[index + 1].inkTop) : Infinity;
    const paintShift = firstLinePaintShift(
      placement.baseline + boxTop, placement.baseline + line.inkTop,
      placement.baseline + Math.max(line.inkBottom,line.boxBottom ?? line.inkBottom),
      0, height, placement.baseline + (line.boxTop ?? boxTop), edgeGuard, nextTop,
    );
    return { ...placement, baseline: placement.baseline + paintShift };
  });
}

/** Runs in Chromium. Clone the already wrapped lines, retaining their inline ancestors. */
export async function collectInkLines(limits = { visualLines: 300, stagingHeight: 40_000 }): Promise<InkLine[]> {
  await document.fonts.ready;
  const context = document.createElement("canvas").getContext("2d")!;
  const sharedRange = document.createRange();
  const textNodes = (root: Node): Text[] => {
    const result: Text[] = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) result.push(node as Text);
    return result;
  };
  const relativeVisualTop = (parent: HTMLElement | null, block: Element | null): number => {
    let visualTop = 0;
    for (let el: HTMLElement | null = parent; el && el !== block; el = el.parentElement) {
      const computed = getComputedStyle(el);
      if (computed.position !== "relative") continue;
      const top = parseFloat(computed.top);
      if (Number.isFinite(top)) visualTop += top;
    }
    return visualTop;
  };
  const baseline = (node: Text, start: number, end: number) => {
    const style = getComputedStyle(node.parentElement!);
    context.font = style.font;
    context.direction = style.direction as CanvasDirection;
    sharedRange.setStart(node, start); sharedRange.setEnd(node, end);
    const block = node.parentElement?.closest("p,h1,h2,h3,h4,li") ?? null;
    const visualTop = relativeVisualTop(node.parentElement, block);
    return sharedRange.getBoundingClientRect().top - visualTop + context.measureText(node.data.slice(start, end)).fontBoundingBoxAscent;
  };
  const blockSelector = "p,h1,h2,h3,h4,li";
  const documentText = (root: Node) => textNodes(root)
    .filter(node => Boolean(node.parentElement?.closest(blockSelector)))
    .map(node => node.data)
    .join("");
  const snapshots: Array<{ element: HTMLElement; baseline: number; block: number; heading: boolean; left: number; width: number; fontHeight: number; inkAscent: number; inkDescent: number; blank?: boolean; forceBreak?: boolean; image?: boolean; tableCells?: InkLine["tableCells"] }> = [];
  const origin = document.body.getBoundingClientRect();
  const quotes = Array.from(document.querySelectorAll("blockquote"));
  const sourceLists = Array.from(document.querySelectorAll<HTMLElement>("ul,ol"));
  const sourceListItems = Array.from(document.querySelectorAll<HTMLElement>("li"));
  const originalText = documentText(document.body);
  const breakSelector = ".qalam-page-break, .qalam-section-break-next-page";
  const imageSelector = "figure.qalam-document-image";
  const tableSelector = "table.qalam-document-table,table[data-pdf-table]";
  const ordered = Array.from(document.querySelectorAll<HTMLElement>(`${blockSelector},${imageSelector},${breakSelector},${tableSelector}`))
    .filter(element => element.matches(tableSelector) || !element.closest(tableSelector));
  let pendingForce = false;
  let blockIndex = -1;
  for (const block of ordered) {
    if (block.matches(breakSelector)) {
      pendingForce = true;
      continue;
    }
    const forceBreak = pendingForce;
    pendingForce = false;
    blockIndex += 1;
    if (block.matches(tableSelector)) {
      const rect = block.getBoundingClientRect();
      const source = block.cloneNode(true) as HTMLElement;
      source.dataset.pdfTable = "true";
      source.style.cssText += `;position:absolute;display:table;table-layout:fixed;border-collapse:collapse;margin:0;width:${rect.width}px;min-height:${rect.height}px;direction:${getComputedStyle(block).direction};`;
      const originals = block.querySelectorAll<HTMLElement>("td,th");
      source.querySelectorAll<HTMLElement>("td,th").forEach((cell, index) => {
        const style = getComputedStyle(originals[index] ?? block);
        cell.style.cssText += `;border-top:${style.borderTop};border-right:${style.borderRight};border-bottom:${style.borderBottom};border-left:${style.borderLeft};background-color:${style.backgroundColor};box-sizing:border-box;direction:${style.direction};text-align:${style.textAlign};font-family:${style.fontFamily};font-size:${style.fontSize};font-weight:${style.fontWeight};padding:${style.padding};`;
      });
      const tableCells = Array.from(originals).map((cell, idx) => {
        const cRect = cell.getBoundingClientRect();
        return {
          index: idx,
          text: cell.textContent?.trim() ?? "",
          frameLeft: cRect.left - origin.left,
          frameRight: cRect.right - origin.left,
          width: cRect.width,
          top: cRect.top,
          bottom: cRect.bottom,
        };
      });
      snapshots.push({ element: source, baseline: rect.top, block: blockIndex, heading: false,
        left: rect.left - origin.left, width: rect.width, fontHeight: Math.max(1, rect.height),
        inkAscent: 0, inkDescent: Math.max(1, rect.height), forceBreak, image: true,
        tableCells });
      continue;
    }
    if (block.matches(imageSelector)) {
      const rect = block.getBoundingClientRect();
      const source = block.cloneNode(true) as HTMLElement;
      source.style.cssText += `;position:absolute;display:block;margin:0;padding:0;border:0;width:${rect.width}px;height:${rect.height}px;`;
      // Images have no text baseline. Anchor at the source box top so reconstruction
      // cannot shift the figure up over preceding text.
      snapshots.push({ element: source, baseline: rect.top, block: blockIndex, heading: false, left: rect.left - origin.left, width: rect.width, fontHeight: Math.max(1, rect.height), inkAscent: 0, inkDescent: Math.max(1, rect.height), forceBreak, blank: true, image: true });
      continue;
    }
    const nodes = textNodes(block).filter(node => node.parentElement!.closest(blockSelector) === block);
    const rect = block.getBoundingClientRect(), style = getComputedStyle(block);
    const source = block.cloneNode(true) as HTMLElement;
    const listPath: Array<{ list: number; item: number; tag: "UL" | "OL"; start: number; value: number }> = [];
    let ancestor: HTMLElement | null = block.tagName === "LI" ? block : block.parentElement;
    while (ancestor) {
      if (ancestor.tagName === "LI") {
        const list = ancestor.parentElement;
        if (list && (list.tagName === "UL" || list.tagName === "OL")) {
          const siblings = Array.from(list.children).filter(child => child.tagName === "LI");
          const start = Number(list.getAttribute("start") ?? 1);
          listPath.unshift({ list: sourceLists.indexOf(list), item: sourceListItems.indexOf(ancestor), tag: list.tagName as "UL" | "OL", start, value: Number(ancestor.getAttribute("value") ?? start + siblings.indexOf(ancestor)) });
        }
      }
      ancestor = ancestor.parentElement;
    }
    if (listPath.length) source.dataset.pdfListPath = JSON.stringify(listPath);
    // Child blocks are captured in their own source order. Removing them from
    // this clone prevents a parent list item from duplicating or reordering
    // nested lists and later paragraphs.
    source.querySelectorAll(blockSelector).forEach(child => child.remove());
    if (!nodes.some(node => node.data.includes(" ") || node.data.trim().length > 0)) {
      context.font = style.font;
      const metric = context.measureText(" ");
      const lineHeight = parseFloat(style.lineHeight) || rect.height || metric.fontBoundingBoxAscent + metric.fontBoundingBoxDescent;
      source.replaceChildren();
      source.dataset.pdfBlankParagraph = "true";
      source.append(document.createElement("br"));
      source.querySelector("br")!.dataset.pdfPreservedBreak = "blank-paragraph";
      source.style.cssText += `;position:absolute;display:block;margin:0;padding:0;border:0;width:${rect.width}px;height:${lineHeight}px;white-space:pre;`;
      snapshots.push({ element: source, baseline: rect.top + metric.fontBoundingBoxAscent, block: blockIndex, heading: false, left: rect.left - origin.left, width: rect.width, fontHeight: lineHeight, inkAscent: 0, inkDescent: 0, blank: true, forceBreak });
      continue;
    }
    const groups: Array<{ start: number; end: number; baseline: number }> = [];
    let offset = 0, fontHeight = 0, inkAscent = 0, inkDescent = 0;
    let pendingWhitespaceStart: number | null = null;
    for (const node of nodes) {
      const runStyle = getComputedStyle(node.parentElement!);
      context.font = runStyle.font;
      context.direction = runStyle.direction as CanvasDirection;
      const font = context.measureText(node.data);
      fontHeight = Math.max(fontHeight, font.fontBoundingBoxAscent + font.fontBoundingBoxDescent);
      inkAscent = Math.max(inkAscent, font.actualBoundingBoxAscent);
      inkDescent = Math.max(inkDescent, font.actualBoundingBoxDescent);
      const nodeVisualTop = relativeVisualTop(node.parentElement, block);
      const nodeAscent = font.fontBoundingBoxAscent;
      const cpStarts: number[] = [];
      for (let i = 0; i < node.length;) {
        cpStarts.push(i);
        i += (node.data.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
      }
      cpStarts.push(node.length);
      const charBaseline = (cpIndex: number): number => {
        sharedRange.setStart(node, cpStarts[cpIndex]);
        sharedRange.setEnd(node, cpStarts[cpIndex + 1]);
        return sharedRange.getBoundingClientRect().top - nodeVisualTop + nodeAscent;
      };
      const pushCharGroup = (cpIndex: number) => {
        const y = charBaseline(cpIndex);
        const group = groups.at(-1);
        if (!group || Math.abs(group.baseline - y) > 1) {
          groups.push({ start: pendingWhitespaceStart ?? offset + cpStarts[cpIndex], end: offset + cpStarts[cpIndex + 1], baseline: y });
          pendingWhitespaceStart = null;
        } else {
          group.end = offset + cpStarts[cpIndex + 1];
        }
      };
      const scanSegment = (lo: number, hi: number) => {
        if (hi - lo <= 1) {
          if (lo < hi) pushCharGroup(lo);
          return;
        }
        sharedRange.setStart(node, cpStarts[lo]);
        sharedRange.setEnd(node, cpStarts[hi]);
        const rects = sharedRange.getClientRects();
        let minTop = Infinity, maxTop = -Infinity;
        for (let r = 0; r < rects.length; r += 1) {
          const rect = rects[r];
          if (rect.height <= 0 && rect.width <= 0) continue;
          if (rect.top < minTop) minTop = rect.top;
          if (rect.top > maxTop) maxTop = rect.top;
        }
        if (rects.length > 0 && Number.isFinite(minTop) && maxTop - minTop <= 0.5) {
          const yLo = charBaseline(lo);
          const yHi = charBaseline(hi - 1);
          const minY = minTop - nodeVisualTop + nodeAscent;
          const maxY = maxTop - nodeVisualTop + nodeAscent;
          if (Math.abs(yLo - yHi) <= 0.5 && Math.abs(yLo - minY) <= 1 && Math.abs(yLo - maxY) <= 1) {
            const group = groups.at(-1);
            if (group && Math.abs(group.baseline - yLo) <= 1 && Math.abs(group.baseline - yHi) <= 1 && Math.abs(group.baseline - minY) <= 1 && Math.abs(group.baseline - maxY) <= 1) {
              group.end = offset + cpStarts[hi];
              return;
            }
            if (!group || (Math.abs(group.baseline - yLo) > 1 && Math.abs(group.baseline - yHi) > 1 && Math.abs(group.baseline - minY) > 1 && Math.abs(group.baseline - maxY) > 1)) {
              groups.push({ start: pendingWhitespaceStart ?? offset + cpStarts[lo], end: offset + cpStarts[hi], baseline: yLo });
              pendingWhitespaceStart = null;
              return;
            }
          }
        }
        const mid = (lo + hi) >> 1;
        scanSegment(lo, mid);
        scanSegment(mid, hi);
      };
      const cpCount = cpStarts.length - 1;
      let segStart = 0;
      for (let k = 0; k < cpCount; k += 1) {
        const ch = node.data.slice(cpStarts[k], cpStarts[k + 1]);
        if (ch !== " " && /^\s$/u.test(ch)) {
          if (segStart < k) scanSegment(segStart, k);
          const previous = groups.at(-1);
          if (previous) previous.end = offset + cpStarts[k + 1];
          else if (pendingWhitespaceStart === null) pendingWhitespaceStart = offset + cpStarts[k];
          segStart = k + 1;
        }
      }
      if (segStart < cpCount) scanSegment(segStart, cpCount);
      offset += node.length;
    }
    const locateOriginal = (position: number): [Text, number] => {
      let remaining = position;
      for (const node of nodes) {
        if (remaining <= node.length) return [node, remaining];
        remaining -= node.length;
      }
      const last = nodes[nodes.length - 1];
      return [last, last.length];
    };
    const lineBox = (group: { start: number; end: number; baseline: number }) => {
      try {
        const [startNode, startOffset] = locateOriginal(group.start);
        const [endNode, endOffset] = locateOriginal(Math.max(group.start, group.end));
        sharedRange.setStart(startNode, startOffset);
        sharedRange.setEnd(endNode, endOffset);
        const rects = Array.from(sharedRange.getClientRects()).filter(item => item.width > 1 && item.height > 0);
        if (!rects.length) return { left: rect.left, width: rect.width };
        return rects.reduce((best, item) => {
          const distance = Math.abs(item.top + item.height / 2 - group.baseline);
          const bestDistance = Math.abs(best.top + best.height / 2 - group.baseline);
          return distance < bestDistance ? item : best;
        });
      } catch {
        return { left: rect.left, width: rect.width };
      }
    };
    const wrapFloats = Array.from(document.querySelectorAll<HTMLElement>("figure.qalam-document-image.image-wrap")).map(figure => {
      const border = figure.getBoundingClientRect();
      const floatStyle = getComputedStyle(figure);
      const exclusion = {
        top: border.top - (parseFloat(floatStyle.marginTop) || 0),
        right: border.right + (parseFloat(floatStyle.marginRight) || 0),
        bottom: border.bottom + (parseFloat(floatStyle.marginBottom) || 0),
        left: border.left - (parseFloat(floatStyle.marginLeft) || 0),
      };
      const side: "left" | "right" = figure.classList.contains("image-left") || floatStyle.cssFloat === "left" ? "left" : "right";
      return { side, ...exclusion };
    });
    const blockHasRunAround = Boolean(block.querySelector("[data-print-run-around]"));
    const blockPadLeft = blockHasRunAround ? (parseFloat(style.paddingLeft) || 0) : 0;
    const blockPadRight = blockHasRunAround ? (parseFloat(style.paddingRight) || 0) : 0;
    for (const [index, group] of groups.entries()) {
      const element = source.cloneNode(true) as HTMLElement, cloned = textNodes(element);
      const locate = (position: number): [Text, number] => {
        for (const node of cloned) { if (position <= node.length) return [node, position]; position -= node.length; }
        return [cloned[cloned.length - 1], cloned[cloned.length - 1].length];
      };
      const locateStart = (position: number): [Text, number] => {
        for (const node of cloned) { if (node.length > 0 && position < node.length) return [node, position]; position -= node.length; }
        return [cloned[cloned.length - 1], cloned[cloned.length - 1].length];
      };
      const [endNode, endOffset] = locate(group.end);
      const after = document.createRange(); after.selectNodeContents(element); after.setStart(endNode, endOffset); after.deleteContents();
      const [startNode, startOffset] = blockHasRunAround ? locateStart(group.start) : locate(group.start);
      const before = document.createRange(); before.selectNodeContents(element);
      let keepFrom: Node | null = null;
      if (blockHasRunAround && startOffset === 0) {
        let cursor: Node | null = startNode;
        while (cursor && cursor !== element) {
          let prev: Node | null = cursor.previousSibling;
          while (prev && prev.nodeType === 3 && !(prev as Text).data.length) prev = prev.previousSibling;
          if (!prev) {
            cursor = cursor.parentNode;
            continue;
          }
          if (prev.nodeType === 1) {
            const el = prev as Element;
            const ra = el.getAttribute("data-print-run-around");
            if (ra === "gap" || (el.tagName === "BR" && !ra)) {
              keepFrom = prev;
              cursor = prev;
              continue;
            }
          }
          break;
        }
      }
      if (keepFrom) before.setEndBefore(keepFrom);
      else before.setEnd(startNode, startOffset);
      before.deleteContents();
      element.querySelectorAll('[data-print-run-around="skip"], [data-print-run-around="tail"], [data-print-run-around="break"]').forEach(node => node.remove());
      element.querySelectorAll("br").forEach(br => {
        const marker = document.createElement("span");
        marker.dataset.pdfPreservedBreak = "hard-break";
        marker.style.display = "none";
        br.replaceWith(marker);
      });
      for (const property of ["font-family", "font-size", "font-weight", "font-style", "line-height", "color", "direction", "text-align", "text-align-last", "letter-spacing", "word-spacing", "text-decoration", "-webkit-text-stroke", "text-rendering"]) element.style.setProperty(property, style.getPropertyValue(property));
      const box = lineBox(group);
      const colLeft = rect.left - origin.left + blockPadLeft;
      const colRight = rect.right - origin.left - blockPadRight;
      const colWidth = Math.max(1, colRight - colLeft);
      let frameLeft = colLeft;
      let frameRight = colRight;
      let besideFloat = false;
      for (const floatBox of wrapFloats) {
        if (group.baseline < floatBox.top - 1 || group.baseline > floatBox.bottom + 1) continue;
        besideFloat = true;
        if (floatBox.side === "right") frameRight = Math.min(frameRight, floatBox.left - origin.left);
        else frameLeft = Math.max(frameLeft, floatBox.right - origin.left);
      }
      let frame = frameRight - frameLeft > 8
        ? { left: frameLeft, width: frameRight - frameLeft }
        : { left: colLeft, width: colWidth };
      if (besideFloat && frame.width >= colWidth - 8 && box.width > 1 && box.width < colWidth - 8) {
        frame = { left: box.left - origin.left, width: box.width };
      }
      element.style.cssText += `;position:absolute;display:block;margin:0;padding:0;border:0;width:${frame.width}px;white-space:pre;`;
      // These are already measured visual lines. Nested break-spaces/pre-wrap
      // spans must not wrap again when the line is painted into the PDF page.
      element.querySelectorAll<HTMLElement>("span").forEach(span => { span.style.whiteSpace = "pre"; });
      if (element.querySelector(':is([data-pdf-font="Digital Khatt Indo-Pak"],[data-studio-preserved-space],[data-pdf-scale],[data-typographic-space],[data-typographic-latin],[data-tracking]:not([data-tracking="0"]))')) {
        // Match the editor's wrap column for character-spaced/scaled text.
        // Give shaped ink paint room without shifting or narrowing its text box.
        // Negative margins cancel the padding; wrapping was already captured.
        element.style.boxSizing = "content-box";
        element.style.paddingInline = "64px";
        element.style.marginInline = "-64px";
        element.style.overflow = "visible";
      }
      element.style.textIndent = index === 0 ? style.textIndent : "0px";
      const fullJustify = style.textAlignLast === "justify" || element.getAttribute("data-text-align") === "justify-all";
      if (element.querySelector("[data-print-run-around]")) {
        element.style.textAlign = "start";
        element.style.textAlignLast = "auto";
      } else if (style.textAlign === "justify" && (fullJustify || index < groups.length - 1)) {
        element.style.textAlignLast = "justify";
      }
      const quote = block.closest("blockquote");
      if (quote) {
        const q = quote.getBoundingClientRect(), qs = getComputedStyle(quote);
        element.dataset.pdfQuote = JSON.stringify({ id: quotes.indexOf(quote), left: q.left - origin.left, width: q.width, top: q.top, bottom: q.bottom, border: qs.borderInlineStart, direction: qs.direction });
      }
      const listItem = block.tagName === "LI" ? block : block.closest("li");
      const firstListBlock = listItem === block || listItem?.querySelector(blockSelector) === block;
      if (listItem && firstListBlock) {
        element.style.display = index === 0 ? "list-item" : "block";
        const listStyle = getComputedStyle(listItem).listStyleType;
        element.style.listStyleType = listStyle;
        const list = listItem.parentElement;
        if (list?.tagName === "OL") element.setAttribute("value", String(Number(list.getAttribute("start") ?? 1) + Array.from(list.children).indexOf(listItem)));
      }
      snapshots.push({ element, baseline: group.baseline, block: blockIndex, heading: /^H[1-4]$/.test(block.tagName), left: frame.left, width: frame.width, fontHeight, inkAscent, inkDescent, forceBreak: forceBreak && index === 0 });
    }
  }
  const stage = document.createElement("div"); stage.dataset.pdfInkStage = "true";
  // Leave measured horizontal bleed visible to the screenshot. The body keeps
  // its printable width; only the off-page measurement canvas is wider.
  const horizontalOverscan = 64;
  stage.dataset.pdfInkHorizontalOverscan = String(horizontalOverscan);
  // Use a layout offset. A relative `left` moves the stage's painted box but
  // leaves the coordinate system of its absolutely positioned children at
  // the unshifted containing-block origin, understating their ink x bounds.
  stage.style.cssText = `position:relative;margin-left:${horizontalOverscan}px;display:flow-root;width:${origin.width + horizontalOverscan * 2}px;`;
  document.body.replaceChildren(stage);
  stage.dataset.pdfInkHorizontalOffset = String(stage.getBoundingClientRect().left);
  const lines: InkLine[] = []; let cursor = 0;
  const measurementGap = 64;
  const maxVisualLines = limits.visualLines, maxStagingHeight = limits.stagingHeight;
  for (const [index, item] of snapshots.entries()) {
    if (index >= maxVisualLines) throw new Error(`PDF measurement exceeds the supported ${maxVisualLines} visual-line limit; export blocked`);
    const element = item.element; element.dataset.pdfInkLine = String(index);
    element.dataset.pdfSourceBlock = String(item.block);
    if (item.image) element.dataset.pdfImage = "true";
    // Move the complete line inward while rasterizing. Chromium clips glyph
    // overhang when a shaped run is painted directly on a layout boundary,
    // even if the surrounding screenshot viewport has spare pixels.
    // Images use a top anchor: 1px of staging pad keeps raster ink inside the
    // frame without treating the figure as a text baseline.
    const stageTop = item.image ? cursor + 1 : cursor + item.fontHeight;
    element.style.left = `${item.left + horizontalOverscan}px`; element.style.top = `${stageTop}px`; stage.append(element);
    const first = item.image ? undefined : textNodes(element).find(node => node.length);
    const elementBounds = element.getBoundingClientRect();
    const measuredBaseline = item.image
      ? elementBounds.top
      : first ? baseline(first, 0, (first.data.codePointAt(0) ?? 0) > 0xffff ? 2 : 1) : parseFloat(element.style.top) + item.fontHeight;
    const frameBottom = Math.ceil(Math.max(item.image ? elementBounds.bottom + 1 : measuredBaseline + item.fontHeight, elementBounds.bottom));
    // Match the editor: mixed sizes share the earliest font box on this line.
    const fontTops = item.image ? [] : textNodes(element).filter(node => node.length).map(node => {
      sharedRange.setStart(node, 0); sharedRange.setEnd(node, 1);
      return sharedRange.getBoundingClientRect().top;
    });
    const paintBoxTop = fontTops.length ? Math.min(...fontTops) - measuredBaseline : undefined;
    lines.push({ block: item.block, heading: item.heading, baseline: item.baseline, offset: item.image ? 0 : measuredBaseline - parseFloat(element.style.top), frameTop: cursor, frameBottom, frameLeft: item.left, frameRight: item.left + item.width, inkTop: 0, inkBottom: 0, inkLeft: Infinity, inkRight: -Infinity, metricTop: item.image ? elementBounds.top : measuredBaseline - item.inkAscent, metricBottom: item.image ? elementBounds.bottom : measuredBaseline + item.inkDescent, paintBoxTop, boxTop: item.image ? 0 : elementBounds.top - measuredBaseline, boxBottom: item.image ? Math.max(1, elementBounds.height) : elementBounds.bottom - measuredBaseline, blank: item.blank, text: element.textContent ?? "", forceBreak: item.forceBreak, image: item.image, tableCells: item.tableCells });
    element.dataset.pdfMeasureBaseline = String(measuredBaseline); cursor = frameBottom + Math.max(measurementGap, Math.ceil(item.fontHeight));
    if (cursor > maxStagingHeight) throw new Error(`PDF measurement exceeds the supported ${maxStagingHeight}px staging limit; export blocked`);
  }
  stage.style.height = `${cursor}px`;
  if (documentText(stage) !== originalText) {
    const actual = documentText(stage);
    const mismatch = [...originalText].findIndex((char, index) => char !== actual[index]);
    throw new Error(`PDF line capture changed document text order, punctuation, or whitespace; export blocked (${originalText.length}/${actual.length}, mismatch ${mismatch})`);
  }
  const measurement = document.createElement("style"); measurement.id = "pdf-ink-measure-style";
  measurement.textContent = "body{background:white!important}[data-pdf-ink-stage] *{color:black!important;background:transparent!important;border-color:transparent!important;text-shadow:none!important}[data-pdf-ink-stage] [style*=background]{background:black!important}";
  measurement.textContent += `[data-pdf-table]{border-collapse:collapse!important}`;
  document.head.append(measurement); return lines;
}

function pdfRunAroundExclusions(
  runAround: { frames: readonly RunAroundBox[] } | undefined,
  contentHeightPx: number,
  topMarginPx: number,
  leftMarginPx: number,
): RunAroundRect[] {
  if (!runAround?.frames.length) return [];
  return filterPrintableFrames(runAround.frames).flatMap(frame => {
    const box = runAroundContentExclusionPx(frame, contentHeightPx, topMarginPx, leftMarginPx);
    return box ? [box] : [];
  });
}

export async function paginatePdfInk(
  page: Page,
  widthMm: number,
  heightMm: number,
  leftMarginMm = 0,
  rightMarginMm = 0,
  runAround?: { frames: readonly RunAroundBox[]; topMarginMm: number; direction?: "rtl" | "ltr"; skipByLeading?: boolean },
): Promise<{ lines: number; pages: number; stagingHeight: number; screenshots: number; measurementMs: number }> {
  await page.evaluate(()=>{(window as unknown as {qalamApplyTypographicPreferences?:()=>void}).qalamApplyTypographicPreferences?.();});
  const measurementStarted = Date.now();
  const width = mmToCssPx(widthMm), height = mmToCssPx(heightMm);
  const leftMarginPx = mmToCssPx(leftMarginMm), rightMarginPx = mmToCssPx(rightMarginMm);
  const horizontalOverscan = 64;
  await page.setViewport({ width: Math.ceil(width) + horizontalOverscan * 4, height: 900, deviceScaleFactor: 2 });
  await page.emulateMediaType("print");
  const hasPhysicalMargins = Boolean(runAround?.frames.length);
  await page.evaluate(({ w, overscan, leftMargin, rightMargin, physicalMargins }) => {
    // Fix only the CSS wrapping viewport. Glyph overhang is measured later on
    // the wider staging surface and must not narrow unrelated blocks.
    document.body.style.width = `${w}px`;
    document.body.style.marginLeft = "0px";
    document.body.dataset.pdfInkHorizontalOverscan = String(overscan);
    // Reserve only the loaded face's measured terminal overhang inside each
    // source block. When full-paper physical page containers render with 0mm
    // native print margins (frame/Run Around documents), small glyph overhangs
    // paint cleanly inside the physical margins without narrowing the text
    // column relative to the editor; only excess beyond the margin needs padding.
    const canvas = document.createElement("canvas").getContext("2d")!;
    const blockSelector = "p,h1,h2,h3,h4,li";
    for (const block of document.querySelectorAll<HTMLElement>(blockSelector)) {
      let leftInset = 0, rightInset = 0;
      let needsEmergencyWrap = false;
      const blockWidth = block.getBoundingClientRect().width;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement, text = node.nodeValue ?? "";
        if (!parent || !text.trim() || parent.closest(blockSelector) !== block) continue;
        const style = getComputedStyle(parent);
        canvas.font = style.font;
        canvas.direction = style.direction as CanvasDirection;
        canvas.textAlign = "start";
        for (const sample of text.split(/\s+/u).filter(Boolean)) {
          const metric = canvas.measureText(sample);
          if (canvas.direction === "rtl") {
            leftInset = Math.max(leftInset, Math.ceil(metric.actualBoundingBoxLeft - metric.width) + 1);
            rightInset = Math.max(rightInset, Math.ceil(metric.actualBoundingBoxRight) + 1);
          } else {
            leftInset = Math.max(leftInset, Math.ceil(metric.actualBoundingBoxLeft) + 1);
            rightInset = Math.max(rightInset, Math.ceil(metric.actualBoundingBoxRight - metric.width) + 1);
          }
          const inkSpan = canvas.direction === "rtl"
            ? metric.actualBoundingBoxLeft + metric.actualBoundingBoxRight
            : metric.actualBoundingBoxRight + metric.actualBoundingBoxLeft;
          if ([...sample].length <= 64 && inkSpan > blockWidth - 2) needsEmergencyWrap = true;
        }
      }
      const effLeftInset = physicalMargins ? Math.max(0, leftInset - Math.floor(leftMargin)) : leftInset;
      const effRightInset = physicalMargins ? Math.max(0, rightInset - Math.floor(rightMargin)) : rightInset;
      if ((effLeftInset || effRightInset) && !block.querySelector(':is([data-pdf-font="Digital Khatt Indo-Pak"],[data-studio-preserved-space],[data-pdf-scale],[data-typographic-space],[data-typographic-latin],[data-tracking]:not([data-tracking="0"]))')) {
        const style = getComputedStyle(block);
        block.style.boxSizing = "border-box";
        block.style.paddingLeft = `${parseFloat(style.paddingLeft) + effLeftInset}px`;
        block.style.paddingRight = `${parseFloat(style.paddingRight) + effRightInset}px`;
        block.dataset.pdfLocalInkInsets = JSON.stringify({ left: effLeftInset, right: effRightInset });
      }
      if (needsEmergencyWrap) {
        block.style.overflowWrap = "anywhere";
        block.dataset.pdfEmergencyWrap = "true";
      }
    }
  }, { w: width, overscan: horizontalOverscan, leftMargin: leftMarginPx, rightMargin: rightMarginPx, physicalMargins: hasPhysicalMargins });
  const exclusions = pdfRunAroundExclusions(runAround, height, mmToCssPx(runAround?.topMarginMm ?? 0), leftMarginPx);
  if (exclusions.length) {
    const program = runAroundBrowserProgram();
    await page.evaluate(
      new Function("exclusions", "direction", "options", `${program}\nreturn applyStoryRunAround(document.body, exclusions, direction, options);`) as (
        exclusions: RunAroundRect[],
        direction: "rtl" | "ltr",
        options: { contentHeightPx: number; skipByLeading?: boolean },
      ) => number,
      exclusions,
      runAround?.direction ?? "rtl",
      { contentHeightPx: height, skipByLeading: runAround?.skipByLeading === true },
    );
  }
  const lines = await page.evaluate(collectInkLines, PDF_MEASUREMENT_LIMITS), total = lines.at(-1)?.frameBottom ?? 0;
  const stageOffset = await page.$eval("[data-pdf-ink-stage]", element => Number((element as HTMLElement).dataset.pdfInkHorizontalOffset));
  // Non-finite numbers do not survive the browser's JSON result serialization.
  lines.forEach(line => { line.inkTop = Infinity; line.inkBottom = -Infinity; line.inkLeft = Infinity; line.inkRight = -Infinity; });
  let screenshotCount = 0;
  const stripHeight = 1024;
  for (let top = 0; top < total; top += stripHeight) {
    const h = Math.min(stripHeight, total - top);
    const stripLines = lines
      .map((line, index) => ({ index, frameTop: line.frameTop, frameBottom: line.frameBottom }))
      .filter(line => line.frameBottom > top && line.frameTop < top + h);
    if (!stripLines.length) continue;
    screenshotCount++;
    const pngBuf = Buffer.from(await page.screenshot({ type: "png", optimizeForSpeed: true, clip: { x: 0, y: top, width: Math.ceil(width) + horizontalOverscan * 4, height: h }, captureBeyondViewport: true }));
    const decoded = decodePngPixels(pngBuf);
    const bands = decoded
      ? scanStripInkBounds(decoded, top, h, stripLines)
      : await page.evaluate(async ({ png, top, h, stripLines }) => {
          const image = new Image(); image.src = `data:image/png;base64,${png}`; await image.decode();
          const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
          const ctx = canvas.getContext("2d")!; ctx.drawImage(image, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data, scale = canvas.height / h;
          return stripLines.map(line => {
            let min: number | null = null, max: number | null = null;
            let left: number | null = null, right: number | null = null;
            for (let y = Math.max(0, Math.floor((line.frameTop - top) * scale)); y < Math.min(canvas.height, Math.ceil((line.frameBottom - top) * scale)); y++) {
              for (let x = 0; x < canvas.width; x++) {
                const at = (y * canvas.width + x) * 4;
                if (pixels[at] < 250 || pixels[at + 1] < 250 || pixels[at + 2] < 250) {
                  min = Math.min(min ?? Infinity, top + y / scale);
                  max = Math.max(max ?? -Infinity, top + (y + 1) / scale);
                  left = Math.min(left ?? Infinity, x / scale);
                  right = Math.max(right ?? -Infinity, (x + 1) / scale);
                }
              }
            }
            return { index: line.index, min, max, left, right };
          });
        }, { png: pngBuf.toString("base64"), top, h, stripLines });
    for (const band of bands) {
      if (band.min !== null && band.max !== null) {
        const line = lines[band.index];
        line.inkTop = Math.min(line.inkTop, band.min);
        line.inkBottom = Math.max(line.inkBottom, band.max);
        line.inkLeft = Math.min(line.inkLeft, band.left! - stageOffset - horizontalOverscan);
        line.inkRight = Math.max(line.inkRight, band.right! - stageOffset - horizontalOverscan);
      }
    }
  }
  const baselines = await page.$$eval("[data-pdf-ink-line]", elements => elements.map(element => Number((element as HTMLElement).dataset.pdfMeasureBaseline)));
  lines.forEach((line, i) => {
    // Empty/transparent runs have no raster pixels. Their actual glyph outline
    // bounds, measured from the same loaded face, preserve the safety contract.
    if (!Number.isFinite(line.inkTop) || !Number.isFinite(line.inkBottom)) {
      line.inkTop = line.metricTop;
      line.inkBottom = line.metricBottom;
      line.inkLeft = line.frameLeft;
      line.inkRight = line.frameRight;
    }
    if (line.blank) {
      line.inkLeft = line.frameLeft;
      line.inkRight = line.frameLeft;
    }
    if (!line.image && (line.inkTop <= line.frameTop || line.inkBottom >= line.frameBottom)) throw new Error(`PDF glyph ink could not be bounded safely for line ${i}: ${line.inkTop}..${line.inkBottom} in ${line.frameTop}..${line.frameBottom}; export blocked`);
    line.inkTop -= baselines[i]; line.inkBottom -= baselines[i];
    if (line.tableCells && line.tableCells.length > 0) {
      for (const cell of line.tableCells) {
        if (!cell.text) continue;
        fitHorizontalInk(
          cell.frameLeft,
          cell.frameRight,
          width,
          cell.index,
          cell.text,
          Math.max(-PDF_INK_HORIZONTAL_EPSILON, cell.frameLeft),
          Math.min(width + PDF_INK_HORIZONTAL_EPSILON, cell.frameRight),
          leftMarginPx,
          rightMarginPx,
        );
      }
      line.horizontalShift = 0;
    } else {
      line.horizontalShift = fitHorizontalInk(
        line.inkLeft,
        line.inkRight,
        width,
        i,
        line.text,
        line.frameLeft,
        line.frameRight,
        leftMarginPx,
        rightMarginPx,
      );
    }
  });
  const placements = placeInkLines(lines, height);
  await page.evaluate(({ lines, placements, height }) => {
    document.getElementById("pdf-ink-measure-style")?.remove();
    const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-pdf-ink-line]")); document.body.replaceChildren();
    document.body.style.position = "";
    document.body.style.left = "";
    document.body.style.top = "";
    document.body.style.marginLeft = "0px";
    if (elements.some(line => line.querySelector(':is([data-pdf-font="Digital Khatt Indo-Pak"],[data-studio-preserved-space],[data-pdf-scale],[data-typographic-space],[data-typographic-latin],[data-tracking]:not([data-tracking="0"]))'))) document.body.style.overflow = "visible";
    const pages: HTMLElement[] = [];
    const quoteSegments = new Map<string, HTMLElement>();
    const semanticLists = new Map<string, HTMLElement>();
    const semanticItems = new Map<string, HTMLElement>();
    for (const [index, element] of elements.entries()) {
      const placement = placements[index];
      while (pages.length <= placement.page) {
        const sheet = document.createElement("section"); sheet.dataset.pdfInkPage = String(pages.length + 1);
        // Only Puppeteer owns paper geometry. These anchors impose page breaks,
        // without a second rounded paper height or any overflow clipping.
        sheet.style.cssText = `position:relative;width:100%;height:${height}px;box-sizing:border-box;break-after:page;`;
        if (elements.some(line => line.querySelector(':is([data-pdf-font="Digital Khatt Indo-Pak"],[data-studio-preserved-space],[data-pdf-scale],[data-typographic-space],[data-typographic-latin],[data-tracking]:not([data-tracking="0"]))'))) {
          // Clip layout overflow (prevent print shrink-to-fit), while allowing
          // glyph paint to bleed into the physical page margins.
          sheet.style.overflow = "clip";
          sheet.style.overflowClipMargin = "64px";
        }
        document.body.append(sheet); pages.push(sheet);
      }
      element.style.top = `${placement.baseline - lines[index].offset}px`;
      const horizontalShift = lines[index].horizontalShift ?? 0;
      element.style.left = `${lines[index].frameLeft}px`;
      element.style.width = `${lines[index].frameRight - lines[index].frameLeft}px`;
      element.style.transform = horizontalShift === 0 ? "none" : `translateX(${horizontalShift}px)`;
      const path = element.dataset.pdfListPath ? JSON.parse(element.dataset.pdfListPath) as Array<{ list:number;item:number;tag:"UL"|"OL";start:number;value:number }> : [];
      let semanticParent: HTMLElement = pages[placement.page];
      let prefix = `${placement.page}`;
      for (const entry of path) {
        const listKey = `${prefix}:l${entry.list}`;
        let list = semanticLists.get(listKey);
        if (!list) {
          list = document.createElement(entry.tag.toLowerCase());
          list.dataset.pdfListId = String(entry.list);
          if (entry.tag === "OL") list.setAttribute("start", String(entry.start));
          list.style.display = "contents";
          semanticParent.append(list);
          semanticLists.set(listKey, list);
        }
        const itemKey = `${listKey}:i${entry.item}`;
        let item = semanticItems.get(itemKey);
        if (!item) {
          item = document.createElement("li");
          item.dataset.pdfListItemId = String(entry.item);
          item.setAttribute("value", String(entry.value));
          item.style.display = "contents";
          list.append(item);
          semanticItems.set(itemKey, item);
        }
        semanticParent = item;
        prefix = itemKey;
      }
      semanticParent.append(element);
      element.dataset.pdfInkBounds = JSON.stringify({
        top: placement.baseline + lines[index].inkTop,
        bottom: placement.baseline + lines[index].inkBottom,
        left: lines[index].inkLeft + horizontalShift,
        right: lines[index].inkRight + horizontalShift,
        horizontalShift,
      });
      if (element.dataset.pdfQuote) {
        const quote = JSON.parse(element.dataset.pdfQuote), key = `${placement.page}:${quote.id}`;
        if (!quoteSegments.has(key)) {
          const border = document.createElement("div"), shift = placement.baseline - lines[index].baseline;
          const top = Math.max(0, quote.top + shift), bottom = Math.min(height, quote.bottom + shift);
          // Keep the existing rule wholly inside the printable box. A rule
          // centered exactly on the boundary is half-clipped by Poppler.
          const borderInset = 1;
          const left = quote.left + (quote.direction === "ltr" ? borderInset : 0);
          border.style.cssText = `position:absolute;left:${left}px;width:${Math.max(0, quote.width - borderInset)}px;top:${top}px;height:${Math.max(0, bottom - top)}px;box-sizing:border-box;direction:${quote.direction};border-inline-start:${quote.border}`;
          pages[placement.page].prepend(border); quoteSegments.set(key, border);
        }
      }
    }
    pages.at(-1)?.style.setProperty("break-after", "auto");
  }, { lines, placements, height });
  return { lines: lines.length, pages: (placements.at(-1)?.page ?? 0) + 1, stagingHeight: total, screenshots: screenshotCount, measurementMs: Date.now() - measurementStarted };
}
