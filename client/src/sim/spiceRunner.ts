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

export interface SimulationSummary {
  ok: boolean;
  engine: "ngspice-wasm";
  netlist: string;
  nodeVoltages: Array<{ node: string; label: string; volts: number }>;
  leds: LedReading[];
  sources: SourceReading[];
  diagnostics: SimDiagnostic[];
  ledStateMap: Record<string, { isOn: boolean; brightness: number; currentMa: number }>;
  ranAt: string;
}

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
  })();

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
      diagnostics,
      ledStateMap: {},
      ranAt: new Date().toISOString(),
    };
  }

  const sim = await getSimulationEngine();
  sim.setNetList(built.netlist);
  const res = await sim.runSim();
  const engineErrors = sim.getError().filter((e) => e.trim().length > 0);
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
  for (let i = 0; i < built.nodeCount; i++) {
    const n = String(i);
    const label = built.nodeLabels[n];
    if (!label) continue;
    nodeVoltages.push({
      node: n,
      label,
      volts: voltageOf(n),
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

  return {
    ok: engineErrors.length === 0,
    engine: "ngspice-wasm",
    netlist: built.netlist,
    nodeVoltages,
    leds,
    sources,
    diagnostics,
    ledStateMap,
    ranAt: new Date().toISOString(),
  };
}
