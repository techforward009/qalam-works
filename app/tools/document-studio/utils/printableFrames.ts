import { measureJsonUtf8Bytes } from "./pdfSourcePreflight";
import type { StudioFrame } from '../components/StudioObjectLayer';
import { defaultDocumentSettings, parseDocumentSettings } from './documentSettings';
import { getFontById } from './fontRegistry';
import { blockLeadingPt } from './autoLeading';
import type { DocNode } from './extractPlainText';
import { isParagraphAlignList, type ParagraphAlign } from './paragraphAlign';
import { normalizeSafeHex } from './studioColors';
import { cssBorderStyleForPattern, isValidBorderPattern, resolveBorderStrokes } from './borderPatterns';
import { validRunAroundFields } from './runAround';
import { normalizeSingleLineText } from './singleLineFrame';
import {
  effectiveCompressedFontSizePt,
  isValidFrameTextRuns,
  resolveSingleLineLatinFactor,
  splitLatinCompressionSegments,
} from './singleLineRuns';

export const PRINT_FRAME_LIMITS = { count: 200, pages: 100, mm: 2000, text: 10000, totalText: 50000 } as const;
const kinds = new Set([
  'rect', 'ellipse', 'round-rect', 'line', 'text',
  'picture-rect', 'picture-ellipse', 'picture-round-rect',
]);

function withoutFrameImagePayloads(input: unknown): unknown {
  if (!Array.isArray(input)) return input;
  return input.map(item => {
    if (!item || typeof item !== 'object') return item;
    const { imageSrc: _, ...rest } = item as Record<string, unknown>;
    return rest;
  });
}

const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function validatePrintFrames(input: unknown): StudioFrame[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > PRINT_FRAME_LIMITS.count) throw new Error('Invalid drawing frames: count; export blocked');
  measureJsonUtf8Bytes(withoutFrameImagePayloads(input), 256 * 1024);
  let text = 0;
  return input.map(value => {
    if (!value || typeof value !== 'object') throw new Error('Invalid drawing frame; export blocked');
    const f = value as StudioFrame;
    if (typeof f.id !== 'string' || f.id.length > 160 || !kinds.has(f.kind) || !Number.isInteger(f.page) || f.page < 1 || f.page > PRINT_FRAME_LIMITS.pages || typeof f.flip !== 'boolean' || typeof f.text !== 'string' || f.text.length > PRINT_FRAME_LIMITS.text) throw new Error('Invalid drawing frame fields; export blocked');
    for (const key of ['xMm', 'yMm', 'wMm', 'hMm'] as const) if (typeof f[key] !== 'number' || !Number.isFinite(f[key]) || Math.abs(f[key]) > PRINT_FRAME_LIMITS.mm || ((key === 'wMm' || key === 'hMm') && f[key] <= 0)) throw new Error('Invalid drawing frame geometry; export blocked');
    if (f.borderColor !== undefined && !normalizeSafeHex(f.borderColor)) throw new Error('Invalid drawing frame border color; export blocked');
    if (f.backgroundColor !== undefined && !normalizeSafeHex(f.backgroundColor)) throw new Error('Invalid drawing frame background color; export blocked');
    if (f.textColor !== undefined && !normalizeSafeHex(f.textColor)) throw new Error('Invalid drawing frame text color; export blocked');
    if (f.textAlign !== undefined && !['left', 'center', 'right', 'justify', 'justify-all'].includes(f.textAlign)) throw new Error('Invalid drawing frame text alignment; export blocked');
    if (f.paragraphAligns !== undefined && !isParagraphAlignList(f.paragraphAligns)) throw new Error('Invalid drawing frame paragraph alignment; export blocked');
    if (f.textRuns !== undefined && !isValidFrameTextRuns(f.textRuns)) throw new Error('Invalid drawing frame inline text runs; export blocked');
    if (f.singleLine !== undefined && typeof f.singleLine !== 'boolean') throw new Error('Invalid drawing frame single-line flag; export blocked');
    if (f.borderWidthMm !== undefined && (typeof f.borderWidthMm !== 'number' || !Number.isFinite(f.borderWidthMm) || f.borderWidthMm <= 0 || f.borderWidthMm > PRINT_FRAME_LIMITS.mm)) throw new Error('Invalid drawing frame border width; export blocked');
    if (f.borderPattern !== undefined && !isValidBorderPattern(f.borderPattern)) throw new Error('Invalid drawing frame border pattern; export blocked');
    if (f.backgroundHatch !== undefined && f.backgroundHatch !== 'none') throw new Error('Invalid drawing frame background hatch; export blocked');
    if (f.imageSrc !== undefined) {
      if (typeof f.imageSrc !== 'string' || !/^data:image\/(?:png|jpeg|webp|gif|bmp);base64,/i.test(f.imageSrc)) {
        throw new Error('Invalid drawing frame image; export blocked');
      }
      if (f.imageSrc.length > 6 * 1024 * 1024) {
        throw new Error('Drawing image exceeds supported limit; export blocked');
      }
    }
    if (f.imageName !== undefined && (typeof f.imageName !== 'string' || f.imageName.length > 512)) {
      throw new Error('Invalid drawing frame image name; export blocked');
    }
    for (const key of ['imageXMm', 'imageYMm', 'imageWMm', 'imageHMm', 'imageNaturalW', 'imageNaturalH'] as const) {
      if (f[key] !== undefined && (typeof f[key] !== 'number' || !Number.isFinite(f[key]))) {
        throw new Error('Invalid drawing frame picture geometry; export blocked');
      }
    }
    if (f.locked !== undefined && typeof f.locked !== 'boolean' || f.dontPrint !== undefined && typeof f.dontPrint !== 'boolean' || f.template !== undefined && typeof f.template !== 'boolean') throw new Error('Invalid drawing frame flags; export blocked');
    if (!validRunAroundFields(f)) throw new Error('Invalid drawing frame run around; export blocked');
    if (f.roundnessMm !== undefined && (typeof f.roundnessMm !== 'number' || !Number.isFinite(f.roundnessMm) || f.roundnessMm < 0 || f.roundnessMm > PRINT_FRAME_LIMITS.mm)) throw new Error('Invalid drawing frame roundness; export blocked');
    if (f.angle1Deg !== undefined && (typeof f.angle1Deg !== 'number' || !Number.isFinite(f.angle1Deg) || Math.abs(f.angle1Deg) > 3600)) throw new Error('Invalid drawing frame angle; export blocked');
    if (f.angle2Deg !== undefined && (typeof f.angle2Deg !== 'number' || !Number.isFinite(f.angle2Deg) || Math.abs(f.angle2Deg) > 3600)) throw new Error('Invalid drawing frame angle; export blocked');
    if (f.borderPosition !== undefined && f.borderPosition !== 'inside' && f.borderPosition !== 'outside') throw new Error('Invalid drawing frame border position; export blocked');
    text += f.text.length;
    if (text > PRINT_FRAME_LIMITS.totalText) throw new Error('Drawing text exceeds supported limit; export blocked');
    if (f.typography !== undefined && (!f.typography || typeof f.typography !== 'object')) throw new Error('Invalid drawing typography; export blocked');
    return { id: f.id, kind: f.kind, page: f.page, xMm: f.xMm, yMm: f.yMm, wMm: f.wMm, hMm: f.hMm, flip: f.flip, text: f.text,
      ...(f.typography ? { typography: parseDocumentSettings({ typography: f.typography }).typography } : {}),
      ...(f.textColor !== undefined ? { textColor: normalizeSafeHex(f.textColor)! } : {}),
      ...(f.textAlign !== undefined ? { textAlign: f.textAlign } : {}),
      ...(f.paragraphAligns !== undefined ? { paragraphAligns: f.paragraphAligns } : {}),
      ...(f.textRuns !== undefined ? { textRuns: f.textRuns } : {}),
      ...(f.singleLine !== undefined ? { singleLine: f.singleLine } : {}),
      ...(f.imageSrc !== undefined ? { imageSrc: f.imageSrc } : {}),
      ...(f.imageName !== undefined ? { imageName: f.imageName } : {}),
      ...(f.imageNaturalW !== undefined ? { imageNaturalW: f.imageNaturalW } : {}),
      ...(f.imageNaturalH !== undefined ? { imageNaturalH: f.imageNaturalH } : {}),
      ...(f.imageXMm !== undefined ? { imageXMm: f.imageXMm } : {}),
      ...(f.imageYMm !== undefined ? { imageYMm: f.imageYMm } : {}),
      ...(f.imageWMm !== undefined ? { imageWMm: f.imageWMm } : {}),
      ...(f.imageHMm !== undefined ? { imageHMm: f.imageHMm } : {}),
      ...(f.locked !== undefined ? { locked: f.locked } : {}),
      ...(f.dontPrint !== undefined ? { dontPrint: f.dontPrint } : {}),
      ...(f.template !== undefined ? { template: f.template } : {}),
      ...(f.roundnessMm !== undefined ? { roundnessMm: f.roundnessMm } : {}),
      ...(f.angle1Deg !== undefined ? { angle1Deg: f.angle1Deg } : {}),
      ...(f.angle2Deg !== undefined ? { angle2Deg: f.angle2Deg } : {}),
      ...(f.borderPosition !== undefined ? { borderPosition: f.borderPosition } : {}),
      ...(f.borderColor !== undefined ? { borderColor: normalizeSafeHex(f.borderColor)! } : {}),
      ...(f.borderWidthMm !== undefined ? { borderWidthMm: f.borderWidthMm } : {}),
      ...(f.borderPattern !== undefined ? { borderPattern: f.borderPattern } : {}),
      ...(f.backgroundColor !== undefined ? { backgroundColor: normalizeSafeHex(f.backgroundColor)! } : {}),
      ...(f.backgroundHatch !== undefined ? { backgroundHatch: f.backgroundHatch } : {}),
      ...(f.runAround !== undefined ? { runAround: f.runAround } : {}),
      ...(f.runAroundSide !== undefined ? { runAroundSide: f.runAroundSide } : {}),
      ...(f.ignoreTextWrap !== undefined ? { ignoreTextWrap: f.ignoreTextWrap } : {}),
      ...(f.runAroundLeftMm !== undefined ? { runAroundLeftMm: f.runAroundLeftMm } : {}),
      ...(f.runAroundRightMm !== undefined ? { runAroundRightMm: f.runAroundRightMm } : {}),
      ...(f.runAroundTopMm !== undefined ? { runAroundTopMm: f.runAroundTopMm } : {}),
      ...(f.runAroundBottomMm !== undefined ? { runAroundBottomMm: f.runAroundBottomMm } : {}),
    };
  });
}
export function frameTypography(frame: StudioFrame) {
  return frame.typography ?? { ...defaultDocumentSettings().typography, defaultRtlFontId: 'jameel-noori-nastaleeq' as const };
}
export function frameTextNode(frame: StudioFrame): DocNode {
  const t = frameTypography(frame);
  if (frame.singleLine && frame.textRuns && frame.textRuns.length > 0) {
    const content: DocNode[] = frame.textRuns
      .filter((r) => r.text.length > 0)
      .map((r) => {
        const fontId = r.format?.fontId ?? t.defaultRtlFontId;
        const sizePt = r.format?.fontSizePt ?? t.bodyFontSizePt;
        return {
          type: 'text',
          text: normalizeSingleLineText(r.text),
          marks: [
            {
              type: 'textStyle',
              attrs: {
                fontFamily: getFontById(fontId).editorFamily,
                fontSize: `${sizePt}pt`,
              },
            },
          ],
        };
      });
    return { type: 'paragraph', attrs: { dir: 'rtl' }, content };
  }
  const text = frame.singleLine ? normalizeSingleLineText(frame.text) : frame.text;
  return { type: 'paragraph', attrs: { dir: 'rtl' }, content: [{ type: 'text', text, marks: [{ type: 'textStyle', attrs: { fontFamily: getFontById(t.defaultRtlFontId).editorFamily, fontSize: `${t.bodyFontSizePt}pt` } }] }] };
}
export function framePrintTopMm(frame: Pick<StudioFrame, "page" | "yMm">, height: number): number {
  return (frame.page - 1) * height + frame.yMm;
}
function alignDeclarations(align: ParagraphAlign | undefined): string {
  if (!align) return '';
  if (align === 'justify-all') return 'text-align:justify;text-align-last:justify;';
  return `text-align:${align};`;
}

/** One block per paragraph. Legacy frames with no paragraphAligns stay a single text run. */
export function frameParagraphMarkup(frame: StudioFrame, leadingPt: number, renderText: (text: string) => string = escape): string | null {
  if (frame.singleLine || !frame.paragraphAligns?.length || frame.kind !== 'text') return null;
  return frame.text.split('\n').map((part, index) => {
    const stored = frame.paragraphAligns?.[index];
    const align = stored === undefined ? frame.textAlign ?? null : stored;
    return `<p data-print-frame-paragraph="${index}" style="margin:0;padding:0;${alignDeclarations(align)}white-space:pre-wrap;overflow-wrap:break-word;unicode-bidi:plaintext;min-height:${leadingPt}pt;">${part.length ? renderText(part) : '<br>'}</p>`;
  }).join('');
}

/** Only trusted converter output may supply textHtml; raw request text always
 * goes through escaping. Shapes contain no author-provided markup or SVG. */
export function renderPrintFrame(frame: StudioFrame, textHtml?: string): string {
  const { wMm: w, hMm: h } = frame;
  const angle1 = frame.angle1Deg ?? 0;
  const rotated = Math.abs(angle1) > 1e-9;
  // Angle1 is in Bounds, so rotate the whole frame around its unrotated box center. This is derived from field placement; help documents click pivots only for the mouse tool.
  const geometry = `position:absolute;left:${frame.xMm}mm;top:${frame.yMm}mm;width:${w}mm;height:${h}mm;box-sizing:border-box;${rotated ? `transform:rotate(${-angle1}deg);transform-origin:50% 50%;` : ''}`;
  const attr = `data-print-frame="${frame.kind}" data-print-frame-id="${escape(frame.id)}" data-print-frame-page="${frame.page}"`;
  if (frame.kind === 'text') {
    const t = frameTypography(frame), family = getFontById(t.defaultRtlFontId).cssStack;
    const maxRunSizePt =
      frame.singleLine && frame.textRuns?.length
        ? frame.textRuns.reduce((acc, r) => Math.max(acc, r.format?.fontSizePt ?? t.bodyFontSizePt), t.bodyFontSizePt)
        : t.bodyFontSizePt;
    const leading = blockLeadingPt({ type: 'paragraph' }, family, maxRunSizePt > t.bodyFontSizePt ? { ...t, bodyFontSizePt: maxRunSizePt } : t, 'rtl');
    const cssBorderStyle = cssBorderStyleForPattern(frame.borderPattern);
    const textBorder = cssBorderStyle === 'none'
      ? 'border:none;'
      : `border:${frame.borderWidthMm ?? 0.2645833333}mm ${cssBorderStyle} ${escape(frame.borderColor ?? "#000")};`;
    const textBackground = frame.backgroundColor ? `background:${escape(frame.backgroundColor)};` : "background:transparent;";
    const textAlign = frame.textAlign === 'justify-all' ? 'justify' : frame.textAlign ?? 'start';
    const textAlignLast = frame.textAlign === 'justify-all' ? 'text-align-last:justify;' : '';
    const paragraphs = frameParagraphMarkup(frame, leading);
    const latinFactor = frame.singleLine ? resolveSingleLineLatinFactor(t.preferences, 'rtl') : 1;
    const singleLineRunsHtml =
      frame.singleLine && (frame.textRuns?.length || (latinFactor < 1 && normalizeSingleLineText(frame.text).length > 0))
        ? (frame.textRuns && frame.textRuns.length > 0 ? frame.textRuns : [{ text: normalizeSingleLineText(frame.text) }])
            .map((run) => {
              const fmt = run.format;
              const authoredPt = fmt?.fontSizePt ?? t.bodyFontSizePt;
              const normalizedText = normalizeSingleLineText(run.text);
              const segments = latinFactor < 1
                ? splitLatinCompressionSegments(normalizedText)
                : [{ text: normalizedText, isLatin: false }];
              return segments
                .map((seg) => {
                  const compressed = seg.isLatin && latinFactor < 1;
                  const effectivePt = effectiveCompressedFontSizePt(authoredPt, latinFactor, compressed);
                  const decls: string[] = [];
                  if (fmt?.fontId) decls.push(`font-family:${escape(getFontById(fmt.fontId).cssStack)}!important`);
                  if (fmt?.fontSizePt !== undefined || compressed) decls.push(`font-size:${effectivePt}pt`);
                  if (fmt?.bold !== undefined) decls.push(`font-weight:${fmt.bold ? 700 : 400}`);
                  if (fmt?.italic !== undefined) decls.push(`font-style:${fmt.italic ? 'italic' : 'normal'}`);
                  if (fmt?.underline !== undefined) decls.push(`text-decoration:${fmt.underline ? 'underline' : 'none'}`);
                  if (fmt?.color) decls.push(`color:${escape(fmt.color)}`);
                  const body = escape(seg.text);
                  const latinAttr = compressed ? ' data-typographic-latin="true"' : '';
                  return decls.length > 0
                    ? `<span data-print-inline-run="true"${latinAttr} style="${decls.join(';')}">${body}</span>`
                    : body;
                })
                .join('');
            })
            .join('')
        : null;
    const fallbackText = escape(frame.singleLine ? normalizeSingleLineText(frame.text) : frame.text);
    return `<div ${attr}${frame.singleLine ? ' data-print-frame-single-line="true"' : ''} data-print-frame-font="${escape(getFontById(t.defaultRtlFontId).editorFamily)}" dir="rtl" style="${geometry}${textBorder}padding:0.5291666667mm;overflow:hidden;${textBackground}color:${escape(frame.textColor ?? '#000')};font-family:${escape(family)}!important;font-size:${t.bodyFontSizePt}pt;line-height:${leading}pt;direction:rtl;unicode-bidi:plaintext;text-align:${textAlign};${textAlignLast}white-space:pre-wrap;overflow-wrap:break-word;text-indent:0;tab-size:8;font-kerning:auto;-webkit-text-size-adjust:none;text-size-adjust:none;font-variant-ligatures:normal;font-feature-settings:normal;">${paragraphs ?? singleLineRunsHtml ?? textHtml ?? fallbackText}</div>`;
  }
  const hasExplicitNonePattern = frame.borderPattern === 'none';
  const hasExplicitPattern = frame.borderPattern !== undefined && !hasExplicitNonePattern;
  const legacyStroke = 'fill="none" stroke="#000" stroke-width="0.2645833333"';
  const borderColor = frame.borderColor ?? '#000';
  const borderWidth = frame.borderWidthMm ?? 0.2645833333;
  const stroke = frame.borderWidthMm === undefined
    ? frame.borderColor === undefined ? legacyStroke : `fill="none" stroke="${escape(borderColor)}" stroke-width="0.2645833333"`
    : `fill="none" stroke="${escape(borderColor)}" stroke-width="${borderWidth}"`;
  const inset = hasExplicitNonePattern ? 0 : frame.borderPosition === 'outside' ? -borderWidth / 2 : borderWidth / 2;
  const clipInset = !hasExplicitNonePattern && frame.borderPosition === 'inside' ? borderWidth : 0;
  const patternParts = hasExplicitPattern ? resolveBorderStrokes(frame.borderPattern, borderWidth) : null;
  const formatPartStroke = (partWidth: number, dashArray?: string) =>
    `fill="none" stroke="${escape(borderColor)}" stroke-width="${Number(partWidth.toFixed(6))}"${dashArray ? ` stroke-dasharray="${dashArray}"` : ''}`;
  if (frame.kind === 'picture-rect' || frame.kind === 'picture-ellipse' || frame.kind === 'picture-round-rect') {
    const clipId = `print-clip-${escape(frame.id)}-${frame.page}`;
    let clipShape = '';
    let outlineShape = '';
    if (frame.kind === 'picture-ellipse') {
      clipShape = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - clipInset)}" ry="${Math.max(0, h / 2 - clipInset)}"/>`;
      if (!hasExplicitNonePattern) {
        outlineShape = patternParts
          ? patternParts.map((part) => {
              const pi = inset + part.insetDelta;
              return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - pi)}" ry="${Math.max(0, h / 2 - pi)}" ${formatPartStroke(part.strokeWidth, part.dashArray)}/>`;
            }).join('')
          : `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - inset)}" ry="${Math.max(0, h / 2 - inset)}" ${stroke}/>`;
      }
    } else if (frame.kind === 'picture-round-rect') {
      clipShape = `<rect x="${clipInset}" y="${clipInset}" width="${Math.max(0, w - 2 * clipInset)}" height="${Math.max(0, h - 2 * clipInset)}" rx="${Math.max(0, (frame.roundnessMm ?? 6.35) - clipInset)}"/>`;
      if (!hasExplicitNonePattern) {
        outlineShape = patternParts
          ? patternParts.map((part) => {
              const pi = inset + part.insetDelta;
              return `<rect x="${pi}" y="${pi}" width="${Math.max(0, w - 2 * pi)}" height="${Math.max(0, h - 2 * pi)}" rx="${Math.max(0, (frame.roundnessMm ?? 6.35) - pi)}" ${formatPartStroke(part.strokeWidth, part.dashArray)}/>`;
            }).join('')
          : `<rect x="${inset}" y="${inset}" width="${Math.max(0, w - 2 * inset)}" height="${Math.max(0, h - 2 * inset)}" rx="${Math.max(0, (frame.roundnessMm ?? 6.35) - inset)}" ${stroke}/>`;
      }
    } else {
      clipShape = `<rect x="${clipInset}" y="${clipInset}" width="${Math.max(0, w - 2 * clipInset)}" height="${Math.max(0, h - 2 * clipInset)}"/>`;
      if (!hasExplicitNonePattern) {
        outlineShape = patternParts
          ? patternParts.map((part) => {
              const pi = inset + part.insetDelta;
              return `<rect x="${pi}" y="${pi}" width="${Math.max(0, w - 2 * pi)}" height="${Math.max(0, h - 2 * pi)}" ${formatPartStroke(part.strokeWidth, part.dashArray)}/>`;
            }).join('')
          : `<rect x="${inset}" y="${inset}" width="${Math.max(0, w - 2 * inset)}" height="${Math.max(0, h - 2 * inset)}" ${stroke}/>`;
      }
    }

    const defs = `<defs><clipPath id="${clipId}">${clipShape}</clipPath></defs>`;
    let content = '';
    if (frame.imageSrc) {
      const ix = frame.imageXMm ?? 0;
      const iy = frame.imageYMm ?? 0;
      const iw = frame.imageWMm ?? w;
      const ih = frame.imageHMm ?? h;
      // Angle2 is image-only; its center comes from the Picture image rectangle (Origin/Scaling), per Picture Ribbon rotation help.
      const angle2 = frame.angle2Deg ?? 0;
      const imageRotation = Math.abs(angle2) > 1e-9 ? ` transform="rotate(${-angle2} ${ix + iw / 2} ${iy + ih / 2})"` : '';
      content = `<g clip-path="url(#${clipId})"><rect x="0" y="0" width="${w}" height="${h}" fill="${escape(frame.backgroundColor ?? "#ffffff")}"/><image href="${escape(frame.imageSrc)}" xlink:href="${escape(frame.imageSrc)}" x="${ix}" y="${iy}" width="${iw}" height="${ih}" preserveAspectRatio="none"${imageRotation}/></g>`;
    } else if (!hasExplicitNonePattern) {
      const diags = `<line x1="0" y1="0" x2="${w}" y2="${h}" ${stroke}/><line x1="${w}" y1="0" x2="0" y2="${h}" ${stroke}/>`;
      content = `<g clip-path="url(#${clipId})">${diags}</g>`;
    }

    const background = frame.backgroundColor !== undefined && !frame.imageSrc ? `<g clip-path="url(#${clipId})"><rect x="0" y="0" width="${w}" height="${h}" fill="${escape(frame.backgroundColor)}"/></g>` : '';
    return `<svg ${attr} xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" style="${geometry}overflow:${rotated || frame.borderPosition === 'outside' ? 'visible' : 'hidden'};" aria-hidden="true">${defs}${background}${content}${outlineShape}</svg>`;
  }
  let shape = '';
  if (!hasExplicitNonePattern) {
    if (frame.kind === 'line') {
      if (patternParts) {
        const tx = frame.flip ? -w : w;
        const ty = h;
        const len = Math.hypot(tx, ty) || 1;
        const nx = -ty / len;
        const ny = tx / len;
        const x1Base = frame.flip ? w - inset : inset;
        const y1Base = inset;
        const x2Base = frame.flip ? inset : w - inset;
        const y2Base = h - inset;
        shape = patternParts.map((part) =>
          `<line x1="${x1Base + nx * part.insetDelta}" y1="${y1Base + ny * part.insetDelta}" x2="${x2Base + nx * part.insetDelta}" y2="${y2Base + ny * part.insetDelta}" ${formatPartStroke(part.strokeWidth, part.dashArray)}/>`,
        ).join('');
      } else {
        shape = `<line x1="${frame.flip ? w - inset : inset}" y1="${inset}" x2="${frame.flip ? inset : w - inset}" y2="${h - inset}" ${stroke}/>`;
      }
    } else if (frame.kind === 'ellipse') {
      shape = patternParts
        ? patternParts.map((part) => {
            const pi = inset + part.insetDelta;
            return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - pi)}" ry="${Math.max(0, h / 2 - pi)}" ${formatPartStroke(part.strokeWidth, part.dashArray)}/>`;
          }).join('')
        : `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - inset)}" ry="${Math.max(0, h / 2 - inset)}" ${stroke}/>`;
    } else {
      shape = patternParts
        ? patternParts.map((part) => {
            const pi = inset + part.insetDelta;
            return `<rect x="${pi}" y="${pi}" width="${Math.max(0, w - 2 * pi)}" height="${Math.max(0, h - 2 * pi)}" ${frame.kind === 'round-rect' ? `rx="${Math.max(0, (frame.roundnessMm ?? 6.35) - pi)}"` : ''} ${formatPartStroke(part.strokeWidth, part.dashArray)}/>`;
          }).join('')
        : `<rect x="${inset}" y="${inset}" width="${Math.max(0, w - 2 * inset)}" height="${Math.max(0, h - 2 * inset)}" ${frame.kind === 'round-rect' ? `rx="${Math.max(0, (frame.roundnessMm ?? 6.35) - inset)}"` : ''} ${stroke}/>`;
    }
  }
  const bg = frame.backgroundColor
    ? frame.kind === 'line'
      ? ''
      : frame.kind === 'ellipse'
        ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${escape(frame.backgroundColor)}"/>`
        : `<rect x="0" y="0" width="${w}" height="${h}" ${frame.kind === 'round-rect' ? `rx="${frame.roundnessMm ?? 6.35}"` : ''} fill="${escape(frame.backgroundColor)}"/>`
    : '';
  return `<svg ${attr} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" style="${geometry}overflow:${rotated || frame.borderPosition === 'outside' ? 'visible' : 'hidden'};" aria-hidden="true">${bg}${shape}</svg>`;
}
export function filterPrintableFrames<T extends { dontPrint?: boolean }>(frames: readonly T[]): T[] {
  return frames.filter(frame => frame.dontPrint !== true);
}
export function printFramePageMarkup(frames: StudioFrame[], width: number, height: number): string {
  const printable = filterPrintableFrames(frames);
  return Array.from(new Set(printable.map(f => f.page))).sort((a, b) => a - b).map(page => `<div data-print-object-page="${page}" style="position:absolute;left:0;top:${framePrintTopMm({ page, yMm: 0 }, height)}mm;width:${width}mm;height:${height}mm;overflow:hidden;pointer-events:none;z-index:10;">${printable.filter(f => f.page === page).map(f => renderPrintFrame(f)).join('')}</div>`).join('');
}
