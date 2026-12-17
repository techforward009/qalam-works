import type { DocNode } from "./extractPlainText";
import type { DocumentStudioSettings } from "./documentSettings";
import type { StudioFrame } from "../components/StudioObjectLayer";
import type { DocumentViewMode } from "./documentView";
import { isParagraphAlignList } from "./paragraphAlign";
import { normalizeSafeHex } from "./studioColors";
import { isValidBorderPattern } from "./borderPatterns";
import { validRunAroundComposition, validRunAroundFields } from "./runAround";
import { hasAnyMasterPageData, validateMasterPages, type DocumentMasterPages } from "./masterPages";
import { hasAnyMasterStories, validateDocumentMasterStories, type DocumentMasterStories } from "./linkedStories";
import { hasAnyPageOverrides, validatePageOverrides, type DocumentPageOverrides } from "./pageStacking";
import { isValidFrameTextRuns } from "./singleLineRuns";

export const QPG_FILE_ACCEPT = ".qpg,.inp,.txt,.docx";
export const QPG_MIME_TYPE = "application/octet-stream";
export const QPG_FORMAT = "qalam-page";
export const QPG_VERSION = 1;
export const QPG_LATEST_VERSION = 2;

export interface QpgDocument {
  title: string;
  content: DocNode;
  documentSettings: DocumentStudioSettings;
  frames: StudioFrame[];
  minimumPages: number;
  columns: { count: number; gutterMm: number };
  viewMode: DocumentViewMode;
  /** Present in QPG Version 2 documents using Master Pages. */
  masterPages?: DocumentMasterPages;
  /** Present in QPG Version 2 documents with Master Multi-Line or linked stories. */
  masterStories?: DocumentMasterStories;
  /** Present in QPG Version 2 documents with per-page Master overrides / Z-order. */
  pageOverrides?: DocumentPageOverrides;
}

export type QpgFile = QpgDocument & { format: typeof QPG_FORMAT; version: 1 | 2 };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateEmbeddedImages(node: DocNode): void {
  if (node.type === "image" && !(
    typeof node.attrs?.src === "string" &&
    /^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+={0,2}$/i.test(node.attrs.src)
  )) throw new Error("یہ تصویر فائل کے اندر محفوظ نہیں ہو سکتی۔ پہلے تصویر دوبارہ شامل کریں۔");
  node.content?.forEach(validateEmbeddedImages);
}

export function requiresQpgV2(document: QpgDocument): boolean {
  return (
    hasAnyMasterPageData(document.masterPages) ||
    hasAnyMasterStories(document.masterStories) ||
    hasAnyPageOverrides(document.pageOverrides)
  );
}

/** Do not normalize TipTap JSON: unknown attributes and future frame links are preserved. */
export function serializeQpg(document: QpgDocument): string {
  validateQpgDocument(document);
  validateEmbeddedImages(document.content);
  const v2 = requiresQpgV2(document);
  const version: 1 | 2 = v2 ? QPG_LATEST_VERSION : QPG_VERSION;
  const payload: Record<string, unknown> = {
    format: QPG_FORMAT,
    version,
    title: document.title,
    content: document.content,
    documentSettings: document.documentSettings,
    frames: document.frames.map(copyQpgFrame),
    minimumPages: document.minimumPages,
    columns: document.columns,
    viewMode: document.viewMode,
  };
  if (v2) {
    if (document.masterPages) payload.masterPages = document.masterPages;
    if (document.masterStories) payload.masterStories = document.masterStories;
    if (document.pageOverrides) payload.pageOverrides = document.pageOverrides;
  }
  return JSON.stringify(payload);
}

const QPG_FRAME_KEYS = ["id", "kind", "page", "xMm", "yMm", "wMm", "hMm", "flip", "text", "textRuns", "typography", "textColor", "textAlign", "paragraphAligns", "singleLine", "imageSrc", "imageName", "imageNaturalW", "imageNaturalH", "imageXMm", "imageYMm", "imageWMm", "imageHMm", "locked", "dontPrint", "template", "roundnessMm", "angle1Deg", "angle2Deg", "borderPosition", "borderColor", "borderWidthMm", "borderPattern", "backgroundColor", "backgroundHatch", "runAround", "runAroundSide", "ignoreTextWrap", "runAroundLeftMm", "runAroundRightMm", "runAroundTopMm", "runAroundBottomMm"] as const;
function copyQpgFrame(frame: StudioFrame): StudioFrame {
  return Object.fromEntries(QPG_FRAME_KEYS.flatMap(key => frame[key] === undefined ? [] : [[key, frame[key]]])) as unknown as StudioFrame;
}

function validateQpgDocument(value: unknown): asserts value is QpgDocument {
  if (!isObject(value) || typeof value.title !== "string" ||
    !isObject(value.content) || value.content.type !== "doc" || !Array.isArray(value.content.content) ||
    !isObject(value.documentSettings) || value.documentSettings.version !== 1 ||
    !isObject(value.documentSettings.page) || !isObject(value.documentSettings.typography) ||
    (value.documentSettings.preferences !== undefined && !isObject(value.documentSettings.preferences)) ||
    !validRunAroundComposition(value.documentSettings.runAround) ||
    !Array.isArray(value.frames) ||
    !value.frames.every(frame => isObject(frame) && typeof frame.id === "string" &&
      typeof frame.kind === "string" && typeof frame.page === "number" &&
      typeof frame.xMm === "number" && typeof frame.yMm === "number" &&
      typeof frame.wMm === "number" && typeof frame.hMm === "number" &&
      typeof frame.text === "string" &&
      (frame.imageSrc === undefined || typeof frame.imageSrc === "string") &&
      (frame.imageName === undefined || (typeof frame.imageName === "string" && frame.imageName.length <= 512)) &&
      (frame.imageNaturalW === undefined || typeof frame.imageNaturalW === "number") &&
      (frame.imageNaturalH === undefined || typeof frame.imageNaturalH === "number") &&
      (frame.imageXMm === undefined || typeof frame.imageXMm === "number") &&
      (frame.imageYMm === undefined || typeof frame.imageYMm === "number") &&
      (frame.imageWMm === undefined || typeof frame.imageWMm === "number") &&
      (frame.imageHMm === undefined || typeof frame.imageHMm === "number") &&
      (frame.locked === undefined || typeof frame.locked === "boolean") &&
      (frame.dontPrint === undefined || typeof frame.dontPrint === "boolean") &&
      (frame.template === undefined || typeof frame.template === "boolean") &&
      validRunAroundFields(frame) &&
      (frame.roundnessMm === undefined || typeof frame.roundnessMm === "number" && Number.isFinite(frame.roundnessMm) && frame.roundnessMm >= 0 && frame.roundnessMm <= 2000) &&
      (frame.angle1Deg === undefined || typeof frame.angle1Deg === "number" && Number.isFinite(frame.angle1Deg) && Math.abs(frame.angle1Deg) <= 3600) &&
      (frame.angle2Deg === undefined || typeof frame.angle2Deg === "number" && Number.isFinite(frame.angle2Deg) && Math.abs(frame.angle2Deg) <= 3600) &&
      (frame.borderPosition === undefined || frame.borderPosition === "inside" || frame.borderPosition === "outside") &&
      (frame.borderColor === undefined || normalizeSafeHex(frame.borderColor) !== null) &&
      (frame.borderWidthMm === undefined || typeof frame.borderWidthMm === "number" && Number.isFinite(frame.borderWidthMm) && frame.borderWidthMm > 0 && frame.borderWidthMm <= 2000) &&
      (frame.borderPattern === undefined || isValidBorderPattern(frame.borderPattern)) &&
      (frame.backgroundColor === undefined || normalizeSafeHex(frame.backgroundColor) !== null) &&
      (frame.textColor === undefined || normalizeSafeHex(frame.textColor) !== null) &&
      (frame.textAlign === undefined || ["left", "center", "right", "justify", "justify-all"].includes(String(frame.textAlign))) &&
      (frame.paragraphAligns === undefined || isParagraphAlignList(frame.paragraphAligns)) &&
      (frame.textRuns === undefined || isValidFrameTextRuns(frame.textRuns)) &&
      (frame.singleLine === undefined || typeof frame.singleLine === "boolean") &&
      (frame.backgroundHatch === undefined || frame.backgroundHatch === "none")) ||
    !Number.isInteger(value.minimumPages) || (value.minimumPages as number) < 1 ||
    !isObject(value.columns) || !Number.isInteger(value.columns.count) ||
    (value.columns.count as number) < 1 || (value.columns.count as number) > 32 ||
    typeof value.columns.gutterMm !== "number" || !Number.isFinite(value.columns.gutterMm) ||
    !["pages", "facing", "pageless"].includes(String(value.viewMode))
  ) throw new Error("یہ Qalam Page فائل نامکمل یا خراب ہے۔ موجودہ دستاویز محفوظ ہے۔");

  if (value.masterPages !== undefined) validateMasterPages(value.masterPages);
  if (value.masterStories !== undefined) validateDocumentMasterStories(value.masterStories);
  if (value.pageOverrides !== undefined) validatePageOverrides(value.pageOverrides);
}

export function deserializeQpg(json: string): QpgDocument {
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { throw new Error("یہ Qalam Page فائل خراب ہے۔ موجودہ دستاویز محفوظ ہے۔"); }
  if (!isObject(parsed) || parsed.format !== QPG_FORMAT)
    throw new Error("یہ Qalam Page کی درست فائل نہیں ہے۔ موجودہ دستاویز محفوظ ہے۔");
  if (typeof parsed.version !== "number" || !Number.isInteger(parsed.version))
    throw new Error("فائل کا ورژن درست نہیں ہے۔ موجودہ دستاویز محفوظ ہے۔");
  if (parsed.version > QPG_LATEST_VERSION)
    throw new Error("یہ Qalam Page کے نئے ورژن کی فائل ہے۔ براہِ کرم پروگرام تازہ کریں۔ موجودہ دستاویز محفوظ ہے۔");
  if (parsed.version !== QPG_VERSION && parsed.version !== QPG_LATEST_VERSION)
    throw new Error("یہ Qalam Page فائل کا پرانا غیر معاون ورژن ہے۔ موجودہ دستاویز محفوظ ہے۔");
  validateQpgDocument(parsed);
  validateEmbeddedImages(parsed.content);
  const { format: _format, version: _version, ...document } = parsed;
  return { ...(document as unknown as QpgDocument), frames: (document.frames as unknown as StudioFrame[]).map(copyQpgFrame) };
}

export function qpgFilename(title: string): string {
  const safe = title.replace(/\.qpg$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
  return (safe || "Qalam Page") + ".qpg";
}

export function makeQpgFile(document: QpgDocument): File {
  return new File([serializeQpg(document)], qpgFilename(document.title), { type: QPG_MIME_TYPE });
}

export function downloadQpgFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ShareNavigator = {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[] }) => Promise<void>;
};

export async function shareOrDownloadQpg(
  file: File,
  navigatorLike: ShareNavigator,
  download: (file: File) => void = downloadQpgFile,
): Promise<"shared" | "downloaded" | "cancelled"> {
  try {
    if (navigatorLike.share && navigatorLike.canShare?.({ files: [file] })) {
      await navigatorLike.share({ files: [file] });
      return "shared";
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return "cancelled";
  }
  download(file);
  return "downloaded";
}

const LAYOUT_STORAGE = "qalam-qpg-layout-v1";
export function writeStoredQpgLayout(id: string, layout: Pick<QpgDocument, "columns" | "viewMode">): void {
  const all = JSON.parse(localStorage.getItem(LAYOUT_STORAGE) || "{}") as Record<string, unknown>;
  all[id] = layout;
  localStorage.setItem(LAYOUT_STORAGE, JSON.stringify(all));
}
export function readStoredQpgLayout(id: string): Pick<QpgDocument, "columns" | "viewMode"> | null {
  try {
    const layout = (JSON.parse(localStorage.getItem(LAYOUT_STORAGE) || "{}") as Record<string, unknown>)[id];
    if (!isObject(layout) || !isObject(layout.columns) || typeof layout.columns.count !== "number" ||
      typeof layout.columns.gutterMm !== "number" || !["pages","facing","pageless"].includes(String(layout.viewMode))) return null;
    return layout as Pick<QpgDocument, "columns" | "viewMode">;
  } catch { return null; }
}
