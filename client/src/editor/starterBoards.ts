import type { BoardComponent, BoardJson, CatalogComponent } from "../../../shared/board";
import { getWorldPadPosition, makeId } from "./boardMath";

/**
 * Builds a real, 100% simulatable starter PCB:
 * 9V Battery -> Push Button SW1 -> (R1 330ohm + Red LED1) & (R2 470ohm + Green LED2) -> GND.
 * Pressing "Run" solves it with real ngspice WASM and lights both 3D LEDs from real current!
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

  const bat = add("power_dc", "BT1", "9V", 18, 28, 0);
  const sw = add("push_button", "SW1", "PUSH", 33, 18, 0, { pressed: true });
  const r1 = add("resistor", "R1", "330", 49, 15.5, 0);
  const led1 = add("led", "LED1", "Red", 66, 17, 90, { ledColor: "#dc2626" });
  const r2 = add("resistor", "R2", "470", 49, 31, 0);
  const led2 = add("led", "LED2", "Green", 66, 32, 90, { ledColor: "#16a34a" });
  const cap = add("capacitor_electrolytic", "C1", "10uF", 33, 39, 0);
  const gnd = add("ground", "GND1", "0V", 44, 46, 0);
  add("header_4pin", "J1", "IO", 8, 13, 0);

  const trace = (
    net: string,
    layer: "top" | "bottom",
    points: Array<{ x: number; y: number }>,
    widthMm = 0.7
  ) => {
    if (points.length >= 2) {
      board.traces.push({ id: makeId("tr"), net, layer, widthMm, points });
    }
  };

  if (bat && sw && r1 && led1 && r2 && led2 && cap && gnd) {
    const batP = getWorldPadPosition(bat, bat.footprint.pads[0]);
    const batN = getWorldPadPosition(bat, bat.footprint.pads[1]);
    const sw1 = getWorldPadPosition(sw, sw.footprint.pads[0]);
    const sw2 = getWorldPadPosition(sw, sw.footprint.pads[1]);
    const r1L = getWorldPadPosition(r1, r1.footprint.pads[0]);
    const r1R = getWorldPadPosition(r1, r1.footprint.pads[1]);
    const led1A = getWorldPadPosition(led1, led1.footprint.pads[0]);
    const led1K = getWorldPadPosition(led1, led1.footprint.pads[1]);
    const r2L = getWorldPadPosition(r2, r2.footprint.pads[0]);
    const r2R = getWorldPadPosition(r2, r2.footprint.pads[1]);
    const led2A = getWorldPadPosition(led2, led2.footprint.pads[0]);
    const led2K = getWorldPadPosition(led2, led2.footprint.pads[1]);
    const capP = getWorldPadPosition(cap, cap.footprint.pads[0]);
    const capN = getWorldPadPosition(cap, cap.footprint.pads[1]);
    const gndP = getWorldPadPosition(gnd, gnd.footprint.pads[0]);

    // +9V to switch input (top copper)
    trace("VIN", "top", [batP, { x: batP.x, y: sw1.y }, sw1], 0.85);
    // Switched +9V bus to R1, R2, and C1+ (top copper, routed cleanly around C1-)
    trace("VSW", "top", [sw2, { x: r1L.x, y: sw2.y }, r1L], 0.8);
    trace("VSW", "top", [{ x: 39.5, y: sw2.y }, { x: 39.5, y: r2L.y }, r2L], 0.75);
    trace("VSW", "top", [{ x: 39.5, y: r2L.y }, { x: 26, y: r2L.y }, { x: 26, y: capP.y }, capP], 0.7);
    // Branch 1: R1 -> LED1 anode
    trace("LED1_A", "top", [r1R, { x: led1A.x, y: r1R.y }, led1A], 0.7);
    // Branch 2: R2 -> LED2 anode
    trace("LED2_A", "top", [r2R, { x: led2A.x, y: r2R.y }, led2A], 0.7);

    // Common GND bus (bottom copper)
    trace(
      "GND",
      "bottom",
      [
        batN,
        { x: batN.x, y: gndP.y },
        gndP,
        { x: led2K.x, y: gndP.y },
        led2K,
      ],
      0.85
    );
    trace("GND", "bottom", [led1K, { x: 72, y: led1K.y }, { x: 72, y: gndP.y }, { x: led2K.x, y: gndP.y }], 0.8);
    trace("GND", "bottom", [capN, { x: capN.x, y: gndP.y }], 0.75);

    board.vias.push(
      { id: makeId("via"), x: 39.5, y: r2L.y, outerDiameterMm: 1.5, drillDiameterMm: 0.75, net: "VSW" },
      { id: makeId("via"), x: gndP.x, y: gndP.y, outerDiameterMm: 1.6, drillDiameterMm: 0.8, net: "GND" }
    );
  }

  return board;
}
