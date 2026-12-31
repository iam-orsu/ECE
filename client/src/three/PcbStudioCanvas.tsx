import React, { useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  BoardComponent,
  BoardJson,
  CatalogComponent,
  CopperLayer,
  TracePoint,
} from "../../../shared/board";
import { getWorldPadPosition, makeId, nextRefDesignator, snapToGrid } from "../editor/boardMath";
import type { DrcIssue } from "../pcb/drcChecker";
import {
  applyPhysicalControlState,
  cloneComponentModel,
  loadComponentTemplate,
} from "./stepModelLibrary";

export type StudioTool = "select" | "trace" | "via" | "probe" | "delete";

export interface ProbePin {
  id: string;
  node: string;
  volts: number;
  x: number; // board mm
  y: number; // board mm
}

export interface StudioLayerState {
  topCopper: boolean;
  bottomCopper: boolean;
  silkscreen: boolean;
  components: boolean;
}

export interface PcbStudioHandle {
  setCameraPreset: (preset: "iso" | "top" | "bottom") => void;
  capturePng: () => string | null;
}

interface PcbStudioCanvasProps {
  board: BoardJson;
  tool: StudioTool;
  activeLayer: CopperLayer;
  snapMm: number; // 0 = smooth continuous drag
  armedPart: CatalogComponent | null;
  selectedId: { kind: "component" | "trace" | "via"; id: string } | null;
  layers: StudioLayerState;
  simActive?: boolean;
  simLedStates?: Record<string, { isOn: boolean; brightness: number; currentMa: number }>;
  simBuzzerStates?: Record<string, { isOn: boolean; freqHz: number; voltageV: number }>;
  drcIssues?: DrcIssue[];
  highlightedTraceIds?: Set<string>;
  highlightedViaIds?: Set<string>;
  probes?: ProbePin[];
  onProbeClick?: (target: {
    kind: "trace" | "pad" | "via";
    id: string;
    x: number;
    y: number;
  }) => void;
  onButtonPressChange?: (compId: string, pressed: boolean) => void;
  onSwitchToggle?: (compId: string) => void;
  onPotSelect?: (compId: string) => void;
  onPotWiperChange?: (compId: string, wiper: number) => void;
  onSelect: (sel: { kind: "component" | "trace" | "via"; id: string } | null) => void;
  onBoardChange: (next: BoardJson, recordHistory: boolean) => void;
  onPartPlaced: () => void;
  onCursorMove: (pos: TracePoint) => void;
  onBoardClick?: () => void;
}

const BOARD_THICKNESS = 1.6;

/** Properly disposes Three.js geometries, materials, and canvas textures to prevent GPU memory leaks. */
function disposeObjectTree(root: THREE.Object3D, disposeGeometry = true) {
  const seenMats = new Set<THREE.Material>();
  const seenGeoms = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineSegments ||
      obj instanceof THREE.LineLoop ||
      obj instanceof THREE.Sprite
    ) {
      if (
        disposeGeometry &&
        !(obj instanceof THREE.Sprite) &&
        obj.geometry &&
        !seenGeoms.has(obj.geometry)
      ) {
        seenGeoms.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && !seenMats.has(m)) {
          seenMats.add(m);
          const isCached = Boolean(m.userData?.isCachedHaloMap);
          if (!isCached && "map" in m && m.map instanceof THREE.Texture) {
            m.map.dispose();
          }
          m.dispose();
        }
      }
    }
  });
}

function boardToWorld(bx: number, by: number, widthMm: number, heightMm: number) {
  return { x: bx - widthMm / 2, z: by - heightMm / 2 };
}

function worldToBoard(wx: number, wz: number, widthMm: number, heightMm: number) {
  return { x: wx + widthMm / 2, y: wz + heightMm / 2 };
}

function isLightColor(hex: string): boolean {
  const c = new THREE.Color(hex);
  const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  return lum > 0.55;
}

function createSilkscreenTexture(board: BoardJson): THREE.CanvasTexture {
  const maxDim = Math.max(20, board.board.widthMm, board.board.heightMm);
  // Cap silkscreen canvas at 2048px so oversized boards never crash WebGL memory
  const pxPerMm = Math.min(14, Math.max(4, Math.floor(2048 / maxDim)));
  const w = Math.max(256, Math.round(board.board.widthMm * pxPerMm));
  const h = Math.max(256, Math.round(board.board.heightMm * pxPerMm));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const maskHex = board.board.solderMaskColor || "#165a3d";
  const lightMask = isLightColor(maskHex);
  const inkMain = lightMask ? "rgba(17, 24, 39, 0.92)" : "rgba(255, 255, 255, 0.92)";
  const inkSub = lightMask ? "rgba(17, 24, 39, 0.75)" : "rgba(255, 255, 255, 0.72)";
  const inkOutline = lightMask ? "rgba(17, 24, 39, 0.65)" : "rgba(255, 255, 255, 0.72)";

  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = inkMain;
  ctx.fillStyle = inkMain;

  // Subtle corner frame lines
  const inset = 1.8 * pxPerMm;
  ctx.lineWidth = 2;
  ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);

  // Board silkscreen branding shifted clear of the bottom-left mounting hole
  const silkLabel = (board.board.silkscreenText ?? "INSTACKS ECE SIMULATIONS").trim();
  if (silkLabel) {
    ctx.font = `600 ${Math.round(1.9 * pxPerMm)}px ui-monospace, monospace`;
    ctx.fillStyle = inkSub;
    ctx.fillText(silkLabel, inset + Math.round(4.6 * pxPerMm), h - inset - 8);
  }

  // Component outlines & reference labels
  for (const comp of board.components) {
    const cx = comp.x * pxPerMm;
    const cy = comp.y * pxPerMm;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((comp.rotation * Math.PI) / 180);

    const fp = comp.footprint;
    ctx.strokeStyle = inkOutline;
    ctx.lineWidth = 2;
    if (fp.bodyShape === "circle") {
      ctx.beginPath();
      ctx.arc(0, 0, (Math.min(fp.widthMm, fp.heightMm) / 2) * pxPerMm, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeRect(
        (-fp.widthMm / 2) * pxPerMm,
        (-fp.heightMm / 2) * pxPerMm,
        fp.widthMm * pxPerMm,
        fp.heightMm * pxPerMm
      );
    }
    ctx.restore();

    // Upright ref label
    const offsetMm =
      comp.rotation % 180 === 0 ? comp.footprint.heightMm / 2 : comp.footprint.widthMm / 2;
    ctx.fillStyle = inkMain;
    ctx.font = `700 ${Math.round(2.0 * pxPerMm)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(comp.ref, cx, (comp.y - offsetMm - 0.8) * pxPerMm);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildTraceRibbon(
  points: TracePoint[],
  widthMm: number,
  heightY: number,
  widthBoard: number,
  heightBoard: number,
  colorHex: number,
  isSelected: boolean,
  isNetLit = false,
  isNetDimmed = false,
  netHighlightHex = 0xfacc15
): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: isSelected ? 0x111827 : isNetLit ? netHighlightHex : colorHex,
    metalness: isSelected ? 0.2 : isNetLit ? 0.45 : 0.72,
    roughness: isSelected ? 0.45 : isNetLit ? 0.22 : 0.32,
    emissive: isSelected ? 0x3b82f6 : isNetLit ? netHighlightHex : 0x000000,
    emissiveIntensity: isSelected ? 0.35 : isNetLit ? 0.45 : 0,
    transparent: isNetDimmed,
    opacity: isNetDimmed ? 0.28 : 1.0,
  });

  const thick = isNetLit ? 0.085 : 0.055;
  for (let i = 0; i < points.length - 1; i++) {
    const a = boardToWorld(points[i].x, points[i].y, widthBoard, heightBoard);
    const b = boardToWorld(points[i + 1].x, points[i + 1].y, widthBoard, heightBoard);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.02) continue;

    const seg = new THREE.Mesh(new THREE.BoxGeometry(len, thick, widthMm), mat);
    seg.position.set((a.x + b.x) / 2, heightY, (a.z + b.z) / 2);
    seg.rotation.y = -Math.atan2(dz, dx);
    group.add(seg);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(widthMm / 2, widthMm / 2, thick, 14), mat);
    cap.position.set(a.x, heightY, a.z);
    group.add(cap);
  }
  const last = points[points.length - 1];
  if (last) {
    const lw = boardToWorld(last.x, last.y, widthBoard, heightBoard);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(widthMm / 2, widthMm / 2, thick, 14), mat);
    cap.position.set(lw.x, heightY, lw.z);
    group.add(cap);
  }

  return group;
}

export const PcbStudioCanvas = React.forwardRef<PcbStudioHandle, PcbStudioCanvasProps>(
  (
    {
      board,
      tool,
      activeLayer,
      snapMm,
      armedPart,
      selectedId,
      layers,
      simActive = false,
      simLedStates,
      simBuzzerStates,
      drcIssues = [],
      highlightedTraceIds,
      highlightedViaIds,
      probes = [],
      onProbeClick,
      onButtonPressChange,
      onSwitchToggle,
      onPotSelect,
      onPotWiperChange,
      onSelect,
      onBoardChange,
      onPartPlaced,
      onCursorMove,
      onBoardClick,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);

    const boardGroupRef = useRef<THREE.Group | null>(null);
    const partsGroupRef = useRef<THREE.Group | null>(null);
    const tracesGroupRef = useRef<THREE.Group | null>(null);
    const padsGroupRef = useRef<THREE.Group | null>(null);
    const drcGroupRef = useRef<THREE.Group | null>(null);
    const ghostGroupRef = useRef<THREE.Group | null>(null);
    const draftLineRef = useRef<THREE.Line | null>(null);
    const selRingRef = useRef<THREE.LineLoop | null>(null);
    const padRingRef = useRef<THREE.Mesh | null>(null);

    const compMeshMapRef = useRef<Map<string, THREE.Group>>(new Map());
    const cameraAnimRef = useRef<{
      pos: THREE.Vector3;
      target: THREE.Vector3;
      active: boolean;
    }>({ pos: new THREE.Vector3(), target: new THREE.Vector3(), active: false });

    const probeLayerRef = useRef<HTMLDivElement | null>(null);
    const probeDomMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
    const probesRef = useRef<ProbePin[]>(probes);
    probesRef.current = probes;

    // Latest props stored in refs so pointer handlers stay silky smooth without re-binding listeners
    const stateRef = useRef({
      board,
      tool,
      activeLayer,
      snapMm,
      armedPart,
      selectedId,
      layers,
      simActive,
      onProbeClick,
      onButtonPressChange,
      onSwitchToggle,
      onPotSelect,
      onPotWiperChange,
      onSelect,
      onBoardChange,
      onPartPlaced,
      onCursorMove,
      onBoardClick,
    });
    stateRef.current = {
      board,
      tool,
      activeLayer,
      snapMm,
      armedPart,
      selectedId,
      layers,
      simActive,
      onProbeClick,
      onButtonPressChange,
      onSwitchToggle,
      onPotSelect,
      onPotWiperChange,
      onSelect,
      onBoardChange,
      onPartPlaced,
      onCursorMove,
      onBoardClick,
    };

    const pressedButtonRef = useRef<string | null>(null);
    const boardClickDownRef = useRef<{ x: number; y: number } | null>(null);

    const dragRef = useRef<{
      id: string;
      offsetX: number;
      offsetZ: number;
      moved: boolean;
      startBoardX: number;
      startBoardY: number;
      currBoardX: number;
      currBoardY: number;
    } | null>(null);

    const draftTraceRef = useRef<TracePoint[]>([]);
    const cursorWorldRef = useRef<THREE.Vector3>(new THREE.Vector3());
    const lastCursorEmitRef = useRef<number>(0);

    useImperativeHandle(ref, () => ({
      setCameraPreset: (preset) => {
        const w = stateRef.current.board.board.widthMm;
        const h = stateRef.current.board.board.heightMm;
        const maxD = Math.max(w, h);
        if (preset === "top") {
          cameraAnimRef.current = {
            pos: new THREE.Vector3(0, maxD * 1.45, 0.01),
            target: new THREE.Vector3(0, 0, 0),
            active: true,
          };
        } else if (preset === "bottom") {
          cameraAnimRef.current = {
            pos: new THREE.Vector3(0, -maxD * 1.45, 0.01),
            target: new THREE.Vector3(0, -BOARD_THICKNESS, 0),
            active: true,
          };
        } else {
          cameraAnimRef.current = {
            pos: new THREE.Vector3(maxD * 0.48, maxD * 0.85, maxD * 0.92),
            target: new THREE.Vector3(0, 0, 0),
            active: true,
          };
        }
      },
      capturePng: () => {
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        if (!renderer || !scene || !camera) return null;
        // Render right before reading pixels so preserveDrawingBuffer stays false for fast GPU perf
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL("image/png");
      },
    }));

    // Initialize Three.js scene once
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xf2f4f7);
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(
        38,
        Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
        0.5,
        1200
      );
      camera.position.set(34, 66, 72);
      cameraRef.current = camera;

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(host.clientWidth, host.clientHeight);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      host.appendChild(renderer.domElement);
      rendererRef.current = renderer;

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 16;
      controls.maxDistance = 320;
      controls.rotateSpeed = 0.72;
      controls.zoomSpeed = 0.95;
      controls.panSpeed = 0.85;
      controls.target.set(0, 0, 0);
      controls.addEventListener("start", () => {
        cameraAnimRef.current.active = false;
      });
      controlsRef.current = controls;

      // Bright neutral studio lighting
      const hemi = new THREE.HemisphereLight(0xffffff, 0xdbe2ea, 1.25);
      hemi.position.set(0, 80, 0);
      scene.add(hemi);

      const key = new THREE.DirectionalLight(0xffffff, 1.65);
      key.position.set(55, 110, 65);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.near = 20;
      key.shadow.camera.far = 260;
      const d = 75;
      key.shadow.camera.left = -d;
      key.shadow.camera.right = d;
      key.shadow.camera.top = d;
      key.shadow.camera.bottom = -d;
      key.shadow.bias = -0.0005;
      scene.add(key);

      const fill = new THREE.DirectionalLight(0xeef2ff, 0.55);
      fill.position.set(-70, 50, -55);
      scene.add(fill);

      const underLight = new THREE.DirectionalLight(0xffffff, 0.9);
      underLight.position.set(15, -90, 25);
      scene.add(underLight);

      // Subtle drafting floor grid below board
      const grid = new THREE.GridHelper(240, 48, 0xd5dbe3, 0xe4e8ee);
      grid.position.y = -4.0;
      scene.add(grid);

      const shadowFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(320, 320),
        new THREE.ShadowMaterial({ opacity: 0.1 })
      );
      shadowFloor.rotation.x = -Math.PI / 2;
      shadowFloor.position.y = -4.02;
      shadowFloor.receiveShadow = true;
      scene.add(shadowFloor);

      // Groups
      const boardGroup = new THREE.Group();
      const padsGroup = new THREE.Group();
      const tracesGroup = new THREE.Group();
      const partsGroup = new THREE.Group();
      const drcGroup = new THREE.Group();
      const ghostGroup = new THREE.Group();
      ghostGroup.visible = false;
      scene.add(boardGroup, padsGroup, tracesGroup, partsGroup, drcGroup, ghostGroup);

      boardGroupRef.current = boardGroup;
      padsGroupRef.current = padsGroup;
      tracesGroupRef.current = tracesGroup;
      partsGroupRef.current = partsGroup;
      drcGroupRef.current = drcGroup;
      ghostGroupRef.current = ghostGroup;

      // Pad magnetic snap ring
      const padRing = new THREE.Mesh(
        new THREE.RingGeometry(1.1, 1.5, 24),
        new THREE.MeshBasicMaterial({ color: 0x1d4ed8, side: THREE.DoubleSide })
      );
      padRing.rotation.x = -Math.PI / 2;
      padRing.position.y = 0.08;
      padRing.visible = false;
      scene.add(padRing);
      padRingRef.current = padRing;

      // Selection bounding loop
      const selGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-1, 0.1, -1),
        new THREE.Vector3(1, 0.1, -1),
        new THREE.Vector3(1, 0.1, 1),
        new THREE.Vector3(-1, 0.1, 1),
      ]);
      const selRing = new THREE.LineLoop(
        selGeom,
        new THREE.LineBasicMaterial({ color: 0x1d4ed8 })
      );
      selRing.visible = false;
      scene.add(selRing);
      selRingRef.current = selRing;

      // Draft trace preview line
      const draftLine = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0xc2410c })
      );
      draftLine.visible = false;
      scene.add(draftLine);
      draftLineRef.current = draftLine;

      // Raycasting helpers
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const boardPlaneTop = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const boardPlaneBottom = new THREE.Plane(new THREE.Vector3(0, 1, 0), BOARD_THICKNESS);

      const getBoardPlaneHit = (clientX: number, clientY: number): THREE.Vector3 | null => {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hit = new THREE.Vector3();
        const activePlane = camera.position.y < -0.5 ? boardPlaneBottom : boardPlaneTop;
        return raycaster.ray.intersectPlane(activePlane, hit);
      };

      const findNearestPadInfo = (
        bx: number,
        by: number,
        maxMm = 2.0
      ): { compId: string; padId: string; pt: TracePoint } | null => {
        const b = stateRef.current.board;
        let best: { compId: string; padId: string; pt: TracePoint } | null = null;
        let bestD = maxMm;
        for (const comp of b.components) {
          for (const pad of comp.footprint.pads) {
            const wp = getWorldPadPosition(comp, pad);
            const d = Math.hypot(bx - wp.x, by - wp.y);
            if (d < bestD) {
              bestD = d;
              best = {
                compId: comp.id,
                padId: pad.id,
                pt: { x: Number(wp.x.toFixed(2)), y: Number(wp.y.toFixed(2)) },
              };
            }
          }
        }
        return best;
      };

      const findNearestPad = (bx: number, by: number, maxMm = 2.0): TracePoint | null => {
        return findNearestPadInfo(bx, by, maxMm)?.pt ?? null;
      };

      const pickComponentId = (clientX: number, clientY: number): string | null => {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(partsGroup.children, true);
        if (hits.length === 0) return null;
        let node: THREE.Object3D | null = hits[0].object;
        while (node) {
          if (typeof node.userData.compId === "string") {
            return node.userData.compId;
          }
          node = node.parent;
        }
        return null;
      };

      const pickTraceId = (clientX: number, clientY: number): string | null => {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(tracesGroup.children, true);
        if (hits.length === 0) return null;
        let node: THREE.Object3D | null = hits[0].object;
        while (node) {
          if (typeof node.userData.traceId === "string") {
            return node.userData.traceId;
          }
          node = node.parent;
        }
        return null;
      };

      /** Snaps a point to the nearest exact 0/45/90-degree ray from anchor. */
      const snapTraceAngle = (anchor: TracePoint, target: TracePoint): TracePoint => {
        const dx = target.x - anchor.x;
        const dy = target.y - anchor.y;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (Math.hypot(dx, dy) < 0.05) return target;
        const octant = ((Math.round((Math.atan2(dy, dx) * 4) / Math.PI) % 8) + 8) % 8;
        if (octant === 0 || octant === 4) {
          return { x: Number(target.x.toFixed(2)), y: anchor.y };
        }
        if (octant === 2 || octant === 6) {
          return { x: anchor.x, y: Number(target.y.toFixed(2)) };
        }
        const d = Number(((absX + absY) / 2).toFixed(2));
        return {
          x: Number((anchor.x + Math.sign(dx) * d).toFixed(2)),
          y: Number((anchor.y + Math.sign(dy) * d).toFixed(2)),
        };
      };

      /** Connects anchor to target (e.g. a pad) using a straight 90-degree leg + clean 45-degree leg. */
      const route45Elbow = (anchor: TracePoint, target: TracePoint): TracePoint[] => {
        const dx = target.x - anchor.x;
        const dy = target.y - anchor.y;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX < 0.08 || absY < 0.08 || Math.abs(absX - absY) < 0.08) {
          return [target];
        }
        if (absX > absY) {
          const elbow: TracePoint = {
            x: Number((anchor.x + Math.sign(dx) * (absX - absY)).toFixed(2)),
            y: anchor.y,
          };
          return [elbow, target];
        }
        const elbow: TracePoint = {
          x: anchor.x,
          y: Number((anchor.y + Math.sign(dy) * (absY - absX)).toFixed(2)),
        };
        return [elbow, target];
      };

      const updateDraftLine = (previewTail: TracePoint[]) => {
        const line = draftLineRef.current;
        if (!line) return;
        const pts = draftTraceRef.current;
        if (pts.length === 0) {
          line.visible = false;
          return;
        }
        const { widthMm, heightMm } = stateRef.current.board.board;
        const y = stateRef.current.activeLayer === "top" ? 0.08 : -BOARD_THICKNESS - 0.08;
        const vecs = [...pts, ...previewTail].map((p) => {
          const w = boardToWorld(p.x, p.y, widthMm, heightMm);
          return new THREE.Vector3(w.x, y, w.z);
        });
        line.geometry.dispose();
        line.geometry = new THREE.BufferGeometry().setFromPoints(vecs);
        (line.material as THREE.LineBasicMaterial).color.set(
          stateRef.current.activeLayer === "top" ? 0xc2410c : 0x1d4ed8
        );
        line.visible = true;
      };

      const applySnap = (val: number, shiftHeld: boolean): number => {
        const step = shiftHeld ? 0 : stateRef.current.snapMm;
        return step > 0 ? snapToGrid(val, step) : Number(val.toFixed(2));
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const s = stateRef.current;

        // Simulation Mode: lock all board editing; only allow probes, camera orbit, and live hardware controls
        if (s.simActive) {
          if (s.tool === "probe") {
            const hitProbe = getBoardPlaneHit(e.clientX, e.clientY);
            if (!hitProbe) return;
            const bpProbe = worldToBoard(
              hitProbe.x,
              hitProbe.z,
              s.board.board.widthMm,
              s.board.board.heightMm
            );
            const padInfo = findNearestPadInfo(bpProbe.x, bpProbe.y, 2.5);
            if (padInfo) {
              s.onProbeClick?.({
                kind: "pad",
                id: `${padInfo.compId}:${padInfo.padId}`,
                x: padInfo.pt.x,
                y: padInfo.pt.y,
              });
              return;
            }
            const nearVia = s.board.vias.find(
              (v) => Math.hypot(bpProbe.x - v.x, bpProbe.y - v.y) <= v.outerDiameterMm + 1.2
            );
            if (nearVia) {
              s.onProbeClick?.({ kind: "via", id: nearVia.id, x: nearVia.x, y: nearVia.y });
              return;
            }
            const trId = pickTraceId(e.clientX, e.clientY);
            if (trId) {
              s.onProbeClick?.({ kind: "trace", id: trId, x: bpProbe.x, y: bpProbe.y });
            }
            return;
          }

          const compId = pickComponentId(e.clientX, e.clientY);
          if (compId) {
            const comp = s.board.components.find((c) => c.id === compId);
            if (comp?.catalogSlug === "push_button") {
              controls.enabled = false;
              pressedButtonRef.current = compId;
              const meshGroup = compMeshMapRef.current.get(compId);
              if (meshGroup) meshGroup.position.y = -0.45;
              renderer.domElement.style.cursor = "grabbing";
              s.onButtonPressChange?.(compId, true);
              return;
            }
            if (comp?.catalogSlug === "switch_toggle") {
              s.onSwitchToggle?.(compId);
              return;
            }
            if (comp?.catalogSlug === "potentiometer") {
              s.onPotSelect?.(compId);
              return;
            }
          }
          // Empty space or non-interactive part: let OrbitControls orbit/zoom/pan freely
          return;
        }

        const hit = getBoardPlaneHit(e.clientX, e.clientY);
        if (!hit) return;

        const bp = worldToBoard(hit.x, hit.z, s.board.board.widthMm, s.board.board.heightMm);
        const snapped = {
          x: applySnap(bp.x, e.shiftKey),
          y: applySnap(bp.y, e.shiftKey),
        };

        // Place armed 3D component
        if (s.armedPart) {
          const part = s.armedPart;
          const refName = nextRefDesignator(s.board.components, part.refPrefix);
          const newComp: BoardComponent = {
            id: makeId("cmp"),
            catalogSlug: part.slug,
            ref: refName,
            value: part.defaultValue,
            x: snapped.x,
            y: snapped.y,
            rotation: 0,
            side: "top",
            props:
              part.slug === "led"
                ? { ledColor: "#dc2626", lit: true }
                : part.slug === "push_button"
                  ? { pressed: false }
                  : part.slug === "switch_toggle"
                    ? { position: "A", closed: true }
                    : part.slug === "potentiometer"
                      ? { wiper: 50 }
                      : undefined,
            footprint: part.footprint,
          };
          s.onBoardChange({ ...s.board, components: [...s.board.components, newComp] }, true);
          s.onSelect({ kind: "component", id: newComp.id });
          s.onPartPlaced();
          return;
        }

        if (s.tool === "via") {
          const via = {
            id: makeId("via"),
            x: snapped.x,
            y: snapped.y,
            outerDiameterMm: 1.6,
            drillDiameterMm: 0.8,
            net: `NET_${s.board.vias.length + 1}`,
          };
          s.onBoardChange({ ...s.board, vias: [...s.board.vias, via] }, true);
          s.onSelect({ kind: "via", id: via.id });
          return;
        }

        if (s.tool === "trace") {
          const padHit = findNearestPad(bp.x, bp.y, 2.2);
          if (draftTraceRef.current.length === 0) {
            const startPt = padHit ?? snapped;
            draftTraceRef.current = [startPt];
            updateDraftLine([]);
          } else {
            const last = draftTraceRef.current[draftTraceRef.current.length - 1];
            const segmentPts: TracePoint[] = padHit
              ? e.shiftKey
                ? [padHit]
                : route45Elbow(last, padHit)
              : [e.shiftKey ? snapped : snapTraceAngle(last, snapped)];
            const endPt = segmentPts[segmentPts.length - 1];
            if (Math.hypot(endPt.x - last.x, endPt.y - last.y) < 0.1) return;
            const nextPts = [...draftTraceRef.current, ...segmentPts];
            if (padHit) {
              s.onBoardChange(
                {
                  ...s.board,
                  traces: [
                    ...s.board.traces,
                    {
                      id: makeId("tr"),
                      net: `NET_${s.board.traces.length + 1}`,
                      layer: s.activeLayer,
                      widthMm: 0.65,
                      points: nextPts,
                    },
                  ],
                },
                true
              );
              draftTraceRef.current = [];
              updateDraftLine([]);
            } else {
              draftTraceRef.current = nextPts;
              updateDraftLine([]);
            }
          }
          return;
        }

        if (s.tool === "probe") {
          const padInfo = findNearestPadInfo(bp.x, bp.y, 2.5);
          if (padInfo) {
            s.onProbeClick?.({
              kind: "pad",
              id: `${padInfo.compId}:${padInfo.padId}`,
              x: padInfo.pt.x,
              y: padInfo.pt.y,
            });
            return;
          }
          const nearVia = s.board.vias.find(
            (v) => Math.hypot(bp.x - v.x, bp.y - v.y) <= v.outerDiameterMm + 1.2
          );
          if (nearVia) {
            s.onProbeClick?.({ kind: "via", id: nearVia.id, x: nearVia.x, y: nearVia.y });
            return;
          }
          const trId = pickTraceId(e.clientX, e.clientY);
          if (trId) {
            s.onProbeClick?.({ kind: "trace", id: trId, x: bp.x, y: bp.y });
          }
          return;
        }

        if (s.tool === "delete") {
          const compId = pickComponentId(e.clientX, e.clientY);
          if (compId) {
            s.onBoardChange(
              { ...s.board, components: s.board.components.filter((c) => c.id !== compId) },
              true
            );
            s.onSelect(null);
            return;
          }
          const nearVia = s.board.vias.find(
            (v) => Math.hypot(bp.x - v.x, bp.y - v.y) <= v.outerDiameterMm + 0.8
          );
          if (nearVia) {
            s.onBoardChange(
              { ...s.board, vias: s.board.vias.filter((v) => v.id !== nearVia.id) },
              true
            );
            s.onSelect(null);
            return;
          }
          const trId = pickTraceId(e.clientX, e.clientY);
          if (trId) {
            s.onBoardChange(
              { ...s.board, traces: s.board.traces.filter((t) => t.id !== trId) },
              true
            );
            s.onSelect(null);
          }
          return;
        }

        // Select / silky-smooth direct drag on 3D component
        const compId = pickComponentId(e.clientX, e.clientY);
        if (compId) {
          const comp = s.board.components.find((c) => c.id === compId);
          if (!comp) return;
          s.onSelect({ kind: "component", id: compId });
          controls.enabled = false;
          const compWorld = boardToWorld(
            comp.x,
            comp.y,
            s.board.board.widthMm,
            s.board.board.heightMm
          );
          dragRef.current = {
            id: compId,
            offsetX: compWorld.x - hit.x,
            offsetZ: compWorld.z - hit.z,
            moved: false,
            startBoardX: comp.x,
            startBoardY: comp.y,
            currBoardX: comp.x,
            currBoardY: comp.y,
          };
          renderer.domElement.style.cursor = "grabbing";
          return;
        }

        const trId = pickTraceId(e.clientX, e.clientY);
        if (trId) {
          s.onSelect({ kind: "trace", id: trId });
          return;
        }

        s.onSelect(null);
        if (
          s.tool === "select" &&
          !s.armedPart &&
          bp.x >= 0 &&
          bp.x <= s.board.board.widthMm &&
          bp.y >= 0 &&
          bp.y <= s.board.board.heightMm
        ) {
          boardClickDownRef.current = { x: e.clientX, y: e.clientY };
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const s = stateRef.current;
        const hit = getBoardPlaneHit(e.clientX, e.clientY);
        if (!hit) return;
        cursorWorldRef.current.copy(hit);

        const bp = worldToBoard(hit.x, hit.z, s.board.board.widthMm, s.board.board.heightMm);
        const padHit = s.tool === "trace" ? findNearestPad(bp.x, bp.y, 2.2) : null;
        const snapped = padHit ?? {
          x: applySnap(bp.x, e.shiftKey),
          y: applySnap(bp.y, e.shiftKey),
        };
        const nowTs = performance.now();
        if (nowTs - lastCursorEmitRef.current > 65) {
          lastCursorEmitRef.current = nowTs;
          s.onCursorMove(snapped);
        }

        // Update pad magnetic ring
        if (padRingRef.current) {
          if (padHit) {
            const pw = boardToWorld(padHit.x, padHit.y, s.board.board.widthMm, s.board.board.heightMm);
            padRingRef.current.position.set(pw.x, 0.08, pw.z);
            padRingRef.current.visible = true;
          } else {
            padRingRef.current.visible = false;
          }
        }

        // Real 3D ghost glides smoothly across PCB when placing a new part
        if (ghostGroupRef.current && s.armedPart) {
          const gw = boardToWorld(snapped.x, snapped.y, s.board.board.widthMm, s.board.board.heightMm);
          ghostGroupRef.current.position.set(gw.x, 0, gw.z);
        }

        // Direct Three.js transform drag (ZERO React re-renders while dragging!)
        if (dragRef.current) {
          const drag = dragRef.current;
          const targetWorldX = hit.x + drag.offsetX;
          const targetWorldZ = hit.z + drag.offsetZ;
          const targetBoard = worldToBoard(
            targetWorldX,
            targetWorldZ,
            s.board.board.widthMm,
            s.board.board.heightMm
          );
          const nx = applySnap(targetBoard.x, e.shiftKey);
          const ny = applySnap(targetBoard.y, e.shiftKey);
          if (Math.abs(nx - drag.currBoardX) > 0.005 || Math.abs(ny - drag.currBoardY) > 0.005) {
            drag.moved = true;
            drag.currBoardX = nx;
            drag.currBoardY = ny;
            const nw = boardToWorld(nx, ny, s.board.board.widthMm, s.board.board.heightMm);
            const meshGroup = compMeshMapRef.current.get(drag.id);
            if (meshGroup) {
              meshGroup.position.set(nw.x, 0, nw.z);
            }
            if (selRingRef.current && selRingRef.current.visible) {
              selRingRef.current.position.set(nw.x, 0, nw.z);
            }
          }
          return;
        }

        if (draftTraceRef.current.length > 0) {
          const last = draftTraceRef.current[draftTraceRef.current.length - 1];
          const previewTail: TracePoint[] = padHit
            ? e.shiftKey
              ? [padHit]
              : route45Elbow(last, padHit)
            : [e.shiftKey ? snapped : snapTraceAngle(last, snapped)];
          updateDraftLine(previewTail);
        }

        // Hover pointer feedback on interactive controls during Simulation Mode
        if (s.simActive && s.tool !== "probe" && !pressedButtonRef.current && e.buttons === 0) {
          const hoverId = pickComponentId(e.clientX, e.clientY);
          const hoverComp = hoverId
            ? s.board.components.find((c) => c.id === hoverId)
            : undefined;
          const isInteractive =
            hoverComp?.catalogSlug === "push_button" ||
            hoverComp?.catalogSlug === "switch_toggle" ||
            hoverComp?.catalogSlug === "potentiometer";
          renderer.domElement.style.cursor = isInteractive ? "pointer" : "default";
        }
      };

      const releaseHeldButton = () => {
        if (!pressedButtonRef.current) return;
        const btnId = pressedButtonRef.current;
        pressedButtonRef.current = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = "default";
        const meshGroup = compMeshMapRef.current.get(btnId);
        if (meshGroup) meshGroup.position.y = 0;
        stateRef.current.onButtonPressChange?.(btnId, false);
      };

      const onPointerUp = (e: PointerEvent) => {
        if (pressedButtonRef.current) {
          boardClickDownRef.current = null;
          releaseHeldButton();
          return;
        }
        if (boardClickDownRef.current) {
          const down = boardClickDownRef.current;
          boardClickDownRef.current = null;
          if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
            stateRef.current.onBoardClick?.();
          }
        }
        if (!dragRef.current) return;
        const drag = dragRef.current;
        dragRef.current = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = "default";

        if (drag.moved) {
          const s = stateRef.current;
          s.onBoardChange(
            {
              ...s.board,
              components: s.board.components.map((c) =>
                c.id === drag.id ? { ...c, x: drag.currBoardX, y: drag.currBoardY } : c
              ),
            },
            true
          );
        }
      };

      const onWheel = (e: WheelEvent) => {
        const s = stateRef.current;
        if (!s.simActive || s.tool === "probe") return;
        const compId = pickComponentId(e.clientX, e.clientY);
        if (!compId) return;
        const comp = s.board.components.find((c) => c.id === compId);
        if (comp?.catalogSlug !== "potentiometer") return;

        e.preventDefault();
        e.stopPropagation();
        const currWiper = typeof comp.props?.wiper === "number" ? comp.props.wiper : 50;
        const delta = e.deltaY < 0 ? 5 : -5;
        const nextWiper = Math.max(1, Math.min(99, currWiper + delta));
        if (nextWiper === currWiper) return;
        const meshGroup = compMeshMapRef.current.get(compId);
        if (meshGroup) {
          applyPhysicalControlState(meshGroup, "potentiometer", { ...comp.props, wiper: nextWiper });
        }
        s.onPotWiperChange?.(compId, nextWiper);
      };

      const onDoubleClick = () => {
        const s = stateRef.current;
        if (s.simActive) return;
        if (s.tool === "trace" && draftTraceRef.current.length >= 2) {
          s.onBoardChange(
            {
              ...s.board,
              traces: [
                ...s.board.traces,
                {
                  id: makeId("tr"),
                  net: `NET_${s.board.traces.length + 1}`,
                  layer: s.activeLayer,
                  widthMm: 0.65,
                  points: draftTraceRef.current,
                },
              ],
            },
            true
          );
          draftTraceRef.current = [];
          if (draftLineRef.current) draftLineRef.current.visible = false;
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          draftTraceRef.current = [];
          if (draftLineRef.current) draftLineRef.current.visible = false;
          if (stateRef.current.armedPart) stateRef.current.onPartPlaced();
        }
      };

      const onResize = () => {
        if (!host) return;
        const w = Math.max(1, host.clientWidth);
        const h = Math.max(1, host.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };

      const ro = new ResizeObserver(onResize);
      ro.observe(host);

      renderer.domElement.addEventListener("pointerdown", onPointerDown);
      renderer.domElement.addEventListener("wheel", onWheel, { passive: false, capture: true });
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", releaseHeldButton);
      window.addEventListener("blur", releaseHeldButton);
      renderer.domElement.addEventListener("dblclick", onDoubleClick);
      window.addEventListener("keydown", onKeyDown);

      let rafId = 0;
      const animate = () => {
        rafId = requestAnimationFrame(animate);
        if (cameraAnimRef.current.active) {
          camera.position.lerp(cameraAnimRef.current.pos, 0.14);
          controls.target.lerp(cameraAnimRef.current.target, 0.14);
          if (
            camera.position.distanceTo(cameraAnimRef.current.pos) < 0.15 &&
            controls.target.distanceTo(cameraAnimRef.current.target) < 0.1
          ) {
            cameraAnimRef.current.active = false;
          }
        }
        controls.update();
        const showFloor = camera.position.y >= -1.0;
        grid.visible = showFloor;
        shadowFloor.visible = showFloor;
        renderer.render(scene, camera);

        // Project pinned voltage probe badges directly in DOM for 60fps zero-re-render sync
        const activeProbes = probesRef.current;
        if (probeLayerRef.current && activeProbes.length > 0) {
          const { widthMm, heightMm } = stateRef.current.board.board;
          const cw = renderer.domElement.clientWidth;
          const ch = renderer.domElement.clientHeight;
          const tmp = new THREE.Vector3();
          for (const pr of activeProbes) {
            const el = probeDomMapRef.current.get(pr.id);
            if (!el) continue;
            const w = boardToWorld(pr.x, pr.y, widthMm, heightMm);
            tmp.set(w.x, 1.4, w.z).project(camera);
            if (tmp.z > 1) {
              el.style.display = "none";
            } else {
              const sx = (tmp.x * 0.5 + 0.5) * cw;
              const sy = (-tmp.y * 0.5 + 0.5) * ch;
              el.style.display = "flex";
              el.style.transform = `translate(-50%, -100%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
            }
          }
        }
      };
      animate();

      return () => {
        cancelAnimationFrame(rafId);
        ro.disconnect();
        renderer.domElement.removeEventListener("pointerdown", onPointerDown);
        renderer.domElement.removeEventListener("wheel", onWheel, { capture: true });
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", releaseHeldButton);
        window.removeEventListener("blur", releaseHeldButton);
        renderer.domElement.removeEventListener("dblclick", onDoubleClick);
        window.removeEventListener("keydown", onKeyDown);
        disposeObjectTree(boardGroup, true);
        disposeObjectTree(padsGroup, true);
        disposeObjectTree(tracesGroup, true);
        disposeObjectTree(partsGroup, false);
        disposeObjectTree(drcGroup, true);
        disposeObjectTree(ghostGroup, false);
        controls.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === host) {
          host.removeChild(renderer.domElement);
        }
      };
    }, []);

    // Rebuild PCB board, silkscreen, pads, traces, and vias when board or layers change
    useEffect(() => {
      const boardGroup = boardGroupRef.current;
      const padsGroup = padsGroupRef.current;
      const tracesGroup = tracesGroupRef.current;
      if (!boardGroup || !padsGroup || !tracesGroup) return;

      disposeObjectTree(boardGroup, true);
      disposeObjectTree(padsGroup, true);
      disposeObjectTree(tracesGroup, true);
      boardGroup.clear();
      padsGroup.clear();
      tracesGroup.clear();

      const { widthMm, heightMm } = board.board;

      // Realistic 1.6 mm FR-4 substrate with customizable solder mask color
      const maskColor = new THREE.Color(board.board.solderMaskColor || "#165a3d");
      const lightMask = isLightColor(board.board.solderMaskColor || "#165a3d");
      const pcbMat = new THREE.MeshStandardMaterial({
        color: maskColor,
        roughness: lightMask ? 0.55 : 0.72,
        metalness: 0.04,
      });
      const pcbMesh = new THREE.Mesh(
        new THREE.BoxGeometry(widthMm, BOARD_THICKNESS, heightMm),
        pcbMat
      );
      pcbMesh.position.y = -BOARD_THICKNESS / 2;
      pcbMesh.receiveShadow = true;
      pcbMesh.castShadow = true;
      boardGroup.add(pcbMesh);

      // Subtle beveled outline border
      const edgeLine = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(widthMm + 0.06, BOARD_THICKNESS + 0.04, heightMm + 0.06)),
        new THREE.LineBasicMaterial({ color: maskColor.clone().multiplyScalar(0.7) })
      );
      edgeLine.position.y = -BOARD_THICKNESS / 2;
      boardGroup.add(edgeLine);

      // Corner mounting holes
      const holeRingMat = new THREE.MeshStandardMaterial({
        color: 0xdfb251,
        metalness: 0.85,
        roughness: 0.25,
      });
      const holeDarkMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
      const padInset = 3.2;
      for (const hx of [-widthMm / 2 + padInset, widthMm / 2 - padInset]) {
        for (const hz of [-heightMm / 2 + padInset, heightMm / 2 - padInset]) {
          const ring = new THREE.Mesh(
            new THREE.CylinderGeometry(2.1, 2.1, BOARD_THICKNESS + 0.08, 20),
            holeRingMat
          );
          ring.position.set(hx, -BOARD_THICKNESS / 2, hz);
          boardGroup.add(ring);

          const hole = new THREE.Mesh(
            new THREE.CylinderGeometry(1.3, 1.3, BOARD_THICKNESS + 0.14, 20),
            holeDarkMat
          );
          hole.position.set(hx, -BOARD_THICKNESS / 2, hz);
          boardGroup.add(hole);
        }
      }

      // Silkscreen layer texture on top surface
      if (layers.silkscreen) {
        const tex = createSilkscreenTexture(board);
        const silkPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(widthMm, heightMm),
          new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
        );
        silkPlane.rotation.x = -Math.PI / 2;
        silkPlane.position.y = 0.025;
        boardGroup.add(silkPlane);
      }

      // Gold ENIG pads + drill holes
      for (const comp of board.components) {
        for (const pad of comp.footprint.pads) {
          const wp = getWorldPadPosition(comp, pad);
          const world = boardToWorld(wp.x, wp.y, widthMm, heightMm);
          const padH = BOARD_THICKNESS + 0.07;

          const padMesh =
            pad.shape === "rect"
              ? new THREE.Mesh(
                  new THREE.BoxGeometry(pad.width, padH, pad.height),
                  holeRingMat
                )
              : new THREE.Mesh(
                  new THREE.CylinderGeometry(pad.width / 2, pad.width / 2, padH, 16),
                  holeRingMat
                );
          padMesh.position.set(world.x, -BOARD_THICKNESS / 2, world.z);
          if (pad.shape === "rect") {
            padMesh.rotation.y = (-comp.rotation * Math.PI) / 180;
          }
          padsGroup.add(padMesh);

          if (pad.drill > 0) {
            const drill = new THREE.Mesh(
              new THREE.CylinderGeometry(pad.drill / 2, pad.drill / 2, padH + 0.06, 12),
              holeDarkMat
            );
            drill.position.set(world.x, -BOARD_THICKNESS / 2, world.z);
            padsGroup.add(drill);
          }
        }
      }

      // Copper traces (supports net highlighting across Top & Bottom layers!)
      const netHighlightHex = lightMask ? 0x7c3aed : 0xfacc15;
      const hasNetHighlight =
        (highlightedTraceIds && highlightedTraceIds.size > 0) ||
        (highlightedViaIds && highlightedViaIds.size > 0);
      for (const tr of board.traces) {
        if (tr.layer === "top" && !layers.topCopper) continue;
        if (tr.layer === "bottom" && !layers.bottomCopper) continue;
        const isSel = selectedId?.kind === "trace" && selectedId.id === tr.id;
        const isNetLit = Boolean(highlightedTraceIds?.has(tr.id));
        const isNetDimmed = Boolean(hasNetHighlight && !isNetLit && !isSel);
        const ribbon = buildTraceRibbon(
          tr.points,
          tr.widthMm,
          tr.layer === "top" ? 0.04 : -BOARD_THICKNESS - 0.04,
          widthMm,
          heightMm,
          tr.layer === "top" ? 0xd95f20 : 0x2563eb,
          isSel,
          isNetLit,
          isNetDimmed,
          netHighlightHex
        );
        ribbon.userData.traceId = tr.id;
        tracesGroup.add(ribbon);
      }

      // Plated vias
      for (const v of board.vias) {
        const vw = boardToWorld(v.x, v.y, widthMm, heightMm);
        const isViaLit = Boolean(highlightedViaIds?.has(v.id));
        const viaMat = isViaLit
          ? new THREE.MeshStandardMaterial({
              color: netHighlightHex,
              emissive: netHighlightHex,
              emissiveIntensity: 0.55,
              metalness: 0.5,
              roughness: 0.2,
            })
          : holeRingMat;
        const viaRing = new THREE.Mesh(
          new THREE.CylinderGeometry(v.outerDiameterMm / 2, v.outerDiameterMm / 2, BOARD_THICKNESS + 0.12, 16),
          viaMat
        );
        viaRing.position.set(vw.x, -BOARD_THICKNESS / 2, vw.z);
        padsGroup.add(viaRing);

        const viaHole = new THREE.Mesh(
          new THREE.CylinderGeometry(v.drillDiameterMm / 2, v.drillDiameterMm / 2, BOARD_THICKNESS + 0.18, 12),
          holeDarkMat
        );
        viaHole.position.set(vw.x, -BOARD_THICKNESS / 2, vw.z);
        padsGroup.add(viaHole);
      }
    }, [board, layers, selectedId, highlightedTraceIds, highlightedViaIds]);

    // Render crisp 3D DRC error/warning marker rings on exact problem coordinates
    useEffect(() => {
      const drcGroup = drcGroupRef.current;
      if (!drcGroup) return;
      disposeObjectTree(drcGroup, true);
      drcGroup.clear();
      if (!drcIssues || drcIssues.length === 0) return;

      const { widthMm, heightMm } = board.board;
      for (const issue of drcIssues) {
        const pos = boardToWorld(issue.x, issue.y, widthMm, heightMm);
        const color = issue.level === "error" ? 0xdc2626 : 0xd97706;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.8, 2.5, 24),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.22, pos.z);
        drcGroup.add(ring);

        const pin = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.18, 5.5, 8),
          new THREE.MeshBasicMaterial({ color, toneMapped: false })
        );
        pin.position.set(pos.x, 2.8, pos.z);
        drcGroup.add(pin);
      }
    }, [drcIssues, board.board.widthMm, board.board.heightMm]);

    // Sync real 3D KiCad STEP components
    useEffect(() => {
      const partsGroup = partsGroupRef.current;
      if (!partsGroup) return;
      partsGroup.visible = layers.components;

      let cancelled = false;
      const activeIds = new Set(board.components.map((c) => c.id));

      // Remove deleted components and dispose their cloned materials
      for (const [id, grp] of compMeshMapRef.current.entries()) {
        if (!activeIds.has(id)) {
          partsGroup.remove(grp);
          disposeObjectTree(grp, false);
          compMeshMapRef.current.delete(id);
        }
      }

      const { widthMm, heightMm } = board.board;

      for (const comp of board.components) {
        const wPos = boardToWorld(comp.x, comp.y, widthMm, heightMm);
        const existing = compMeshMapRef.current.get(comp.id);
        const ledColor = typeof comp.props?.ledColor === "string" ? comp.props.ledColor : "";
        const simBrightness =
          comp.catalogSlug === "buzzer"
            ? simBuzzerStates?.[comp.id]?.isOn
              ? 1
              : 0
            : simLedStates?.[comp.id]?.brightness ?? 0;
        const pressedOffset =
          comp.catalogSlug === "push_button" &&
          (comp.props?.pressed === true || pressedButtonRef.current === comp.id)
            ? -0.45
            : 0;
        const visualKey = `${comp.catalogSlug}|${ledColor}|${simBrightness.toFixed(2)}`;

        if (existing && existing.userData.visualKey === visualKey) {
          existing.position.set(wPos.x, pressedOffset, wPos.z);
          existing.rotation.y = (-comp.rotation * Math.PI) / 180;
          applyPhysicalControlState(existing, comp.catalogSlug, comp.props);
          continue;
        }

        if (existing) {
          partsGroup.remove(existing);
          disposeObjectTree(existing, false);
          compMeshMapRef.current.delete(comp.id);
        }

        void loadComponentTemplate(comp.catalogSlug).then((tpl) => {
          if (cancelled) return;
          const stillThere = stateRef.current.board.components.find((c) => c.id === comp.id);
          if (!stillThere) return;

          const clone = cloneComponentModel(
            tpl,
            comp.catalogSlug,
            stillThere.props,
            simBrightness
          );
          clone.userData.compId = comp.id;
          clone.userData.visualKey = visualKey;
          const pos = boardToWorld(
            stillThere.x,
            stillThere.y,
            stateRef.current.board.board.widthMm,
            stateRef.current.board.board.heightMm
          );
          const initPressOffset =
            stillThere.catalogSlug === "push_button" &&
            (stillThere.props?.pressed === true || pressedButtonRef.current === stillThere.id)
              ? -0.45
              : 0;
          clone.position.set(pos.x, initPressOffset, pos.z);
          clone.rotation.y = (-stillThere.rotation * Math.PI) / 180;

          partsGroup.add(clone);
          compMeshMapRef.current.set(comp.id, clone);
        });
      }

      return () => {
        cancelled = true;
      };
    }, [board.components, board.board.widthMm, board.board.heightMm, layers.components, simLedStates, simBuzzerStates]);

    // Update selection ring (hidden during Simulation Mode so hardware feels live, not selected)
    useEffect(() => {
      const selRing = selRingRef.current;
      if (!selRing) return;
      if (simActive || selectedId?.kind !== "component") {
        selRing.visible = false;
        return;
      }
      const comp = board.components.find((c) => c.id === selectedId.id);
      if (!comp) {
        selRing.visible = false;
        return;
      }
      const hw = comp.footprint.widthMm / 2 + 1.0;
      const hh = comp.footprint.heightMm / 2 + 1.0;
      selRing.geometry.dispose();
      selRing.geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-hw, 0.14, -hh),
        new THREE.Vector3(hw, 0.14, -hh),
        new THREE.Vector3(hw, 0.14, hh),
        new THREE.Vector3(-hw, 0.14, hh),
      ]);
      const pos = boardToWorld(comp.x, comp.y, board.board.widthMm, board.board.heightMm);
      selRing.position.set(pos.x, 0, pos.z);
      selRing.rotation.y = (-comp.rotation * Math.PI) / 180;
      selRing.visible = true;
    }, [selectedId, board, simActive]);

    // Cleanly cancel any pending drag, draft trace, or held button when switching modes
    useEffect(() => {
      if (simActive) {
        dragRef.current = null;
        draftTraceRef.current = [];
        if (draftLineRef.current) draftLineRef.current.visible = false;
        if (controlsRef.current) controlsRef.current.enabled = true;
      } else {
        pressedButtonRef.current = null;
        if (controlsRef.current) controlsRef.current.enabled = true;
        if (rendererRef.current) rendererRef.current.domElement.style.cursor = "default";
      }
    }, [simActive]);

    // Load real 3D ghost preview when placing a new part from the sidebar
    useEffect(() => {
      const ghost = ghostGroupRef.current;
      if (!ghost) return;
      disposeObjectTree(ghost, false);
      ghost.clear();
      if (!armedPart) {
        ghost.visible = false;
        return;
      }
      let cancelled = false;
      void loadComponentTemplate(armedPart.slug).then((tpl) => {
        if (cancelled || !ghostGroupRef.current) return;
        const clone = cloneComponentModel(tpl, armedPart.slug, {
          ledColor: "#dc2626",
          lit: false,
        });
        clone.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) {
              m.transparent = true;
              m.opacity = 0.78;
            }
          } else if (obj.material instanceof THREE.Material) {
            obj.material.transparent = true;
            obj.material.opacity = 0.78;
          }
        });
        ghostGroupRef.current.add(clone);
        ghostGroupRef.current.position.set(cursorWorldRef.current.x, 0, cursorWorldRef.current.z);
        ghostGroupRef.current.visible = true;
      });
      return () => {
        cancelled = true;
      };
    }, [armedPart]);

    // Clear draft trace when leaving trace tool
    useEffect(() => {
      if (tool !== "trace") {
        draftTraceRef.current = [];
        if (draftLineRef.current) draftLineRef.current.visible = false;
      }
    }, [tool]);

    return (
      <div style={{ position: "relative", width: "100%", height: "100%" }}>
        <div
          ref={hostRef}
          style={{
            width: "100%",
            height: "100%",
            cursor:
              armedPart || tool === "trace" || tool === "via" || tool === "probe"
                ? "crosshair"
                : tool === "delete"
                  ? "not-allowed"
                  : "default",
          }}
        />
        <div ref={probeLayerRef} className="probe-overlay-layer">
          {probes.map((pr) => (
            <div
              key={pr.id}
              ref={(el) => {
                if (el) probeDomMapRef.current.set(pr.id, el);
                else probeDomMapRef.current.delete(pr.id);
              }}
              className="probe-badge mono"
            >
              <span className="probe-node">N{pr.node}</span>
              <span className="probe-volts">{pr.volts.toFixed(2)} V</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
);

PcbStudioCanvas.displayName = "PcbStudioCanvas";
