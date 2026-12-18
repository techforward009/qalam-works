"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { studioOverlayRoot } from "../utils/inpageToolbar";
import { contextMenuPosition } from "../utils/textContextMenu";
import {
  INPAGE_MENU_FRAME_STYLE,
  INPAGE_MENU_HOVER_BG,
  INPAGE_MENU_HOVER_BORDER,
  INPAGE_MENU_ITEM_STYLE,
  INPAGE_MENU_SEPARATOR_CLASS,
  inpageMenuGutterBackground,
} from "../utils/inpageMenuStyle";
import type { MasterInstanceContextRequest } from "./StudioMasterOverlay";

export type MasterContextActionId =
  | "unlock"
  | "lock"
  | "send-to-back"
  | "bring-to-front"
  | "send-backward"
  | "bring-forward"
  | "delete-on-page"
  | "restore-object"
  | "restore-page-stack";

const itemStyle: React.CSSProperties = {
  ...INPAGE_MENU_ITEM_STYLE,
  textAlign: "left",
};

export function StudioMasterContextMenu({
  request,
  isUnlocked,
  hasObjectOverride,
  hasPageCustomZOrder,
  onClose,
  onAction,
}: {
  request: MasterInstanceContextRequest | null;
  isUnlocked: boolean;
  hasObjectOverride: boolean;
  hasPageCustomZOrder: boolean;
  onClose: () => void;
  onAction: (action: MasterContextActionId, page: number, masterFrameId: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!request || !rootRef.current) return;
    setPos(
      contextMenuPosition(
        request.x,
        request.y,
        rootRef.current.offsetWidth,
        rootRef.current.offsetHeight,
        window.innerWidth,
        window.innerHeight,
      ),
    );
  }, [request]);

  useEffect(() => {
    if (!request) return;
    const onOutside = (event: Event) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onClose);
    };
  }, [request, onClose]);

  if (!request) return null;

  const entries: ReadonlyArray<{
    id: MasterContextActionId;
    label: string;
    disabled?: boolean;
    separatorAfter?: boolean;
  }> = [
    isUnlocked
      ? { id: "lock", label: "Lock on This Page", separatorAfter: true }
      : { id: "unlock", label: "Unlock on This Page", separatorAfter: true },
    { id: "send-to-back", label: "Send to Back" },
    { id: "bring-to-front", label: "Bring to Front" },
    { id: "send-backward", label: "Send Backward" },
    { id: "bring-forward", label: "Bring Forward", separatorAfter: true },
    { id: "delete-on-page", label: "Delete / Hide on This Page" },
    { id: "restore-object", label: "Restore Master Object", disabled: !hasObjectOverride },
    { id: "restore-page-stack", label: "Restore Page Stacking", disabled: !hasPageCustomZOrder },
  ];

  return createPortal(
    <>
      <style>{`
        [data-studio-master-context-menu] [role="menuitem"]:not(:disabled):hover,
        [data-studio-master-context-menu] [role="menuitem"]:not(:disabled):focus-visible {
          background: ${INPAGE_MENU_HOVER_BG} !important;
          box-shadow: inset 0 0 0 1px ${INPAGE_MENU_HOVER_BORDER};
          outline: none;
        }
        [data-studio-master-context-menu] [role="menuitem"]:disabled {
          color: #808080 !important;
          text-shadow: 1px 1px 0 #fff;
        }
      `}</style>
      <div
        ref={rootRef}
        role="menu"
        aria-label="Master object context menu"
        data-studio-master-context-menu="true"
        dir="ltr"
        className="fixed z-[125] py-0.5"
        style={{
          ...pos,
          ...INPAGE_MENU_FRAME_STYLE,
          backgroundImage: inpageMenuGutterBackground(false),
          width: 214,
          maxWidth: "calc(100vw - 8px)",
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {entries.map((entry) => (
          <div key={entry.id}>
            <button
              type="button"
              role="menuitem"
              data-master-menu={entry.id}
              disabled={entry.disabled}
              aria-disabled={entry.disabled || undefined}
              style={{ ...itemStyle, color: entry.disabled ? "#808080" : "#000" }}
              className="block w-full text-left"
              onClick={() => {
                const { page, masterFrameId } = request;
                onClose();
                onAction(entry.id, page, masterFrameId);
              }}
            >
              {entry.label}
            </button>
            {entry.separatorAfter ? <div role="separator" className={INPAGE_MENU_SEPARATOR_CLASS} /> : null}
          </div>
        ))}
      </div>
    </>,
    studioOverlayRoot(),
  );
}
