export type CopperLayer = "top" | "bottom";

export type ComponentCategory =
  | "power"
  | "passive"
  | "semiconductor"
  | "ic"
  | "connector"
  | "mcu";

export interface PadDefinition {
  id: string;
  label: string;
  /** Offset in millimeters relative to component center (unrotated). */
  x: number;
  y: number;
  /** Pad outer width/height in mm. */
  width: number;
  height: number;
  /** Drill hole diameter in mm (0 for SMD pad). */
  drill: number;
  shape: "circle" | "rect" | "oval";
  /** Electrical pin role used later by DRC and SPICE netlist builder. */
  pinType?: "passive" | "power" | "ground" | "anode" | "cathode" | "input" | "output" | "io";
}

export interface FootprintDefinition {
  widthMm: number;
  heightMm: number;
  bodyShape: "rect" | "circle" | "ic" | "header" | "mcu";
  bodyColor: string;
  silkscreenLabel?: string;
  pads: PadDefinition[];
}

export interface CatalogComponent {
  id: number;
  slug: string;
  name: string;
  category: ComponentCategory;
  defaultValue: string;
  refPrefix: string;
  footprint: FootprintDefinition;
  spiceModelTemplate: string | null;
  model3dUrl: string | null;
  description: string;
}

export interface BoardComponent {
  id: string;
  catalogSlug: string;
  ref: string;
  value: string;
  /** Position in mm on the board coordinate system (origin = top-left of board). */
  x: number;
  y: number;
  /** Degrees: 0, 90, 180, 270. */
  rotation: number;
  side: CopperLayer;
  /** Optional custom visual attributes (e.g. ledColor). */
  props?: Record<string, string | number | boolean>;
  footprint: FootprintDefinition;
}

export interface TracePoint {
  x: number;
  y: number;
}

export interface BoardTrace {
  id: string;
  net: string;
  layer: CopperLayer;
  widthMm: number;
  points: TracePoint[];
}

export interface BoardVia {
  id: string;
  x: number;
  y: number;
  outerDiameterMm: number;
  drillDiameterMm: number;
  net: string;
}

export interface BoardJson {
  schemaVersion: 1;
  units: "mm";
  board: {
    widthMm: number;
    heightMm: number;
    gridMm: number;
    layers: 2;
    solderMaskColor?: string;
    silkscreenText?: string;
  };
  components: BoardComponent[];
  traces: BoardTrace[];
  vias: BoardVia[];
}

export interface UserSummary {
  id: number;
  name: string;
  email: string;
  role: "student" | "admin";
  createdAt: string;
}

export interface ProjectSummary {
  id: number;
  title: string;
  description: string;
  boardType: "pcb" | "breadboard";
  isPublic: boolean;
  componentCount: number;
  traceCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  boardJson: BoardJson;
}

export function createEmptyBoard(widthMm = 80, heightMm = 60): BoardJson {
  return {
    schemaVersion: 1,
    units: "mm",
    board: {
      widthMm,
      heightMm,
      gridMm: 2.54,
      layers: 2,
    },
    components: [],
    traces: [],
    vias: [],
  };
}
