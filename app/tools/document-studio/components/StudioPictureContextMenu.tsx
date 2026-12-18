"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DocumentZoom } from "../utils/documentView";
import { studioOverlayRoot } from "../utils/inpageToolbar";
import { CONTEXT_ZOOMS, contextMenuPosition } from "../utils/textContextMenu";
import {
  INPAGE_MENU_FRAME_STYLE,
  INPAGE_MENU_HOVER_BG,
  INPAGE_MENU_HOVER_BORDER,
  INPAGE_MENU_ITEM_STYLE,
  INPAGE_MENU_SEPARATOR_CLASS,
  inpageMenuGutterBackground,
} from "../utils/inpageMenuStyle";
import {
  pictureContextItems,
  type PictureContextItemId,
  type PictureContextToolMode,
} from "../utils/pictureContextMenu";

const itemStyle: React.CSSProperties = {
  ...INPAGE_MENU_ITEM_STYLE,
  textAlign: "left",
};

function enabledItems(menu: HTMLElement | null) {
  return menu ? [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')] : [];
}

export type PictureContextRequest = {
  id: string;
  x: number;
  y: number;
  mode: PictureContextToolMode;
};

export type ExtraPictureContextItem = {
  id: string;
  label: string;
  disabled?: boolean;
  separatorBefore?: boolean;
};

export function StudioPictureContextMenu({
  toolMode,
  disabledIds,
  getDisabledIds,
  getExtraItems,
  onZoom,
  onAction,
  onExtraAction,
}: {
  toolMode: PictureContextToolMode;
  disabledIds?: ReadonlySet<PictureContextItemId>;
  getDisabledIds?: (mode: PictureContextToolMode, frameId: string) => ReadonlySet<PictureContextItemId>;
  getExtraItems?: (mode: PictureContextToolMode, frameId: string) => ReadonlyArray<ExtraPictureContextItem>;
  onZoom: (zoom: DocumentZoom) => void;
  onAction: (id: Exclude<PictureContextItemId, "zoom">, frameId: string, mode: PictureContextToolMode) => void;
  onExtraAction?: (id: string, frameId: string, mode: PictureContextToolMode) => void;
}) {
  const [menu, setMenu] = useState<PictureContextRequest | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const [subPosition, setSubPosition] = useState({ left: 0, top: 0 });
  const root = useRef<HTMLDivElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const zoomTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const close = (restoreFocus = false) => {
    setMenu(null);
    setZoomOpen(false);
    if (restoreFocus) returnFocus.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const openDetail = (detail?: { id?: string; x: number; y: number; tool?: string }) => {
      if (!detail) return;
      const mode: PictureContextToolMode =
        detail.tool === "select-empty"
          ? "arrow-empty"
          : detail.tool === "select"
            ? "arrow"
            : detail.tool === "text"
              ? "hand"
              : toolMode;
      if (!detail.id && mode !== "arrow-empty") return;
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setMenu({ id: detail.id ?? "", x: detail.x, y: detail.y, mode });
      setZoomOpen(false);
      delete (window as Window & { __studioPictureContextRequest?: unknown }).__studioPictureContextRequest;
    };
    const open = (event: Event) => {
      openDetail((event as CustomEvent<{ id?: string; x: number; y: number; tool?: string }>).detail);
    };
    window.addEventListener("studio-picture-context", open);
    const pending = (window as Window & { __studioPictureContextRequest?: { id?: string; x: number; y: number; tool?: string } }).__studioPictureContextRequest;
    openDetail(pending);
    return () => window.removeEventListener("studio-picture-context", open);
  }, [toolMode]);

  useEffect(() => {
    if (!menu) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && (root.current?.contains(event.target) || submenu.current?.contains(event.target))) return;
      close();
    };
    const dismiss = () => close();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !root.current) return;
    setPosition(
      contextMenuPosition(menu.x, menu.y, root.current.offsetWidth, root.current.offsetHeight, window.innerWidth, window.innerHeight),
    );
    enabledItems(root.current)[0]?.focus({ preventScroll: true });
  }, [menu]);

  useLayoutEffect(() => {
    if (!zoomOpen || !zoomTrigger.current || !submenu.current) return;
    const rect = zoomTrigger.current.getBoundingClientRect();
    const width = submenu.current.offsetWidth;
    const x = rect.right + width + 4 <= window.innerWidth ? rect.right : rect.left - width;
    setSubPosition(contextMenuPosition(x, rect.top, width, submenu.current.offsetHeight, window.innerWidth, window.innerHeight));
  }, [zoomOpen, position]);

  const onKeyDown = (event: React.KeyboardEvent, sub = false) => {
    const items = enabledItems(sub ? submenu.current : root.current);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (["ArrowDown", "ArrowUp", "Home", "End", "Escape", "ArrowLeft", "ArrowRight", "Tab"].includes(event.key)) {
      event.preventDefault();
    }
    if (event.key === "ArrowDown") items[(index + 1) % items.length]?.focus({ preventScroll: true });
    else if (event.key === "ArrowUp") items[index <= 0 ? items.length - 1 : index - 1]?.focus({ preventScroll: true });
    else if (event.key === "Home") items[0]?.focus({ preventScroll: true });
    else if (event.key === "End") items.at(-1)?.focus({ preventScroll: true });
    else if (event.key === "Escape" || event.key === "ArrowLeft") {
      if (sub || zoomOpen) {
        setZoomOpen(false);
        zoomTrigger.current?.focus({ preventScroll: true });
      } else {
        close(true);
      }
    } else if (event.key === "ArrowRight" && !sub && document.activeElement === zoomTrigger.current) {
      setZoomOpen(true);
      requestAnimationFrame(() => enabledItems(submenu.current)[0]?.focus({ preventScroll: true }));
    } else if (event.key === "Tab") {
      close(true);
    }
  };

  if (!menu) return null;

  const items = pictureContextItems(menu.mode);
  const extraItems = getExtraItems ? getExtraItems(menu.mode, menu.id) : [];

  return createPortal(
    <>
      <style>{`
        [data-studio-picture-menu] [role="menuitem"]:not(:disabled):hover,
        [data-studio-picture-menu] [role="menuitem"]:not(:disabled):focus-visible,
        [data-studio-picture-menu] [role="menuitem"][aria-expanded="true"],
        [data-studio-picture-context-zoom] [role="menuitem"]:not(:disabled):hover,
        [data-studio-picture-context-zoom] [role="menuitem"]:not(:disabled):focus-visible {
          background: ${INPAGE_MENU_HOVER_BG} !important;
          box-shadow: inset 0 0 0 1px ${INPAGE_MENU_HOVER_BORDER};
          outline: none;
        }
        [data-studio-picture-menu] [role="menuitem"]:disabled,
        [data-studio-picture-context-zoom] [role="menuitem"]:disabled {
          color: #808080 !important;
          text-shadow: 1px 1px 0 #fff;
        }
      `}</style>
      <div
        ref={root}
        role="menu"
        aria-label={
          menu.mode === "hand"
            ? "Picture hand context menu"
            : menu.mode === "arrow-empty"
              ? "Canvas object context menu"
              : "Picture object context menu"
        }
        data-studio-picture-menu={menu.mode}
        dir="ltr"
        className="fixed z-[120] py-0.5"
        style={{
          ...position,
          ...INPAGE_MENU_FRAME_STYLE,
          backgroundImage: inpageMenuGutterBackground(false),
          width: 190,
          maxWidth: "calc(100vw - 8px)",
          maxHeight: "calc(100vh - 8px)",
          overflowY: "auto",
        }}
        onKeyDown={(event) => onKeyDown(event)}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {items.map((item) => {
          if (item.id === "zoom") {
            return (
              <div key={item.id}>
                <button
                  ref={zoomTrigger}
                  type="button"
                  role="menuitem"
                  data-picture-menu="zoom"
                  aria-haspopup="menu"
                  aria-expanded={zoomOpen}
                  style={{ ...itemStyle, paddingRight: 26 }}
                  className="flex w-full items-center text-left"
                  onPointerEnter={() => setZoomOpen(true)}
                  onClick={() => {
                    setZoomOpen(true);
                    requestAnimationFrame(() => enabledItems(submenu.current)[0]?.focus({ preventScroll: true }));
                  }}
                >
                  <span>{item.label}</span>
                  <span aria-hidden style={{ position: "absolute", right: 11, top: 7, width: 0, height: 0, borderTop: "4px solid transparent", borderBottom: "4px solid transparent", borderLeft: "5px solid #000" }} />
                </button>
                <div role="separator" className={INPAGE_MENU_SEPARATOR_CLASS} />
              </div>
            );
          }
          const actionId = item.id;
          const disabled = Boolean(
            disabledIds?.has(actionId) || getDisabledIds?.(menu.mode, menu.id).has(actionId),
          );
          const separatorAfter =
            actionId === "importPicture"
            || (menu.mode === "arrow" && actionId === "selectAll")
            || actionId === "clear";
          return (
            <div key={actionId}>
              <button
                type="button"
                role="menuitem"
                data-picture-menu={actionId}
                disabled={disabled}
                aria-disabled={disabled || undefined}
                style={{ ...itemStyle, color: disabled ? "#808080" : "#000" }}
                className={`block w-full text-left ${disabled ? "cursor-default" : ""}`}
                onPointerEnter={() => setZoomOpen(false)}
                onClick={() => {
                  const targetId = menu.id;
                  const mode = menu.mode;
                  close();
                  onAction(actionId, targetId, mode);
                }}
              >
                {item.label}
              </button>
              {separatorAfter ? <div role="separator" className={INPAGE_MENU_SEPARATOR_CLASS} /> : null}
            </div>
          );
        })}
        {extraItems.map((extra) => (
          <div key={`extra-${extra.id}`}>
            {extra.separatorBefore ? <div role="separator" className={INPAGE_MENU_SEPARATOR_CLASS} /> : null}
            <button
              type="button"
              role="menuitem"
              data-picture-menu-extra={extra.id}
              disabled={extra.disabled}
              aria-disabled={extra.disabled || undefined}
              style={{ ...itemStyle, color: extra.disabled ? "#808080" : "#000" }}
              className={`block w-full text-left ${extra.disabled ? "cursor-default" : ""}`}
              onPointerEnter={() => setZoomOpen(false)}
              onClick={() => {
                const targetId = menu.id;
                const mode = menu.mode;
                close();
                onExtraAction?.(extra.id, targetId, mode);
              }}
            >
              {extra.label}
            </button>
          </div>
        ))}
      </div>
      {zoomOpen ? (
        <div
          ref={submenu}
          role="menu"
          aria-label="Zoom"
          data-studio-picture-context-zoom
          dir="ltr"
          className="fixed z-[121] py-0.5"
          style={{
            ...subPosition,
            ...INPAGE_MENU_FRAME_STYLE,
            backgroundImage: inpageMenuGutterBackground(false),
            width: 150,
            maxWidth: "calc(100vw - 8px)",
            maxHeight: "calc(100vh - 8px)",
            overflowY: "auto",
          }}
          onKeyDown={(event) => onKeyDown(event, true)}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {CONTEXT_ZOOMS.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              style={itemStyle}
              className="block w-full text-left"
              onClick={() => {
                close(true);
                onZoom(item.value);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </>,
    studioOverlayRoot(),
  );
}
