import {DEFAULT_TYPOGRAPHIC_PREFERENCES,parseTypographicPreferences,type TypographicPreferences} from "./typographicPreferences";
/**
 * Versioned Document Studio settings — document-wide defaults.
 * Explicit TipTap marks/attrs always override these.
 */

import { STUDIO_FONTS, isRemovedQuranFont, isRemovedUnlicensedFont, isRetiredAlviFont, type FontId } from "./fontRegistry";
import type { MarginPresetId, PageOrientation, PageSizeId, PageMarginsMm } from "./pageLayout";
import { clampMarginMm, resolveMargins, parseCustomPageSizeMm, resolvePageLayout, type CustomPageSizeMm } from "./pageLayout";
import type { PresetId } from "./publishingPresets";
import { isValidPresetId } from "./publishingPresets";

import { migrateLeading, parseLeading, type Leading } from "./leading";
import type { RunAroundCompositionSettings } from "./runAround";

export type PageNumberMode = "none" | "current" | "current-total";
export type PageNumberStyle = "decimal" | "roman-lower" | "roman-upper" | "urdu";
export type HeaderMode = "auto-title" | "custom";
export type GeneralMeasurementUnit = "mm" | "cm" | "in";
export type CharacterMeasurementUnit = "pt" | "mm";
export type GuidePosition = "front" | "behind";

export const GENERAL_MEASUREMENT_UNITS: ReadonlyArray<{ value: GeneralMeasurementUnit; label: string; suffix: string }> = [
  { value: "mm", label: "Millimeters", suffix: "mm" },
  { value: "cm", label: "Centimeters", suffix: "cm" },
  { value: "in", label: "Inches", suffix: "in" },
];

export const CHARACTER_MEASUREMENT_UNITS: ReadonlyArray<{ value: CharacterMeasurementUnit; label: string; suffix: string }> = [
  { value: "pt", label: "Points", suffix: "pt" },
  { value: "mm", label: "Millimeters", suffix: "mm" },
];

export interface DocumentPreferencesSettings {
  measurementUnits: {
    general: GeneralMeasurementUnit;
    character: CharacterMeasurementUnit;
  };
  pasteboard: {
    acrossPercent: number;
    downMm: number;
  };
  guides: {
    snapDistanceMm: number;
    position: GuidePosition;
  };
  rulers: {
    visible: boolean;
    originAcrossMm: number;
    originDownMm: number;
  };
}

export const DEFAULT_DOCUMENT_PREFERENCES: DocumentPreferencesSettings = {
  measurementUnits: {
    general: "mm",
    character: "pt",
  },
  pasteboard: {
    acrossPercent: 15,
    downMm: 25,
  },
  guides: {
    snapDistanceMm: 2,
    position: "front",
  },
  rulers: {
    visible: true,
    originAcrossMm: 0,
    originDownMm: 0,
  },
};

export function isValidGeneralMeasurementUnit(raw: unknown): raw is GeneralMeasurementUnit {
  return raw === "mm" || raw === "cm" || raw === "in";
}

export function isValidCharacterMeasurementUnit(raw: unknown): raw is CharacterMeasurementUnit {
  return raw === "pt" || raw === "mm";
}

export function parseDocumentPreferences(raw: unknown): DocumentPreferencesSettings {
  const def = DEFAULT_DOCUMENT_PREFERENCES;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      measurementUnits: { ...def.measurementUnits },
      pasteboard: { ...def.pasteboard },
      guides: { ...def.guides },
      rulers: { ...def.rulers },
    };
  }
  const o = raw as Record<string, unknown>;
  const mu = o.measurementUnits && typeof o.measurementUnits === "object" ? (o.measurementUnits as Record<string, unknown>) : {};
  const pb = o.pasteboard && typeof o.pasteboard === "object" ? (o.pasteboard as Record<string, unknown>) : {};
  const gd = o.guides && typeof o.guides === "object" ? (o.guides as Record<string, unknown>) : {};
  const rl = o.rulers && typeof o.rulers === "object" ? (o.rulers as Record<string, unknown>) : {};

  const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
    if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
    return Math.round(Math.min(max, Math.max(min, v)) * 100) / 100;
  };

  return {
    measurementUnits: {
      general: isValidGeneralMeasurementUnit(mu.general) ? mu.general : def.measurementUnits.general,
      character: isValidCharacterMeasurementUnit(mu.character) ? mu.character : def.measurementUnits.character,
    },
    pasteboard: {
      acrossPercent: clampNum(pb.acrossPercent, 0, 200, def.pasteboard.acrossPercent),
      downMm: clampNum(pb.downMm, 0, 500, def.pasteboard.downMm),
    },
    guides: {
      snapDistanceMm: clampNum(gd.snapDistanceMm, 0, 50, def.guides.snapDistanceMm),
      position: gd.position === "behind" ? "behind" : "front",
    },
    rulers: {
      visible: typeof rl.visible === "boolean" ? rl.visible : def.rulers.visible,
      originAcrossMm: clampNum(rl.originAcrossMm, -1000, 1000, def.rulers.originAcrossMm),
      originDownMm: clampNum(rl.originDownMm, -1000, 1000, def.rulers.originDownMm),
    },
  };
}

export const PAGE_NUMBER_STYLES: ReadonlyArray<{ value: PageNumberStyle; label: string }> = [
  { value: "decimal", label: "1 2 3" },
  { value: "roman-lower", label: "i ii iii" },
  { value: "roman-upper", label: "I II III" },
  { value: "urdu", label: "Urdu Number" },
];

export function isValidPageNumberStyle(raw: unknown): raw is PageNumberStyle {
  return raw === "decimal" || raw === "roman-lower" || raw === "roman-upper" || raw === "urdu";
}

export interface DocumentStudioSettings {
  version: 1;
  presetId: PresetId;
  page: {
    size: PageSizeId;
    orientation: PageOrientation;
    customSizeMm?: CustomPageSizeMm;
    firstPageNumber?: number;
    /** Document Preferences -> Page Number -> Style (InPage 2009 compatible). */
    pageNumberStyle?: PageNumberStyle;
    /** Document structure: false/absent = single Master Page; true = separate Left & Right Master Pages. */
    doubleSided?: boolean;
    /** InPage creation model flag: whether the automatic main-story text box was requested. */
    automaticTextBox?: boolean;
    margins: {
      preset: MarginPresetId;
      topMm: number;
      bottomMm: number;
      startMm: number;
      endMm: number;
    };
  };
  typography: {
    preferences?: TypographicPreferences;
    bodyFontSizePt: number;
    /** Legacy multiplier, read only during migration. */
    lineHeight: number;
    leading?: Leading;
    paragraphBeforePt: number;
    paragraphAfterPt: number;
    firstLineIndentMm: number;
    defaultRtlFontId: FontId;
    defaultLtrFontId: FontId;
  };
  headerFooter: {
    headerEnabled: boolean;
    headerMode: HeaderMode;
    headerText: string;
    footerEnabled: boolean;
    footerText: string;
    pageNumbers: PageNumberMode;
  };
  /** Optional document-level Run Around composition controls. Absent defaults to both false. */
  runAround?: RunAroundCompositionSettings;
  /** Optional document-level InPage 2009 Document Preferences (units, pasteboard, guides, rulers). */
  preferences?: DocumentPreferencesSettings;
}

export const SETTINGS_STORAGE_KEY = "qalam-document-studio-settings-v1";

export const FONT_SIZE_OPTIONS_PT = [
  8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72,
] as const;

export const LINE_HEIGHT_OPTIONS = [12, 16, 20, 24, 28, 36] as const;

export const LINE_SPACING_PRESETS = [12, 16, 20, 24, 28, 36].map(value => ({ id: String(value), value, labelEn: `${value}pt`, labelUr: `${value}pt` }));

export const FONT_SIZE_MIN_PT = 6;
export const FONT_SIZE_MAX_PT = 96;

export function defaultDocumentSettings(): DocumentStudioSettings {
  const margins = resolveMargins("normal");
  return {
    version: 1,
    presetId: "default",
    page: {
      size: "a4",
      orientation: "portrait",
      margins: {
        preset: "normal",
        ...margins,
      },
    },
    typography: {
      preferences: {...DEFAULT_TYPOGRAPHIC_PREFERENCES},
      bodyFontSizePt: 12,
      lineHeight: 1.5,
      leading: { mode: "auto" },
      paragraphBeforePt: 0,
      paragraphAfterPt: 0,
      firstLineIndentMm: 0,
      defaultRtlFontId: "mehr-nastaliq-web",
      defaultLtrFontId: "inter",
    },
    headerFooter: {
      headerEnabled: true,
      headerMode: "auto-title",
      headerText: "",
      footerEnabled: true,
      footerText: "",
      pageNumbers: "current-total",
    },
  };
}

/**
 * Studio opening margins match File → New (12.7 mm). The factory
 * defaultDocumentSettings() stays 25.4 mm "normal" for PDF and tests.
 * Only an untouched normal preset is upgraded.
 */
export function withStudioOpeningMargins(settings: DocumentStudioSettings): DocumentStudioSettings {
  const margins = settings.page.margins;
  const untouchedNormal =
    margins.preset === "normal" &&
    margins.topMm === 25.4 &&
    margins.bottomMm === 25.4 &&
    margins.startMm === 25.4 &&
    margins.endMm === 25.4;
  if (!untouchedNormal) return settings;
  return {
    ...settings,
    page: {
      ...settings.page,
      margins: {
        preset: "custom",
        topMm: 12.7,
        bottomMm: 12.7,
        startMm: 12.7,
        endMm: 12.7,
      },
    },
  };
}

/** New documents use Mehr; reopening never replaces a saved face. */
export function withStudioUrduFont(settings: DocumentStudioSettings): DocumentStudioSettings {
  return withStudioOpeningMargins(settings);
}

// Batch 16A correction (item 6) — canonical validators for the new
// paragraph/heading schema attrs, reused both in the TipTap schema's
// parseHTML (so a corrupted/imported document can't inject an extreme
// value) and anywhere else these attrs are read. An out-of-range or
// non-finite value falls back to null (== "no override, use the
// document default") rather than clamping to a boundary, since a
// wildly-wrong stored value is more likely corrupt data than a genuine
// intent to hit the extreme end of the range.
export const LINE_HEIGHT_MIN = 0.5;
export const LINE_HEIGHT_MAX = 4;
export const INDENT_MM_MIN = 0;
export const INDENT_MM_MAX = 100;
export const SPACING_PT_MIN = 0;
export const SPACING_PT_MAX = 200;

export function validateLineHeight(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (raw < LINE_HEIGHT_MIN || raw > LINE_HEIGHT_MAX) return null;
  return raw;
}

export function validateIndentMm(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (raw < INDENT_MM_MIN || raw > INDENT_MM_MAX) return null;
  return raw;
}

export function validateSpacingPt(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (raw < SPACING_PT_MIN || raw > SPACING_PT_MAX) return null;
  return raw;
}

export function resolveAddSpaceBeforePt(settings: DocumentStudioSettings): number {
  if (settings.typography.paragraphBeforePt > 0) return settings.typography.paragraphBeforePt;
  if (settings.typography.paragraphAfterPt > 0) return settings.typography.paragraphAfterPt;
  return 12;
}

export function resolveAddSpaceAfterPt(settings: DocumentStudioSettings): number {
  if (settings.typography.paragraphAfterPt > 0) return settings.typography.paragraphAfterPt;
  if (settings.typography.paragraphBeforePt > 0) return settings.typography.paragraphBeforePt;
  return 12;
}

export function parseNumericField(raw: unknown, kind: "line" | "pt" | "mm"): number | null {
  if (typeof raw === "number") {
    if (kind === "line") { const leading = parseLeading(raw); return leading?.mode === "points" ? leading.value : null; }
    if (kind === "pt") return validateSpacingPt(raw);
    return validateIndentMm(raw);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (kind === "line") { const leading = parseLeading(trimmed); return leading?.mode === "points" ? leading.value : null; }
  if (kind === "pt") return validateSpacingPt(n);
  return validateIndentMm(n);
}

export function resolveFontSizePt(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const n = Math.round(raw * 10) / 10;
    if (n < FONT_SIZE_MIN_PT || n > FONT_SIZE_MAX_PT) return null;
    return n;
  }
  if (typeof raw === "string") {
    const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*pt$/i);
    if (m) return resolveFontSizePt(parseFloat(m[1]));
    const n = parseFloat(raw);
    if (Number.isFinite(n)) return resolveFontSizePt(n);
  }
  return null;
}

export function sanitizeLineHeight(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (raw < 0.8 || raw > 3.5) return null;
  return Math.round(raw * 100) / 100;
}

function sanitizeFontId(raw: unknown, fallback: FontId): FontId {
  if (isRetiredAlviFont(raw)) return "mehr-nastaliq-web";
  if (isRemovedUnlicensedFont(raw) || isRemovedQuranFont(raw)) return "scheherazade-new";
  // Keep settings validation in sync with the canonical font registry.
  return typeof raw === "string" && STUDIO_FONTS.some(font => font.id === raw)
    ? raw as FontId
    : fallback;
}

/** Validate and coerce unknown input into safe settings. */
export function parseDocumentSettings(raw: unknown): DocumentStudioSettings {
  const defaults = defaultDocumentSettings();
  if (!raw || typeof raw !== "object") return {...defaults,typography:{...defaults.typography,preferences:parseTypographicPreferences(null)}};
  const o = raw as Record<string, unknown>;

  const presetId =
    typeof o.presetId === "string" && isValidPresetId(o.presetId)
      ? o.presetId
      : defaults.presetId;

  const pageIn = (o.page && typeof o.page === "object" ? o.page : {}) as Record<string, unknown>;
  const size =
    pageIn.size === "a4" || pageIn.size === "a5" || pageIn.size === "letter"
      ? pageIn.size
      : defaults.page.size;
  const orientation =
    pageIn.orientation === "landscape" ? "landscape" : "portrait";
  const marginsIn =
    pageIn.margins && typeof pageIn.margins === "object"
      ? (pageIn.margins as Record<string, unknown>)
      : {};
  const marginPreset: MarginPresetId =
    marginsIn.preset === "narrow" ||
    marginsIn.preset === "wide" ||
    marginsIn.preset === "custom" ||
    marginsIn.preset === "normal"
      ? marginsIn.preset
      : "normal";
  const customSizeMm = parseCustomPageSizeMm(pageIn.customSizeMm);
  const firstPageNumber = typeof pageIn.firstPageNumber === "number" && Number.isInteger(pageIn.firstPageNumber) && pageIn.firstPageNumber >= 1 && pageIn.firstPageNumber <= 0xffffffff ? pageIn.firstPageNumber : undefined;
  const pageNumberStyle = isValidPageNumberStyle(pageIn.pageNumberStyle) ? pageIn.pageNumberStyle : undefined;
  const doubleSided = typeof pageIn.doubleSided === "boolean" ? pageIn.doubleSided : undefined;
  const automaticTextBox = typeof pageIn.automaticTextBox === "boolean" ? pageIn.automaticTextBox : undefined;
  const custom: PageMarginsMm = {
    topMm: Number(marginsIn.topMm),
    bottomMm: Number(marginsIn.bottomMm),
    startMm: Number(marginsIn.startMm),
    endMm: Number(marginsIn.endMm),
  };
  const marginsResolved = resolvePageLayout({ size, orientation, marginPreset, customMargins: custom, customSizeMm: customSizeMm ?? undefined }).margins;

  const typoIn =
    o.typography && typeof o.typography === "object"
      ? (o.typography as Record<string, unknown>)
      : {};
  const bodyFontSizePt =
    resolveFontSizePt(typoIn.bodyFontSizePt) ?? defaults.typography.bodyFontSizePt;
  const lineHeight =
    sanitizeLineHeight(typoIn.lineHeight) ?? defaults.typography.lineHeight;

  const hfIn =
    o.headerFooter && typeof o.headerFooter === "object"
      ? (o.headerFooter as Record<string, unknown>)
      : {};
  const pageNumbers: PageNumberMode =
    hfIn.pageNumbers === "none" ||
    hfIn.pageNumbers === "current" ||
    hfIn.pageNumbers === "current-total"
      ? hfIn.pageNumbers
      : defaults.headerFooter.pageNumbers;

  const raIn =
    o.runAround && typeof o.runAround === "object" && !Array.isArray(o.runAround)
      ? (o.runAround as Record<string, unknown>)
      : null;
  const runAround: RunAroundCompositionSettings | undefined = raIn
    ? {
        ...(typeof raIn.skipByLeading === "boolean" ? { skipByLeading: raIn.skipByLeading } : {}),
        ...(typeof raIn.textWrapOnlyAffectsTextBeneath === "boolean"
          ? { textWrapOnlyAffectsTextBeneath: raIn.textWrapOnlyAffectsTextBeneath }
          : {}),
      }
    : undefined;

  const preferences =
    o.preferences && typeof o.preferences === "object" && !Array.isArray(o.preferences)
      ? parseDocumentPreferences(o.preferences)
      : undefined;

  return {
    version: 1,
    presetId,
    page: {
      size,
      orientation,
      ...(customSizeMm ? { customSizeMm } : {}),
      ...(firstPageNumber !== undefined ? { firstPageNumber } : {}),
      ...(pageNumberStyle !== undefined ? { pageNumberStyle } : {}),
      ...(doubleSided !== undefined ? { doubleSided } : {}),
      ...(automaticTextBox !== undefined ? { automaticTextBox } : {}),
      margins: {
        preset: marginPreset,
        ...marginsResolved,
      },
    },
    typography: {
      preferences: parseTypographicPreferences(typoIn.preferences),
      bodyFontSizePt,
      lineHeight,
      leading: parseLeading(typoIn.leading) ?? (typoIn.lineHeight == null || typoIn.lineHeight === 1.5 ? { mode: "auto" } : migrateLeading(typoIn.lineHeight, bodyFontSizePt)),
      paragraphBeforePt: Math.min(
        48,
        Math.max(0, Number(typoIn.paragraphBeforePt) || 0)
      ),
      paragraphAfterPt: Math.min(
        48,
        Math.max(0, Number(typoIn.paragraphAfterPt) || 0)
      ),
      firstLineIndentMm: Math.min(
        30,
        Math.max(0, Number(typoIn.firstLineIndentMm) || 0)
      ),
      defaultRtlFontId: sanitizeFontId(
        typoIn.defaultRtlFontId,
        defaults.typography.defaultRtlFontId
      ),
      defaultLtrFontId: sanitizeFontId(
        typoIn.defaultLtrFontId,
        defaults.typography.defaultLtrFontId
      ),
    },
    headerFooter: {
      headerEnabled: hfIn.headerEnabled !== false,
      headerMode: hfIn.headerMode === "custom" ? "custom" : "auto-title",
      headerText: typeof hfIn.headerText === "string" ? hfIn.headerText.slice(0, 200) : "",
      footerEnabled: hfIn.footerEnabled !== false,
      footerText: typeof hfIn.footerText === "string" ? hfIn.footerText.slice(0, 200) : "",
      pageNumbers,
    },
    ...(runAround && Object.keys(runAround).length > 0 ? { runAround } : {}),
    ...(preferences ? { preferences } : {}),
  };
}

export function loadDocumentSettings(): DocumentStudioSettings {
  if (typeof window === "undefined") return defaultDocumentSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaultDocumentSettings();
    return parseDocumentSettings(JSON.parse(raw));
  } catch {
    return defaultDocumentSettings();
  }
}

export function saveDocumentSettings(settings: DocumentStudioSettings): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // quota / private mode — ignore
  }
}

export function clearDocumentSettings(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(SETTINGS_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const DOCUMENT_PAGE_NUMBER_PREFS_KEY = "qalam-document-studio-page-number-defaults-v1";

export interface DocumentPageNumberPreferences {
  firstPageNumber: number;
  pageNumberStyle: PageNumberStyle;
  preferences?: DocumentPreferencesSettings;
}

export function loadDefaultDocumentPageNumberPreferences(): DocumentPageNumberPreferences | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(DOCUMENT_PAGE_NUMBER_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const firstPageNumber =
      typeof parsed.firstPageNumber === "number" &&
      Number.isInteger(parsed.firstPageNumber) &&
      parsed.firstPageNumber >= 1 &&
      parsed.firstPageNumber <= 9999
        ? parsed.firstPageNumber
        : 1;
    const pageNumberStyle: PageNumberStyle = isValidPageNumberStyle(parsed.pageNumberStyle)
      ? parsed.pageNumberStyle
      : "decimal";
    const preferences =
      parsed.preferences && typeof parsed.preferences === "object"
        ? parseDocumentPreferences(parsed.preferences)
        : undefined;
    return {
      firstPageNumber,
      pageNumberStyle,
      ...(preferences ? { preferences } : {}),
    };
  } catch {
    return null;
  }
}

export function saveDefaultDocumentPageNumberPreferences(prefs: DocumentPageNumberPreferences): void {
  if (typeof window === "undefined") return;
  const safe: DocumentPageNumberPreferences = {
    firstPageNumber:
      Number.isInteger(prefs.firstPageNumber) && prefs.firstPageNumber >= 1 && prefs.firstPageNumber <= 9999
        ? prefs.firstPageNumber
        : 1,
    pageNumberStyle: isValidPageNumberStyle(prefs.pageNumberStyle) ? prefs.pageNumberStyle : "decimal",
    ...(prefs.preferences ? { preferences: parseDocumentPreferences(prefs.preferences) } : {}),
  };
  try {
    localStorage.setItem(DOCUMENT_PAGE_NUMBER_PREFS_KEY, JSON.stringify(safe));
  } catch {
    // quota / private mode — ignore
  }
}

export function applyDefaultDocumentPageNumberPreferences(
  settings: DocumentStudioSettings,
): DocumentStudioSettings {
  const saved = loadDefaultDocumentPageNumberPreferences();
  if (!saved) return settings;
  return {
    ...settings,
    page: {
      ...settings.page,
      ...(settings.page.firstPageNumber === undefined ? { firstPageNumber: saved.firstPageNumber } : {}),
      ...(settings.page.pageNumberStyle === undefined ? { pageNumberStyle: saved.pageNumberStyle } : {}),
    },
    ...(settings.preferences === undefined && saved.preferences
      ? { preferences: parseDocumentPreferences(saved.preferences) }
      : {}),
  };
}
