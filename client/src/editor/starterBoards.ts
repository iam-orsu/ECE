import type {
  BoardComponent,
  BoardJson,
  CatalogComponent,
} from "../../../shared/board";
import { getWorldPadPosition, makeId } from "./boardMath";

/**
 * Builds a clean, realistic starter PCB populated with real 3D KiCad components
 * so students immediately land on a tangible board instead of an empty void.
 */
export function buildDemoStudioBoard(catalog: CatalogComponent[]): BoardJson {
  const bySlug = new Map(catalog.map((c) => [c.slug, c]));

  const board: BoardJson = {
    schemaVersion: 1,
    units: "mm",
    board: { widthMm: 82, heightMm: 56, gridMm: 1.27, layers: 2 },
    components: [],
    traces: [],
    vias: [],
  };

  const add = (
    slug: string,
    ref: string,
    value: string,
    x: number,
    y: number,
    rotation = 0,
    props?: Record<string, string | number | boolean>
  ): BoardComponent | null => {
    const cat = bySlug.get(slug);
    if (!cat) return null;
    const comp: BoardComponent = {
      id: makeId("cmp"),
      catalogSlug: cat.slug,
      ref,
      value,
      x,
      y,
      rotation,
      side: "top",
      props,
      footprint: cat.footprint,
    };
    board.components.push(comp);
    return comp;
  };

  const bat = add("power_dc", "BT1", "3V", 18, 28, 0);
  const ic = add("timer_555", "U1", "NE555", 42, 26, 0);
  const r1 = add("resistor", "R1", "220", 57, 17, 0);
  const led = add("led", "LED1", "Red", 68, 26, 90, { ledColor: "#dc2626", lit: true });
  const cap = add("capacitor_electrolytic", "C1", "10uF", 34, 42, 0);
  const btn = add("push_button", "SW1", "PUSH", 56, 42, 0);
  const hdr = add("header_4pin", "J1", "IO", 10, 14, 0);

  // Add clean top and bottom copper traces connecting real pad positions
  const trace = (
    net: string,
    layer: "top" | "bottom",
    points: Array<{ x: number; y: number }>,
    widthMm = 0.65
  ) => {
    if (points.length >= 2) {
      board.traces.push({ id: makeId("tr"), net, layer, widthMm, points });
    }
  };

  if (bat && ic && r1 && led && cap && btn && hdr) {
    const batP = getWorldPadPosition(bat, bat.footprint.pads[0]);
    const batN = getWorldPadPosition(bat, bat.footprint.pads[1]);
    const r1L = getWorldPadPosition(r1, r1.footprint.pads[0]);
    const r1R = getWorldPadPosition(r1, r1.footprint.pads[1]);
    const ledA = getWorldPadPosition(led, led.footprint.pads[0]);
    const ledK = getWorldPadPosition(led, led.footprint.pads[1]);
    const u1Out = getWorldPadPosition(ic, ic.footprint.pads[2]);
    const u1Vcc = getWorldPadPosition(ic, ic.footprint.pads[7]);
    const u1Gnd = getWorldPadPosition(ic, ic.footprint.pads[0]);
    const capP = getWorldPadPosition(cap, cap.footprint.pads[0]);
    const capN = getWorldPadPosition(cap, cap.footprint.pads[1]);
    const btn1 = getWorldPadPosition(btn, btn.footprint.pads[0]);
    const btn2 = getWorldPadPosition(btn, btn.footprint.pads[1]);

    // Power rail (top copper)
    trace("VCC", "top", [batP, { x: batP.x, y: 12 }, { x: u1Vcc.x, y: 12 }, u1Vcc], 0.8);
    // 555 output -> resistor -> LED
    trace("SIG", "top", [u1Out, { x: 48, y: u1Out.y }, { x: 48, y: r1L.y }, r1L], 0.65);
    trace("LED_A", "top", [r1R, { x: ledA.x, y: r1R.y }, ledA], 0.65);
    // Cap + button branch
    trace("TIMING", "top", [capP, { x: capP.x, y: 36 }, { x: btn1.x, y: 36 }, btn1], 0.6);
    // Ground return (bottom copper)
    trace("GND", "bottom", [ledK, { x: ledK.x, y: 49 }, { x: batN.x, y: 49 }, batN], 0.85);
    trace("GND", "bottom", [capN, { x: capN.x, y: 49 }], 0.7);
    trace("GND", "bottom", [btn2, { x: btn2.x, y: 49 }], 0.7);
    trace("GND", "bottom", [u1Gnd, { x: 28, y: u1Gnd.y }, { x: 28, y: 49 }], 0.7);

    board.vias.push(
      { id: makeId("via"), x: 28, y: 49, outerDiameterMm: 1.6, drillDiameterMm: 0.8, net: "GND" },
      { id: makeId("via"), x: 48, y: r1L.y, outerDiameterMm: 1.5, drillDiameterMm: 0.75, net: "SIG" }
    );
  }

  return board;
}
