import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  BoardComponent,
  BoardJson,
  CatalogComponent,
  CopperLayer,
  TracePoint,
} from "../../../shared/board";
import { getWorldPadPosition, makeId, nextRefDesignator, snapToGrid } from "./boardMath";

export type EditorTool = "select" | "pan" | "trace" | "via" | "delete";

export interface LayerVisibility {
  topCopper: boolean;
  bottomCopper: boolean;
  silkscreen: boolean;
  outline: boolean;
  grid: boolean;
}

interface PcbCanvasProps {
  board: BoardJson;
  tool: EditorTool;
  activeLayer: CopperLayer;
  armedPart: CatalogComponent | null;
  selectedId: { kind: "component" | "trace" | "via"; id: string } | null;
  layers: LayerVisibility;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onSelect: (sel: { kind: "component" | "trace" | "via"; id: string } | null) => void;
  onBoardChange: (next: BoardJson, recordHistory: boolean) => void;
  onPartPlaced: () => void;
  onCursorMove: (pos: TracePoint) => void;
}

interface ViewState {
  offsetX: number;
  offsetY: number;
  scale: number; // pixels per mm
}

function pointToSegmentDist(p: TracePoint, a: TracePoint, b: TracePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export const PcbCanvas: React.FC<PcbCanvasProps> = ({
  board,
  tool,
  activeLayer,
  armedPart,
  selectedId,
  layers,
  zoom,
  onZoomChange,
  onSelect,
  onBoardChange,
  onPartPlaced,
  onCursorMove,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [view, setView] = useState<ViewState>({ offsetX: 0, offsetY: 0, scale: zoom });
  const [centered, setCentered] = useState(false);

  const [cursorMm, setCursorMm] = useState<TracePoint>({ x: 0, y: 0 });
  const [draftTrace, setDraftTrace] = useState<TracePoint[]>([]);
  const [isSpaceDown, setIsSpaceDown] = useState(false);

  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const dragCompRef = useRef<{
    id: string;
    grabOffsetX: number;
    grabOffsetY: number;
    snapshotBoard: BoardJson;
    moved: boolean;
  } | null>(null);

  // Sync external zoom button changes
  useEffect(() => {
    setView((prev) => {
      if (Math.abs(prev.scale - zoom) < 0.01) return prev;
      const cx = size.width / 2;
      const cy = size.height / 2;
      const worldX = (cx - prev.offsetX) / prev.scale;
      const worldY = (cy - prev.offsetY) / prev.scale;
      return {
        scale: zoom,
        offsetX: cx - worldX * zoom,
        offsetY: cy - worldY * zoom,
      };
    });
  }, [zoom, size.width, size.height]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Center board on first load
  useEffect(() => {
    if (centered || size.width <= 0 || size.height <= 0) return;
    const fitScale = Math.min(
      (size.width * 0.72) / board.board.widthMm,
      (size.height * 0.72) / board.board.heightMm,
      10
    );
    const initialScale = Math.max(4, Math.round(fitScale * 2) / 2);
    setView({
      scale: initialScale,
      offsetX: (size.width - board.board.widthMm * initialScale) / 2,
      offsetY: (size.height - board.board.heightMm * initialScale) / 2,
    });
    onZoomChange(initialScale);
    setCentered(true);
  }, [centered, size.width, size.height, board.board.widthMm, board.board.heightMm, onZoomChange]);

  // Keyboard shortcuts for Space pan and Escape cancel draft trace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        setIsSpaceDown(true);
      } else if (e.key === "Escape") {
        setDraftTrace([]);
        if (armedPart) onPartPlaced();
      } else if (e.key === "Enter" && draftTrace.length >= 2) {
        const netName = `NET_${board.traces.length + 1}`;
        onBoardChange(
          {
            ...board,
            traces: [
              ...board.traces,
              {
                id: makeId("tr"),
                net: netName,
                layer: activeLayer,
                widthMm: 0.6,
                points: draftTrace,
              },
            ],
          },
          true
        );
        setDraftTrace([]);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setIsSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [draftTrace, activeLayer, board, onBoardChange, armedPart, onPartPlaced]);

  // Cancel trace draft if switching away from trace tool
  useEffect(() => {
    if (tool !== "trace" && draftTrace.length > 0) {
      setDraftTrace([]);
    }
  }, [tool, draftTrace.length]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): TracePoint => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - view.offsetX) / view.scale,
        y: (sy - view.offsetY) / view.scale,
      };
    },
    [view]
  );

  const findNearestPad = useCallback(
    (worldPt: TracePoint, maxDistMm = 1.6): TracePoint | null => {
      let best: TracePoint | null = null;
      let bestDist = maxDistMm;
      for (const comp of board.components) {
        for (const pad of comp.footprint.pads) {
          const wp = getWorldPadPosition(comp, pad);
          const d = Math.hypot(worldPt.x - wp.x, worldPt.y - wp.y);
          if (d < bestDist) {
            bestDist = d;
            best = { x: Number(wp.x.toFixed(3)), y: Number(wp.y.toFixed(3)) };
          }
        }
      }
      return best;
    },
    [board.components]
  );

  const hitTestComponent = useCallback(
    (worldPt: TracePoint): BoardComponent | null => {
      for (let i = board.components.length - 1; i >= 0; i--) {
        const comp = board.components[i];
        const dx = worldPt.x - comp.x;
        const dy = worldPt.y - comp.y;
        const rad = (-comp.rotation * Math.PI) / 180;
        const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
        const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
        const hw = Math.max(comp.footprint.widthMm / 2, 2.5);
        const hh = Math.max(comp.footprint.heightMm / 2, 2.5);
        if (Math.abs(lx) <= hw + 0.6 && Math.abs(ly) <= hh + 0.6) {
          return comp;
        }
      }
      return null;
    },
    [board.components]
  );

  const hitTestTrace = useCallback(
    (worldPt: TracePoint): string | null => {
      for (let i = board.traces.length - 1; i >= 0; i--) {
        const tr = board.traces[i];
        if (tr.layer === "top" && !layers.topCopper) continue;
        if (tr.layer === "bottom" && !layers.bottomCopper) continue;
        for (let j = 0; j < tr.points.length - 1; j++) {
          const d = pointToSegmentDist(worldPt, tr.points[j], tr.points[j + 1]);
          if (d <= Math.max(tr.widthMm, 0.9)) {
            return tr.id;
          }
        }
      }
      return null;
    },
    [board.traces, layers.topCopper, layers.bottomCopper]
  );

  const hitTestVia = useCallback(
    (worldPt: TracePoint): string | null => {
      for (let i = board.vias.length - 1; i >= 0; i--) {
        const v = board.vias[i];
        if (Math.hypot(worldPt.x - v.x, worldPt.y - v.y) <= v.outerDiameterMm * 0.85) {
          return v.id;
        }
      }
      return null;
    },
    [board.vias]
  );

  // Render canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    // Subtle workspace backdrop
    ctx.fillStyle = "#080c14";
    ctx.fillRect(0, 0, size.width, size.height);

    ctx.save();
    ctx.translate(view.offsetX, view.offsetY);
    ctx.scale(view.scale, view.scale);

    const { widthMm, heightMm, gridMm } = board.board;

    // Board FR-4 green solder mask surface
    ctx.fillStyle = "#0d3b2d";
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 24;
    ctx.fillRect(0, 0, widthMm, heightMm);
    ctx.shadowBlur = 0;

    // Grid dots inside board
    if (layers.grid && gridMm > 0) {
      const step = gridMm;
      ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
      const r = Math.max(0.08, 0.9 / view.scale);
      for (let gx = 0; gx <= widthMm + 0.01; gx += step) {
        for (let gy = 0; gy <= heightMm + 0.01; gy += step) {
          ctx.beginPath();
          ctx.arc(gx, gy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Board outline
    if (layers.outline) {
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = Math.max(0.25, 1.8 / view.scale);
      ctx.strokeRect(0, 0, widthMm, heightMm);
    }

    // Draw traces helper
    const drawTraceList = (layer: CopperLayer, color: string) => {
      for (const tr of board.traces) {
        if (tr.layer !== layer || tr.points.length < 2) continue;
        const isSel = selectedId?.kind === "trace" && selectedId.id === tr.id;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(tr.points[0].x, tr.points[0].y);
        for (let i = 1; i < tr.points.length; i++) {
          ctx.lineTo(tr.points[i].x, tr.points[i].y);
        }
        ctx.strokeStyle = isSel ? "#ffffff" : color;
        ctx.lineWidth = isSel ? tr.widthMm + 0.45 : tr.widthMm;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = isSel ? 1 : 0.92;
        ctx.stroke();
        ctx.restore();
      }
    };

    if (layers.bottomCopper) drawTraceList("bottom", "#38bdf8");
    if (layers.topCopper) drawTraceList("top", "#f97316");

    // Draft trace while routing
    if (draftTrace.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(draftTrace[0].x, draftTrace[0].y);
      for (let i = 1; i < draftTrace.length; i++) {
        ctx.lineTo(draftTrace[i].x, draftTrace[i].y);
      }
      ctx.lineTo(cursorMm.x, cursorMm.y);
      ctx.strokeStyle = activeLayer === "top" ? "#fb923c" : "#38bdf8";
      ctx.lineWidth = 0.6;
      ctx.setLineDash([1.2, 0.9]);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }

    // Draw vias
    for (const v of board.vias) {
      const isSel = selectedId?.kind === "via" && selectedId.id === v.id;
      ctx.beginPath();
      ctx.arc(v.x, v.y, v.outerDiameterMm / 2, 0, Math.PI * 2);
      ctx.fillStyle = isSel ? "#ffffff" : "#d4af37";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(v.x, v.y, v.drillDiameterMm / 2, 0, Math.PI * 2);
      ctx.fillStyle = "#080c14";
      ctx.fill();
    }

    // Draw components
    for (const comp of board.components) {
      const isSel = selectedId?.kind === "component" && selectedId.id === comp.id;
      const fp = comp.footprint;
      ctx.save();
      ctx.translate(comp.x, comp.y);
      ctx.rotate((comp.rotation * Math.PI) / 180);

      // Component body
      const bodyColor =
        typeof comp.props?.ledColor === "string" ? comp.props.ledColor : fp.bodyColor;

      if (layers.silkscreen) {
        ctx.fillStyle = bodyColor;
        ctx.globalAlpha = 0.86;
        if (fp.bodyShape === "circle") {
          const rad = Math.min(fp.widthMm, fp.heightMm) / 2;
          ctx.beginPath();
          ctx.arc(0, 0, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = isSel ? "#38bdf8" : "#f8fafc";
          ctx.lineWidth = isSel ? 0.4 : 0.22;
          ctx.stroke();
        } else {
          ctx.fillRect(-fp.widthMm / 2, -fp.heightMm / 2, fp.widthMm, fp.heightMm);
          ctx.strokeStyle = isSel ? "#38bdf8" : "#f8fafc";
          ctx.lineWidth = isSel ? 0.42 : 0.22;
          ctx.strokeRect(-fp.widthMm / 2, -fp.heightMm / 2, fp.widthMm, fp.heightMm);

          // IC notch for DIP chips
          if (fp.bodyShape === "ic" || fp.bodyShape === "mcu") {
            ctx.beginPath();
            ctx.arc(0, -fp.heightMm / 2, 1.1, 0, Math.PI);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }

      // Pads
      for (const pad of fp.pads) {
        ctx.save();
        ctx.translate(pad.x, pad.y);
        ctx.fillStyle = "#e0b65c";
        if (pad.shape === "rect") {
          ctx.fillRect(-pad.width / 2, -pad.height / 2, pad.width, pad.height);
        } else if (pad.shape === "oval") {
          ctx.beginPath();
          ctx.ellipse(0, 0, pad.width / 2, pad.height / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, pad.width / 2, 0, Math.PI * 2);
          ctx.fill();
        }

        if (pad.drill > 0) {
          ctx.beginPath();
          ctx.arc(0, 0, pad.drill / 2, 0, Math.PI * 2);
          ctx.fillStyle = "#080c14";
          ctx.fill();
        }

        // Tiny pin label
        if (layers.silkscreen && view.scale >= 6 && pad.label) {
          ctx.fillStyle = "#f1f5f9";
          ctx.font = `600 ${Math.max(0.85, 1.0)}px monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const offsetY = pad.y >= 0 ? pad.height / 2 + 0.9 : -(pad.height / 2 + 0.9);
          ctx.fillText(pad.label, 0, offsetY);
        }
        ctx.restore();
      }

      // Selection bounding ring
      if (isSel) {
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 0.25;
        ctx.setLineDash([0.8, 0.6]);
        ctx.strokeRect(
          -fp.widthMm / 2 - 0.9,
          -fp.heightMm / 2 - 0.9,
          fp.widthMm + 1.8,
          fp.heightMm + 1.8
        );
        ctx.setLineDash([]);
      }

      ctx.restore();

      // Ref designator text (always upright!)
      if (layers.silkscreen) {
        ctx.fillStyle = isSel ? "#7dd3fc" : "#ffffff";
        ctx.font = "700 1.65px monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        const labelOffset =
          comp.rotation % 180 === 0 ? comp.footprint.heightMm / 2 : comp.footprint.widthMm / 2;
        ctx.fillText(comp.ref, comp.x, comp.y - labelOffset - 0.7);
      }
    }

    // Ghost preview when placing a new part
    if (armedPart) {
      const fp = armedPart.footprint;
      ctx.save();
      ctx.translate(cursorMm.x, cursorMm.y);
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = fp.bodyColor;
      ctx.fillRect(-fp.widthMm / 2, -fp.heightMm / 2, fp.widthMm, fp.heightMm);
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 0.35;
      ctx.strokeRect(-fp.widthMm / 2, -fp.heightMm / 2, fp.widthMm, fp.heightMm);
      for (const pad of fp.pads) {
        ctx.beginPath();
        ctx.arc(pad.x, pad.y, pad.width / 2, 0, Math.PI * 2);
        ctx.fillStyle = "#e0b65c";
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();

    // Small mm scale bar bottom-left
    const barMm = 10;
    const barPx = barMm * view.scale;
    ctx.strokeStyle = "#93a4bd";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(16, size.height - 16);
    ctx.lineTo(16 + barPx, size.height - 16);
    ctx.stroke();
    ctx.fillStyle = "#93a4bd";
    ctx.font = "600 11px monospace";
    ctx.fillText(`${barMm} mm`, 16, size.height - 22);
  }, [board, view, size, layers, selectedId, draftTrace, cursorMm, activeLayer, armedPart]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextScale = Math.max(2.5, Math.min(36, view.scale * factor));
    const wx = (sx - view.offsetX) / view.scale;
    const wy = (sy - view.offsetY) / view.scale;
    setView({
      scale: nextScale,
      offsetX: sx - wx * nextScale,
      offsetY: sy - wy * nextScale,
    });
    onZoomChange(nextScale);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    const snapped = {
      x: snapToGrid(world.x, board.board.gridMm),
      y: snapToGrid(world.y, board.board.gridMm),
    };

    // Pan with middle mouse, Space+click, or Pan tool
    if (e.button === 1 || isSpaceDown || tool === "pan") {
      panStateRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        originX: view.offsetX,
        originY: view.offsetY,
      };
      return;
    }

    if (e.button !== 0) return;

    // Place armed component
    if (armedPart) {
      const ref = nextRefDesignator(board.components, armedPart.refPrefix);
      const newComp: BoardComponent = {
        id: makeId("cmp"),
        catalogSlug: armedPart.slug,
        ref,
        value: armedPart.defaultValue,
        x: snapped.x,
        y: snapped.y,
        rotation: 0,
        side: activeLayer,
        props: armedPart.slug === "led" ? { ledColor: "#ef4444" } : undefined,
        footprint: armedPart.footprint,
      };
      onBoardChange({ ...board, components: [...board.components, newComp] }, true);
      onSelect({ kind: "component", id: newComp.id });
      onPartPlaced();
      return;
    }

    if (tool === "via") {
      const via = {
        id: makeId("via"),
        x: snapped.x,
        y: snapped.y,
        outerDiameterMm: 1.8,
        drillDiameterMm: 0.9,
        net: `NET_${board.vias.length + 1}`,
      };
      onBoardChange({ ...board, vias: [...board.vias, via] }, true);
      onSelect({ kind: "via", id: via.id });
      return;
    }

    if (tool === "trace") {
      const padSnap = findNearestPad(world);
      const pt = padSnap ?? snapped;
      if (draftTrace.length === 0) {
        setDraftTrace([pt]);
      } else {
        const last = draftTrace[draftTrace.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.05) return;
        const nextPoints = [...draftTrace, pt];
        if (padSnap) {
          // Auto-finish trace when clicking a destination pad
          onBoardChange(
            {
              ...board,
              traces: [
                ...board.traces,
                {
                  id: makeId("tr"),
                  net: `NET_${board.traces.length + 1}`,
                  layer: activeLayer,
                  widthMm: 0.6,
                  points: nextPoints,
                },
              ],
            },
            true
          );
          setDraftTrace([]);
        } else {
          setDraftTrace(nextPoints);
        }
      }
      return;
    }

    if (tool === "delete") {
      const comp = hitTestComponent(world);
      if (comp) {
        onBoardChange(
          { ...board, components: board.components.filter((c) => c.id !== comp.id) },
          true
        );
        onSelect(null);
        return;
      }
      const viaId = hitTestVia(world);
      if (viaId) {
        onBoardChange({ ...board, vias: board.vias.filter((v) => v.id !== viaId) }, true);
        onSelect(null);
        return;
      }
      const trId = hitTestTrace(world);
      if (trId) {
        onBoardChange(
          { ...board, traces: board.traces.filter((t) => t.id !== trId) },
          true
        );
        onSelect(null);
      }
      return;
    }

    // Select / drag
    const comp = hitTestComponent(world);
    if (comp) {
      onSelect({ kind: "component", id: comp.id });
      dragCompRef.current = {
        id: comp.id,
        grabOffsetX: world.x - comp.x,
        grabOffsetY: world.y - comp.y,
        snapshotBoard: board,
        moved: false,
      };
      return;
    }

    const viaId = hitTestVia(world);
    if (viaId) {
      onSelect({ kind: "via", id: viaId });
      return;
    }

    const trId = hitTestTrace(world);
    if (trId) {
      onSelect({ kind: "trace", id: trId });
      return;
    }

    onSelect(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panStateRef.current?.active) {
      const p = panStateRef.current;
      setView((prev) => ({
        ...prev,
        offsetX: p.originX + (e.clientX - p.startX),
        offsetY: p.originY + (e.clientY - p.startY),
      }));
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    const padSnap = tool === "trace" ? findNearestPad(world) : null;
    const snapped = padSnap ?? {
      x: snapToGrid(world.x, board.board.gridMm),
      y: snapToGrid(world.y, board.board.gridMm),
    };
    setCursorMm(snapped);
    onCursorMove(snapped);

    if (dragCompRef.current) {
      const drag = dragCompRef.current;
      const nx = snapToGrid(world.x - drag.grabOffsetX, board.board.gridMm);
      const ny = snapToGrid(world.y - drag.grabOffsetY, board.board.gridMm);
      const current = board.components.find((c) => c.id === drag.id);
      if (current && (current.x !== nx || current.y !== ny)) {
        drag.moved = true;
        onBoardChange(
          {
            ...board,
            components: board.components.map((c) =>
              c.id === drag.id ? { ...c, x: nx, y: ny } : c
            ),
          },
          false
        );
      }
    }
  };

  const handlePointerUp = () => {
    if (panStateRef.current) panStateRef.current = null;
    if (dragCompRef.current) {
      if (dragCompRef.current.moved) {
        onBoardChange(board, true);
      }
      dragCompRef.current = null;
    }
  };

  const handleDoubleClick = () => {
    if (tool === "trace" && draftTrace.length >= 2) {
      onBoardChange(
        {
          ...board,
          traces: [
            ...board.traces,
            {
              id: makeId("tr"),
              net: `NET_${board.traces.length + 1}`,
              layer: activeLayer,
              widthMm: 0.6,
              points: draftTrace,
            },
          ],
        },
        true
      );
      setDraftTrace([]);
    }
  };

  const cursorStyle =
    isSpaceDown || tool === "pan"
      ? "grab"
      : armedPart || tool === "trace" || tool === "via"
        ? "crosshair"
        : tool === "delete"
          ? "not-allowed"
          : "default";

  return (
    <div ref={containerRef} style={{ width: "100%", height: "100%" }}>
      <canvas
        ref={canvasRef}
        className="pcb-canvas"
        style={{ cursor: cursorStyle }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      />
    </div>
  );
};
