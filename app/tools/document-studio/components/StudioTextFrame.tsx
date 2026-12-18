"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent as ReactChangeEvent, type ClipboardEvent as ReactClipboardEvent, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { FORMATTING_TARGET_CHANGE, isFormattingSurface, readFormattingTarget, registerFrameHistory, registerFrameStyleUpdater, registerFrameTextInserter } from "../utils/formattingSafety";
import type { DocumentStudioSettings } from "../utils/documentSettings";
import { defaultDocumentSettings } from "../utils/documentSettings";
import { editorFontFamilyStack, getFontById } from "../utils/fontRegistry";
import type { StudioFrame } from "./StudioObjectLayer";
import { blockLeadingPt } from "../utils/autoLeading";
import { emptyFrameCaretLeft } from "../utils/frameCaret";
import { SINGLE_LINE_PADDING_PX, centerSingleLinePadding, normalizeSingleLineText, shouldSyncSingleLineHeightMm, singleLineWrappedOuterHeightMm } from "../utils/singleLineFrame";
import { MULTI_LINE_OVERSET_COLOR, MULTI_LINE_OVERSET_STRIP_HEIGHT_PX, isMultiLineTextOverset } from "../utils/multiLineFrame";
import { selectedLineBoxes, lineBoxTop, type TextLineBox } from "../utils/textLineBoxes";
import { mapLatinText, resolveKey, type KeyboardLayout } from "../utils/inpageKeyboard";
import { frameParagraphNavigationSelection } from "../utils/frameParagraphNavigation";
import type { StudioTextAlign } from "../utils/documentCommands";
import { applyParagraphAlignment, createFrameHistory, paragraphIndexAt, toolbarParagraphAlign, type FrameAlignSnapshot, type FrameRememberOptions, type ParagraphAlign, type TextEditRange } from "../utils/paragraphAlign";
import { applyStoryRunAround, type RunAroundRect } from "../utils/runAroundFlow";
import type { BorderPatternId } from "../utils/borderPatterns";
import { PAGE_NUMBER_TOKEN, TOTAL_PAGES_TOKEN } from "../utils/masterPages";
import {
  applySingleLineDisplayEdit,
  applySingleLineSelectionFormat,
  buildSingleLineDisplayModel,
  effectiveCompressedFontSizePt,
  expandVisualRunsWithLatinCompression,
  insertPageNumberTokenInSingleLine,
  readSingleLineSelectionFormat,
  resolveSingleLineLatinFactor,
  type FrameTextRun,
  type SingleLineExpandedVisualRun,
} from "../utils/singleLineRuns";
import type { TypographicPreferences } from "../utils/typographicPreferences";

export { normalizeSingleLineText };

export type StudioFrameHistoryBridge = {
  recordFrameEdit: (frameId: string, before: FrameAlignSnapshot, options?: FrameRememberOptions) => void;
  closeFrameGroup: (frameId: string) => void;
  runHistoryCommand: (action: "undo" | "redo") => boolean;
  registerFrameControl: (frameId: string, control: { getSnapshot: () => FrameAlignSnapshot; applySnapshot: (snap: FrameAlignSnapshot) => void }) => () => void;
};

function paragraphStyle(align: ParagraphAlign | undefined): CSSProperties {
  if (align === "justify-all") return { textAlign: "justify", textAlignLast: "justify" };
  return align ? { textAlign: align } : {};
}

function ParagraphColumn({ parts, aligns, textAlign }: { parts: string[]; aligns?: readonly ParagraphAlign[]; textAlign?: StudioTextAlign }) {
  return <>{parts.map((part, index) => {
    const stored = aligns?.[index];
    const align = stored === undefined ? textAlign ?? null : stored;
    return <p key={index} data-studio-frame-paragraph={index} style={{ margin: 0, padding: 0, unicodeBidi: "plaintext", whiteSpace: "pre-wrap", overflowWrap: "break-word", ...paragraphStyle(align) }}>{part.length ? part : "\u200b"}</p>;
  })}</>;
}

function SingleLineRunsView({
  runs,
  baseSizePt,
  latinFactor = 1,
  invertColor = false,
  trailingZws = false,
}: {
  runs: readonly SingleLineExpandedVisualRun[];
  baseSizePt: number;
  latinFactor?: number;
  invertColor?: boolean;
  trailingZws?: boolean;
}) {
  if (runs.length === 0) {
    return trailingZws ? <span data-studio-run-index={0}>{"\u200b"}</span> : null;
  }
  return (
    <>
      {runs.map((run, index) => {
        const fmt = run.format;
        const authoredPt = fmt?.fontSizePt ?? baseSizePt;
        const compressed = run.isLatinCompressed && latinFactor > 0 && latinFactor < 1;
        const effectivePt = effectiveCompressedFontSizePt(authoredPt, latinFactor, compressed);
        const runStyle: CSSProperties = {
          ...(fmt?.fontId ? { fontFamily: editorFontFamilyStack(fmt.fontId) } : {}),
          ...(fmt?.fontSizePt !== undefined || compressed ? { fontSize: `${effectivePt}pt` } : {}),
          ...(fmt?.bold !== undefined ? { fontWeight: fmt.bold ? 700 : 400 } : {}),
          ...(fmt?.italic !== undefined ? { fontStyle: fmt.italic ? "italic" : "normal" } : {}),
          ...(fmt?.underline !== undefined ? { textDecoration: fmt.underline ? "underline" : "none" } : {}),
          ...(invertColor ? { color: "#fff" } : fmt?.color ? { color: fmt.color } : {}),
        };
        const isLast = index === runs.length - 1;
        return (
          <span
            key={index}
            data-studio-run-index={index}
            data-studio-page-number-field={run.isPageField ? "true" : undefined}
            data-studio-total-pages-field={run.isTotalPagesField ? "true" : undefined}
            data-studio-typographic-latin={compressed ? "true" : undefined}
            data-studio-run-font-size-pt={fmt?.fontSizePt !== undefined ? String(fmt.fontSizePt) : undefined}
            data-studio-effective-font-size-pt={String(effectivePt)}
            data-studio-run-font-id={fmt?.fontId ?? undefined}
            data-studio-run-color={fmt?.color ?? undefined}
            style={runStyle}
          >
            {isLast && trailingZws ? `${run.text}\u200b` : run.text}
          </span>
        );
      })}
    </>
  );
}

/** A natural-size mirror preserves textarea wrapping even inside a zoom transform. */
export function StudioTextFrame({ frameId, historyBridge, text, textRuns, singleLine = false, masterFieldPlaceholder = false, compressPageField = true, typographicPreferences, frameWidthMm, frameHeightMm, onAutoHeight, editable, typography, textColor, backgroundColor, borderPattern, showNoneBorderGuide = false, textAlign, paragraphAligns, keyboardLayout, wrapExclusions, skipByLeading = false, onFocus, onText, onRestore, onStyle }: {
  frameId?: string; historyBridge?: StudioFrameHistoryBridge;
  text: string; textRuns?: FrameTextRun[]; singleLine?: boolean; masterFieldPlaceholder?: boolean; compressPageField?: boolean; typographicPreferences?: TypographicPreferences; frameWidthMm?: number; frameHeightMm?: number; onAutoHeight?: (heightMm: number) => void;
  editable: boolean; typography?: DocumentStudioSettings["typography"];
  keyboardLayout?: KeyboardLayout | null;
  wrapExclusions?: readonly RunAroundRect[];
  skipByLeading?: boolean;
  textColor?: string; backgroundColor?: string; borderPattern?: BorderPatternId; showNoneBorderGuide?: boolean; textAlign?: StudioTextAlign; paragraphAligns?: ParagraphAlign[];
  onFocus: () => void; onText: (text: string, edit?: TextEditRange, textRuns?: FrameTextRun[] | null) => void;
  onRestore: (snap: { text: string; textAlign?: StudioTextAlign | null; paragraphAligns?: ParagraphAlign[] | null }) => void;
  onStyle: (patch: Partial<Pick<StudioFrame, "typography" | "textColor">> & { textAlign?: StudioTextAlign | null; paragraphAligns?: ParagraphAlign[] | null; textRuns?: FrameTextRun[] | null }) => void;
}) {
  const ref = useRef<HTMLTextAreaElement | HTMLInputElement>(null), mirror = useRef<HTMLDivElement>(null), textRef = useRef<HTMLDivElement>(null), sizerRef = useRef<HTMLDivElement>(null), visible = useRef<HTMLDivElement>(null);
  const dismissed = useRef(false);
  const [boxes,setBoxes] = useState<TextLineBox[]>([]);
  const [caret,setCaret] = useState<TextLineBox | null>(null);
  const [padY,setPadY] = useState({ top: 2, bottom: 2 });
  const [fontEpoch,setFontEpoch] = useState(0);
  const [alignLabel,setAlignLabel] = useState(textAlign ?? "");
  const [isOverset, setIsOverset] = useState(false);
  const padShifts = useRef(0);
  const lastSizerWidthRef = useRef(0);
  const history = useRef(createFrameHistory());
  const restoreSelection = useRef<[number, number] | null>(null);
  const remembered = useRef(false);
  const historyKey = useRef(false);
  const pendingEdit = useRef<TextEditRange | null>(null);
  const model = useRef({ text, textRuns, textAlign, paragraphAligns });
  model.current = { text, textRuns, textAlign, paragraphAligns };
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const onAutoHeightRef = useRef(onAutoHeight);
  onAutoHeightRef.current = onAutoHeight;
  const frameHeightMmRef = useRef(frameHeightMm);
  frameHeightMmRef.current = frameHeightMm;
  const resolvedTypography = typography ?? { ...defaultDocumentSettings().typography, defaultRtlFontId: "jameel-noori-nastaleeq" as const };
  const family = typography ? editorFontFamilyStack(typography.defaultRtlFontId) : '"Jameel Noori Nastaleeq", serif';
  const size = typography?.bodyFontSizePt ?? 12;
  const editorFamily = typography ? getFontById(typography.defaultRtlFontId).editorFamily : "Jameel Noori Nastaleeq";
  const singleLineModel = singleLine ? buildSingleLineDisplayModel(text, textRuns, masterFieldPlaceholder) : null;
  const displayText = singleLineModel ? singleLineModel.displayText : text;
  const visualRuns = singleLineModel ? singleLineModel.visualRuns : [];
  const effectiveTypographicPrefs = typographicPreferences ?? resolvedTypography.preferences;
  const latinFactor = singleLine ? resolveSingleLineLatinFactor(effectiveTypographicPrefs, "rtl") : 1;
  const expandedRuns = singleLine
    ? expandVisualRunsWithLatinCompression(visualRuns, { latinFactor, compressPageField })
    : [];
  const hasInlineRuns =
    singleLine &&
    (visualRuns.some((r) => r.format !== undefined || r.isPageField || r.isTotalPagesField) ||
      (latinFactor < 1 && expandedRuns.some((r) => r.isLatinCompressed)));
  const maxRunSizePt = singleLine
    ? visualRuns.reduce((acc, r) => Math.max(acc, r.format?.fontSizePt ?? size), size)
    : size;
  const effectiveAutoHeightTypo = maxRunSizePt > size ? { ...resolvedTypography, bodyFontSizePt: maxRunSizePt } : resolvedTypography;
  const leading = blockLeadingPt({type:"paragraph"},family,maxRunSizePt > size ? { ...resolvedTypography, bodyFontSizePt: maxRunSizePt } : (typography ?? {bodyFontSizePt:12,lineHeight:1.5}),"rtl");
  const baseInlineFormatRef = useRef({ fontId: resolvedTypography.defaultRtlFontId, fontSizePt: size, color: textColor ?? "#000000" });
  baseInlineFormatRef.current = { fontId: resolvedTypography.defaultRtlFontId, fontSizePt: size, color: textColor ?? "#000000" };
  const runsKey = textRuns ? JSON.stringify(textRuns) : "";
  const hasWrap = !singleLine && Boolean(wrapExclusions?.length);
  const paragraphPaint = !singleLine && (Boolean(paragraphAligns?.length) || hasWrap);
  const wrapKey = wrapExclusions?.map(ex => `${ex.left.toFixed(1)},${ex.top.toFixed(1)},${ex.right.toFixed(1)},${ex.bottom.toFixed(1)},${ex.wrapSide ?? ""},${ex.shape ?? ""}`).join(";") ?? "";
  useLayoutEffect(() => {
    const host = visible.current;
    if (!host || singleLine) return;
    applyStoryRunAround(host, wrapExclusions ?? [], "rtl", { skipByLeading, allowInsideFrame: true });
  }, [text, wrapKey, skipByLeading, singleLine, leading, family, textAlign, paragraphAligns, fontEpoch, paragraphPaint]);
  const leadingKey = JSON.stringify(typography?.leading ?? null);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const target = readFormattingTarget(input);
    if (target?.owner !== "frame" || target.input !== input) return;
    input.closest<HTMLElement>("[data-studio-root]")?.dispatchEvent(new Event(FORMATTING_TARGET_CHANGE));
  }, [leadingKey, editorFamily, size, textColor, textAlign]);
  const parts = text.split("\n");
  const snapshot = useCallback((): FrameAlignSnapshot => {
    const input = ref.current;
    const current = model.current;
    return { text: current.text, textAlign: current.textAlign, paragraphAligns: current.paragraphAligns ? [...current.paragraphAligns] : undefined, start: input?.selectionStart ?? 0, end: input?.selectionEnd ?? 0 };
  }, []);
  const rememberAt = useCallback((text: string, start: number, end: number, options?: FrameRememberOptions) => {
    const current = model.current;
    const snap: FrameAlignSnapshot = {
      text,
      textAlign: current.textAlign,
      paragraphAligns: current.paragraphAligns ? [...current.paragraphAligns] : undefined,
      start,
      end,
    };
    if (historyBridge && frameId) {
      historyBridge.recordFrameEdit(frameId, snap, options);
    } else {
      history.current.remember(snap, options);
    }
  }, [frameId, historyBridge]);
  const remember = useCallback((options?: FrameRememberOptions) => {
    const input = ref.current;
    rememberAt(model.current.text, input?.selectionStart ?? 0, input?.selectionEnd ?? 0, options);
  }, [rememberAt]);
  const applySnapshot = useCallback((next: FrameAlignSnapshot) => {
    restoreSelection.current = [next.start, next.end];
    onRestoreRef.current({ text: singleLine ? normalizeSingleLineText(next.text) : next.text, textAlign: next.textAlign ?? null, paragraphAligns: next.paragraphAligns ?? null });
  }, [singleLine]);
  const undo = useCallback(() => {
    if (historyBridge) return historyBridge.runHistoryCommand("undo");
    const next = history.current.undo(snapshot());
    if (next) applySnapshot(next);
    return true;
  }, [applySnapshot, historyBridge, snapshot]);
  const redo = useCallback(() => {
    if (historyBridge) return historyBridge.runHistoryCommand("redo");
    const next = history.current.redo(snapshot());
    if (next) applySnapshot(next);
    return true;
  }, [applySnapshot, historyBridge, snapshot]);
  const publishAlign = useCallback((input: HTMLInputElement | HTMLTextAreaElement, start: number, end: number) => {
    const current = model.current;
    const label = singleLine ? current.textAlign ?? "" : toolbarParagraphAlign(input.value, current.textAlign, current.paragraphAligns, start, end);
    input.dataset.studioFrameTextAlign = label;
    setAlignLabel(prev => prev === label ? prev : label);
    let formattingSig = label;
    if (singleLine) {
      const summary = readSingleLineSelectionFormat(
        current.text,
        current.textRuns,
        start,
        end,
        baseInlineFormatRef.current,
        masterFieldPlaceholder,
      );
      const fontLabel = summary.fontId === "mixed" ? "__mixed__" : getFontById(summary.fontId).editorFamily;
      const sizeLabel = summary.fontSizePt === "mixed" ? "__mixed__" : String(summary.fontSizePt);
      const colorLabel = summary.color === "mixed" ? "__mixed__" : summary.color;
      input.dataset.studioFrameFontFamily = fontLabel;
      input.dataset.studioFrameFontSizePt = sizeLabel;
      input.dataset.studioFrameTextColor = colorLabel;
      input.dataset.studioFrameBold = summary.bold ? "true" : "false";
      input.dataset.studioFrameItalic = summary.italic ? "true" : "false";
      input.dataset.studioFrameUnderline = summary.underline ? "true" : "false";
      formattingSig = `${label}|${fontLabel}|${sizeLabel}|${colorLabel}|${summary.bold ? 1 : 0}|${summary.italic ? 1 : 0}|${summary.underline ? 1 : 0}`;
    }
    if (input.dataset.studioFrameAlignPublished !== formattingSig) {
      input.dataset.studioFrameAlignPublished = formattingSig;
      input.closest<HTMLElement>("[data-studio-root]")?.dispatchEvent(new Event(FORMATTING_TARGET_CHANGE));
    }
  }, [masterFieldPlaceholder, singleLine]);
  const measure = useCallback(() => {
    const input=ref.current, clone=mirror.current;
    const target = input ? readFormattingTarget(input) : undefined;
    const focused = document.activeElement === input;
    const ownsSelection = target ? target.owner === "frame" && target.input === input : focused;
    if(!input || !clone || !ownsSelection || !editable || dismissed.current) { setCaret(null);setBoxes(prev=>prev.length?[]:prev);return; }
    if (input.scrollTop !== 0) input.scrollTop = 0;
    if (input.scrollLeft !== 0) input.scrollLeft = 0;
    if (visible.current) {
      if (visible.current.scrollTop !== 0) visible.current.scrollTop = 0;
      if (visible.current.scrollLeft !== 0) visible.current.scrollLeft = 0;
    }
    const selectionStart = input.selectionStart ?? 0, selectionEnd = input.selectionEnd ?? selectionStart;
    publishAlign(input, selectionStart, selectionEnd);
    const shift = `translate(${-input.scrollLeft}px,${-input.scrollTop}px)`;
    if (paragraphPaint) {
      clone.style.transform = shift;
      const visibleText = visible.current?.firstElementChild;
      if (visibleText instanceof HTMLElement) visibleText.style.transform = shift;
      const paragraphs = [...clone.querySelectorAll<HTMLElement>("[data-studio-frame-paragraph]")];
      const value = input.value;
      const chunks = value.split("\n");
      if (paragraphs.length !== chunks.length) return;
      const collapsed = selectionStart === selectionEnd;
      const paragraphOffset = (index: number) => {
        const paragraph = paragraphIndexAt(value, index);
        const breakBefore = index <= 0 ? -1 : value.lastIndexOf("\n", index - 1);
        return { paragraph, offset: index - (breakBefore < 0 ? 0 : breakBefore + 1) };
      };
      const caretPlace = paragraphOffset(selectionStart);
      paragraphs.forEach((paragraph, index) => {
        const part = chunks[index] ?? "";
        const atEnd = collapsed && index === caretPlace.paragraph && caretPlace.offset === part.length;
        const node = paragraph.firstChild;
        const shown = part.length === 0 || atEnd ? `${part}\u200b` : part;
        if (node?.nodeType === Node.TEXT_NODE && node.textContent !== shown) node.textContent = shown;
      });
      const locate = (index: number) => {
        const place = paragraphOffset(index);
        const node = paragraphs[place.paragraph]?.firstChild;
        if (node?.nodeType !== Node.TEXT_NODE) return null;
        return { node: node as Text, offset: Math.max(0, Math.min(place.offset, node.textContent?.length ?? 0)) };
      };
      const startPoint = locate(selectionStart), endPoint = locate(selectionEnd);
      if (!startPoint || !endPoint) return;
      const range = document.createRange();
      range.setStart(startPoint.node, startPoint.offset);
      range.setEnd(endPoint.node, endPoint.offset);
      const bounds = clone.getBoundingClientRect(), scale = bounds.width / clone.offsetWidth || 1;
      const origin = input.getBoundingClientRect();
      if (collapsed) {
        setBoxes(prev => prev.length ? [] : prev);
        if (!focused) { setCaret(null); return; }
        let rect = range.getBoundingClientRect();
        if (!rect.height && startPoint.offset < startPoint.node.length) { range.setEnd(startPoint.node, startPoint.offset + 1); rect = range.getBoundingClientRect(); }
        const pitch = leading * 4 / 3;
        const rawTop = (lineBoxTop(rect.top, rect.height, pitch * scale) - origin.top) / scale;
        const top = singleLine ? Math.max(3, Math.min(input.clientHeight - pitch - 2, rawTop)) : Math.max(3, rawTop);
        const caretHeight = Math.min(pitch, input.clientHeight - top - 2);
        if (!singleLine && (rawTop >= input.clientHeight - 2 || caretHeight < 2)) { setCaret(null); return; }
        const computed = getComputedStyle(input);
        const rightInset = parseFloat(computed.borderRightWidth) + parseFloat(computed.paddingRight);
        const emptyRight = input.offsetWidth - rightInset - 2 / scale;
        const leftInset = parseFloat(computed.borderLeftWidth) + parseFloat(computed.paddingLeft);
        const emptyLeft = leftInset + 2 / scale;
        const emptyCenter = input.offsetWidth / 2;
        const paragraphAlign = paragraphAligns?.[caretPlace.paragraph] ?? textAlign;
        const alignName = paragraphAlign === "justify-all" ? "justify" : paragraphAlign ?? computed.textAlign;
        const measured = Math.max(3, Math.min(input.clientWidth - 3 - 2 / scale, (rect.left - origin.left) / scale - 3 / scale));
        const emptyLine = emptyFrameCaretLeft(value, selectionStart, alignName, computed.direction === "ltr" ? "ltr" : "rtl", { left: emptyLeft, right: emptyRight, center: emptyCenter });
        setCaret({ left: emptyLine ?? measured, top, width: 2 / scale, height: caretHeight });
      } else {
        setCaret(null);
        const next = selectedLineBoxes(clone, range, bounds).map(box => ({ ...box, left: (box.left - origin.left) / scale, top: (box.top - origin.top) / scale, width: box.width / scale, height: box.height / scale }));
        setBoxes(prev => prev.length || next.length ? next : prev);
      }
      return;
    }
    if (singleLine && hasInlineRuns) {
      clone.style.transform = shift;
      const locateInSpans = (offset: number): { node: Text; offset: number } | null => {
        const spans = Array.from(clone.querySelectorAll<HTMLElement>("[data-studio-run-index]"));
        let acc = 0;
        for (const span of spans) {
          const node = span.firstChild;
          if (node?.nodeType !== Node.TEXT_NODE) continue;
          const len = node.textContent?.length ?? 0;
          if (offset <= acc + len) {
            return { node: node as Text, offset: Math.max(0, Math.min(offset - acc, len)) };
          }
          acc += len;
        }
        const lastSpan = spans[spans.length - 1];
        const lastNode = lastSpan?.firstChild;
        if (lastNode?.nodeType === Node.TEXT_NODE) {
          return { node: lastNode as Text, offset: lastNode.textContent?.length ?? 0 };
        }
        return null;
      };
      const startPoint = locateInSpans(selectionStart);
      const endPoint = locateInSpans(selectionEnd);
      if (!startPoint || !endPoint) return;
      const range = document.createRange();
      range.setStart(startPoint.node, startPoint.offset);
      range.setEnd(endPoint.node, endPoint.offset);
      const bounds = clone.getBoundingClientRect(), scale = bounds.width / clone.offsetWidth || 1;
      if (selectionStart === selectionEnd) {
        setBoxes(prev => prev.length ? [] : prev);
        if (!focused) { setCaret(null); return; }
        let rect = range.getBoundingClientRect();
        if (!rect.height && startPoint.offset < startPoint.node.length) {
          range.setEnd(startPoint.node, startPoint.offset + 1);
          rect = range.getBoundingClientRect();
        }
        const pitch = leading * 4 / 3;
        const rawTop = (lineBoxTop(rect.top, rect.height, pitch * scale) - bounds.top) / scale;
        const top = Math.max(3, Math.min(input.clientHeight - pitch - 2, rawTop));
        const caretHeight = Math.min(pitch, input.clientHeight - top - 2);
        const computed = getComputedStyle(input);
        const rightInset = parseFloat(computed.borderRightWidth) + parseFloat(computed.paddingRight);
        const emptyRight = input.offsetWidth - rightInset - 2 / scale;
        const leftInset = parseFloat(computed.borderLeftWidth) + parseFloat(computed.paddingLeft);
        const emptyLeft = leftInset + 2 / scale;
        const emptyCenter = input.offsetWidth / 2;
        const emptyPosition = textAlign === "left" ? emptyLeft : textAlign === "center" || textAlign === "justify" || textAlign === "justify-all" ? emptyCenter : emptyRight;
        const measured = Math.max(3, Math.min(input.clientWidth - 3 - 2 / scale, (rect.left - bounds.left) / scale - 3 / scale));
        setCaret({ left: input.value.length === 0 ? emptyPosition : measured, top, width: 2 / scale, height: caretHeight });
      } else {
        setCaret(null);
        const next = selectedLineBoxes(clone, range, bounds).map(box => ({ ...box, left: (box.left - bounds.left) / scale, top: (box.top - bounds.top) / scale, width: box.width / scale, height: box.height / scale }));
        setBoxes(prev => prev.length || next.length ? next : prev);
      }
      return;
    }
    clone.textContent=input.value+"\u200b";
    clone.style.transform = shift;
    const range=document.createRange();range.setStart(clone.firstChild!,selectionStart);range.setEnd(clone.firstChild!,selectionEnd);
    const bounds=clone.getBoundingClientRect(),scale=bounds.width/clone.offsetWidth || 1;
    if(selectionStart===selectionEnd){
      setBoxes(prev=>prev.length?[]:prev);
      if (!focused) { setCaret(null); return; }
      let rect=range.getBoundingClientRect();
      if(!rect.height){range.setEnd(clone.firstChild!,selectionEnd+1);rect=range.getBoundingClientRect();}
      const pitch=leading*4/3;
      const rawTop = (lineBoxTop(rect.top, rect.height, pitch * scale) - bounds.top) / scale;
      const top = singleLine ? Math.max(3, Math.min(input.clientHeight - pitch - 2, rawTop)) : Math.max(3, rawTop);
      const caretHeight = Math.min(pitch, input.clientHeight - top - 2);
      if (!singleLine && (rawTop >= input.clientHeight - 2 || caretHeight < 2)) { setCaret(null); return; }
      const computed = getComputedStyle(input);
      const rightInset = parseFloat(computed.borderRightWidth) + parseFloat(computed.paddingRight);
      const emptyRight = input.offsetWidth - rightInset - 2/scale;
      const leftInset = parseFloat(computed.borderLeftWidth) + parseFloat(computed.paddingLeft);
      const emptyLeft = leftInset + 2/scale;
      const emptyCenter = input.offsetWidth / 2;
      const emptyPosition = textAlign === "left" ? emptyLeft : textAlign === "center" || textAlign === "justify" || textAlign === "justify-all" ? emptyCenter : emptyRight;
      const measured = Math.max(3, Math.min(input.clientWidth - 3 - 2 / scale, (rect.left - bounds.left) / scale - 3 / scale));
      const emptyLine = singleLine ? null : emptyFrameCaretLeft(input.value, selectionStart, computed.textAlign, computed.direction === "ltr" ? "ltr" : "rtl", { left: emptyLeft, right: emptyRight, center: emptyCenter });
      setCaret({left: emptyLine ?? (input.value.length === 0 ? emptyPosition : measured), top, width: 2 / scale, height: caretHeight});
    }else{
      setCaret(null);
      const next=selectedLineBoxes(clone,range,bounds).map(box=>({...box,left:(box.left-bounds.left)/scale,top:(box.top-bounds.top)/scale,width:box.width/scale,height:box.height/scale}));
      setBoxes(prev=>prev.length||next.length?next:prev);
    }
  }, [editable, leading, family, textAlign, paragraphAligns, paragraphPaint, singleLine, hasInlineRuns, runsKey, publishAlign]);
  useLayoutEffect(() => {
    const pending = restoreSelection.current;
    const input = ref.current;
    if (pending && input) {
      restoreSelection.current = null;
      const start = Math.max(0, Math.min(pending[0], input.value.length));
      const end = Math.max(start, Math.min(pending[1], input.value.length));
      input.setSelectionRange(start, end);
    }
    measure();
  }, [measure, text, runsKey, leading, family, editable, textAlign, paragraphAligns, frameWidthMm, frameHeightMm, padY.top, padY.bottom]);
  const measureAutoHeight = useCallback(() => {
    if (!singleLine) return;
    const input = ref.current;
    if (input) {
      if (input.scrollTop !== 0) input.scrollTop = 0;
      if (input.scrollLeft !== 0) input.scrollLeft = 0;
    }
    const sizer = sizerRef.current;
    const syncHeight = onAutoHeightRef.current;
    if (!sizer || !syncHeight) return;
    const sizerBox = sizer.getBoundingClientRect();
    if (sizer.offsetWidth <= 0 && sizerBox.width <= 0) return;
    const scale = sizer.offsetWidth > 0 && sizerBox.width > 0 ? sizerBox.width / sizer.offsetWidth : 1;
    const contentBoxHeightPx = sizerBox.height > 0 ? sizerBox.height / scale : sizer.offsetHeight;
    let inkTopOffsetPx: number | null = null;
    let inkBottomOffsetPx: number | null = null;
    if (displayText.length > 0 && sizer.firstChild) {
      const range = document.createRange();
      range.selectNodeContents(sizer);
      const ink = range.getBoundingClientRect();
      if (ink.height >= 0.5) {
        inkTopOffsetPx = (ink.top - sizerBox.top) / scale;
        inkBottomOffsetPx = (ink.bottom - sizerBox.top) / scale;
      }
    }
    const nextHMm = singleLineWrappedOuterHeightMm({
      typography: effectiveAutoHeightTypo,
      contentBoxHeightPx,
      inkTopOffsetPx,
      inkBottomOffsetPx,
    });
    if (shouldSyncSingleLineHeightMm(frameHeightMmRef.current ?? 0, nextHMm)) {
      syncHeight(nextHMm);
    }
  }, [displayText, effectiveAutoHeightTypo, singleLine]);
  useLayoutEffect(() => {
    if (!singleLine) return;
    measureAutoHeight();
  }, [singleLine, measureAutoHeight, displayText, runsKey, leading, family, size, textAlign, frameWidthMm, frameHeightMm, fontEpoch]);
  useEffect(() => {
    if (!singleLine || typeof ResizeObserver === "undefined") return;
    const sizer = sizerRef.current;
    if (!sizer) return;
    lastSizerWidthRef.current = sizer.getBoundingClientRect().width || sizer.offsetWidth;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? sizer.getBoundingClientRect().width;
      if (Math.abs(width - lastSizerWidthRef.current) <= 0.25) return;
      lastSizerWidthRef.current = width;
      measureAutoHeight();
    });
    observer.observe(sizer);
    return () => observer.disconnect();
  }, [singleLine, measureAutoHeight]);
  const alignKey = `${displayText}\0${runsKey}\0${leading}\0${family}\0${size}\0${frameWidthMm ?? 0}\0${frameHeightMm ?? 0}\0${fontEpoch}`;
  const alignKeyRef = useRef(alignKey);
  useLayoutEffect(() => {
    if (alignKeyRef.current !== alignKey) { alignKeyRef.current = alignKey; padShifts.current = 0; }
    if (!singleLine) return;
    const node = textRef.current;
    if (!node?.textContent) {
      setPadY(prev => prev.top === 2 && prev.bottom === 2 ? prev : { top: 2, bottom: 2 });
      return;
    }
    const box = node.getBoundingClientRect();
    const scale = node.offsetWidth > 0 && box.width > 0 ? box.width / node.offsetWidth : 1;
    const sizer = sizerRef.current;
    if (sizer && sizer.offsetWidth > 0) {
      const sizerBox = sizer.getBoundingClientRect();
      const sizerScale = sizerBox.width > 0 ? sizerBox.width / sizer.offsetWidth : scale;
      const sizerHeight = sizerBox.height > 0 ? sizerBox.height / sizerScale : sizer.offsetHeight;
      const visibleHeight = box.height > 0 ? box.height / scale : node.offsetHeight;
      if (Math.abs(sizerHeight - visibleHeight) > 1.5) return;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    const ink = range.getBoundingClientRect();
    if (ink.height < 0.5) return;
    const computed = getComputedStyle(node);
    const above = (ink.top - box.top) / scale - (parseFloat(computed.borderTopWidth) || 0);
    const below = (box.bottom - ink.bottom) / scale - (parseFloat(computed.borderBottomWidth) || 0);
    if (Math.abs(below - above) < 0.5) { padShifts.current = 0; return; }
    if (padShifts.current >= 5) return;
    padShifts.current += 1;
    setPadY(prev => {
      const next = centerSingleLinePadding(prev, above, below);
      return Math.abs(next.top - prev.top) < 0.25 && Math.abs(next.bottom - prev.bottom) < 0.25 ? prev : next;
    });
  }, [singleLine, alignKey, padY.top, padY.bottom]);
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts) return;
    let cancelled = false;
    const rerun = () => { if (!cancelled) setFontEpoch(epoch => epoch + 1); };
    if (typeof fonts.addEventListener === "function") fonts.addEventListener("loadingdone", rerun);
    if (fonts.ready && typeof fonts.ready.then === "function") void fonts.ready.then(rerun, () => {});
    if (typeof fonts.load === "function") {
      const spec = `${size}pt "${editorFamily}"`;
      void fonts.load(spec, displayText || "ا").then(rerun, () => {});
    }
    return () => {
      cancelled = true;
      if (typeof fonts.removeEventListener === "function") fonts.removeEventListener("loadingdone", rerun);
    };
  }, [editorFamily, size, displayText]);
  const measureOverset = useCallback(() => {
    const input = ref.current;
    if (input) {
      if (input.scrollTop !== 0) input.scrollTop = 0;
      if (input.scrollLeft !== 0) input.scrollLeft = 0;
    }
    const vis = visible.current;
    if (vis) {
      if (vis.scrollTop !== 0) vis.scrollTop = 0;
      if (vis.scrollLeft !== 0) vis.scrollLeft = 0;
    }
    if (singleLine) {
      setIsOverset(prev => prev ? false : prev);
      return;
    }
    const host = paragraphPaint && vis ? vis : input;
    if (!host) return;
    const next = isMultiLineTextOverset({
      text,
      scrollHeightPx: host.scrollHeight,
      clientHeightPx: host.clientHeight,
    });
    setIsOverset(prev => prev === next ? prev : next);
  }, [paragraphPaint, singleLine, text]);
  useLayoutEffect(() => {
    measureOverset();
  }, [measureOverset, leading, family, size, textAlign, paragraphAligns, wrapKey, skipByLeading, frameWidthMm, frameHeightMm, fontEpoch]);
  useEffect(() => {
    if (singleLine || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measureOverset());
    if (ref.current) observer.observe(ref.current);
    if (paragraphPaint && visible.current) observer.observe(visible.current);
    return () => observer.disconnect();
  }, [singleLine, paragraphPaint, measureOverset]);
  const emitTextEdit = useCallback((nextRaw: string, edit?: TextEditRange) => {
    if (singleLine && (masterFieldPlaceholder || Boolean(model.current.textRuns?.length))) {
      const reconciled = applySingleLineDisplayEdit(
        model.current.text,
        model.current.textRuns,
        nextRaw,
        masterFieldPlaceholder,
        edit,
      );
      onText(reconciled.text, edit, reconciled.textRuns ?? null);
      return;
    }
    onText(singleLine ? normalizeSingleLineText(nextRaw) : nextRaw, edit);
  }, [masterFieldPlaceholder, onText, singleLine]);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    return registerFrameStyleUpdater(input, (patch) => {
      if (singleLine && patch.inlineFormat) {
        const start = input.selectionStart ?? 0;
        const end = input.selectionEnd ?? start;
        const hasSelection = end > start;
        const isToggle = Boolean(patch.inlineFormat.toggleBold || patch.inlineFormat.toggleItalic || patch.inlineFormat.toggleUnderline);
        if (hasSelection || (isToggle && input.value.length > 0)) {
          const targetStart = hasSelection ? start : 0;
          const targetEnd = hasSelection ? end : input.value.length;
          const next = applySingleLineSelectionFormat(
            model.current.text,
            model.current.textRuns,
            targetStart,
            targetEnd,
            patch.inlineFormat,
            baseInlineFormatRef.current,
            masterFieldPlaceholder,
          );
          restoreSelection.current = [start, end];
          onStyle({ textRuns: next.textRuns ?? null });
          requestAnimationFrame(() => {
            if (input.isConnected) {
              input.setSelectionRange(start, end);
              publishAlign(input, start, end);
              measure();
            }
          });
          return;
        }
      }
      if (!patch.textAlign || singleLine || !(input instanceof HTMLTextAreaElement)) {
        const { inlineFormat: _inline, ...frameLevelPatch } = patch;
        if (Object.keys(frameLevelPatch).length > 0) onStyle(frameLevelPatch);
        return;
      }
      const start = input.selectionStart ?? 0;
      const end = input.selectionEnd ?? start;
      const next = applyParagraphAlignment(input.value, model.current.textAlign, model.current.paragraphAligns, start, end, patch.textAlign);
      const unchanged = (next.textAlign ?? null) === (model.current.textAlign ?? null) && JSON.stringify(next.paragraphAligns) === JSON.stringify(model.current.paragraphAligns ?? null);
      if (!unchanged) remember();
      const { inlineFormat: _inline, ...frameLevelPatch } = patch;
      onStyle({ ...frameLevelPatch, ...next });
    });
  }, [masterFieldPlaceholder, measure, onStyle, publishAlign, remember, singleLine]);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const unregisterDoc = registerFrameHistory(input, { undo, redo });
    const unregisterInserter = registerFrameTextInserter(input, (token) => {
      if (!editable || input.readOnly) return false;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      if (singleLine && masterFieldPlaceholder && (token === PAGE_NUMBER_TOKEN || token === TOTAL_PAGES_TOKEN)) {
        rememberAt(model.current.text, start, end);
        const inserted = insertPageNumberTokenInSingleLine(
          model.current.text,
          model.current.textRuns,
          start,
          end,
          token,
          true,
        );
        restoreSelection.current = [inserted.nextDisplayCaret, inserted.nextDisplayCaret];
        onText(inserted.text, { start, end }, inserted.textRuns ?? null);
        requestAnimationFrame(() => {
          if (input.isConnected) {
            input.focus({ preventScroll: true });
            input.setSelectionRange(inserted.nextDisplayCaret, inserted.nextDisplayCaret);
          }
        });
        return true;
      }
      const insertion = singleLine ? normalizeSingleLineText(token) : token;
      rememberAt(input.value, start, end);
      const nextValue = input.value.slice(0, start) + insertion + input.value.slice(end);
      restoreSelection.current = [start + insertion.length, start + insertion.length];
      emitTextEdit(nextValue, { start, end });
      requestAnimationFrame(() => {
        if (input.isConnected) {
          input.focus({ preventScroll: true });
          input.setSelectionRange(start + insertion.length, start + insertion.length);
        }
      });
      return true;
    });
    const unregisterBridge = historyBridge && frameId
      ? historyBridge.registerFrameControl(frameId, { getSnapshot: snapshot, applySnapshot })
      : undefined;
    return () => {
      unregisterDoc();
      unregisterInserter();
      unregisterBridge?.();
    };
  }, [applySnapshot, editable, emitTextEdit, frameId, historyBridge, masterFieldPlaceholder, onText, redo, rememberAt, singleLine, snapshot, undo]);
  useEffect(() => {
    let raf = 0;
    const update = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure(); }); };
    const root = ref.current?.closest<HTMLElement>("[data-studio-root]");
    const pointer = (event: PointerEvent) => {
      const target=event.target instanceof Element?event.target:null;
      if(target===ref.current) dismissed.current=false;
      else if(!isFormattingSurface(target)) dismissed.current=true;
      update();
    };
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("selectionchange", update);
    root?.addEventListener(FORMATTING_TARGET_CHANGE, update);
    if (fonts && typeof fonts.addEventListener === "function") fonts.addEventListener("loadingdone", update);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (ref.current && observer) observer.observe(ref.current);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("selectionchange", update);
      root?.removeEventListener(FORMATTING_TARGET_CHANGE, update);
      if (fonts && typeof fonts.removeEventListener === "function") fonts.removeEventListener("loadingdone", update);
    };
  }, [measure]);
  const frameBorder = borderPattern === "none" ? (showNoneBorderGuide ? "1px dashed #94a3b8" : "none") : "1px solid #000";
  const style: CSSProperties = { position:"absolute",inset:0,width:"100%",height:"100%",boxSizing:"border-box",border:frameBorder,...(singleLine ? { paddingTop: padY.top, paddingRight: 2, paddingBottom: padY.bottom, paddingLeft: 2 } : { padding: 2 }),fontFamily:family,fontSize:`${size}pt`,lineHeight:`${leading}pt`,fontVariantLigatures:"normal",fontFeatureSettings:"normal",direction:"rtl",unicodeBidi:"plaintext",textIndent:0,tabSize:8,fontKerning:"auto",whiteSpace:"pre-wrap",overflowWrap:"break-word",overflow:"hidden",color:textColor ?? "#000",textAlign:textAlign === "justify-all" ? "justify" : textAlign,textAlignLast:textAlign === "justify-all" ? "justify" : undefined };
  const handlePaste = (event: ReactClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!singleLine) return;
    event.preventDefault();
    const input = event.currentTarget, normalized = normalizeSingleLineText(event.clipboardData.getData("text/plain"));
    const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
    rememberAt(input.value, start, end);
    const value = input.value.slice(0, start) + normalized + input.value.slice(end);
    emitTextEdit(value, { start, end });
    requestAnimationFrame(() => { input.setSelectionRange(start + normalized.length, start + normalized.length); });
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (singleLine && (event.key === "Enter" || event.key === "NumpadEnter")) {
      event.preventDefault();
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      if (historyBridge && frameId) historyBridge.closeFrameGroup(frameId);
      else history.current.closeGroup();
    }
    if (keyboardLayout) {
      const mapped = resolveKey(keyboardLayout, event);
      if (mapped !== null) {
        event.preventDefault();
        const input = event.currentTarget, start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
        const insertion = singleLine ? normalizeSingleLineText(mapped) : mapped;
        rememberAt(input.value, start, end, /\s/.test(insertion) ? undefined : { groupKey: "insert" });
        restoreSelection.current = [start + insertion.length, start + insertion.length];
        emitTextEdit(input.value.slice(0, start) + insertion + input.value.slice(end), { start, end });
        requestAnimationFrame(() => input.setSelectionRange(start + insertion.length, start + insertion.length));
      }
    }
    // Ctrl/Cmd+Up/Down: logical paragraph starts in a multi-line textarea.
    // resolveKey already ignores ctrl/meta, so this does not fight Monotype mapping.
    if (!singleLine && !event.altKey && (event.ctrlKey || event.metaKey)
        && (event.key === "ArrowUp" || event.key === "ArrowDown")
        && event.currentTarget instanceof HTMLTextAreaElement) {
      const input = event.currentTarget;
      const next = frameParagraphNavigationSelection(
        input.value,
        input.selectionStart ?? 0,
        input.selectionEnd ?? 0,
        input.selectionDirection,
        event.key,
        event.shiftKey,
      );
      event.preventDefault();
      event.stopPropagation();
      input.setSelectionRange(next.start, next.end, next.direction);
      measure();
      return;
    }
    if (event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const isZKey = event.code === "KeyZ" || event.key.toLowerCase() === "z";
    if (isZKey) {
      event.preventDefault();
      event.stopPropagation();
      historyKey.current = true;
      if (event.shiftKey) redo(); else undo();
    }
  };
  const handleCompositionEnd = (input: HTMLInputElement | HTMLTextAreaElement, data: string) => {
    if (!keyboardLayout || !data) return;
    const mapped = mapLatinText(keyboardLayout, data);
    if (mapped === data) return;
    const end = input.selectionStart ?? input.value.length;
    const start = Math.max(0, end - data.length);
    // compositionend may precede the committed input event on some keyboards;
    // in that case let beforeinput handle it instead of replacing old text.
    if (input.value.slice(start, end) !== data) return;
    const insertion = singleLine ? normalizeSingleLineText(mapped) : mapped;
    rememberAt(input.value, start, end, /\s/.test(insertion) ? undefined : { groupKey: "insert" });
    restoreSelection.current = [start + insertion.length, start + insertion.length];
    emitTextEdit(input.value.slice(0, start) + insertion + input.value.slice(end), { start, end });
    requestAnimationFrame(() => input.setSelectionRange(start + insertion.length, start + insertion.length));
  };
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    const beforeInput = (rawEvent: Event) => {
      const event = rawEvent as InputEvent;
      if (!editable || event.defaultPrevented) return;
      const inputType = event.inputType ?? "";
      const data = event.data ?? "";
      if (singleLine && (inputType === "insertLineBreak" || inputType === "insertParagraph")) {
        event.preventDefault();
        return;
      }
      if (inputType === "historyUndo" || inputType === "historyRedo") {
        event.preventDefault();
        pendingEdit.current = null;
        if (!historyKey.current) {
          if (inputType === "historyUndo") undo();
          else redo();
        }
        return;
      }
      if (keyboardLayout && inputType === "insertText" && data && event.cancelable) {
        const mapped = mapLatinText(keyboardLayout, data);
        if (mapped !== data) {
          event.preventDefault();
          event.stopPropagation();
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? start;
          const insertion = singleLine ? normalizeSingleLineText(mapped) : mapped;
          rememberAt(input.value, start, end, /\s/.test(insertion) ? undefined : { groupKey: "insert" });
          restoreSelection.current = [start + insertion.length, start + insertion.length];
          emitTextEdit(input.value.slice(0, start) + insertion + input.value.slice(end), { start, end });
          requestAnimationFrame(() => input.setSelectionRange(start + insertion.length, start + insertion.length));
          return;
        }
      }
      const start = input.selectionStart ?? 0;
      const end = input.selectionEnd ?? start;
      if (
        (inputType === "deleteContentBackward" && start === 0 && end === 0)
        || (inputType === "deleteContentForward" && start === input.value.length && end === input.value.length)
      ) {
        return;
      }
      pendingEdit.current = { start, end };
      const groupKey = inputType.startsWith("delete")
        ? "delete"
        : inputType === "insertText" && data.length > 0 && !/\s/.test(data)
          ? "insert"
          : undefined;
      if (!remembered.current) {
        remembered.current = true;
        rememberAt(input.value, start, end, groupKey ? { groupKey } : undefined);
      }
    };
    const compositionEnd = (rawEvent: Event) => handleCompositionEnd(input, (rawEvent as CompositionEvent).data);
    input.addEventListener("beforeinput", beforeInput);
    if (keyboardLayout) input.addEventListener("compositionend", compositionEnd);
    return () => {
      input.removeEventListener("beforeinput", beforeInput);
      if (keyboardLayout) input.removeEventListener("compositionend", compositionEnd);
    };
  }, [editable, emitTextEdit, keyboardLayout, redo, rememberAt, singleLine, undo]);
  const paragraphBlock = () => <div style={{ minHeight: "100%" }}><ParagraphColumn parts={parts} aligns={paragraphAligns} textAlign={textAlign} /></div>;
  const pinFrameScroll = () => {
    const input = ref.current;
    if (input) {
      if (input.scrollTop !== 0) input.scrollTop = 0;
      if (input.scrollLeft !== 0) input.scrollLeft = 0;
    }
    const vis = visible.current;
    if (vis) {
      if (vis.scrollTop !== 0) vis.scrollTop = 0;
      if (vis.scrollLeft !== 0) vis.scrollLeft = 0;
    }
  };
  const sharedProps = { ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => { ref.current = node; }, "data-studio-text-frame": true, "data-studio-text-single-line": singleLine || undefined, "data-studio-frame-overset": !singleLine && isOverset ? "true" : undefined, "data-studio-frame-font-family": editorFamily, "data-studio-frame-font-size-pt": size, "data-studio-frame-text-color": textColor ?? "", "data-studio-frame-text-align": alignLabel, "data-studio-frame-typography": JSON.stringify(typography ?? { ...defaultDocumentSettings().typography, defaultRtlFontId: "jameel-noori-nastaleeq" }), value: displayText, readOnly: !editable, tabIndex: editable?0:-1, dir:"rtl" as const, autoCorrect: keyboardLayout ? "off" : undefined, autoCapitalize: keyboardLayout ? "none" : undefined, spellCheck: keyboardLayout ? false : undefined, "aria-label": singleLine ? "Title text" : "Text box", onPointerDown:(event: ReactPointerEvent<HTMLInputElement | HTMLTextAreaElement>)=>{if(editable){event.stopPropagation();onFocus();}}, onFocus:()=>{dismissed.current=false;pinFrameScroll();onFocus();measure();}, onChange:(event: ReactChangeEvent<HTMLInputElement | HTMLTextAreaElement>)=>{ pinFrameScroll(); const edit = pendingEdit.current; pendingEdit.current = null; if (!remembered.current) remember(); remembered.current = false; emitTextEdit(event.target.value, edit ?? undefined); }, onSelect:()=>{ pinFrameScroll(); measure(); }, onScroll:()=>{ pinFrameScroll(); measure(); }, onPaste:handlePaste, onKeyDown:handleKeyDown, onKeyUp:()=>{ historyKey.current = false; pinFrameScroll(); measure(); }, onBlur:()=>{ remembered.current = false; if (historyBridge && frameId) historyBridge.closeFrameGroup(frameId); else history.current.closeGroup(); setCaret(null);requestAnimationFrame(measure);}, style:{...style,resize:"none" as const,pointerEvents:editable?"auto" as const:"none" as const,cursor:editable?"text":"inherit",background:"transparent",outline:"none",caretColor:"transparent"} };
  const fieldStyle = paragraphPaint || singleLine ? { ...sharedProps.style, color: "transparent", WebkitTextFillColor: "transparent" } : sharedProps.style;
  return <>
    {backgroundColor ? <div aria-hidden="true" data-studio-text-frame-bg="true" style={{ position: "absolute", inset: 0, background: backgroundColor, pointerEvents: "none" }} /> : null}
    {singleLine ? <div ref={sizerRef} aria-hidden data-studio-single-line-sizer style={{ ...style, inset: undefined, left: 0, top: 0, width: "100%", height: "auto", minHeight: 0, paddingTop: SINGLE_LINE_PADDING_PX, paddingBottom: SINGLE_LINE_PADDING_PX, overflow: "visible", visibility: "hidden", pointerEvents: "none", borderColor: "transparent" }}>{hasInlineRuns ? <SingleLineRunsView runs={expandedRuns} baseSizePt={size} latinFactor={latinFactor} trailingZws={displayText.length === 0} /> : (displayText.length > 0 ? displayText : "\u200b")}</div> : null}
    {singleLine ? <div ref={textRef} aria-hidden data-studio-single-line-text style={{ ...style, pointerEvents: "none", userSelect: "none" }}>{hasInlineRuns ? <SingleLineRunsView runs={expandedRuns} baseSizePt={size} latinFactor={latinFactor} /> : displayText}</div> : null}
    {paragraphPaint ? <div ref={visible} aria-hidden data-studio-frame-paragraphs style={{ ...style, borderColor: "transparent", overflow: "hidden", pointerEvents: "none", background: "transparent" }}>{paragraphBlock()}</div> : null}
    {singleLine ? <textarea {...sharedProps} data-studio-text-frame data-studio-text-single-line="true" data-studio-selection-painted="true" style={{ ...fieldStyle, scrollbarWidth: "none" }} /> : <textarea {...sharedProps} data-studio-paragraph-paint={paragraphPaint ? "true" : undefined} data-studio-selection-painted={boxes.length?"true":undefined} style={{ ...fieldStyle, scrollbarWidth: "none" }} />}
    <div ref={mirror} aria-hidden style={{...style,height:"auto",minHeight:"100%",visibility:"hidden",pointerEvents:"none",borderColor:"transparent",transform:`translate(${- (ref.current?.scrollLeft??0)}px,${- (ref.current?.scrollTop??0)}px)`}}>{paragraphPaint ? paragraphBlock() : (singleLine && hasInlineRuns ? <SingleLineRunsView runs={expandedRuns} baseSizePt={size} latinFactor={latinFactor} trailingZws /> : null)}</div>
    {caret?<div key={`${caret.left}:${caret.top}:${caret.height}`} data-studio-frame-caret style={{position:"absolute",...caret,background:"#000",pointerEvents:"none",animation:"qalam-studio-caret-blink 1060ms step-end infinite"}} />:null}
    {boxes.length>0?<div data-studio-text-frame-selection style={{position:"absolute",inset:0,pointerEvents:"none",overflow:"hidden"}}>{boxes.map((box,i)=><div key={i} data-studio-line-selection style={{position:"absolute",...box,background:"#000",overflow:"hidden"}}><div style={{...style,inset:undefined,left:-box.left,top:-box.top,width:ref.current?.offsetWidth,height:"auto",minHeight:"100%",color:"#fff",borderColor:"transparent",background:"transparent",transform:paragraphPaint?`translate(0,${-(ref.current?.scrollTop??0)}px)`:undefined}}>{paragraphPaint ? paragraphBlock() : (singleLine && hasInlineRuns ? <SingleLineRunsView runs={expandedRuns} baseSizePt={size} latinFactor={latinFactor} invertColor trailingZws /> : displayText+"\u200b")}</div></div>)}</div>:null}
    {!singleLine && isOverset ? <div aria-hidden="true" data-studio-text-overset="true" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: MULTI_LINE_OVERSET_STRIP_HEIGHT_PX, background: MULTI_LINE_OVERSET_COLOR, pointerEvents: "none" }} /> : null}
  </>;
}
