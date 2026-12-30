import type { BoardComponent, BoardJson, TracePoint } from "../../../shared/board";
import { getWorldPadPosition } from "../editor/boardMath";
import { buildSpiceNetlist } from "../sim/netlistBuilder";

export interface DrcIssue {
  id: string;
  level: "error" | "warning";
  code: string;
  message: string;
  x: number;
  y: number;
}

export interface DrcReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  issues: DrcIssue[];
}

function getBounds(comp: BoardComponent) {
  const rotSwap = Math.abs(comp.rotation % 180) === 90;
  const hw = (rotSwap ? comp.footprint.heightMm : comp.footprint.widthMm) / 2;
  const hh = (rotSwap ? comp.footprint.widthMm : comp.footprint.heightMm) / 2;
  return {
    minX: comp.x - hw,
    maxX: comp.x + hw,
    minY: comp.y - hh,
    maxY: comp.y + hh,
  };
}

function pointToSegDist(p: TracePoint, a: TracePoint, b: TracePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function runBoardDrc(board: BoardJson): DrcReport {
  const issues: DrcIssue[] = [];
  const { widthMm, heightMm } = board.board;

  // 1. Out-of-bounds components / pads
  for (const comp of board.components) {
    const b = getBounds(comp);
    if (b.minX < 0 || b.minY < 0 || b.maxX > widthMm || b.maxY > heightMm) {
      issues.push({
        id: `oob_${comp.id}`,
        level: "error",
        code: "EDGE",
        message: `${comp.ref} extends outside the ${widthMm}x${heightMm} mm board edge.`,
        x: Math.max(2, Math.min(widthMm - 2, comp.x)),
        y: Math.max(2, Math.min(heightMm - 2, comp.y)),
      });
    }
  }

  // 2. Overlapping component courtyards (skip tiny headers/ground pads touching neatly if minor)
  for (let i = 0; i < board.components.length; i++) {
    for (let j = i + 1; j < board.components.length; j++) {
      const a = board.components[i];
      const b = board.components[j];
      const ba = getBounds(a);
      const bb = getBounds(b);
      const overlapX = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
      const overlapY = Math.min(ba.maxY, bb.maxY) - Math.max(ba.minY, bb.minY);
      if (overlapX > 0.6 && overlapY > 0.6) {
        issues.push({
          id: `ovl_${a.id}_${b.id}`,
          level: "error",
          code: "COLLISION",
          message: `${a.ref} and ${b.ref} overlap physically. Move one apart.`,
          x: (Math.max(ba.minX, bb.minX) + Math.min(ba.maxX, bb.maxX)) / 2,
          y: (Math.max(ba.minY, bb.minY) + Math.min(ba.maxY, bb.minY)) / 2,
        });
      }
    }
  }

  // 3. Minimum trace width check (JLCPCB/PCBWay safe >= 0.25mm)
  for (const tr of board.traces) {
    if (tr.widthMm < 0.25 && tr.points.length >= 2) {
      issues.push({
        id: `thin_${tr.id}`,
        level: "warning",
        code: "WIDTH",
        message: `Trace ${tr.net} is very thin (${tr.widthMm} mm). Use 0.3 mm or wider.`,
        x: tr.points[0].x,
        y: tr.points[0].y,
      });
    }
  }

  // 4. Trace-to-pad unexpected grazing clearance warning
  const netInfo = buildSpiceNetlist(board);
  for (const comp of board.components) {
    for (const pad of comp.footprint.pads) {
      const wp = getWorldPadPosition(comp, pad);
      const padNode = netInfo.padToNode[`${comp.id}:${pad.id}`];
      const padR = Math.max(pad.width, pad.height) / 2;
      for (const tr of board.traces) {
        const trNode = netInfo.traceToNode[tr.id];
        if (!trNode || trNode === padNode) continue;
        for (let k = 0; k < tr.points.length - 1; k++) {
          const dist = pointToSegDist(wp, tr.points[k], tr.points[k + 1]);
          const gap = dist - padR - tr.widthMm / 2;
          if (gap < 0.2 && gap >= -0.05) {
            issues.push({
              id: `clr_${comp.id}_${pad.id}_${tr.id}`,
              level: "warning",
              code: "CLEARANCE",
              message: `Trace ${tr.net} passes very close to ${comp.ref}.${pad.label}.`,
              x: wp.x,
              y: wp.y,
            });
            break;
          }
        }
      }
    }
  }

  // 5. Unconnected component pins (exclude decorative/spare pins on headers, ESP32, 555, button 3/4)
  const padCounts = new Map<string, number>();
  for (const n of Object.values(netInfo.padToNode)) {
    padCounts.set(n, (padCounts.get(n) ?? 0) + 1);
  }
  const optionalSlugs = new Set([
    "header_2pin",
    "header_4pin",
    "esp32_devkit_outline",
    "timer_555",
    "opamp_lm741",
    "potentiometer",
    "switch_toggle",
  ]);
  for (const comp of board.components) {
    if (optionalSlugs.has(comp.catalogSlug)) continue;
    for (const pad of comp.footprint.pads) {
      const node = netInfo.padToNode[`${comp.id}:${pad.id}`];
      if (!node || (padCounts.get(node) ?? 0) < 2) {
        // Avoid spamming button pins 3 & 4 if already bridged to 1 & 2
        if (comp.catalogSlug === "push_button" && (pad.id === "3" || pad.id === "4")) continue;
        const wp = getWorldPadPosition(comp, pad);
        issues.push({
          id: `nc_${comp.id}_${pad.id}`,
          level: "warning",
          code: "UNROUTED",
          message: `${comp.ref} pin "${pad.label}" is not connected to any copper trace.`,
          x: wp.x,
          y: wp.y,
        });
      }
    }
  }

  const errorCount = issues.filter((i) => i.level === "error").length;
  const warningCount = issues.filter((i) => i.level === "warning").length;

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    issues,
  };
}
