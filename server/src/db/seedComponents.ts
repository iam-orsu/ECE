import type { ComponentCategory, FootprintDefinition } from "../../../shared/board.js";

export interface SeedComponent {
  slug: string;
  name: string;
  category: ComponentCategory;
  defaultValue: string;
  refPrefix: string;
  description: string;
  footprint: FootprintDefinition;
  spiceModelTemplate: string | null;
}

const dipPads = (pinsPerSide: number, pitchMm: number, rowSpanMm: number, labels?: string[]) => {
  const halfSpan = rowSpanMm / 2;
  const totalLen = (pinsPerSide - 1) * pitchMm;
  const startY = -totalLen / 2;
  const pads = [];

  for (let i = 0; i < pinsPerSide; i++) {
    const pinNum = i + 1;
    pads.push({
      id: `${pinNum}`,
      label: labels ? labels[pinNum - 1] ?? `${pinNum}` : `${pinNum}`,
      x: -halfSpan,
      y: Number((startY + i * pitchMm).toFixed(2)),
      width: 1.8,
      height: 1.5,
      drill: 0.8,
      shape: pinNum === 1 ? ("rect" as const) : ("oval" as const),
      pinType: "io" as const,
    });
  }

  for (let i = 0; i < pinsPerSide; i++) {
    const pinNum = pinsPerSide + i + 1;
    const revIdx = pinsPerSide - 1 - i;
    pads.push({
      id: `${pinNum}`,
      label: labels ? labels[pinNum - 1] ?? `${pinNum}` : `${pinNum}`,
      x: halfSpan,
      y: Number((startY + revIdx * pitchMm).toFixed(2)),
      width: 1.8,
      height: 1.5,
      drill: 0.8,
      shape: "oval" as const,
      pinType: "io" as const,
    });
  }

  return pads;
};

const headerPads = (count: number, pitchMm = 2.54) => {
  const totalLen = (count - 1) * pitchMm;
  const startY = -totalLen / 2;
  return Array.from({ length: count }, (_, idx) => ({
    id: `${idx + 1}`,
    label: `${idx + 1}`,
    x: 0,
    y: Number((startY + idx * pitchMm).toFixed(2)),
    width: 1.7,
    height: 1.7,
    drill: 1.0,
    shape: idx === 0 ? ("rect" as const) : ("circle" as const),
    pinType: "passive" as const,
  }));
};

export const STARTER_COMPONENTS: SeedComponent[] = [
  {
    slug: "power_dc",
    name: "DC Battery / Source",
    category: "power",
    defaultValue: "9V",
    refPrefix: "V",
    description: "DC voltage source with positive (+) and negative (-) terminals.",
    footprint: {
      widthMm: 10,
      heightMm: 6,
      bodyShape: "rect",
      bodyColor: "#3b2323",
      silkscreenLabel: "DC",
      pads: [
        { id: "1", label: "+", x: -2.54, y: 0, width: 2.0, height: 2.0, drill: 1.0, shape: "rect", pinType: "power" },
        { id: "2", label: "-", x: 2.54, y: 0, width: 2.0, height: 2.0, drill: 1.0, shape: "circle", pinType: "ground" },
      ],
    },
    spiceModelTemplate: "V{ref} {n1} {n2} DC {value}",
  },
  {
    slug: "ground",
    name: "Ground (GND)",
    category: "power",
    defaultValue: "0V",
    refPrefix: "GND",
    description: "Common reference ground terminal (0V node for simulation).",
    footprint: {
      widthMm: 5,
      heightMm: 5,
      bodyShape: "circle",
      bodyColor: "#1f2937",
      silkscreenLabel: "GND",
      pads: [
        { id: "1", label: "GND", x: 0, y: 0, width: 2.2, height: 2.2, drill: 1.0, shape: "circle", pinType: "ground" },
      ],
    },
    spiceModelTemplate: null,
  },
  {
    slug: "vcc",
    name: "VCC Power Pad",
    category: "power",
    defaultValue: "5V",
    refPrefix: "VCC",
    description: "Supply rail test pad for positive board power.",
    footprint: {
      widthMm: 5,
      heightMm: 5,
      bodyShape: "circle",
      bodyColor: "#3f1d2b",
      silkscreenLabel: "VCC",
      pads: [
        { id: "1", label: "VCC", x: 0, y: 0, width: 2.2, height: 2.2, drill: 1.0, shape: "rect", pinType: "power" },
      ],
    },
    spiceModelTemplate: null,
  },
  {
    slug: "resistor",
    name: "Resistor (Through-Hole)",
    category: "passive",
    defaultValue: "220",
    refPrefix: "R",
    description: "Standard 1/4W axial resistor (10.16mm lead spacing).",
    footprint: {
      widthMm: 12.7,
      heightMm: 4.2,
      bodyShape: "rect",
      bodyColor: "#b8956a",
      silkscreenLabel: "R",
      pads: [
        { id: "1", label: "1", x: -5.08, y: 0, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "2", label: "2", x: 5.08, y: 0, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "passive" },
      ],
    },
    spiceModelTemplate: "R{ref} {n1} {n2} {value}",
  },
  {
    slug: "potentiometer",
    name: "Potentiometer (Trimmer)",
    category: "passive",
    defaultValue: "10k",
    refPrefix: "RV",
    description: "3-pin adjustable resistor (end 1, wiper, end 2).",
    footprint: {
      widthMm: 9.5,
      heightMm: 9.5,
      bodyShape: "rect",
      bodyColor: "#1d4ed8",
      silkscreenLabel: "POT",
      pads: [
        { id: "1", label: "1", x: -2.54, y: 2.54, width: 1.8, height: 1.8, drill: 0.9, shape: "rect", pinType: "passive" },
        { id: "2", label: "W", x: 0, y: -2.54, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "3", label: "3", x: 2.54, y: 2.54, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "passive" },
      ],
    },
    spiceModelTemplate: null,
  },
  {
    slug: "capacitor_ceramic",
    name: "Ceramic Capacitor",
    category: "passive",
    defaultValue: "100n",
    refPrefix: "C",
    description: "Non-polarized ceramic disc capacitor (2.54mm pitch).",
    footprint: {
      widthMm: 5.8,
      heightMm: 3.6,
      bodyShape: "rect",
      bodyColor: "#c27c3b",
      silkscreenLabel: "C",
      pads: [
        { id: "1", label: "1", x: -1.27, y: 0, width: 1.5, height: 1.5, drill: 0.8, shape: "circle", pinType: "passive" },
        { id: "2", label: "2", x: 1.27, y: 0, width: 1.5, height: 1.5, drill: 0.8, shape: "circle", pinType: "passive" },
      ],
    },
    spiceModelTemplate: "C{ref} {n1} {n2} {value}",
  },
  {
    slug: "capacitor_electrolytic",
    name: "Electrolytic Capacitor",
    category: "passive",
    defaultValue: "10u",
    refPrefix: "C",
    description: "Polarized radial electrolytic capacitor (+ and - leads).",
    footprint: {
      widthMm: 7.5,
      heightMm: 7.5,
      bodyShape: "circle",
      bodyColor: "#1e3a8a",
      silkscreenLabel: "C+",
      pads: [
        { id: "1", label: "+", x: -1.27, y: 0, width: 1.7, height: 1.7, drill: 0.85, shape: "rect", pinType: "anode" },
        { id: "2", label: "-", x: 1.27, y: 0, width: 1.7, height: 1.7, drill: 0.85, shape: "circle", pinType: "cathode" },
      ],
    },
    spiceModelTemplate: "C{ref} {n1} {n2} {value}",
  },
  {
    slug: "inductor",
    name: "Inductor (Axial)",
    category: "passive",
    defaultValue: "10m",
    refPrefix: "L",
    description: "Standard through-hole coil inductor.",
    footprint: {
      widthMm: 10.5,
      heightMm: 4.5,
      bodyShape: "rect",
      bodyColor: "#15803d",
      silkscreenLabel: "L",
      pads: [
        { id: "1", label: "1", x: -3.81, y: 0, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "2", label: "2", x: 3.81, y: 0, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "passive" },
      ],
    },
    spiceModelTemplate: "L{ref} {n1} {n2} {value}",
  },
  {
    slug: "diode",
    name: "Diode (1N4148 / 1N4007)",
    category: "semiconductor",
    defaultValue: "1N4148",
    refPrefix: "D",
    description: "Standard silicon diode with anode (A) and cathode (K).",
    footprint: {
      widthMm: 9.6,
      heightMm: 3.8,
      bodyShape: "rect",
      bodyColor: "#27272a",
      silkscreenLabel: "D",
      pads: [
        { id: "1", label: "A", x: -3.81, y: 0, width: 1.7, height: 1.7, drill: 0.85, shape: "circle", pinType: "anode" },
        { id: "2", label: "K", x: 3.81, y: 0, width: 1.7, height: 1.7, drill: 0.85, shape: "rect", pinType: "cathode" },
      ],
    },
    spiceModelTemplate: "D{ref} {n1} {n2} DMODEL",
  },
  {
    slug: "led",
    name: "LED (5mm)",
    category: "semiconductor",
    defaultValue: "Red",
    refPrefix: "LED",
    description: "5mm through-hole light-emitting diode (anode +, cathode -).",
    footprint: {
      widthMm: 6.2,
      heightMm: 6.2,
      bodyShape: "circle",
      bodyColor: "#ef4444",
      silkscreenLabel: "LED",
      pads: [
        { id: "1", label: "+", x: -1.27, y: 0, width: 1.7, height: 1.7, drill: 0.85, shape: "circle", pinType: "anode" },
        { id: "2", label: "-", x: 1.27, y: 0, width: 1.7, height: 1.7, drill: 0.85, shape: "rect", pinType: "cathode" },
      ],
    },
    spiceModelTemplate: "D{ref} {n1} {n2} LED_RED",
  },
  {
    slug: "npn_transistor",
    name: "NPN Transistor (TO-92)",
    category: "semiconductor",
    defaultValue: "2N2222",
    refPrefix: "Q",
    description: "General-purpose NPN transistor (Emitter, Base, Collector).",
    footprint: {
      widthMm: 6.2,
      heightMm: 5.2,
      bodyShape: "circle",
      bodyColor: "#18181b",
      silkscreenLabel: "NPN",
      pads: [
        { id: "1", label: "E", x: -2.54, y: 0, width: 1.6, height: 1.6, drill: 0.8, shape: "rect", pinType: "io" },
        { id: "2", label: "B", x: 0, y: 0, width: 1.6, height: 1.6, drill: 0.8, shape: "circle", pinType: "input" },
        { id: "3", label: "C", x: 2.54, y: 0, width: 1.6, height: 1.6, drill: 0.8, shape: "circle", pinType: "io" },
      ],
    },
    spiceModelTemplate: "Q{ref} {n3} {n2} {n1} Q2N2222",
  },
  {
    slug: "push_button",
    name: "Tactile Push Button",
    category: "connector",
    defaultValue: "SPST",
    refPrefix: "SW",
    description: "6x6mm momentary push button switch (4 pins).",
    footprint: {
      widthMm: 7.2,
      heightMm: 7.2,
      bodyShape: "rect",
      bodyColor: "#334155",
      silkscreenLabel: "BTN",
      pads: [
        { id: "1", label: "1", x: -2.54, y: -2.54, width: 1.7, height: 1.7, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "2", label: "2", x: 2.54, y: -2.54, width: 1.7, height: 1.7, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "3", label: "3", x: -2.54, y: 2.54, width: 1.7, height: 1.7, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "4", label: "4", x: 2.54, y: 2.54, width: 1.7, height: 1.7, drill: 0.9, shape: "circle", pinType: "passive" },
      ],
    },
    spiceModelTemplate: null,
  },
  {
    slug: "switch_toggle",
    name: "Slide / Toggle Switch",
    category: "connector",
    defaultValue: "SPDT",
    refPrefix: "SW",
    description: "3-pin SPDT slide switch (left, common, right).",
    footprint: {
      widthMm: 8.8,
      heightMm: 4.5,
      bodyShape: "rect",
      bodyColor: "#475569",
      silkscreenLabel: "SW",
      pads: [
        { id: "1", label: "A", x: -2.54, y: 0, width: 1.6, height: 1.6, drill: 0.9, shape: "rect", pinType: "passive" },
        { id: "2", label: "C", x: 0, y: 0, width: 1.6, height: 1.6, drill: 0.9, shape: "circle", pinType: "passive" },
        { id: "3", label: "B", x: 2.54, y: 0, width: 1.6, height: 1.6, drill: 0.9, shape: "circle", pinType: "passive" },
      ],
    },
    spiceModelTemplate: null,
  },
  {
    slug: "header_2pin",
    name: "Pin Header 1x2",
    category: "connector",
    defaultValue: "2.54mm",
    refPrefix: "J",
    description: "2-pin male header connector (standard 2.54mm pitch).",
    footprint: {
      widthMm: 3.4,
      heightMm: 5.8,
      bodyShape: "header",
      bodyColor: "#1e293b",
      silkscreenLabel: "J2",
      pads: headerPads(2),
    },
    spiceModelTemplate: null,
  },
  {
    slug: "header_4pin",
    name: "Pin Header 1x4",
    category: "connector",
    defaultValue: "2.54mm",
    refPrefix: "J",
    description: "4-pin male header connector (great for I2C sensors).",
    footprint: {
      widthMm: 3.4,
      heightMm: 10.9,
      bodyShape: "header",
      bodyColor: "#1e293b",
      silkscreenLabel: "J4",
      pads: headerPads(4),
    },
    spiceModelTemplate: null,
  },
  {
    slug: "buzzer",
    name: "Piezo Buzzer (Sound)",
    category: "connector",
    defaultValue: "880Hz",
    refPrefix: "BZ",
    description: "Active piezo sound buzzer (+ / -). Makes real audio when powered in simulation!",
    footprint: {
      widthMm: 12.2,
      heightMm: 12.2,
      bodyShape: "circle",
      bodyColor: "#111827",
      silkscreenLabel: "BZ",
      pads: [
        { id: "1", label: "+", x: -3.81, y: 0, width: 1.8, height: 1.8, drill: 0.9, shape: "rect", pinType: "anode" },
        { id: "2", label: "-", x: 3.81, y: 0, width: 1.8, height: 1.8, drill: 0.9, shape: "circle", pinType: "cathode" },
      ],
    },
    spiceModelTemplate: "R{ref} {n1} {n2} 1k",
  },
  {
    slug: "opamp_lm741",
    name: "Op-Amp (LM741 DIP-8)",
    category: "ic",
    defaultValue: "LM741",
    refPrefix: "U",
    description: "Classic 8-pin DIP operational amplifier for analog labs.",
    footprint: {
      widthMm: 9.8,
      heightMm: 10.5,
      bodyShape: "ic",
      bodyColor: "#18181b",
      silkscreenLabel: "LM741",
      pads: dipPads(4, 2.54, 7.62, ["N1", "IN-", "IN+", "V-", "N2", "OUT", "V+", "NC"]),
    },
    spiceModelTemplate: "X{ref} {n3} {n2} {n7} {n4} {n6} LM741",
  },
  {
    slug: "timer_555",
    name: "555 Timer (DIP-8)",
    category: "ic",
    defaultValue: "NE555",
    refPrefix: "U",
    description: "Classic 8-pin timer IC for oscillators and LED blinkers.",
    footprint: {
      widthMm: 9.8,
      heightMm: 10.5,
      bodyShape: "ic",
      bodyColor: "#18181b",
      silkscreenLabel: "NE555",
      pads: dipPads(4, 2.54, 7.62, ["GND", "TRIG", "OUT", "RST", "CV", "THR", "DIS", "VCC"]),
    },
    spiceModelTemplate: null,
  },
  {
    slug: "esp32_devkit_outline",
    name: "ESP32 DevKit (Outline)",
    category: "mcu",
    defaultValue: "ESP32",
    refPrefix: "MCU",
    description: "Layout-ready DevKit module footprint (firmware simulation arrives in Phase 2).",
    footprint: {
      widthMm: 26,
      heightMm: 30,
      bodyShape: "mcu",
      bodyColor: "#172554",
      silkscreenLabel: "ESP32",
      pads: dipPads(8, 2.54, 22.86, [
        "3V3",
        "GND",
        "D15",
        "D2",
        "D4",
        "D16",
        "D17",
        "D5",
        "D18",
        "D19",
        "D21",
        "D22",
        "D23",
        "D25",
        "D26",
        "D27",
      ]),
    },
    spiceModelTemplate: null,
  },
];
