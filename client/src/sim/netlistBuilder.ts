import type { BoardComponent, BoardJson, TracePoint } from "../../../shared/board";
import { getWorldPadPosition } from "../editor/boardMath";

export interface SimDiagnostic {
  level: "error" | "warning" | "info";
  message: string;
}

export interface NetlistBuildResult {
  netlist: string;
  canSimulate: boolean;
  nodeCount: number;
  padToNode: Record<string, string>; // "compId:padId" -> node ("0", "1", ...)
  traceToNode: Record<string, string>; // traceId -> node ("0", "1", ...)
  viaToNode: Record<string, string>; // viaId -> node ("0", "1", ...)
  nodeLabels: Record<string, string>; // node -> friendly summary
  leds: Array<{ compId: string; ref: string; color: string; ammeterName: string; nAnode: string; nCathode: string }>;
  buzzers: Array<{ compId: string; ref: string; freqHz: number; nPos: string; nNeg: string }>;
  sources: Array<{ compId: string; ref: string; voltageV: number; spiceName: string }>;
  diagnostics: SimDiagnostic[];
}

function parseFrequencyHz(raw: string, fallback = 880): number {
  const m = raw.trim().match(/^([0-9]*\.?[0-9]+)\s*(k|khz|hz)?$/i);
  if (!m) return fallback;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val) || val <= 0) return fallback;
  const unit = (m[2] || "").toLowerCase();
  if (unit === "k" || unit === "khz") return Math.min(4000, Math.max(120, val * 1000));
  return Math.min(4000, Math.max(120, val));
}

class DisjointSet {
  private parent = new Map<string, string>();

  add(key: string) {
    if (!this.parent.has(key)) this.parent.set(key, key);
  }

  find(key: string): string {
    this.add(key);
    let root = key;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!;
    }
    let curr = key;
    while (this.parent.get(curr) !== root) {
      const next = this.parent.get(curr)!;
      this.parent.set(curr, root);
      curr = next;
    }
    return root;
  }

  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function pointToSegmentDist(p: TracePoint, a: TracePoint, b: TracePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function segmentsIntersect(a1: TracePoint, a2: TracePoint, b1: TracePoint, b2: TracePoint): boolean {
  const cross = (o: TracePoint, p: TracePoint, q: TracePoint) =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);

  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const eps = 0.35;
  return (
    pointToSegmentDist(b1, a1, a2) <= eps ||
    pointToSegmentDist(b2, a1, a2) <= eps ||
    pointToSegmentDist(a1, b1, b2) <= eps ||
    pointToSegmentDist(a2, b1, b2) <= eps
  );
}

/** Parses beginner values like "9V", "3.3 V", "220", "10kΩ", "100nF", "10uF" into SPICE strings. */
function parseSpiceValue(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/Ω|ohm(s)?/gi, "")
    .replace(/[VvAaFfHh]/g, "")
    .replace(/\s+/g, "");
  if (!cleaned) return fallback;
  if (/^\d+(\.\d+)?[a-zA-Z]?$/.test(cleaned)) {
    return cleaned;
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? String(num) : fallback;
}

function parseNumericVoltage(raw: string, fallback = 5): number {
  const cleaned = raw.trim().replace(/[Vv\s]/g, "");
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function sanitizeRef(ref: string, fallback: string): string {
  const s = ref.replace(/[^a-zA-Z0-9_]/g, "");
  return s || fallback;
}

function ledModelName(comp: BoardComponent): { model: string; colorHex: string } {
  const color = String(comp.props?.ledColor || "#dc2626").toLowerCase();
  if (color.includes("16a34a") || color.includes("22c55e") || color.includes("green")) {
    return { model: "LED_GREEN", colorHex: "#16a34a" };
  }
  if (color.includes("2563eb") || color.includes("3b82f6") || color.includes("blue")) {
    return { model: "LED_BLUE", colorHex: "#2563eb" };
  }
  if (color.includes("eab308") || color.includes("yellow")) {
    return { model: "LED_YELLOW", colorHex: "#eab308" };
  }
  return { model: "LED_RED", colorHex: "#dc2626" };
}

export interface NetlistBuildOptions {
  /** When "tran", emits a transient .tran analysis with pulsed DC startup for real waveforms. */
  analysis?: "op" | "tran";
  tranStopMs?: number;
}

export function buildSpiceNetlist(
  board: BoardJson,
  options: NetlistBuildOptions = {}
): NetlistBuildResult {
  const analysis = options.analysis ?? "op";
  const tranStopMs = Math.max(1, options.tranStopMs ?? 20);
  const dsu = new DisjointSet();
  const diagnostics: SimDiagnostic[] = [];

  interface WorldPad {
    key: string;
    comp: BoardComponent;
    padId: string;
    label: string;
    pt: TracePoint;
    radius: number;
  }

  const pads: WorldPad[] = [];
  for (const comp of board.components) {
    for (const pad of comp.footprint.pads) {
      const key = `${comp.id}:${pad.id}`;
      dsu.add(key);
      pads.push({
        key,
        comp,
        padId: pad.id,
        label: pad.label,
        pt: getWorldPadPosition(comp, pad),
        radius: Math.max(pad.width, pad.height) / 2,
      });
    }
  }

  // Register traces and vias
  for (const tr of board.traces) dsu.add(`trace:${tr.id}`);
  for (const via of board.vias) dsu.add(`via:${via.id}`);

  // 1. Connect pads touching traces (through-hole pads exist on both layers!)
  for (const tr of board.traces) {
    const tol = tr.widthMm / 2 + 0.65;
    for (let i = 0; i < tr.points.length - 1; i++) {
      const a = tr.points[i];
      const b = tr.points[i + 1];
      for (const p of pads) {
        if (pointToSegmentDist(p.pt, a, b) <= p.radius + tol) {
          dsu.union(p.key, `trace:${tr.id}`);
        }
      }
    }
  }

  // 2. Connect intersecting / touching traces on the SAME layer
  for (let i = 0; i < board.traces.length; i++) {
    for (let j = i + 1; j < board.traces.length; j++) {
      const t1 = board.traces[i];
      const t2 = board.traces[j];
      if (t1.layer !== t2.layer) continue;
      let hit = false;
      for (let a = 0; a < t1.points.length - 1 && !hit; a++) {
        for (let b = 0; b < t2.points.length - 1 && !hit; b++) {
          if (segmentsIntersect(t1.points[a], t1.points[a + 1], t2.points[b], t2.points[b + 1])) {
            hit = true;
          }
        }
      }
      if (hit) dsu.union(`trace:${t1.id}`, `trace:${t2.id}`);
    }
  }

  // 3. Connect vias to traces & pads on BOTH layers
  for (const via of board.vias) {
    const vpt = { x: via.x, y: via.y };
    const vrad = via.outerDiameterMm / 2 + 0.65;
    for (const tr of board.traces) {
      for (let i = 0; i < tr.points.length - 1; i++) {
        if (pointToSegmentDist(vpt, tr.points[i], tr.points[i + 1]) <= vrad + tr.widthMm / 2) {
          dsu.union(`via:${via.id}`, `trace:${tr.id}`);
          break;
        }
      }
    }
    for (const p of pads) {
      if (Math.hypot(p.pt.x - vpt.x, p.pt.y - vpt.y) <= p.radius + vrad) {
        dsu.union(`via:${via.id}`, p.key);
      }
    }
  }

  // 4. Connect directly overlapping pads
  for (let i = 0; i < pads.length; i++) {
    for (let j = i + 1; j < pads.length; j++) {
      if (pads[i].comp.id === pads[j].comp.id) continue;
      const d = Math.hypot(pads[i].pt.x - pads[j].pt.x, pads[i].pt.y - pads[j].pt.y);
      if (d <= pads[i].radius + pads[j].radius + 0.2) {
        dsu.union(pads[i].key, pads[j].key);
      }
    }
  }

  // 5. Internal physical continuity of standard 4-pin tactile push buttons (1-3 and 2-4 bridged)
  for (const comp of board.components) {
    if (comp.catalogSlug === "push_button") {
      dsu.union(`${comp.id}:1`, `${comp.id}:3`);
      dsu.union(`${comp.id}:2`, `${comp.id}:4`);
    }
  }

  // Determine ground node root (prefer GND pad, otherwise DC source negative pin)
  const gndPad = pads.find((p) => p.comp.catalogSlug === "ground");
  const dcSourceComp = board.components.find((c) => c.catalogSlug === "power_dc");
  const dcNegPad = dcSourceComp
    ? pads.find((p) => p.comp.id === dcSourceComp.id && p.padId === "2")
    : undefined;
  const gndRoot = gndPad
    ? dsu.find(gndPad.key)
    : dcNegPad
      ? dsu.find(dcNegPad.key)
      : null;

  const rootToNode = new Map<string, string>();
  const nodeLabels: Record<string, string> = {};
  let nextNode = 1;

  const getNode = (padKey: string): string => {
    const root = dsu.find(padKey);
    if (gndRoot && root === gndRoot) {
      nodeLabels["0"] = "GND (0V)";
      return "0";
    }
    const existing = rootToNode.get(root);
    if (existing) return existing;
    const assigned = String(nextNode++);
    rootToNode.set(root, assigned);
    return assigned;
  };

  const padToNode: Record<string, string> = {};
  const nodeConnections = new Map<string, string[]>();
  for (const p of pads) {
    const n = getNode(p.key);
    padToNode[p.key] = n;
    const list = nodeConnections.get(n) ?? [];
    list.push(`${p.comp.ref}.${p.label}`);
    nodeConnections.set(n, list);
  }
  const traceToNode: Record<string, string> = {};
  for (const tr of board.traces) {
    traceToNode[tr.id] = getNode(`trace:${tr.id}`);
  }
  const viaToNode: Record<string, string> = {};
  for (const via of board.vias) {
    viaToNode[via.id] = getNode(`via:${via.id}`);
  }
  for (const [n, conns] of nodeConnections.entries()) {
    if (n === "0") {
      nodeLabels[n] = `GND (${conns.slice(0, 3).join(", ")})`;
    } else {
      nodeLabels[n] = conns.slice(0, 3).join(", ");
    }
  }

  // Emit SPICE netlist lines
  const lines: string[] = ["* ECE Studio Auto-Generated SPICE Netlist"];
  const leds: NetlistBuildResult["leds"] = [];
  const buzzers: NetlistBuildResult["buzzers"] = [];
  const sources: NetlistBuildResult["sources"] = [];
  let hasPowerSource = false;
  let hasLm741 = false;
  let hasTimer555 = false;

  const nodeOf = (comp: BoardComponent, padId: string) =>
    padToNode[`${comp.id}:${padId}`] ?? "0";

  // Check how many pads share a node to detect floating pins
  const padCountPerNode = new Map<string, number>();
  for (const n of Object.values(padToNode)) {
    padCountPerNode.set(n, (padCountPerNode.get(n) ?? 0) + 1);
  }

  const skippedMcus: string[] = [];
  const usedSpiceRefs = new Set<string>();
  const allocUniqueRef = (rawRef: string, fallback: string): string => {
    const base = sanitizeRef(rawRef, fallback);
    if (!usedSpiceRefs.has(base)) {
      usedSpiceRefs.add(base);
      return base;
    }
    let idx = 2;
    while (usedSpiceRefs.has(`${base}_${idx}`)) idx++;
    const unique = `${base}_${idx}`;
    usedSpiceRefs.add(unique);
    diagnostics.push({
      level: "warning",
      message: `Duplicate reference "${rawRef}" found; simulated as ${unique}. Rename parts to keep them unique.`,
    });
    return unique;
  };

  for (const comp of board.components) {
    const safeRef = allocUniqueRef(comp.ref, comp.id.slice(-4));
    const slug = comp.catalogSlug;

    if (slug === "power_dc") {
      hasPowerSource = true;
      const nPos = nodeOf(comp, "1");
      const nNeg = nodeOf(comp, "2");
      const voltageV = parseNumericVoltage(comp.value, 9);
      if (nPos === nNeg) {
        diagnostics.push({
          level: "error",
          message: `Short circuit on ${comp.ref}: (+) and (-) are connected directly together.`,
        });
      }
      const spiceName = `V_${safeRef}`;
      if (analysis === "tran") {
        // Real step-up pulse at t = 1ms so students see authentic RC charging & turn-on waveforms!
        const delayMs = Math.max(0.2, tranStopMs * 0.05);
        lines.push(`${spiceName} ${nPos} ${nNeg} PULSE(0 ${voltageV} ${delayMs}m 0.05m 0.05m ${tranStopMs}m ${tranStopMs * 2}m)`);
      } else {
        lines.push(`${spiceName} ${nPos} ${nNeg} DC ${voltageV}`);
      }
      sources.push({ compId: comp.id, ref: comp.ref, voltageV, spiceName });
      continue;
    }

    if (slug === "ground" || slug === "vcc" || slug === "header_2pin" || slug === "header_4pin") {
      continue;
    }

    if (slug === "resistor") {
      const n1 = nodeOf(comp, "1");
      const n2 = nodeOf(comp, "2");
      const val = parseSpiceValue(comp.value, "220");
      lines.push(`R_${safeRef} ${n1} ${n2} ${val}`);
      if ((padCountPerNode.get(n1) ?? 0) < 2 || (padCountPerNode.get(n2) ?? 0) < 2) {
        diagnostics.push({
          level: "warning",
          message: `${comp.ref} has an unconnected lead. Draw a trace to connect it.`,
        });
      }
      continue;
    }

    if (slug === "potentiometer") {
      const n1 = nodeOf(comp, "1");
      const nW = nodeOf(comp, "2");
      const n3 = nodeOf(comp, "3");
      const total = Number.parseFloat(parseSpiceValue(comp.value, "10000")) || 10000;
      const wiperRaw = typeof comp.props?.wiper === "number" ? comp.props.wiper : 50;
      const wiperPct = Math.max(1, Math.min(99, wiperRaw)) / 100;
      const rTop = Math.max(1, Number((total * wiperPct).toFixed(2)));
      const rBot = Math.max(1, Number((total * (1 - wiperPct)).toFixed(2)));
      lines.push(`R_${safeRef}A ${n1} ${nW} ${rTop}`);
      lines.push(`R_${safeRef}B ${nW} ${n3} ${rBot}`);
      continue;
    }

    if (slug === "capacitor_ceramic" || slug === "capacitor_electrolytic") {
      const n1 = nodeOf(comp, "1");
      const n2 = nodeOf(comp, "2");
      const val = parseSpiceValue(comp.value, slug === "capacitor_electrolytic" ? "10u" : "100n");
      lines.push(`C_${safeRef} ${n1} ${n2} ${val}`);
      continue;
    }

    if (slug === "inductor") {
      const n1 = nodeOf(comp, "1");
      const n2 = nodeOf(comp, "2");
      const val = parseSpiceValue(comp.value, "10m");
      lines.push(`L_${safeRef} ${n1} ${n2} ${val}`);
      continue;
    }

    if (slug === "diode") {
      const nA = nodeOf(comp, "1");
      const nK = nodeOf(comp, "2");
      lines.push(`D_${safeRef} ${nA} ${nK} D1N4148`);
      continue;
    }

    if (slug === "led") {
      const nA = nodeOf(comp, "1");
      const nK = nodeOf(comp, "2");
      const probeNode = `nled_${safeRef}`;
      const ammeterName = `VAM_${safeRef}`;
      const { model, colorHex } = ledModelName(comp);
      // 0V series probe lets ngspice report exact LED current directly
      lines.push(`${ammeterName} ${nA} ${probeNode} DC 0`);
      lines.push(`D_${safeRef} ${probeNode} ${nK} ${model}`);
      leds.push({
        compId: comp.id,
        ref: comp.ref,
        color: colorHex,
        ammeterName: ammeterName.toLowerCase(),
        nAnode: nA,
        nCathode: nK,
      });

      if ((padCountPerNode.get(nA) ?? 0) < 2) {
        diagnostics.push({
          level: "warning",
          message: `${comp.ref} anode (+) is not connected to any wire.`,
        });
      }
      if ((padCountPerNode.get(nK) ?? 0) < 2) {
        diagnostics.push({
          level: "warning",
          message: `${comp.ref} cathode (-) is not connected back to ground.`,
        });
      }
      continue;
    }

    if (slug === "npn_transistor") {
      const nE = nodeOf(comp, "1");
      const nB = nodeOf(comp, "2");
      const nC = nodeOf(comp, "3");
      lines.push(`Q_${safeRef} ${nC} ${nB} ${nE} Q2N2222`);
      continue;
    }

    if (slug === "push_button") {
      const n1 = nodeOf(comp, "1");
      const n2 = nodeOf(comp, "2");
      const pressed = comp.props?.pressed !== false;
      lines.push(`R_SW_${safeRef} ${n1} ${n2} ${pressed ? "0.05" : "100Meg"}`);
      continue;
    }

    if (slug === "switch_toggle") {
      const nA = nodeOf(comp, "1");
      const nC = nodeOf(comp, "2");
      const nB = nodeOf(comp, "3");
      const posB = comp.props?.position === "B" || comp.props?.closed === false;
      // Real SPDT slide switch: connects Common (pin 2) to A (pin 1) OR B (pin 3)
      lines.push(`R_SW_${safeRef}_A ${nA} ${nC} ${posB ? "100Meg" : "0.05"}`);
      lines.push(`R_SW_${safeRef}_B ${nC} ${nB} ${posB ? "0.05" : "100Meg"}`);
      continue;
    }

    if (slug === "opamp_lm741") {
      // DIP-8 pinout: 1=N1, 2=IN-, 3=IN+, 4=V-, 5=N2, 6=OUT, 7=V+, 8=NC
      const nInM = nodeOf(comp, "2");
      const nInP = nodeOf(comp, "3");
      const nVm = nodeOf(comp, "4");
      const nOut = nodeOf(comp, "6");
      const nVp = nodeOf(comp, "7");
      lines.push(`X_${safeRef} ${nInP} ${nInM} ${nVp} ${nVm} ${nOut} LM741_SUB`);
      hasLm741 = true;
      continue;
    }

    if (slug === "timer_555") {
      // DIP-8 pinout: 1=GND, 2=TRIG, 3=OUT, 4=RST, 5=CV, 6=THR, 7=DIS, 8=VCC
      const nGnd = nodeOf(comp, "1");
      const nTrig = nodeOf(comp, "2");
      const nOut = nodeOf(comp, "3");
      const nRst = nodeOf(comp, "4");
      const nCv = nodeOf(comp, "5");
      const nThr = nodeOf(comp, "6");
      const nDis = nodeOf(comp, "7");
      const nVcc = nodeOf(comp, "8");
      lines.push(
        `X_${safeRef} ${nGnd} ${nTrig} ${nOut} ${nRst} ${nCv} ${nThr} ${nDis} ${nVcc} NE555_SUB`
      );
      hasTimer555 = true;
      continue;
    }

    if (slug === "buzzer") {
      const nPos = nodeOf(comp, "1");
      const nNeg = nodeOf(comp, "2");
      const freqHz = parseFrequencyHz(comp.value, 880);
      lines.push(`R_BZ_${safeRef} ${nPos} ${nNeg} 1k`);
      buzzers.push({
        compId: comp.id,
        ref: comp.ref,
        freqHz,
        nPos,
        nNeg,
      });
      continue;
    }

    if (slug === "esp32_devkit_outline") {
      skippedMcus.push(comp.ref);
    }
  }

  if (skippedMcus.length > 0) {
    diagnostics.push({
      level: "info",
      message: `${skippedMcus.join(", ")} skipped in analog solve (MCU firmware simulation arrives in Phase 2).`,
    });
  }

  if (!hasPowerSource) {
    diagnostics.push({
      level: "error",
      message: "No DC Battery / Source found on the board. Add a Battery to simulate.",
    });
  }

  // Keep solver numerically stable by tying unused floating nodes weakly to ground
  for (let i = 1; i < nextNode; i++) {
    lines.push(`R_GMIN_${i} ${i} 0 1G`);
  }

  lines.push("");
  lines.push("* Component Models");
  lines.push(".model LED_RED D(IS=1e-22 N=1.5 RS=2)");
  lines.push(".model LED_YELLOW D(IS=5e-24 N=1.5 RS=2.5)");
  lines.push(".model LED_GREEN D(IS=1e-24 N=1.6 RS=2.5)");
  lines.push(".model LED_BLUE D(IS=1e-32 N=1.7 RS=3)");
  lines.push(".model D1N4148 D(IS=2.52e-9 N=1.752 RS=0.568)");
  lines.push(".model Q2N2222 NPN(IS=1e-14 BF=200 VAF=100)");

  if (hasLm741) {
    lines.push("");
    lines.push("* LM741 Behavioral Op-Amp (pins: IN+ IN- V+ V- OUT)");
    lines.push(".subckt LM741_SUB inp inm vp vm out");
    lines.push("Rin inp inm 2Meg");
    lines.push("Rbp inp vm 100Meg");
    lines.push("Rbm inm vm 100Meg");
    lines.push("Gamp 0 nint value={1e5 * V(inp,inm) / 1e6}");
    lines.push("Rint nint 0 1Meg");
    lines.push("Cint nint 0 15.9n");
    lines.push("Bmid nmid 0 V={(V(vp)+V(vm))*0.5}");
    lines.push("Bhalf nhalf 0 V={max(0.5, (V(vp)-V(vm))*0.5 - 1.2)}");
    lines.push("Bout nout_int 0 V={V(nmid) + V(nhalf)*tanh(V(nint)/max(0.5, V(nhalf)))}");
    lines.push("Rout nout_int out 75");
    lines.push(".ends LM741_SUB");
  }

  if (hasTimer555) {
    lines.push("");
    lines.push("* NE555 Behavioral Timer (pins: GND TRIG OUT RST CV THR DIS VCC)");
    lines.push(".subckt NE555_SUB gnd trig out rst cv thr dis vcc");
    lines.push("Rdiv1 vcc cv 5k");
    lines.push("Rdiv2 cv nlow 5k");
    lines.push("Rdiv3 nlow gnd 5k");
    lines.push("Rtrig trig gnd 100Meg");
    lines.push("Rthr thr gnd 100Meg");
    lines.push("Rrst rst vcc 100k");
    lines.push("Bset nset 0 V={0.5*(1 + tanh((V(nlow)-V(trig))*30))}");
    lines.push("Bclr nclr 0 V={0.5*(1 + tanh((V(thr)-V(cv))*30))}");
    lines.push("Bnrst nrst 0 V={0.5*(1 + tanh((0.7-V(rst,gnd))*30))}");
    lines.push("Bq_d nqd 0 V={(1 - V(nrst)) * 0.5 * (1 + tanh(12 * (V(nq) - 0.5 + 1.5*(V(nset) - V(nclr)))))}");
    lines.push("Rq nqd nq 100");
    lines.push("Cq nq 0 100p");
    lines.push("Rqg nq 0 100Meg");
    lines.push("Boutsig nout_i 0 V={V(gnd) + max(0.05, V(vcc,gnd) - 1.2) * V(nq)}");
    lines.push("Rout nout_i out 25");
    lines.push("Bdis_ctrl ndis 0 V={1 - V(nq)}");
    lines.push("Sdis dis gnd ndis 0 SW_DIS");
    lines.push(".model SW_DIS SW(Vt=0.5 Vh=0.05 Ron=15 Roff=10Meg)");
    lines.push(".ends NE555_SUB");
  }

  lines.push("");
  if (analysis === "tran") {
    const stepMs = Number((tranStopMs / 200).toFixed(4));
    lines.push(`.tran ${stepMs}m ${tranStopMs}m${hasTimer555 ? " uic" : ""}`);
  } else {
    lines.push(".op");
  }
  lines.push(".end");

  const hasFatal = diagnostics.some((d) => d.level === "error");

  return {
    netlist: lines.join("\n"),
    canSimulate: hasPowerSource && !hasFatal,
    nodeCount: nextNode,
    padToNode,
    traceToNode,
    viaToNode,
    nodeLabels,
    leds,
    buzzers,
    sources,
    diagnostics,
  };
}
