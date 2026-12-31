import * as THREE from "three";
import occtimportjs from "occt-import-js";

export interface StepModelSpec {
  url: string;
  /** Optional explicit rotation override (Euler radians) after loading Z-up KiCad STEP. */
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  /** Vertical seating offset in mm after aligning bounding box min Y to 0. */
  seatY?: number;
  /** Optional override color for translucent LED dome or body accents. */
  targetScale?: number;
  /** Optional non-uniform X/Z scale to align CAD leads strictly onto PCB hole pitch. */
  scaleX?: number;
  scaleZ?: number;
  /** Fine X/Z alignment offset (mm) after bounding-box centering so leads drop dead-center into pads. */
  offsetX?: number;
  offsetZ?: number;
  /** Short friendly label for compact parts rail. */
  shortLabel: string;
}

export const STEP_MODELS: Record<string, StepModelSpec> = {
  led: { url: "/models/led.step", shortLabel: "5mm LED", seatY: -1.6, offsetX: 0.19 },
  resistor: { url: "/models/resistor.step", shortLabel: "Resistor", seatY: -1.4 },
  capacitor_electrolytic: {
    url: "/models/capacitor_electrolytic.step",
    shortLabel: "Elec Cap",
    seatY: -1.5,
  },
  capacitor_ceramic: {
    url: "/models/capacitor_ceramic.step",
    shortLabel: "Cer Cap",
    seatY: -1.4,
  },
  diode: { url: "/models/diode.step", shortLabel: "Diode", seatY: -1.4 },
  opamp_lm741: { url: "/models/dip8.step", shortLabel: "LM741 IC", seatY: -1.5 },
  timer_555: { url: "/models/dip8.step", shortLabel: "555 Timer", seatY: -1.5 },
  npn_transistor: {
    url: "/models/npn_transistor.step",
    shortLabel: "NPN TO-92",
    seatY: -1.5,
    offsetZ: -0.54,
  },
  push_button: {
    url: "/models/push_button.step",
    shortLabel: "Button",
    seatY: -1.2,
    scaleX: 5.08 / 6.3,
    scaleZ: 5.08 / 4.5,
  },
  header_2pin: { url: "/models/header_2pin.step", shortLabel: "Header 1x2", seatY: -1.6 },
  header_4pin: { url: "/models/header_4pin.step", shortLabel: "Header 1x4", seatY: -1.6 },
  inductor: { url: "/models/inductor.step", shortLabel: "Inductor", seatY: -1.4 },
  potentiometer: { url: "/models/potentiometer.step", shortLabel: "Potentiometer", seatY: -1.6 },
  power_dc: { url: "/models/power_dc.step", shortLabel: "Battery", seatY: -0.2 },
  esp32_devkit_outline: { url: "/models/esp32.step", shortLabel: "ESP32", seatY: 0 },
};

export const SHORT_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(STEP_MODELS).map(([k, v]) => [k, v.shortLabel])),
  ground: "Ground",
  vcc: "VCC Rail",
  switch_toggle: "Switch",
  buzzer: "Buzzer",
};

interface OcctBrepFace {
  first: number;
  last: number;
  color: [number, number, number] | null;
}

interface OcctResult {
  success: boolean;
  meshes: Array<{
    name?: string;
    color?: [number, number, number];
    attributes: {
      position: { array: ArrayLike<number> };
      normal?: { array: ArrayLike<number> };
    };
    index?: { array: ArrayLike<number> };
    brep_faces?: OcctBrepFace[];
  }>;
}

interface OcctInstance {
  ReadStepFile(buffer: Uint8Array, params?: Record<string, unknown>): OcctResult;
}

let occtPromise: Promise<OcctInstance> | null = null;
let wasmQueue: Promise<unknown> = Promise.resolve();
const templateCache = new Map<string, THREE.Group>();
const loadingCache = new Map<string, Promise<THREE.Group>>();
const thumbnailCache = new Map<string, string>();

let thumbRenderer: THREE.WebGLRenderer | null = null;

function getOcct(): Promise<OcctInstance> {
  if (!occtPromise) {
    const init = occtimportjs as unknown as (opts: {
      locateFile: (file: string) => string;
    }) => Promise<OcctInstance>;
    occtPromise = init({
      locateFile: (file: string) => `/${file}`,
    }).catch((err) => {
      // Allow retry if WASM init fails temporarily
      occtPromise = null;
      throw err;
    });
  }
  return occtPromise;
}

function enqueueWasm<T>(fn: () => Promise<T>): Promise<T> {
  const next = wasmQueue.then(fn, fn);
  wasmQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function createProceduralFallback(slug: string): THREE.Group {
  const group = new THREE.Group();
  const brass = new THREE.MeshStandardMaterial({
    color: 0xd9a74a,
    metalness: 0.78,
    roughness: 0.28,
  });

  if (slug === "ground" || slug === "vcc") {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.7, 1.9, 0.7, 24),
      brass
    );
    base.position.y = 0.35;
    base.castShadow = true;
    group.add(base);

    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(1.3, 1.3, 2.2, 24),
      new THREE.MeshStandardMaterial({
        color: slug === "ground" ? 0x1f2937 : 0xdc2626,
        roughness: 0.45,
        metalness: 0.1,
      })
    );
    ring.position.y = 1.6;
    ring.castShadow = true;
    group.add(ring);

    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.5, 24), brass);
    top.position.y = 2.8;
    group.add(top);
    return group;
  }

  if (slug === "switch_toggle") {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(8.6, 3.6, 4.2),
      new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.55, roughness: 0.38 })
    );
    body.position.y = 1.8;
    body.castShadow = true;
    group.add(body);

    const slider = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 2.6, 2.0),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.55 })
    );
    slider.position.set(-1.3, 4.4, 0);
    slider.castShadow = true;
    slider.userData.isSwitchSlider = true;
    group.add(slider);

    for (const px of [-2.54, 0, 2.54]) {
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.6, 2.0, 0.25), brass);
      pin.position.set(px, -0.6, 0);
      group.add(pin);
    }
    return group;
  }

  if (slug === "buzzer") {
    // Realistic 12mm cylindrical active piezo buzzer with recessed brass diaphragm
    const darkPlastic = new THREE.MeshStandardMaterial({
      color: 0x111827,
      metalness: 0.12,
      roughness: 0.42,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 6.0, 7.6, 32), darkPlastic);
    body.position.y = 3.8;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Top raised rim ring leaving a visible sound port cavity
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(4.4, 1.45, 14, 32),
      new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.38, metalness: 0.15 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 7.55;
    group.add(rim);

    // Shiny brass piezo disc inside the sound hole
    const diaphragm = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.2, 0.25, 28),
      new THREE.MeshStandardMaterial({ color: 0xd4a94d, metalness: 0.88, roughness: 0.22 })
    );
    diaphragm.position.y = 7.35;
    group.add(diaphragm);

    // Small center dark acoustic pinhole dot
    const pinhole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.95, 0.32, 18),
      new THREE.MeshBasicMaterial({ color: 0x090d16 })
    );
    pinhole.position.y = 7.42;
    group.add(pinhole);

    // Plus (+) polarity badge on rim
    const plusMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const pBarH = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.35), plusMat);
    pBarH.position.set(-3.6, 8.95, 0);
    group.add(pBarH);
    const pBarV = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 1.4), plusMat);
    pBarV.position.set(-3.6, 8.95, 0);
    group.add(pBarV);

    // Standard 7.62mm pitch through-hole leads
    for (const px of [-3.81, 3.81]) {
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 2.6, 12), brass);
      pin.position.set(px, -0.9, 0);
      group.add(pin);
    }
    return group;
  }

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(6, 3, 6),
    new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.5 })
  );
  box.position.y = 1.5;
  box.castShadow = true;
  group.add(box);
  return group;
}

function createMaterialForColor(
  slug: string,
  rgb: [number, number, number]
): { material: THREE.Material; isLedDome: boolean } {
  const color = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace);
  const brightness = (rgb[0] + rgb[1] + rgb[2]) / 3;
  const saturation = Math.max(...rgb) - Math.min(...rgb);
  const isSilverMetal = brightness > 0.35 && saturation < 0.08;
  const isGoldMetal = rgb[0] > 0.45 && rgb[1] > 0.28 && rgb[2] < 0.14;
  const isLedDome = slug === "led" && rgb[0] > 0.25 && rgb[1] < 0.15 && rgb[2] < 0.15;

  if (isLedDome) {
    return {
      isLedDome: true,
      material: new THREE.MeshPhysicalMaterial({
        color: 0xdc2626,
        roughness: 0.16,
        metalness: 0.0,
        transparent: true,
        opacity: 0.88,
        clearcoat: 1.0,
        clearcoatRoughness: 0.1,
        emissive: 0x000000,
        emissiveIntensity: 0,
      }),
    };
  }

  if (isSilverMetal) {
    return {
      isLedDome: false,
      material: new THREE.MeshStandardMaterial({
        color,
        metalness: 0.82,
        roughness: 0.26,
      }),
    };
  }

  if (isGoldMetal) {
    return {
      isLedDome: false,
      material: new THREE.MeshStandardMaterial({
        color,
        metalness: 0.8,
        roughness: 0.28,
      }),
    };
  }

  return {
    isLedDome: false,
    material: new THREE.MeshStandardMaterial({
      color,
      metalness: 0.08,
      roughness: 0.56,
    }),
  };
}

function buildGroupFromOcct(slug: string, result: OcctResult, spec: StepModelSpec): THREE.Group {
  const inner = new THREE.Group();

  for (const m of result.meshes) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(m.attributes.position.array, 3)
    );
    if (m.attributes.normal) {
      geometry.setAttribute(
        "normal",
        new THREE.Float32BufferAttribute(m.attributes.normal.array, 3)
      );
    } else {
      geometry.computeVertexNormals();
    }
    if (m.index) {
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(m.index.array), 1));
    }

    const defaultRgb: [number, number, number] = m.color ?? [0.52, 0.52, 0.55];
    const faces = m.brep_faces;

    let mesh: THREE.Mesh;
    if (faces && faces.length > 0 && m.index) {
      // Group triangles by exact brep_faces color so LEDs, resistors, DIP-8 ICs render with real multi-material colors!
      const materialMap = new Map<string, number>();
      const materials: THREE.Material[] = [];
      const ledDomeIndices: number[] = [];

      const getMatIndex = (rgb: [number, number, number]) => {
        const key = `${rgb[0].toFixed(3)}_${rgb[1].toFixed(3)}_${rgb[2].toFixed(3)}`;
        const existing = materialMap.get(key);
        if (existing !== undefined) return existing;
        const { material, isLedDome } = createMaterialForColor(slug, rgb);
        const idx = materials.length;
        materials.push(material);
        materialMap.set(key, idx);
        if (isLedDome) ledDomeIndices.push(idx);
        return idx;
      };

      const totalTris = Math.floor(m.index.array.length / 3);
      let cursor = 0;
      const sorted = [...faces].sort((a, b) => a.first - b.first);

      for (const face of sorted) {
        if (face.first > cursor) {
          geometry.addGroup(cursor * 3, (face.first - cursor) * 3, getMatIndex(defaultRgb));
        }
        const count = face.last - face.first + 1;
        if (count > 0) {
          const rgb = face.color ?? defaultRgb;
          geometry.addGroup(face.first * 3, count * 3, getMatIndex(rgb));
          cursor = face.last + 1;
        }
      }
      if (cursor < totalTris) {
        geometry.addGroup(cursor * 3, (totalTris - cursor) * 3, getMatIndex(defaultRgb));
      }

      mesh = new THREE.Mesh(geometry, materials);
      mesh.userData.ledDomeIndices = ledDomeIndices;
    } else {
      const { material, isLedDome } = createMaterialForColor(slug, defaultRgb);
      mesh = new THREE.Mesh(geometry, material);
      mesh.userData.isLedDome = isLedDome;
    }

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    inner.add(mesh);
  }

  // Rotate KiCad Z-up CAD model into Three.js Y-up space
  inner.rotation.set(spec.rotX ?? -Math.PI / 2, spec.rotY ?? 0, spec.rotZ ?? 0);
  inner.updateMatrixWorld(true);

  const root = new THREE.Group();
  root.add(inner);
  root.updateMatrixWorld(true);

  if (spec.targetScale) {
    inner.scale.setScalar(spec.targetScale);
    root.updateMatrixWorld(true);
  }
  if (spec.scaleX || spec.scaleZ) {
    inner.scale.set(
      inner.scale.x * (spec.scaleX ?? 1),
      inner.scale.y,
      inner.scale.z * (spec.scaleZ ?? 1)
    );
    root.updateMatrixWorld(true);
  }

  // Center X/Z nicely and align bottom of model to y = seatY
  const box = new THREE.Box3().setFromObject(inner);
  const center = new THREE.Vector3();
  box.getCenter(center);
  inner.position.x -= center.x;
  inner.position.z -= center.z;
  inner.position.x += spec.offsetX ?? 0;
  inner.position.z += spec.offsetZ ?? 0;
  inner.position.y -= box.min.y;
  inner.position.y += spec.seatY ?? 0;

  // Seat a brushed-silver CR2032 coin cell inside the empty Keystone 1058 holder
  if (slug === "power_dc") {
    root.updateMatrixWorld(true);
    const holderBox = new THREE.Box3().setFromObject(root);
    const coinRadius = 9.5;
    const coinHeight = 2.6;
    const coinY = holderBox.min.y + 0.95 + coinHeight / 2;

    const texCanvas = document.createElement("canvas");
    texCanvas.width = 256;
    texCanvas.height = 256;
    const ctx = texCanvas.getContext("2d")!;
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 128);
    grad.addColorStop(0, "#f1f5f9");
    grad.addColorStop(0.55, "#cbd5e1");
    grad.addColorStop(0.92, "#94a3b8");
    grad.addColorStop(1, "#64748b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle concentric brushed-metal grooves
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1;
    for (let r = 24; r < 120; r += 8) {
      ctx.beginPath();
      ctx.arc(128, 128, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Laser-etched markings
    ctx.fillStyle = "#334155";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 48px Inter, Arial, sans-serif";
    ctx.fillText("+", 128, 72);
    ctx.font = "700 28px 'JetBrains Mono', monospace";
    ctx.fillText("CR2032", 128, 132);
    ctx.font = "600 18px Inter, Arial, sans-serif";
    ctx.fillStyle = "#475569";
    ctx.fillText("INSTACKS LAB", 128, 174);

    const topTex = new THREE.CanvasTexture(texCanvas);
    topTex.colorSpace = THREE.SRGBColorSpace;
    topTex.anisotropy = 4;

    const sideMat = new THREE.MeshStandardMaterial({
      color: 0xd1d5db,
      metalness: 0.9,
      roughness: 0.24,
    });
    const topMat = new THREE.MeshStandardMaterial({
      map: topTex,
      metalness: 0.85,
      roughness: 0.28,
    });
    topMat.userData = { isCachedHaloMap: true };

    const coin = new THREE.Mesh(
      new THREE.CylinderGeometry(coinRadius, coinRadius, coinHeight, 40),
      [sideMat, topMat, sideMat]
    );
    coin.position.set(0, coinY, 0);
    coin.castShadow = true;
    coin.receiveShadow = true;
    root.add(coin);
  }

  return root;
}

export async function loadComponentTemplate(slug: string): Promise<THREE.Group> {
  const cached = templateCache.get(slug);
  if (cached) return cached;

  const inflight = loadingCache.get(slug);
  if (inflight) return inflight;

  const spec = STEP_MODELS[slug];
  if (!spec) {
    const fallback = createProceduralFallback(slug);
    templateCache.set(slug, fallback);
    return fallback;
  }

  const p = enqueueWasm(async () => {
    const already = templateCache.get(slug);
    if (already) return already;

    const res = await fetch(spec.url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${spec.url} (${res.status})`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    const occt = await getOcct();
    const parsed = occt.ReadStepFile(buf, {
      linearDeflectionType: "bounding_box_ratio",
      linearDeflection: 0.015,
      angularDeflection: 0.45,
    });

    if (!parsed.success || parsed.meshes.length === 0) {
      throw new Error(`Could not parse STEP model: ${slug}`);
    }

    const group = buildGroupFromOcct(slug, parsed, spec);
    templateCache.set(slug, group);
    return group;
  }).catch((err) => {
    console.warn(`Using fallback geometry for ${slug}:`, err);
    const fb = createProceduralFallback(slug);
    templateCache.set(slug, fb);
    return fb;
  });

  loadingCache.set(slug, p);
  return p;
}

const haloTextureCache = new Map<string, THREE.CanvasTexture>();

function getLedHaloTexture(hexColor: string): THREE.CanvasTexture {
  const cached = haloTextureCache.get(hexColor);
  if (cached) return cached;

  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = new THREE.Color(hexColor);
  const r = Math.round(c.r * 255);
  const g = Math.round(c.g * 255);
  const b = Math.round(c.b * 255);

  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  // Saturated normal-blended glow so it pops unmistakably even over a bright white background!
  grad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, 0.92)`);
  grad.addColorStop(0.26, `rgba(${r}, ${g}, ${b}, 0.62)`);
  grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.24)`);
  grad.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0.0)`);

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  haloTextureCache.set(hexColor, tex);
  return tex;
}

function getLedRichColor(rawHex: string): string {
  const lower = rawHex.toLowerCase();
  if (lower.includes("16a34a") || lower.includes("22c55e") || lower.includes("green")) {
    return "#00c83c";
  }
  if (lower.includes("eab308") || lower.includes("yellow")) {
    return "#ffaa00";
  }
  if (lower.includes("2563eb") || lower.includes("3b82f6") || lower.includes("blue")) {
    return "#1d4ed8";
  }
  return "#ff1a1a";
}

const potDialRingGeom = new THREE.CylinderGeometry(1.55, 1.65, 0.45, 20);
const potDialBarGeom = new THREE.BoxGeometry(0.32, 0.16, 1.25);

/** Updates movable 3D sub-parts (switch slider, potentiometer wiper dial) in-place with zero rebuilds. */
export function applyPhysicalControlState(
  root: THREE.Object3D,
  slug: string,
  props?: Record<string, string | number | boolean>
) {
  if (slug === "switch_toggle") {
    const posB = props?.position === "B" || props?.closed === false;
    root.traverse((obj) => {
      if (obj.userData.isSwitchSlider) {
        obj.position.x = posB ? 1.3 : -1.3;
      }
    });
    return;
  }

  if (slug === "potentiometer") {
    const rawWiper = typeof props?.wiper === "number" ? props.wiper : 50;
    const clamped = Math.max(1, Math.min(99, rawWiper));
    // Map 1%..99% to -135deg..+135deg rotary sweep (clockwise as percentage increases)
    const angle = -((clamped - 50) / 49) * (Math.PI * 0.75);
    root.traverse((obj) => {
      if (obj.userData.isPotDial) {
        obj.rotation.y = angle;
      }
    });
  }
}

export function cloneComponentModel(
  template: THREE.Group,
  slug: string,
  props?: Record<string, string | number | boolean>,
  simBrightness?: number
): THREE.Group {
  const clone = template.clone(true);
  const glowStrength = simBrightness !== undefined ? simBrightness : 0;
  const isLitLed = slug === "led" && glowStrength > 0.05;
  const rawLedHex = typeof props?.ledColor === "string" ? props.ledColor : "#dc2626";
  const vividHex = getLedRichColor(rawLedHex);

  const applyLedProps = (mat: THREE.Material) => {
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      if (isLitLed) {
        // Rich, deeply saturated dome (toneMapped=false prevents ACES from washing red into pink!)
        mat.color.set(vividHex);
        mat.opacity = 0.96;
        mat.transparent = true;
        mat.roughness = 0.14;
        mat.emissive.set(vividHex);
        mat.emissiveIntensity = Math.min(0.95, 0.45 + glowStrength * 0.35);
        mat.toneMapped = false;
      } else {
        // Darker glossy unlit epoxy so ON vs OFF contrast is unmistakable
        const offColor = new THREE.Color(rawLedHex).multiplyScalar(0.55);
        mat.color.copy(offColor);
        mat.opacity = 0.86;
        mat.transparent = true;
        mat.roughness = 0.22;
        mat.emissive.set(0x000000);
        mat.emissiveIntensity = 0;
        mat.toneMapped = true;
      }
    }
  };

  clone.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) {
      const domIdxs: number[] = Array.isArray(obj.userData.ledDomeIndices)
        ? obj.userData.ledDomeIndices
        : [];
      obj.material = obj.material.map((m, idx) => {
        const cloned = m.clone();
        if (slug === "led" && domIdxs.includes(idx)) applyLedProps(cloned);
        return cloned;
      });
    } else if (obj.material instanceof THREE.Material) {
      const cloned = obj.material.clone();
      if (slug === "led" && obj.userData.isLedDome) applyLedProps(cloned);
      obj.material = cloned;
    }
  });

  if (isLitLed) {
    const scaleFactor = Math.min(1.35, Math.max(0.75, glowStrength * 0.95));

    // 1. Bright glowing inner LED die core
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(1.35, 16, 16),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(vividHex).lerp(new THREE.Color(0xffffff), 0.38),
        toneMapped: false,
      })
    );
    core.position.set(0, 5.2, 0);
    clone.add(core);

    // 2. Thick normal-blended radial halo aura (actually pops brightly over white backdrop!)
    const haloTex = getLedHaloTexture(vividHex);
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: Math.min(0.9, 0.55 + glowStrength * 0.22),
      blending: THREE.NormalBlending,
      depthWrite: false,
      toneMapped: false,
    });
    haloMat.userData = { isCachedHaloMap: true };
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(0, 5.6, 0);
    const auraSize = 15.5 * scaleFactor;
    halo.scale.set(auraSize, auraSize, 1);
    clone.add(halo);

    // 3. Soft colored light spill disc directly onto the green PCB surface beneath the LED
    const spillMat = new THREE.MeshBasicMaterial({
      map: haloTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      toneMapped: false,
    });
    spillMat.userData = { isCachedHaloMap: true };
    const spill = new THREE.Mesh(new THREE.PlaneGeometry(16 * scaleFactor, 16 * scaleFactor), spillMat);
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(0, 0.09, 0);
    clone.add(spill);

    // 4. Genuine colored PointLight illuminating neighboring copper & resistors
    const light = new THREE.PointLight(vividHex, 14 * scaleFactor, 24, 1.8);
    light.position.set(0, 6.2, 0);
    clone.add(light);
  }

  if (slug === "buzzer" && glowStrength > 0.05) {
    // Crisp blue concentric acoustic wave rings hovering above the sounding buzzer
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    for (const [r, y, op] of [
      [3.4, 9.5, 0.9],
      [5.4, 10.7, 0.6],
      [7.4, 12.0, 0.35],
    ] as Array<[number, number, number]>) {
      const mat = ringMat.clone();
      mat.opacity = op;
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.38, r, 36), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = y;
      ring.userData.isSoundWave = true;
      clone.add(ring);
    }
    ringMat.dispose();
  }

  // Add a crisp rotary wiper indicator on top of the potentiometer so turning it is visible in 3D
  if (slug === "potentiometer") {
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const dial = new THREE.Group();
    dial.userData.isPotDial = true;

    const collar = new THREE.Mesh(
      potDialRingGeom,
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.45, roughness: 0.35 })
    );
    dial.add(collar);

    const indicator = new THREE.Mesh(
      potDialBarGeom,
      new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.15, roughness: 0.35 })
    );
    indicator.position.set(0, 0.25, -0.45);
    dial.add(indicator);

    dial.position.set(0, box.max.y + 0.12, 0);
    clone.add(dial);
  }

  applyPhysicalControlState(clone, slug, props);

  return clone;
}

function getThumbRenderer(): THREE.WebGLRenderer {
  if (!thumbRenderer) {
    thumbRenderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    thumbRenderer.setSize(128, 128);
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
    thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    thumbRenderer.toneMappingExposure = 1.1;
  }
  return thumbRenderer;
}

/**
 * Auto-renders a crisp isometric studio PNG icon straight from the real 3D model.
 */
export async function getComponentThumbnail(slug: string): Promise<string> {
  const cached = thumbnailCache.get(slug);
  if (cached) return cached;

  const template = await loadComponentTemplate(slug);
  const model = cloneComponentModel(template, slug);

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.35);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(18, 28, 22);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xe0f2fe, 0.75);
  rim.position.set(-20, 14, -18);
  scene.add(rim);

  scene.add(model);
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 2);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, maxDim * 20);
  const dist = maxDim * 2.15;
  camera.position.set(center.x + dist * 0.78, center.y + dist * 0.65, center.z + dist * 0.88);
  camera.lookAt(center);

  const renderer = getThumbRenderer();
  renderer.clear();
  renderer.render(scene, camera);

  const dataUrl = renderer.domElement.toDataURL("image/png");
  thumbnailCache.set(slug, dataUrl);
  return dataUrl;
}
