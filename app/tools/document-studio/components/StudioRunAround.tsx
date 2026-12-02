"use client";

import { useLayoutEffect } from "react";
import type { Editor } from "@tiptap/react";
import { createRunAroundPlugin, runAroundFrameKey, runAroundKey, RUN_AROUND_REFRESH, setRunAroundFrames } from "../extensions/RunAroundLayout";
import type { StudioFrame } from "./StudioObjectLayer";
import type { RunAroundCompositionSettings } from "../utils/runAround";

/** Screen-only story wrap. Print and PDF keep their own path. */
export function StudioRunAround({
  editor,
  frames,
  composition,
}: {
  editor: Editor | null;
  frames: readonly StudioFrame[];
  composition?: RunAroundCompositionSettings;
}) {
  useLayoutEffect(() => {
    if (!editor) return;
    editor.registerPlugin(createRunAroundPlugin());
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(runAroundKey);
    };
  }, [editor]);

  const key = runAroundFrameKey(frames, composition);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    setRunAroundFrames(editor.view, frames, composition);
    editor.view.dispatch(editor.view.state.tr.setMeta(RUN_AROUND_REFRESH, key).setMeta("addToHistory", false));
  }, [editor, key, frames, composition]);
  return null;
}
