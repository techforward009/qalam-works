/**
 * Qalam Page — Independent Master & Shared Translation Story Storage (Phase 1).
 *
 * Design guarantees:
 * 1. A single Master Multi-Line Text Box (`masterFrameId`) uses ONE shared
 *    continuous `LinkedStory` across ALL of its repeated normal-page instances
 *    (`masterBoxStories[masterFrameId]`) — NEVER per-page `masterFrameId::page`
 *    duplicates.
 * 2. Two distinct Master Multi-Line Text Boxes (`mf-1` and `mf-2`) have separate
 *    independent stories (`masterBoxStories["mf-1"]` vs `masterBoxStories["mf-2"]`).
 *    Merely sharing a Master Page never auto-links different boxes together.
 * 3. Manually linked chains (future manual Link/Unlink) store one continuous story
 *    per chain in `linkedStories[chain.storyId]`.
 * 4. The main Arabic TipTap story (`DocumentRecord.content`) remains strictly
 *    isolated from all Master Multi-Line stories.
 * 5. Paragraph + optional character-run structures support full Character,
 *    Paragraph, and Object formatting progressively without future schema rewrites.
 */

import type { DocumentStudioSettings } from "./documentSettings";
import type { ParagraphAlign } from "./paragraphAlign";
import { normalizeSafeHex } from "./studioColors";
import {
  isMultiLineMasterTextBox,
  isValidMasterCharacterFormat,
  isValidMasterParagraphFormat,
  MASTER_TEXT_FRAME_NON_EMPTY_WARNING_EN,
  MASTER_TEXT_FRAME_NON_EMPTY_WARNING_UR,
  type DocumentMasterPages,
  type MasterCharacterFormat,
  type MasterFrame,
  type MasterPageSide,
  type MasterParagraphFormat,
} from "./masterPages";

export interface StoryCharacterRun {
  text: string;
  format?: MasterCharacterFormat;
}

export interface StoryParagraph {
  /** Canonical paragraph text (always preserved; matches joined `runs` when runs are present). */
  text: string;
  /** Optional rich character-level runs for future per-word formatting. */
  runs?: StoryCharacterRun[];
  align?: ParagraphAlign;
  dir?: "rtl" | "ltr";
  format?: MasterParagraphFormat;
}

/**
 * Single continuous text story stored ONCE at document level, completely separate
 * from repeated Master Frame geometry.
 */
export interface LinkedStory {
  id: string;
  paragraphs: StoryParagraph[];
  typography?: DocumentStudioSettings["typography"];
  characterFormat?: MasterCharacterFormat;
  paragraphFormat?: MasterParagraphFormat;
  textColor?: string;
}

export interface DocumentMasterStories {
  /** Keyed by `MasterLinkChain.storyId` for explicit manually linked chains. */
  linkedStories: Record<string, LinkedStory>;
  /**
   * Keyed by `masterFrameId` (NOT per-page!).
   * Every repeated normal-page instance of the same Multi-Line Master Object
   * shares ONE continuous story here. Distinct Master Objects stay separate.
   */
  masterBoxStories: Record<string, LinkedStory>;
}

export function createEmptyMasterStories(): DocumentMasterStories {
  return {
    linkedStories: {},
    masterBoxStories: {},
  };
}

export function hasAnyMasterStories(stories: DocumentMasterStories | null | undefined): boolean {
  if (!stories) return false;
  return (
    Object.values(stories.linkedStories).some((s) => linkedStoryPlainText(s).length > 0) ||
    Object.values(stories.masterBoxStories).some((s) => linkedStoryPlainText(s).length > 0)
  );
}

export function createEmptyLinkedStory(id: string, dir: "rtl" | "ltr" = "rtl"): LinkedStory {
  return {
    id,
    paragraphs: [{ text: "", dir }],
  };
}

export function paragraphPlainText(paragraph: StoryParagraph): string {
  if (paragraph.runs && paragraph.runs.length > 0) {
    return paragraph.runs.map((run) => run.text).join("");
  }
  return paragraph.text;
}

export function linkedStoryPlainText(story: Pick<LinkedStory, "paragraphs">): string {
  return story.paragraphs.map(paragraphPlainText).join("\n");
}

export function paragraphsFromPlainText(
  text: string,
  dir: "rtl" | "ltr" = "rtl",
  existing?: readonly StoryParagraph[],
): StoryParagraph[] {
  const lines = text.split("\n");
  return lines.map((line, index) => {
    const prev = existing?.[index];
    return {
      text: line,
      ...(prev?.align ? { align: prev.align } : {}),
      dir: prev?.dir ?? dir,
      ...(prev?.format ? { format: prev.format } : {}),
    };
  });
}

export function getMasterBoxStoryText(
  stories: DocumentMasterStories,
  masterFrameId: string,
): string {
  const story = stories.masterBoxStories[masterFrameId];
  return story ? linkedStoryPlainText(story) : "";
}

export function getMasterBoxParagraphAligns(
  stories: DocumentMasterStories,
  masterFrameId: string,
): (ParagraphAlign | undefined)[] | undefined {
  const story = stories.masterBoxStories[masterFrameId];
  if (!story || !story.paragraphs.some((p) => p.align !== undefined)) return undefined;
  return story.paragraphs.map((p) => p.align);
}

/**
 * Updates the ONE shared continuous story for a Multi-Line Master Object (`masterFrameId`).
 * Other Master Objects remain completely untouched.
 */
export function updateMasterBoxStoryText(
  stories: DocumentMasterStories,
  masterFrameId: string,
  fullText: string,
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterStories {
  const existing = stories.masterBoxStories[masterFrameId];
  if (!fullText.length && !existing) return stories;
  const nextStory: LinkedStory = {
    ...(existing ?? createEmptyLinkedStory(masterFrameId, dir)),
    id: masterFrameId,
    paragraphs: paragraphsFromPlainText(fullText, dir, existing?.paragraphs),
  };
  return {
    ...stories,
    masterBoxStories: {
      ...stories.masterBoxStories,
      [masterFrameId]: nextStory,
    },
  };
}

/**
 * Applies per-paragraph alignments for a contiguous slice of paragraphs inside
 * `masterBoxStories[masterFrameId]` without mutating other pages' paragraphs.
 */
export function updateMasterBoxStoryParagraphAligns(
  stories: DocumentMasterStories,
  masterFrameId: string,
  startParagraphIndex: number,
  sliceAligns: readonly (ParagraphAlign | undefined)[] | null,
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterStories {
  const existing = stories.masterBoxStories[masterFrameId] ?? createEmptyLinkedStory(masterFrameId, dir);
  const nextParagraphs = existing.paragraphs.map((p) => ({ ...p }));
  if (sliceAligns === null) {
    for (let i = 0; i < nextParagraphs.length; i += 1) {
      delete nextParagraphs[i].align;
    }
  } else {
    const start = Math.max(0, Math.floor(startParagraphIndex) || 0);
    for (let offset = 0; offset < sliceAligns.length; offset += 1) {
      const idx = start + offset;
      if (idx >= nextParagraphs.length) break;
      const align = sliceAligns[offset];
      if (align) nextParagraphs[idx].align = align;
      else delete nextParagraphs[idx].align;
    }
  }
  return {
    ...stories,
    masterBoxStories: {
      ...stories.masterBoxStories,
      [masterFrameId]: {
        ...existing,
        id: masterFrameId,
        paragraphs: nextParagraphs,
      },
    },
  };
}

/**
 * Updates shared story-level formatting metadata (`typography`, `textColor`)
 * alongside the MasterFrame definition so save/reload and exports stay aligned.
 */
export function updateMasterBoxStoryFormatting(
  stories: DocumentMasterStories,
  masterFrameId: string,
  patch: {
    typography?: DocumentStudioSettings["typography"];
    textColor?: string | undefined;
    hasTextColor?: boolean;
  },
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterStories {
  const existing = stories.masterBoxStories[masterFrameId] ?? createEmptyLinkedStory(masterFrameId, dir);
  const nextStory: LinkedStory = { ...existing, id: masterFrameId };
  if (patch.typography !== undefined) {
    nextStory.typography = { ...patch.typography };
  }
  if (patch.hasTextColor) {
    if (patch.textColor) nextStory.textColor = patch.textColor;
    else delete nextStory.textColor;
  }
  return {
    ...stories,
    masterBoxStories: {
      ...stories.masterBoxStories,
      [masterFrameId]: nextStory,
    },
  };
}

/**
 * Restores both text and per-paragraph alignments for `masterFrameId` atomically
 * (used by Master Story Undo/Redo).
 */
export function restoreMasterBoxStoryState(
  stories: DocumentMasterStories,
  masterFrameId: string,
  fullText: string,
  paragraphAligns: readonly (ParagraphAlign | undefined)[] | undefined,
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterStories {
  const existing = stories.masterBoxStories[masterFrameId] ?? createEmptyLinkedStory(masterFrameId, dir);
  const lines = fullText.split("\n");
  const paragraphs: StoryParagraph[] = lines.map((line, index) => {
    const prev = existing.paragraphs[index];
    const align = paragraphAligns ? paragraphAligns[index] : undefined;
    return {
      text: line,
      ...(align ? { align } : {}),
      dir: prev?.dir ?? dir,
      ...(prev?.format ? { format: prev.format } : {}),
    };
  });
  return {
    ...stories,
    masterBoxStories: {
      ...stories.masterBoxStories,
      [masterFrameId]: {
        ...existing,
        id: masterFrameId,
        paragraphs,
      },
    },
  };
}

/**
 * Copies a non-empty Master Box Story from `fromId` to `toId` when `toId` has
 * no text yet (used when toggling Single <-> Double Sided in Page Setup).
 */
export function migrateMasterBoxStoryId(
  stories: DocumentMasterStories,
  fromId: string,
  toId: string,
): DocumentMasterStories {
  if (fromId === toId) return stories;
  const source = stories.masterBoxStories[fromId];
  if (!source || !linkedStoryPlainText(source).length) return stories;
  const target = stories.masterBoxStories[toId];
  if (target && linkedStoryPlainText(target).length > 0) return stories;
  return {
    ...stories,
    masterBoxStories: {
      ...stories.masterBoxStories,
      [toId]: {
        ...source,
        id: toId,
        paragraphs: source.paragraphs.map((p) => ({ ...p })),
      },
    },
  };
}

/**
 * Removes stories belonging to deleted Master frames (e.g., when a Master Page is deleted).
 */
export function pruneMasterBoxStories(
  stories: DocumentMasterStories,
  removedFrameIds: readonly string[],
): DocumentMasterStories {
  if (!removedFrameIds.length) return stories;
  const removed = new Set(removedFrameIds);
  let changed = false;
  const nextMasterBoxes: Record<string, LinkedStory> = {};
  for (const [id, story] of Object.entries(stories.masterBoxStories)) {
    if (removed.has(id)) {
      changed = true;
      continue;
    }
    nextMasterBoxes[id] = story;
  }
  return changed ? { ...stories, masterBoxStories: nextMasterBoxes } : stories;
}

export type MasterFrameDeletionGuardResult =
  | { allowed: true }
  | {
      allowed: false;
      blockedFrameIds: string[];
      blockedFrames: MasterFrame[];
      messageEn: string;
      messageUr: string;
    };

/**
 * Inspects the ENTIRE underlying shared Story for `masterFrameId` — independent
 * of which document page is currently visible, how many pages the Story spans, or
 * whether any repeated instances are locally suppressed or visually masked.
 *
 * Independent Stories belonging to other Master Multi-Line frames are never
 * inspected here and cannot falsely block deleting `masterFrameId`.
 */
export function masterFrameStoryHasText(
  stories: DocumentMasterStories | null | undefined,
  masterFrameId: string,
  masterPages?: DocumentMasterPages | null,
): boolean {
  if (!stories) return false;
  const boxStory = stories.masterBoxStories[masterFrameId];
  if (boxStory && linkedStoryPlainText(boxStory).length > 0) {
    return true;
  }
  if (masterPages?.linkChains?.length) {
    for (const chain of masterPages.linkChains) {
      if (chain.slots.some((slot) => slot.masterFrameId === masterFrameId)) {
        const linked = stories.linkedStories[chain.storyId];
        if (linked && linkedStoryPlainText(linked).length > 0) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Domain-level deletion guard for ANY mutation of `masterPages[side].frames`.
 * Blocks removing any Multi-Line Master Text Frame whose underlying shared Story
 * contains text anywhere in the document (InPage 2009 safety invariant).
 */
export function guardMasterFramesUpdate(
  prevMasterPages: DocumentMasterPages,
  side: MasterPageSide,
  nextFrames: readonly MasterFrame[],
  stories: DocumentMasterStories | null | undefined,
): MasterFrameDeletionGuardResult {
  const prevFrames = prevMasterPages[side]?.frames ?? [];
  if (!prevFrames.length) return { allowed: true };
  const nextIds = new Set(nextFrames.map((frame) => frame.id));
  const blockedFrames = prevFrames.filter(
    (frame) =>
      isMultiLineMasterTextBox(frame) &&
      !nextIds.has(frame.id) &&
      masterFrameStoryHasText(stories, frame.id, prevMasterPages),
  );
  if (!blockedFrames.length) return { allowed: true };
  return {
    allowed: false,
    blockedFrameIds: blockedFrames.map((f) => f.id),
    blockedFrames,
    messageEn: MASTER_TEXT_FRAME_NON_EMPTY_WARNING_EN,
    messageUr: MASTER_TEXT_FRAME_NON_EMPTY_WARNING_UR,
  };
}

/**
 * Domain-level deletion guard for deleting an entire Master Page side.
 * Blocks deletion if ANY Multi-Line Master Text Frame on that side still owns
 * non-empty shared Story text anywhere in the document.
 */
export function guardMasterSideDeletion(
  masterPages: DocumentMasterPages,
  side: MasterPageSide,
  stories: DocumentMasterStories | null | undefined,
): MasterFrameDeletionGuardResult {
  return guardMasterFramesUpdate(masterPages, side, [], stories);
}

/**
 * Ensures every explicit `MasterLinkChain` has an initialized `LinkedStory`
 * without ever discarding existing story content.
 */
export function ensureStoriesForLinkChains(
  masterPages: DocumentMasterPages,
  stories: DocumentMasterStories,
  dir: "rtl" | "ltr" = "rtl",
): DocumentMasterStories {
  let changed = false;
  const nextLinked: Record<string, LinkedStory> = { ...stories.linkedStories };
  for (const chain of masterPages.linkChains) {
    if (!nextLinked[chain.storyId]) {
      nextLinked[chain.storyId] = createEmptyLinkedStory(chain.storyId, dir);
      changed = true;
    }
  }
  return changed ? { ...stories, linkedStories: nextLinked } : stories;
}

/**
 * Safely merges two linked stories when the user links the tail of one chain
 * to the head of another, guaranteeing zero translation text loss.
 */
export function mergeLinkedStoriesForChainJoin(
  stories: DocumentMasterStories,
  targetStoryId: string,
  absorbedStoryId: string,
): DocumentMasterStories {
  if (targetStoryId === absorbedStoryId) return stories;
  const target = stories.linkedStories[targetStoryId] ?? createEmptyLinkedStory(targetStoryId);
  const absorbed = stories.linkedStories[absorbedStoryId];
  if (!absorbed) return stories;

  const targetHasText = target.paragraphs.some((p) => paragraphPlainText(p).length > 0);
  const absorbedHasText = absorbed.paragraphs.some((p) => paragraphPlainText(p).length > 0);

  let mergedParagraphs: StoryParagraph[];
  if (!targetHasText && absorbedHasText) {
    mergedParagraphs = absorbed.paragraphs.map((p) => ({ ...p }));
  } else if (targetHasText && !absorbedHasText) {
    mergedParagraphs = target.paragraphs.map((p) => ({ ...p }));
  } else if (!targetHasText && !absorbedHasText) {
    mergedParagraphs = target.paragraphs.length ? target.paragraphs.map((p) => ({ ...p })) : [{ text: "" }];
  } else {
    mergedParagraphs = [
      ...target.paragraphs.map((p) => ({ ...p })),
      ...absorbed.paragraphs.map((p) => ({ ...p })),
    ];
  }

  const nextLinked = { ...stories.linkedStories };
  nextLinked[targetStoryId] = { ...target, paragraphs: mergedParagraphs };
  delete nextLinked[absorbedStoryId];
  return { ...stories, linkedStories: nextLinked };
}

/**
 * Extracts ordered plain-text story arrays matching InPage's native `stories: string[][]`
 * layout (Story 0 = main Arabic story, followed by linked translation stories and
 * non-empty Master Multi-Line shared stories).
 */
export function extractOrderedInPageStories(
  mainStoryParagraphs: readonly string[],
  masterPages: DocumentMasterPages,
  stories: DocumentMasterStories,
): string[][] {
  const result: string[][] = [[...mainStoryParagraphs]];
  for (const chain of masterPages.linkChains) {
    const linked = stories.linkedStories[chain.storyId];
    if (!linked) continue;
    const paras = linked.paragraphs.map(paragraphPlainText);
    if (paras.some((p) => p.length > 0)) result.push(paras);
  }
  const masterBoxEntries = Object.values(stories.masterBoxStories).sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  for (const boxStory of masterBoxEntries) {
    const paras = boxStory.paragraphs.map(paragraphPlainText);
    if (paras.some((p) => p.length > 0)) result.push(paras);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Strict Validators
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateStoryParagraph(raw: unknown): StoryParagraph {
  if (!isRecord(raw) || typeof raw.text !== "string") {
    throw new Error("Invalid story paragraph.");
  }
  if (raw.align !== undefined && !["left", "center", "right", "justify", "justify-all"].includes(String(raw.align))) {
    throw new Error("Invalid story paragraph alignment.");
  }
  if (raw.dir !== undefined && raw.dir !== "rtl" && raw.dir !== "ltr") {
    throw new Error("Invalid story paragraph direction.");
  }
  if (raw.format !== undefined && !isValidMasterParagraphFormat(raw.format)) {
    throw new Error("Invalid story paragraph format.");
  }
  if (raw.runs !== undefined) {
    if (!Array.isArray(raw.runs)) throw new Error("Invalid story character runs.");
    for (const run of raw.runs) {
      if (!isRecord(run) || typeof run.text !== "string") {
        throw new Error("Invalid story character run.");
      }
      if (run.format !== undefined && !isValidMasterCharacterFormat(run.format)) {
        throw new Error("Invalid story character run format.");
      }
    }
  }
  return raw as unknown as StoryParagraph;
}

export function validateLinkedStory(raw: unknown): LinkedStory {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id.trim() || !Array.isArray(raw.paragraphs)) {
    throw new Error("Invalid LinkedStory.");
  }
  if (raw.characterFormat !== undefined && !isValidMasterCharacterFormat(raw.characterFormat)) {
    throw new Error("Invalid LinkedStory character format.");
  }
  if (raw.paragraphFormat !== undefined && !isValidMasterParagraphFormat(raw.paragraphFormat)) {
    throw new Error("Invalid LinkedStory paragraph format.");
  }
  if (raw.textColor !== undefined && normalizeSafeHex(raw.textColor) === null) {
    throw new Error("Invalid LinkedStory text color.");
  }
  const paragraphs = raw.paragraphs.map(validateStoryParagraph);
  return { ...(raw as unknown as LinkedStory), paragraphs };
}

export function validateDocumentMasterStories(raw: unknown): DocumentMasterStories {
  if (!isRecord(raw) || !isRecord(raw.linkedStories)) {
    throw new Error("Invalid DocumentMasterStories container.");
  }
  const linkedStories: Record<string, LinkedStory> = {};
  for (const [id, entry] of Object.entries(raw.linkedStories)) {
    const story = validateLinkedStory(entry);
    if (story.id !== id) throw new Error(`LinkedStory key "${id}" does not match id "${story.id}".`);
    linkedStories[id] = story;
  }

  const masterBoxStories: Record<string, LinkedStory> = {};
  if (raw.masterBoxStories !== undefined) {
    if (!isRecord(raw.masterBoxStories)) {
      throw new Error("Invalid DocumentMasterStories.masterBoxStories.");
    }
    for (const [id, entry] of Object.entries(raw.masterBoxStories)) {
      const story = validateLinkedStory(entry);
      if (story.id !== id) throw new Error(`MasterBoxStory key "${id}" does not match id "${story.id}".`);
      masterBoxStories[id] = story;
    }
  }

  return { linkedStories, masterBoxStories };
}
