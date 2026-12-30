import type {
  BoardComponent,
  BoardJson,
  CatalogComponent,
  PadDefinition,
  TracePoint,
} from "../../../shared/board";

export function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function snapToGrid(value: number, gridMm: number): number {
  if (gridMm <= 0) return value;
  return Number((Math.round(value / gridMm) * gridMm).toFixed(3));
}

export function getWorldPadPosition(
  comp: BoardComponent,
  pad: PadDefinition
): TracePoint {
  const rad = (comp.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: comp.x + pad.x * cos - pad.y * sin,
    y: comp.y + pad.x * sin + pad.y * cos,
  };
}

export function nextRefDesignator(components: BoardComponent[], prefix: string): string {
  const used = new Set(
    components
      .filter((c) => c.ref.startsWith(prefix))
      .map((c) => Number(c.ref.slice(prefix.length)))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  let num = 1;
  while (used.has(num)) num++;
  return `${prefix}${num}`;
}

export function buildLedStarterBoard(catalog: CatalogComponent[]): BoardJson {
  const bySlug = new Map(catalog.map((c) => [c.slug, c]));
  const battery = bySlug.get("power_dc");
  const resistor = bySlug.get("resistor");
  const led = bySlug.get("led");
  const gnd = bySlug.get("ground");

  const board: BoardJson = {
    schemaVersion: 1,
    units: "mm",
    board: { widthMm: 80, heightMm: 60, gridMm: 2.54, layers: 2 },
    components: [],
    traces: [],
    vias: [],
  };

  if (!battery || !resistor || !led || !gnd) {
    return board;
  }

  const v1: BoardComponent = {
    id: makeId("cmp"),
    catalogSlug: battery.slug,
    ref: "V1",
    value: "9V",
    x: 20.32,
    y: 30.48,
    rotation: 90,
    side: "top",
    footprint: battery.footprint,
  };
  const r1: BoardComponent = {
    id: makeId("cmp"),
    catalogSlug: resistor.slug,
    ref: "R1",
    value: "330",
    x: 40.64,
    y: 20.32,
    rotation: 0,
    side: "top",
    footprint: resistor.footprint,
  };
  const led1: BoardComponent = {
    id: makeId("cmp"),
    catalogSlug: led.slug,
    ref: "LED1",
    value: "Red",
    x: 58.42,
    y: 30.48,
    rotation: 90,
    side: "top",
    props: { ledColor: "#ef4444" },
    footprint: led.footprint,
  };
  const gnd1: BoardComponent = {
    id: makeId("cmp"),
    catalogSlug: gnd.slug,
    ref: "GND1",
    value: "0V",
    x: 40.64,
    y: 43.18,
    rotation: 0,
    side: "top",
    footprint: gnd.footprint,
  };

  board.components = [v1, r1, led1, gnd1];

  const v1Plus = getWorldPadPosition(v1, v1.footprint.pads[0]);
  const v1Minus = getWorldPadPosition(v1, v1.footprint.pads[1]);
  const r1Left = getWorldPadPosition(r1, r1.footprint.pads[0]);
  const r1Right = getWorldPadPosition(r1, r1.footprint.pads[1]);
  const ledPlus = getWorldPadPosition(led1, led1.footprint.pads[0]);
  const ledMinus = getWorldPadPosition(led1, led1.footprint.pads[1]);
  const gndPad = getWorldPadPosition(gnd1, gnd1.footprint.pads[0]);

  board.traces = [
    {
      id: makeId("tr"),
      net: "NET_1",
      layer: "top",
      widthMm: 0.6,
      points: [v1Plus, { x: v1Plus.x, y: r1Left.y }, r1Left],
    },
    {
      id: makeId("tr"),
      net: "NET_2",
      layer: "top",
      widthMm: 0.6,
      points: [r1Right, { x: ledPlus.x, y: r1Right.y }, ledPlus],
    },
    {
      id: makeId("tr"),
      net: "GND",
      layer: "bottom",
      widthMm: 0.8,
      points: [ledMinus, { x: ledMinus.x, y: gndPad.y }, gndPad, { x: v1Minus.x, y: gndPad.y }, v1Minus],
    },
  ];

  return board;
}
