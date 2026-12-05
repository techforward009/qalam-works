/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioTextFrame } from "../app/tools/document-studio/components/StudioTextFrame";
import {
  MULTI_LINE_OVERSET_COLOR,
  MULTI_LINE_OVERSET_STRIP_HEIGHT_PX,
  isMultiLineTextOverset,
} from "../app/tools/document-studio/utils/multiLineFrame";

const noop = () => {};

describe("isMultiLineTextOverset", () => {
  it("detects overflow beyond client height minus tolerance without flagging empty or fitting text", () => {
    expect(isMultiLineTextOverset({ text: "", scrollHeightPx: 140, clientHeightPx: 80 })).toBe(false);
    expect(isMultiLineTextOverset({ text: "مختصر عبارت", scrollHeightPx: 80, clientHeightPx: 80 })).toBe(false);
    expect(isMultiLineTextOverset({ text: "سبک", scrollHeightPx: 81, clientHeightPx: 80 })).toBe(false);
    expect(isMultiLineTextOverset({ text: "زیادہ عبارت\nمزید سطر", scrollHeightPx: 82, clientHeightPx: 80 })).toBe(true);
    expect(isMultiLineTextOverset({ text: "سطر\n\n\n\n", scrollHeightPx: 130, clientHeightPx: 80 })).toBe(true);
    expect(isMultiLineTextOverset({ text: "invalid", scrollHeightPx: Number.NaN, clientHeightPx: 80 })).toBe(false);
    expect(isMultiLineTextOverset({ text: "zero", scrollHeightPx: 80, clientHeightPx: 0 })).toBe(false);
  });
});

describe("StudioTextFrame multi-line clipping, scroll prevention, and overset indicator", () => {
  let scrollHeightDesc: PropertyDescriptor | undefined;
  let clientHeightDesc: PropertyDescriptor | undefined;

  afterEach(() => {
    cleanup();
    if (scrollHeightDesc) Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", scrollHeightDesc);
    if (clientHeightDesc) Object.defineProperty(HTMLTextAreaElement.prototype, "clientHeight", clientHeightDesc);
    scrollHeightDesc = undefined;
    clientHeightDesc = undefined;
  });

  function installMetrics(scrollHeightRef: { value: number }, clientHeightRef: { value: number }) {
    scrollHeightDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "scrollHeight");
    clientHeightDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "clientHeight");
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get() { return scrollHeightRef.value; },
    });
    Object.defineProperty(HTMLTextAreaElement.prototype, "clientHeight", {
      configurable: true,
      get() { return clientHeightRef.value; },
    });
  }

  it("renders the red bottom overset indicator only when multi-line content overflows and preserves complete text", () => {
    const scrollHeight = { value: 90 };
    const clientHeight = { value: 90 };
    installMetrics(scrollHeight, clientHeight);

    const frameProps = (text: string, frameHeightMm = 25, singleLine = false) =>
      createElement(StudioTextFrame, {
        frameId: "ml-1",
        text,
        singleLine,
        frameWidthMm: 60,
        frameHeightMm,
        editable: true,
        onFocus: noop,
        onText: noop,
        onRestore: noop,
        onStyle: noop,
      });

    const { container, rerender } = render(
      createElement("div", { style: { position: "relative", width: 226, height: 94 } }, frameProps("مختصر اردو عبارت")),
    );

    const textarea = container.querySelector("textarea")!;
    expect(textarea.style.overflow).toBe("hidden");
    expect(container.querySelector('[data-studio-text-overset="true"]')).toBeNull();
    expect(textarea.getAttribute("data-studio-frame-overset")).toBeNull();

    // Long text overflows without changing frameHeightMm; full text stays intact in textarea.value.
    const longText = "پہلی سطر\nدوسری سطر\nتیسری سطر\nچوتھی سطر\nپانچویں سطر";
    scrollHeight.value = 180;
    rerender(createElement("div", { style: { position: "relative", width: 226, height: 94 } }, frameProps(longText, 25)));

    expect(textarea.value).toBe(longText);
    expect(textarea.getAttribute("data-studio-frame-overset")).toBe("true");
    const strip = container.querySelector<HTMLElement>('[data-studio-text-overset="true"]');
    expect(strip).not.toBeNull();
    expect(strip!.style.height).toBe(`${MULTI_LINE_OVERSET_STRIP_HEIGHT_PX}px`);
    expect(strip!.style.background).toBe(MULTI_LINE_OVERSET_COLOR);
    expect(MULTI_LINE_OVERSET_COLOR).toBe("#DC2626");

    // Any internal scroll offset attempt resets back to 0.
    textarea.scrollTop = 45;
    fireEvent.scroll(textarea);
    expect(textarea.scrollTop).toBe(0);

    // Manually enlarging frame height clears the overset indicator without truncating text.
    clientHeight.value = 190;
    rerender(createElement("div", { style: { position: "relative", width: 226, height: 194 } }, frameProps(longText, 52)));
    expect(container.querySelector('[data-studio-text-overset="true"]')).toBeNull();
    expect(textarea.value).toBe(longText);

    // Single-line frames never render the multi-line overset strip even when scrollHeight exceeds clientHeight.
    scrollHeight.value = 180;
    clientHeight.value = 90;
    rerender(createElement("div", { style: { position: "relative", width: 226, height: 94 } }, frameProps(longText, 25, true)));
    expect(container.querySelector('[data-studio-text-overset="true"]')).toBeNull();
  });

  it("pins scroll offsets via keyup and focus handlers without triggering auto-height callbacks", () => {
    const onAutoHeight = vi.fn();
    const { container } = render(
      createElement(
        "div",
        { style: { position: "relative", width: 226, height: 94 } },
        createElement(StudioTextFrame, {
          frameId: "ml-2",
          text: "عبارت",
          singleLine: false,
          frameWidthMm: 60,
          frameHeightMm: 25,
          onAutoHeight,
          editable: true,
          onFocus: noop,
          onText: noop,
          onRestore: noop,
          onStyle: noop,
        }),
      ),
    );
    const textarea = container.querySelector("textarea")!;
    textarea.scrollTop = 24;
    fireEvent.keyUp(textarea, { key: "ArrowDown" });
    expect(textarea.scrollTop).toBe(0);
    expect(onAutoHeight).not.toHaveBeenCalled();
  });
});
