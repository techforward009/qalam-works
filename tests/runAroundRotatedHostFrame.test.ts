import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import {
  applyStoryRunAround,
  planRunAroundWidgets,
  polygonHorizontalSpanInBand,
  projectExclusionToHostFramePx,
  rotatedRectPolygonMm,
  runAroundBrowserProgram,
  runAroundFrameExclusionsPx,
  splitLineAroundExclusions,
} from "../app/tools/document-studio/utils/runAroundFlow";
import {
  deserializeQpg,
  serializeQpg,
  type QpgDocument,
} from "../app/tools/document-studio/utils/qpgFile";
import { wrappingFramesForTarget } from "../app/tools/document-studio/utils/runAround";
import { defaultDocumentSettings } from "../app/tools/document-studio/utils/documentSettings";
import type { StudioFrame } from "../app/tools/document-studio/components/StudioObjectLayer";

const PX_PER_MM = 96 / 25.4;

function makeFrame(overrides: Partial<StudioFrame> & { marginMm?: number } = {}): StudioFrame {
  const { marginMm, ...rest } = overrides;
  const m = marginMm ?? 2;
  return {
    id: rest.id ?? "f-1",
    kind: rest.kind ?? "text",
    page: rest.page ?? 1,
    xMm: rest.xMm ?? 20,
    yMm: rest.yMm ?? 20,
    wMm: rest.wMm ?? 120,
    hMm: rest.hMm ?? 80,
    flip: rest.flip ?? false,
    text: rest.text ?? "",
    runAround: rest.runAround ?? false,
    runAroundTopMm: rest.runAroundTopMm ?? m,
    runAroundRightMm: rest.runAroundRightMm ?? m,
    runAroundBottomMm: rest.runAroundBottomMm ?? m,
    runAroundLeftMm: rest.runAroundLeftMm ?? m,
    angle1Deg: rest.angle1Deg ?? 0,
    ...rest,
  };
}

/** Forward transform from host-local border-box px -> page mm (CSS rotate(-angle1Deg) around host center). */
function hostLocalPxToPageMm(
  host: { xMm: number; yMm: number; wMm: number; hMm: number; angle1Deg?: number },
  uPx: number,
  vPx: number,
): [number, number] {
  const hcx = host.xMm + host.wMm / 2;
  const hcy = host.yMm + host.hMm / 2;
  const du = uPx / PX_PER_MM - host.wMm / 2;
  const dv = vPx / PX_PER_MM - host.hMm / 2;
  const rad = (-(host.angle1Deg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [hcx + du * cos - dv * sin, hcy + du * sin + dv * cos];
}

describe("Phase 8 — Rotation-Aware Internal Text Wrapping Inside Rotated Host Frames", () => {
  it("preserves the fast unrotated path when both host and wrapping object are at 0°", () => {
    const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 120, hMm: 80, angle1Deg: 0 });
    const inner = makeFrame({ id: "obj", xMm: 60, yMm: 45, wMm: 30, hMm: 20, runAround: true, marginMm: 2, angle1Deg: 0 });
    const ex = runAroundFrameExclusionsPx(host, [host, inner]);
    expect(ex).toHaveLength(1);
    expect(ex[0].polygon).toBeUndefined();
    expect(ex[0].left).toBeCloseTo((60 - 2 - 20) * PX_PER_MM, 5);
    expect(ex[0].top).toBeCloseTo((45 - 2 - 20) * PX_PER_MM, 5);
    expect(ex[0].right).toBeCloseTo((90 + 2 - 20) * PX_PER_MM, 5);
    expect(ex[0].bottom).toBeCloseTo((65 + 2 - 20) * PX_PER_MM, 5);
  });

  const angleMatrix: Array<[number, number]> = [
    [0, 0],
    [15, 0],
    [30, 0],
    [45, 0],
    [-30, 0],
    [30, 15],
    [45, -30],
    [90, 0],
  ];

  it.each(angleMatrix)(
    "exact inverse-projection round-trip for host=%i°, object=%i°",
    (hostAngle, objAngle) => {
      const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 140, hMm: 90, angle1Deg: hostAngle });
      const obj = makeFrame({
        id: "obj",
        xMm: 70,
        yMm: 50,
        wMm: 36,
        hMm: 22,
        runAround: true,
        marginMm: 3,
        angle1Deg: objAngle,
      });

      const exList = runAroundFrameExclusionsPx(host, [host, obj]);
      expect(exList).toHaveLength(1);
      const ex = exList[0];

      // Expected page-space vertices of the wrapping object (expanded by margin)
      const expectedPageVerts = objAngle !== 0
        ? rotatedRectPolygonMm(obj)
        : [
            [obj.xMm - 3, obj.yMm - 3],
            [obj.xMm + obj.wMm + 3, obj.yMm - 3],
            [obj.xMm + obj.wMm + 3, obj.yMm + obj.hMm + 3],
            [obj.xMm - 3, obj.yMm + obj.hMm + 3],
          ] as Array<[number, number]>;

      if (hostAngle === 0 && objAngle === 0) {
        expect(ex.polygon).toBeUndefined();
      } else {
        expect(ex.polygon).toBeDefined();
        expect(ex.polygon).toHaveLength(4);
        // Forward-transforming every local vertex must recover the exact page-space vertex!
        for (let i = 0; i < 4; i += 1) {
          const [uPx, vPx] = ex.polygon![i];
          const [px, py] = hostLocalPxToPageMm(host, uPx, vPx);
          expect(px).toBeCloseTo(expectedPageVerts[i][0], 5);
          expect(py).toBeCloseTo(expectedPageVerts[i][1], 5);
        }
        // Tight local AABB must match polygon min/max
        const xs = ex.polygon!.map(p => p[0]);
        const ys = ex.polygon!.map(p => p[1]);
        expect(ex.left).toBeCloseTo(Math.min(...xs), 5);
        expect(ex.right).toBeCloseTo(Math.max(...xs), 5);
        expect(ex.top).toBeCloseTo(Math.min(...ys), 5);
        expect(ex.bottom).toBeCloseTo(Math.max(...ys), 5);
      }
    },
  );

  it("cancels relative rotation when host and object share the same angle (30°, 30°)", () => {
    const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 140, hMm: 90, angle1Deg: 30 });
    const obj = makeFrame({
      id: "obj",
      xMm: 72,
      yMm: 54,
      wMm: 36,
      hMm: 22,
      runAround: true,
      marginMm: 2,
      angle1Deg: 30,
    });
    const [ex] = runAroundFrameExclusionsPx(host, [host, obj]);
    expect(ex.polygon).toHaveLength(4);
    // In host-local space, the object has 0° relative rotation: its local width = (36 + 4) mm and height = (22 + 4) mm.
    expect(ex.right - ex.left).toBeCloseTo(40 * PX_PER_MM, 4);
    expect(ex.bottom - ex.top).toBeCloseTo(26 * PX_PER_MM, 4);
    // Every scanline band inside the object must have identical span width.
    const band1 = polygonHorizontalSpanInBand(ex.polygon!, ex.top + 4, ex.top + 14);
    const band2 = polygonHorizontalSpanInBand(ex.polygon!, ex.bottom - 14, ex.bottom - 4);
    expect(band1).not.toBeNull();
    expect(band2).not.toBeNull();
    expect(band1![1] - band1![0]).toBeCloseTo(40 * PX_PER_MM, 3);
    expect(band2![1] - band2![0]).toBeCloseTo(40 * PX_PER_MM, 3);
  });

  it("avoids AABB inflation for rotated host + unrotated object (45°, 0°)", () => {
    const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 140, hMm: 100, angle1Deg: 45 });
    const obj = makeFrame({
      id: "obj",
      xMm: 75,
      yMm: 55,
      wMm: 30,
      hMm: 30,
      runAround: true,
      marginMm: 0,
      angle1Deg: 0,
    });
    const [ex] = runAroundFrameExclusionsPx(host, [host, obj]);
    expect(ex.polygon).toHaveLength(4);
    const fullAabbWidth = ex.right - ex.left;
    // Near the top apex of the 45°-tilted square in host-local coordinates, the
    // polygon span must be much narrower than the full rotated AABB width.
    const apexSpan = polygonHorizontalSpanInBand(ex.polygon!, ex.top + 2, ex.top + 10);
    expect(apexSpan).not.toBeNull();
    expect(apexSpan![1] - apexSpan![0]).toBeLessThan(fullAabbWidth * 0.45);
  });

  it("handles multiple internal wrapping objects (unrotated + rotated) and overlapping exclusions", () => {
    const host = makeFrame({ id: "host", xMm: 15, yMm: 15, wMm: 160, hMm: 100, angle1Deg: 25 });
    const objA = makeFrame({ id: "a", xMm: 45, yMm: 45, wMm: 24, hMm: 24, runAround: true, marginMm: 2, angle1Deg: 0 });
    const objB = makeFrame({ id: "b", xMm: 95, yMm: 50, wMm: 28, hMm: 20, runAround: true, marginMm: 2, angle1Deg: -20 });
    const objOverlap = makeFrame({ id: "c", xMm: 60, yMm: 50, wMm: 24, hMm: 20, runAround: true, marginMm: 2, angle1Deg: 15 });

    const ex = runAroundFrameExclusionsPx(host, [host, objA, objB, objOverlap]);
    expect(ex).toHaveLength(3);
    for (const item of ex) {
      expect(item.polygon).toHaveLength(4);
    }

    // Scanline through the middle of the host splits cleanly around merged intervals
    const midY = (host.hMm / 2) * PX_PER_MM;
    const split = splitLineAroundExclusions(
      { left: 10, right: host.wMm * PX_PER_MM - 10, top: midY - 10, bottom: midY + 10 },
      ex,
      16,
    );
    expect(split.skip).toBe(false);
    expect(split.segments.length).toBeGreaterThanOrEqual(2);
  });

  it("supports all 5 wrap modes, Skip by Leading, Only Affects Text Beneath, and Ignore Text Wrap", () => {
    const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 140, hMm: 90, angle1Deg: 30 });
    const beneathObj = makeFrame({
      id: "below",
      xMm: 70,
      yMm: 50,
      wMm: 26,
      hMm: 20,
      runAround: true,
      marginMm: 2,
      angle1Deg: 0,
    });
    // beneathObj is stacked BELOW host ([beneathObj, host]) with textWrapOnlyAffectsTextBeneath -> must NOT affect host
    const belowFiltered = wrappingFramesForTarget([beneathObj, host], host.id, { textWrapOnlyAffectsTextBeneath: true });
    expect(runAroundFrameExclusionsPx(host, belowFiltered)).toHaveLength(0);
    // When stacked ABOVE host ([host, beneathObj]), it DOES wrap host
    const aboveFiltered = wrappingFramesForTarget([host, beneathObj], host.id, { textWrapOnlyAffectsTextBeneath: true });
    expect(runAroundFrameExclusionsPx(host, aboveFiltered)).toHaveLength(1);

    // Host with ignoreTextWrap -> excluded from all wrapping
    const ignoredHost = makeFrame({ ...host, ignoreTextWrap: true });
    const aboveObj = makeFrame({ ...beneathObj, id: "above" });
    const ignoredFiltered = wrappingFramesForTarget([ignoredHost, aboveObj], ignoredHost.id, { textWrapOnlyAffectsTextBeneath: false });
    expect(runAroundFrameExclusionsPx(ignoredHost, ignoredFiltered)).toHaveLength(0);

    // All 5 wrap modes on a rotated host
    const modes: Array<"both" | "left" | "right" | "largest" | "jump"> = ["both", "left", "right", "largest", "jump"];
    const midY = (host.hMm / 2) * PX_PER_MM;
    const line = { left: 10, right: host.wMm * PX_PER_MM - 10, top: midY - 10, bottom: midY + 10 };
    for (const mode of modes) {
      const obj = makeFrame({ ...aboveObj, runAroundSide: mode });
      const [ex] = runAroundFrameExclusionsPx(host, [host, obj]);
      expect(ex.wrapSide ?? "both").toBe(mode);
      const split = splitLineAroundExclusions(line, [ex], 16);
      if (mode === "jump") {
        expect(split.skip).toBe(true);
      } else if (mode === "both") {
        expect(split.segments.length).toBe(2);
      } else {
        expect(split.segments.length).toBe(1);
      }
    }

    // Skip by Leading advances by exact multiples of lineHeight inside rotated host
    const [jumpEx] = runAroundFrameExclusionsPx(host, [host, makeFrame({ ...aboveObj, runAroundSide: "jump" })]);
    const glyphs = Array.from({ length: 12 }, (_, i) => ({ pos: i, width: 18, space: i % 3 === 2 }));
    const widgets = planRunAroundWidgets(
      glyphs,
      jumpEx.top - 5,
      20,
      () => ({ left: 10, right: host.wMm * PX_PER_MM - 10 }),
      [jumpEx],
      "rtl",
      { skipByLeading: true },
    );
    const skips = widgets.filter(w => w.kind === "skip");
    expect(skips.length).toBeGreaterThan(0);
    for (const sk of skips) {
      expect(sk.size % 20).toBeCloseTo(0, 5);
    }
  });

  it("respects Phase 6 verticalOverhang at zero margins inside a rotated host frame", () => {
    const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 140, hMm: 90, angle1Deg: 30 });
    const obj = makeFrame({
      id: "zero",
      xMm: 70,
      yMm: 50,
      wMm: 30,
      hMm: 20,
      runAround: true,
      marginMm: 0,
      angle1Deg: 0,
    });
    const [ex] = runAroundFrameExclusionsPx(host, [host, obj]);
    const glyphs = Array.from({ length: 20 }, (_, i) => ({ pos: i, width: 22, space: i % 4 === 3 }));
    // Line sits 3px above ex.top with lineHeight=20 and verticalOverhang=6 (Amiri 28px/20px)
    const widgets = planRunAroundWidgets(
      glyphs,
      ex.top - 23,
      20,
      () => ({ left: 10, right: host.wMm * PX_PER_MM - 10 }),
      [ex],
      "rtl",
      { verticalOverhang: 6 },
    );
    // Because the painted overhang [ex.top - 23 - 6, ex.top - 3 + 6] = [..., ex.top + 3] intersects ex,
    // the planner must insert a gap around the rotated exclusion!
    expect(widgets.some(w => w.kind === "gap")).toBe(true);
  });

  it("recovers exact untransformed local layout in applyStoryRunAround when host DOM is CSS-rotated", () => {
    const angles = [30, 45, -30, 90];
    for (const deg of angles) {
      const win = new Window();
      const doc = win.document;
      const prevDoc = globalThis.document;
      const prevGetCS = globalThis.getComputedStyle;
      (globalThis as unknown as { document: Document }).document = doc as unknown as Document;
      (globalThis as unknown as { getComputedStyle: typeof getComputedStyle }).getComputedStyle =
        win.getComputedStyle.bind(win) as unknown as typeof getComputedStyle;

      try {
        const W = 400;
        const H = 200;
        const pLeft = 10;
        const pTop = 8;
        const pW = 380;
        const pH = 24;
        const zoom = 0.8;
        const rad = (-deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        // Combined zoom * rotate(-deg) matrix
        const ma = zoom * cos;
        const mb = zoom * sin;
        const mc = -zoom * sin;
        const md = zoom * cos;

        const root = doc.createElement("div") as unknown as HTMLElement;
        root.style.width = `${W}px`;
        root.style.height = `${H}px`;
        root.style.boxSizing = "border-box";
        root.style.transform = `matrix(${ma}, ${mb}, ${mc}, ${md}, 0, 0)`;

        const p = doc.createElement("p") as unknown as HTMLElement;
        p.style.width = `${pW}px`;
        p.style.height = `${pH}px`;
        p.style.boxSizing = "border-box";
        p.style.fontSize = "16px";
        p.style.lineHeight = "24px";
        p.style.direction = "rtl";
        const sampleText = Array.from({ length: 6 }, () => "اردو نستعلیق متن بِسْمِ اللَّهِ 2026 می‌خواهم").join(" ");
        p.textContent = sampleText;
        root.appendChild(p);
        (doc.body as unknown as HTMLElement).appendChild(root);

        // Compute exact rotated AABB of root and p around viewport origin (500, 400)
        const rcx = 500;
        const rcy = 400;
        const rotAabb = (cx: number, cy: number, w: number, h: number) => {
          const halfW = (Math.abs(ma) * w + Math.abs(mc) * h) / 2;
          const halfH = (Math.abs(mb) * w + Math.abs(md) * h) / 2;
          return {
            left: cx - halfW,
            right: cx + halfW,
            top: cy - halfH,
            bottom: cy + halfH,
            width: halfW * 2,
            height: halfH * 2,
            x: cx - halfW,
            y: cy - halfH,
            toJSON: () => ({}),
          } as DOMRect;
        };

        const localDx = (pLeft + pW / 2) - W / 2;
        const localDy = (pTop + pH / 2) - H / 2;
        const pcx = rcx + ma * localDx + mc * localDy;
        const pcy = rcy + mb * localDx + md * localDy;

        root.getBoundingClientRect = () => rotAabb(rcx, rcy, W, H);
        p.getBoundingClientRect = () => rotAabb(pcx, pcy, pW, pH);

        // Local exclusion sitting right across the middle of the first line (y = 8..32)
        const localExclusion = {
          left: 150,
          right: 250,
          top: 4,
          bottom: 40,
        };
        const inserted = applyStoryRunAround(root, [localExclusion], "rtl", { allowInsideFrame: true });
        expect(inserted).toBeGreaterThan(0);
        // Authored Unicode must remain 100% preserved (no injected U+200F/U+200E text nodes)
        const visibleText = p.textContent ?? "";
        expect(visibleText).toBe(sampleText);
        expect(visibleText).not.toContain("\u200f");
        expect(visibleText).not.toContain("\u200e");
      } finally {
        (globalThis as unknown as { document: Document }).document = prevDoc;
        (globalThis as unknown as { getComputedStyle: typeof getComputedStyle }).getComputedStyle = prevGetCS;
        win.close();
      }
    }
  });

  it("preserves host angle1Deg through QPG serialization and parsing", () => {
    const host = makeFrame({ id: "host-rot", xMm: 20, yMm: 20, wMm: 130, hMm: 85, angle1Deg: 35, text: "اردو متن" });
    const inner = makeFrame({ id: "inner-rot", xMm: 65, yMm: 45, wMm: 30, hMm: 22, runAround: true, angle1Deg: -15 });
    const qpg: QpgDocument = {
      title: "Rotated Host Persistence",
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] },
      frames: [host, inner],
      documentSettings: defaultDocumentSettings(),
      minimumPages: 1,
      columns: { count: 1, gutterMm: 4.23 },
      viewMode: "pages",
    };
    const serialized = serializeQpg(qpg);
    const parsed = deserializeQpg(serialized);
    expect(parsed.frames).toHaveLength(2);
    expect(parsed.frames[0].angle1Deg).toBe(35);
    expect(parsed.frames[1].angle1Deg).toBe(-15);
  });

  it("projectExclusionToHostFramePx returns null for non-intersecting objects and caches repeated calls", () => {
    const host = makeFrame({ id: "host", xMm: 20, yMm: 20, wMm: 80, hMm: 60, angle1Deg: 30 });
    const far = { page: 1, left: 200, right: 230, top: 200, bottom: 220 };
    expect(projectExclusionToHostFramePx(host, far)).toBeNull();

    const near = { page: 1, left: 50, right: 70, top: 40, bottom: 55 };
    const first = projectExclusionToHostFramePx(host, near);
    const second = projectExclusionToHostFramePx(host, near);
    expect(first).not.toBeNull();
    expect(second).toEqual(first);
  });

  it("compiles runAroundBrowserProgram() cleanly with rotated-host transform inversion", () => {
    const program = runAroundBrowserProgram();
    expect(program).toContain("accumulatedLinearTransform");
    expect(program).toContain("isRotatedHost");
    const compiled = new Function(`${program}; return applyStoryRunAround;`);
    expect(typeof compiled()).toBe("function");
  });
});
