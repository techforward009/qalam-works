// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import {
  applyDefaultDocumentPageNumberPreferences,
  DEFAULT_DOCUMENT_PREFERENCES,
  defaultDocumentSettings,
  loadDefaultDocumentPageNumberPreferences,
  parseDocumentPreferences,
  parseDocumentSettings,
} from "../app/tools/document-studio/utils/documentSettings";
import { StudioDocumentPreferencesDialog } from "../app/tools/document-studio/components/StudioDocumentPreferencesDialog";
import DocumentCanvas from "../app/tools/document-studio/components/DocumentCanvas";
import { resolvePageLayout } from "../app/tools/document-studio/utils/pageLayout";
import { deserializeQpg, serializeQpg, type QpgDocument } from "../app/tools/document-studio/utils/qpgFile";
import { createDefaultMasterPages, PAGE_NUMBER_TOKEN } from "../app/tools/document-studio/utils/masterPages";
import { createEmptyMasterStories } from "../app/tools/document-studio/utils/linkedStories";
import { createEmptyPageOverrides, setPreservedPageFloor } from "../app/tools/document-studio/utils/pageStacking";
import { clampDocumentZoomPercent, parseStoredZoom } from "../app/tools/document-studio/utils/documentView";
import { calculateWindowRulerTicks } from "../app/tools/document-studio/utils/windowRuler";

const a4Layout = resolvePageLayout({ size: "a4", orientation: "portrait", marginPreset: "normal" });

describe("InPage 2009 Document Preferences Dialog — Complete Layout & Functional Controls", () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders all 6 classic InPage 2009 groups, View %, far-right OK/Cancel/Help/Defaults, and bottom Save as Default", () => {
    render(
      <StudioDocumentPreferencesDialog
        editor={null}
        value={{ firstPageNumber: 1, pageNumberStyle: "decimal", viewZoomPercent: 100 }}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = document.querySelector("[data-studio-document-preferences-dialog='true']")!;
    expect(dialog).toBeTruthy();

    // All 5 outer classic group boxes + nested Position & Origin sub-boxes
    const groups = Array.from(dialog.querySelectorAll("fieldset[data-classic-group]")).map((el) =>
      el.getAttribute("data-classic-group"),
    );
    expect(groups).toEqual(["Measurement Units", "Pasteboard Size", "Guides", "Position", "Rulers", "Origin", "Page Number"]);

    // Default field values matching original InPage 2009 Windows 7 reference
    expect(dialog.querySelector<HTMLSelectElement>("select[name='generalUnit']")!.value).toBe("mm");
    expect(dialog.querySelector<HTMLSelectElement>("select[name='characterUnit']")!.value).toBe("pt");
    expect(dialog.querySelector<HTMLInputElement>("input[name='pasteboardAcross']")!.value).toBe("15%");
    expect(dialog.querySelector<HTMLInputElement>("input[name='pasteboardDown']")!.value).toBe("25mm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='guidesSnapDistance']")!.value).toBe("2mm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='guidesPosition'][value='front']")!.checked).toBe(true);
    expect(dialog.querySelector<HTMLInputElement>("input[name='guidesPosition'][value='behind']")!.checked).toBe(false);
    expect(dialog.querySelector<HTMLInputElement>("input[name='rulersVisible']")!.checked).toBe(true);
    expect(dialog.querySelector<HTMLInputElement>("input[name='rulerOriginAcross']")!.value).toBe("0mm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='rulerOriginDown']")!.value).toBe("0mm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='pageNumberStart']")!.value).toBe("1");
    expect(dialog.querySelector<HTMLSelectElement>("select[name='pageNumberStyle']")!.value).toBe("decimal");
    expect(dialog.querySelector<HTMLInputElement>("input[name='viewZoomPercent']")!.value).toBe("100%");

    // Verify spinbuttons work on Start and View %
    fireEvent.click(dialog.querySelector("button[aria-label='Increase Start']")!);
    expect(dialog.querySelector<HTMLInputElement>("input[name='pageNumberStart']")!.value).toBe("2");
    fireEvent.click(dialog.querySelector("button[aria-label='Increase View percentage']")!);
    expect(dialog.querySelector<HTMLInputElement>("input[name='viewZoomPercent']")!.value).toBe("105%");

    // All 5 action buttons present and enabled
    expect(dialog.querySelector("[data-doc-prefs-ok='true']")?.textContent).toBe("OK");
    expect(dialog.querySelector("[data-doc-prefs-cancel='true']")?.textContent).toBe("Cancel");
    expect(dialog.querySelector("[data-doc-prefs-help='true']")?.textContent).toBe("Help");
    expect(dialog.querySelector("[data-doc-prefs-defaults='true']")?.textContent).toBe("Defaults");
    expect(dialog.querySelector("[data-doc-prefs-save-default='true']")?.textContent).toBe("Save as Default");
  });

  it("never displays an invalid 0% View % value and clamps custom zoom percentages cleanly", () => {
    expect(clampDocumentZoomPercent(0)).toBe(10);
    expect(parseStoredZoom("115")).toBe(115);
    expect(parseStoredZoom("0")).toBe(100);

    render(
      <StudioDocumentPreferencesDialog
        editor={null}
        value={{ firstPageNumber: 1, pageNumberStyle: "decimal", viewZoomPercent: 0 }}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(document.querySelector<HTMLInputElement>("input[name='viewZoomPercent']")!.value).toBe("100%");
  });

  it("converts unit-aware fields when switching General unit, applies all edited values on OK, and supports Help + Defaults + Cancel + Save as Default", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <StudioDocumentPreferencesDialog
        editor={null}
        value={{ firstPageNumber: 1, pageNumberStyle: "decimal", viewZoomPercent: 100 }}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    const dialog = document.querySelector("[data-studio-document-preferences-dialog='true']")!;

    // Switch General unit to Centimeters -> 25mm becomes 2.5cm, 2mm becomes 0.2cm
    fireEvent.change(dialog.querySelector("select[name='generalUnit']")!, { target: { value: "cm" } });
    expect(dialog.querySelector<HTMLInputElement>("input[name='pasteboardDown']")!.value).toBe("2.5cm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='guidesSnapDistance']")!.value).toBe("0.2cm");

    // Edit every control
    fireEvent.change(dialog.querySelector("select[name='characterUnit']")!, { target: { value: "mm" } });
    fireEvent.change(dialog.querySelector("input[name='pasteboardAcross']")!, { target: { value: "25%" } });
    fireEvent.change(dialog.querySelector("input[name='pasteboardDown']")!, { target: { value: "4cm" } });
    fireEvent.change(dialog.querySelector("input[name='guidesSnapDistance']")!, { target: { value: "0.5cm" } });
    fireEvent.click(dialog.querySelector("input[name='guidesPosition'][value='behind']")!);
    fireEvent.click(dialog.querySelector("input[name='rulersVisible']")!); // uncheck
    fireEvent.change(dialog.querySelector("input[name='rulerOriginAcross']")!, { target: { value: "1cm" } });
    fireEvent.change(dialog.querySelector("input[name='rulerOriginDown']")!, { target: { value: "2cm" } });
    fireEvent.change(dialog.querySelector("input[name='pageNumberStart']")!, { target: { value: "5" } });
    fireEvent.change(dialog.querySelector("select[name='pageNumberStyle']")!, { target: { value: "urdu" } });
    fireEvent.change(dialog.querySelector("input[name='viewZoomPercent']")!, { target: { value: "125" } });

    // Functional Help button opens contextual help panel & closes it
    fireEvent.click(dialog.querySelector("[data-doc-prefs-help='true']")!);
    expect(dialog.querySelector("[data-doc-prefs-help-panel='true']")?.textContent).toContain("Measurement Units");
    fireEvent.click(dialog.querySelector("[data-doc-prefs-help-close='true']")!);
    expect(dialog.querySelector("[data-doc-prefs-help-panel='true']")).toBeNull();

    // Save as Default persists defaults for new documents without applying yet
    fireEvent.click(dialog.querySelector("[data-doc-prefs-save-default='true']")!);
    expect(onApply).not.toHaveBeenCalled();
    expect(loadDefaultDocumentPageNumberPreferences()).toMatchObject({
      firstPageNumber: 5,
      pageNumberStyle: "urdu",
      preferences: {
        measurementUnits: { general: "cm", character: "mm" },
        pasteboard: { acrossPercent: 25, downMm: 40 },
        guides: { snapDistanceMm: 5, position: "behind" },
        rulers: { visible: false, originAcrossMm: 10, originDownMm: 20 },
      },
    });

    // Defaults resets dialog fields to factory defaults WITHOUT applying or overwriting localStorage
    fireEvent.click(dialog.querySelector("[data-doc-prefs-defaults='true']")!);
    expect(onApply).not.toHaveBeenCalled();
    expect(dialog.querySelector<HTMLSelectElement>("select[name='generalUnit']")!.value).toBe("mm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='pasteboardAcross']")!.value).toBe("15%");
    expect(dialog.querySelector<HTMLInputElement>("input[name='pasteboardDown']")!.value).toBe("25mm");
    expect(dialog.querySelector<HTMLInputElement>("input[name='guidesPosition'][value='front']")!.checked).toBe(true);
    expect(dialog.querySelector<HTMLInputElement>("input[name='rulersVisible']")!.checked).toBe(true);
    expect(dialog.querySelector<HTMLInputElement>("input[name='pageNumberStart']")!.value).toBe("1");
    expect(dialog.querySelector<HTMLSelectElement>("select[name='pageNumberStyle']")!.value).toBe("decimal");
    expect(dialog.querySelector<HTMLInputElement>("input[name='viewZoomPercent']")!.value).toBe("100%");
    // Saved default in localStorage was NOT overwritten by clicking Defaults
    expect(loadDefaultDocumentPageNumberPreferences()?.firstPageNumber).toBe(5);

    // Re-apply custom settings and click OK
    fireEvent.change(dialog.querySelector("select[name='generalUnit']")!, { target: { value: "in" } });
    fireEvent.change(dialog.querySelector("input[name='pasteboardAcross']")!, { target: { value: "30%" } });
    fireEvent.change(dialog.querySelector("input[name='pageNumberStart']")!, { target: { value: "7" } });
    fireEvent.change(dialog.querySelector("select[name='pageNumberStyle']")!, { target: { value: "roman-upper" } });
    fireEvent.change(dialog.querySelector("input[name='viewZoomPercent']")!, { target: { value: "150" } });
    fireEvent.click(dialog.querySelector("[data-doc-prefs-ok='true']")!);

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toMatchObject({
      firstPageNumber: 7,
      pageNumberStyle: "roman-upper",
      viewZoomPercent: 150,
      preferences: {
        measurementUnits: { general: "in", character: "pt" },
        pasteboard: { acrossPercent: 30 },
      },
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // New document inherits Save as Default; existing saved document retains its own preferences
    const freshDoc = applyDefaultDocumentPageNumberPreferences(defaultDocumentSettings());
    expect(freshDoc.page.firstPageNumber).toBe(5);
    expect(freshDoc.page.pageNumberStyle).toBe("urdu");
    expect(freshDoc.preferences?.pasteboard.acrossPercent).toBe(25);
    expect(freshDoc.preferences?.guides.position).toBe("behind");

    const existingDoc = parseDocumentSettings({
      ...defaultDocumentSettings(),
      page: { ...defaultDocumentSettings().page, firstPageNumber: 2, pageNumberStyle: "roman-lower" },
      preferences: { ...DEFAULT_DOCUMENT_PREFERENCES, pasteboard: { acrossPercent: 10, downMm: 15 } },
    });
    const preserved = applyDefaultDocumentPageNumberPreferences(existingDoc);
    expect(preserved.page.firstPageNumber).toBe(2);
    expect(preserved.page.pageNumberStyle).toBe("roman-lower");
    expect(preserved.preferences?.pasteboard.acrossPercent).toBe(10);
  });

  it("persists document preferences through QPG v2 roundtrip while keeping QPG v1 backward-compatible", () => {
    const settings = defaultDocumentSettings();
    settings.page.firstPageNumber = 5;
    settings.page.pageNumberStyle = "roman-lower";
    settings.preferences = {
      measurementUnits: { general: "in", character: "mm" },
      pasteboard: { acrossPercent: 22, downMm: 35 },
      guides: { snapDistanceMm: 4, position: "behind" },
      rulers: { visible: false, originAcrossMm: 12, originDownMm: 8 },
    };
    const mp = createDefaultMasterPages(settings, "rtl");
    mp.single.frames.push({
      id: "sl-pg",
      kind: "text",
      page: 1,
      xMm: 20,
      yMm: 10,
      wMm: 150,
      hMm: 10,
      flip: false,
      text: `صفحہ ${PAGE_NUMBER_TOKEN}`,
      textRuns: [{ text: "صفحہ " }, { text: PAGE_NUMBER_TOKEN, format: { fontSizePt: 18, color: "#0000FF" } }],
      singleLine: true,
    });

    const qpgV2: QpgDocument = {
      title: "Prefs Roundtrip",
      content: { type: "doc", content: [{ type: "paragraph", content: [] }] },
      documentSettings: settings,
      frames: [],
      minimumPages: 3,
      columns: { count: 1, gutterMm: 4.2333 },
      viewMode: "pages",
      masterPages: mp,
      masterStories: createEmptyMasterStories(),
      pageOverrides: setPreservedPageFloor(createEmptyPageOverrides(), 11),
    };

    const serializedV2 = serializeQpg(qpgV2);
    expect(serializedV2).toContain('"version":2');
    const reloadedV2 = deserializeQpg(serializedV2);
    const parsedV2Settings = parseDocumentSettings(reloadedV2.documentSettings);
    expect(parsedV2Settings.preferences).toEqual(settings.preferences);
    expect(parsedV2Settings.page.firstPageNumber).toBe(5);
    expect(parsedV2Settings.page.pageNumberStyle).toBe("roman-lower");
    expect(reloadedV2.pageOverrides?.preservedPageFloor).toBe(11);

    // QPG v1 without `preferences` still opens cleanly with factory defaults
    const v1Json = JSON.stringify({
      format: "qalam-page",
      version: 1,
      title: "Legacy V1",
      content: { type: "doc", content: [{ type: "paragraph", content: [] }] },
      documentSettings: defaultDocumentSettings(),
      frames: [],
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.2333 },
      viewMode: "pages",
    });
    const reloadedV1 = deserializeQpg(v1Json);
    expect(parseDocumentPreferences(reloadedV1.documentSettings.preferences)).toEqual(DEFAULT_DOCUMENT_PREFERENCES);
  });

  it("wires live ruler units, ruler origin, pasteboard size, and guide position onto DocumentCanvas and WindowRuler", () => {
    const mmTicks = calculateWindowRulerTicks({ lengthPx: 400, originPx: 50, pxPerMm: 3.78, positiveDirection: 1, unit: "mm" });
    const cmTicks = calculateWindowRulerTicks({ lengthPx: 400, originPx: 50, pxPerMm: 3.78, positiveDirection: 1, unit: "cm" });
    const inTicks = calculateWindowRulerTicks({ lengthPx: 400, originPx: 50, pxPerMm: 3.78, positiveDirection: 1, unit: "in" });
    expect(mmTicks.some((t) => t.label === "20")).toBe(true);
    expect(cmTicks.some((t) => t.label === "2")).toBe(true);
    expect(inTicks.some((t) => t.label === "1")).toBe(true);

    const settings = defaultDocumentSettings();
    settings.preferences = {
      measurementUnits: { general: "in", character: "mm" },
      pasteboard: { acrossPercent: 25, downMm: 40 },
      guides: { snapDistanceMm: 5, position: "behind" },
      rulers: { visible: true, originAcrossMm: 10, originDownMm: 15 },
    };

    render(
      <DocumentCanvas
        editor={null}
        dir="rtl"
        isUr={false}
        isEditorEmpty={false}
        documentSettings={settings}
        pageLayout={a4Layout}
        viewMode="pages"
        zoom={125}
        rulerVisible
        rulerUnit="in"
        onLoadExample={vi.fn()}
        onWrapperClick={vi.fn()}
      />,
    );

    const root = document.querySelector("[data-studio-pasteboard='true']")!;
    expect(root.getAttribute("data-studio-general-unit")).toBe("in");
    expect(root.getAttribute("data-studio-char-unit")).toBe("mm");
    expect(root.getAttribute("data-studio-pasteboard-across-pct")).toBe("25");
    expect(root.getAttribute("data-studio-pasteboard-down-mm")).toBe("40");
    expect(root.getAttribute("data-studio-guides-position")).toBe("behind");
    expect(root.getAttribute("data-studio-guides-snap-mm")).toBe("5");
    expect(root.getAttribute("data-studio-ruler-origin-across-mm")).toBe("10");
    expect(root.getAttribute("data-studio-ruler-origin-down-mm")).toBe("15");
    expect(document.querySelector("[data-studio-ruler='true']")?.getAttribute("data-ruler-unit")).toBe("in");
    expect(document.querySelector("[data-studio-pasteboard-guide='left']")?.className).toContain("z-0");
  });
});
