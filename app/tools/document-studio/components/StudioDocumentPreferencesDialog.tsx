"use client";

import { useEffect, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  Win7Group,
  at,
  useInPage2009Dialog,
  win7Button,
  win7Field,
  win7Font,
} from "./inpage2009DialogChrome";
import { studioOverlayRoot } from "../utils/inpageToolbar";
import { restoreEditorFocus } from "../utils/restoreEditorFocus";
import {
  CHARACTER_MEASUREMENT_UNITS,
  DEFAULT_DOCUMENT_PREFERENCES,
  GENERAL_MEASUREMENT_UNITS,
  PAGE_NUMBER_STYLES,
  parseDocumentPreferences,
  saveDefaultDocumentPageNumberPreferences,
  type CharacterMeasurementUnit,
  type DocumentPreferencesSettings,
  type GeneralMeasurementUnit,
  type GuidePosition,
  type PageNumberStyle,
} from "../utils/documentSettings";

const DOCUMENT_ZOOM_MIN_PERCENT = 10;
const DOCUMENT_ZOOM_MAX_PERCENT = 400;

function clampZoomPercent(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.round(Math.min(DOCUMENT_ZOOM_MAX_PERCENT, Math.max(DOCUMENT_ZOOM_MIN_PERCENT, value)));
}

export interface DocumentPreferencesValue {
  firstPageNumber: number;
  pageNumberStyle: PageNumberStyle;
  preferences?: DocumentPreferencesSettings;
  viewZoomPercent?: number;
}

export interface DocumentPreferencesApplyPayload {
  firstPageNumber: number;
  pageNumberStyle: PageNumberStyle;
  preferences: DocumentPreferencesSettings;
  viewZoomPercent: number;
}

const MM_PER_INCH = 25.4;

function formatMmForGeneralUnit(mm: number, unit: GeneralMeasurementUnit): string {
  const safeMm = Number.isFinite(mm) ? mm : 0;
  if (unit === "cm") {
    const val = Math.round((safeMm / 10) * 100) / 100;
    return `${val}cm`;
  }
  if (unit === "in") {
    const val = Math.round((safeMm / MM_PER_INCH) * 100) / 100;
    return `${val}in`;
  }
  const val = Math.round(safeMm * 100) / 100;
  return `${val}mm`;
}

function parseLengthToMm(
  raw: string,
  fallbackUnit: GeneralMeasurementUnit,
  minMm: number,
  maxMm: number,
): number | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)?$/i);
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return null;
  const suffix = match[2]?.toLowerCase();
  const unit: GeneralMeasurementUnit =
    suffix === "mm"
      ? "mm"
      : suffix === "cm"
        ? "cm"
        : suffix === "in" || suffix === "inch" || suffix === "inches"
          ? "in"
          : fallbackUnit;
  const mm = unit === "cm" ? numeric * 10 : unit === "in" ? numeric * MM_PER_INCH : numeric;
  if (!Number.isFinite(mm) || mm < minMm - 1e-6 || mm > maxMm + 1e-6) return null;
  return Math.round(Math.min(maxMm, Math.max(minMm, mm)) * 100) / 100;
}

function parsePercentValue(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*%?$/);
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) return null;
  return Math.round(numeric * 100) / 100;
}

function Win7Select({
  box,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  box: [number, number, number, number];
  children: ReactNode;
}) {
  return (
    <>
      <select
        {...props}
        style={{
          ...win7Field,
          ...at(...box),
          appearance: "none",
          paddingLeft: 3,
          paddingRight: 18,
          lineHeight: `${box[3] - 4}px`,
        }}
      >
        {children}
      </select>
      <span
        aria-hidden="true"
        style={{
          ...at(box[0] + box[2] - 16, box[1] + 2, 14, box[3] - 4),
          background: "#f0f0f0",
          borderStyle: "solid",
          borderWidth: 1,
          borderColor: "#ffffff #696969 #696969 #ffffff",
          boxShadow: "inset -1px -1px 0 #a0a0a0",
          display: "grid",
          placeItems: "center",
          pointerEvents: "none",
        }}
      >
        <svg width="7" height="4" viewBox="0 0 7 4" aria-hidden="true">
          <path d="M0 0h7L3.5 4z" fill="#000" />
        </svg>
      </span>
    </>
  );
}

function Win7SpinInput({
  id,
  name,
  ariaLabel,
  box,
  value,
  onChange,
  onStep,
}: {
  id: string;
  name: string;
  ariaLabel: string;
  box: [number, number, number, number];
  value: string;
  onChange: (next: string) => void;
  onStep: (delta: 1 | -1) => void;
}) {
  return (
    <>
      <input
        id={id}
        name={name}
        aria-label={ariaLabel}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            e.preventDefault();
            onStep(1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            onStep(-1);
          }
        }}
        style={{
          ...win7Field,
          ...at(...box),
          paddingLeft: 3,
          paddingRight: 16,
          lineHeight: `${box[3] - 4}px`,
        }}
      />
      {([1, -1] as const).map((delta, i) => (
        <button
          key={delta}
          type="button"
          tabIndex={-1}
          aria-label={`${delta === 1 ? "Increase" : "Decrease"} ${ariaLabel}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onStep(delta)}
          style={{
            ...at(box[0] + box[2] - 15, box[1] + 2 + i * 7.5, 13, 7.5),
            background: "#f0f0f0",
            borderStyle: "solid",
            borderWidth: 1,
            borderColor: "#ffffff #696969 #696969 #ffffff",
            padding: 0,
            margin: 0,
            display: "grid",
            placeItems: "center",
            lineHeight: 0,
            cursor: "default",
          }}
        >
          <svg width="5" height="3" viewBox="0 0 5 3" aria-hidden="true">
            <path d={delta === 1 ? "M2.5 0L5 3H0z" : "M0 0h5L2.5 3z"} fill="#000" />
          </svg>
        </button>
      ))}
    </>
  );
}

/**
 * Exact InPage 2009 Document Preferences dialog (Windows 7 Classic/Aero geometry:
 * 363 × 246 px outer window, 349 × 210 px client area, nested Position & Origin
 * sub-boxes, Start & View % spinbuttons, Save as Default beneath View %, and
 * vertical OK / Cancel / Help / Defaults stack on the right).
 */
export function StudioDocumentPreferencesDialog({
  editor,
  value,
  onApply,
  onClose,
}: {
  editor: Editor | null;
  value: DocumentPreferencesValue;
  onApply: (next: DocumentPreferencesApplyPayload) => void;
  onClose: () => void;
}) {
  const initialPrefs = parseDocumentPreferences(value.preferences);
  const initialZoom = clampZoomPercent(
    typeof value.viewZoomPercent === "number" && value.viewZoomPercent > 0 ? value.viewZoomPercent : 100,
  );

  const [generalUnit, setGeneralUnit] = useState<GeneralMeasurementUnit>(initialPrefs.measurementUnits.general);
  const [characterUnit, setCharacterUnit] = useState<CharacterMeasurementUnit>(initialPrefs.measurementUnits.character);
  const [pasteboardAcross, setPasteboardAcross] = useState(`${initialPrefs.pasteboard.acrossPercent}%`);
  const [pasteboardDown, setPasteboardDown] = useState(
    formatMmForGeneralUnit(initialPrefs.pasteboard.downMm, initialPrefs.measurementUnits.general),
  );
  const [snapDistance, setSnapDistance] = useState(
    formatMmForGeneralUnit(initialPrefs.guides.snapDistanceMm, initialPrefs.measurementUnits.general),
  );
  const [guidePosition, setGuidePosition] = useState<GuidePosition>(initialPrefs.guides.position);
  const [rulersVisible, setRulersVisible] = useState<boolean>(initialPrefs.rulers.visible);
  const [originAcross, setOriginAcross] = useState(
    formatMmForGeneralUnit(initialPrefs.rulers.originAcrossMm, initialPrefs.measurementUnits.general),
  );
  const [originDown, setOriginDown] = useState(
    formatMmForGeneralUnit(initialPrefs.rulers.originDownMm, initialPrefs.measurementUnits.general),
  );
  const [startInput, setStartInput] = useState(String(value.firstPageNumber));
  const [style, setStyle] = useState<PageNumberStyle>(value.pageNumberStyle);
  const [viewZoomInput, setViewZoomInput] = useState(`${initialZoom}%`);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const drag = useInPage2009Dialog<HTMLFormElement>(363, 246, 18);
  const root = drag.dialogRef;

  const close = () => {
    onClose();
    if (editor) restoreEditorFocus(editor);
  };

  useEffect(() => {
    const first = root.current?.querySelector<HTMLSelectElement>("select[name='generalUnit']");
    first?.focus();
  }, [root]);

  const handleGeneralUnitChange = (nextUnit: GeneralMeasurementUnit) => {
    const downMm = parseLengthToMm(pasteboardDown, generalUnit, 0, 500);
    const snapMm = parseLengthToMm(snapDistance, generalUnit, 0, 50);
    const oxMm = parseLengthToMm(originAcross, generalUnit, -1000, 1000);
    const oyMm = parseLengthToMm(originDown, generalUnit, -1000, 1000);
    setGeneralUnit(nextUnit);
    if (downMm !== null) setPasteboardDown(formatMmForGeneralUnit(downMm, nextUnit));
    if (snapMm !== null) setSnapDistance(formatMmForGeneralUnit(snapMm, nextUnit));
    if (oxMm !== null) setOriginAcross(formatMmForGeneralUnit(oxMm, nextUnit));
    if (oyMm !== null) setOriginDown(formatMmForGeneralUnit(oyMm, nextUnit));
    setSavedNotice(false);
    setError("");
  };

  const buildValidatedPayload = (): DocumentPreferencesApplyPayload | null => {
    const acrossPercent = parsePercentValue(pasteboardAcross, 0, 200);
    if (acrossPercent === null) {
      setError("Pasteboard Across must be between 0% and 200%.");
      root.current?.querySelector<HTMLInputElement>("input[name='pasteboardAcross']")?.focus();
      return null;
    }
    const downMm = parseLengthToMm(pasteboardDown, generalUnit, 0, 500);
    if (downMm === null) {
      setError("Pasteboard Down must be between 0mm and 500mm.");
      root.current?.querySelector<HTMLInputElement>("input[name='pasteboardDown']")?.focus();
      return null;
    }
    const snapDistanceMm = parseLengthToMm(snapDistance, generalUnit, 0, 50);
    if (snapDistanceMm === null) {
      setError("Guides Snap Distance must be between 0mm and 50mm.");
      root.current?.querySelector<HTMLInputElement>("input[name='guidesSnapDistance']")?.focus();
      return null;
    }
    const originAcrossMm = parseLengthToMm(originAcross, generalUnit, -1000, 1000);
    if (originAcrossMm === null) {
      setError("Ruler Origin Across must be between -1000mm and 1000mm.");
      root.current?.querySelector<HTMLInputElement>("input[name='rulerOriginAcross']")?.focus();
      return null;
    }
    const originDownMm = parseLengthToMm(originDown, generalUnit, -1000, 1000);
    if (originDownMm === null) {
      setError("Ruler Origin Down must be between -1000mm and 1000mm.");
      root.current?.querySelector<HTMLInputElement>("input[name='rulerOriginDown']")?.focus();
      return null;
    }
    const startTrimmed = startInput.trim();
    if (!startTrimmed || !/^\d+$/.test(startTrimmed)) {
      setError("Page Number Start must be an integer between 1 and 9999.");
      root.current?.querySelector<HTMLInputElement>("input[name='pageNumberStart']")?.focus();
      return null;
    }
    const firstPageNumber = Number.parseInt(startTrimmed, 10);
    if (!Number.isInteger(firstPageNumber) || firstPageNumber < 1 || firstPageNumber > 9999) {
      setError("Page Number Start must be an integer between 1 and 9999.");
      root.current?.querySelector<HTMLInputElement>("input[name='pageNumberStart']")?.focus();
      return null;
    }
    const zoomParsed = parsePercentValue(viewZoomInput, DOCUMENT_ZOOM_MIN_PERCENT, DOCUMENT_ZOOM_MAX_PERCENT);
    if (zoomParsed === null) {
      setError(`View % must be between ${DOCUMENT_ZOOM_MIN_PERCENT}% and ${DOCUMENT_ZOOM_MAX_PERCENT}%.`);
      root.current?.querySelector<HTMLInputElement>("input[name='viewZoomPercent']")?.focus();
      return null;
    }

    setError("");
    return {
      firstPageNumber,
      pageNumberStyle: style,
      viewZoomPercent: clampZoomPercent(zoomParsed),
      preferences: {
        measurementUnits: {
          general: generalUnit,
          character: characterUnit,
        },
        pasteboard: {
          acrossPercent,
          downMm,
        },
        guides: {
          snapDistanceMm,
          position: guidePosition,
        },
        rulers: {
          visible: rulersVisible,
          originAcrossMm,
          originDownMm,
        },
      },
    };
  };

  const apply = () => {
    const payload = buildValidatedPayload();
    if (!payload) return;
    onApply(payload);
    close();
  };

  const handleDefaults = () => {
    const def = DEFAULT_DOCUMENT_PREFERENCES;
    setGeneralUnit(def.measurementUnits.general);
    setCharacterUnit(def.measurementUnits.character);
    setPasteboardAcross(`${def.pasteboard.acrossPercent}%`);
    setPasteboardDown(formatMmForGeneralUnit(def.pasteboard.downMm, def.measurementUnits.general));
    setSnapDistance(formatMmForGeneralUnit(def.guides.snapDistanceMm, def.measurementUnits.general));
    setGuidePosition(def.guides.position);
    setRulersVisible(def.rulers.visible);
    setOriginAcross(formatMmForGeneralUnit(def.rulers.originAcrossMm, def.measurementUnits.general));
    setOriginDown(formatMmForGeneralUnit(def.rulers.originDownMm, def.measurementUnits.general));
    setStartInput("1");
    setStyle("decimal");
    setViewZoomInput("100%");
    setError("");
    setSavedNotice(false);
  };

  const handleSaveAsDefault = () => {
    const payload = buildValidatedPayload();
    if (!payload) return;
    saveDefaultDocumentPageNumberPreferences({
      firstPageNumber: payload.firstPageNumber,
      pageNumberStyle: payload.pageNumberStyle,
      preferences: payload.preferences,
    });
    setSavedNotice(true);
  };

  const stepStartNumber = (delta: 1 | -1) => {
    const current = Number.parseInt(startInput.trim(), 10);
    const base = Number.isInteger(current) ? current : 1;
    const next = Math.max(1, Math.min(9999, base + delta));
    setStartInput(String(next));
    setError("");
    setSavedNotice(false);
  };

  const stepViewZoom = (delta: 1 | -1) => {
    const parsed = parsePercentValue(viewZoomInput, DOCUMENT_ZOOM_MIN_PERCENT, DOCUMENT_ZOOM_MAX_PERCENT);
    const base = parsed !== null ? Math.round(parsed) : 100;
    const next = clampZoomPercent(base + delta * 5);
    setViewZoomInput(`${next}%`);
    setError("");
    setSavedNotice(false);
  };

  useEffect(() => {
    const onGlobalKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (helpOpen) setHelpOpen(false);
        else close();
      } else if (
        event.key === "Enter" &&
        !helpOpen &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(document.activeElement instanceof HTMLButtonElement)
      ) {
        event.preventDefault();
        event.stopPropagation();
        root.current?.requestSubmit();
      }
    };
    document.addEventListener("keydown", onGlobalKey, true);
    return () => document.removeEventListener("keydown", onGlobalKey, true);
  }, [helpOpen]);

  const keyboard = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (helpOpen) setHelpOpen(false);
      else close();
    } else if (event.key === "Tab" && root.current) {
      const fields = [
        ...root.current.querySelectorAll<HTMLElement>(
          'input:not(:disabled),select:not(:disabled),button:not(:disabled):not([tabindex="-1"])',
        ),
      ];
      if (fields.length > 0) {
        const i = fields.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        fields[(i + (event.shiftKey ? fields.length - 1 : 1)) % fields.length]?.focus();
      }
    }
  };

  const inputStyle: CSSProperties = {
    ...win7Field,
    paddingLeft: 3,
    paddingRight: 3,
    lineHeight: "15px",
  };

  return createPortal(
    <div
      data-studio-dialog="en"
      data-studio-zoom-scope
      className="fixed inset-0 z-[120] grid place-items-center bg-black/30 p-3"
      onKeyDown={keyboard}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <form
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-label="Document Preferences"
        data-studio-document-preferences-dialog="true"
        data-inpage2009-dialog="true"
        data-inpage-win7-dialog="true"
        dir="ltr"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
        style={{
          ...drag.style,
          border: "1px solid #45525c",
          borderRadius: "6px 6px 5px 5px",
          background: "linear-gradient(180deg, #dce9f7 0%, #c1d8f0 36%, #b8d2ec 100%)",
          boxShadow: "0 4px 14px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.88)",
          font: win7Font,
          lineHeight: "13px",
          overflow: "visible",
        }}
      >
        {/* Win7 Aero Title Bar (29px height) */}
        <div
          {...drag.handleProps}
          data-doc-prefs-titlebar="true"
          style={{
            ...drag.handleProps.style,
            ...at(0, 0),
            right: 0,
            height: 29,
          }}
        >
          <span
            style={{
              position: "absolute",
              left: 9,
              right: 58,
              top: 8,
              textAlign: "left",
              font: '12px QalamUISegoe, "Segoe UI", Tahoma, Arial, sans-serif',
              fontWeight: 400,
              lineHeight: "14px",
              color: "#000000",
              textShadow: "0 0 6px rgba(255,255,255,0.92)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              pointerEvents: "none",
            }}
          >
            Document Preferences
          </span>
        </div>

        {/* Win7 Close Button */}
        <button
          type="button"
          aria-label="Close"
          title="Close"
          data-doc-prefs-close="true"
          tabIndex={-1}
          onClick={close}
          style={{
            position: "absolute",
            right: 6,
            top: 0,
            width: 46,
            height: 18,
            boxSizing: "border-box",
            border: "1px solid #6b7c8e",
            borderTop: 0,
            borderRadius: "0 0 4px 4px",
            background: "linear-gradient(180deg, #e5eef7 0%, #cfdeed 48%, #b9cde2 52%, #cedfed 100%)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.7)",
            padding: 0,
            display: "grid",
            placeItems: "center",
            cursor: "default",
          }}
        >
          <svg aria-hidden="true" width="9" height="8" viewBox="0 0 9 8">
            <path d="M1 1L8 7M8 1L1 7" stroke="#53606c" strokeWidth="1.7" strokeLinecap="square" />
            <path d="M1.4 1.2L7.6 6.8M7.6 1.2L1.4 6.8" stroke="#ffffff" strokeWidth="0.65" strokeLinecap="square" />
          </svg>
        </button>

        {/* Client Area (exact 349 × 210 px) */}
        <div
          data-doc-prefs-client="true"
          style={{
            position: "absolute",
            left: 7,
            top: 29,
            width: 349,
            height: 210,
            boxSizing: "border-box",
            border: "1px solid #5a646c",
            background: "#f0f0f0",
          }}
        >
          {/* Top-left: Measurement Units */}
          <Win7Group name="Measurement Units" box={[4, 6, 152, 57]}>
            <label
              htmlFor="doc-prefs-general-unit"
              style={{ ...at(4, 15), whiteSpace: "nowrap", color: "#000" }}
            >
              <u>G</u>eneral:
            </label>
            <Win7Select
              id="doc-prefs-general-unit"
              name="generalUnit"
              aria-label="General measurement unit"
              box={[63, 12, 85, 19]}
              value={generalUnit}
              onChange={(e) => handleGeneralUnitChange(e.target.value as GeneralMeasurementUnit)}
            >
              {GENERAL_MEASUREMENT_UNITS.map((unit) => (
                <option key={unit.value} value={unit.value}>
                  {unit.label}
                </option>
              ))}
            </Win7Select>

            <label
              htmlFor="doc-prefs-character-unit"
              style={{ ...at(4, 37), whiteSpace: "nowrap", color: "#000" }}
            >
              <u>C</u>haracter:
            </label>
            <Win7Select
              id="doc-prefs-character-unit"
              name="characterUnit"
              aria-label="Character measurement unit"
              box={[63, 34, 85, 19]}
              value={characterUnit}
              onChange={(e) => {
                setCharacterUnit(e.target.value as CharacterMeasurementUnit);
                setSavedNotice(false);
              }}
            >
              {CHARACTER_MEASUREMENT_UNITS.map((unit) => (
                <option key={unit.value} value={unit.value}>
                  {unit.label}
                </option>
              ))}
            </Win7Select>
          </Win7Group>

          {/* Top-right: Pasteboard Size */}
          <Win7Group name="Pasteboard Size" box={[160, 6, 121, 57]}>
            <label
              htmlFor="doc-prefs-pasteboard-across"
              style={{ ...at(4, 15), whiteSpace: "nowrap", color: "#000" }}
            >
              A<u>c</u>ross:
            </label>
            <input
              id="doc-prefs-pasteboard-across"
              name="pasteboardAcross"
              aria-label="Pasteboard Across"
              type="text"
              value={pasteboardAcross}
              onChange={(e) => {
                setPasteboardAcross(e.target.value);
                setError("");
                setSavedNotice(false);
              }}
              style={{ ...inputStyle, ...at(51, 12, 66, 19) }}
            />

            <label
              htmlFor="doc-prefs-pasteboard-down"
              style={{ ...at(4, 37), whiteSpace: "nowrap", color: "#000" }}
            >
              D<u>o</u>wn:
            </label>
            <input
              id="doc-prefs-pasteboard-down"
              name="pasteboardDown"
              aria-label="Pasteboard Down"
              type="text"
              value={pasteboardDown}
              onChange={(e) => {
                setPasteboardDown(e.target.value);
                setError("");
                setSavedNotice(false);
              }}
              style={{ ...inputStyle, ...at(51, 34, 66, 19) }}
            />
          </Win7Group>

          {/* Middle-left: Guides (with nested Position sub-box) */}
          <Win7Group name="Guides" box={[4, 69, 152, 69]}>
            <label
              htmlFor="doc-prefs-snap-distance"
              style={{ ...at(4, 13), whiteSpace: "nowrap", color: "#000", letterSpacing: "-0.2px" }}
            >
              Snap D<u>i</u>stance:
            </label>
            <input
              id="doc-prefs-snap-distance"
              name="guidesSnapDistance"
              aria-label="Snap Distance"
              type="text"
              value={snapDistance}
              onChange={(e) => {
                setSnapDistance(e.target.value);
                setError("");
                setSavedNotice(false);
              }}
              style={{ ...inputStyle, ...at(83, 10, 65, 19) }}
            />

            <Win7Group name="Position" box={[4, 35, 144, 30]}>
              <label
                style={{
                  ...at(6, 11),
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  color: "#000",
                  whiteSpace: "nowrap",
                }}
              >
                <input
                  type="radio"
                  name="guidesPosition"
                  aria-label="Front"
                  value="front"
                  checked={guidePosition === "front"}
                  onChange={() => {
                    setGuidePosition("front");
                    setSavedNotice(false);
                  }}
                />
                <span><u>F</u>ront</span>
              </label>
              <label
                style={{
                  ...at(79, 11),
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  color: "#000",
                  whiteSpace: "nowrap",
                }}
              >
                <input
                  type="radio"
                  name="guidesPosition"
                  aria-label="Behind"
                  value="behind"
                  checked={guidePosition === "behind"}
                  onChange={() => {
                    setGuidePosition("behind");
                    setSavedNotice(false);
                  }}
                />
                <span><u>B</u>ehind</span>
              </label>
            </Win7Group>
          </Win7Group>

          {/* Middle-right: Rulers (with nested Origin sub-box) */}
          <Win7Group name="Rulers" box={[160, 69, 121, 87]}>
            <label
              style={{
                ...at(4, 9),
                display: "flex",
                alignItems: "center",
                gap: 5,
                color: "#000",
                whiteSpace: "nowrap",
              }}
            >
              <input
                type="checkbox"
                name="rulersVisible"
                aria-label="Visible"
                checked={rulersVisible}
                onChange={(e) => {
                  setRulersVisible(e.target.checked);
                  setSavedNotice(false);
                }}
              />
              <span><u>V</u>isible</span>
            </label>

            <Win7Group name="Origin" box={[3, 29, 115, 54]}>
              <label
                htmlFor="doc-prefs-origin-across"
                style={{ ...at(4, 13), whiteSpace: "nowrap", color: "#000" }}
              >
                Across:
              </label>
              <input
                id="doc-prefs-origin-across"
                name="rulerOriginAcross"
                aria-label="Ruler Origin Across"
                type="text"
                value={originAcross}
                onChange={(e) => {
                  setOriginAcross(e.target.value);
                  setError("");
                  setSavedNotice(false);
                }}
                style={{ ...inputStyle, ...at(45, 10, 65, 19) }}
              />

              <label
                htmlFor="doc-prefs-origin-down"
                style={{ ...at(4, 34), whiteSpace: "nowrap", color: "#000" }}
              >
                Down:
              </label>
              <input
                id="doc-prefs-origin-down"
                name="rulerOriginDown"
                aria-label="Ruler Origin Down"
                type="text"
                value={originDown}
                onChange={(e) => {
                  setOriginDown(e.target.value);
                  setError("");
                  setSavedNotice(false);
                }}
                style={{ ...inputStyle, ...at(45, 31, 65, 19) }}
              />
            </Win7Group>
          </Win7Group>

          {/* Bottom-left: Page Number */}
          <Win7Group name="Page Number" box={[4, 144, 152, 62]}>
            <label
              htmlFor="doc-prefs-page-start"
              style={{ ...at(4, 16), whiteSpace: "nowrap", color: "#000" }}
            >
              Start:
            </label>
            <Win7SpinInput
              id="doc-prefs-page-start"
              name="pageNumberStart"
              ariaLabel="Start"
              box={[53, 13, 95, 19]}
              value={startInput}
              onChange={(next) => {
                setStartInput(next);
                setError("");
                setSavedNotice(false);
              }}
              onStep={stepStartNumber}
            />

            <label
              htmlFor="doc-prefs-page-style"
              style={{ ...at(4, 38), whiteSpace: "nowrap", color: "#000" }}
            >
              Style:
            </label>
            <Win7Select
              id="doc-prefs-page-style"
              name="pageNumberStyle"
              aria-label="Style"
              box={[53, 35, 95, 19]}
              value={style}
              onChange={(e) => {
                setStyle(e.target.value as PageNumberStyle);
                setSavedNotice(false);
              }}
            >
              {PAGE_NUMBER_STYLES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Win7Select>
          </Win7Group>

          {/* Lower-right: View % spinner + Save as Default button beneath it */}
          <label
            htmlFor="doc-prefs-view-zoom"
            style={{ ...at(161, 164), whiteSpace: "nowrap", color: "#000" }}
          >
            View %:
          </label>
          <Win7SpinInput
            id="doc-prefs-view-zoom"
            name="viewZoomPercent"
            ariaLabel="View percentage"
            box={[213, 161, 67, 19]}
            value={viewZoomInput}
            onChange={(next) => {
              setViewZoomInput(next);
              setError("");
              setSavedNotice(false);
            }}
            onStep={stepViewZoom}
          />

          <button
            type="button"
            data-doc-prefs-save-default="true"
            onClick={handleSaveAsDefault}
            style={{ ...win7Button, ...at(161, 184, 120, 21) }}
          >
            <u>S</u>ave as Default
          </button>

          {/* Far-right vertical button column: OK, Cancel, Help, Defaults */}
          <button
            type="submit"
            data-doc-prefs-ok="true"
            style={{ ...win7Button, ...at(286, 9, 59, 22) }}
          >
            OK
          </button>
          <button
            type="button"
            data-doc-prefs-cancel="true"
            onClick={close}
            style={{ ...win7Button, ...at(286, 35, 59, 22) }}
          >
            Cancel
          </button>
          <button
            type="button"
            data-doc-prefs-help="true"
            onClick={() => setHelpOpen((prev) => !prev)}
            style={{ ...win7Button, ...at(286, 61, 59, 22) }}
          >
            Help
          </button>
          <button
            type="button"
            data-doc-prefs-defaults="true"
            onClick={handleDefaults}
            style={{ ...win7Button, ...at(286, 87, 59, 22) }}
          >
            <u>D</u>efaults
          </button>

          {helpOpen ? (
            <div
              role="region"
              aria-label="Document Preferences Help"
              data-doc-prefs-help-panel="true"
              style={{
                position: "absolute",
                left: 6,
                right: 6,
                top: 6,
                background: "#ffffe1",
                border: "1px solid #404040",
                boxShadow: "2px 2px 6px rgba(0,0,0,0.28)",
                padding: "6px 8px",
                color: "#000",
                zIndex: 40,
                lineHeight: "14px",
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 3 }}>Document Preferences Help</div>
              <ul style={{ margin: 0, paddingLeft: 13 }}>
                <li><strong>Measurement Units:</strong> General (mm/cm/in) and Character (pt/mm).</li>
                <li><strong>Pasteboard Size:</strong> Across (%) and Down workspace padding.</li>
                <li><strong>Guides:</strong> Snap Distance and Front/Behind position.</li>
                <li><strong>Rulers:</strong> Visibility and horizontal/vertical Origin.</li>
                <li><strong>Page Number:</strong> Start number and Style (1 2 3, i ii iii, I II III, Urdu Number).</li>
                <li><strong>View %:</strong> Live document canvas zoom (10%–400%).</li>
              </ul>
              <div style={{ textAlign: "right", marginTop: 4 }}>
                <button
                  type="button"
                  data-doc-prefs-help-close="true"
                  onClick={() => setHelpOpen(false)}
                  style={{ ...win7Button, width: 52, height: 19 }}
                >
                  Close
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {savedNotice ? (
          <div
            role="status"
            data-doc-prefs-saved-notice="true"
            style={{
              position: "absolute",
              left: 4,
              right: 4,
              top: "100%",
              marginTop: 4,
              background: "#ffffe1",
              border: "1px solid #808080",
              color: "#1A3A2A",
              fontWeight: 600,
              padding: "3px 6px",
              font: win7Font,
              zIndex: 30,
            }}
          >
            Saved as default for new documents.
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            style={{
              position: "absolute",
              left: 4,
              right: 4,
              top: "100%",
              margin: "4px 0 0",
              padding: "3px 6px",
              background: "#ffffdf",
              border: "1px solid #a00000",
              color: "#a00000",
              font: win7Font,
              zIndex: 31,
            }}
          >
            {error}
          </p>
        ) : null}

        <style>{`
          [data-studio-document-preferences-dialog] legend{background:#f0f0f0!important;color:#000!important}
          [data-studio-document-preferences-dialog] :is(input,button,select,legend){font-family:QalamUITahoma,Tahoma,"Segoe UI",Arial,sans-serif!important}
          [data-studio-document-preferences-dialog] input[type=checkbox],[data-studio-document-preferences-dialog] input[type=radio]{appearance:none;box-sizing:border-box;margin:0;flex-shrink:0;border:1px solid #808080;background:#fff;box-shadow:inset 1px 1px 0 #696969;vertical-align:middle}
          [data-studio-document-preferences-dialog] input[type=checkbox]{width:12px;height:12px}
          [data-studio-document-preferences-dialog] input[type=radio]{width:12px;height:12px;border-radius:50%}
          [data-studio-document-preferences-dialog] input[type=radio]:checked{background:radial-gradient(circle,#000 0 2px,#fff 2.5px)}
          [data-studio-document-preferences-dialog] input[type=checkbox]:checked{background:#fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2 6l3 3 5-6' fill='none' stroke='black' stroke-width='1.5'/%3E%3C/svg%3E") center/10px 10px no-repeat}
          [data-studio-document-preferences-dialog] [data-doc-prefs-close]:hover{background:linear-gradient(180deg,#f9c5be 0%,#ef8679 48%,#da402f 52%,#ea6f60 100%)!important;border-color:#6b221a!important}
        `}</style>
      </form>
    </div>,
    studioOverlayRoot(),
  );
}
