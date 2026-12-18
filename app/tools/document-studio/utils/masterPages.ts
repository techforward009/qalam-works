/**
 * Qalam Page — Master Page core data model and pure domain rules (Phase 0).
 *
 * Authoritative product rules encoded here:
 * 1. Single-Line Master Title Text Boxes (`kind === "text" && singleLine === true`)
 *    are editable ONLY in Master Page Mode (fixed headers, footers, page numbers).
 *    Empty Single-Line boxes never become normal-page editable containers.
 * 2. Multi-Line Master Text Boxes (`kind === "text" && singleLine !== true`)
 *    never expose a text caret in Master Page Mode; they define geometry/styling
 *    on the Master Page and accept text ONLY through normal-page instances.
 * 3. Double Pages (`doubleSided`) is document structure (`single` vs `left`/`right`);
 *    Facing Pages (`viewMode === "facing"`) is strictly a visual display preference.
 * 4. Page numbering is automatic, side-specific (Left = odd pages, Right = even
 *    pages), respects `firstPageNumber` and Urdu/English digits, and never requires
 *    manual linking.
 */

import type { StudioFrame, FrameKind } from "../components/StudioObjectLayer";
import type { DocumentStudioSettings, PageNumberStyle } from "./documentSettings";
import type { Leading } from "./leading";
import type { ParagraphAlign } from "./paragraphAlign";
import type { BorderPatternId } from "./borderPatterns";
import { isValidBorderPattern } from "./borderPatterns";
import { normalizeSafeHex } from "./studioColors";
import { resolvePageLayout, resolvePhysicalMargins } from "./pageLayout";
import { validRunAroundFields } from "./runAround";
import { isParagraphAlignList } from "./paragraphAlign";
import { isValidFrameTextRuns, resolveSingleLineRunsForPage, type FrameTextRun } from "./singleLineRuns";

export type MasterPageSide = "single" | "left" | "right";
export type MasterPageMode = "single" | "double-sided";
export type PageNumberScript = "urdu" | "english";
export type MasterEditingSurface = "master" | "normal";

/** Canonical editor pagination ceiling (matches QalamPagination.ts MAX_PAGES = 80; unchanged in Phase 0). */
export const EDITOR_MAX_PAGES = 80;

/** Canonical tokens inserted into Single-Line Master Title Text Boxes. */
export const PAGE_NUMBER_TOKEN = "{{PAGE}}";
export const TOTAL_PAGES_TOKEN = "{{PAGES}}";

const URDU_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"] as const;

const VALID_FRAME_KINDS = new Set<FrameKind>([
  "rect",
  "ellipse",
  "round-rect",
  "line",
  "text",
  "picture-rect",
  "picture-ellipse",
  "picture-round-rect",
]);

export interface FrameTextInsetsMm {
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
}

/**
 * Extensible character-level formatting foundation (Owner Decision 3).
 * UI controls are delivered progressively in later phases without schema rewrites.
 */
export interface MasterCharacterFormat {
  fontFamily?: string;
  fontId?: string;
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  letterSpacingPt?: number;
  script?: "urdu" | "arabic" | "latin" | "auto";
  dir?: "rtl" | "ltr";
}

/**
 * Extensible paragraph-level formatting foundation (Owner Decision 3).
 */
export interface MasterParagraphFormat {
  align?: ParagraphAlign;
  dir?: "rtl" | "ltr";
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  leading?: Leading;
  firstLineIndentMm?: number;
  startIndentMm?: number;
  endIndentMm?: number;
}

/**
 * Extensible object-level formatting subset shared across Master & normal frames.
 */
export interface MasterObjectFormat {
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  angle1Deg?: number;
  angle2Deg?: number;
  borderColor?: string;
  borderWidthMm?: number;
  borderPattern?: BorderPatternId;
  borderPosition?: "inside" | "outside";
  roundnessMm?: number;
  backgroundColor?: string;
  backgroundHatch?: "none";
  textInsetsMm?: FrameTextInsetsMm;
  locked?: boolean;
  dontPrint?: boolean;
}

/**
 * A Master Page object definition.
 * `page` is always `1` (local to its Master sheet).
 * Paint order within a sheet is array order (bottom -> top).
 *
 * - For Single-Line Master boxes (`kind === "text" && singleLine === true`), `text`
 *   holds the authored Master text and optional `{{PAGE}}` / `{{PAGES}}` tokens.
 * - For Multi-Line Master boxes (`kind === "text" && singleLine !== true`), `text`
 *   is always `""` on the Master definition; normal-page translation text lives in
 *   separate document story storage (`linkedStories.ts`).
 */
export type MasterFrame = StudioFrame & {
  dir?: "rtl" | "ltr";
  textInsetsMm?: FrameTextInsetsMm;
  pageNumberScript?: PageNumberScript;
  characterFormat?: MasterCharacterFormat;
  paragraphFormat?: MasterParagraphFormat;
};

export interface MasterSlotRef {
  side: MasterPageSide;
  masterFrameId: string;
}

/**
 * Explicit user-defined ordered sequence of Multi-Line Master Text Boxes.
 * Text flow strictly follows this ordered list — never visual proximity.
 */
export interface MasterLinkChain {
  id: string;
  storyId: string;
  slots: MasterSlotRef[];
  repeatAcrossPages: boolean;
}

export interface MasterPageSheet {
  frames: MasterFrame[];
}

export interface DocumentMasterPages {
  version: 1;
  mode: MasterPageMode;
  defaultNumberScript: PageNumberScript;
  /** Active sheet when `mode === "single"` (doubleSided === false). */
  single: MasterPageSheet;
  /** Active sheet for odd physical pages (1, 3, 5, ...) when `mode === "double-sided"`. */
  left: MasterPageSheet;
  /** Active sheet for even physical pages (2, 4, 6, ...) when `mode === "double-sided"`. */
  right: MasterPageSheet;
  /** Explicit linked Multi-Line Master chains (single-page or cross-spread). */
  linkChains: MasterLinkChain[];
  /** Sides whose Master definition was explicitly deleted by the user. */
  deletedSides?: Partial<Record<MasterPageSide, boolean>>;
}

/** QPG schema versioning contract (full v2 serialization lands in Phase 8). */
export const QPG_V1_VERSION = 1 as const;
export const QPG_V2_VERSION = 2 as const;
export type SupportedQpgVersion = typeof QPG_V1_VERSION | typeof QPG_V2_VERSION;

export const DEFAULT_MASTER_WRITING_FRAME_IDS: Record<MasterPageSide, string> = {
  single: "master-writing-frame-single",
  left: "master-writing-frame-left",
  right: "master-writing-frame-right",
};

export const MASTER_TEXT_FRAME_NON_EMPTY_WARNING_EN =
  "The textframe on master page contains text. Please first delete the text from the document pages...";

export const MASTER_TEXT_FRAME_NON_EMPTY_WARNING_UR =
  "ماسٹر پیج کے ٹیکسٹ فریم میں متن موجود ہے۔ براہِ کرم پہلے دستاویز کے صفحات سے اس کا متن حذف کریں...";

export function isDefaultMasterWritingFrameId(id: string): boolean {
  return (
    id === DEFAULT_MASTER_WRITING_FRAME_IDS.single ||
    id === DEFAULT_MASTER_WRITING_FRAME_IDS.left ||
    id === DEFAULT_MASTER_WRITING_FRAME_IDS.right
  );
}

/**
 * Creates the InPage 2009-style default Master Multi-Line Writing Frame sized to
 * the document's page margins, with an opaque white background (`#FFFFFF`) and no
 * decorative border (`borderPattern: "none"`).
 *
 * This is the ONLY default Master object created for a new document; headers,
 * footers, page numbers, and any additional objects remain strictly user-created.
 */
export function createDefaultMasterWritingFrame(
  side: MasterPageSide,
  settings: DocumentStudioSettings,
  dir: "rtl" | "ltr" = "rtl",
): MasterFrame {
  const layout = resolvePageLayout({
    size: settings.page.size,
    orientation: settings.page.orientation,
    marginPreset: settings.page.margins.preset,
    customMargins: settings.page.margins,
    customSizeMm: settings.page.customSizeMm,
  });
  const physical = resolvePhysicalMargins(layout.margins, dir);
  const xMm = Number(physical.leftMm.toFixed(4));
  const yMm = Number(layout.margins.topMm.toFixed(4));
  const wMm = Math.max(20, Number((layout.widthMm - physical.leftMm - physical.rightMm).toFixed(4)));
  const hMm = Math.max(20, Number((layout.heightMm - layout.margins.topMm - layout.margins.bottomMm).toFixed(4)));

  return {
    id: DEFAULT_MASTER_WRITING_FRAME_IDS[side],
    kind: "text",
    page: 1,
    xMm,
    yMm,
    wMm,
    hMm,
    flip: false,
    text: "",
    singleLine: false,
    dir,
    backgroundColor: "#FFFFFF",
    borderPattern: "none",
    typography: { ...settings.typography },
  };
}

/**
 * Initializes Master Pages for a brand-new document with the real default Master
 * Multi-Line Writing Frame (opaque white background) on its applicable Master side(s):
 * - Single Page (`doubleSided === false`): one frame on `single` (`left`/`right` empty).
 * - Double Pages (`doubleSided === true`): one frame on `left` and one on `right` (`single` empty).
 *
 * Never creates headers, footers, page-number boxes, or duplicate writing frames.
 */
export function createDefaultMasterPages(
  settings: DocumentStudioSettings,
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterPages {
  const doubleSided = settings.page.doubleSided === true;
  const base = createEmptyMasterPages(doubleSided, dir);
  if (!doubleSided) {
    base.single.frames = [createDefaultMasterWritingFrame("single", settings, dir)];
  } else {
    base.left.frames = [createDefaultMasterWritingFrame("left", settings, dir)];
    base.right.frames = [createDefaultMasterWritingFrame("right", settings, dir)];
  }
  return base;
}

export function createEmptyMasterPages(
  doubleSided = false,
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterPages {
  return {
    version: 1,
    mode: doubleSided ? "double-sided" : "single",
    defaultNumberScript: dir === "rtl" ? "urdu" : "english",
    single: { frames: [] },
    left: { frames: [] },
    right: { frames: [] },
    linkChains: [],
  };
}

export function isMasterSideDeleted(
  masterPages: DocumentMasterPages,
  side: MasterPageSide,
): boolean {
  return masterPages.deletedSides?.[side] === true;
}

export function hasAnyMasterPageData(masterPages: DocumentMasterPages | null | undefined): boolean {
  if (!masterPages) return false;
  if (masterPages.single.frames.length > 0) return true;
  if (masterPages.left.frames.length > 0) return true;
  if (masterPages.right.frames.length > 0) return true;
  if (masterPages.linkChains.length > 0) return true;
  if (masterPages.deletedSides && Object.values(masterPages.deletedSides).some(Boolean)) return true;
  return false;
}

export function hasActiveMasterSingleLineContent(
  masterPages: DocumentMasterPages | null | undefined,
  doubleSided: boolean,
): boolean {
  if (!masterPages) return false;
  const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
  return sides.some(
    (side) =>
      !isMasterSideDeleted(masterPages, side) &&
      masterPages[side].frames.some(
        (frame) => isSingleLineMasterTextBox(frame) && frame.text.trim().length > 0,
      ),
  );
}

/**
 * Permanently deletes the Master Page definition for `side`:
 * - Removes all Master frames on `side` and marks `deletedSides[side] = true`.
 * - Prunes any link chains referencing `side`.
 * - Leaves all other sides (e.g., Right Master when deleting Left Master) untouched.
 * - Returns removed Master frame IDs so callers can clean up orphaned stories/overrides.
 */
export function deleteMasterSide(
  masterPages: DocumentMasterPages,
  side: MasterPageSide,
): { masterPages: DocumentMasterPages; removedFrameIds: string[] } {
  const removedFrameIds = masterPages[side].frames.map((frame) => frame.id);
  const nextChains = masterPages.linkChains
    .map((chain) => ({
      ...chain,
      slots: chain.slots.filter((slot) => slot.side !== side),
    }))
    .filter((chain) => chain.slots.length >= 2);
  const deletedSides: Partial<Record<MasterPageSide, boolean>> = {
    ...(masterPages.deletedSides ?? {}),
    [side]: true,
  };
  return {
    masterPages: {
      ...masterPages,
      [side]: { frames: [] },
      linkChains: nextChains,
      deletedSides,
    },
    removedFrameIds,
  };
}

/** Clears `deletedSides[side]` when the user recreates or draws on a previously deleted Master side. */
export function restoreDeletedMasterSide(
  masterPages: DocumentMasterPages,
  side: MasterPageSide,
): DocumentMasterPages {
  if (!masterPages.deletedSides?.[side]) return masterPages;
  const nextDeleted = { ...masterPages.deletedSides };
  delete nextDeleted[side];
  return {
    ...masterPages,
    ...(Object.keys(nextDeleted).length > 0 ? { deletedSides: nextDeleted } : { deletedSides: undefined }),
  };
}

/**
 * Returns the active default Master Multi-Line Writing Frame for the document's
 * current `doubleSided` structure, or `null` for legacy/imported documents (or
 * documents whose default writing frame was intentionally deleted).
 */
export function getActiveDefaultMasterWritingFrame(
  masterPages: DocumentMasterPages | null | undefined,
  doubleSided: boolean,
): { side: MasterPageSide; frame: MasterFrame } | null {
  if (!masterPages) return null;
  const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
  for (const side of sides) {
    if (isMasterSideDeleted(masterPages, side)) continue;
    const frame = masterPages[side].frames.find(
      (f) => isDefaultMasterWritingFrameId(f.id) && isMultiLineMasterTextBox(f),
    );
    if (frame) return { side, frame };
  }
  return null;
}

/**
 * Returns all active Multi-Line Master Text Boxes on non-deleted sides for the
 * document's current `doubleSided` structure.
 */
export function getActiveMasterMultiLineFrames(
  masterPages: DocumentMasterPages | null | undefined,
  doubleSided: boolean,
): Array<{ side: MasterPageSide; frame: MasterFrame }> {
  if (!masterPages) return [];
  const sides: MasterPageSide[] = doubleSided ? ["left", "right"] : ["single"];
  const result: Array<{ side: MasterPageSide; frame: MasterFrame }> = [];
  for (const side of sides) {
    if (isMasterSideDeleted(masterPages, side)) continue;
    for (const frame of masterPages[side].frames) {
      if (isMultiLineMasterTextBox(frame)) result.push({ side, frame });
    }
  }
  return result;
}

const DEFAULT_FRAME_MATCH_TOLERANCE_MM = 0.05;

function frameMatchesGeometry(
  a: Pick<MasterFrame, "xMm" | "yMm" | "wMm" | "hMm">,
  b: Pick<MasterFrame, "xMm" | "yMm" | "wMm" | "hMm">,
): boolean {
  return (
    Math.abs(a.xMm - b.xMm) <= DEFAULT_FRAME_MATCH_TOLERANCE_MM &&
    Math.abs(a.yMm - b.yMm) <= DEFAULT_FRAME_MATCH_TOLERANCE_MM &&
    Math.abs(a.wMm - b.wMm) <= DEFAULT_FRAME_MATCH_TOLERANCE_MM &&
    Math.abs(a.hMm - b.hMm) <= DEFAULT_FRAME_MATCH_TOLERANCE_MM
  );
}

/**
 * Synchronizes `DocumentMasterPages` when Page Setup or physical margins change:
 * - Updates `masterPages.mode` to match `nextSettings.page.doubleSided`.
 * - Updates uncustomized default Master Writing Frame bounds to the new page
 *   size / margins, while strictly preserving any manually moved/resized Master
 *   frames and all custom user-created Master objects.
 * - When toggling `doubleSided` on a Master-Page document that uses the default
 *   Master Writing Frame, ensures the newly active side(s) have their default
 *   writing frame (unless explicitly deleted) and reports story-ID migration
 *   pairs so existing writing-frame text stays visible.
 * - Never injects unintended Master objects into legacy documents that have no
 *   Master Page data.
 */
export function syncMasterPagesWithPageSetup(
  current: DocumentMasterPages,
  prevSettings: DocumentStudioSettings,
  nextSettings: DocumentStudioSettings,
  dir: "rtl" | "ltr" = "rtl",
): {
  masterPages: DocumentMasterPages;
  migratedStoryPairs: Array<{ from: string; to: string }>;
  changed: boolean;
} {
  const prevDouble = prevSettings.page.doubleSided === true;
  const nextDouble = nextSettings.page.doubleSided === true;
  const nextMode: MasterPageMode = nextDouble ? "double-sided" : "single";
  const migratedStoryPairs: Array<{ from: string; to: string }> = [];

  if (!hasAnyMasterPageData(current)) {
    if (current.mode === nextMode) {
      return { masterPages: current, migratedStoryPairs, changed: false };
    }
    return {
      masterPages: { ...current, mode: nextMode },
      migratedStoryPairs,
      changed: true,
    };
  }

  let changed = current.mode !== nextMode;

  const updateSideFrames = (side: MasterPageSide, frames: MasterFrame[]): MasterFrame[] => {
    if (!frames.length) return frames;
    const prevExpected = createDefaultMasterWritingFrame(side, prevSettings, dir);
    const nextExpected = createDefaultMasterWritingFrame(side, nextSettings, dir);
    if (frameMatchesGeometry(prevExpected, nextExpected)) return frames;
    let sideChanged = false;
    const updated = frames.map((frame) => {
      if (!isDefaultMasterWritingFrameId(frame.id) || !isMultiLineMasterTextBox(frame)) return frame;
      if (!frameMatchesGeometry(frame, prevExpected)) return frame;
      sideChanged = true;
      return {
        ...frame,
        xMm: nextExpected.xMm,
        yMm: nextExpected.yMm,
        wMm: nextExpected.wMm,
        hMm: nextExpected.hMm,
      };
    });
    if (sideChanged) changed = true;
    return sideChanged ? updated : frames;
  };

  let singleFrames = updateSideFrames("single", current.single.frames);
  let leftFrames = updateSideFrames("left", current.left.frames);
  let rightFrames = updateSideFrames("right", current.right.frames);

  const singleDefault = singleFrames.find(
    (f) => isDefaultMasterWritingFrameId(f.id) && isMultiLineMasterTextBox(f),
  );
  const leftDefault = leftFrames.find(
    (f) => isDefaultMasterWritingFrameId(f.id) && isMultiLineMasterTextBox(f),
  );
  const rightDefault = rightFrames.find(
    (f) => isDefaultMasterWritingFrameId(f.id) && isMultiLineMasterTextBox(f),
  );

  // Single -> Double Sided: seed Left and Right default writing frames if this
  // document used the default single writing frame and those sides are empty.
  if (!prevDouble && nextDouble && singleDefault) {
    if (leftFrames.length === 0 && !isMasterSideDeleted(current, "left")) {
      const seededLeft = {
        ...createDefaultMasterWritingFrame("left", nextSettings, dir),
        ...(singleDefault.typography ? { typography: { ...singleDefault.typography } } : {}),
        ...(singleDefault.textColor ? { textColor: singleDefault.textColor } : {}),
        ...(singleDefault.textAlign ? { textAlign: singleDefault.textAlign } : {}),
      };
      leftFrames = [seededLeft];
      changed = true;
    }
    if (rightFrames.length === 0 && !isMasterSideDeleted(current, "right")) {
      const seededRight = {
        ...createDefaultMasterWritingFrame("right", nextSettings, dir),
        ...(singleDefault.typography ? { typography: { ...singleDefault.typography } } : {}),
        ...(singleDefault.textColor ? { textColor: singleDefault.textColor } : {}),
        ...(singleDefault.textAlign ? { textAlign: singleDefault.textAlign } : {}),
      };
      rightFrames = [seededRight];
      changed = true;
    }
    migratedStoryPairs.push({
      from: DEFAULT_MASTER_WRITING_FRAME_IDS.single,
      to: DEFAULT_MASTER_WRITING_FRAME_IDS.left,
    });
  }

  // Double Sided -> Single: seed Single default writing frame if empty and
  // Double Sided had a default writing frame, preserving left/right definitions.
  if (prevDouble && !nextDouble && (leftDefault || rightDefault)) {
    const source = leftDefault ?? rightDefault!;
    if (singleFrames.length === 0 && !isMasterSideDeleted(current, "single")) {
      const seededSingle = {
        ...createDefaultMasterWritingFrame("single", nextSettings, dir),
        ...(source.typography ? { typography: { ...source.typography } } : {}),
        ...(source.textColor ? { textColor: source.textColor } : {}),
        ...(source.textAlign ? { textAlign: source.textAlign } : {}),
      };
      singleFrames = [seededSingle];
      changed = true;
    }
    migratedStoryPairs.push({
      from: source.id,
      to: DEFAULT_MASTER_WRITING_FRAME_IDS.single,
    });
  }

  if (!changed) {
    return { masterPages: current, migratedStoryPairs, changed: false };
  }

  return {
    masterPages: {
      ...current,
      mode: nextMode,
      single: singleFrames === current.single.frames ? current.single : { frames: singleFrames },
      left: leftFrames === current.left.frames ? current.left : { frames: leftFrames },
      right: rightFrames === current.right.frames ? current.right : { frames: rightFrames },
    },
    migratedStoryPairs,
    changed: true,
  };
}

// ---------------------------------------------------------------------------
// Authoritative Single-Line vs Multi-Line Editing Guards
// ---------------------------------------------------------------------------

export function isSingleLineMasterTextBox(frame: Pick<StudioFrame, "kind" | "singleLine">): boolean {
  return frame.kind === "text" && frame.singleLine === true;
}

export function isMultiLineMasterTextBox(frame: Pick<StudioFrame, "kind" | "singleLine">): boolean {
  return frame.kind === "text" && frame.singleLine !== true;
}

/**
 * Enforces the authoritative Master vs Normal text-editing boundary:
 * - Single-Line Master boxes: editable ONLY in Master Mode (never on normal pages, even if empty).
 * - Multi-Line Master boxes: NEVER editable in Master Mode (no caret); editable ONLY on normal pages.
 * - Non-text objects (shapes, lines, pictures): never accept text editing.
 */
export function canEditMasterFrameTextInMode(
  frame: Pick<StudioFrame, "kind" | "singleLine">,
  surface: MasterEditingSurface,
): boolean {
  if (isSingleLineMasterTextBox(frame)) return surface === "master";
  if (isMultiLineMasterTextBox(frame)) return surface === "normal";
  return false;
}

/** Page-number fields belong exclusively to Single-Line Master Title Text Boxes. */
export function canPlacePageNumberField(frame: Pick<StudioFrame, "kind" | "singleLine">): boolean {
  return isSingleLineMasterTextBox(frame);
}

/** Manual Link/Unlink translation chains accept Multi-Line Master Text Boxes only. */
export function canParticipateInManualLinkChain(frame: Pick<StudioFrame, "kind" | "singleLine">): boolean {
  return isMultiLineMasterTextBox(frame);
}

// ---------------------------------------------------------------------------
// Double Pages (Structure) vs Facing Pages (Display) & Navigation
// ---------------------------------------------------------------------------

/**
 * Maps a 1-based physical document page to its assigned Master sheet:
 * - Single-page document: always `"single"`.
 * - Double-page document: odd pages (1, 3, 5, ...) -> `"left"`, even pages (2, 4, 6, ...) -> `"right"`.
 */
export function resolveMasterSideForPage(pageNumber1Based: number, doubleSided: boolean): MasterPageSide {
  if (!doubleSided) return "single";
  const page = Math.max(1, Math.floor(pageNumber1Based) || 1);
  return page % 2 === 1 ? "left" : "right";
}

export function masterSheetForSide(
  masterPages: DocumentMasterPages,
  side: MasterPageSide,
): MasterPageSheet {
  return masterPages[side];
}

export interface MasterNavigationState {
  visibleSides: readonly MasterPageSide[];
  /** Bottom navigation indicator: `"1/1"`, `"1-2/2"`, `"1/2"`, or `"2/2"`. */
  label: "1/1" | "1-2/2" | "1/2" | "2/2";
  canStepPrev: boolean;
  canStepNext: boolean;
}

/**
 * InPage-faithful Master Mode display and navigation state.
 * Changing `facingPages` changes presentation only and never alters Master definitions.
 */
export function resolveMasterNavigationState(
  doubleSided: boolean,
  facingPages: boolean,
  activeDoubleSide: "left" | "right" = "left",
): MasterNavigationState {
  if (!doubleSided) {
    return {
      visibleSides: ["single"],
      label: "1/1",
      canStepPrev: false,
      canStepNext: false,
    };
  }
  if (facingPages) {
    return {
      visibleSides: ["left", "right"],
      label: "1-2/2",
      canStepPrev: false,
      canStepNext: false,
    };
  }
  if (activeDoubleSide === "right") {
    return {
      visibleSides: ["right"],
      label: "2/2",
      canStepPrev: true,
      canStepNext: false,
    };
  }
  return {
    visibleSides: ["left"],
    label: "1/2",
    canStepPrev: false,
    canStepNext: true,
  };
}

/**
 * Dedicated 2-up spread geometry for Master Mode when Double Pages + Facing Pages ON.
 * Unlike normal-document `facingSlot` (which centers page 1 alone on row 0),
 * Master Mode renders Left Master (Page 1) and Right Master (Page 2) side by side on row 0.
 */
export function masterFacingPadding(pageWidthPx: number): number {
  return pageWidthPx / 7;
}

export function masterFacingSlot(
  side: "left" | "right",
  pageSize: { width: number; height: number },
): { x: number; y: number } {
  const pad = masterFacingPadding(pageSize.width);
  return {
    x: side === "left" ? pad : pad + pageSize.width,
    y: pad,
  };
}

export function masterFacingExtent(pageSize: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const pad = masterFacingPadding(pageSize.width);
  return {
    width: 2 * pageSize.width + 2 * pad,
    height: pageSize.height + 2 * pad,
  };
}

// ---------------------------------------------------------------------------
// Automatic Side-Specific Page Numbering Foundation
// ---------------------------------------------------------------------------

export function frameContainsPageNumberToken(text: string): boolean {
  return text.includes(PAGE_NUMBER_TOKEN) || text.includes(TOTAL_PAGES_TOKEN);
}

export function formatPageNumberDigits(value: number, script: PageNumberScript): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  const ascii = String(safe);
  if (script === "english") return ascii;
  return ascii.replace(/[0-9]/g, (digit) => URDU_DIGITS[Number(digit)]);
}

const ROMAN_NUMERALS: ReadonlyArray<readonly [number, string]> = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

export function formatRomanNumeral(value: number, uppercase: boolean): string {
  const safe = Math.floor(Number.isFinite(value) ? value : 0);
  if (safe < 1 || safe > 3999) return String(Math.max(0, safe));
  let remainder = safe;
  let out = "";
  for (const [n, sym] of ROMAN_NUMERALS) {
    while (remainder >= n) {
      out += sym;
      remainder -= n;
    }
  }
  return uppercase ? out : out.toLowerCase();
}

export function formatPageNumber(value: number, style: PageNumberStyle): string {
  switch (style) {
    case "roman-lower":
      return formatRomanNumeral(value, false);
    case "roman-upper":
      return formatRomanNumeral(value, true);
    case "urdu":
      return formatPageNumberDigits(value, "urdu");
    case "decimal":
    default:
      return formatPageNumberDigits(value, "english");
  }
}

export function resolveEffectivePageNumberStyle(
  pageNumberStyle: PageNumberStyle | undefined,
  frameScript: PageNumberScript | undefined,
  defaultScript: PageNumberScript,
): PageNumberStyle {
  if (pageNumberStyle) return pageNumberStyle;
  const script = frameScript ?? defaultScript;
  return script === "urdu" ? "urdu" : "decimal";
}

export function resolveDisplayedPageNumber(
  physicalPage1Based: number,
  firstPageNumber = 1,
): number {
  const page = Math.max(1, Math.floor(physicalPage1Based) || 1);
  const start = Number.isInteger(firstPageNumber) && firstPageNumber >= 1 ? firstPageNumber : 1;
  return start - 1 + page;
}

/**
 * Resolves dynamic `{{PAGE}}` and `{{PAGES}}` tokens in a Single-Line Master box
 * for a given physical document page. Left and Right fields resolve independently
 * with zero manual linking required.
 */
export function resolveMasterSingleLineText(
  frame: Pick<MasterFrame, "kind" | "singleLine" | "text" | "pageNumberScript">,
  options: {
    physicalPage: number;
    totalPages: number;
    firstPageNumber?: number;
    defaultScript: PageNumberScript;
    pageNumberStyle?: PageNumberStyle;
  },
): string {
  if (!isSingleLineMasterTextBox(frame)) return "";
  if (!frameContainsPageNumberToken(frame.text)) return frame.text;
  const style = resolveEffectivePageNumberStyle(
    options.pageNumberStyle,
    frame.pageNumberScript,
    options.defaultScript,
  );
  const displayedPage = resolveDisplayedPageNumber(options.physicalPage, options.firstPageNumber);
  const displayedTotal = resolveDisplayedPageNumber(Math.max(1, options.totalPages), options.firstPageNumber);
  return frame.text
    .replaceAll(PAGE_NUMBER_TOKEN, formatPageNumber(displayedPage, style))
    .replaceAll(TOTAL_PAGES_TOKEN, formatPageNumber(displayedTotal, style));
}

/**
 * Resolves both text AND inline character runs (`textRuns`) of a Single-Line Master box
 * for a physical page, preserving every run's authored font/size/bold/italic/color.
 */
export function resolveMasterSingleLineResolvedRuns(
  frame: Pick<MasterFrame, "kind" | "singleLine" | "text" | "textRuns" | "pageNumberScript">,
  options: {
    physicalPage: number;
    totalPages: number;
    firstPageNumber?: number;
    defaultScript: PageNumberScript;
    pageNumberStyle?: PageNumberStyle;
  },
): { text: string; textRuns?: FrameTextRun[] } {
  if (!isSingleLineMasterTextBox(frame)) return { text: "" };
  const style = resolveEffectivePageNumberStyle(
    options.pageNumberStyle,
    frame.pageNumberScript,
    options.defaultScript,
  );
  const displayedPage = resolveDisplayedPageNumber(options.physicalPage, options.firstPageNumber);
  const displayedTotal = resolveDisplayedPageNumber(Math.max(1, options.totalPages), options.firstPageNumber);
  return resolveSingleLineRunsForPage(frame.text, frame.textRuns, (token) =>
    token === PAGE_NUMBER_TOKEN
      ? formatPageNumber(displayedPage, style)
      : formatPageNumber(displayedTotal, style),
  );
}

/**
 * Lists resolved page-number texts for a specific physical page.
 * If the assigned Master side has no page-number Single-Line box, returns `[]`
 * (that side displays no page number).
 */
export function resolvePageNumberFieldsForPage(options: {
  masterPages: DocumentMasterPages;
  doubleSided: boolean;
  physicalPage: number;
  totalPages: number;
  firstPageNumber?: number;
  pageNumberStyle?: PageNumberStyle;
}): Array<{ masterFrameId: string; side: MasterPageSide; resolvedText: string }> {
  const side = resolveMasterSideForPage(options.physicalPage, options.doubleSided);
  if (isMasterSideDeleted(options.masterPages, side)) return [];
  const sheet = masterSheetForSide(options.masterPages, side);
  const results: Array<{ masterFrameId: string; side: MasterPageSide; resolvedText: string }> = [];
  for (const frame of sheet.frames) {
    if (!canPlacePageNumberField(frame) || !frameContainsPageNumberToken(frame.text)) continue;
    results.push({
      masterFrameId: frame.id,
      side,
      resolvedText: resolveMasterSingleLineText(frame, {
        physicalPage: options.physicalPage,
        totalPages: options.totalPages,
        firstPageNumber: options.firstPageNumber,
        defaultScript: options.masterPages.defaultNumberScript,
        pageNumberStyle: options.pageNumberStyle,
      }),
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Explicit Link Chain Data Operations (Multi-Line Master Frames Only)
// ---------------------------------------------------------------------------

function slotKey(slot: MasterSlotRef): string {
  return `${slot.side}::${slot.masterFrameId}`;
}

export function findMasterFrame(
  masterPages: DocumentMasterPages,
  ref: MasterSlotRef,
): MasterFrame | null {
  return masterPages[ref.side].frames.find((frame) => frame.id === ref.masterFrameId) ?? null;
}

export function findChainForMasterSlot(
  masterPages: DocumentMasterPages,
  ref: MasterSlotRef,
): { chain: MasterLinkChain; chainIndex: number; slotIndex: number } | null {
  for (let chainIndex = 0; chainIndex < masterPages.linkChains.length; chainIndex += 1) {
    const chain = masterPages.linkChains[chainIndex];
    const slotIndex = chain.slots.findIndex(
      (slot) => slot.side === ref.side && slot.masterFrameId === ref.masterFrameId,
    );
    if (slotIndex >= 0) return { chain, chainIndex, slotIndex };
  }
  return null;
}

export type LinkMasterFramesResult =
  | {
      ok: true;
      masterPages: DocumentMasterPages;
      storyId: string;
      /** Non-null when joining two existing chains; callers merge this story's text into `storyId`. */
      absorbedStoryId: string | null;
    }
  | {
      ok: false;
      reason:
        | "same-frame"
        | "frame-not-found"
        | "not-multi-line"
        | "side-mismatch"
        | "cycle"
        | "already-has-outgoing"
        | "already-has-incoming";
    };

/**
 * Pure, cycle-safe explicit linking of two Multi-Line Master Text Boxes (`from -> to`).
 * Enforces explicit sequence integrity without mutating inputs or discarding story IDs.
 */
export function linkMasterFrames(
  masterPages: DocumentMasterPages,
  from: MasterSlotRef,
  to: MasterSlotRef,
  createIds: () => { chainId: string; storyId: string },
): LinkMasterFramesResult {
  if (from.side === to.side && from.masterFrameId === to.masterFrameId) {
    return { ok: false, reason: "same-frame" };
  }
  const fromFrame = findMasterFrame(masterPages, from);
  const toFrame = findMasterFrame(masterPages, to);
  if (!fromFrame || !toFrame) return { ok: false, reason: "frame-not-found" };
  if (!canParticipateInManualLinkChain(fromFrame) || !canParticipateInManualLinkChain(toFrame)) {
    return { ok: false, reason: "not-multi-line" };
  }
  if (
    (from.side === "single" && to.side !== "single") ||
    (from.side !== "single" && to.side === "single")
  ) {
    return { ok: false, reason: "side-mismatch" };
  }

  const fromFound = findChainForMasterSlot(masterPages, from);
  const toFound = findChainForMasterSlot(masterPages, to);

  if (fromFound && toFound && fromFound.chainIndex === toFound.chainIndex) {
    return { ok: false, reason: "cycle" };
  }
  if (fromFound && fromFound.slotIndex !== fromFound.chain.slots.length - 1) {
    return { ok: false, reason: "already-has-outgoing" };
  }
  if (toFound && toFound.slotIndex !== 0) {
    return { ok: false, reason: "already-has-incoming" };
  }

  const nextChains = masterPages.linkChains.map((chain) => ({
    ...chain,
    slots: chain.slots.map((slot) => ({ ...slot })),
  }));

  if (!fromFound && !toFound) {
    const { chainId, storyId } = createIds();
    nextChains.push({
      id: chainId,
      storyId,
      slots: [{ ...from }, { ...to }],
      repeatAcrossPages: true,
    });
    return {
      ok: true,
      masterPages: { ...masterPages, linkChains: nextChains },
      storyId,
      absorbedStoryId: null,
    };
  }

  if (fromFound && !toFound) {
    const target = nextChains[fromFound.chainIndex];
    target.slots.push({ ...to });
    return {
      ok: true,
      masterPages: { ...masterPages, linkChains: nextChains },
      storyId: target.storyId,
      absorbedStoryId: null,
    };
  }

  if (!fromFound && toFound) {
    const target = nextChains[toFound.chainIndex];
    target.slots.unshift({ ...from });
    return {
      ok: true,
      masterPages: { ...masterPages, linkChains: nextChains },
      storyId: target.storyId,
      absorbedStoryId: null,
    };
  }

  // Joining tail of `fromFound.chain` to head of `toFound.chain`.
  const upstream = nextChains[fromFound!.chainIndex];
  const downstream = nextChains[toFound!.chainIndex];
  upstream.slots.push(...downstream.slots);
  const absorbedStoryId = downstream.storyId;
  nextChains.splice(toFound!.chainIndex, 1);
  return {
    ok: true,
    masterPages: { ...masterPages, linkChains: nextChains },
    storyId: upstream.storyId,
    absorbedStoryId,
  };
}

/**
 * Safely unlinks a frame from its chain without discarding the underlying story ID.
 * If removing the frame leaves fewer than 2 slots in a chain, the chain is collapsed
 * while returning `preservedStoryId` so callers retain the text safely.
 */
export function unlinkMasterFrame(
  masterPages: DocumentMasterPages,
  target: MasterSlotRef,
): {
  masterPages: DocumentMasterPages;
  unlinked: boolean;
  preservedStoryId: string | null;
} {
  const found = findChainForMasterSlot(masterPages, target);
  if (!found) {
    return { masterPages, unlinked: false, preservedStoryId: null };
  }
  const preservedStoryId = found.chain.storyId;
  const remainingSlots = found.chain.slots.filter(
    (slot) => !(slot.side === target.side && slot.masterFrameId === target.masterFrameId),
  );
  const nextChains = masterPages.linkChains
    .map((chain, index) => {
      if (index !== found.chainIndex) return chain;
      return { ...chain, slots: remainingSlots };
    })
    .filter((chain) => chain.slots.length >= 2);
  return {
    masterPages: { ...masterPages, linkChains: nextChains },
    unlinked: true,
    preservedStoryId,
  };
}

// ---------------------------------------------------------------------------
// Acyclic Page-Count Foundation (Never Mutates userMinimumPages)
// ---------------------------------------------------------------------------

export interface DocumentPageCountInputs {
  /** Persisted user-defined floor (never mutated by derived flow engines). */
  userMinimumPages: number;
  /** Measured from main Arabic TipTap story alone. */
  liveMainStoryPages: number;
  /** Highest page index among normal document `frames` (minimum 1). */
  normalObjectMaxPage: number;
  /** Purely derived from linked translation stories + Master geometry. */
  derivedLinkedFlowPages: number;
  /**
   * Optional originating-page accessibility floor (Phase 2).
   * Guarantees that Master Page changes reducing derived pagination can never
   * make the user's originating physical page inaccessible.
   */
  preservedPageFloor?: number;
}

export interface ResolvedDocumentPageCount {
  effectivePageCount: number;
  capped: boolean;
  /** Pages demanded beyond `maxPages` (0 when within cap). */
  oversetByPages: number;
  /** Uncapped demand across all independent inputs. */
  rawRequiredPages: number;
}

function safePositivePageCount(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.floor(value));
}

/**
 * Deterministic, acyclic combination of the independent page-count sources.
 * Does not modify `userMinimumPages` and preserves `preservedPageFloor` whenever
 * an originating physical page must remain accessible after Master reflow.
 */
export function resolveEffectivePageCount(
  inputs: DocumentPageCountInputs,
  maxPages = EDITOR_MAX_PAGES,
): ResolvedDocumentPageCount {
  const cap = safePositivePageCount(maxPages);
  const rawRequiredPages = Math.max(
    safePositivePageCount(inputs.userMinimumPages),
    safePositivePageCount(inputs.liveMainStoryPages),
    safePositivePageCount(inputs.normalObjectMaxPage),
    safePositivePageCount(inputs.derivedLinkedFlowPages),
    inputs.preservedPageFloor !== undefined ? safePositivePageCount(inputs.preservedPageFloor) : 1,
  );
  const effectivePageCount = Math.min(cap, rawRequiredPages);
  const oversetByPages = Math.max(0, rawRequiredPages - cap);
  return {
    effectivePageCount,
    capped: oversetByPages > 0,
    oversetByPages,
    rawRequiredPages,
  };
}

/**
 * Logical navigation snapshot captured immediately before entering Master Mode
 * so exiting Master Mode always restores the exact originating physical page
 * (independent of `firstPageNumber` and robust to pagination/zoom reflow).
 */
export interface MasterReturnPageContext {
  /** 1-based physical document page index (never adjusted by firstPageNumber). */
  physicalPage: number;
  /** Vertical ratio inside the originating sheet in [0, 0.98], or -1 for sheet top. */
  inPageFraction: number;
  /** Fallback raw scroll position (used only in non-layout environments like unit tests). */
  fallbackScrollTop: number;
  fallbackScrollLeft: number;
  /** Whether the document was in Facing Pages spread display on entry. */
  wasFacing: boolean;
}

/**
 * Auto-focuses the governing Left (odd) or Right (even) Master side when
 * entering Master Mode in a Double Pages document with Facing Pages OFF.
 */
export function resolveMasterEntrySideForPage(
  physicalPage: number,
  doubleSided: boolean,
): "left" | "right" {
  if (!doubleSided) return "left";
  const safePage = safePositivePageCount(physicalPage);
  return safePage % 2 === 1 ? "left" : "right";
}

/**
 * Resolves the physical page to restore upon exiting Master Mode.
 * Clamped safely within `[1, availablePageCount]`; combined with `preservedPageFloor`,
 * `availablePageCount` is guaranteed `>= context.physicalPage`.
 */
export function resolveMasterReturnTargetPage(
  context: Pick<MasterReturnPageContext, "physicalPage">,
  availablePageCount: number,
): number {
  const maxPage = safePositivePageCount(availablePageCount);
  const origin = safePositivePageCount(context.physicalPage);
  return Math.max(1, Math.min(maxPage, origin));
}

// ---------------------------------------------------------------------------
// Legacy `settings.headerFooter` -> Unified Master Page Migration Adapter
// ---------------------------------------------------------------------------

/**
 * Returns true if legacy `settings.headerFooter` contains active repeating text
 * or page numbers that should migrate into the single Master Page system.
 */
export function hasLegacyHeaderFooterContent(
  settings: Pick<DocumentStudioSettings, "headerFooter">,
  docTitle = "",
): boolean {
  const hf = settings.headerFooter;
  const hasHeader =
    hf.headerEnabled &&
    (hf.headerMode === "custom" ? hf.headerText.trim().length > 0 : docTitle.trim().length > 0);
  const hasFooterText = hf.footerEnabled && hf.footerText.trim().length > 0;
  const hasFooterPageNum = hf.footerEnabled && hf.pageNumbers !== "none";
  return hasHeader || hasFooterText || hasFooterPageNum;
}

/**
 * Lossless one-way adapter converting legacy `settings.headerFooter` into
 * Single-Line Master Title Text Boxes so Qalam Page maintains ONE authoritative
 * Master-based header/footer system without discarding older document data.
 *
 * Pure function — never mutates existing settings on read.
 */
export function migrateLegacyHeaderFooterToMasterPages(
  settings: DocumentStudioSettings,
  dir: "rtl" | "ltr" = "rtl",
  docTitle = "",
): DocumentMasterPages {
  const doubleSided = settings.page.doubleSided === true;
  const base = createEmptyMasterPages(doubleSided, dir);
  if (!hasLegacyHeaderFooterContent(settings, docTitle)) return base;

  const layout = resolvePageLayout({
    size: settings.page.size,
    orientation: settings.page.orientation,
    marginPreset: settings.page.margins.preset,
    customMargins: settings.page.margins,
    customSizeMm: settings.page.customSizeMm,
  });
  const physical = resolvePhysicalMargins(layout.margins, dir);
  const contentWidthMm = Math.max(20, layout.widthMm - physical.leftMm - physical.rightMm);
  const boxHeightMm = 7;
  const hf = settings.headerFooter;
  const numberScript: PageNumberScript = dir === "rtl" ? "urdu" : "english";

  const makeSheetFrames = (sidePrefix: string): MasterFrame[] => {
    const frames: MasterFrame[] = [];
    const headerText =
      hf.headerEnabled
        ? hf.headerMode === "custom"
          ? hf.headerText.trim()
          : docTitle.trim()
        : "";
    if (headerText) {
      frames.push({
        id: `mf-legacy-header-${sidePrefix}`,
        kind: "text",
        page: 1,
        xMm: physical.leftMm,
        yMm: Math.max(2, (physical.topMm - boxHeightMm) / 2),
        wMm: contentWidthMm,
        hMm: boxHeightMm,
        flip: false,
        text: headerText,
        singleLine: true,
        dir,
        textAlign: "center",
        typography: { ...settings.typography, bodyFontSizePt: 10 },
        textColor: "#444444",
      });
    }

    if (hf.footerEnabled) {
      const footerParts: string[] = [];
      if (hf.footerText.trim()) footerParts.push(hf.footerText.trim());
      if (hf.pageNumbers === "current") footerParts.push(PAGE_NUMBER_TOKEN);
      else if (hf.pageNumbers === "current-total") {
        footerParts.push(`${PAGE_NUMBER_TOKEN} / ${TOTAL_PAGES_TOKEN}`);
      }
      if (footerParts.length > 0) {
        frames.push({
          id: `mf-legacy-footer-${sidePrefix}`,
          kind: "text",
          page: 1,
          xMm: physical.leftMm,
          yMm: Math.max(
            0,
            layout.heightMm - physical.bottomMm + Math.max(1, (physical.bottomMm - boxHeightMm) / 2),
          ),
          wMm: contentWidthMm,
          hMm: boxHeightMm,
          flip: false,
          text: footerParts.join(" — "),
          singleLine: true,
          dir,
          textAlign: "center",
          pageNumberScript: numberScript,
          typography: { ...settings.typography, bodyFontSizePt: 10 },
          textColor: "#444444",
        });
      }
    }
    return frames;
  };

  if (doubleSided) {
    return {
      ...base,
      left: { frames: makeSheetFrames("left") },
      right: { frames: makeSheetFrames("right") },
    };
  }
  return {
    ...base,
    single: { frames: makeSheetFrames("single") },
  };
}

// ---------------------------------------------------------------------------
// Strict Structural Validators
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidInsets(value: unknown): value is FrameTextInsetsMm {
  if (!isRecord(value)) return false;
  for (const key of ["topMm", "rightMm", "bottomMm", "leftMm"] as const) {
    const n = value[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return false;
  }
  return true;
}

export function isValidMasterCharacterFormat(value: unknown): value is MasterCharacterFormat {
  if (!isRecord(value)) return false;
  if (value.fontFamily !== undefined && (typeof value.fontFamily !== "string" || value.fontFamily.length > 160)) return false;
  if (value.fontId !== undefined && (typeof value.fontId !== "string" || value.fontId.length > 120)) return false;
  if (value.fontSizePt !== undefined && (typeof value.fontSizePt !== "number" || !Number.isFinite(value.fontSizePt) || value.fontSizePt < 4 || value.fontSizePt > 400)) return false;
  if (value.bold !== undefined && typeof value.bold !== "boolean") return false;
  if (value.italic !== undefined && typeof value.italic !== "boolean") return false;
  if (value.underline !== undefined && typeof value.underline !== "boolean") return false;
  if (value.color !== undefined && normalizeSafeHex(value.color) === null) return false;
  if (value.letterSpacingPt !== undefined && (typeof value.letterSpacingPt !== "number" || !Number.isFinite(value.letterSpacingPt) || Math.abs(value.letterSpacingPt) > 100)) return false;
  if (value.script !== undefined && !["urdu", "arabic", "latin", "auto"].includes(String(value.script))) return false;
  if (value.dir !== undefined && value.dir !== "rtl" && value.dir !== "ltr") return false;
  return true;
}

export function isValidMasterParagraphFormat(value: unknown): value is MasterParagraphFormat {
  if (!isRecord(value)) return false;
  if (value.align !== undefined && !["left", "center", "right", "justify", "justify-all"].includes(String(value.align))) return false;
  if (value.dir !== undefined && value.dir !== "rtl" && value.dir !== "ltr") return false;
  if (value.spaceBeforePt !== undefined && (typeof value.spaceBeforePt !== "number" || !Number.isFinite(value.spaceBeforePt) || value.spaceBeforePt < 0 || value.spaceBeforePt > 200)) return false;
  if (value.spaceAfterPt !== undefined && (typeof value.spaceAfterPt !== "number" || !Number.isFinite(value.spaceAfterPt) || value.spaceAfterPt < 0 || value.spaceAfterPt > 200)) return false;
  if (value.firstLineIndentMm !== undefined && (typeof value.firstLineIndentMm !== "number" || !Number.isFinite(value.firstLineIndentMm) || Math.abs(value.firstLineIndentMm) > 200)) return false;
  if (value.startIndentMm !== undefined && (typeof value.startIndentMm !== "number" || !Number.isFinite(value.startIndentMm) || value.startIndentMm < 0 || value.startIndentMm > 200)) return false;
  if (value.endIndentMm !== undefined && (typeof value.endIndentMm !== "number" || !Number.isFinite(value.endIndentMm) || value.endIndentMm < 0 || value.endIndentMm > 200)) return false;
  return true;
}

export function validateMasterFrame(raw: unknown): MasterFrame {
  if (!isRecord(raw)) throw new Error("Invalid Master frame object.");
  if (
    typeof raw.id !== "string" ||
    !raw.id.trim() ||
    raw.id.length > 160 ||
    typeof raw.kind !== "string" ||
    !VALID_FRAME_KINDS.has(raw.kind as FrameKind) ||
    raw.page !== 1 ||
    typeof raw.xMm !== "number" ||
    !Number.isFinite(raw.xMm) ||
    Math.abs(raw.xMm) > 2000 ||
    typeof raw.yMm !== "number" ||
    !Number.isFinite(raw.yMm) ||
    Math.abs(raw.yMm) > 2000 ||
    typeof raw.wMm !== "number" ||
    !Number.isFinite(raw.wMm) ||
    raw.wMm <= 0 ||
    raw.wMm > 2000 ||
    typeof raw.hMm !== "number" ||
    !Number.isFinite(raw.hMm) ||
    raw.hMm <= 0 ||
    raw.hMm > 2000 ||
    typeof raw.flip !== "boolean" ||
    typeof raw.text !== "string"
  ) {
    throw new Error("Invalid Master frame geometry or identity.");
  }
  if (raw.singleLine !== undefined && typeof raw.singleLine !== "boolean") {
    throw new Error("Invalid Master frame singleLine flag.");
  }
  // Authoritative rule: Multi-Line Master boxes never store text inside Master definitions.
  if (raw.kind === "text" && raw.singleLine !== true && raw.text.length > 0) {
    throw new Error("Multi-Line Master Text Boxes cannot store text inside Master definitions.");
  }
  if (raw.dir !== undefined && raw.dir !== "rtl" && raw.dir !== "ltr") {
    throw new Error("Invalid Master frame direction.");
  }
  if (raw.textInsetsMm !== undefined && !isValidInsets(raw.textInsetsMm)) {
    throw new Error("Invalid Master frame text insets.");
  }
  if (
    raw.pageNumberScript !== undefined &&
    raw.pageNumberScript !== "urdu" &&
    raw.pageNumberScript !== "english"
  ) {
    throw new Error("Invalid Master frame page number script.");
  }
  if (raw.characterFormat !== undefined && !isValidMasterCharacterFormat(raw.characterFormat)) {
    throw new Error("Invalid Master frame character format.");
  }
  if (raw.paragraphFormat !== undefined && !isValidMasterParagraphFormat(raw.paragraphFormat)) {
    throw new Error("Invalid Master frame paragraph format.");
  }
  if (raw.borderColor !== undefined && normalizeSafeHex(raw.borderColor) === null) {
    throw new Error("Invalid Master frame border color.");
  }
  if (raw.backgroundColor !== undefined && normalizeSafeHex(raw.backgroundColor) === null) {
    throw new Error("Invalid Master frame background color.");
  }
  if (raw.textColor !== undefined && normalizeSafeHex(raw.textColor) === null) {
    throw new Error("Invalid Master frame text color.");
  }
  if (raw.borderPattern !== undefined && !isValidBorderPattern(raw.borderPattern)) {
    throw new Error("Invalid Master frame border pattern.");
  }
  if (raw.paragraphAligns !== undefined && !isParagraphAlignList(raw.paragraphAligns)) {
    throw new Error("Invalid Master frame paragraph alignment.");
  }
  if (raw.textRuns !== undefined && !isValidFrameTextRuns(raw.textRuns)) {
    throw new Error("Invalid Master frame inline text runs.");
  }
  if (!validRunAroundFields(raw)) {
    throw new Error("Invalid Master frame Run Around fields.");
  }
  return raw as unknown as MasterFrame;
}

export function validateMasterPages(raw: unknown): DocumentMasterPages {
  if (!isRecord(raw) || raw.version !== 1) {
    throw new Error("Invalid Master Pages version or container.");
  }
  if (raw.mode !== "single" && raw.mode !== "double-sided") {
    throw new Error("Invalid Master Pages mode.");
  }
  if (raw.defaultNumberScript !== "urdu" && raw.defaultNumberScript !== "english") {
    throw new Error("Invalid Master Pages numeral script.");
  }
  const validateSheet = (sheetRaw: unknown, sideName: MasterPageSide): MasterPageSheet => {
    if (!isRecord(sheetRaw) || !Array.isArray(sheetRaw.frames)) {
      throw new Error(`Invalid Master sheet "${sideName}".`);
    }
    const seen = new Set<string>();
    const frames = sheetRaw.frames.map((item) => {
      const frame = validateMasterFrame(item);
      if (seen.has(frame.id)) throw new Error(`Duplicate Master frame ID "${frame.id}" on "${sideName}".`);
      seen.add(frame.id);
      return frame;
    });
    return { frames };
  };

  const single = validateSheet(raw.single, "single");
  const left = validateSheet(raw.left, "left");
  const right = validateSheet(raw.right, "right");

  if (!Array.isArray(raw.linkChains)) {
    throw new Error("Invalid Master Pages linkChains.");
  }

  let deletedSides: Partial<Record<MasterPageSide, boolean>> | undefined;
  if (raw.deletedSides !== undefined) {
    if (!isRecord(raw.deletedSides)) throw new Error("Invalid Master Pages deletedSides.");
    const parsed: Partial<Record<MasterPageSide, boolean>> = {};
    for (const key of ["single", "left", "right"] as const) {
      const value = raw.deletedSides[key];
      if (value !== undefined) {
        if (typeof value !== "boolean") throw new Error(`Invalid deletedSides flag for "${key}".`);
        if (value) parsed[key] = true;
      }
    }
    if (Object.keys(parsed).length > 0) deletedSides = parsed;
  }

  const master: DocumentMasterPages = {
    version: 1,
    mode: raw.mode,
    defaultNumberScript: raw.defaultNumberScript,
    single,
    left,
    right,
    linkChains: [],
    ...(deletedSides ? { deletedSides } : {}),
  };

  const seenChainIds = new Set<string>();
  const seenStoryIds = new Set<string>();
  const seenSlots = new Set<string>();

  for (const chainRaw of raw.linkChains) {
    if (
      !isRecord(chainRaw) ||
      typeof chainRaw.id !== "string" ||
      !chainRaw.id.trim() ||
      typeof chainRaw.storyId !== "string" ||
      !chainRaw.storyId.trim() ||
      typeof chainRaw.repeatAcrossPages !== "boolean" ||
      !Array.isArray(chainRaw.slots) ||
      chainRaw.slots.length < 2
    ) {
      throw new Error("Invalid Master link chain.");
    }
    if (seenChainIds.has(chainRaw.id)) throw new Error(`Duplicate chain ID "${chainRaw.id}".`);
    if (seenStoryIds.has(chainRaw.storyId)) throw new Error(`Duplicate story ID "${chainRaw.storyId}".`);
    seenChainIds.add(chainRaw.id);
    seenStoryIds.add(chainRaw.storyId);

    const slots: MasterSlotRef[] = [];
    let usesSingle: boolean | null = null;
    for (const slotRaw of chainRaw.slots) {
      if (
        !isRecord(slotRaw) ||
        (slotRaw.side !== "single" && slotRaw.side !== "left" && slotRaw.side !== "right") ||
        typeof slotRaw.masterFrameId !== "string" ||
        !slotRaw.masterFrameId.trim()
      ) {
        throw new Error("Invalid Master link slot reference.");
      }
      const ref: MasterSlotRef = { side: slotRaw.side, masterFrameId: slotRaw.masterFrameId };
      const frame = findMasterFrame(master, ref);
      if (!frame) throw new Error(`Link chain references missing frame "${ref.masterFrameId}".`);
      if (!canParticipateInManualLinkChain(frame)) {
        throw new Error(`Link chain frame "${ref.masterFrameId}" must be a Multi-Line text box.`);
      }
      const isSingle = ref.side === "single";
      if (usesSingle === null) usesSingle = isSingle;
      else if (usesSingle !== isSingle) {
        throw new Error("Link chain cannot mix single-sided and double-sided Master frames.");
      }
      const key = slotKey(ref);
      if (seenSlots.has(key)) {
        throw new Error(`Master frame "${ref.masterFrameId}" appears more than once in link chains.`);
      }
      seenSlots.add(key);
      slots.push(ref);
    }

    master.linkChains.push({
      id: chainRaw.id,
      storyId: chainRaw.storyId,
      slots,
      repeatAcrossPages: chainRaw.repeatAcrossPages,
    });
  }

  return master;
}
