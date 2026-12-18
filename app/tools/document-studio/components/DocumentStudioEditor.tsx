"use client";
import {StudioTypographicDialog} from "./StudioTypographicDialog";
import {StudioDocumentPreferencesDialog} from "./StudioDocumentPreferencesDialog";
import {parseTypographicPreferences} from "../utils/typographicPreferences";
import StudioQpgSaveAsDialog from "./StudioQpgSaveAsDialog";
import { deserializeQpg, QPG_FILE_ACCEPT, readStoredQpgLayout, writeStoredQpgLayout, type QpgDocument } from "../utils/qpgFile";

import { handleStudioDocumentNavigation } from "../utils/studioDocumentNavigation";
import {moveTableCell,moveToLastTableRow} from "../utils/tableCellNavigation";
import {inheritPreviousTableRow,inheritPreviousCellStoredMarks} from "../utils/tableRowFormatInheritance";
import {splitTableAbove} from "../utils/splitTableAbove";
import {hasTableForFormat} from "../utils/tableFormat";
import { STORY_HISTORY_CHANGE, hasEditableFormattingFrame, hasEditableSingleLineFormattingFrame, insertIntoFormattingFrame, installFormattingSafety, formattingSafetyMessage } from "../utils/formattingSafety";
import {
  createDefaultMasterPages,
  createEmptyMasterPages,
  deleteMasterSide,
  getActiveDefaultMasterWritingFrame,
  getActiveMasterMultiLineFrames,
  hasActiveMasterSingleLineContent,
  hasAnyMasterPageData,
  hasLegacyHeaderFooterContent,
  isSingleLineMasterTextBox,
  migrateLegacyHeaderFooterToMasterPages,
  PAGE_NUMBER_TOKEN,
  resolveEffectivePageNumberStyle,
  resolveMasterEntrySideForPage,
  restoreDeletedMasterSide,
  syncMasterPagesWithPageSetup,
  type DocumentMasterPages,
  type MasterFrame,
  type MasterPageSide,
  type PageNumberScript,
} from "../utils/masterPages";
import {
  createEmptyMasterStories,
  getMasterBoxParagraphAligns,
  getMasterBoxStoryText,
  guardMasterFramesUpdate,
  guardMasterSideDeletion,
  hasAnyMasterStories,
  migrateMasterBoxStoryId,
  pruneMasterBoxStories,
  restoreMasterBoxStoryState,
  updateMasterBoxStoryFormatting,
  updateMasterBoxStoryParagraphAligns,
  updateMasterBoxStoryText,
  type DocumentMasterStories,
} from "../utils/linkedStories";
import {
  arrangePageStackItem,
  createEmptyPageOverrides,
  deleteMasterObjectOnPage,
  hasAnyPageOverrides,
  hasOverridesOnPage,
  prunePageOverrides,
  resolvePageRenderStack,
  restoreAllMasterObjectsOnPage,
  restoreMasterObjectOnPage,
  restorePageZOrder,
  setPreservedPageFloor,
  unlockMasterObjectOnPage,
  updateMasterObjectOverrideOnPage,
  type DocumentPageOverrides,
  type MasterInstanceOverride,
  type PageStackArrangeAction,
  type PageStackItemRef,
} from "../utils/pageStacking";
import { StudioMasterContextMenu, type MasterContextActionId } from "./StudioMasterContextMenu";
import type {
  MasterFrameStylePatch,
  MasterInstanceContextRequest,
  MasterStorySelectionRequest,
  SelectedMasterInstance,
} from "./StudioMasterOverlay";
import {
  computeDerivedMasterFlowPages,
  materializeDocumentFramesForPages,
} from "../utils/masterStoryFlow";
import { insertPageNumberTokenInSingleLine } from "../utils/singleLineRuns";
import StudioPdfRecoveryDialog from "./StudioPdfRecoveryDialog";
import { isRecoverablePdfStatus } from "../utils/pdfExportRecovery";
import { createDocumentSessionWrites } from "../utils/documentSessionWrites";
import { migrateDocumentLeading } from "../utils/leading";


import { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { InpageKeyboard } from "../utils/inpageKeyboardExtension";
import { useInpageKeyboard } from "../utils/useInpageKeyboard";
import { KEYBOARD_LAYOUT_LABELS, type KeyboardLayout } from "../utils/inpageKeyboard";
import rawKeyboardLayouts from "../utils/keyboardLayouts.json";
import { CustomKeyboardDialog } from "./CustomKeyboardDialog";

const baseKeyboardLayouts = rawKeyboardLayouts as unknown as Record<"inpageMonotype" | "inpagePhonetic" | "arabic" | "persian", KeyboardLayout>;
import { restoreEditorFocus } from "../utils/restoreEditorFocus";
import { useLanguage } from "../../../lib/language-context";
import { rulerDirectionAtSelection } from "../utils/paragraphDirection";
import NewDocumentDialog, { contentFromNewDocument, pageCountFromNewDocument, readStoredMinimumPages, settingsFromNewDocument, STUDIO_DEFAULT_GUTTER_MM, writeStoredMinimumPages, type NewDocumentDraft } from "./NewDocumentDialog";
import { useEditor, type Editor } from "@tiptap/react";
import { closeHistory, isHistoryTransaction, redo as pmRedo, redoDepth, undo as pmUndo, undoDepth } from "@tiptap/pm/history";
import { Selection } from "@tiptap/pm/state";
import { consumeHandoff } from "../../translation-studio/utils/translationHandoff";
import { extractPlainText, createDocumentAnalysisContext, type DocNode } from "../utils/extractPlainText";
import { normalizeDocumentNodes, type NormalizeReport } from "../utils/normalizeDocumentNodes";
import { normalizePdfDocument } from "../utils/normalizePdfDocument";
import type { ProcessingLanguage, ResolvedLanguage } from "../../../utils/processing/types";
import { trackEvent, trackToolOpenOnce } from "../../../lib/analytics";
import {
  applyDefaultDocumentPageNumberPreferences,
  loadDocumentSettings,
  parseDocumentPreferences,
  saveDocumentSettings,
  defaultDocumentSettings,
  withStudioUrduFont,
  type DocumentStudioSettings,
} from "../utils/documentSettings";
import { resolvePageLayout, commitPhysicalMarginDrag, type PhysicalMarginEdge } from "../utils/pageLayout";
import {
  applyPresetToSettings,
  loadSelectedPresetId,
  saveSelectedPresetId,
  type PresetId,
} from "../utils/publishingPresets";
import { buildDocumentAuditReport, type QualityAuditReport } from "../utils/buildDocumentAuditReport";
import { buildDocumentStats, type DocumentStats } from "../utils/buildDocumentStats";
import { buildDocumentHealthReport, type DocumentHealthReport } from "../utils/buildDocumentHealthReport";
import { generateDocumentSuggestions, type DocumentSuggestion } from "../utils/generateDocumentSuggestions";
import { extractDocumentOutline, type OutlineEntry } from "../utils/documentOutline";
import {
  addGlossaryEntry,
  updateGlossaryEntry,
  removeGlossaryEntry,
  loadGlossary,
  saveGlossary,
  exportGlossaryToJson,
  importGlossaryFromJson,
  type GlossaryEntry,
} from "../utils/glossary";
import {
  createReviewState,
  acceptSuggestion,
  ignoreSuggestion,
  acceptCategory,
  ignoreCategory,
  refreshPendingSuggestions,
  type SuggestionReviewState,
} from "../utils/suggestionReview";
import { buildDocxBlob } from "../utils/buildDocxDocument";
import { plainTextToDocNodeWithDir, normalizeDocxParagraphBreaks } from "../utils/plainTextToDocNode";
import { validateFile } from "../../../utils/fileValidation";
import { extractTextFromFile } from "../../../utils/documents/extractTextFromFile";
import {
  compressDocumentImage,
  documentImagePayloadBytes,
  imageDataUrlByteLength,
  MAX_DOCUMENT_IMAGE_TOTAL_BYTES,
  sanitizeImageMetadata,
  validateDocumentImage,
} from "../utils/documentImages";
import {
  ParagraphWithDir,
  HeadingWithDir,
  BLOCK_STYLE_EDITOR_CSS,
  createDocumentStudioExtensions,
  placeCaretAfterAtom,
  insertDocumentBreak,
} from "../utils/documentSchema";
import {
  applyDocumentDirection,
  applyParagraphDirection,
  buildDocumentStudioExample,
  buildReplaceAllTransaction,
  editorToPlainText,
  findAllRangesInEditor,
  findBlockStartPosition,
  findSuggestionRange,
  replaceAll,
  resetEditorHistory,
  setEditorContent,
  setAlign,
  setLinkHref,
  selectAll,
  transformPastedSlice,
  activeBlockStyleId,
} from "../utils/documentCommands";
import {
  defaultDocumentTitle,
  sanitizeDocumentTitle,
} from "../utils/documentTitle";
import {
  isFindOpenShortcut,
  toggleLeftPanel,
  toggleRightPanel,
  type LeftPanelId,
  type RightPanelId,
} from "../utils/documentShell";
import { allMenuActionIds, type MenuActionId } from "../utils/documentMenus";
import {useRouter} from "next/navigation";
import {StudioLeaveDialog} from "./StudioHomeButton";
import {
  dispatchDocumentMenuAction,
  focusExistingDictationControl,
  toggleStudioFullscreen,
  type HelpDialogMode,
} from "../utils/documentMenuActions";
import {
  loadDocumentViewMode,
  saveDocumentViewMode,
  saveDocumentZoom,
  openingDocumentZoom,
  NARROW_STUDIO_PX,
  loadRulerVisible,
  saveRulerVisible,
  loadRulerUnit,
  saveRulerUnit,
  printDocumentStudio,
  printDocumentStudioAsync,
  EDITOR_SPELLCHECK_ATTR,
  type DocumentViewMode,
  type DocumentZoom,
  type RulerUnit,
} from "../utils/documentView";
import { studioJameelFontFaceCss, studioOnDemandFontFaceCss } from "../utils/fontRegistry";
import { LatinScriptRuns } from "../extensions/LatinScriptRuns";
import { AllahAutoMarks } from "../extensions/AllahAutoMarks";
import { QalamPagination, getQalamPaginationState } from "../extensions/QalamPagination";
import DocumentToolbar from "./DocumentToolbar";
import { FormatDialog, StudioObjectRibbon, resolvePropertyToolbarMode } from "./StudioObjectRibbon";
import { StudioPictureContextMenu } from "./StudioPictureContextMenu";
import type { PictureContextItemId, PictureContextToolMode } from "../utils/pictureContextMenu";
import {
  applyObjectGeometry,
  DEFAULT_PICTURE_TOOL_DEFAULTS,
  type ObjectGeometryPatch,
  type PictureToolDefaults,
} from "../utils/objectAttributes";
import type { ObjectHistoryGroupOptions } from "../utils/objectFrameHistory";
import type {StudioPageAnchor} from "./useStudioPageAnchor";
import DocumentCanvas from "./DocumentCanvas";
import type { StudioToolId } from "./InPageToolPalette";
import { readStoredFrames, writeStoredFrames, isPictureBox, pictureMenuDisabledIds, type StudioFrame } from "./StudioObjectLayer";
import { fitPictureInBox, PICTURE_SOURCE_HARD_CAP_BYTES } from "../utils/pictureFit";
import { clearPictureFromFrame, cloneCopiedFramesForPaste, copyFramesToClipboard, pasteImageFromCopiedFrames } from "../utils/pictureClipboard";
import DocumentStudioPanels from "./DocumentStudioPanels";
import DocumentStudioShell from "./DocumentStudioShell";
import DocumentMenuBar from "./DocumentMenuBar";
import { StudioTextContextMenu, type StudioTextActions } from "./StudioTextContextMenu";
import type { StudioFrameHistoryBridge } from "./StudioTextFrame";
import type { FrameAlignSnapshot, FrameRememberOptions } from "../utils/paragraphAlign";
import {
  createStudioHistoryCoordinator,
  resolveStudioHistoryShortcut,
  type MasterStoryHistorySnapshot,
} from "../utils/studioHistory";
import { StudioCharacterDialog } from "./StudioCharacterDialog";
import { StudioParagraphDialog } from "./StudioParagraphDialog";
import { StudioRunAroundDialog } from "./StudioRunAroundDialog";
import { isRunAroundBox } from "../utils/runAroundFlow";
import { StudioInsertTableDialog } from "./StudioInsertTableDialog";
import { StudioTextToTableDialog } from "./StudioTextToTableDialog";
import { StudioTableToTextDialog } from "./StudioTableToTextDialog";
import {StudioTableLayoutDialog} from "./StudioTableLayoutDialog";
import {StudioTableFormatDialog} from "./StudioTableFormatDialog";
import {QalamTableFormatAttributes} from "../utils/tableFormatAttributes";
import {QalamTableColumnResizing} from "../utils/tableColumnResizing";
import {QalamTableStableDirection} from "../utils/tableStableDirection";
import { functionKeyZoom } from "../utils/documentView";
import DocumentStatusBar from "./DocumentStatusBar";
import DocumentLeftSidebar from "./DocumentLeftSidebar";
import DocumentRightSidebar from "./DocumentRightSidebar";
import DocumentHelpDialog from "./DocumentHelpDialog";
import QalamAiPanel from "./QalamAiPanel";
import { FindReplacePanel } from "./FindReplacePanel";
import DocumentLibraryDialog from "./DocumentLibraryDialog";
import StudioPageSetupDialog, { type StudioPageSetupValues } from "./StudioPageSetupDialog";
import { useMovableStudioDialog } from "./useMovableStudioDialog";
import InPageStoriesDialog, { type ImportedStory } from "./InPageStoriesDialog";
import {
  getDocumentLibrary,
  migrateLegacyDraftIfNeeded,
  loadActiveDocumentId,
  saveActiveDocumentId,
  emptyDocumentContent,
  type DocumentLibrary,
  type DocumentListItem,
  type DocumentRecord,
} from "../utils/documentLibrary";

/** Compatibility re-exports — existing tests may still import from this file. */
export { ParagraphWithDir, HeadingWithDir, BLOCK_STYLE_EDITOR_CSS };
export { buildDocumentStudioExample, buildReplaceAllTransaction };

export const PDF_EXPORT_BUSY_MESSAGE = "ابھی بہت سے لوگ پی ڈی ایف بنا رہے ہیں، براہِ کرم چند سیکنڈ بعد دوبارہ کوشش کریں۔";
export const GENERIC_PDF_EXPORT_ERROR = "PDF بنانے میں خرابی ہوئی / Failed to generate PDF.";

function shapePngDataUrl(kind: "rect" | "ellipse" | "round-rect" | "line"): string | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 180;
  canvas.height = kind === "line" ? 80 : 110;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (kind === "rect") {
    ctx.strokeRect(2, 2, 176, 106);
  } else if (kind === "ellipse") {
    ctx.ellipse(90, 55, 84, 48, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === "round-rect") {
    const x = 2;
    const y = 2;
    const w = 176;
    const h = 106;
    const r = 16;
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.stroke();
  } else {
    ctx.moveTo(6, 74);
    ctx.lineTo(174, 6);
    ctx.stroke();
  }
  return canvas.toDataURL("image/png");
}

function insertStudioShape(editor: Editor | null, kind: "rect" | "ellipse" | "round-rect" | "line") {
  if (!editor) return;
  const src = shapePngDataUrl(kind);
  if (!src) return;
  editor.chain().focus().insertContent({
    type: "image",
    attrs: {
      src,
      alt: kind,
      title: kind,
      width: 180,
      height: kind === "line" ? 80 : 110,
      alignment: "center",
      wrapMode: "break",
    },
  }).run();
  placeCaretAfterAtom(editor);
}

export async function readPdfExportError(response: Response): Promise<string> {
  if (response.status === 429 || response.status === 503) return PDF_EXPORT_BUSY_MESSAGE;
  try {
    const payload: unknown = await response.json();
    if (
      payload
      && typeof payload === "object"
      && "error" in payload
      && typeof (payload as { error: unknown }).error === "string"
    ) {
      const message = (payload as { error: string }).error.trim();
      if (message) return message;
    }
  } catch {
    // Non-JSON bodies keep the existing bilingual fallback.
  }
  return GENERIC_PDF_EXPORT_ERROR;
}

const AUTOSAVE_DEBOUNCE_MS = 1000;
const LARGE_DOCUMENT_CHAR_THRESHOLD = 5000;
const ANALYSIS_DEBOUNCE_MS = 300;
/** Serializes library bootstrap across React StrictMode double-mounts so a fresh
 * browser profile never races to create duplicate initial documents. */
let activeBootstrapLock: Promise<void> | null = null;

function getInitialDraftContent(): DocNode | string {
  if (typeof window === "undefined") return "<p></p>";
  try {
    const handoffDoc = consumeHandoff();
    if (handoffDoc && typeof handoffDoc === "object" && (handoffDoc as DocNode).type === "doc") {
      return handoffDoc as DocNode;
    }
  } catch {
    // consumeHandoff failed — proceed to library bootstrap
  }
  return "<p></p>";
}

/** Load-time caret placement at the story start. Unlike tiptap's focus(), which
 * calls view.focus() one animation frame later, this runs synchronously and
 * leaves a focused text box alone, so a deferred load never pulls focus out of
 * a frame the user has already focused. */
function placeStoryCaretAtStart(editor: Editor) {
  if (editor.isDestroyed) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches("[data-studio-text-frame]")) return;
  const { state, view } = editor;
  const start = Selection.atStart(state.doc);
  view.dispatch((state.selection.eq(start) ? state.tr : state.tr.setSelection(start)).scrollIntoView());
  view.focus();
}

export default function DocumentStudioEditor({ fillWindow = false }: { fillWindow?: boolean } = {}) {
  // InPage-style window chrome stays English independently of the site language.
  const { language: uiLanguage } = useLanguage();
  const isUr = false;
  const [dir, setDir] = useState<"rtl" | "ltr">("rtl");
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [visiblePage, setVisiblePage] = useState(1);
  const visiblePageRef = useRef(1);
  visiblePageRef.current = visiblePage;
  const masterEntryOriginPageRef = useRef<number | null>(null);
  const [viewAnchor,setViewAnchor]=useState<StudioPageAnchor|null>(null);
  const [zoomPercent, setZoomPercent] = useState<number | null>(null);
  const [columnCount, setColumnCount] = useState(1);
  const [columnGutterMm, setColumnGutterMm] = useState(STUDIO_DEFAULT_GUTTER_MM);
  const [minimumPages, setMinimumPages] = useState(1);
  const minimumPagesRef = useRef(1);
  const [frames, setFrames] = useState<StudioFrame[]>([]);
  const [editingMaster, setEditingMaster] = useState(false);
  const editingMasterRef = useRef(editingMaster);
  editingMasterRef.current = editingMaster;
  const [activeMasterSide, setActiveMasterSide] = useState<"left" | "right">("left");
  const [masterPages, setMasterPages] = useState<DocumentMasterPages>(() => createEmptyMasterPages(false, "rtl"));
  const masterPagesRef = useRef(masterPages);
  masterPagesRef.current = masterPages;
  const [masterStories, setMasterStories] = useState<DocumentMasterStories>(() => createEmptyMasterStories());
  const masterStoriesRef = useRef(masterStories);
  masterStoriesRef.current = masterStories;
  const [pageOverrides, setPageOverrides] = useState<DocumentPageOverrides>(() => createEmptyPageOverrides());
  const pageOverridesRef = useRef(pageOverrides);
  pageOverridesRef.current = pageOverrides;
  const [selectedMasterFrameIds, setSelectedMasterFrameIds] = useState<string[]>([]);
  const [selectedMasterInstance, setSelectedMasterInstance] = useState<SelectedMasterInstance | null>(null);
  const selectedMasterInstanceRef = useRef<SelectedMasterInstance | null>(null);
  selectedMasterInstanceRef.current = selectedMasterInstance;
  const [masterContextMenu, setMasterContextMenu] = useState<MasterInstanceContextRequest | null>(null);
  const [masterDeleteWarning, setMasterDeleteWarning] = useState<{ messageEn: string; messageUr: string } | null>(null);
  const [masterActionNotice, setMasterActionNotice] = useState<string | null>(null);
  const [masterStorySelectionRequest, setMasterStorySelectionRequest] = useState<MasterStorySelectionRequest | null>(null);
  const masterStorySelectionVersionRef = useRef(0);
  const masterStorySelectionByFrameRef = useRef<Record<string, { start: number; end: number }>>({});
  const masterSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMasterPersistRef = useRef<{
    docId: string;
    masterPages: DocumentMasterPages;
    masterStories: DocumentMasterStories;
    pageOverrides: DocumentPageOverrides;
  } | null>(null);
  const requestMasterStorySelection = useCallback(
    (masterFrameId: string, start: number, end = start, preventScroll = false) => {
      masterStorySelectionVersionRef.current += 1;
      setMasterStorySelectionRequest({
        masterFrameId,
        start: Math.max(0, start),
        end: Math.max(start, end),
        version: masterStorySelectionVersionRef.current,
        preventScroll,
      });
    },
    [],
  );

  const flushPendingMasterPersist = useCallback(async (): Promise<void> => {
    if (masterSaveTimerRef.current) {
      clearTimeout(masterSaveTimerRef.current);
      masterSaveTimerRef.current = null;
    }
    const pending = pendingMasterPersistRef.current;
    if (!pending) return;
    pendingMasterPersistRef.current = null;
    const library = libraryRef.current;
    if (!library) return;
    try {
      await sessionWrites.current.write(() =>
        library.updateDocument(pending.docId, {
          masterPages: pending.masterPages,
          masterStories: pending.masterStories,
          pageOverrides: pending.pageOverrides,
        }),
      );
      if (pending.docId === activeDocumentIdRef.current && !pendingMasterPersistRef.current) {
        setSaveStatus("saved");
      }
    } catch (err) {
      console.error("Master state autosave failed:", err);
      setSaveStatus("error");
    }
  }, []);

  const scheduleMasterPersist = useCallback(
    (
      nextMasterPages: DocumentMasterPages,
      nextMasterStories: DocumentMasterStories,
      nextPageOverrides: DocumentPageOverrides,
    ) => {
      const id = activeDocumentIdRef.current;
      if (!libraryRef.current || !id) return;
      pendingMasterPersistRef.current = {
        docId: id,
        masterPages: nextMasterPages,
        masterStories: nextMasterStories,
        pageOverrides: nextPageOverrides,
      };
      setSaveStatus("saving");
      if (masterSaveTimerRef.current) clearTimeout(masterSaveTimerRef.current);
      masterSaveTimerRef.current = setTimeout(() => {
        masterSaveTimerRef.current = null;
        void flushPendingMasterPersist();
      }, 400);
    },
    [flushPendingMasterPersist],
  );

  const cancelPendingMasterPersist = useCallback(() => {
    if (masterSaveTimerRef.current) {
      clearTimeout(masterSaveTimerRef.current);
      masterSaveTimerRef.current = null;
    }
    pendingMasterPersistRef.current = null;
  }, []);
  const [canvasTool, setCanvasTool] = useState<StudioToolId>("text");
  const canvasToolRef = useRef(canvasTool);
  canvasToolRef.current = canvasTool;
  const formattingSafety = useRef<ReturnType<typeof installFormattingSafety> | null>(null);
  const [formattingNotice, setFormattingNotice] = useState(0);
  const [characterOpen,setCharacterOpen] = useState(false);
  const textMenuActions = useRef<StudioTextActions>(null);
  const [paragraphOpen,setParagraphOpen] = useState(false);
  const [runAroundFrame, setRunAroundFrame] = useState<StudioFrame | null>(null);
  const [typographicOpen,setTypographicOpen] = useState(false);
  const [documentPrefsOpen, setDocumentPrefsOpen] = useState(false);
  const [qpgSaveAsOpen,setQpgSaveAsOpen] = useState(false);
  const [imageMenu, setImageMenu] = useState<{ x: number; y: number } | null>(null);
  const [tableInsertOpen, setTableInsertOpen] = useState(false);
  const [textToTableOpen,setTextToTableOpen] = useState(false);
  const [tableToTextOpen,setTableToTextOpen] = useState(false);
  const [tableLayoutOpen,setTableLayoutOpen] = useState(false);
  const [tableFormatOpen,setTableFormatOpen] = useState(false);
  const tableDialogsActive=useRef(false);
  tableDialogsActive.current=tableInsertOpen||textToTableOpen||tableToTextOpen||tableLayoutOpen||tableFormatOpen;
  const [imageError, setImageError] = useState<string | null>(null);
  const [pendingMetadataWrites,setPendingMetadataWrites] = useState(0);
  const [documentSettings, setDocumentSettings] = useState<DocumentStudioSettings>(() => withStudioUrduFont(loadDocumentSettings()));
  // Batch 16B — computed once per render, shared by the page preview and
  // the ruler so their boundaries always agree (single geometry source).
  const pageLayout = resolvePageLayout({
    size: documentSettings.page.size,
    orientation: documentSettings.page.orientation,
    marginPreset: documentSettings.page.margins.preset,
    customMargins: documentSettings.page.margins,
    customSizeMm: documentSettings.page.customSizeMm,
  });

  useEffect(() => {
    documentSettingsRef.current = documentSettings;
    const library = libraryRef.current;
    const id = activeDocumentIdRef.current;
    // Wait until library bootstrap has checked legacy migration before writing
    // `qalam-document-studio-settings-v1` to localStorage, so a brand-new profile
    // is never misclassified as a pre-library legacy draft without masterPages.
    if (!libraryReadyRef.current || !library || !id) return;
    saveDocumentSettings(documentSettings);
    setPendingMetadataWrites(count=>count+1);
    void sessionWrites.current.write(() => library.updateDocument(id, { documentSettings })).catch((err) => {
      console.error("Failed to save document settings:", err);
      setSaveStatus("error");
    }).finally(()=>setPendingMetadataWrites(count=>count-1));
    // Only the matching pending write clears its part of the Home guard.
  }, [documentSettings]);


  const [processingLanguage, setProcessingLanguage] = useState<ProcessingLanguage>("ur");
  const processingLanguageRef = useRef<ProcessingLanguage>(processingLanguage);
  useEffect(() => {
    processingLanguageRef.current = processingLanguage;
  }, [processingLanguage]);
  const [lastResolved, setLastResolved] = useState<ResolvedLanguage | null>(null);

  useEffect(() => {
    trackToolOpenOnce("document_studio");
  }, []);

  useEffect(() => {
    const syncOnline = () => setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  const [isEditorEmpty, setIsEditorEmpty] = useState(true);
  const [exampleJustLoaded, setExampleJustLoaded] = useState(false);
  const standardizeButtonRef = useRef<HTMLDivElement>(null);

  // Publishing Preset Foundation — Phase 1 (2026-08-09). Batch 16A
  // (2026-08-11) wired this through documentSettings.typography into the
  // editor CSS variables, PDF body defaults, and DOCX paragraph/run
  // defaults — no longer "selection only"; changing settings.typography
  // genuinely changes rendered output across Editor/PDF/DOCX.
  const [selectedPresetId, setSelectedPresetId] = useState<PresetId>(() => loadSelectedPresetId());
  const [copied, setCopied] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "idle" | "error">("idle");
  const [online, setOnline] = useState(true);
  const [storageDurability, setStorageDurability] = useState<DocumentLibrary["durability"] | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [englishFont, setEnglishFont] = useState("Arial Unicode MS");
  const [documentTitle, setDocumentTitle] = useState(() => defaultDocumentTitle(isUr));
  const router=useRouter();
  const [noDocumentOpen,setNoDocumentOpen]=useState(false);
  const noDocumentOpenRef = useRef(noDocumentOpen);
  noDocumentOpenRef.current = noDocumentOpen;
  const [exitConfirmOpen,setExitConfirmOpen]=useState(false);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [libraryItems, setLibraryItems] = useState<DocumentListItem[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const libraryRef = useRef<DocumentLibrary | null>(null);
  const activeDocumentIdRef = useRef<string | null>(null);
  const libraryReadyRef = useRef(false);
  const documentTitleRef = useRef(documentTitle);
  const documentSettingsRef = useRef(documentSettings);
  const isUrRef = useRef(isUr);
  useEffect(() => {
    isUrRef.current = isUr;
  }, [isUr]);
  useEffect(() => {
    documentTitleRef.current = documentTitle;
  }, [documentTitle]);
  const sessionWrites = useRef(createDocumentSessionWrites());
  const transitionRef = useRef(false);
  const pendingStartFocusRef = useRef(false);
  const [switchingDocument, setSwitchingDocument] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [openDocuments, setOpenDocuments] = useState<{ id: string; title: string }[]>([]);
  const sessionColumns = useRef(new Map<string, { count: number; gutter: number }>());
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inpageInputRef = useRef<HTMLInputElement>(null);
  const [inpageStories, setInpageStories] = useState<ImportedStory[] | null>(null);
  const [inpageError, setInpageError] = useState<string | null>(null);
  const [inpageImportNotice, setInpageImportNotice] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pictureInputRef = useRef<HTMLInputElement>(null);
  const [selectedFrameIds, setSelectedFrameIds] = useState<string[]>([]);
  const selectedFrameIdsRef = useRef(selectedFrameIds);
  selectedFrameIdsRef.current = selectedFrameIds;
  const [pictureBoxDefaults, setPictureBoxDefaults] = useState<PictureToolDefaults>(DEFAULT_PICTURE_TOOL_DEFAULTS);
  const [pictureTargetFrameId, setPictureTargetFrameId] = useState<string | null>(null);
  const [objectDialogTarget, setObjectDialogTarget] = useState<
    | { scope: "normal"; frameId: string }
    | { scope: "master"; side: MasterPageSide; frameId: string }
    | null
  >(null);
  const objectDialogReturnFocus = useRef<HTMLElement | null>(null);
  const objectClipboardRef = useRef<StudioFrame[]>([]);
  const objectClipboardSourceRef = useRef<"copy" | "cut">("copy");
  const historyCoordinatorRef = useRef(createStudioHistoryCoordinator());
  const frameControlsRef = useRef(new Map<string, { getSnapshot: () => FrameAlignSnapshot; applySnapshot: (snap: FrameAlignSnapshot) => void }>());
  const storyHistoryApplyingRef = useRef(false);
  const [, setObjectHistoryVersion] = useState(0);

  const [preview, setPreview] = useState<{
    document: DocNode;
    report: NormalizeReport;
    beforePlain: string;
  } | null>(null);
  const [alreadyClean, setAlreadyClean] = useState(false);

  const [uploadError, setUploadError] = useState<string | null>(null);
  const [docxImportNotice, setDocxImportNotice] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfRecoveryAvailable, setPdfRecoveryAvailable] = useState(false);
  const pdfExportInFlight = useRef(false);
  const browserPrintPending = useRef(false);

  const [auditReport, setAuditReport] = useState<QualityAuditReport | null>(null);
  const [stats, setStats] = useState<DocumentStats | null>(null);
  const [health, setHealth] = useState<DocumentHealthReport | null>(null);
  const [reviewState, setReviewState] = useState<SuggestionReviewState>(createReviewState([]));

  // Phase 1 Professional Usability (2026-08-09) — Find & Replace state.
  // Document Studio Simplification (2026-08-10) — replaces the previous
  // "everything stacked and visible at once" layout (Find & Replace,
  // Outline, Stats, Quality Audit, Suggestions, Glossary, Settings all
  // shown simultaneously) with a single-tab system: at most ONE
  // secondary panel is visible at a time, and the editor itself stays
  // the clean, unchanged default view. All existing state/handlers below
  // are unchanged — this only reorganizes how they're rendered.
  const [findOpen, setFindOpen] = useState(false);
  const [leftPanel, setLeftPanel] = useState<LeftPanelId>("none");
  const [rightPanel, setRightPanel] = useState<RightPanelId>("none");
  const [helpOpen, setHelpOpen] = useState<HelpDialogMode | null>(null);
  const [qalamAiOpen, setQalamAiOpen] = useState(false);
  const [viewMode, setViewModeState] = useState<DocumentViewMode>("pages");
  const viewModeRef = useRef<DocumentViewMode>(viewMode);
  viewModeRef.current = viewMode;
  useEffect(()=>{setViewModeState(loadDocumentViewMode());},[]);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [zoom, setZoomState] = useState<DocumentZoom>(100);
  const zoomTouchedRef = useRef(false);
  const [rulerVisible, setRulerVisibleState] = useState(() => loadRulerVisible());
  const [rulerUnit, setRulerUnitState] = useState<RulerUnit>(() => loadRulerUnit());
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [currentMatchIndex, setCurrentMatchIndex] = useState(-1);

  // Phase 1 Professional Usability (2026-08-09) — Document Outline state.
  const [outline, setOutline] = useState<OutlineEntry[]>([]);

  // User-defined Terminology Glossary MVP (2026-08-09) — loaded once from
  // localStorage on mount, same lazy-initializer pattern already used for
  // the draft content above (getInitialDraftContent).
  const [glossary, setGlossary] = useState<GlossaryEntry[]>(() => loadGlossary());
  // Mirrors `glossary` state but as a ref, so the onUpdate callback below
  // (captured once when the editor is created — same reasoning as
  // hasAuditReportRef above) always reads the CURRENT glossary rather
  // than whatever it was when the editor was first created.
  const glossaryRef = useRef<GlossaryEntry[]>(glossary);
  useEffect(() => {
    glossaryRef.current = glossary;
    saveGlossary(glossary);
    // Refresh suggestions immediately when the glossary itself changes
    // (add/edit/delete/import) — otherwise a newly-added glossary term
    // wouldn't be reflected in the Suggestions panel until the next
    // document edit, which would feel like the glossary "didn't work".
    if (editor) {
      const json = editor.getJSON();
      const context = createDocumentAnalysisContext(json, processingLanguageRef.current);
      setReviewState((prev) => refreshPendingSuggestions(prev, generateDocumentSuggestions(json, context, glossary)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glossary]);
  const [isAuditStale, setIsAuditStale] = useState(false);
  // Mirrors "auditReport !== null" but as a ref, so the onUpdate callback
  // below (captured once when the editor is created) can check it without
  // reading stale React state from a closure.
  const hasAuditReportRef = useRef(false);

  // Browser-safe timeout ref (avoids Node types dependency)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Maintenance Batch (2026-08-09) — separate debounce timer for the
  // Stats/Health/Suggestions analysis specifically (independent of the
  // autosave timer above, which has its own longer interval and purpose).
  const analysisTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [initialContent] = useState(() => getInitialDraftContent());
  const dirRef = useRef(dir);
  dirRef.current = dir;
  const restoringEmptyRef = useRef(false);
  const textLenRef = useRef(0);
  const fullDeleteRef = useRef(false);

  const tableNavigationEditorRef = useRef<Editor | null>(null);
  // Built-in keyboards (opt-in). "off" = the computer's own keyboard, like new InPage.
  const kb = useInpageKeyboard();
  const [customKeyboardOpen, setCustomKeyboardOpen] = useState(false);
  const kbGetLayoutRef = useRef(kb.getLayout);
  kbGetLayoutRef.current = kb.getLayout;
  const kbLayoutIdRef = useRef(kb.layoutId);
  kbLayoutIdRef.current = kb.layoutId;
  const getKeyboardLayout = useCallback((): KeyboardLayout | null => (
    processingLanguageRef.current === "en" ? null : kbGetLayoutRef.current()
  ), []);
  useEffect(() => {
    // Old InPage: Left Ctrl + Space switches Urdu/English. Only with a built-in keyboard.
    let leftCtrlDown = false;
    const down = (e: KeyboardEvent) => {
      if (e.code === "ControlLeft") leftCtrlDown = true;
      if (e.code === "Space" && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && leftCtrlDown && kbLayoutIdRef.current !== "off") {
        e.preventDefault();
        e.stopPropagation();
        setProcessingLanguage(processingLanguageRef.current === "en" ? "ur" : "en");
      }
    };
    const up = (e: KeyboardEvent) => { if (e.code === "ControlLeft") leftCtrlDown = false; };
    const blur = () => { leftCtrlDown = false; };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", up, true); window.removeEventListener("blur", blur); };
  }, []);
  const editor = useEditor({
    extensions: [InpageKeyboard.configure({ getLayout: getKeyboardLayout }), ...createDocumentStudioExtensions(), QalamTableStableDirection, QalamTableFormatAttributes, QalamTableColumnResizing, QalamPagination, LatinScriptRuns, AllahAutoMarks],
    content: initialContent,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        dir,
        class: "focus:outline-none",
        spellcheck: EDITOR_SPELLCHECK_ATTR,
      },
      transformPasted: (slice) => transformPastedSlice(slice, dir),
      transformPastedHTML: (html) => html.replace(/<img\b[^>]*>/gi, ""),
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        const items = Array.from(event.clipboardData?.items ?? []);
        const hasImage = files.some((f) => f.type.startsWith("image/")) || items.some((item) => item.type.startsWith("image/"));
        const types = event.clipboardData?.types ?? [];
        const hasText = types.includes("text/plain") || types.includes("text/html");
        if (hasImage && !hasText) {
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (files.some((f) => f.type.startsWith("image/"))) {
          return true;
        }
        return false;
      },
      handleKeyDown: (_view, event) => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "y") {
          event.preventDefault();
          return true;
        }
        if (handleStudioDocumentNavigation(_view, event)) return true;
        const $from = _view.state.selection.$from;
        const insideTableCell = Array.from({length:$from.depth},(_,depth)=> $from.node(depth+1).type.name).some(name=>name==="tableCell"||name==="tableHeader");
        if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey && insideTableCell) {
          // Tables use document-order navigation; RTL is visualised with the first
          // cell on the right. Never insert a literal tab inside a table cell.
          event.preventDefault();
          if (moveTableCell(_view,event.shiftKey ? -1 : 1)) {
            inheritPreviousCellStoredMarks(_view);
            return true;
          }
          if (!event.shiftKey && tableNavigationEditorRef.current?.commands.addRowAfter()) {
            inheritPreviousTableRow(_view);
            moveToLastTableRow(_view);
            inheritPreviousCellStoredMarks(_view);
          }
          return true;
        }
        if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey && $from.parent.type.name === "paragraph") {
          if (!event.shiftKey) {
            _view.dispatch(closeHistory(_view.state.tr.insertText("\t")));
            _view.dispatch(closeHistory(_view.state.tr));
          }
          return true;
        }
        if (event.key !== "Backspace" && event.key !== "Delete") return false;
        const { from, to } = _view.state.selection;
        const size = _view.state.doc.content.size;
        if (from <= 1 && to >= Math.max(1, size - 1)) fullDeleteRef.current = true;
        return false;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      if (libraryReadyRef.current && !activeDocumentIdRef.current) return;
      if (transaction.docChanged) {
        const nextLen = editor.getText().length;
        const userEdit = transaction.getMeta("addToHistory") !== false;
        const emptied = textLenRef.current > 0 && nextLen === 0;
        if (userEdit && (emptied || fullDeleteRef.current)) {
          minimumPagesRef.current = 1;
          setMinimumPages(1);
          const id = activeDocumentIdRef.current;
          if (id) writeStoredMinimumPages(id, 1);
        }
        fullDeleteRef.current = false;
        textLenRef.current = nextLen;
      }
      if (transaction.docChanged && editor.state.doc.childCount === 0 && !restoringEmptyRef.current) {
        restoringEmptyRef.current = true;
        const direction = dirRef.current;
        queueMicrotask(() => {
          restoringEmptyRef.current = false;
          if (editor.isDestroyed || editor.state.doc.childCount > 0) return;
          editor.commands.setContent(emptyDocumentContent(direction));
        });
      }
      if (hasAuditReportRef.current) {
        setIsAuditStale(true);
      }
      setAlreadyClean(false);

      // Maintenance Batch (2026-08-09) — run the analysis immediately for
      // small documents (preserves today's exact instant behavior, no
      // delay), but debounce it for large ones so rapid typing doesn't
      // trigger a full re-scan on every single keystroke. The cheap
      // JSON-length check below is only an approximate size proxy —
      // deliberately cheap so deciding whether to debounce doesn't itself
      // add meaningful cost.
      const json = editor.getJSON();

      // Phase 1 Professional Usability (2026-08-09) — Document Outline
      // updates immediately (not debounced with the rest of the analysis
      // below): extracting headings is a cheap plain-array walk, not a
      // regex-heavy scan, so there's no performance reason to delay it,
      // and a lagging outline would feel wrong for a navigation aid.
      setOutline(extractDocumentOutline(json));

      // Shared Analysis Context (2026-08-09) — computed ONCE per
      // analysis run (inside runAnalysis, so it's still properly
      // debounced for large documents — computing it here, outside
      // runAnalysis, would defeat the debounce entirely since context
      // creation IS the expensive getBlockTexts traversal) and passed to
      // all three analysis functions, replacing what was previously 8
      // independent getBlockTexts(doc) calls with exactly 1.
      const runAnalysis = () => {
        const context = createDocumentAnalysisContext(json, processingLanguageRef.current);
        setStats(buildDocumentStats(json, context));
        setHealth(buildDocumentHealthReport(json, context));
        setReviewState((prev) => refreshPendingSuggestions(prev, generateDocumentSuggestions(json, context, glossaryRef.current)));
      };

      if (analysisTimerRef.current) clearTimeout(analysisTimerRef.current);

      const approximateSize = JSON.stringify(json).length;
      if (approximateSize < LARGE_DOCUMENT_CHAR_THRESHOLD) {
        runAnalysis();
      } else {
        analysisTimerRef.current = setTimeout(runAnalysis, ANALYSIS_DEBOUNCE_MS);
      }

      // Deliberately NOT clearing docxImportNotice here anymore (2026-08-08
      // requirement change): it must be a genuinely persistent, explicitly-
      // dismissed notice (the "Got it" button below), not one that quietly
      // vanishes the moment the user types — that was too easy to miss.

      setSaveStatus("saving");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      const library = libraryRef.current;
      const id = activeDocumentIdRef.current;
      saveTimerRef.current = setTimeout(() => {
        if (!library || !id || !libraryReadyRef.current) return;
        const snapshot = {
          content: editor.getJSON() as DocNode,
          title: sanitizeDocumentTitle(documentTitleRef.current) || defaultDocumentTitle(isUrRef.current),
          documentSettings: documentSettingsRef.current,
        };
        void sessionWrites.current.write(() => library.updateDocument(id, snapshot)).then(async () => {
          setLibraryItems(await library.listDocuments());
          setSaveStatus("saved");
        }).catch(err => {
          console.error("Autosave error:", err);
          setSaveStatus("error");
        });
      }, AUTOSAVE_DEBOUNCE_MS);
    },
  });

  tableNavigationEditorRef.current = editor;

  useEffect(()=>{
    if(!editor)return;
    const shortcut=(event:KeyboardEvent)=>{
      if(!(event.ctrlKey||event.metaKey)||!event.altKey||event.shiftKey||event.key.toLowerCase()!=="f")return;
      const target=event.target instanceof Element?event.target:null;
      if(!target||!editor.view.dom.contains(target)||!hasTableForFormat(editor)||tableFormatOpen)return;
      event.preventDefault();event.stopPropagation();setTableFormatOpen(true);
    };
    // Capture before TipTap or browser text commands consume Ctrl+Alt+F.
    document.addEventListener("keydown",shortcut,true);
    return()=>document.removeEventListener("keydown",shortcut,true);
  },[editor,tableFormatOpen]);

  useEffect(() => {
    if (!editor) return;
    const guard = installFormattingSafety(editor, () => { if (!tableDialogsActive.current) setFormattingNotice(n => n + 1); }, () => setFormattingNotice(0));
    formattingSafety.current = guard;
    return () => { guard.dispose(); formattingSafety.current = null; };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const syncEmpty = () => {
      const empty = editor.isEmpty;
      setIsEditorEmpty(empty);
      if (empty) setExampleJustLoaded(false);
    };
    const onStoryUpdate = ({ transaction }: { transaction: { docChanged: boolean; getMeta: (key: string) => unknown } }) => {
      if (storyHistoryApplyingRef.current) return;
      if (isHistoryTransaction(transaction as never) || !transaction.docChanged || transaction.getMeta("addToHistory") === false) return;
      historyCoordinatorRef.current.recordStoryEdit(undoDepth(editor.state));
      setObjectHistoryVersion((v) => v + 1);
    };
    const onBeforeInput = (event: Event) => {
      const inputType = (event as InputEvent).inputType;
      if (inputType === "historyUndo" || inputType === "historyRedo") {
        event.preventDefault();
        event.stopPropagation();
        runEditHistoryRef.current(inputType === "historyRedo" ? "redo" : "undo");
      }
    };
    let dom: HTMLElement | undefined;
    try {
      dom = editor.view?.dom;
    } catch {
      dom = undefined;
    }
    dom?.addEventListener("beforeinput", onBeforeInput, true);
    syncEmpty();
    editor.on("update", syncEmpty);
    editor.on("update", onStoryUpdate);
    editor.on("create", syncEmpty);
    return () => {
      dom?.removeEventListener("beforeinput", onBeforeInput, true);
      editor.off("update", syncEmpty);
      editor.off("update", onStoryUpdate);
      editor.off("create", syncEmpty);
    };
  }, [editor]);

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = resolveStudioHistoryShortcut(event);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      runEditHistoryRef.current(action);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Language mode supplies canvas direction; textblocks resolve independently.
  useEffect(() => {
    if (!editor) return;
    applyDocumentDirection(editor, dir);
  }, [editor, dir]);

  const activeDefaultMasterWriting = getActiveDefaultMasterWritingFrame(
    masterPages,
    documentSettings.page.doubleSided === true,
  );

  const getEffectiveDocumentPlainText = useCallback((): string => {
    const doubleSided = documentSettingsRef.current.page.doubleSided === true;
    const masterFrames = getActiveMasterMultiLineFrames(masterPagesRef.current, doubleSided);
    const masterParts = masterFrames
      .map(({ frame }) => getMasterBoxStoryText(masterStoriesRef.current, frame.id))
      .filter((t) => t.length > 0);
    const storyText = editor ? editorToPlainText(editor, dirRef.current) : "";
    if (masterParts.length > 0) {
      return storyText.trim().length > 0 ? `${masterParts.join("\n\n")}\n\n${storyText}` : masterParts.join("\n\n");
    }
    return storyText;
  }, [editor]);

  const buildEffectiveAnalysisDoc = useCallback(
    (tiptapJson: DocNode): DocNode => {
      const doubleSided = documentSettingsRef.current.page.doubleSided === true;
      const defaultWriting = getActiveDefaultMasterWritingFrame(masterPagesRef.current, doubleSided);
      const masterFrames = getActiveMasterMultiLineFrames(masterPagesRef.current, doubleSided);
      const masterParts = masterFrames
        .map(({ frame }) => getMasterBoxStoryText(masterStoriesRef.current, frame.id))
        .filter((t) => t.length > 0);
      if (masterParts.length === 0 && !defaultWriting) return tiptapJson;
      const masterText = masterParts.join("\n");
      const masterDoc = plainTextToDocNodeWithDir(masterText, dirRef.current);
      const tiptapText = extractPlainText(tiptapJson, dirRef.current).trim();
      if (!tiptapText.length || defaultWriting) return masterDoc;
      return {
        type: "doc",
        content: [...(masterDoc.content ?? []), ...(tiptapJson.content ?? [])],
      };
    },
    [],
  );

  const handleLoadExample = () => {
    if (!editor) return;
    const exampleDoc = buildDocumentStudioExample(dir);
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const exampleText = extractPlainText(exampleDoc, dir);
      const frameId = defaultWriting.frame.id;
      const prevText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
      const prevSel = masterStorySelectionByFrameRef.current[frameId] ?? { start: 0, end: 0 };
      if (
        historyCoordinatorRef.current.recordMasterStoryEdit(
          frameId,
          {
            fullText: prevText,
            paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
            start: prevSel.start,
            end: prevSel.end,
          },
          undefined,
          () => closeStoryHistoryGroupRef.current(),
        )
      ) {
        setObjectHistoryVersion((v) => v + 1);
      }
      const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, exampleText, dir);
      masterStoriesRef.current = nextStories;
      setMasterStories(nextStories);
      setMasterActionNotice(null);
      setExampleJustLoaded(true);
      requestMasterStorySelection(frameId, 0, 0);
      scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
      trackEvent("tool_example", { tool: "document_studio" });
      return;
    }
    editor.chain().focus().run();
    setEditorContent(editor, exampleDoc, "user");
    // NOTE: applyDocumentDirection is intentionally NOT called here.
    // That function bulk-overwrites every block's dir with the document-
    // level dir, which would destroy the per-block direction detection
    // we just set. Only the editor DOM's own dir attribute needs updating.
    const dom = editor.view.dom as HTMLElement;
    dom.setAttribute("dir", dir);
    dom.style.direction = dir;
    setExampleJustLoaded(true);
    trackEvent("tool_example", { tool: "document_studio" });
    requestAnimationFrame(() => {
      standardizeButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const handleFocusPaste = () => {
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      requestMasterStorySelection(defaultWriting.frame.id, 0, 0);
      return;
    }
    editor?.chain().focus().run();
  };


  useEffect(() => {
    const flushOnHide = () => {
      if (document.visibilityState === "hidden") void flushPendingMasterPersist();
    };
    const flushOnUnload = () => {
      void flushPendingMasterPersist();
    };
    document.addEventListener("visibilitychange", flushOnHide);
    window.addEventListener("beforeunload", flushOnUnload);
    return () => {
      document.removeEventListener("visibilitychange", flushOnHide);
      window.removeEventListener("beforeunload", flushOnUnload);
      void flushPendingMasterPersist();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (analysisTimerRef.current) clearTimeout(analysisTimerRef.current);
    };
  }, [flushPendingMasterPersist]);

  // Initial stats/health for whatever content loaded first (fresh empty
  // doc or a restored draft) — onUpdate only fires on subsequent user
  // edits, not on the editor's own first mount.
  useEffect(() => {
    if (editor) {
      const effectiveDoc = buildEffectiveAnalysisDoc(editor.getJSON() as DocNode);
      setOutline(extractDocumentOutline(effectiveDoc));
    }
  }, [editor, masterStories, masterPages, buildEffectiveAnalysisDoc]);

  useEffect(() => {
    if (!editor) return;
    const effectiveDoc = buildEffectiveAnalysisDoc(editor.getJSON() as DocNode);
    const context = createDocumentAnalysisContext(effectiveDoc, processingLanguage);
    setStats(buildDocumentStats(effectiveDoc, context));
    setHealth(buildDocumentHealthReport(effectiveDoc, context));
    setReviewState((prev) => refreshPendingSuggestions(prev, generateDocumentSuggestions(effectiveDoc, context, glossaryRef.current)));
    if (hasAuditReportRef.current) {
      setAuditReport(buildDocumentAuditReport(effectiveDoc, context, processingLanguage));
    }
  }, [processingLanguage, editor, masterStories, masterPages, documentSettings.page.doubleSided, buildEffectiveAnalysisDoc]);

  const handleWrapperClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor || canvasTool !== "text" || e.detail > 1) return;
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const target = e.target as HTMLElement;
      if (target.closest("button, a, input, select, textarea, img, [data-resize-container]")) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest("[data-studio-frame-id]")) return;
      const prevSel = masterStorySelectionByFrameRef.current[defaultWriting.frame.id];
      const len = getMasterBoxStoryText(masterStoriesRef.current, defaultWriting.frame.id).length;
      const offset = prevSel ? Math.min(prevSel.start, len) : len;
      requestMasterStorySelection(defaultWriting.frame.id, offset, offset, true);
      return;
    }
    if (editor.isFocused && !editor.state.selection.empty) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea, img, [data-resize-container]")) return;
    if (!editor.isFocused || !target.closest(".ProseMirror")) {
      const hit = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (target.closest(".ProseMirror") || !hit) editor.view.focus();
      else editor.commands.focus(hit.pos, { scrollIntoView: false });
    }
  };

  const handleNewDocument = () => {
    setNewDocOpen(true);
  };

  const confirmNewDocument = (draft: NewDocumentDraft) => {
    const pages = pageCountFromNewDocument(draft);
    setNewDocOpen(false);
    void createAndOpenDocument({
      content: contentFromNewDocument(draft),
      documentSettings: settingsFromNewDocument(draft),
      minimumPages: pages,
      dir: draft.direction,
    }).then(created => {
      if (!created) return;
      setDir(draft.direction);
      setProcessingLanguage(draft.direction === "ltr" ? "en" : "ur");
      setColumnCount(Math.max(1, Math.min(4, Math.floor(draft.columns) || 1)));
      setColumnGutterMm(Math.max(0, Number(draft.gutter) || 0));
      setViewMode(draft.facingPages ? "facing" : "pages");
      setViewAnchor(previous => ({ page: 1, fraction: -1, version: (previous?.version ?? 0) + 1 }));
      setZoom(openingDocumentZoom(window.innerWidth));
      setVisiblePage(1);
    });
  };

  const handleClearDraft = () => {
    if (window.confirm(isUr ? "کیا آپ موجودہ دستاویز کو خالی کرنا چاہتے ہیں؟" : "Clear the current document text?")) {
      if (!editor) return;
      minimumPagesRef.current = 1;
      setMinimumPages(1);
      const id = activeDocumentIdRef.current;
      if (id) writeStoredMinimumPages(id, 1);
      const defaultWriting = getActiveDefaultMasterWritingFrame(
        masterPagesRef.current,
        documentSettingsRef.current.page.doubleSided === true,
      );
      if (defaultWriting) {
        const frameId = defaultWriting.frame.id;
        const prevText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
        if (prevText.length > 0) {
          const prevSel = masterStorySelectionByFrameRef.current[frameId] ?? { start: 0, end: 0 };
          if (
            historyCoordinatorRef.current.recordMasterStoryEdit(
              frameId,
              {
                fullText: prevText,
                paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
                start: prevSel.start,
                end: prevSel.end,
              },
              undefined,
              () => closeStoryHistoryGroupRef.current(),
            )
          ) {
            setObjectHistoryVersion((v) => v + 1);
          }
        }
        const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, "", dir);
        masterStoriesRef.current = nextStories;
        setMasterStories(nextStories);
        requestMasterStorySelection(frameId, 0, 0);
        scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
      }
      setEditorContent(editor, emptyDocumentContent(dir), "user");
    }
  };

  const refreshLibraryList = async (library: DocumentLibrary) => {
    setLibraryItems(await library.listDocuments());
  };

  const applyRecordToEditor = (record: DocumentRecord, options?: { skipContent?: boolean; minimumPages?: number; focusAtStart?: boolean }) => {
    noDocumentOpenRef.current = false;
    setNoDocumentOpen(false);
    formattingSafety.current?.documentChanged();
    setFormattingNotice(0);
    setCharacterOpen(false); setParagraphOpen(false);
    setOpenDocuments(previous => previous.some(doc => doc.id === record.id)
      ? previous.map(doc => doc.id === record.id ? { id: record.id, title: record.title } : doc)
      : [...previous, { id: record.id, title: record.title }]);
    activeDocumentIdRef.current = record.id;
    setActiveDocumentId(record.id);
    saveActiveDocumentId(record.id);
    setDocumentTitle(record.title);
    documentTitleRef.current = record.title;
    const settings = withStudioUrduFont(record.documentSettings);
    setDocumentSettings(settings);
    documentSettingsRef.current = settings;
    if (settings.preferences) {
      const parsedPrefs = parseDocumentPreferences(settings.preferences);
      setRulerVisibleState(parsedPrefs.rulers.visible);
      saveRulerVisible(parsedPrefs.rulers.visible);
      const nextRulerUnit: RulerUnit = parsedPrefs.measurementUnits.general === "in" ? "in" : "cm";
      setRulerUnitState(nextRulerUnit);
      saveRulerUnit(nextRulerUnit);
    }
    if (!options?.skipContent && editor) {
      setEditorContent(editor, migrateDocumentLeading(record.content, settings.typography.bodyFontSizePt), "load");
    } else if (options?.skipContent && editor) {
      resetEditorHistory(editor);
    }
    const pages = options?.minimumPages ?? readStoredMinimumPages(record.id);
    minimumPagesRef.current = pages;
    setMinimumPages(pages);
    writeStoredMinimumPages(record.id, pages);
    const restoredFrames = readStoredFrames(record.id);
    framesRef.current = restoredFrames;
    setFrames(restoredFrames);
    selectedFrameIdsRef.current = [];
    setSelectedFrameIds([]);
    setEditingMaster(false);
    setActiveMasterSide("left");
    setSelectedMasterFrameIds([]);
    setObjectDialogTarget(null);
    const restoredMasterPages = record.masterPages ?? createEmptyMasterPages(settings.page.doubleSided === true, dirRef.current);
    masterPagesRef.current = restoredMasterPages;
    setMasterPages(restoredMasterPages);
    const restoredMasterStories = record.masterStories ?? createEmptyMasterStories();
    masterStoriesRef.current = restoredMasterStories;
    setMasterStories(restoredMasterStories);
    const restoredPageOverrides = record.pageOverrides ?? createEmptyPageOverrides();
    pageOverridesRef.current = restoredPageOverrides;
    setPageOverrides(restoredPageOverrides);
    historyCoordinatorRef.current.reset(0);
    setObjectHistoryVersion((v) => v + 1);
    if (typeof window !== "undefined" && window.innerWidth < NARROW_STUDIO_PX && !zoomTouchedRef.current) {
      setZoomState("fit-width");
    }
    const qpgLayout = readStoredQpgLayout(record.id);
    const columns = sessionColumns.current.get(record.id) ?? (qpgLayout ? {count:qpgLayout.columns.count,gutter:qpgLayout.columns.gutterMm} : undefined);
    setColumnCount(columns?.count ?? 1);
    setColumnGutterMm(columns?.gutter ?? STUDIO_DEFAULT_GUTTER_MM);
    if (qpgLayout) setViewMode(qpgLayout.viewMode);
    setSaveStatus("saved");
    setPreview(null);
    setAlreadyClean(false);
    setExampleJustLoaded(false);
    setLastResolved(null);
    setAuditReport(null);
    hasAuditReportRef.current = false;
    setIsAuditStale(false);
    setVisiblePage(1);
    setMasterActionNotice(null);
    masterStorySelectionByFrameRef.current = {};
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      restoredMasterPages,
      settings.page.doubleSided === true,
    );
    pendingStartFocusRef.current = Boolean(options?.focusAtStart || (defaultWriting && canvasToolRef.current === "text"));
    if (defaultWriting && (options?.focusAtStart || canvasToolRef.current === "text")) {
      editor?.commands.blur();
      requestMasterStorySelection(defaultWriting.frame.id, 0, 0, true);
    } else if (editor) {
      const wantTextFocus = Boolean(options?.focusAtStart);
      let remaining = 6;
      const place = () => {
        try {
          if (editor.isDestroyed) return;
          if (wantTextFocus || canvasToolRef.current === "text") {
            if (editor.view.dom.closest("[inert]")) {
              pendingStartFocusRef.current = true;
              return;
            }
            if ((!editor.isEditable || editor.view.dom.getAttribute("contenteditable") !== "true") && remaining > 0) {
              remaining -= 1;
              if (typeof requestAnimationFrame === "function") requestAnimationFrame(place);
              return;
            }
            placeStoryCaretAtStart(editor);
            pendingStartFocusRef.current = false;
          } else {
            editor.commands.blur();
          }
        } catch {
          /* view not mounted yet */
        }
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(place));
      else place();
    }
  };

  const persistActiveNow = async () => {
    const library = libraryRef.current;
    const id = activeDocumentIdRef.current;
    if (!library || !id || !editor) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    cancelPendingMasterPersist();
    sessionColumns.current.set(id, { count: columnCount, gutter: columnGutterMm });
    // Serialize metadata and autosave before taking the final, current snapshot.
    await sessionWrites.current.drain();
    const title = sanitizeDocumentTitle(documentTitleRef.current) || defaultDocumentTitle(isUrRef.current);
    const hasMasterPersistData =
      hasAnyMasterPageData(masterPagesRef.current) ||
      hasAnyMasterStories(masterStoriesRef.current) ||
      hasAnyPageOverrides(pageOverridesRef.current);
    await sessionWrites.current.write(() => library.updateDocument(id, {
      content: editor.getJSON() as DocNode, title,
      documentSettings: documentSettingsRef.current,
      ...(hasMasterPersistData
        ? {
            masterPages: masterPagesRef.current,
            masterStories: masterStoriesRef.current,
            pageOverrides: pageOverridesRef.current,
          }
        : {}),
    }));
    // Object/page-floor storage is separate and its old helpers swallow errors.
    // Probe the shared maps strictly: a denied/corrupt read must not look like
    // an empty destination and later overwrite that document's saved objects.
    for (const key of ["qalam-studio-frames-v1", "qalam-studio-minimum-pages-v1"]) {
      const map: unknown = JSON.parse(window.localStorage.getItem(key) || "{}");
      if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("Object storage could not be read");
    }
    // Verify writes before permitting a transition, including quota failures.
    writeStoredFrames(id, framesRef.current);
    writeStoredMinimumPages(id, minimumPagesRef.current);
    if (JSON.stringify(readStoredFrames(id)) !== JSON.stringify(framesRef.current)
      || readStoredMinimumPages(id) !== minimumPagesRef.current) throw new Error("Object settings could not be saved");
    setOpenDocuments(previous => previous.map(doc => doc.id === id ? { ...doc, title } : doc));
  };

  const transitionDocument = async (operation: () => Promise<void>) => {
    if (transitionRef.current || !editor) return false;
    transitionRef.current = true;
    setSwitchingDocument(true);
    setSwitchError(null);
    const editable = noDocumentOpen || editor.isEditable;
    editor.setEditable(false);
    try {
      await persistActiveNow();
      await operation();
      return true;
    } catch (err) {
      console.error("Document transition blocked:", err);
      setSwitchError("The current document could not be saved or the requested document could not be opened. Your edits remain here. Please retry.");
      setSaveStatus("error");
      return false;
    } finally {
      editor.setEditable(activeDocumentIdRef.current ? editable : false);
      transitionRef.current = false;
      setSwitchingDocument(false);
    }
  };

  const docNodeHasText = (node: DocNode | undefined): boolean => {
    if (!node) return false;
    if (typeof node.text === "string" && node.text.length > 0) return true;
    return Array.isArray(node.content) && node.content.some((child) => docNodeHasText(child));
  };

  const createAndOpenDocument = async (input?: { title?: string; content?: DocNode; skipContent?: boolean; documentSettings?: DocumentStudioSettings; minimumPages?: number; dir?: "rtl" | "ltr"; masterPages?: DocumentMasterPages }) => {
    const library = libraryRef.current;
    if (!library) return false;
    return transitionDocument(async () => {
      const resolvedDir = input?.dir ?? dirRef.current;
      const resolvedContent = input?.content ?? emptyDocumentContent(resolvedDir);
      const baseSettings = withStudioUrduFont(input?.documentSettings ?? defaultDocumentSettings());
      const resolvedSettings = applyDefaultDocumentPageNumberPreferences(baseSettings);
      const createdMasterPages =
        input?.masterPages ??
        (!docNodeHasText(resolvedContent) ? createDefaultMasterPages(resolvedSettings, resolvedDir) : undefined);
      const initialMasterPages =
        createdMasterPages && resolvedSettings.page.pageNumberStyle
          ? {
              ...createdMasterPages,
              defaultNumberScript: resolvedSettings.page.pageNumberStyle === "urdu" ? ("urdu" as const) : ("english" as const),
            }
          : createdMasterPages;
      const record = await library.createDocument({
        title: input?.title ?? defaultDocumentTitle(isUrRef.current),
        content: resolvedContent,
        documentSettings: resolvedSettings,
        ...(initialMasterPages ? { masterPages: initialMasterPages } : {}),
      });
      setCanvasTool("text");
      canvasToolRef.current = "text";
      applyRecordToEditor(record, { skipContent: input?.skipContent, minimumPages: input?.minimumPages, focusAtStart: true });
      void refreshLibraryList(library);
    });
  };

  const openLibraryDocument = async (id: string) => {
    const library = libraryRef.current;
    if (!library || !editor || transitionRef.current) return;
    if (activeDocumentIdRef.current === id) { setOpenDocuments(previous => previous.some(doc => doc.id === id) ? previous : [...previous, { id, title: documentTitleRef.current }]); setLibraryOpen(false); return; }
    await transitionDocument(async () => {
      const record = await library.getDocument(id);
      if (!record) throw new Error("Document not found");
      applyRecordToEditor(record);
      setLibraryOpen(false);
      void refreshLibraryList(library);
    });
  };

  /** Close only this editor's open window; the persisted document is never deleted. */
  const closeActiveDocument = async () => {
    const library = libraryRef.current;
    const closingId = activeDocumentIdRef.current;
    if (!library || !closingId || !editor || transitionRef.current) return;
    const nextOpen = [...openDocuments].reverse().find(doc => doc.id !== closingId);
    const closed = await transitionDocument(async () => {
      if (nextOpen) {
        const record = await library.getDocument(nextOpen.id);
        if (!record) throw new Error("The next open document could not be loaded");
        applyRecordToEditor(record);
      } else {
        // Persisted content and objects remain in the library; only this window closes.
        formattingSafety.current?.documentChanged();
        pendingStartFocusRef.current = false;
        editor.commands.blur();
        activeDocumentIdRef.current=null;
        setActiveDocumentId(null);
        saveActiveDocumentId(null);
        noDocumentOpenRef.current = true;
        setNoDocumentOpen(true);
        resetEditorHistory(editor);
        historyCoordinatorRef.current.reset(0);
        framesRef.current = [];
        setFrames([]);
        selectedFrameIdsRef.current = [];
        setSelectedFrameIds([]);
        setObjectHistoryVersion((v) => v + 1);
        setSaveStatus("saved");
        setLibraryOpen(false);
        setCharacterOpen(false);
        setParagraphOpen(false);
        setFindOpen(false);
        setLeftPanel("none");
        setRightPanel("none");
        setPreview(null);
        setExampleJustLoaded(false);
      }
    });
    if (!closed) return;
    setOpenDocuments(previous => previous.filter(doc => doc.id !== closingId));
    void refreshLibraryList(library);
  };

  const renameLibraryDocument = async (id: string) => {
    const library = libraryRef.current;
    if (!library) return;
    const current = libraryItems.find((item) => item.id === id);
    const next = window.prompt(isUr ? "نیا عنوان:" : "Rename document:", current?.title ?? "");
    if (next == null) return;
    const title = sanitizeDocumentTitle(next) || defaultDocumentTitle(isUr);
    try {
      await sessionWrites.current.write(() => library.renameDocument(id, title));
      setOpenDocuments(previous => previous.map(doc => doc.id === id ? { ...doc, title } : doc));
      if (id === activeDocumentIdRef.current) {
        setDocumentTitle(title);
        documentTitleRef.current = title;
      }
      await refreshLibraryList(library);
    } catch (err) {
      console.error("Failed to rename document:", err);
      setSaveStatus("error");
    }
  };

  const deleteLibraryDocument = async (id: string) => {
    const library = libraryRef.current;
    if (!library) return;
    const current = libraryItems.find((item) => item.id === id);
    const ok = window.confirm(
      isUr
        ? `کیا آپ “${current?.title ?? ""}” حذف کرنا چاہتے ہیں؟`
        : `Delete “${current?.title ?? ""}”? This cannot be undone.`,
    );
    if (!ok) return;
    try {
      const deletingActive = id === activeDocumentIdRef.current;
      await sessionWrites.current.write(() => library.deleteDocument(id));
      setOpenDocuments(previous => previous.filter(doc => doc.id !== id));
      const remaining = await library.listDocuments();
      setLibraryItems(remaining);
      if (!deletingActive) return;
      activeDocumentIdRef.current = null;
      saveActiveDocumentId(null);
      if (remaining[0]) {
        const record = await library.getDocument(remaining[0].id);
        if (record) applyRecordToEditor(record);
      } else {
        await createAndOpenDocument();
      }
    } catch (err) {
      console.error("Failed to delete document:", err);
      setSaveStatus("error");
    }
  };

  useEffect(() => {
    if (!editor) return;
    let cancelled = false;
    const runBootstrap = async () => {
      try {
        if (activeBootstrapLock) {
          await activeBootstrapLock.catch(() => undefined);
          if (cancelled) return;
        }
        const library = await getDocumentLibrary();
        if (cancelled) return;
        libraryRef.current = library;
        setStorageDurability(library.durability);
        const migrated = await migrateLegacyDraftIfNeeded(library, window.localStorage, {
          defaultTitle: defaultDocumentTitle(isUrRef.current),
          settings: documentSettingsRef.current,
        });
        if (cancelled) return;
        const initialWasHandoff =
          typeof initialContent === "object" && initialContent !== null && (initialContent as DocNode).type === "doc";
        if (initialWasHandoff) {
          await createAndOpenDocument({
            content: initialContent as DocNode,
            skipContent: true,
          });
        } else {
          const activeId = loadActiveDocumentId();
          const existing = (activeId && (await library.getDocument(activeId))) || migrated || null;
          const list = await library.listDocuments();
          const fallback = existing ?? (list[0] ? await library.getDocument(list[0].id) : null);
          if (fallback) {
            applyRecordToEditor(fallback, { focusAtStart: true });
          } else {
            await createAndOpenDocument();
          }
        }
        if (cancelled) return;
        await refreshLibraryList(library);
        libraryReadyRef.current = true;
        saveDocumentSettings(documentSettingsRef.current);
      } catch (err) {
        console.error("Document library bootstrap failed:", err);
        libraryReadyRef.current = false;
        setSaveStatus("error");
      }
    };
    const promise = runBootstrap().finally(() => {
      if (activeBootstrapLock === promise) activeBootstrapLock = null;
    });
    activeBootstrapLock = promise;
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  /** Clear active writing surface (default Master Writing Frame or TipTap) + related UI state. */
  const handleClearText = () => {
    if (!editor) return;
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const frameId = defaultWriting.frame.id;
      const prevText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
      if (prevText.length > 0) {
        const prevSel = masterStorySelectionByFrameRef.current[frameId] ?? { start: 0, end: 0 };
        if (
          historyCoordinatorRef.current.recordMasterStoryEdit(
            frameId,
            {
              fullText: prevText,
              paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
              start: prevSel.start,
              end: prevSel.end,
            },
            undefined,
            () => closeStoryHistoryGroupRef.current(),
          )
        ) {
          setObjectHistoryVersion((v) => v + 1);
        }
      }
      const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, "", dir);
      masterStoriesRef.current = nextStories;
      setMasterStories(nextStories);
      requestMasterStorySelection(frameId, 0, 0);
      scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
    } else {
      editor.commands.clearContent(true);
    }
    setExampleJustLoaded(false);
    setPreview(null);
    setAlreadyClean(false);
    setLastResolved(null);
    setDocxImportNotice(false);
    setAuditReport(null);
    hasAuditReportRef.current = false;
    setIsAuditStale(false);
    setUploadError(null);
    setPdfError(null);
    setCopied(false);
  };

  const handleInPageFile = async (file: File) => {
    setInpageStories(null);
    setInpageImportNotice(null);
    setInpageError(null);
    setUploadError(null);
    setDocxImportNotice(false);
    setIsImporting(true);
    try {
      const { parseInPage, MAX_INPAGE_BYTES } = await import("../utils/inpage/parseInPage");
      if (file.size > MAX_INPAGE_BYTES) throw new Error("InPage files must be 32 MB or smaller.");
      const buffer = await file.arrayBuffer();
      const parsed = parseInPage(buffer);
      const { parseInPageSetup } = await import("../utils/inpage/parseInPageSetup");
      const { settingsFromInPageSetup } = await import("../utils/inpage/inpageSetupSettings");
      const setup = parseInPageSetup(buffer);
      const stories = parsed.stories.map((paragraphs, index) => ({ number: index + 1, text: paragraphs.join("\n") }));
      const longest = stories.reduce((best, story) => story.text.length > best.text.length ? story : best, stories[0]);
      if (!longest) throw new Error("No stories were found in this InPage file.");
      const created = await createAndOpenDocument({
        title: file.name.replace(/\.inp$/i, "") || "InPage import",
        content: plainTextToDocNodeWithDir(longest.text, "rtl"),
        ...(setup ? { documentSettings: settingsFromInPageSetup(setup) } : {}),
      });
      if (!created) throw new Error("The imported document could not be saved in this browser.");
      setLibraryOpen(false);
      const additionalStories = stories.filter((story) => story !== longest && story.text.trim().length > 0);
      setInpageStories(additionalStories.length ? additionalStories : null);
      setInpageImportNotice("InPage text was imported. Original text-box placement and page layout are not fully preserved.");
    } catch (error) {
      setLibraryOpen(false);
      setInpageError(error instanceof Error ? error.message : "Failed to import InPage text.");
    } finally { setIsImporting(false); }
  };

  const handleQpgFile = async (file: File) => {
    setUploadError(null);
    setInpageError(null);
    if (isImporting || transitionRef.current) return;
    // Parse and validate fully before touching the editor or browser library.
    let qpg: QpgDocument;
    try {
      if (file.size > 32 * 1024 * 1024) throw new Error("Qalam Page فائل 32 MB سے بڑی نہیں ہو سکتی۔");
      qpg = deserializeQpg(await file.text());
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "یہ Qalam Page فائل خراب ہے۔ موجودہ دستاویز محفوظ ہے۔");
      return;
    }
    const library = libraryRef.current;
    if (!library) {
      setUploadError("دستاویزات کا ذخیرہ دستیاب نہیں۔ موجودہ دستاویز محفوظ ہے۔");
      return;
    }
    setIsImporting(true);
    try {
      const opened = await transitionDocument(async () => {
        const record = await library.createDocument({
          title: qpg.title,
          content: qpg.content,
          documentSettings: qpg.documentSettings,
          ...(qpg.masterPages ? { masterPages: qpg.masterPages } : {}),
          ...(qpg.masterStories ? { masterStories: qpg.masterStories } : {}),
          ...(qpg.pageOverrides ? { pageOverrides: qpg.pageOverrides } : {}),
        });
        writeStoredFrames(record.id, qpg.frames);
        writeStoredMinimumPages(record.id, qpg.minimumPages);
        if (JSON.stringify(readStoredFrames(record.id)) !== JSON.stringify(qpg.frames) ||
          readStoredMinimumPages(record.id) !== qpg.minimumPages) throw new Error("فائل کی اشیا محفوظ نہیں ہو سکیں۔");
        writeStoredQpgLayout(record.id, { columns: qpg.columns, viewMode: qpg.viewMode });
        sessionColumns.current.set(record.id, {count:qpg.columns.count,gutter:qpg.columns.gutterMm});
        applyRecordToEditor(record, {minimumPages:qpg.minimumPages});
        setLibraryOpen(false);
        void refreshLibraryList(library);
      });
      if (!opened) setUploadError("فائل نہیں کھل سکی۔ موجودہ دستاویز محفوظ ہے۔");
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "فائل نہیں کھل سکی۔");
    } finally { setIsImporting(false); }
  };

  const currentQpgSnapshot = (title: string): QpgDocument => {
    if (!editor || !activeDocumentIdRef.current) throw new Error("کوئی دستاویز کھلی نہیں ہے۔");
    const hasMaster =
      hasAnyMasterPageData(masterPagesRef.current) ||
      hasAnyMasterStories(masterStoriesRef.current) ||
      hasAnyPageOverrides(pageOverridesRef.current);
    return {
      title: title.replace(/\.qpg$/i,"").trim() || documentTitleRef.current,
      content: editor.getJSON() as DocNode,
      documentSettings: documentSettingsRef.current,
      frames: framesRef.current,
      minimumPages: minimumPagesRef.current,
      columns: {count: columnCount, gutterMm: columnGutterMm},
      viewMode,
      ...(hasMaster
        ? {
            masterPages: masterPagesRef.current,
            masterStories: masterStoriesRef.current,
            pageOverrides: pageOverridesRef.current,
          }
        : {}),
    };
  };

  // v1 file import (Option A, per Sajjad's 2026-08-08 decision): both .txt
  // and .docx come in as PLAIN TEXT only — extractTextFromFile() uses
  // mammoth.extractRawText() for .docx, which does not preserve headings/
  // bold/lists/layout. A formatting-preserving import (mammoth.convertToHtml
  // + TipTap's generateJSON) is a separate, later "Option B" spike, not part
  // of this change. Reuses the exact same validateFile/extractTextFromFile
  // Document Cleaner already uses, and the newly-shared plainTextToDocNode.
  const handleUploadFile = async (file: File) => {
    setUploadError(null);
    setInpageError(null);
    setDocxImportNotice(false);

    const validation = validateFile(file);
    if (!validation.valid) {
      setUploadError(validation.errorCode === "unsupported" ? "Only .inp, .txt and .docx files are supported." : validation.error || "فائل ناکام ہو گئی / File validation failed.");
      return;
    }

    // Pre-import warning (added 2026-08-08, per Sajjad's requirement that the
    // formatting-loss warning appear BEFORE import, not only after): a .docx
    // file always loses its original formatting on import in v1 (Option A —
    // plain text only), so this needs saying before the user commits to it,
    // not just as an after-the-fact notice.
    if (file.name.toLowerCase().endsWith(".docx")) {
      const proceedWithDocx = window.confirm(
        "یہ .docx فائل صرف خام متن کے طور پر درآمد ہوگی — عنوانات (headings)، بولڈ، فہرستیں (lists) اور صفحہ بندی محفوظ نہیں رہیں گی۔ جاری رکھیں؟\n\nThis .docx file will be imported as plain text only — headings, bold, lists, and layout will NOT be preserved. Continue?"
      );
      if (!proceedWithDocx) return;
    }

    if (editor && !editor.isEmpty) {
      const confirmed = window.confirm(
        "موجودہ متن کو اپلوڈ شدہ فائل سے تبدیل کر دیا جائے گا۔ جاری رکھیں؟ / This will replace the current content in the editor. Continue?"
      );
      if (!confirmed) return;
    }

    setIsImporting(true);
    try {
      const rawText = await extractTextFromFile(file);
      const isDocxFile = file.name.toLowerCase().endsWith(".docx");
      // DOCX-only fix (2026-08-08): collapse mammoth's artificial "\n\n"
      // paragraph separators (and its trailing end-of-document artifact)
      // before this reaches plainTextToDocNode (unchanged) — see
      // normalizeDocxParagraphBreaks' own comment for the full empirical
      // basis. .txt files skip this entirely; their blank lines and
      // trailing newline (if any) are already meaningful as typed.
      const text = isDocxFile ? normalizeDocxParagraphBreaks(rawText) : rawText;
      const docNode = plainTextToDocNodeWithDir(text, dir);
      if (editor) setEditorContent(editor, docNode, "user");

      // Same full-state reset as New Document — the previous document's
      // preview/audit/save state no longer describes what's in the editor.
      setSaveStatus("idle");
      setPreview(null);
      setAlreadyClean(false);
      setAuditReport(null);
      hasAuditReportRef.current = false;
      setIsAuditStale(false);

      if (isDocxFile) {
        setDocxImportNotice(true);
      }
    } catch (err) {
      console.error("Failed to import file:", err);
      setUploadError("فائل درآمد کرنے میں خرابی ہوئی / Failed to import file.");
    } finally {
      setIsImporting(false);
    }
  };


  // Mode change: never present a preview generated under a different language.
  // Direction is not tied to this mode; the ruler follows the document.
  useEffect(() => {
    setPreview(null);
    setAlreadyClean(false);
    setLastResolved(null);
  }, [processingLanguage]);

  const [canFormatTable, setCanFormatTable] = useState(false);
  const [inTableSelection, setInTableSelection] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      const { $from } = editor.state.selection;
      const nodes = [];
      for (let depth = 1; depth <= $from.depth; depth += 1) {
        const node = $from.node(depth);
        nodes.push({ typeName: node.type.name, directionMode: node.attrs.directionMode, dir: node.attrs.dir });
      }
      setDir(rulerDirectionAtSelection(nodes));
      setCanFormatTable(hasTableForFormat(editor));
      setInTableSelection(editor.isActive("table"));
    };
    sync();
    editor.on("selectionUpdate", sync);
    editor.on("transaction", sync);
    return () => {
      editor.off("selectionUpdate", sync);
      editor.off("transaction", sync);
    };
  }, [editor]);

  const languageWas = useRef<string | null>(null);
  const urduDirPending = useRef(false);
  useEffect(() => {
    const previous = languageWas.current;
    languageWas.current = uiLanguage;
    if (previous !== null && previous !== uiLanguage && uiLanguage === "ur") urduDirPending.current = true;
    if (!urduDirPending.current || !editor) return;
    urduDirPending.current = false;
    setDir("rtl");
    applyParagraphDirection(editor, "rtl");
  }, [uiLanguage, editor]);

  /** Write normalized TipTap JSON into the live editor (with undo history). */
  const applyNormalizedDocument = (normalized: DocNode): boolean => {
    if (!editor) return false;
    try {
      const { state, view } = editor;
      const normalizedDoc = state.schema.nodeFromJSON(normalized);
      if (normalizedDoc.type.name !== state.doc.type.name) {
        console.error("Invalid doc type during normalization application");
        return false;
      }
      const tr = state.tr.replaceWith(0, state.doc.content.size, normalizedDoc.content);
      tr.setMeta("addToHistory", true);
      view.dispatch(tr);
      return true;
    } catch (err) {
      console.error("Failed to apply standardization transaction:", err);
      try {
        setEditorContent(editor, normalized, "user");
        return true;
      } catch (err2) {
        console.error("Fallback setContent also failed:", err2);
        return false;
      }
    }
  };

  const handleStandardizeClick = () => {
    setExampleJustLoaded(false);
    if (!editor) return;
    try {
      const defaultWriting = getActiveDefaultMasterWritingFrame(
        masterPagesRef.current,
        documentSettingsRef.current.page.doubleSided === true,
      );
      if (defaultWriting) {
        const frameId = defaultWriting.frame.id;
        const beforePlain = getMasterBoxStoryText(masterStoriesRef.current, frameId);
        const currentJson = plainTextToDocNodeWithDir(beforePlain, dir);
        const result = normalizeDocumentNodes(currentJson, processingLanguage);
        setLastResolved(result.report.resolvedLanguage);
        trackEvent("tool_process", {
          tool: "document_studio",
          mode: processingLanguage,
          resolved_mode: result.report.resolvedLanguage,
          success: true,
        });
        if (!result.changed) {
          setAlreadyClean(true);
          setPreview(null);
          return;
        }
        const normalizedPlain = extractPlainText(result.document, dir);
        const prevSel = masterStorySelectionByFrameRef.current[frameId] ?? { start: 0, end: 0 };
        if (
          historyCoordinatorRef.current.recordMasterStoryEdit(
            frameId,
            {
              fullText: beforePlain,
              paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
              start: prevSel.start,
              end: prevSel.end,
            },
            undefined,
            () => closeStoryHistoryGroupRef.current(),
          )
        ) {
          setObjectHistoryVersion((v) => v + 1);
        }
        const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, normalizedPlain, dir);
        masterStoriesRef.current = nextStories;
        setMasterStories(nextStories);
        scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
        trackEvent("preview_confirm", {
          tool: "document_studio",
          mode: processingLanguage,
          success: true,
        });
        setAlreadyClean(false);
        setPreview({
          document: result.document,
          report: result.report,
          beforePlain,
        });
        return;
      }

      const currentJson = editor.getJSON() as DocNode;
      const beforePlain = extractPlainText(currentJson, dir === "ltr" ? "ltr" : "rtl");
      const result = normalizeDocumentNodes(currentJson, processingLanguage);
      setLastResolved(result.report.resolvedLanguage);
      trackEvent("tool_process", {
        tool: "document_studio",
        mode: processingLanguage,
        resolved_mode: result.report.resolvedLanguage,
        success: true,
      });
      // Do not force a single editor dir from document-level resolve.

      if (!result.changed) {
        setAlreadyClean(true);
        setPreview(null);
        requestAnimationFrame(() => {
          standardizeButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
        return;
      }

      // Apply into TipTap immediately so the editor shows normalized text
      // (preview/confirm alone left the editor looking "unchanged").
      const applied = applyNormalizedDocument(result.document);
      if (applied) {
        trackEvent("preview_confirm", {
          tool: "document_studio",
          mode: processingLanguage,
          success: true,
        });
      }
      setAlreadyClean(false);
      setPreview({
        document: result.document,
        report: result.report,
        beforePlain,
      });
      requestAnimationFrame(() => {
        standardizeButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    } catch (err) {
      console.error("Standardize failed:", err);
      setAlreadyClean(false);
      setPreview(null);
    }
  };

  const handleConfirmStandardize = () => {
    // Changes are applied on Standardize; Confirm only dismisses the summary.
    if (!preview) return;
    trackEvent("preview_confirm", { tool: "document_studio", mode: processingLanguage, success: true });
    setPreview(null);
  };

  const handleCancelStandardize = () => {
    trackEvent("preview_cancel", { tool: "document_studio", mode: processingLanguage });
    setPreview(null);
  };

  const handleRunAudit = () => {
    if (!editor) return;
    const json = buildEffectiveAnalysisDoc(editor.getJSON() as DocNode);
    const context = createDocumentAnalysisContext(json, processingLanguage);
    const report = buildDocumentAuditReport(json, context, processingLanguage);
    setAuditReport(report);
    hasAuditReportRef.current = true;
    setIsAuditStale(false);
    setRightPanel("quality");
  };

  // Phase 1 Professional Usability (2026-08-09) — Find & Replace.
  // Supports both the active Default Master Writing Frame shared Story and
  // the legacy/imported TipTap story seamlessly.
  const findAllMasterStoryRanges = (text: string, query: string): Array<{ from: number; to: number }> => {
    if (!query) return [];
    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const matches: Array<{ from: number; to: number }> = [];
    let pos = 0;
    while (pos <= lowerText.length - lowerQuery.length) {
      const idx = lowerText.indexOf(lowerQuery, pos);
      if (idx === -1) break;
      matches.push({ from: idx, to: idx + query.length });
      pos = idx + Math.max(1, query.length);
    }
    return matches;
  };

  const currentMatches = activeDefaultMasterWriting
    ? findAllMasterStoryRanges(getMasterBoxStoryText(masterStories, activeDefaultMasterWriting.frame.id), findQuery)
    : editor
      ? findAllRangesInEditor(editor, findQuery)
      : [];

  const handleFindQueryChange = (value: string) => {
    setFindQuery(value);
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const matches = findAllMasterStoryRanges(
        getMasterBoxStoryText(masterStoriesRef.current, defaultWriting.frame.id),
        value,
      );
      setCurrentMatchIndex(matches.length > 0 ? 0 : -1);
      if (matches.length > 0) {
        requestMasterStorySelection(defaultWriting.frame.id, matches[0].from, matches[0].to);
      }
      return;
    }
    setCurrentMatchIndex(value ? 0 : -1);
    if (editor && value) {
      const matches = findAllRangesInEditor(editor, value);
      if (matches.length > 0) {
        editor.chain().setTextSelection(matches[0]).scrollIntoView().run();
      }
    }
  };

  const handleFindNext = () => {
    if (currentMatches.length === 0) return;
    const nextIndex = (currentMatchIndex + 1) % currentMatches.length;
    setCurrentMatchIndex(nextIndex);
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      requestMasterStorySelection(defaultWriting.frame.id, currentMatches[nextIndex].from, currentMatches[nextIndex].to);
      return;
    }
    if (!editor) return;
    editor.chain().focus().setTextSelection(currentMatches[nextIndex]).scrollIntoView().run();
  };

  const handleFindPrevious = () => {
    if (currentMatches.length === 0) return;
    const prevIndex = (currentMatchIndex - 1 + currentMatches.length) % currentMatches.length;
    setCurrentMatchIndex(prevIndex);
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      requestMasterStorySelection(defaultWriting.frame.id, currentMatches[prevIndex].from, currentMatches[prevIndex].to);
      return;
    }
    if (!editor) return;
    editor.chain().focus().setTextSelection(currentMatches[prevIndex]).scrollIntoView().run();
  };

  // Replaces only the CURRENT match — undoable via Master Story history or TipTap History.
  const handleReplaceCurrent = () => {
    if (currentMatches.length === 0 || currentMatchIndex < 0) return;
    const range = currentMatches[currentMatchIndex];
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const frameId = defaultWriting.frame.id;
      const liveText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
      if (
        historyCoordinatorRef.current.recordMasterStoryEdit(
          frameId,
          {
            fullText: liveText,
            paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
            start: range.from,
            end: range.to,
          },
          undefined,
          () => closeStoryHistoryGroupRef.current(),
        )
      ) {
        setObjectHistoryVersion((v) => v + 1);
      }
      const nextText = liveText.slice(0, range.from) + replaceQuery + liveText.slice(range.to);
      const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, nextText, dir);
      masterStoriesRef.current = nextStories;
      setMasterStories(nextStories);
      scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
      const refreshed = findAllMasterStoryRanges(nextText, findQuery);
      const nextIdx = refreshed.length > 0 ? Math.min(currentMatchIndex, refreshed.length - 1) : -1;
      setCurrentMatchIndex(nextIdx);
      if (nextIdx >= 0) {
        requestMasterStorySelection(frameId, refreshed[nextIdx].from, refreshed[nextIdx].to);
      } else {
        requestMasterStorySelection(frameId, range.from + replaceQuery.length, range.from + replaceQuery.length);
      }
      return;
    }
    if (!editor) return;
    // Get source marks from the node at this position.
    const node = editor.state.doc.nodeAt(range.from);
    const marks = node?.isText ? [...node.marks] : [];
    const { tr, schema } = editor.state;
    const textNode = replaceQuery ? schema.text(replaceQuery, marks) : null;
    tr.replaceWith(range.from, range.to, textNode ? [textNode] : []);
    editor.view.dispatch(tr);
    const refreshed = findAllRangesInEditor(editor, findQuery);
    setCurrentMatchIndex(refreshed.length > 0 ? Math.min(currentMatchIndex, refreshed.length - 1) : -1);
  };

  // Batch 16D — Replace All: terminates even when replacement contains the
  // search query, by collecting ALL original matches ONCE (descending by
  // position) and applying them in one atomic edit / undo step.
  const handleReplaceAll = () => {
    if (!findQuery) return;
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const frameId = defaultWriting.frame.id;
      const liveText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
      const matches = findAllMasterStoryRanges(liveText, findQuery);
      if (!matches.length) return;
      if (
        historyCoordinatorRef.current.recordMasterStoryEdit(
          frameId,
          {
            fullText: liveText,
            paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
            start: matches[0].from,
            end: matches[0].to,
          },
          undefined,
          () => closeStoryHistoryGroupRef.current(),
        )
      ) {
        setObjectHistoryVersion((v) => v + 1);
      }
      let nextText = liveText;
      for (let i = matches.length - 1; i >= 0; i -= 1) {
        nextText = nextText.slice(0, matches[i].from) + replaceQuery + nextText.slice(matches[i].to);
      }
      const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, nextText, dir);
      masterStoriesRef.current = nextStories;
      setMasterStories(nextStories);
      scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
      setCurrentMatchIndex(-1);
      requestMasterStorySelection(frameId, 0, 0);
      return;
    }
    if (!editor) return;
    replaceAll(editor, findQuery, replaceQuery);
    setCurrentMatchIndex(-1);
  };

  const handleCloseFindReplace = () => {
    setFindOpen(false);
    setFindQuery("");
    setReplaceQuery("");
    setCurrentMatchIndex(-1);
  };

  // Phase 1 Professional Usability (2026-08-09) — Document Outline
  // navigation. Moves the cursor to the clicked heading via TipTap's own
  // setTextSelection + scrollIntoView commands — a real, native cursor
  // move, not a custom scroll implementation.
  // Publishing Preset Foundation — Phase 1 (2026-08-09). Persists the
  // choice only — no export or editor-formatting side effect yet.
  const handlePresetChange = (id: PresetId) => {
    setSelectedPresetId(id);
    saveSelectedPresetId(id);
    setDocumentSettings((prev) => {
      const next = applyPresetToSettings(prev, id);
      saveDocumentSettings(next);
      return next;
    });
    saveSelectedPresetId(id);
  };

  const handleOutlineNavigate = (blockIndex: number) => {
    if (!editor) return;
    const pos = findBlockStartPosition(editor, blockIndex);
    if (pos !== null) {
      editor.chain().focus().setTextSelection(pos).scrollIntoView().run();
    }
  };

  // User-defined Terminology Glossary MVP (2026-08-09) — thin wrappers
  // around the pure functions in glossary.ts. All persistence happens
  // via the useEffect above (triggered by the `glossary` state change),
  // not here directly, keeping these handlers simple.
  const handleGlossaryAdd = (incorrectTerm: string, correctTerm: string, note: string): string | null => {
    const { entries, error } = addGlossaryEntry(glossary, incorrectTerm, correctTerm, note || undefined);
    if (!error) setGlossary(entries);
    return error;
  };

  const handleGlossaryUpdate = (id: string, incorrectTerm: string, correctTerm: string, note: string): string | null => {
    const { entries, error } = updateGlossaryEntry(glossary, id, incorrectTerm, correctTerm, note || undefined);
    if (!error) setGlossary(entries);
    return error;
  };

  const handleGlossaryDelete = (id: string) => {
    setGlossary((prev) => removeGlossaryEntry(prev, id));
  };

  const handleGlossaryExport = () => {
    const json = exportGlossaryToJson(glossary);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qalam-glossary.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleGlossaryImport = (jsonText: string): string | null => {
    const { entries, error } = importGlossaryFromJson(jsonText);
    if (error) return error;
    // Imported entries are MERGED with the existing glossary (via
    // addGlossaryEntry's own duplicate handling — an imported term that
    // already exists updates that entry rather than duplicating it),
    // rather than replacing the whole glossary outright.
    let merged = glossary;
    for (const entry of entries) {
      merged = addGlossaryEntry(merged, entry.incorrectTerm, entry.correctTerm, entry.note).entries;
    }
    setGlossary(merged);
    return null;
  };

  // Suggestion Review Workflow (2026-08-09) — Accept/Ignore only move a
  // suggestion between the pending/accepted/ignored lists; neither one
  // touches the editor's content. No text changes until "Apply Accepted"
  // is pressed, and even then only the specific accepted items are
  // applied (never a blind bulk find-replace).
  const handleAcceptSuggestion = (key: string) => {
    setReviewState((prev) => acceptSuggestion(prev, key));
  };

  const handleIgnoreSuggestion = (key: string) => {
    setReviewState((prev) => ignoreSuggestion(prev, key));
  };

  // Batch Actions — only ever affect PENDING items in the given
  // category; already-accepted/ignored items and other categories are
  // untouched. No global "Fix All".
  const handleAcceptCategory = (category: DocumentSuggestion["category"]) => {
    setReviewState((prev) => acceptCategory(prev, category));
  };

  const handleIgnoreCategory = (category: DocumentSuggestion["category"]) => {
    setReviewState((prev) => ignoreCategory(prev, category));
  };

  // Applies each currently-accepted suggestion as its own real,
  // targeted ProseMirror transaction (editor.chain()...insertContentAt),
  // not a raw string replace on the document — this is what makes it
  // automatically undoable via TipTap's built-in History extension
  // (part of StarterKit by default), satisfying "preserve undo safety"
  // without any extra plumbing. A suggestion whose original text can no
  // longer be found (stale — the user already changed that part of the
  // document some other way) is safely skipped, never force-applied.
  const handleApplyAccepted = () => {
    if (!editor) return;
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      const frameId = defaultWriting.frame.id;
      const beforeText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
      let nextText = beforeText;
      for (const suggestion of reviewState.accepted) {
        const idx = nextText.indexOf(suggestion.originalText);
        if (idx >= 0) {
          nextText = nextText.slice(0, idx) + suggestion.suggestedText + nextText.slice(idx + suggestion.originalText.length);
        }
      }
      if (nextText !== beforeText) {
        const prevSel = masterStorySelectionByFrameRef.current[frameId] ?? { start: 0, end: 0 };
        if (
          historyCoordinatorRef.current.recordMasterStoryEdit(
            frameId,
            {
              fullText: beforeText,
              paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
              start: prevSel.start,
              end: prevSel.end,
            },
            undefined,
            () => closeStoryHistoryGroupRef.current(),
          )
        ) {
          setObjectHistoryVersion((v) => v + 1);
        }
        const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, frameId, nextText, dir);
        masterStoriesRef.current = nextStories;
        setMasterStories(nextStories);
        scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
      }
      const finalJson = buildEffectiveAnalysisDoc(editor.getJSON() as DocNode);
      const finalContext = createDocumentAnalysisContext(finalJson, processingLanguage);
      setStats(buildDocumentStats(finalJson, finalContext));
      setHealth(buildDocumentHealthReport(finalJson, finalContext));
      setReviewState((prev) => refreshPendingSuggestions({ ...prev, accepted: [] }, generateDocumentSuggestions(finalJson, finalContext, glossaryRef.current)));
      return;
    }
    for (const suggestion of reviewState.accepted) {
      const range = findSuggestionRange(editor, suggestion.originalText);
      if (range) {
        editor.chain().focus().insertContentAt(range, suggestion.suggestedText).run();
      }
    }
    const finalJson = buildEffectiveAnalysisDoc(editor.getJSON() as DocNode);
    const finalContext = createDocumentAnalysisContext(finalJson, processingLanguage);
    setStats(buildDocumentStats(finalJson, finalContext));
    setHealth(buildDocumentHealthReport(finalJson, finalContext));
    setReviewState((prev) => refreshPendingSuggestions({ ...prev, accepted: [] }, generateDocumentSuggestions(finalJson, finalContext, glossaryRef.current)));
  };

  const handleCopy = async () => {
    if (!editor) return;
    try {
      await navigator.clipboard.writeText(getEffectiveDocumentPlainText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API fallback
    }
  };

  const handleDownload = () => {
    trackEvent("tool_download", { tool: "document_studio", export_format: "txt", mode: processingLanguage, success: true });
    if (!editor) return;
    void flushPendingMasterPersist();
    const text = getEffectiveDocumentPlainText();
    // A leading BOM (U+FEFF) makes apps that guess a text file's encoding —
    // Word chief among them — reliably detect UTF-8 instead of guessing.
    // Without it, Word's "open this .txt file directly" path could mis-detect
    // the encoding and mangle the invisible RTL isolation marks (U+200F)
    // used elsewhere in this file for correct bracket/digit ordering, even
    // though the exact same text pasted from the clipboard rendered fine
    // (clipboard content always carries unambiguous Unicode metadata).
    const BOM = "\uFEFF";
    const blob = new Blob([BOM + text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qalam-document.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Async — unlike handleDownload above — because buildDocxBlob is async
  // (docx's Packer.toBlob() genuinely is; see PHASE-3C-DOCX-SPEC.md §3).
  const handleDownloadDocx = async () => {
    trackEvent("tool_download", { tool: "document_studio", export_format: "docx", mode: processingLanguage, success: true });
    if (!editor) return;
    await flushPendingMasterPersist();
    try {
      const hasMaster = hasAnyMasterPageData(masterPagesRef.current) || hasAnyMasterStories(masterStoriesRef.current);
      const blob = await buildDocxBlob(
        editor.getJSON() as DocNode,
        dir,
        documentSettings,
        hasMaster ? { masterPages: masterPagesRef.current, masterStories: masterStoriesRef.current } : undefined,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "qalam-document.docx";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      console.error("Failed to generate .docx:", err);
    }
  };

  const handleRecoveryPrint = async () => {
    // Keep the guard across dialog close/reopen while fonts or native printing
    // are pending. afterprint signals completion, not that a PDF was saved.
    if (browserPrintPending.current) return;
    await flushPendingMasterPersist();
    browserPrintPending.current = true;
    const finished = () => { browserPrintPending.current = false; };
    window.addEventListener("afterprint", finished, { once: true });
    const printableFramesForBrowser = () => {
      if (!hasAnyMasterPageData(masterPagesRef.current) && !hasAnyMasterStories(masterStoriesRef.current)) {
        return framesRef.current;
      }
      return materializeDocumentFramesForPages({
        masterPages: masterPagesRef.current,
        masterStories: masterStoriesRef.current,
        pageOverrides: pageOverridesRef.current,
        normalFrames: framesRef.current,
        doubleSided: documentSettings.page.doubleSided === true,
        totalPages: Math.max(1, pageCount ?? minimumPagesRef.current),
        firstPageNumber: documentSettings.page.firstPageNumber,
        pageNumberStyle: documentSettings.page.pageNumberStyle,
        typographicPreferences: documentSettings.typography.preferences,
      });
    };
    try { await printDocumentStudioAsync(printableFramesForBrowser(), documentSettings.runAround); }
    catch (error) {
      window.removeEventListener("afterprint", finished);
      browserPrintPending.current = false;
      throw error;
    }
  };

  // v1 — visual/print quality only, no searchable text layer (see
  // docs/KNOWN-LIMITATIONS.md's "PDF Export" section for the full
  // investigation behind that decision). Sends structured DocNode JSON
  // to the server, not raw HTML — the server (app/api/export-pdf/route.ts)
  // builds the actual HTML and renders it, keeping the request small and
  // the server's own template in full control of what markup ever exists.
  const handleDownloadPdf = async () => {
    trackEvent("tool_download", { tool: "document_studio", export_format: "pdf", mode: processingLanguage, success: true });
    if (!editor || pdfExportInFlight.current) return;
    pdfExportInFlight.current = true;
    await flushPendingMasterPersist();
    setPdfError(null);
    setPdfRecoveryAvailable(false);
    setIsExportingPdf(true);
    try {
      const hasMaster =
        hasAnyMasterPageData(masterPagesRef.current) ||
        hasAnyMasterStories(masterStoriesRef.current) ||
        hasAnyPageOverrides(pageOverridesRef.current);
      const body = JSON.stringify({
        doc: normalizePdfDocument(editor.getJSON()),
        dir,
        settings: documentSettings,
        frames: framesRef.current,
        ...(hasMaster
          ? {
              masterPages: masterPagesRef.current,
              masterStories: masterStoriesRef.current,
              pageOverrides: pageOverridesRef.current,
            }
          : {}),
      });
      let response: Response;
      try {
        response = await fetch("/api/export-pdf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
      } catch {
        // Rejected fetch is a connection failure; validation above remains in
        // the outer error path. Never retry the server automatically.
        setPdfRecoveryAvailable(true);
        return;
      }

      if (!response.ok) {
        if (isRecoverablePdfStatus(response.status)) setPdfRecoveryAvailable(true);
        else setPdfError(await readPdfExportError(response));
        return;
      }

      let blob: Blob;
      try { blob = await response.blob(); }
      catch { setPdfRecoveryAvailable(true); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "qalam-document.pdf";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      console.error("Failed to generate PDF:", err);
      setPdfError(GENERIC_PDF_EXPORT_ERROR);
    } finally {
      pdfExportInFlight.current = false;
      setIsExportingPdf(false);
    }
  };

  useEffect(() => {
    const onContext = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("img.qalam-document-image")) {
        setImageMenu(null);
        return;
      }
      event.preventDefault();
      const img = target.closest("img");
      if (editor && img) {
        try {
          const pos = editor.view.posAtDOM(img, 0);
          editor.chain().setNodeSelection(pos).run();
        } catch {
          /* image not in the document view */
        }
      }
      setImageMenu({ x: event.clientX, y: event.clientY });
    };
    const onPointer = () => setImageMenu(null);
    window.addEventListener("contextmenu", onContext);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("contextmenu", onContext);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [editor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        const root = document.querySelector("[data-studio-root]");
        if (root?.contains(document.activeElement) && !document.activeElement?.closest('[role="dialog"]')) {
          e.preventDefault();
          if (activeDocumentIdRef.current) setQpgSaveAsOpen(true);
        }
        return;
      }
      if (e.key === "F11" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const root = document.querySelector("[data-studio-root]");
        const active = document.activeElement;
        const inStudio = Boolean(root && (!active || active === document.body || root.contains(active) || active.closest("[data-studio-dialog]")));
        if (inStudio && !noDocumentOpenRef.current && !editingMasterRef.current && !active?.closest('[role="dialog"],[role="alertdialog"]')) {
          e.preventDefault();
          e.stopPropagation();
          setDocumentPrefsOpen(true);
        }
        return;
      }
      if (e.key === "F11" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const root=document.querySelector("[data-studio-root]"),active=document.activeElement;if(root?.contains(active)||active?.closest("[data-studio-dialog]")){e.preventDefault();if(root?.querySelector(".ProseMirror")&&!active?.closest('[role="dialog"],[role="alertdialog"]'))setTypographicOpen(true);}return;
      }
      if (e.key === "F1") {
        e.preventDefault();
        setHelpOpen("about");
        return;
      }
      if (!isFindOpenShortcut(e)) return;
      e.preventDefault();
      setFindOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!editor || noDocumentOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const align = key === "l" ? "left" as const : key === "r" ? "right" as const : key === "c" ? "center" as const : key === "j" ? "justify" as const : key === "f" ? "justify-all" as const : null;
      if (!align) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      event.preventDefault();
      setAlign(editor, align);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editor,noDocumentOpen]);

  const commitDocumentTitle = () => {
    const next = sanitizeDocumentTitle(documentTitle) || defaultDocumentTitle(isUr);
    setDocumentTitle(next);
    documentTitleRef.current = next;
    setOpenDocuments(previous => previous.map(doc => doc.id === activeDocumentIdRef.current ? { ...doc, title: next } : doc));
    const library = libraryRef.current;
    const id = activeDocumentIdRef.current;
    if (library && id) {
      setPendingMetadataWrites(count=>count+1);
      void sessionWrites.current.write(() => library.renameDocument(id, next)).then(() => refreshLibraryList(library)).catch((err) => {
        console.error("Failed to save title:", err);
        setSaveStatus("error");
      }).finally(()=>setPendingMetadataWrites(count=>count-1));
    }
  };

  const setViewMode = (mode: DocumentViewMode) => {
    const scroller=editor?.view.dom.closest('[data-studio-scroller]'),paper=scroller?.querySelector(`[data-studio-page-paper="${visiblePage}"]`);
    if(viewMode==="pageless")setViewAnchor(previous=>({page:0,fraction:0,version:(previous?.version??0)+1}));
    else if(scroller&&paper){const v=scroller.getBoundingClientRect(),p=paper.getBoundingClientRect();setViewAnchor(previous=>({page:visiblePage,fraction:v.top>p.top?(v.top-p.top)/p.height:-1,version:(previous?.version??0)+1}));}
    setViewModeState(mode);
    saveDocumentViewMode(mode);
    if(canvasToolRef.current === "text")editor?.commands.focus(undefined,{scrollIntoView:false});
  };

  const setZoom = useCallback((next: DocumentZoom) => {
    zoomTouchedRef.current = true;
    setZoomState(next);
    saveDocumentZoom(next);
    if(editor && !noDocumentOpen && canvasToolRef.current === "text") editor.commands.focus();
  }, [editor,noDocumentOpen]);

  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      if(noDocumentOpen)return;
      const next=functionKeyZoom(event.key);
      if(next===null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)return;
      const target=event.target instanceof Element?event.target:null;
      if(!target?.closest("[data-studio-root],[data-studio-zoom-scope],[data-studio-text-menu],[data-studio-context-zoom],[data-menu-portaled][data-studio-menu-language]"))return;
      event.preventDefault();setZoom(next);
    };
    window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);
  }, [setZoom,noDocumentOpen]);

  useEffect(() => {
    if (zoomTouchedRef.current || typeof window === "undefined") return;
    const next = openingDocumentZoom(window.innerWidth);
    if (next !== 100) setZoomState(next);
  }, []);

  useEffect(() => {
    if (!editor) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        try {
          if (canvasToolRef.current === "text") placeStoryCaretAtStart(editor);
          else editor.commands.blur();
        } catch {
          /* view not mounted yet */
        }
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [editor]);

  const toggleRuler = () => {
    setRulerVisibleState((visible) => {
      const next = !visible;
      saveRulerVisible(next);
      setDocumentSettings((current) => {
        const prefs = parseDocumentPreferences(current.preferences);
        return {
          ...current,
          preferences: {
            ...prefs,
            rulers: { ...prefs.rulers, visible: next },
          },
        };
      });
      return next;
    });
  };

  const setRulerUnit = (unit: RulerUnit) => {
    setRulerUnitState(unit);
    saveRulerUnit(unit);
    setDocumentSettings((current) => {
      const prefs = parseDocumentPreferences(current.preferences);
      return {
        ...current,
        preferences: {
          ...prefs,
          measurementUnits: {
            ...prefs.measurementUnits,
            general: unit === "in" ? "in" : "cm",
          },
        },
      };
    });
  };

  const applySettingsWithMasterSync = useCallback(
    (updater: (current: DocumentStudioSettings) => DocumentStudioSettings) => {
      const prevSettings = documentSettingsRef.current;
      const nextSettings = updater(prevSettings);
      documentSettingsRef.current = nextSettings;
      setDocumentSettings(nextSettings);
      const synced = syncMasterPagesWithPageSetup(
        masterPagesRef.current,
        prevSettings,
        nextSettings,
        dirRef.current,
      );
      if (synced.changed) {
        masterPagesRef.current = synced.masterPages;
        setMasterPages(synced.masterPages);
        let nextStories = masterStoriesRef.current;
        for (const pair of synced.migratedStoryPairs) {
          nextStories = migrateMasterBoxStoryId(nextStories, pair.from, pair.to);
        }
        if (nextStories !== masterStoriesRef.current) {
          masterStoriesRef.current = nextStories;
          setMasterStories(nextStories);
        }
        cancelPendingMasterPersist();
        const library = libraryRef.current;
        const id = activeDocumentIdRef.current;
        if (library && id) {
          void sessionWrites.current.write(() =>
            library.updateDocument(id, {
              masterPages: synced.masterPages,
              masterStories: nextStories,
              pageOverrides: pageOverridesRef.current,
            }),
          );
        }
      }
    },
    [cancelPendingMasterPersist],
  );

  const handlePhysicalMarginChange = (edge: PhysicalMarginEdge, mm: number) => {
    applySettingsWithMasterSync((current) => ({
      ...current,
      page: {
        ...current.page,
        margins: commitPhysicalMarginDrag(current.page.margins, dir, edge, mm),
      },
    }));
  };

  const promptLink = () => {
    if (!editor) return;
    const url = window.prompt("URL:");
    setLinkHref(editor, url);
  };

  const insertImageFile = async (file: File) => {
    const error = await validateDocumentImage(file);
    if (error) {
      setImageError(isUr
        ? (error === "oversized" ? "تصویر 25 ایم بی سے چھوٹی ہونی چاہیے۔" : "درست PNG، JPEG یا WebP تصویر منتخب کریں۔")
        : (error === "oversized" ? "Images must be smaller than 25 MB." : "Choose a valid PNG, JPEG, or WebP image."));
      return;
    }
    try {
      const compressed = await compressDocumentImage(file);
      const src = compressed.src;
      const imageBytes = imageDataUrlByteLength(src);
      if ((editor ? documentImagePayloadBytes(editor.getJSON()) : 0) + imageBytes > MAX_DOCUMENT_IMAGE_TOTAL_BYTES) {
        setImageError(isUr ? "اس دستاویز میں تصاویر کی 8 ایم بی حد پوری ہو چکی ہے۔" : "This document has reached its 8 MB image limit.");
        return;
      }
      const dimensions = { width: compressed.width, height: compressed.height };
      const width = Math.max(80, Math.min(480, dimensions.width));
      const height = Math.max(1, Math.round((dimensions.height / dimensions.width) * width));
      editor?.chain().focus().insertContent({
        type: "image",
        attrs: {
          src,
          alt: sanitizeImageMetadata(file.name),
          title: sanitizeImageMetadata(file.name),
          width,
          height,
          alignment: "center",
          wrapMode: "break",
        },
      }).run();
      // Block images are atoms: insert leaves a NodeSelection. Move into the
      // following paragraph so the next keystroke cannot replace the image.
      if (editor) placeCaretAfterAtom(editor);
      setImageError(null);
    } catch {
      setImageError(isUr ? "تصویر شامل نہیں ہو سکی۔" : "Image could not be inserted.");
    }
  };

  const onCanvasTool = (id: StudioToolId) => {
    if (id !== "text") pendingStartFocusRef.current = false;
    setCanvasTool(id);
    if (id === "select" && editor) {
      editor.commands.blur();
    }
  };

  const closeStoryHistoryGroup = () => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(closeHistory(editor.state.tr));
  };

  const changeFrames = (next: StudioFrame[], source?: "gesture" | "restore" | "sync", historyOptions?: ObjectHistoryGroupOptions) => {
    if (source !== "restore" && source !== "gesture" && source !== "sync") {
      if (historyCoordinatorRef.current.recordObjectChange(framesRef.current, next, closeStoryHistoryGroup, historyOptions)) {
        setObjectHistoryVersion((version) => version + 1);
      }
    }
    framesRef.current = next;
    setFrames(next);
    const id = activeDocumentIdRef.current;
    if (id) writeStoredFrames(id, next);
    if (Object.keys(pageOverridesRef.current.zOrderByPage).length > 0) {
      const pruned = prunePageOverrides(pageOverridesRef.current, masterPagesRef.current, next);
      if (pruned !== pageOverridesRef.current) {
        pageOverridesRef.current = pruned;
        setPageOverrides(pruned);
        persistMasterStateNow(masterPagesRef.current, masterStoriesRef.current, pruned);
      }
    }
  };

  const beginObjectFrameGesture = () => {
    if (historyCoordinatorRef.current.beginObjectGesture(framesRef.current, closeStoryHistoryGroup)) {
      setObjectHistoryVersion((version) => version + 1);
    }
  };

  const endObjectFrameGesture = () => {
    if (historyCoordinatorRef.current.endObjectGesture(framesRef.current, closeStoryHistoryGroup)) {
      setObjectHistoryVersion((version) => version + 1);
    }
  };

  const runEditHistory = (action: "undo" | "redo"): boolean => {
    if (noDocumentOpen || noDocumentOpenRef.current || !activeDocumentIdRef.current || transitionRef.current) return false;
    const adapters = {
      getStoryUndoDepth: () => (editor && !editor.isDestroyed ? undoDepth(editor.state) : 0),
      getStoryRedoDepth: () => (editor && !editor.isDestroyed ? redoDepth(editor.state) : 0),
      undoStory: () => {
        if (!editor || editor.isDestroyed) return false;
        storyHistoryApplyingRef.current = true;
        try {
          return pmUndo(editor.state, (tr) => {
            editor.view.dispatch(tr.setMeta(STORY_HISTORY_CHANGE, true));
          });
        } finally {
          storyHistoryApplyingRef.current = false;
        }
      },
      redoStory: () => {
        if (!editor || editor.isDestroyed) return false;
        storyHistoryApplyingRef.current = true;
        try {
          return pmRedo(editor.state, (tr) => {
            editor.view.dispatch(tr.setMeta(STORY_HISTORY_CHANGE, true));
          });
        } finally {
          storyHistoryApplyingRef.current = false;
        }
      },
      closeStoryHistoryGroup,
      getFrames: () => framesRef.current,
      getSelectedIds: () => selectedFrameIdsRef.current,
      restoreFrames: (nextFrames: StudioFrame[], nextSelection: string[] | null) => {
        changeFrames(nextFrames, "restore");
        if (nextSelection !== null) setSelectedFrameIds(nextSelection);
      },
      getFrameSnapshot: (frameId: string) => {
        const mounted = frameControlsRef.current.get(frameId);
        if (mounted) return mounted.getSnapshot();
        const frame = framesRef.current.find((f) => f.id === frameId);
        if (!frame) return null;
        return {
          text: frame.text,
          textAlign: frame.textAlign ?? null,
          paragraphAligns: frame.paragraphAligns ? [...frame.paragraphAligns] : undefined,
          start: frame.text.length,
          end: frame.text.length,
        };
      },
      applyFrameSnapshot: (frameId: string, snap: FrameAlignSnapshot) => {
        const mounted = frameControlsRef.current.get(frameId);
        if (mounted) {
          mounted.applySnapshot(snap);
          return;
        }
        changeFrames(framesRef.current.map((f) => {
          if (f.id !== frameId) return f;
          const next: StudioFrame = { ...f, text: snap.text };
          if (snap.textAlign) next.textAlign = snap.textAlign;
          else delete next.textAlign;
          if (snap.paragraphAligns) next.paragraphAligns = [...snap.paragraphAligns];
          else delete next.paragraphAligns;
          return next;
        }), "restore");
      },
      getMasterStorySnapshot: (masterFrameId: string): MasterStoryHistorySnapshot | null => {
        const fullText = getMasterBoxStoryText(masterStoriesRef.current, masterFrameId);
        const sel = masterStorySelectionByFrameRef.current[masterFrameId] ?? {
          start: fullText.length,
          end: fullText.length,
        };
        return {
          fullText,
          paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, masterFrameId),
          start: Math.max(0, Math.min(sel.start, fullText.length)),
          end: Math.max(0, Math.min(sel.end, fullText.length)),
        };
      },
      applyMasterStorySnapshot: (masterFrameId: string, snap: MasterStoryHistorySnapshot) => {
        const nextStories = restoreMasterBoxStoryState(
          masterStoriesRef.current,
          masterFrameId,
          snap.fullText,
          snap.paragraphAligns,
          dirRef.current,
        );
        masterStoriesRef.current = nextStories;
        setMasterStories(nextStories);
        scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
        requestMasterStorySelection(masterFrameId, snap.start, snap.end);
      },
    };
    const activeEl = typeof document !== "undefined" ? document.activeElement : null;
    const activeMasterHost = activeEl?.closest?.("[data-studio-master-overlay] [data-studio-master-frame-id]");
    const activeMasterId = activeMasterHost?.getAttribute("data-studio-master-frame-id") ?? null;
    const handled = activeMasterId
      ? historyCoordinatorRef.current[action === "undo" ? "undoMasterStory" : "redoMasterStory"](activeMasterId, adapters)
      : historyCoordinatorRef.current[action](adapters);
    if (handled) setObjectHistoryVersion((version) => version + 1);
    return handled;
  };

  const runEditHistoryRef = useRef(runEditHistory);
  runEditHistoryRef.current = runEditHistory;
  const closeStoryHistoryGroupRef = useRef(closeStoryHistoryGroup);
  closeStoryHistoryGroupRef.current = closeStoryHistoryGroup;

  const frameHistoryBridgeRef = useRef<StudioFrameHistoryBridge>({
    recordFrameEdit(frameId: string, before: FrameAlignSnapshot, options?: FrameRememberOptions) {
      if (historyCoordinatorRef.current.recordFrameEdit(frameId, before, options, () => closeStoryHistoryGroupRef.current())) {
        setObjectHistoryVersion((version) => version + 1);
      }
    },
    closeFrameGroup(frameId: string) {
      historyCoordinatorRef.current.getFrameHistory(frameId).closeGroup();
    },
    runHistoryCommand(action: "undo" | "redo") {
      return runEditHistoryRef.current(action);
    },
    registerFrameControl(frameId, control) {
      frameControlsRef.current.set(frameId, control);
      return () => {
        if (frameControlsRef.current.get(frameId) === control) frameControlsRef.current.delete(frameId);
      };
    },
  });

  const selectedPictureBox = frames.find((f) => selectedFrameIds.includes(f.id) && isPictureBox(f.kind));

  const openPictureChooser = (frameId?: string) => {
    const targetId = frameId ?? selectedPictureBox?.id;
    if (!targetId) return;
    setPictureTargetFrameId(targetId);
    pictureInputRef.current?.click();
  };

  const handlePictureFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const targetId = pictureTargetFrameId ?? selectedPictureBox?.id;
    if (!targetId) return;
    const targetFrame = frames.find((f) => f.id === targetId);
    if (!targetFrame) return;

    if (file.size <= 0 || file.size > PICTURE_SOURCE_HARD_CAP_BYTES) {
      setImageError(isUr ? "تصویر 25 ایم بی سے چھوٹی ہونی چاہیے۔" : "Images must be smaller than 25 MB.");
      return;
    }

    try {
      const compressed = await compressDocumentImage(file);
      const fit = fitPictureInBox(targetFrame.wMm, targetFrame.hMm, compressed.width, compressed.height);
      changeFrames(frames.map((f) => f.id === targetId ? {
        ...f,
        imageSrc: compressed.src,
        imageName: file.name,
        imageNaturalW: compressed.width,
        imageNaturalH: compressed.height,
        imageXMm: fit.x,
        imageYMm: fit.y,
        imageWMm: fit.w,
        imageHMm: fit.h,
      } : f));
      setImageError(null);
    } catch {
      setImageError(isUr ? "تصویر لوڈ کرنے میں خرابی ہوئی۔" : "Failed to load picture.");
    }
  };

  const persistMasterStateNow = useCallback((
    nextMasterPages: DocumentMasterPages,
    nextMasterStories: DocumentMasterStories,
    nextPageOverrides: DocumentPageOverrides,
  ) => {
    cancelPendingMasterPersist();
    const library = libraryRef.current;
    const id = activeDocumentIdRef.current;
    if (!library || !id) return;
    void sessionWrites.current.write(() =>
      library.updateDocument(id, {
        masterPages: nextMasterPages,
        masterStories: nextMasterStories,
        pageOverrides: nextPageOverrides,
      }),
    );
  }, [cancelPendingMasterPersist]);

  /**
   * Highest-Priority Phase 2 Invariant:
   * Whenever a Master Page mutation could drop the document's content-derived
   * page count below the user's originating physical page, latch a persistent
   * `preservedPageFloor` so that originating physical page remains accessible
   * without duplicating text or inserting fake page breaks.
   */
  const ensureOriginatingPageFloor = useCallback(
    (
      nextMasterPages: DocumentMasterPages,
      nextMasterStories: DocumentMasterStories,
      currentOverrides: DocumentPageOverrides,
    ): DocumentPageOverrides => {
      const originPage = masterEntryOriginPageRef.current;
      if (!originPage || originPage <= 1) return currentOverrides;
      const doubleSided = documentSettingsRef.current.page.doubleSided === true;
      const derived = computeDerivedMasterFlowPages({
        masterPages: nextMasterPages,
        masterStories: nextMasterStories,
        doubleSided,
      });
      const liveMainPages = Math.max(1, getQalamPaginationState(editor)?.pageCount ?? 1);
      const normalMaxPage = framesRef.current.reduce(
        (max, f) => (Number.isInteger(f.page) && f.page > max ? f.page : max),
        1,
      );
      const naturalPages = Math.max(minimumPagesRef.current, liveMainPages, normalMaxPage, derived);
      if (naturalPages >= originPage) return currentOverrides;
      const updated = setPreservedPageFloor(currentOverrides, originPage);
      if (updated !== currentOverrides) {
        pageOverridesRef.current = updated;
        setPageOverrides(updated);
      }
      return updated;
    },
    [editor],
  );

  const toggleMasterMode = useCallback(() => {
    void flushPendingMasterPersist();
    formattingSafety.current?.invalidate();
    setSelectedFrameIds([]);
    setSelectedMasterFrameIds([]);
    setSelectedMasterInstance(null);
    setMasterContextMenu(null);
    setObjectDialogTarget(null);
    setMasterActionNotice(null);
    setEditingMaster((prev) => {
      const next = !prev;
      if (next) {
        const originPage = Math.max(1, visiblePageRef.current);
        masterEntryOriginPageRef.current = originPage;
        if (documentSettingsRef.current.page.doubleSided === true && viewModeRef.current !== "facing") {
          setActiveMasterSide(resolveMasterEntrySideForPage(originPage, true));
        }
        if (editor?.isFocused) editor.commands.blur();
        setCanvasTool("select");
      } else {
        masterEntryOriginPageRef.current = null;
      }
      return next;
    });
  }, [editor, flushPendingMasterPersist]);

  const changeMasterFrames = useCallback((side: MasterPageSide, nextFrames: MasterFrame[]) => {
    const prev = masterPagesRef.current;
    const sanitized = nextFrames.map((f) => ({
      ...f,
      page: 1,
      // Enforce authoritative rule: Multi-Line Master boxes never store text inside Master definitions.
      text: f.kind === "text" && f.singleLine !== true ? "" : f.text,
    }));
    // Domain-level guard: never delete a Multi-Line Master Text Frame whose shared Story
    // still contains text anywhere in the document (InPage 2009 invariant).
    const guard = guardMasterFramesUpdate(prev, side, sanitized, masterStoriesRef.current);
    if (!guard.allowed) {
      setMasterDeleteWarning({ messageEn: guard.messageEn, messageUr: guard.messageUr });
      return;
    }
    const nextIds = new Set(sanitized.map((f) => f.id));
    const removedFrameIds = (prev[side]?.frames ?? [])
      .filter((f) => !nextIds.has(f.id))
      .map((f) => f.id);
    let next: DocumentMasterPages = {
      ...prev,
      mode: documentSettingsRef.current.page.doubleSided === true ? "double-sided" : "single",
      [side]: { frames: sanitized },
    };
    if (sanitized.length > 0) {
      next = restoreDeletedMasterSide(next, side);
    }
    const nextStories = removedFrameIds.length
      ? pruneMasterBoxStories(masterStoriesRef.current, removedFrameIds)
      : masterStoriesRef.current;
    masterPagesRef.current = next;
    setMasterPages(next);
    if (nextStories !== masterStoriesRef.current) {
      masterStoriesRef.current = nextStories;
      setMasterStories(nextStories);
    }
    if (removedFrameIds.length) {
      const removedSet = new Set(removedFrameIds);
      setSelectedMasterFrameIds((cur) => {
        const filtered = cur.filter((id) => !removedSet.has(id));
        return filtered.length === cur.length ? cur : filtered;
      });
    }
    const prunedOverrides = prunePageOverrides(pageOverridesRef.current, next, framesRef.current);
    const nextOverrides = ensureOriginatingPageFloor(next, nextStories, prunedOverrides);
    if (nextOverrides !== pageOverridesRef.current) {
      pageOverridesRef.current = nextOverrides;
      setPageOverrides(nextOverrides);
    }
    persistMasterStateNow(next, nextStories, nextOverrides);
  }, [ensureOriginatingPageFloor, persistMasterStateNow]);

  const changeMasterBoxStoryText = useCallback((masterFrameId: string, fullText: string) => {
    const nextStories = updateMasterBoxStoryText(masterStoriesRef.current, masterFrameId, fullText, dirRef.current);
    masterStoriesRef.current = nextStories;
    setMasterStories(nextStories);
    setMasterActionNotice(null);
    scheduleMasterPersist(masterPagesRef.current, nextStories, pageOverridesRef.current);
  }, [scheduleMasterPersist]);

  const changeMasterBoxStoryStyle = useCallback(
    (
      side: MasterPageSide,
      masterFrameId: string,
      pageStartParagraphIndex: number,
      patch: MasterFrameStylePatch,
    ) => {
      let nextMasterPages = masterPagesRef.current;
      let nextStories = masterStoriesRef.current;

      const hasFrameLevelStyle =
        patch.typography !== undefined ||
        "textColor" in patch ||
        patch.textAlign !== undefined;
      if (hasFrameLevelStyle) {
        const sideFrames = nextMasterPages[side]?.frames ?? [];
        const updatedFrames = sideFrames.map((frame) => {
          if (frame.id !== masterFrameId) return frame;
          const nextFrame: MasterFrame = { ...frame };
          if (patch.typography !== undefined) nextFrame.typography = { ...patch.typography };
          if ("textColor" in patch) {
            if (patch.textColor) nextFrame.textColor = patch.textColor;
            else delete nextFrame.textColor;
          }
          if (patch.textAlign !== undefined) {
            if (patch.textAlign) nextFrame.textAlign = patch.textAlign;
            else delete nextFrame.textAlign;
          }
          return nextFrame;
        });
        nextMasterPages = {
          ...nextMasterPages,
          [side]: { frames: updatedFrames },
        };
        masterPagesRef.current = nextMasterPages;
        setMasterPages(nextMasterPages);
      }

      if (patch.typography !== undefined || "textColor" in patch) {
        nextStories = updateMasterBoxStoryFormatting(
          nextStories,
          masterFrameId,
          {
            typography: patch.typography,
            textColor: patch.textColor,
            hasTextColor: "textColor" in patch,
          },
          dirRef.current,
        );
      }

      if (patch.paragraphAligns !== undefined) {
        nextStories = updateMasterBoxStoryParagraphAligns(
          nextStories,
          masterFrameId,
          pageStartParagraphIndex,
          patch.paragraphAligns,
          dirRef.current,
        );
      }

      if (nextStories !== masterStoriesRef.current) {
        masterStoriesRef.current = nextStories;
        setMasterStories(nextStories);
      }

      scheduleMasterPersist(nextMasterPages, nextStories, pageOverridesRef.current);
    },
    [scheduleMasterPersist],
  );

  const handleMasterStoryHistoryRecord = useCallback(
    (masterFrameId: string, before: MasterStoryHistorySnapshot, options?: FrameRememberOptions) => {
      if (
        historyCoordinatorRef.current.recordMasterStoryEdit(
          masterFrameId,
          before,
          options,
          () => closeStoryHistoryGroupRef.current(),
        )
      ) {
        setObjectHistoryVersion((v) => v + 1);
      }
    },
    [],
  );

  const handleMasterStoryHistoryCloseGroup = useCallback((masterFrameId: string) => {
    historyCoordinatorRef.current.closeMasterStoryGroup(masterFrameId);
  }, []);

  const handleMasterStoryBlur = useCallback(() => {
    void flushPendingMasterPersist();
  }, [flushPendingMasterPersist]);

  const handleMasterStorySelectionChange = useCallback((masterFrameId: string, start: number, end: number) => {
    masterStorySelectionByFrameRef.current[masterFrameId] = { start, end };
  }, []);

  const handleVisiblePageChange = useCallback(
    (nextPage: number) => {
      if (nextPage !== visiblePageRef.current) {
        void flushPendingMasterPersist();
      }
      setVisiblePage(nextPage);
    },
    [flushPendingMasterPersist],
  );

  const handleDeleteMasterSide = useCallback((side: MasterPageSide) => {
    const guard = guardMasterSideDeletion(masterPagesRef.current, side, masterStoriesRef.current);
    if (!guard.allowed) {
      setMasterDeleteWarning({ messageEn: guard.messageEn, messageUr: guard.messageUr });
      return;
    }
    const labelUr = side === "single" ? "ماسٹر صفحہ" : side === "left" ? "بایاں ماسٹر صفحہ" : "دایاں ماسٹر صفحہ";
    const labelEn = side === "single" ? "this Master Page" : side === "left" ? "the Left Master Page" : "the Right Master Page";
    if (typeof window !== "undefined") {
      const confirmed = window.confirm(
        isUrRef.current
          ? `کیا آپ واقعی ${labelUr} حذف کرنا چاہتے ہیں؟ اس کے Objects نارمل صفحات سے ہٹ جائیں گے، جبکہ نارمل صفحات کا اپنا متن محفوظ رہے گا۔`
          : `Delete ${labelEn}? Its Master objects will be removed from document pages while your normal page text remains safe.`,
      );
      if (!confirmed) return;
    }
    const { masterPages: nextMaster, removedFrameIds } = deleteMasterSide(masterPagesRef.current, side);
    const nextStories = pruneMasterBoxStories(masterStoriesRef.current, removedFrameIds);
    masterPagesRef.current = nextMaster;
    masterStoriesRef.current = nextStories;
    setMasterPages(nextMaster);
    setMasterStories(nextStories);
    setSelectedMasterFrameIds([]);
    const prunedOverrides = prunePageOverrides(pageOverridesRef.current, nextMaster, framesRef.current);
    const nextOverrides = ensureOriginatingPageFloor(nextMaster, nextStories, prunedOverrides);
    if (nextOverrides !== pageOverridesRef.current) {
      pageOverridesRef.current = nextOverrides;
      setPageOverrides(nextOverrides);
    }
    persistMasterStateNow(nextMaster, nextStories, nextOverrides);
  }, [ensureOriginatingPageFloor, persistMasterStateNow]);

  const changeMasterNumberScript = useCallback((script: PageNumberScript) => {
    const next: DocumentMasterPages = {
      ...masterPagesRef.current,
      defaultNumberScript: script,
    };
    masterPagesRef.current = next;
    setMasterPages(next);
    const prunedOverrides = prunePageOverrides(pageOverridesRef.current, next, framesRef.current);
    const nextOverrides = ensureOriginatingPageFloor(next, masterStoriesRef.current, prunedOverrides);
    if (nextOverrides !== pageOverridesRef.current) {
      pageOverridesRef.current = nextOverrides;
      setPageOverrides(nextOverrides);
    }
    persistMasterStateNow(next, masterStoriesRef.current, nextOverrides);
  }, [ensureOriginatingPageFloor, persistMasterStateNow]);

  const canMigrateLegacyHeaderFooter =
    hasLegacyHeaderFooterContent(documentSettings, documentTitle) &&
    !hasActiveMasterSingleLineContent(masterPages, documentSettings.page.doubleSided === true);

  const handleMigrateLegacyHeaderFooter = useCallback(() => {
    const migrated = migrateLegacyHeaderFooterToMasterPages(
      documentSettingsRef.current,
      dirRef.current,
      documentTitleRef.current,
    );
    const prev = masterPagesRef.current;
    const next: DocumentMasterPages = {
      ...prev,
      mode: migrated.mode,
      defaultNumberScript: migrated.defaultNumberScript,
      single: { frames: [...prev.single.frames, ...migrated.single.frames] },
      left: { frames: [...prev.left.frames, ...migrated.left.frames] },
      right: { frames: [...prev.right.frames, ...migrated.right.frames] },
    };
    masterPagesRef.current = next;
    setMasterPages(next);
    const prunedOverrides = prunePageOverrides(pageOverridesRef.current, next, framesRef.current);
    const nextOverrides = ensureOriginatingPageFloor(next, masterStoriesRef.current, prunedOverrides);
    if (nextOverrides !== pageOverridesRef.current) {
      pageOverridesRef.current = nextOverrides;
      setPageOverrides(nextOverrides);
    }
    persistMasterStateNow(next, masterStoriesRef.current, nextOverrides);
  }, [ensureOriginatingPageFloor, persistMasterStateNow]);

  const insertPageNumber = useCallback(() => {
    if (!editingMaster) return;
    const root = editor?.view.dom.closest<HTMLElement>("[data-studio-root]");
    if (root && hasEditableSingleLineFormattingFrame(root)) {
      if (insertIntoFormattingFrame(root, PAGE_NUMBER_TOKEN)) return;
    }
    // Fallback: if a single Single-Line Master box is selected on the active Master side, insert into it.
    if (selectedMasterFrameIds.length === 1) {
      const targetId = selectedMasterFrameIds[0];
      const sides: MasterPageSide[] = documentSettingsRef.current.page.doubleSided === true ? ["left", "right"] : ["single"];
      for (const side of sides) {
        const list = masterPagesRef.current[side].frames;
        const found = list.find((f) => f.id === targetId && isSingleLineMasterTextBox(f));
        if (found) {
          const inserted = insertPageNumberTokenInSingleLine(
            found.text,
            found.textRuns,
            Number.MAX_SAFE_INTEGER,
            Number.MAX_SAFE_INTEGER,
            PAGE_NUMBER_TOKEN,
            true,
          );
          changeMasterFrames(
            side,
            list.map((f) =>
              f.id === targetId
                ? {
                    ...f,
                    text: inserted.text,
                    ...(inserted.textRuns ? { textRuns: inserted.textRuns } : {}),
                  }
                : f,
            ),
          );
          return;
        }
      }
    }
  }, [changeMasterFrames, editingMaster, editor, selectedMasterFrameIds]);

  const commitPageOverrides = useCallback(
    (next: DocumentPageOverrides) => {
      pageOverridesRef.current = next;
      setPageOverrides(next);
      persistMasterStateNow(masterPagesRef.current, masterStoriesRef.current, next);
    },
    [persistMasterStateNow],
  );

  const handleSelectMasterInstance = useCallback((sel: SelectedMasterInstance | null) => {
    setSelectedMasterInstance(sel);
    if (sel) setSelectedFrameIds([]);
  }, []);

  const handleUnlockMasterOnPage = useCallback(
    (page: number, masterFrameId: string) => {
      commitPageOverrides(unlockMasterObjectOnPage(pageOverridesRef.current, page, masterFrameId));
    },
    [commitPageOverrides],
  );

  const handleLockMasterOnPage = useCallback(
    (page: number, masterFrameId: string) => {
      const current = pageOverridesRef.current;
      const existing = current.byPage[page]?.[masterFrameId];
      if (!existing) return;
      const { unlocked: _drop, ...rest } = existing;
      const nextPageMap = { ...(current.byPage[page] ?? {}) };
      if (Object.keys(rest).length === 0) delete nextPageMap[masterFrameId];
      else nextPageMap[masterFrameId] = rest;
      const nextByPage = { ...current.byPage };
      if (Object.keys(nextPageMap).length === 0) delete nextByPage[page];
      else nextByPage[page] = nextPageMap;
      commitPageOverrides({ ...current, byPage: nextByPage });
    },
    [commitPageOverrides],
  );

  const handleUpdateMasterOverrideOnPage = useCallback(
    (
      page: number,
      masterFrameId: string,
      patch: Pick<MasterInstanceOverride, "xMm" | "yMm" | "wMm" | "hMm">,
    ) => {
      commitPageOverrides(updateMasterObjectOverrideOnPage(pageOverridesRef.current, page, masterFrameId, patch));
    },
    [commitPageOverrides],
  );

  const handleDeleteMasterOnPage = useCallback(
    (page: number, masterFrameId: string) => {
      commitPageOverrides(deleteMasterObjectOnPage(pageOverridesRef.current, page, masterFrameId));
      setSelectedMasterInstance((cur) =>
        cur && cur.page === page && cur.masterFrameId === masterFrameId ? null : cur,
      );
    },
    [commitPageOverrides],
  );

  const handleRestoreMasterOnPage = useCallback(
    (page: number, masterFrameId: string) => {
      commitPageOverrides(restoreMasterObjectOnPage(pageOverridesRef.current, page, masterFrameId));
    },
    [commitPageOverrides],
  );

  const handleRestorePageOverrides = useCallback(
    (page: number) => {
      commitPageOverrides(restoreAllMasterObjectsOnPage(pageOverridesRef.current, page));
    },
    [commitPageOverrides],
  );

  const handleRestorePageZOrder = useCallback(
    (page: number) => {
      commitPageOverrides(restorePageZOrder(pageOverridesRef.current, page));
    },
    [commitPageOverrides],
  );

  const handleArrangeStackItem = useCallback(
    (page: number, target: PageStackItemRef, action: PageStackArrangeAction) => {
      const doubleSided = documentSettingsRef.current.page.doubleSided === true;
      const currentStack = resolvePageRenderStack({
        page,
        doubleSided,
        masterPages: masterPagesRef.current,
        normalFrames: framesRef.current,
        overrides: pageOverridesRef.current,
      });
      const next = arrangePageStackItem(
        pageOverridesRef.current,
        page,
        currentStack.map((item) => item.ref),
        target,
        action,
      );
      commitPageOverrides(next);
    },
    [commitPageOverrides],
  );

  const handleArrangeActiveSelection = useCallback(
    (action: PageStackArrangeAction) => {
      const selMaster = selectedMasterInstanceRef.current;
      if (selMaster) {
        handleArrangeStackItem(selMaster.page, { source: "master", masterFrameId: selMaster.masterFrameId }, action);
        return;
      }
      if (selectedFrameIdsRef.current.length === 1) {
        const normal = framesRef.current.find((f) => f.id === selectedFrameIdsRef.current[0]);
        if (normal) {
          handleArrangeStackItem(normal.page, { source: "normal", frameId: normal.id }, action);
        }
      }
    },
    [handleArrangeStackItem],
  );

  const handleToggleLockSelected = useCallback(() => {
    const selMaster = selectedMasterInstanceRef.current;
    if (selMaster) {
      const isUnlocked = pageOverridesRef.current.byPage[selMaster.page]?.[selMaster.masterFrameId]?.unlocked === true;
      if (isUnlocked) handleLockMasterOnPage(selMaster.page, selMaster.masterFrameId);
      else handleUnlockMasterOnPage(selMaster.page, selMaster.masterFrameId);
      return;
    }
    if (selectedFrameIdsRef.current.length > 0) {
      const ids = new Set(selectedFrameIdsRef.current);
      const anyUnlocked = framesRef.current.some((f) => ids.has(f.id) && !f.locked);
      changeFrames(framesRef.current.map((f) => (ids.has(f.id) ? { ...f, locked: anyUnlocked } : f)));
    }
  }, [changeFrames, handleLockMasterOnPage, handleUnlockMasterOnPage]);

  useEffect(() => {
    if (editingMaster) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("textarea, input, [contenteditable='true']")) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "u") {
        if (selectedMasterInstanceRef.current || selectedFrameIdsRef.current.length > 0) {
          event.preventDefault();
          handleToggleLockSelected();
        }
        return;
      }
      const sel = selectedMasterInstanceRef.current;
      if (!sel) return;
      if (event.key === "Escape") {
        setSelectedMasterInstance(null);
        return;
      }
      if (canvasToolRef.current === "select" && (event.key === "Delete" || event.key === "Backspace")) {
        const isUnlocked = pageOverridesRef.current.byPage[sel.page]?.[sel.masterFrameId]?.unlocked === true;
        if (!isUnlocked) return;
        event.preventDefault();
        handleDeleteMasterOnPage(sel.page, sel.masterFrameId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingMaster, handleDeleteMasterOnPage, handleToggleLockSelected]);

  const handleMasterContextAction = useCallback(
    (action: MasterContextActionId, page: number, masterFrameId: string) => {
      if (action === "unlock") handleUnlockMasterOnPage(page, masterFrameId);
      else if (action === "lock") handleLockMasterOnPage(page, masterFrameId);
      else if (action === "delete-on-page") handleDeleteMasterOnPage(page, masterFrameId);
      else if (action === "restore-object") handleRestoreMasterOnPage(page, masterFrameId);
      else if (action === "restore-page-stack") handleRestorePageZOrder(page);
      else handleArrangeStackItem(page, { source: "master", masterFrameId }, action);
    },
    [
      handleArrangeStackItem,
      handleDeleteMasterOnPage,
      handleLockMasterOnPage,
      handleRestoreMasterOnPage,
      handleRestorePageZOrder,
      handleUnlockMasterOnPage,
    ],
  );

  const derivedMasterFlowPages = computeDerivedMasterFlowPages({
    masterPages,
    masterStories,
    doubleSided: documentSettings.page.doubleSided === true,
    pageOverrides,
  });

  const insertPageBreak = () => {
    if (!editor) return;
    insertDocumentBreak(editor, { type: "pageBreak" });
  };

  const insertSectionBreak = (type: "nextPage" | "continuous") => {
    if (!editor) return;
    insertDocumentBreak(editor, { type: "sectionBreak", attrs: { type } });
  };

  const hasUnsavedChanges = !noDocumentOpen && (pendingMetadataWrites > 0 || pendingMasterPersistRef.current !== null || saveStatus === "saving" || saveStatus === "error" || (editingTitle && documentTitle !== documentTitleRef.current) || (storageDurability === "memory" && (!isEditorEmpty || hasAnyMasterStories(masterStories))));
  const exitToHome = async () => {
    if (await transitionDocument(async()=>{router.push("/");})) setExitConfirmOpen(false);
  };
  const availableWithoutDocument = (id:MenuActionId) => id === "file.new" || id === "file.open" || id === "file.exit" || id.startsWith("help.") || id.startsWith("window.document:");
  const MASTER_UNSUPPORTED_INSERT_ACTIONS = new Set<MenuActionId>([
    "insert.table",
    "insert.textToTable",
    "insert.tableToText",
    "insert.splitTable",
    "insert.pageBreak",
    "insert.sectionBreakNextPage",
    "insert.sectionBreakContinuous",
    "insert.link",
  ]);
  const showMasterUnsupportedNotice = (id: MenuActionId) => {
    const msg =
      id === "insert.image"
        ? isUr
          ? "ماسٹر ٹیکسٹ فریم میں ان لائن تصویر کی جگہ Picture Box ٹول یا File → Import Picture استعمال کریں۔"
          : "Inline images are not supported inside Master Text Frames. Use the Picture Box tool or File → Import Picture instead."
        : isUr
          ? "یہ کمانڈ (ٹیبل، بریک یا لنک) ماسٹر ٹیکسٹ فریم میں دستیاب نہیں۔"
          : "Tables, breaks, and hyperlinks are not yet supported inside Master Text Frames.";
    setMasterActionNotice(msg);
  };
  const handleMenuAction = (id: MenuActionId) => {
    if(noDocumentOpen && !availableWithoutDocument(id)) return;
    if (transitionRef.current) return;
    const defaultWritingActive = Boolean(
      getActiveDefaultMasterWritingFrame(
        masterPagesRef.current,
        documentSettingsRef.current.page.doubleSided === true,
      ),
    );
    // Picture import is not a text-box formatting command. Open the chooser
    // before the formatting guard so a selected picture box cannot toast.
    // Insert > Picture fills a selected picture box, as in InPage; at a
    // text caret it keeps the inline image insertion (disabled when the
    // default opaque Master Writing Frame covers TipTap).
    if (id === "file.importPicture") { openPictureChooser(); return; }
    if (id === "insert.image") {
      if (selectedPictureBox) { openPictureChooser(); return; }
      if (defaultWritingActive) { showMasterUnsupportedNotice(id); return; }
      imageInputRef.current?.click();
      return;
    }
    if (defaultWritingActive && MASTER_UNSUPPORTED_INSERT_ACTIONS.has(id)) {
      showMasterUnsupportedNotice(id);
      return;
    }
    const frameAlignAction = ["format.alignLeft", "format.alignCenter", "format.alignRight", "format.alignJustify"].includes(id) && editor && hasEditableFormattingFrame(editor.view.dom);
    const singleLineInlineAction = ["format.bold", "format.italic", "format.underline"].includes(id) && editor && hasEditableSingleLineFormattingFrame(editor.view.dom);
    if (id.startsWith("format.") && !frameAlignAction && !singleLineInlineAction && formattingSafety.current && !formattingSafety.current.canFormat()) return;
    if (id === "preferences.typographic") { setTypographicOpen(true); return; }
    if (id === "preferences.document") { setDocumentPrefsOpen(true); return; }
    if (id.startsWith("window.document:")) { void openLibraryDocument(id.slice("window.document:".length)); return; }
    if (id === "window.page") {
      // Activate the existing Page workspace, not the Single Pages view mode.
      setLibraryOpen(false);
      const defaultWriting = getActiveDefaultMasterWritingFrame(
        masterPagesRef.current,
        documentSettingsRef.current.page.doubleSided === true,
      );
      const scroller = editor?.view.dom.closest<HTMLElement>("[data-studio-scroller]");
      if (canvasToolRef.current === "text" && defaultWriting) {
        const prevSel = masterStorySelectionByFrameRef.current[defaultWriting.frame.id] ?? { start: 0, end: 0 };
        requestMasterStorySelection(defaultWriting.frame.id, prevSel.start, prevSel.end, true);
      } else if (canvasToolRef.current === "text") {
        editor?.commands.focus(undefined, { scrollIntoView: false });
      } else if (scroller) {
        scroller.tabIndex = -1;
        scroller.focus({ preventScroll: true });
      }
      return;
    }
    if (id === "edit.selectAll" && canvasTool === "select") {
      setSelectedFrameIds(framesRef.current.map((f) => f.id));
      return;
    }
    if (id === "edit.undo") { runEditHistory("undo"); return; }
    if (id === "edit.redo") { runEditHistory("redo"); return; }
    dispatchDocumentMenuAction(id, editor, {
      saveAs: () => {
        void flushPendingMasterPersist();
        setQpgSaveAsOpen(true);
      },
      save: () => {
        setSaveStatus("saving");
        void persistActiveNow().then(() => setSaveStatus("saved"), () => setSaveStatus("error"));
      },
      character: () => setCharacterOpen(true),
      paragraph: () => setParagraphOpen(true),
      tableLayout: () => setTableLayoutOpen(true),
      tableFormat: () => setTableFormatOpen(true),
      runaround: () => {
        const selected = framesRef.current.filter(
          (frame) => selectedFrameIds.includes(frame.id) && !frame.locked && isRunAroundBox(frame),
        );
        if (selectedFrameIds.length === 1 && selected.length === 1) setRunAroundFrame(selected[0]);
      },
      tableToText: () => {if(editor?.isActive("table"))setTableToTextOpen(true);},
      textToTable: () => {if(editor && !editor.isActive("table") && !editor.state.selection.empty)setTextToTableOpen(true);},
      splitTable: () => {if(editor)splitTableAbove(editor);},
      textAction: (action) => {
        if (editingMaster && canvasTool === "select" && selectedMasterFrameIds.length > 0 && (action === "cut" || action === "clear")) {
          const sides: MasterPageSide[] = documentSettingsRef.current.page.doubleSided ? ["left", "right"] : ["single"];
          for (const side of sides) {
            const sideFrames = masterPagesRef.current[side]?.frames ?? [];
            const remaining = sideFrames.filter((f) => !selectedMasterFrameIds.includes(f.id) || f.locked);
            if (remaining.length !== sideFrames.length) {
              changeMasterFrames(side, remaining);
            }
          }
          return;
        }
        if (canvasTool === "select" && selectedFrameIds.length > 0 && action !== "paste") {
          if (action === "copy" || action === "cut") {
            objectClipboardRef.current = copyFramesToClipboard(
              framesRef.current.filter((f) => selectedFrameIds.includes(f.id)),
            );
            objectClipboardSourceRef.current = action;
          }
          if (action === "cut" || action === "clear") {
            const remaining = framesRef.current.filter((f) => !selectedFrameIds.includes(f.id) || f.locked);
            changeFrames(remaining);
            setSelectedFrameIds(selectedFrameIds.filter((tid) => remaining.some((f) => f.id === tid && f.locked)));
          }
          return;
        }
        if (canvasTool === "select" && action === "paste" && objectClipboardRef.current.length > 0) {
          const offsetMm = objectClipboardSourceRef.current === "cut" ? 0 : 5;
          const clones = cloneCopiedFramesForPaste(
            objectClipboardRef.current,
            () => `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            offsetMm,
          );
          if (objectClipboardSourceRef.current === "cut") {
            objectClipboardSourceRef.current = "copy";
          }
          changeFrames([...framesRef.current, ...clones]);
          setSelectedFrameIds(clones.map((f) => f.id));
          return;
        }
        if (!editingMaster) {
          const defaultWriting = getActiveDefaultMasterWritingFrame(
            masterPagesRef.current,
            documentSettingsRef.current.page.doubleSided === true,
          );
          if (defaultWriting) {
            const frameId = defaultWriting.frame.id;
            const prevText = getMasterBoxStoryText(masterStoriesRef.current, frameId);
            const sel = masterStorySelectionByFrameRef.current[frameId];
            const hasSel = Boolean(sel && sel.end > sel.start);
            if (action === "clear") {
              if (!prevText.length) return;
              if (hasSel && sel && !(sel.start === 0 && sel.end >= prevText.length)) {
                handleMasterStoryHistoryRecord(frameId, {
                  fullText: prevText,
                  paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
                  start: sel.start,
                  end: sel.end,
                });
                const nextText = prevText.slice(0, sel.start) + prevText.slice(sel.end);
                changeMasterBoxStoryText(frameId, nextText);
                requestMasterStorySelection(frameId, sel.start, sel.start);
              } else {
                handleClearText();
              }
              return;
            }
            if ((action === "copy" || action === "cut") && hasSel && sel) {
              const selectedText = prevText.slice(sel.start, sel.end);
              if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(selectedText).catch(() => {});
              }
              if (action === "cut") {
                handleMasterStoryHistoryRecord(frameId, {
                  fullText: prevText,
                  paragraphAligns: getMasterBoxParagraphAligns(masterStoriesRef.current, frameId),
                  start: sel.start,
                  end: sel.end,
                });
                const nextText = prevText.slice(0, sel.start) + prevText.slice(sel.end);
                changeMasterBoxStoryText(frameId, nextText);
                requestMasterStorySelection(frameId, sel.start, sel.start);
              }
              return;
            }
          }
        }
        textMenuActions.current?.run(action);
      },
      newDocument: handleNewDocument,
      openLibrary: () => setLibraryOpen(true),
      closeDocument: () => { void closeActiveDocument(); },
      exitDocument: () => {if(hasUnsavedChanges)setExitConfirmOpen(true);else void exitToHome();},
      upload: () => fileInputRef.current?.click(),
      downloadTxt: handleDownload,
      downloadDocx: () => {
        void handleDownloadDocx();
      },
      downloadPdf: () => {
        void handleDownloadPdf();
      },
      print: () => {
        void flushPendingMasterPersist();
        const printFrames =
          hasAnyMasterPageData(masterPagesRef.current) || hasAnyMasterStories(masterStoriesRef.current)
            ? materializeDocumentFramesForPages({
                masterPages: masterPagesRef.current,
                masterStories: masterStoriesRef.current,
                pageOverrides: pageOverridesRef.current,
                normalFrames: framesRef.current,
                doubleSided: documentSettings.page.doubleSided === true,
                totalPages: Math.max(1, pageCount ?? minimumPagesRef.current),
                firstPageNumber: documentSettings.page.firstPageNumber,
                pageNumberStyle: documentSettings.page.pageNumberStyle,
                typographicPreferences: documentSettings.typography.preferences,
              })
            : framesRef.current;
        void printDocumentStudioAsync(printFrames, documentSettings.runAround).catch(error => setPdfError(error instanceof Error ? error.message : GENERIC_PDF_EXPORT_ERROR));
      },
      openPageSetup: () => setPageSetupOpen(true),
      find: () => setFindOpen(true),
      toggleOutline: () => setLeftPanel((p) => toggleLeftPanel(p, "outline")),
      toggleQuality: () => setRightPanel((p) => toggleRightPanel(p, "quality")),
      toggleGlossary: () => setRightPanel((p) => toggleRightPanel(p, "glossary")),
      toggleSettings: () => setRightPanel((p) => toggleRightPanel(p, "settings")),
      openDocumentPreferences: () => setDocumentPrefsOpen(true),
      deleteMasterPage: () => {
        if (!editingMasterRef.current) return;
        const doubleSided = documentSettingsRef.current.page.doubleSided === true;
        if (!doubleSided) {
          handleDeleteMasterSide("single");
          return;
        }
        if (selectedMasterFrameIds.length > 0) {
          const firstId = selectedMasterFrameIds[0];
          if (masterPagesRef.current.left.frames.some((f) => f.id === firstId)) {
            handleDeleteMasterSide("left");
            return;
          }
          if (masterPagesRef.current.right.frames.some((f) => f.id === firstId)) {
            handleDeleteMasterSide("right");
            return;
          }
        }
        handleDeleteMasterSide(activeMasterSide);
      },
      toggleFullscreen: toggleStudioFullscreen,
      setViewMode,
      setZoom,
      setRulerUnit,
      toggleRuler,
      loadExample: handleLoadExample,
      promptLink,
      openTableInsert: () => setTableInsertOpen(true),
      openImageInsert: () => selectedPictureBox ? openPictureChooser() : imageInputRef.current?.click(),
      importPicture: () => openPictureChooser(),
      insertPageBreak,
      insertPageNumber,
      insertSectionBreak,
      sendToBack: () => handleArrangeActiveSelection("send-to-back"),
      bringToFront: () => handleArrangeActiveSelection("bring-to-front"),
      toggleLockObjects: handleToggleLockSelected,
      setDir: (direction) => {
        setDir(direction);
        if (editor) applyParagraphDirection(editor, direction);
      },
      standardize: handleStandardizeClick,
      audit: handleRunAudit,
      showStats: () => setRightPanel("quality"),
      startDictation: focusExistingDictationControl,
      openQalamAi: () => setQalamAiOpen(true),
      openHelp: setHelpOpen,
      setCanvasTool,
    });
  };

  const insertTableMode = editor?.isActive("table") ? "table" : editor && !editor.state.selection.empty ? "selection" : "plain";
  const disabledIds = new Set<MenuActionId>();
  if(noDocumentOpen)allMenuActionIds().filter(id=>!availableWithoutDocument(id)).forEach(id=>disabledIds.add(id));
  pictureMenuDisabledIds(frames, selectedFrameIds).forEach((id) => disabledIds.add(id));
  const storyUndo = editor ? undoDepth(editor.state) : 0;
  const storyRedo = editor ? redoDepth(editor.state) : 0;
  if (!historyCoordinatorRef.current.canUndo(storyUndo)) disabledIds.add("edit.undo");
  if (!historyCoordinatorRef.current.canRedo(storyRedo)) disabledIds.add("edit.redo");
  const hasObjectSelection =
    canvasTool === "select" &&
    (editingMaster ? selectedMasterFrameIds.length > 0 : selectedFrameIds.length > 0);
  const hasAnyArrangeTarget =
    !editingMaster && (selectedMasterInstance !== null || selectedFrameIds.length === 1);
  if (!hasAnyArrangeTarget) {
    disabledIds.add("edit.sendBack");
    disabledIds.add("edit.bringFront");
  }
  if (editingMaster || (!selectedMasterInstance && selectedFrameIds.length === 0)) {
    disabledIds.add("edit.lockObjects");
  }
  if (!editingMaster) {
    disabledIds.add("edit.deletePage");
  }
  if (activeDefaultMasterWriting) {
    MASTER_UNSUPPORTED_INSERT_ACTIONS.forEach((id) => disabledIds.add(id));
    if (!selectedPictureBox) disabledIds.add("insert.image");
  }
  const activeMasterStoryText = activeDefaultMasterWriting
    ? getMasterBoxStoryText(masterStories, activeDefaultMasterWriting.frame.id)
    : "";
  const activeMasterStorySel = activeDefaultMasterWriting
    ? masterStorySelectionByFrameRef.current[activeDefaultMasterWriting.frame.id]
    : undefined;
  const hasMasterStorySelection = Boolean(activeMasterStorySel && activeMasterStorySel.end > activeMasterStorySel.start);
  const hasMasterStoryClearable = !editingMaster && activeMasterStoryText.length > 0;
  if (!hasObjectSelection && !hasMasterStorySelection && (!editor || editor.state.selection.empty)) {
    (["edit.cut", "edit.copy"] as MenuActionId[]).forEach(id => disabledIds.add(id));
  }
  if (!hasObjectSelection && !hasMasterStoryClearable && (!editor || editor.state.selection.empty)) {
    disabledIds.add("edit.clear");
  }
  if (!editor?.isActive("image")) (["format.image.left", "format.image.center", "format.image.right", "format.image.wrap", "format.image.break", "format.image.alt", "format.image.delete"] as MenuActionId[]).forEach(id => disabledIds.add(id));
  if (isExportingPdf) disabledIds.add("file.downloadPdf");
  if (isImporting) disabledIds.add("file.upload");
  if (typeof document !== "undefined" && !document.fullscreenEnabled) {
    disabledIds.add("view.fullscreen");
  }
  if (insertTableMode !== "selection") disabledIds.add("insert.textToTable");
  if (!editor?.isActive("table")) disabledIds.add("insert.splitTable");
  {
    const root = editor?.view.dom.closest<HTMLElement>("[data-studio-root]") ?? null;
    const focusedSingleLine = Boolean(root && hasEditableSingleLineFormattingFrame(root));
    const selectedSingleLine =
      editingMaster &&
      selectedMasterFrameIds.length === 1 &&
      (["single", "left", "right"] as const).some((side) =>
        masterPages[side].frames.some((f) => f.id === selectedMasterFrameIds[0] && isSingleLineMasterTextBox(f)),
      );
    if (!editingMaster || (!focusedSingleLine && !selectedSingleLine)) {
      disabledIds.add("insert.pageNumber");
    }
  }
  if (!canFormatTable && !hasTableForFormat(editor)) {
    disabledIds.add("text.tableFormat");
  }
  const selectedFramesForMenu = frames.filter((frame) => selectedFrameIds.includes(frame.id));
  if (
    selectedFrameIds.length !== 1 ||
    selectedFramesForMenu.length !== 1 ||
    selectedFramesForMenu[0].locked ||
    !isRunAroundBox(selectedFramesForMenu[0])
  ) {
    disabledIds.add("text.runaround");
  }
  if (!inTableSelection && !editor?.isActive("table")) {
    disabledIds.add("text.tableLayout");
    disabledIds.add("insert.tableToText");
    ([
      "table.addRowBefore", "table.addRowAfter", "table.deleteRow",
      "table.addColumnBefore", "table.addColumnAfter", "table.deleteColumn",
      "table.toggleHeaderRow", "table.delete",
    ] as MenuActionId[]).forEach((id) => disabledIds.add(id));
  }

  const checkedIds = new Set<MenuActionId>();
  if (editor?.isActive("bold")) checkedIds.add("format.bold");
  if (editor?.isActive("italic")) checkedIds.add("format.italic");
  if (editor?.isActive("underline")) checkedIds.add("format.underline");
  if (editor) {
    const styleId = activeBlockStyleId(editor);
    checkedIds.add(`format.style.${styleId}` as MenuActionId);
    const leading = editor.getAttributes(editor.isActive("heading") ? "heading" : "paragraph").leading;
    if (!leading || leading.mode === "auto") checkedIds.add("format.lh.default");
    else checkedIds.add(`format.lh.${leading.value}` as MenuActionId);
  }
  if (editor?.isActive("bulletList")) checkedIds.add("format.bullet");
  if (editor?.isActive("orderedList")) checkedIds.add("format.ordered");
  if (editor?.isActive({ textAlign: "left" })) checkedIds.add("format.alignLeft");
  if (editor?.isActive({ textAlign: "center" })) checkedIds.add("format.alignCenter");
  if (editor?.isActive({ textAlign: "right" })) checkedIds.add("format.alignRight");
  if (editor?.isActive({ textAlign: "justify" })) checkedIds.add("format.alignJustify");
  const paragraphMode = editor?.state.selection.$from.parent.attrs.directionMode;
  if (paragraphMode === "rtl") checkedIds.add("format.rtl");
  if (paragraphMode === "ltr") checkedIds.add("format.ltr");
  if (leftPanel === "outline") checkedIds.add("view.outline");
  if (rightPanel === "quality") checkedIds.add("view.quality");
  if (rightPanel === "glossary") checkedIds.add("view.glossary");
  if (rightPanel === "settings") checkedIds.add("view.settings");
  if (viewMode === "pages") checkedIds.add("view.pages");
  if (viewMode === "facing") checkedIds.add("view.facing");
  if (viewMode === "pageless") checkedIds.add("view.pageless");
  checkedIds.add(`view.zoom.${zoom}` as MenuActionId);
  if (rulerVisible) checkedIds.add("view.ruler");
  checkedIds.add(`view.rulerUnit.${rulerUnit}` as MenuActionId);
  if (typeof document !== "undefined" && document.fullscreenElement) {
    checkedIds.add("view.fullscreen");
  }

  const qualityProps = {
    stats,
    health,
    processingLanguage,
    setProcessingLanguage,
    lastResolved,
    reviewState,
    onAccept: handleAcceptSuggestion,
    onIgnore: handleIgnoreSuggestion,
    onApplyAccepted: handleApplyAccepted,
    onAcceptCategory: handleAcceptCategory,
    onIgnoreCategory: handleIgnoreCategory,
  };
  const glossaryProps = {
    entries: glossary,
    onAdd: handleGlossaryAdd,
    onUpdate: handleGlossaryUpdate,
    onDelete: handleGlossaryDelete,
    onExport: handleGlossaryExport,
    onImport: handleGlossaryImport,
  };
  const settingsProps = {
    pageLayout,
    documentSettings,
    setDocumentSettings,
    selectedPresetId,
    onPresetChange: handlePresetChange,
    viewMode,
    rulerUnit,
    setRulerUnit,
  };

  const [jameelFace, setJameelFace] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      const current = editor.getAttributes("textStyle").fontFamily;
      if (typeof current === "string" && current.includes("Jameel Noori Nastaleeq")) {
        setJameelFace(true);
        return;
      }
      let found = false;
      editor.state.doc.descendants((node) => {
        if (found) return false;
        for (const mark of node.marks) {
          const family = mark.attrs?.fontFamily;
          if (typeof family === "string" && family.includes("Jameel Noori Nastaleeq")) {
            found = true;
            return false;
          }
        }
      });
      setJameelFace(found);
    };
    sync();
    editor.on("transaction", sync);
    return () => {
      editor.off("transaction", sync);
    };
  }, [editor]);

  useEffect(() => {
    if (switchingDocument || !pendingStartFocusRef.current || !editor || editor.isDestroyed) return;
    if (editor.view.dom.closest("[inert]")) return;
    const defaultWriting = getActiveDefaultMasterWritingFrame(
      masterPagesRef.current,
      documentSettingsRef.current.page.doubleSided === true,
    );
    if (defaultWriting) {
      pendingStartFocusRef.current = false;
      editor.commands.blur();
      requestMasterStorySelection(defaultWriting.frame.id, 0, 0, true);
      return;
    }
    if (!editor.isEditable || editor.view.dom.getAttribute("contenteditable") !== "true") return;
    pendingStartFocusRef.current = false;
    placeStoryCaretAtStart(editor);
  }, [switchingDocument, editor, requestMasterStorySelection]);

  const onZoomPercentChange = useCallback((percent: number) => {
    setZoomPercent((prev) => (prev === percent ? prev : percent));
  }, []);
  const [onDemandFaces, setOnDemandFaces] = useState("");
  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      const names: string[] = [];
      const current = editor.getAttributes("textStyle").fontFamily;
      if (typeof current === "string") names.push(current);
      editor.state.doc.descendants((node) => {
        for (const mark of node.marks) {
          const family = mark.attrs?.fontFamily;
          if (typeof family === "string") names.push(family);
        }
      });
      const css = studioOnDemandFontFaceCss(names.join("\n"));
      setOnDemandFaces((prev) => prev === css ? prev : css);
    };
    sync();
    editor.on("transaction", sync);
    return () => {
      editor.off("transaction", sync);
    };
  }, [editor]);


  return (
    <div data-studio-root="true" inert={switchingDocument || undefined} aria-busy={switchingDocument || undefined} className={fillWindow ? "flex h-full min-h-0 w-full flex-1 flex-col" : "mx-auto w-full max-w-[1680px] px-2 sm:px-3 lg:px-4"}>
      <CustomKeyboardDialog open={customKeyboardOpen} initial={kb.customLayout} baseLayouts={baseKeyboardLayouts} onSave={(layout) => { kb.setCustomLayout(layout); kb.setLayoutId("custom"); setCustomKeyboardOpen(false); }} onClose={() => setCustomKeyboardOpen(false)} />
      {formattingNotice > 0 ? <div role="alert" data-studio-formatting-notice style={{ position:"fixed", bottom:30, left:32, right:24, zIndex:10000, padding:8, background:"#ffffe1", color:"#000", border:"1px solid #808080", fontSize:13 }} dir={uiLanguage === "ur" ? "rtl" : "ltr"}>{formattingSafetyMessage(uiLanguage === "ur")} <button type="button" aria-label="Dismiss formatting message" onClick={()=>{ formattingSafety.current?.invalidate(); setFormattingNotice(0); }}>×</button></div> : null}
      {masterActionNotice ? <div role="status" data-studio-master-action-notice="true" style={{ position:"fixed", bottom:30, left:32, right:24, zIndex:10000, padding:8, background:"#ffffe1", color:"#000", border:"1px solid #808080", fontSize:13 }} dir={uiLanguage === "ur" ? "rtl" : "ltr"}>{masterActionNotice} <button type="button" aria-label="Dismiss message" onClick={() => setMasterActionNotice(null)}>×</button></div> : null}
      {jameelFace ? <style data-studio-jameel-face="true">{studioJameelFontFaceCss()}</style> : null}
      {onDemandFaces ? <style data-studio-on-demand-faces="true">{onDemandFaces}</style> : null}
      {inpageError ? <p role="alert" data-studio-import-error="true" dir="ltr" className="m-2 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">{inpageError}</p> : null}
      {inpageImportNotice ? <div role="status" data-studio-inpage-import-notice="true" dir="ltr" className="mx-2 my-1 flex items-center gap-3 border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"><span className="min-w-0 flex-1">{inpageImportNotice}</span><button type="button" aria-label="Dismiss import notice" onClick={() => setInpageImportNotice(null)}>×</button></div> : null}
      <input ref={inpageInputRef} type="file" accept=".inp" className="hidden" data-studio-inpage-input="true" disabled={isImporting} onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void handleInPageFile(file);
        event.target.value = "";
      }} />
      {inpageStories !== null ? <InPageStoriesDialog stories={inpageStories} onClose={() => setInpageStories(null)} /> : null}
      <input
        ref={fileInputRef}
        type="file"
        accept={QPG_FILE_ACCEPT}
        onChange={(e) => {
          const f = e.target.files && e.target.files[0];
          if (f) {
            if (f.name.toLowerCase().endsWith(".qpg")) void handleQpgFile(f);
            else if (f.name.toLowerCase().endsWith(".inp")) void handleInPageFile(f);
            else void handleUploadFile(f);
          }
          e.target.value = "";
        }}
        className="hidden"
        id="document-studio-upload-input"
        disabled={isImporting}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        data-studio-image-input="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void insertImageFile(file);
          event.target.value = "";
        }}
      />
      <input
        ref={pictureInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/bmp,image/webp"
        className="hidden"
        data-studio-picture-input="true"
        onChange={(event) => void handlePictureFileChange(event)}
      />
      {imageError ? <p role="alert" className="mx-2 mt-2 text-sm text-red-700">{imageError}</p> : null}
      <StudioTextContextMenu editor={editor} actionRef={textMenuActions} onZoom={setZoom} onImport={()=>fileInputRef.current?.click()}
        onCharacter={()=>{ if (formattingSafety.current?.canFormat()) setCharacterOpen(true); }} onParagraph={()=>{ if (formattingSafety.current?.canFormat()) setParagraphOpen(true); }}
        onTable={()=>setTableInsertOpen(true)} onTextToTable={()=>setTextToTableOpen(true)} onTableLayout={()=>setTableLayoutOpen(true)} onTableFormat={()=>setTableFormatOpen(true)} onTableToText={()=>setTableToTextOpen(true)} />
      <StudioMasterContextMenu
        request={masterContextMenu}
        isUnlocked={Boolean(
          masterContextMenu &&
            pageOverrides.byPage[masterContextMenu.page]?.[masterContextMenu.masterFrameId]?.unlocked === true,
        )}
        hasObjectOverride={Boolean(
          masterContextMenu &&
            pageOverrides.byPage[masterContextMenu.page]?.[masterContextMenu.masterFrameId],
        )}
        hasPageCustomZOrder={Boolean(
          masterContextMenu && pageOverrides.zOrderByPage[masterContextMenu.page]?.length,
        )}
        onClose={() => setMasterContextMenu(null)}
        onAction={handleMasterContextAction}
      />
      {masterDeleteWarning ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="master-delete-warning-title"
          aria-describedby="master-delete-warning-message"
          data-studio-master-delete-warning="true"
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/35 p-4"
        >
          <div
            className="w-full max-w-[420px] border border-[#404040] bg-[#f0f0f0] text-[#000] shadow-[2px_2px_0_rgba(0,0,0,0.35)]"
            style={{ fontFamily: "QalamUITahoma, Tahoma, Arial, sans-serif", fontSize: 12 }}
          >
            <div
              id="master-delete-warning-title"
              className="flex items-center justify-between bg-[#1A3A2A] px-3 py-1.5 text-[12px] font-semibold text-white"
            >
              <span>{isUr ? "قلم پیج" : "Qalam Page"}</span>
            </div>
            <div className="flex items-start gap-3 px-4 py-4" dir={isUr ? "rtl" : "ltr"}>
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#b45309] bg-[#fef3c7] text-[15px] font-bold text-[#b45309]"
              >
                !
              </span>
              <p id="master-delete-warning-message" className="leading-snug text-[#111]">
                {isUr ? masterDeleteWarning.messageUr : masterDeleteWarning.messageEn}
              </p>
            </div>
            <div className="flex justify-center border-t border-[#d4d4d4] px-4 py-2.5">
              <button
                type="button"
                autoFocus
                data-studio-master-delete-warning-ok="true"
                onClick={() => setMasterDeleteWarning(null)}
                className="min-w-[78px] border border-[#404040] bg-[#e5e5e5] px-4 py-1 text-[12px] text-[#000] hover:bg-[#dcdcdc]"
                style={{ boxShadow: "inset 1px 1px 0 #fff, inset -1px -1px 0 #808080" }}
              >
                {isUr ? "ٹھیک ہے" : "OK"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <StudioPictureContextMenu
        toolMode={canvasTool === "select" ? "arrow" : "hand"}
        getExtraItems={(mode, frameId) => {
          if (editingMaster) {
            if (mode !== "arrow-empty") return [];
            const doubleSided = documentSettingsRef.current.page.doubleSided === true;
            if (doubleSided) {
              return [
                { id: "delete-master-left", label: isUr ? "بایاں ماسٹر حذف کریں" : "Delete Left Master", separatorBefore: true },
                { id: "delete-master-right", label: isUr ? "دایاں ماسٹر حذف کریں" : "Delete Right Master" },
              ];
            }
            return [
              { id: "delete-master-single", label: isUr ? "ماسٹر پیج حذف کریں" : "Delete Master Page", separatorBefore: true },
            ];
          }
          if (mode === "arrow") {
            const target = framesRef.current.find((f) => f.id === frameId);
            if (!target) return [];
            const hasZ = Boolean(pageOverridesRef.current.zOrderByPage[target.page]?.length);
            return [
              { id: "send-to-back", label: "Send to Back", separatorBefore: true },
              { id: "bring-to-front", label: "Bring to Front" },
              { id: "send-backward", label: "Send Backward" },
              { id: "bring-forward", label: "Bring Forward" },
              ...(hasZ ? [{ id: "restore-page-stack", label: "Restore Page Stacking", separatorBefore: true }] : []),
            ];
          }
          if (mode === "arrow-empty") {
            const pg = visiblePageRef.current;
            if (!hasOverridesOnPage(pageOverridesRef.current, pg)) return [];
            return [
              { id: "restore-page-masters", label: `Restore Master Objects (Page ${pg})`, separatorBefore: true },
            ];
          }
          return [];
        }}
        onExtraAction={(extraId, frameId) => {
          if (extraId === "delete-master-single") {
            handleDeleteMasterSide("single");
            return;
          }
          if (extraId === "delete-master-left") {
            handleDeleteMasterSide("left");
            return;
          }
          if (extraId === "delete-master-right") {
            handleDeleteMasterSide("right");
            return;
          }
          if (extraId === "restore-page-masters") {
            handleRestorePageOverrides(visiblePageRef.current);
            return;
          }
          const target = framesRef.current.find((f) => f.id === frameId);
          if (!target) return;
          if (extraId === "restore-page-stack") {
            handleRestorePageZOrder(target.page);
            return;
          }
          if (
            extraId === "send-to-back" ||
            extraId === "bring-to-front" ||
            extraId === "send-backward" ||
            extraId === "bring-forward"
          ) {
            handleArrangeStackItem(target.page, { source: "normal", frameId: target.id }, extraId);
          }
        }}
        getDisabledIds={(mode: PictureContextToolMode, frameId: string) => {
          const disabled = new Set<PictureContextItemId>();
          if (mode === "hand") {
            const target = framesRef.current.find((f) => f.id === frameId);
            if (!target || target.locked) {
              disabled.add("importPicture");
              disabled.add("cut");
              disabled.add("clear");
              disabled.add("paste");
            }
            if (!target?.imageSrc) {
              disabled.add("copy");
              disabled.add("cut");
              disabled.add("clear");
            }
            return disabled;
          }
          if (editingMaster) {
            const sides: MasterPageSide[] = documentSettingsRef.current.page.doubleSided ? ["left", "right"] : ["single"];
            const allMaster = sides.flatMap((side) => masterPagesRef.current[side]?.frames ?? []);
            if (mode === "arrow-empty") {
              if (allMaster.length === 0) disabled.add("selectAll");
              disabled.add("paste");
              disabled.add("object");
              return disabled;
            }
            const targetIds = selectedMasterFrameIds.includes(frameId) ? selectedMasterFrameIds : [frameId];
            const targets = allMaster.filter((f) => targetIds.includes(f.id));
            if (targets.length === 0 || targets.every((f) => f.locked)) {
              disabled.add("cut");
              disabled.add("clear");
            }
            disabled.add("copy");
            disabled.add("paste");
            if (targets.length !== 1) {
              disabled.add("object");
            }
            return disabled;
          }
          if (mode === "arrow-empty") {
            if (framesRef.current.length === 0) disabled.add("selectAll");
            if (objectClipboardRef.current.length === 0) disabled.add("paste");
            disabled.add("object");
            return disabled;
          }
          const targetIds = selectedFrameIdsRef.current.includes(frameId) ? selectedFrameIdsRef.current : [frameId];
          const targets = framesRef.current.filter((f) => targetIds.includes(f.id));
          if (targets.length === 0 || targets.every((f) => f.locked)) {
            disabled.add("cut");
            disabled.add("clear");
          }
          if (targets.length !== 1) {
            disabled.add("object");
          }
          return disabled;
        }}
        onZoom={setZoom}
        onAction={(id, frameId, mode) => {
          if (id === "importPicture") {
            openPictureChooser(frameId);
            return;
          }
          if (id === "selectAll") {
            if (editingMaster) {
              const sides: MasterPageSide[] = documentSettingsRef.current.page.doubleSided ? ["left", "right"] : ["single"];
              const allIds = sides.flatMap((side) => (masterPagesRef.current[side]?.frames ?? []).map((f) => f.id));
              setSelectedMasterFrameIds(allIds);
              return;
            }
            if (mode === "arrow" || mode === "arrow-empty") setSelectedFrameIds(framesRef.current.map((f) => f.id));
            else if (editor) selectAll(editor);
            return;
          }
          if (id === "paste") {
            if (mode === "arrow-empty" || mode === "arrow") {
              const copied = objectClipboardRef.current;
              if (copied.length === 0) return;
              const offsetMm = objectClipboardSourceRef.current === "cut" ? 0 : 5;
              const clones = cloneCopiedFramesForPaste(
                copied,
                () => `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
                offsetMm,
              );
              if (objectClipboardSourceRef.current === "cut") {
                objectClipboardSourceRef.current = "copy";
              }
              changeFrames([...framesRef.current, ...clones]);
              setSelectedFrameIds(clones.map((f) => f.id));
              return;
            }
            const targetFrame = framesRef.current.find((f) => f.id === frameId);
            if (!targetFrame || targetFrame.locked) return;
            const copied = objectClipboardRef.current;
            if (copied.length > 0) {
              const updated = pasteImageFromCopiedFrames(targetFrame, copied);
              if (updated) {
                changeFrames(framesRef.current.map((f) => (f.id === frameId ? updated : f)));
                return;
              }
            }
            if (typeof navigator !== "undefined" && navigator.clipboard?.read) {
              void navigator.clipboard.read().then(async (items) => {
                for (const item of items) {
                  const imageType = item.types.find((t) => t.startsWith("image/"));
                  if (!imageType) continue;
                  const blob = await item.getType(imageType);
                  const file = new File([blob], "pasted-image.png", { type: imageType });
                  const compressed = await compressDocumentImage(file);
                  const currentTarget = framesRef.current.find((f) => f.id === frameId);
                  if (!currentTarget || currentTarget.locked) return;
                  const fit = fitPictureInBox(currentTarget.wMm, currentTarget.hMm, compressed.width, compressed.height);
                  changeFrames(framesRef.current.map((f) => (f.id === frameId ? {
                    ...f,
                    imageSrc: compressed.src,
                    imageName: file.name,
                    imageNaturalW: compressed.width,
                    imageNaturalH: compressed.height,
                    imageXMm: fit.x,
                    imageYMm: fit.y,
                    imageWMm: fit.w,
                    imageHMm: fit.h,
                  } : f)));
                  return;
                }
              }).catch(() => {});
            }
            return;
          }
          if (mode === "hand") {
            const targetFrame = framesRef.current.find((f) => f.id === frameId);
            if (!targetFrame) return;
            if (id === "copy") {
              if (!targetFrame.imageSrc) return;
              objectClipboardRef.current = copyFramesToClipboard([targetFrame]);
              objectClipboardSourceRef.current = "copy";
              return;
            }
            if (id === "cut") {
              if (!targetFrame.imageSrc || targetFrame.locked) return;
              objectClipboardRef.current = copyFramesToClipboard([targetFrame]);
              objectClipboardSourceRef.current = "copy";
              const cleared = clearPictureFromFrame(targetFrame);
              changeFrames(framesRef.current.map((f) => (f.id === frameId ? cleared : f)));
              return;
            }
            if (id === "clear") {
              if (!targetFrame.imageSrc || targetFrame.locked) return;
              const cleared = clearPictureFromFrame(targetFrame);
              changeFrames(framesRef.current.map((f) => (f.id === frameId ? cleared : f)));
              return;
            }
            return;
          }
          if (editingMaster) {
            const sides: MasterPageSide[] = documentSettingsRef.current.page.doubleSided ? ["left", "right"] : ["single"];
            const targetIds = selectedMasterFrameIds.includes(frameId) ? selectedMasterFrameIds : [frameId];
            if (id === "cut" || id === "clear") {
              for (const side of sides) {
                const sideFrames = masterPagesRef.current[side]?.frames ?? [];
                const remaining = sideFrames.filter((f) => !targetIds.includes(f.id) || f.locked);
                if (remaining.length !== sideFrames.length) {
                  changeMasterFrames(side, remaining);
                }
              }
              return;
            }
            if (id === "object") {
              const matched: Array<{ side: MasterPageSide; frame: MasterFrame }> = [];
              for (const side of sides) {
                for (const f of masterPagesRef.current[side]?.frames ?? []) {
                  if (targetIds.includes(f.id)) matched.push({ side, frame: f });
                }
              }
              if (matched.length === 1) {
                objectDialogReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                setObjectDialogTarget({ scope: "master", side: matched[0].side, frameId: matched[0].frame.id });
              }
            }
            return;
          }
          const targetIds = selectedFrameIds.includes(frameId) ? selectedFrameIds : [frameId];
          if (id === "copy" || id === "cut") {
            objectClipboardRef.current = copyFramesToClipboard(
              framesRef.current.filter((f) => targetIds.includes(f.id)),
            );
            objectClipboardSourceRef.current = id;
          }
          if (id === "cut" || id === "clear") {
            const remaining = framesRef.current.filter((f) => !targetIds.includes(f.id) || f.locked);
            changeFrames(remaining);
            setSelectedFrameIds(targetIds.filter((tid) => remaining.some((f) => f.id === tid && f.locked)));
            return;
          }
          if (id === "object") {
            const matched = framesRef.current.filter((f) => targetIds.includes(f.id));
            if (matched.length === 1) {
              objectDialogReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
              setObjectDialogTarget({ scope: "normal", frameId: matched[0].id });
            }
          }
        }}
      />
      {(() => {
        if (!objectDialogTarget) return null;
        const dialogFrame: StudioFrame | null =
          objectDialogTarget.scope === "master"
            ? (masterPages[objectDialogTarget.side]?.frames.find((f) => f.id === objectDialogTarget.frameId) ?? null)
            : (frames.find((f) => f.id === objectDialogTarget.frameId) ?? null);
        return dialogFrame ? (
          <FormatDialog
            frame={dialogFrame}
            returnFocus={objectDialogReturnFocus}
            onCancel={() => setObjectDialogTarget(null)}
            onApply={(patch) => {
              const updated = applyObjectGeometry(dialogFrame, patch);
              if (updated) {
                if (objectDialogTarget.scope === "master") {
                  const side = objectDialogTarget.side;
                  const sideFrames = masterPagesRef.current[side]?.frames ?? [];
                  changeMasterFrames(
                    side,
                    sideFrames.map((f) => (f.id === dialogFrame.id ? ({ ...f, ...updated, page: 1 } as MasterFrame) : f)),
                  );
                } else {
                  changeFrames(framesRef.current.map((f) => (f.id === dialogFrame.id ? updated : f)));
                }
              }
              setObjectDialogTarget(null);
            }}
          />
        ) : null;
      })()}
      {characterOpen && editor ? <StudioCharacterDialog editor={editor} settings={documentSettings} onClose={()=>setCharacterOpen(false)} /> : null}
      {qpgSaveAsOpen && editor ? <StudioQpgSaveAsDialog title={documentTitle} snapshot={currentQpgSnapshot} onClose={() => setQpgSaveAsOpen(false)}/> : null}
      {typographicOpen && editor ? <StudioTypographicDialog editor={editor} value={parseTypographicPreferences(documentSettings.typography.preferences)} onClose={()=>setTypographicOpen(false)} onApply={preferences=>setDocumentSettings(current=>({...current,typography:{...current.typography,preferences}}))}/> : null}
      {documentPrefsOpen && !noDocumentOpen ? (
        <StudioDocumentPreferencesDialog
          editor={editor}
          value={(() => {
            const parsedPrefs = parseDocumentPreferences(documentSettings.preferences);
            const liveZoom = typeof zoom === "number" && zoom > 0 ? zoom : zoomPercent && zoomPercent > 0 ? zoomPercent : 100;
            return {
              firstPageNumber: documentSettings.page.firstPageNumber ?? 1,
              pageNumberStyle: resolveEffectivePageNumberStyle(
                documentSettings.page.pageNumberStyle,
                undefined,
                masterPages.defaultNumberScript,
              ),
              preferences: {
                ...parsedPrefs,
                rulers: {
                  ...parsedPrefs.rulers,
                  visible: rulerVisible,
                },
              },
              viewZoomPercent: liveZoom,
            };
          })()}
          onClose={() => setDocumentPrefsOpen(false)}
          onApply={(next) => {
            const currentZoomDisplay = typeof zoom === "number" && zoom > 0 ? zoom : zoomPercent && zoomPercent > 0 ? zoomPercent : 100;
            setDocumentSettings((current) => ({
              ...current,
              page: {
                ...current.page,
                firstPageNumber: next.firstPageNumber,
                pageNumberStyle: next.pageNumberStyle,
              },
              preferences: next.preferences,
            }));
            setRulerVisibleState(next.preferences.rulers.visible);
            saveRulerVisible(next.preferences.rulers.visible);
            const nextRulerUnit: RulerUnit = next.preferences.measurementUnits.general === "in" ? "in" : "cm";
            setRulerUnitState(nextRulerUnit);
            saveRulerUnit(nextRulerUnit);
            if (next.viewZoomPercent !== currentZoomDisplay) {
              setZoom(next.viewZoomPercent);
            }
            const nextScript: PageNumberScript = next.pageNumberStyle === "urdu" ? "urdu" : "english";
            if (masterPagesRef.current.defaultNumberScript !== nextScript) {
              changeMasterNumberScript(nextScript);
            }
          }}
        />
      ) : null}
      {paragraphOpen && editor ? <StudioParagraphDialog editor={editor} settings={documentSettings} onClose={()=>setParagraphOpen(false)} /> : null}
      {runAroundFrame ? (
        <StudioRunAroundDialog
          frame={runAroundFrame}
          composition={documentSettings.runAround}
          onClose={() => setRunAroundFrame(null)}
          onApply={(patch) => {
            const current = framesRef.current.find((frame) => frame.id === runAroundFrame.id);
            const updated = current && !current.locked && applyObjectGeometry(current, patch);
            if (updated) changeFrames(framesRef.current.map((frame) => (frame.id === updated.id ? updated : frame)));
            setRunAroundFrame(null);
          }}
          onApplyComposition={(next) => {
            setDocumentSettings((current) => ({ ...current, runAround: next }));
          }}
        />
      ) : null}
      {imageMenu && editor ? (
        <div
          role="menu"
          data-studio-image-menu="true"
          className="fixed z-[90] border border-[#808080] bg-[#f0f0f0] py-1 text-[11px] text-black shadow-md"
          style={{ left: imageMenu.x, top: imageMenu.y, fontFamily: "QalamUITahoma, Tahoma, 'Segoe UI', sans-serif" }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {([
            ["Left", { alignment: "left" }],
            ["Center", { alignment: "center", wrapMode: "break" }],
            ["Right", { alignment: "right" }],
            ["Wrap text", { wrapMode: "wrap", alignment: "left" }],
            ["Break text", { wrapMode: "break" }],
          ] as const).map(([label, attrs]) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className="block w-full px-3 py-1 text-left hover:bg-[#d6dff2]"
              onClick={() => {
                editor.chain().focus().updateAttributes("image", attrs).run();
                setImageMenu(null);
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3 py-1 text-left hover:bg-[#d6dff2]"
            onClick={() => {
              const alt = window.prompt("Alternative text", String(editor.getAttributes("image").alt ?? ""));
              if (alt !== null) editor.chain().focus().updateAttributes("image", { alt }).run();
              setImageMenu(null);
            }}
          >
            Alt text
          </button>
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3 py-1 text-left hover:bg-[#d6dff2]"
            onClick={() => {
              editor.chain().focus().deleteSelection().run();
              setImageMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      ) : null}

      {pageSetupOpen ? (
        <StudioPageSetupDialog
          settings={documentSettings}
          direction={dir}
          columns={columnCount}
          gutter={columnGutterMm}
          onClose={() => {setPageSetupOpen(false);restoreEditorFocus(editor);}}
          onApply={(values: StudioPageSetupValues) => {
            applySettingsWithMasterSync((current) => ({
              ...current,
              page: {
                ...current.page,
                size: values.size,
                customSizeMm: values.customSizeMm,
                orientation: values.orientation,
                doubleSided: values.doubleSided,
                margins: {
                  preset: "custom",
                  topMm: values.top,
                  bottomMm: values.bottom,
                  startMm: dir === "rtl" ? values.right : values.left,
                  endMm: dir === "rtl" ? values.left : values.right,
                },
              },
            }));
            setColumnCount(values.columns);
            setColumnGutterMm(values.gutter);
            setPageSetupOpen(false);
            const defaultWriting = getActiveDefaultMasterWritingFrame(
              masterPagesRef.current,
              values.doubleSided === true,
            );
            if (defaultWriting) {
              const prevSel = masterStorySelectionByFrameRef.current[defaultWriting.frame.id] ?? { start: 0, end: 0 };
              requestMasterStorySelection(defaultWriting.frame.id, prevSel.start, prevSel.end, true);
            } else {
              restoreEditorFocus(editor);
            }
          }}
        />
      ) : null}
      {libraryOpen ? (
        <DocumentLibraryDialog
          isUr={isUr}
          documents={libraryItems}
          activeId={activeDocumentId}
          onOpenInPage={() => fileInputRef.current?.click()}
          onOpen={(id) => {
            void openLibraryDocument(id);
          }}
          onNew={() => {
            setLibraryOpen(false);
            setNewDocOpen(true);
          }}
          onRename={(id) => {
            void renameLibraryDocument(id);
          }}
          onDelete={(id) => {
            void deleteLibraryDocument(id);
          }}
          onClose={() => { setLibraryOpen(false); if (!openDocuments.length && activeDocumentIdRef.current) setOpenDocuments([{ id: activeDocumentIdRef.current, title: documentTitleRef.current }]); }}
        />
      ) : null}

      {tableInsertOpen && editor ? <StudioInsertTableDialog editor={editor} unit={rulerUnit} onClose={()=>{setTableInsertOpen(false);setFormattingNotice(0);}} /> : null}
      {textToTableOpen && editor ? <StudioTextToTableDialog editor={editor} onClose={()=>{setTextToTableOpen(false);setFormattingNotice(0);}} /> : null}
      {tableToTextOpen && editor ? <StudioTableToTextDialog editor={editor} onClose={()=>{setTableToTextOpen(false);setFormattingNotice(0);}} /> : null}
      {tableLayoutOpen && editor ? <StudioTableLayoutDialog editor={editor} onClose={()=>{setTableLayoutOpen(false);setFormattingNotice(0);}} /> : null}
      {tableFormatOpen && editor && hasTableForFormat(editor) ? <StudioTableFormatDialog editor={editor} onClose={()=>{setTableFormatOpen(false);setFormattingNotice(0);}} /> : null}

      {exitConfirmOpen?<StudioLeaveDialog cancelLabel="Cancel" onCancel={()=>setExitConfirmOpen(false)} onLeave={()=>{void exitToHome();}}/>:null}
      {switchError ? <p role="alert" className="bg-red-50 p-2 text-sm text-red-800">{switchError}</p> : null}
      <DocumentStudioShell
        isUr={isUr}
        fillWindow={fillWindow}
        topBar={null}
        menuBar={
          <DocumentMenuBar
            isUr={isUr}
            showHome={fillWindow}
            documentOpen={!noDocumentOpen}
            hasUnsavedChanges={hasUnsavedChanges}
            openDocuments={openDocuments}
            activeDocumentId={activeDocumentId}
            editor={editor}
            onAction={handleMenuAction}
            disabledIds={disabledIds}
            checkedIds={checkedIds}
            keyboard={{ layoutId: kb.layoutId, hasCustom: Boolean(kb.customLayout), onSelectLayout: kb.setLayoutId, onEditCustom: () => setCustomKeyboardOpen(true) }}
            endSlot={noDocumentOpen?null:
              <div className="flex h-[20px] min-w-0 items-center gap-1" data-studio-title-slot="true">
                {storageDurability === "memory" ? (
                  <span className="sr-only" role="status">
                    {isUr
                      ? "براؤزر اسٹوریج دستیاب نہیں۔ اس سیشن کی تبدیلیاں عارضی ہیں۔ یہ ٹیب کھلا رکھیں اور اپنی دستاویز ڈاؤن لوڈ یا ایکسپورٹ کر لیں۔"
                      : "Browser storage is unavailable. Changes are temporary in this session. Keep this tab open and download/export your document."}
                  </span>
                ) : null}
                {editingTitle ? <input autoFocus
                  type="text"
                  value={documentTitle}
                  onChange={(e) => setDocumentTitle(e.target.value)}
                  onBlur={() => { commitDocumentTitle(); setEditingTitle(false); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  aria-label={isUr ? "دستاویز کا عنوان" : "Document title"}
                  data-studio-document-title="true"
                  className="h-[20px] w-36 min-w-0 rounded-none border border-transparent bg-transparent px-1 text-[12px] leading-none text-[#1c1c1c] hover:border-[#c8c8c8] focus:border-[#1A3A2A] focus:outline-none"
                /> : <button type="button" data-studio-document-title="true" aria-label={isUr ? "دستاویز کا عنوان" : "Document title"} onClick={() => setEditingTitle(true)} style={{ height: 18, padding: 0, border: "none", background: "transparent", color: "#000", fontSize: 12, whiteSpace: "nowrap" }}>[{documentTitle}]</button>}

              </div>
            }
          />
        }
        toolbar={
          (() => {
            const masterSideList: MasterPageSide[] = documentSettings.page.doubleSided ? ["left", "right"] : ["single"];
            const selectedFrames: StudioFrame[] = editingMaster
              ? masterSideList.flatMap((side) =>
                  (masterPages[side]?.frames ?? []).filter((frame) => selectedMasterFrameIds.includes(frame.id)),
                )
              : frames.filter((frame) => selectedFrameIds.includes(frame.id));
            const propertyToolbarMode = resolvePropertyToolbarMode(canvasTool, selectedFrames);
            const applyRibbonPatch = (frameId: string, patch: ObjectGeometryPatch, historyOptions?: ObjectHistoryGroupOptions) => {
              if (editingMaster) {
                for (const side of masterSideList) {
                  const sideFrames = masterPagesRef.current[side]?.frames ?? [];
                  let changed = false;
                  const nextSide = sideFrames.map((frame) => {
                    if (frame.id !== frameId || frame.locked) return frame;
                    const updated = applyObjectGeometry(frame, patch);
                    if (!updated) return frame;
                    changed = true;
                    return updated as MasterFrame;
                  });
                  if (changed) {
                    changeMasterFrames(side, nextSide);
                    return;
                  }
                }
                return;
              }
              const currentFrames = framesRef.current;
              let changed = false;
              const nextFrames = currentFrames.map((frame) => {
                if (frame.id !== frameId || frame.locked) return frame;
                const updated = applyObjectGeometry(frame, patch);
                if (!updated) return frame;
                changed = true;
                return updated;
              });
              if (changed) changeFrames(nextFrames, undefined, historyOptions);
            };
            const applyRibbonBatch = (
              targetIds: string[],
              buildPatch: (frame: StudioFrame) => ObjectGeometryPatch | null,
              historyOptions?: ObjectHistoryGroupOptions,
            ) => {
              const idSet = new Set(targetIds);
              if (editingMaster) {
                for (const side of masterSideList) {
                  const sideFrames = masterPagesRef.current[side]?.frames ?? [];
                  let changed = false;
                  const nextSide = sideFrames.map((frame) => {
                    if (!idSet.has(frame.id) || frame.locked) return frame;
                    const patch = buildPatch(frame);
                    if (!patch) return frame;
                    const updated = applyObjectGeometry(frame, patch);
                    if (!updated) return frame;
                    changed = true;
                    return updated as MasterFrame;
                  });
                  if (changed) changeMasterFrames(side, nextSide);
                }
                return;
              }
              const currentFrames = framesRef.current;
              let changed = false;
              const nextFrames = currentFrames.map((frame) => {
                if (!idSet.has(frame.id) || frame.locked) return frame;
                const patch = buildPatch(frame);
                if (!patch) return frame;
                const updated = applyObjectGeometry(frame, patch);
                if (!updated) return frame;
                changed = true;
                return updated;
              });
              if (changed) changeFrames(nextFrames, undefined, historyOptions);
            };
            return (
              <div inert={noDocumentOpen || undefined} style={noDocumentOpen ? { opacity: 0.5 } : undefined}>
                {propertyToolbarMode !== "none" ? (
                  <StudioObjectRibbon
                    disableContextMenu
                    mode={propertyToolbarMode}
                    frame={selectedFrames[0]}
                    frames={selectedFrames}
                    creationTool={canvasTool}
                    pictureDefaults={pictureBoxDefaults}
                    onPictureDefaultsChange={setPictureBoxDefaults}
                    onSelectCreationTool={onCanvasTool}
                    onChange={applyRibbonPatch}
                    onApplyBatch={applyRibbonBatch}
                  />
                ) : (
                  <DocumentToolbar
                    editor={editor}
                    dir={dir}
                    setDir={setDir}
                    processingLanguage={processingLanguage}
                    setProcessingLanguage={setProcessingLanguage}
                    isUr={isUr}
                    zoom={zoom}
                    onZoomChange={setZoom}
                    documentSettings={documentSettings}
                    englishFont={englishFont}
                    onEnglishFontChange={setEnglishFont}
                  />
                )}
              </div>
            );
          })()
        }
        findBar={
          findOpen ? (
            <FindReplacePanel
              isOpen={true}
              searchQuery={findQuery}
              replaceQuery={replaceQuery}
              matchCount={currentMatches.length}
              currentMatchIndex={currentMatchIndex}
              onSearchChange={handleFindQueryChange}
              onReplaceChange={setReplaceQuery}
              onNext={handleFindNext}
              onPrevious={handleFindPrevious}
              onReplaceCurrent={handleReplaceCurrent}
              onReplaceAll={handleReplaceAll}
              onClose={handleCloseFindReplace}
              isUr={isUr}
            />
          ) : null
        }
        leftSidebar={
          leftPanel === "outline" ? (
            <DocumentLeftSidebar
              isUr={isUr}
              outline={outline}
              onNavigate={handleOutlineNavigate}
              onClose={() => setLeftPanel("none")}
            />
          ) : null
        }
        rightSidebar={
          rightPanel !== "none" ? (
            <DocumentRightSidebar isUr={isUr} panel={rightPanel} onClose={() => setRightPanel("none")}>
              <DocumentStudioPanels
                isUr={isUr}
                dir={dir}
                panel={rightPanel}
                glossaryCount={glossary.length}
                auditReport={auditReport}
                isAuditStale={isAuditStale}
                quality={qualityProps}
                glossary={glossaryProps}
                settings={settingsProps}
              />
            </DocumentRightSidebar>
          ) : null
        }
        statusBar={
          <DocumentStatusBar
            isUr={isUr}
            dir={dir}
            stats={stats}
            saveStatus={saveStatus}
            storageDurability={storageDurability}
            online={online}
            auditScore={auditReport?.score ?? null}
            auditStale={isAuditStale}
            pageCount={pageCount}
            visiblePage={visiblePage}
            zoom={zoom}
            zoomPercent={zoomPercent}
            keyboardName={KEYBOARD_LAYOUT_LABELS[kb.layoutId]}
            onPageStep={(delta) => {
              const root = document.querySelector("[data-studio-print-root]") as HTMLElement | null;
              const stride = Number(root?.getAttribute("data-page-stride-px") || 0);
              const total = pageCount ?? 1;
              const next = Math.min(total, Math.max(1, visiblePage + delta));
              if (root && stride > 0) root.scrollTo({ top: (next - 1) * stride });
              setVisiblePage(next);
            }}
          />
        }
        onDismissLeft={() => setLeftPanel("none")}
        onDismissRight={() => setRightPanel("none")}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {newDocOpen ? (
            <NewDocumentDialog
              onCancel={() => setNewDocOpen(false)}
              onConfirm={confirmNewDocument}
            />
          ) : null}
          {uploadError && (
            <div role="alert" data-studio-import-error="true" className="mb-3 bg-red-50 border border-red-200 text-red-700 p-3 rounded-lg text-xs font-medium" dir="rtl">
              {uploadError}
            </div>
          )}
          {(pdfRecoveryAvailable || pdfError) ? <StudioPdfRecoveryDialog
            isUr={isUr} recoverable={pdfRecoveryAvailable} error={pdfError}
            onClose={() => { setPdfRecoveryAvailable(false); setPdfError(null); }}
            onPrint={handleRecoveryPrint}
          /> : null}
          {docxImportNotice && (
            <div className="mb-3 bg-amber-50 border-2 border-amber-400 text-amber-900 p-3 rounded-lg text-xs flex items-start justify-between gap-3" dir="rtl">
              <span>
                ⚠️ .docx فائل صرف خام متن کے طور پر درآمد ہوئی ہے — اصل فارمیٹنگ (headings، bold، lists، ترتیب) محفوظ نہیں رہی۔ / The .docx file was imported as plain text only — original formatting (headings, bold, lists, layout) was not preserved.
              </span>
              <button
                type="button"
                onClick={() => setDocxImportNotice(false)}
                className="shrink-0 px-2 py-1 rounded-md border border-amber-400 text-amber-800 hover:bg-amber-100 transition text-xs font-semibold"
                dir="ltr"
              >
                سمجھ گیا / Got it
              </button>
            </div>
          )}

          <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0">
          {noDocumentOpen?<div data-studio-empty-window aria-label="No document open" className="absolute inset-0 bg-[#808080]"/>:<DocumentCanvas
            editor={editor}
            dir={dir}
            isUr={isUr}
            isEditorEmpty={isEditorEmpty}
            documentSettings={documentSettings}
            pageLayout={pageLayout}
            viewMode={viewMode}
            viewAnchor={viewAnchor}
            zoom={zoom}
            rulerVisible={rulerVisible}
            rulerUnit={rulerUnit}
            onPhysicalMarginChange={handlePhysicalMarginChange}
            onLoadExample={handleLoadExample}
            onWrapperClick={handleWrapperClick}
            onPageCountChange={setPageCount}
            onVisiblePageChange={handleVisiblePageChange}
            onZoomPercentChange={onZoomPercentChange}
            onZoomChange={setZoom}
            columnCount={columnCount}
            columnGutterMm={columnGutterMm}
            minimumPages={minimumPages}
            frames={frames}
            onFramesChange={changeFrames}
            selectedFrameIds={selectedFrameIds}
            onSelectedFramesChange={setSelectedFrameIds}
            onDoubleClickFrame={(frame) => openPictureChooser(frame.id)}
            onObjectGestureBegin={beginObjectFrameGesture}
            onObjectGestureEnd={endObjectFrameGesture}
            frameHistoryBridge={frameHistoryBridgeRef.current}
            englishFont={englishFont}
            keyboardLayout={getKeyboardLayout()}
            tool={canvasTool}
            onToolAction={onCanvasTool}
            pictureBoxDefaults={pictureBoxDefaults}
            editingMaster={editingMaster}
            onToggleMasterMode={toggleMasterMode}
            activeMasterSide={activeMasterSide}
            onActiveMasterSideChange={setActiveMasterSide}
            masterPages={masterPages}
            masterStories={masterStories}
            pageOverrides={pageOverrides}
            derivedMasterFlowPages={derivedMasterFlowPages}
            onMasterFramesChange={changeMasterFrames}
            onMasterBoxStoryTextChange={changeMasterBoxStoryText}
            onMasterBoxStoryStyleChange={changeMasterBoxStoryStyle}
            onMasterStoryHistoryRecord={handleMasterStoryHistoryRecord}
            onMasterStoryHistoryCloseGroup={handleMasterStoryHistoryCloseGroup}
            onMasterStoryBlur={handleMasterStoryBlur}
            masterStorySelectionRequest={masterStorySelectionRequest}
            onMasterStorySelectionChange={handleMasterStorySelectionChange}
            onDeleteMasterSide={handleDeleteMasterSide}
            onMasterNumberScriptChange={changeMasterNumberScript}
            canMigrateLegacyHeaderFooter={canMigrateLegacyHeaderFooter}
            onMigrateLegacyHeaderFooter={handleMigrateLegacyHeaderFooter}
            selectedMasterFrameIds={selectedMasterFrameIds}
            onSelectedMasterFramesChange={setSelectedMasterFrameIds}
            selectedMasterInstance={selectedMasterInstance}
            onSelectMasterInstance={handleSelectMasterInstance}
            onUnlockMasterOnPage={handleUnlockMasterOnPage}
            onLockMasterOnPage={handleLockMasterOnPage}
            onUpdateMasterOverride={handleUpdateMasterOverrideOnPage}
            onDeleteMasterOnPage={handleDeleteMasterOnPage}
            onRestoreMasterOnPage={handleRestoreMasterOnPage}
            onRestorePageOverrides={handleRestorePageOverrides}
            onRestorePageZOrder={handleRestorePageZOrder}
            onArrangeStackItem={handleArrangeStackItem}
            onMasterContextMenu={setMasterContextMenu}
          />}
            </div>
          </div>

          <div className="max-h-48 shrink-0 overflow-auto" dir={dir} ref={standardizeButtonRef}>
            {exampleJustLoaded && (
              <p
                className={`rounded-lg border border-[#1A3A2A]/15 bg-[#F3F7F2] px-3 py-2.5 text-sm font-medium text-[#1A3A2A] ${isUr ? "font-naskh" : ""}`}
                role="status"
              >
                {isUr
                  ? "مثال لوڈ ہوگئی۔ اردو حروف کی اصلاح کے لیے Standardize سے پہلے اردو موڈ منتخب کریں۔ مخلوط متن کے لیے Auto محفوظ صفائی کرتا ہے۔"
                  : "Example loaded. For Urdu letter normalization, choose Urdu mode before Standardize. Auto performs safe mixed-language cleanup."}
              </p>
            )}

            {preview && editor && (
              <div className="border border-amber-300 rounded-lg p-4 bg-amber-50 space-y-3">
                <p className={`text-sm font-semibold text-gray-800 ${isUr ? "font-naskh" : ""}`}>
                  {isUr ? "تبدیلیاں ایڈیٹر میں لگ گئی ہیں (Undo سے واپس)" : "Changes applied in the editor (use Undo to revert)"}
                </p>
                <ul className="text-sm text-gray-700 space-y-1" dir="ltr">
                  <li>{isUr ? "کل اصلاحات" : "Total corrections"}: {preview.report.totalCorrections}</li>
                  <li>{isUr ? "رسم الخط" : "Script"}: {preview.report.scriptNormalizations} · {isUr ? "فاصلہ" : "Spacing"}: {preview.report.spacingFixes} · {isUr ? "رموزِ اوقاف" : "Punctuation"}: {preview.report.punctuationFixes}</li>
                  <li>{isUr ? "موڈ" : "Mode"}: {preview.report.resolvedLanguage} · {isUr ? "سمت" : "Direction"}: {preview.report.direction}</li>
                </ul>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className={`text-xs font-semibold text-gray-600 mb-1 ${isUr ? "font-naskh" : ""}`}>
                      {isUr ? "قبل" : "Before"}
                    </p>
                    <div className="rounded-md border border-gray-200 bg-white p-2 text-sm whitespace-pre-wrap break-words max-h-40 overflow-y-auto" dir={dir}>
                      {preview.beforePlain}
                    </div>
                  </div>
                  <div>
                    <p className={`text-xs font-semibold text-gray-600 mb-1 ${isUr ? "font-naskh" : ""}`}>
                      {isUr ? "بعد" : "After"}
                    </p>
                    <div className="rounded-md border border-green-200 bg-green-50/50 p-2 text-sm whitespace-pre-wrap break-words max-h-40 overflow-y-auto" dir={preview.report.direction}>
                      {extractPlainText(preview.document, preview.report.direction)}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2" dir="ltr">
                  <button
                    type="button"
                    onClick={handleConfirmStandardize}
                    className="min-h-[44px] px-5 py-2 rounded-lg text-sm font-semibold bg-green-600 text-white hover:bg-green-700 transition"
                  >
                    {isUr ? "ٹھیک ہے" : "Dismiss"}
                  </button>
                </div>
              </div>
            )}

            {alreadyClean && !preview && (
              <div className={`rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 text-sm text-green-900 ${isUr ? "font-naskh" : ""}`}>
                <p>
                  ✓ {isUr
                    ? "معیاری بنانا مکمل۔ کچھ زبان مخصوص اصلاحات کے لیے مماثل موڈ منتخب کریں۔"
                    : "Standardization complete. Some language-specific corrections require selecting the matching mode."}
                </p>
                {processingLanguage === "auto" && lastResolved === "rtl-neutral" && (
                  <p className="mt-1 text-amber-900">
                    {isUr
                      ? "آٹو محفوظ مخلوط صفائی کرتا ہے۔ اردو حروف کی تبدیلی کے لیے «اردو» موڈ منتخب کریں۔"
                      : "Auto performs safe mixed-language cleanup. Choose “Urdu” mode for Urdu letter normalization."}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </DocumentStudioShell>

      {helpOpen && <DocumentHelpDialog isUr={isUr} mode={helpOpen} onClose={() => setHelpOpen(null)} />}
      {qalamAiOpen ? <QalamAiPanel editor={editor} isUr={isUr} onClose={() => setQalamAiOpen(false)} /> : null}
    </div>
  );
}
