import type { BoardJson } from "../../../shared/board";
import { buildSpiceNetlist, type SimDiagnostic } from "./netlistBuilder";

export interface LedReading {
  compId: string;
  ref: string;
  color: string;
  voltageDropV: number;
  currentMa: number;
  isOn: boolean;
  isOvercurrent: boolean;
  isReverse: boolean;
}

export interface SourceReading {
  compId: string;
  ref: string;
  voltageV: number;
  currentMa: number;
}

export interface BuzzerReading {
  compId: string;
  ref: string;
  freqHz: number;
  voltageV: number;
  isOn: boolean;
}

export interface SimulationSummary {
  ok: boolean;
  engine: "ngspice-wasm";
  netlist: string;
  nodeVoltages: Array<{ node: string; label: string; volts: number }>;
  nodeMap: Record<string, number>;
  nodeLabels: Record<string, string>;
  padToNode: Record<string, string>;
  traceToNode: Record<string, string>;
  viaToNode: Record<string, string>;
  leds: LedReading[];
  buzzers: BuzzerReading[];
  sources: SourceReading[];
  diagnostics: SimDiagnostic[];
  ledStateMap: Record<string, { isOn: boolean; brightness: number; currentMa: number }>;
  buzzerStateMap: Record<string, { isOn: boolean; freqHz: number; voltageV: number }>;
  ranAt: string;
}

export interface WaveformSeries {
  node: string;
  label: string;
  color: string;
  volts: number[];
}

export interface TransientResult {
  ok: boolean;
  stopMs: number;
  timesMs: number[];
  series: WaveformSeries[];
  netlist: string;
  error?: string;
}

const WAVEFORM_COLORS = ["#1d4ed8", "#c2410c", "#15803d", "#7c3aed", "#0891b2", "#be123c"];

interface EecircuitSimInstance {
  start(): Promise<void>;
  setNetList(input: string): void;
  runSim(): Promise<{
    data: Array<{ name: string; type: string; values: Array<number | { real: number; img: number }> }>;
  }>;
  getError(): string[];
}

let simInstance: EecircuitSimInstance | null = null;
let simStartPromise: Promise<EecircuitSimInstance> | null = null;
let simQueue: Promise<unknown> = Promise.resolve();

function enqueueSim<T>(fn: () => Promise<T>): Promise<T> {
  const next = simQueue.then(fn, fn);
  simQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function getSimulationEngine(): Promise<EecircuitSimInstance> {
  if (simInstance) return simInstance;
  if (simStartPromise) return simStartPromise;

  simStartPromise = (async () => {
    // Lazy-loaded so initial 3D PCB Studio boot stays fast
    const mod = (await import("eecircuit-engine")) as {
      Simulation: new () => EecircuitSimInstance;
    };
    const inst = new mod.Simulation();
    await inst.start();
    simInstance = inst;
    return inst;
  })().catch((err) => {
    simStartPromise = null;
    throw err;
  });

  return simStartPromise;
}

function readReal(val: number | { real: number; img: number } | undefined): number {
  if (typeof val === "number") return val;
  if (val && typeof val.real === "number") return val.real;
  return 0;
}

export async function runBoardSimulation(board: BoardJson): Promise<SimulationSummary> {
  const built = buildSpiceNetlist(board);
  const diagnostics: SimDiagnostic[] = [...built.diagnostics];

  if (!built.canSimulate) {
    return {
      ok: false,
      engine: "ngspice-wasm",
      netlist: built.netlist,
      nodeVoltages: [],
      nodeMap: {},
      nodeLabels: built.nodeLabels,
      padToNode: built.padToNode,
      traceToNode: built.traceToNode,
      viaToNode: built.viaToNode,
      leds: built.leds.map((l) => ({
        compId: l.compId,
        ref: l.ref,
        color: l.color,
        voltageDropV: 0,
        currentMa: 0,
        isOn: false,
        isOvercurrent: false,
        isReverse: false,
      })),
      sources: [],
      buzzers: built.buzzers.map((b) => ({
        compId: b.compId,
        ref: b.ref,
        freqHz: b.freqHz,
        voltageV: 0,
        isOn: false,
      })),
      diagnostics,
      ledStateMap: {},
      buzzerStateMap: {},
      ranAt: new Date().toISOString(),
    };
  }

  const { res, engineErrors } = await enqueueSim(async () => {
    const sim = await getSimulationEngine();
    sim.setNetList(built.netlist);
    const out = await sim.runSim();
    const rawErrs = sim.getError().filter((e) => e.trim().length > 0);
    const tranOpOk = rawErrs.some((e) => e.toLowerCase().includes("transient op finished successfully"));
    const errs = tranOpOk
      ? rawErrs.filter(
          (e) =>
            !e.startsWith("Note:") &&
            !e.toLowerCase().includes("gmin stepping") &&
            !e.toLowerCase().includes("source stepping")
        )
      : rawErrs;
    return { res: out, engineErrors: errs };
  });
  if (engineErrors.length > 0) {
    for (const err of engineErrors.slice(0, 3)) {
      diagnostics.push({ level: "error", message: err });
    }
  }

  const vectorMap = new Map<string, number>();
  for (const v of res.data) {
    vectorMap.set(v.name.toLowerCase(), readReal(v.values[0]));
  }

  const voltageOf = (node: string): number => {
    if (node === "0") return 0;
    return vectorMap.get(`v(${node})`) ?? 0;
  };

  const nodeVoltages: SimulationSummary["nodeVoltages"] = [];
  const nodeMap: Record<string, number> = { "0": 0 };
  for (let i = 0; i < built.nodeCount; i++) {
    const n = String(i);
    const label = built.nodeLabels[n];
    const v = voltageOf(n);
    nodeMap[n] = v;
    if (!label) continue;
    nodeVoltages.push({
      node: n,
      label,
      volts: v,
    });
  }

  const ledStateMap: SimulationSummary["ledStateMap"] = {};
  const leds: LedReading[] = built.leds.map((l) => {
    const rawAmps = vectorMap.get(`i(${l.ammeterName})`) ?? 0;
    // In ngspice, current entering the + terminal of the 0V series probe (anode -> cathode) is positive
    const currentMa = rawAmps * 1000;
    const dropV = voltageOf(l.nAnode) - voltageOf(l.nCathode);
    const isOn = currentMa >= 0.4;
    const isOvercurrent = currentMa > 25;
    const isReverse = dropV < -0.5 && currentMa < 0.1;

    if (isOvercurrent) {
      diagnostics.push({
        level: "warning",
        message: `${l.ref} is drawing ${currentMa.toFixed(1)} mA (high!). Increase its series resistor to protect it.`,
      });
    } else if (isReverse) {
      diagnostics.push({
        level: "warning",
        message: `${l.ref} looks wired backwards (${dropV.toFixed(2)} V). Rotate it 180° to swap (+) and (-).`,
      });
    }

    const brightness = isOn ? Math.min(1.6, Math.max(0.25, currentMa / 15)) : 0;
    ledStateMap[l.compId] = { isOn, brightness, currentMa };

    return {
      compId: l.compId,
      ref: l.ref,
      color: l.color,
      voltageDropV: dropV,
      currentMa,
      isOn,
      isOvercurrent,
      isReverse,
    };
  });

  const sources: SourceReading[] = built.sources.map((s) => {
    const rawAmps = vectorMap.get(`i(${s.spiceName.toLowerCase()})`) ?? 0;
    return {
      compId: s.compId,
      ref: s.ref,
      voltageV: s.voltageV,
      currentMa: Math.max(0, -rawAmps * 1000),
    };
  });

  const buzzerStateMap: SimulationSummary["buzzerStateMap"] = {};
  const buzzers: BuzzerReading[] = built.buzzers.map((b) => {
    const dropV = Math.abs(voltageOf(b.nPos) - voltageOf(b.nNeg));
    const isOn = dropV >= 1.5;
    buzzerStateMap[b.compId] = { isOn, freqHz: b.freqHz, voltageV: dropV };
    return {
      compId: b.compId,
      ref: b.ref,
      freqHz: b.freqHz,
      voltageV: dropV,
      isOn,
    };
  });

  return {
    ok: engineErrors.length === 0,
    engine: "ngspice-wasm",
    netlist: built.netlist,
    nodeVoltages,
    nodeMap,
    nodeLabels: built.nodeLabels,
    padToNode: built.padToNode,
    traceToNode: built.traceToNode,
    viaToNode: built.viaToNode,
    leds,
    buzzers,
    sources,
    diagnostics,
    ledStateMap,
    buzzerStateMap,
    ranAt: new Date().toISOString(),
  };
}

export async function runTransientSimulation(
  board: BoardJson,
  stopMs = 20,
  preferredNodes: string[] = []
): Promise<TransientResult> {
  const built = buildSpiceNetlist(board, { analysis: "tran", tranStopMs: stopMs });
  if (!built.canSimulate) {
    return {
      ok: false,
      stopMs,
      timesMs: [],
      series: [],
      netlist: built.netlist,
      error: built.diagnostics.find((d) => d.level === "error")?.message || "Cannot simulate board.",
    };
  }

  const { res, engineErrors } = await enqueueSim(async () => {
    const sim = await getSimulationEngine();
    sim.setNetList(built.netlist);
    const out = await sim.runSim();
    const rawErrs = sim.getError().filter((e) => e.trim().length > 0);
    const tranOpOk = rawErrs.some((e) => e.toLowerCase().includes("transient op finished successfully"));
    const errs = tranOpOk
      ? rawErrs.filter(
          (e) =>
            !e.startsWith("Note:") &&
            !e.toLowerCase().includes("gmin stepping") &&
            !e.toLowerCase().includes("source stepping")
        )
      : rawErrs;
    return { res: out, engineErrors: errs };
  });

  const timeVec = res.data.find((v) => v.name.toLowerCase() === "time");
  if (!timeVec) {
    return {
      ok: false,
      stopMs,
      timesMs: [],
      series: [],
      netlist: built.netlist,
      error: engineErrors[0] || "No transient time vector returned.",
    };
  }

  const timesMs = timeVec.values.map((v) => readReal(v) * 1000);

  // Choose probed nodes first, otherwise pick up to 3 most interesting active nodes (source + LED anodes)
  const targetNodes: string[] = [];
  for (const n of preferredNodes) {
    if (n !== "0" && !targetNodes.includes(n)) targetNodes.push(n);
  }
  if (targetNodes.length === 0) {
    const candidates = Object.keys(built.nodeLabels)
      .filter((n) => n !== "0")
      .slice(0, 4);
    for (const c of candidates) {
      if (!targetNodes.includes(c)) targetNodes.push(c);
    }
  }

  const series: WaveformSeries[] = [];
  for (let i = 0; i < targetNodes.length; i++) {
    const node = targetNodes[i];
    const vec = res.data.find((v) => v.name.toLowerCase() === `v(${node})`);
    if (!vec) continue;
    series.push({
      node,
      label: `N${node}`,
      color: WAVEFORM_COLORS[i % WAVEFORM_COLORS.length],
      volts: vec.values.map((val) => readReal(val)),
    });
  }

  return {
    ok: engineErrors.length === 0,
    stopMs,
    timesMs,
    series,
    netlist: built.netlist,
    error: engineErrors[0],
  };
}
