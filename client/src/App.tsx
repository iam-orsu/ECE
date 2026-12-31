import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  CircleDot,
  Cpu,
  Crosshair,
  Download,
  Eraser,
  FileJson,
  Image as ImageIcon,
  MousePointer2,
  Package,
  PanelRight,
  Play,
  Plus,
  Redo2,
  RotateCw,
  Save,
  Search,
  ShieldCheck,
  Square,
  Table2,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Waypoints,
  X,
} from "lucide-react";
import type {
  BoardJson,
  CatalogComponent,
  CopperLayer,
  ProjectDetail,
  ProjectSummary,
  TracePoint,
} from "../../shared/board";
import { api } from "./api";
import { WaveformChart } from "./components/WaveformChart";
import { buildDemoStudioBoard } from "./editor/starterBoards";
import {
  downloadDataUrl,
  exportBoardJson,
  parseImportedBoardJson,
  sanitizeSlug,
} from "./export/boardIO";
import { exportGerberZip } from "./export/gerberExporter";
import { exportBomCsv, exportCplCsv } from "./export/manufacturingCsv";
import { runBoardDrc, type DrcReport } from "./pcb/drcChecker";
import { buildSpiceNetlist } from "./sim/netlistBuilder";
import { soundEngine } from "./sim/soundEngine";
import {
  runBoardSimulation,
  runTransientSimulation,
  type SimulationSummary,
  type TransientResult,
} from "./sim/spiceRunner";
import {
  PcbStudioCanvas,
  type PcbStudioHandle,
  type ProbePin,
  type StudioLayerState,
  type StudioTool,
} from "./three/PcbStudioCanvas";
import { getComponentThumbnail, SHORT_LABELS } from "./three/stepModelLibrary";

export const App: React.FC = () => {
  const studioRef = useRef<PcbStudioHandle | null>(null);

  const [booting, setBooting] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);
  const [catalog, setCatalog] = useState<CatalogComponent[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  const [board, setBoard] = useState<BoardJson | null>(null);
  const boardRef = useRef<BoardJson | null>(null);
  boardRef.current = board;
  const heldButtonIdsRef = useRef<Set<string>>(new Set());
  const [historyState, setHistoryState] = useState<{ items: BoardJson[]; index: number }>({
    items: [],
    index: 0,
  });
  const historyRef = useRef(historyState);
  historyRef.current = historyState;
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const editSeqRef = useRef(0);
  const simRunIdRef = useRef(0);
  const tranRunIdRef = useRef(0);

  const [tool, setTool] = useState<StudioTool>("select");
  const [activeLayer, setActiveLayer] = useState<CopperLayer>("top");
  const [snapMm, setSnapMm] = useState<number>(0);
  const [armedPart, setArmedPart] = useState<CatalogComponent | null>(null);
  const [selected, setSelected] = useState<{
    kind: "component" | "trace" | "via";
    id: string;
  } | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [cursorMm, setCursorMm] = useState<TracePoint>({ x: 0, y: 0 });
  const [layers, setLayers] = useState<StudioLayerState>({
    topCopper: true,
    bottomCopper: true,
    silkscreen: true,
    components: true,
  });

  // Real ngspice WASM simulation state
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState<SimulationSummary | null>(null);
  const [simTab, setSimTab] = useState<"dc" | "wave">("dc");
  const [tranStopMs, setTranStopMs] = useState<number>(20);
  const [tranResult, setTranResult] = useState<TransientResult | null>(null);
  const [tranBusy, setTranBusy] = useState(false);
  const [probes, setProbes] = useState<ProbePin[]>([]);
  const [showNetlist, setShowNetlist] = useState(false);
  const [drcReport, setDrcReport] = useState<DrcReport | null>(null);
  const [soundMuted, setSoundMuted] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [widthDraft, setWidthDraft] = useState("82");
  const [heightDraft, setHeightDraft] = useState("56");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (board) {
      setWidthDraft(String(board.board.widthMm));
      setHeightDraft(String(board.board.heightMm));
    }
  }, [board?.board.widthMm, board?.board.heightMm]);

  useEffect(() => {
    if (!exportOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [exportOpen]);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadBoardIntoEditor = useCallback((proj: ProjectDetail) => {
    simRunIdRef.current++;
    tranRunIdRef.current++;
    editSeqRef.current++;
    heldButtonIdsRef.current = new Set();
    setActiveProject(proj);
    setBoard(proj.boardJson);
    const resetHist = { items: [proj.boardJson], index: 0 };
    historyRef.current = resetHist;
    setHistoryState(resetHist);
    setDirty(false);
    setSelected(null);
    setArmedPart(null);
    setTool("select");
    setSimResult(null);
    setTranResult(null);
    setDrcReport(null);
    setProbes([]);
    setSimBusy(false);
  }, []);

  useEffect(() => {
    let alive = true;
    const boot = async () => {
      try {
        const [catRes, projRes] = await Promise.all([
          api.listComponents(),
          api.listProjects(),
        ]);
        if (!alive) return;

        setCatalog(catRes.components);
        setProjects(projRes.projects);

        if (projRes.projects.length > 0) {
          const first = await api.getProject(projRes.projects[0].id);
          if (!alive) return;
          loadBoardIntoEditor(first.project);
        } else {
          const demoBoard = buildDemoStudioBoard(catRes.components);
          const created = await api.createProject(
            "Dual LED Demo Board",
            "9V + Push Button + Red/Green LEDs (ngspice ready)",
            demoBoard
          );
          if (!alive) return;
          setProjects([created.project]);
          loadBoardIntoEditor(created.project);
        }
      } catch (err) {
        console.error("Boot error:", err);
      } finally {
        if (alive) setBooting(false);
      }
    };
    void boot();
    return () => {
      alive = false;
    };
  }, [loadBoardIntoEditor]);

  useEffect(() => {
    if (catalog.length === 0) return;
    let cancelled = false;
    const loadThumbs = async () => {
      for (const part of catalog) {
        if (cancelled) return;
        try {
          const url = await getComponentThumbnail(part.slug);
          if (cancelled) return;
          setThumbs((prev) => (prev[part.slug] ? prev : { ...prev, [part.slug]: url }));
        } catch {
          // keep placeholder gracefully
        }
      }
    };
    void loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [catalog]);

  useEffect(() => {
    if (selected) setInspectorOpen(true);
  }, [selected]);

  const drcOpenRef = useRef(false);
  drcOpenRef.current = drcReport !== null;

  const handleBoardChange = useCallback((next: BoardJson, recordHistory: boolean) => {
    editSeqRef.current++;
    setBoard(next);
    setDirty(true);
    if (recordHistory) {
      const curr = historyRef.current;
      const sliced = curr.items.slice(0, curr.index + 1);
      sliced.push(next);
      const capped = sliced.slice(-40);
      const nextState = { items: capped, index: capped.length - 1 };
      historyRef.current = nextState;
      setHistoryState(nextState);
      if (drcOpenRef.current) {
        setDrcReport(runBoardDrc(next));
      }
    }
  }, []);

  const handleRunSim = useCallback(
    async (targetBoard?: BoardJson, options?: { silent?: boolean }) => {
      const b = targetBoard ?? boardRef.current;
      if (!b) return null;
      if (!options?.silent) {
        setArmedPart(null);
        setTool((prev) => (prev === "probe" ? "probe" : "select"));
      }
      const runId = ++simRunIdRef.current;
      setSimBusy(true);
      try {
        const res = await runBoardSimulation(b);
        if (runId !== simRunIdRef.current) return null;
        setSimResult(res);
        setProbes((prev) =>
          prev.map((p) => ({
            ...p,
            volts: res.nodeMap[p.node] ?? 0,
          }))
        );
        if (!options?.silent) {
          if (!res.ok) {
            showToast("Check simulation warnings");
          } else {
            const litCount = res.leds.filter((l) => l.isOn).length;
            const beepCount = res.buzzers.filter((bz) => bz.isOn).length;
            const parts: string[] = [];
            if (res.leds.length > 0) parts.push(`${litCount}/${res.leds.length} LED(s) ON`);
            if (res.buzzers.length > 0) parts.push(`${beepCount}/${res.buzzers.length} buzzer(s) ON`);
            showToast(parts.length > 0 ? `Simulated: ${parts.join(" · ")}` : "Simulation complete");
          }
        }
        return res;
      } catch (err) {
        if (runId !== simRunIdRef.current) return null;
        showToast(err instanceof Error ? err.message : "Simulation failed");
        return null;
      } finally {
        if (runId === simRunIdRef.current) {
          setSimBusy(false);
        }
      }
    },
    [showToast]
  );

  useEffect(() => {
    soundEngine.setMuted(soundMuted);
  }, [soundMuted]);

  useEffect(() => {
    if (!simResult) {
      soundEngine.stopAll();
      return;
    }
    const tones = simResult.buzzers
      .filter((b) => b.isOn)
      .map((b) => ({
        id: b.compId,
        freqHz: b.freqHz,
        volume: Math.min(1, b.voltageV / 9),
      }));
    soundEngine.sync(tones);
  }, [simResult, soundMuted]);

  useEffect(() => {
    return () => {
      soundEngine.stopAll();
    };
  }, []);

  const handleStopSim = useCallback(() => {
    simRunIdRef.current++;
    tranRunIdRef.current++;
    soundEngine.stopAll();
    if (heldButtonIdsRef.current.size > 0 && boardRef.current) {
      const held = heldButtonIdsRef.current;
      heldButtonIdsRef.current = new Set();
      const restored: BoardJson = {
        ...boardRef.current,
        components: boardRef.current.components.map((c) =>
          held.has(c.id) ? { ...c, props: { ...c.props, pressed: false } } : c
        ),
      };
      boardRef.current = restored;
      setBoard(restored);
    }
    setSimResult(null);
    setTranResult(null);
    setProbes([]);
    setSimBusy(false);
  }, []);

  const handleButtonPressChange = useCallback(
    (compId: string, pressed: boolean) => {
      const curr = boardRef.current;
      if (!curr) return;
      if (pressed) heldButtonIdsRef.current.add(compId);
      else heldButtonIdsRef.current.delete(compId);

      const nextBoard: BoardJson = {
        ...curr,
        components: curr.components.map((c) =>
          c.id === compId ? { ...c, props: { ...c.props, pressed } } : c
        ),
      };
      boardRef.current = nextBoard;
      setBoard(nextBoard);
      void handleRunSim(nextBoard, { silent: true });
    },
    [handleRunSim]
  );

  const handleSwitchToggle = useCallback(
    (compId: string) => {
      const curr = boardRef.current;
      if (!curr) return;
      const comp = curr.components.find((c) => c.id === compId);
      if (!comp) return;
      const isB = comp.props?.position === "B" || comp.props?.closed === false;
      const nextPos = isB ? "A" : "B";
      const nextBoard: BoardJson = {
        ...curr,
        components: curr.components.map((c) =>
          c.id === compId
            ? { ...c, props: { ...c.props, position: nextPos, closed: nextPos === "A" } }
            : c
        ),
      };
      boardRef.current = nextBoard;
      setBoard(nextBoard);
      showToast(`${comp.ref} switched to Position ${nextPos}`);
      void handleRunSim(nextBoard, { silent: true });
    },
    [handleRunSim, showToast]
  );

  const handlePotSelect = useCallback((compId: string) => {
    setSelected({ kind: "component", id: compId });
    setInspectorOpen(true);
  }, []);

  const handlePotWiperChange = useCallback(
    (compId: string, wiper: number) => {
      const curr = boardRef.current;
      if (!curr) return;
      const nextBoard: BoardJson = {
        ...curr,
        components: curr.components.map((c) =>
          c.id === compId ? { ...c, props: { ...c.props, wiper } } : c
        ),
      };
      boardRef.current = nextBoard;
      setBoard(nextBoard);
      void handleRunSim(nextBoard, { silent: true });
    },
    [handleRunSim]
  );

  const handleRunWaveforms = useCallback(
    async (stopMs = tranStopMs) => {
      if (!board) return;
      const runId = ++tranRunIdRef.current;
      setTranBusy(true);
      try {
        const preferred = probes.map((p) => p.node);
        const tr = await runTransientSimulation(board, stopMs, preferred);
        if (runId !== tranRunIdRef.current) return;
        setTranResult(tr);
      } catch (err) {
        if (runId !== tranRunIdRef.current) return;
        showToast(err instanceof Error ? err.message : "Waveform simulation failed");
      } finally {
        if (runId === tranRunIdRef.current) {
          setTranBusy(false);
        }
      }
    },
    [board, tranStopMs, probes, showToast]
  );

  const handleProbeClick = useCallback(
    async (target: { kind: "trace" | "pad" | "via"; id: string; x: number; y: number }) => {
      const currentSim = simResult ?? (await handleRunSim());
      if (!currentSim) return;
      const node =
        target.kind === "pad"
          ? currentSim.padToNode[target.id]
          : target.kind === "via"
            ? currentSim.viaToNode[target.id]
            : currentSim.traceToNode[target.id];
      if (!node) return;
      const volts = currentSim.nodeMap[node] ?? 0;
      setProbes((prev) => {
        const filtered = prev.filter((p) => p.node !== node);
        return [
          ...filtered.slice(-5),
          {
            id: `pr_${node}_${Date.now()}`,
            node,
            volts,
            x: target.x,
            y: target.y,
          },
        ];
      });
      showToast(`Probe N${node}: ${volts.toFixed(2)} V`);
    },
    [simResult, handleRunSim, showToast]
  );

  const undo = useCallback(() => {
    const curr = historyRef.current;
    if (curr.index <= 0) return;
    const idx = curr.index - 1;
    const nextState = { items: curr.items, index: idx };
    historyRef.current = nextState;
    setHistoryState(nextState);
    setBoard(curr.items[idx]);
    editSeqRef.current++;
    setDirty(true);
  }, []);

  const redo = useCallback(() => {
    const curr = historyRef.current;
    if (curr.index >= curr.items.length - 1) return;
    const idx = curr.index + 1;
    const nextState = { items: curr.items, index: idx };
    historyRef.current = nextState;
    setHistoryState(nextState);
    setBoard(curr.items[idx]);
    editSeqRef.current++;
    setDirty(true);
  }, []);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const { board: importedBoard, title: importedTitle } = parseImportedBoardJson(text);
      handleStopSim();
      handleBoardChange(importedBoard, true);
      setDrcReport(null);
      setSelected(null);
      setArmedPart(null);
      setTool("select");
      studioRef.current?.setCameraPreset("iso");
      showToast(
        `Imported ${importedTitle || file.name}. Press Run to simulate!`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not import JSON file");
    }
  };

  const handleSave = useCallback(async () => {
    if (!activeProject || !board) return;
    const saveSeq = editSeqRef.current;
    setSaving(true);
    try {
      const held = heldButtonIdsRef.current;
      const cleanBoard: BoardJson =
        held.size > 0
          ? {
              ...board,
              components: board.components.map((c) =>
                held.has(c.id) ? { ...c, props: { ...c.props, pressed: false } } : c
              ),
            }
          : board;
      await api.updateProject(activeProject.id, {
        boardJson: cleanBoard,
        saveVersion: true,
      });
      if (editSeqRef.current === saveSeq) {
        setDirty(false);
      }
      showToast("Saved to MySQL");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }, [activeProject, board, showToast]);

  const handleNewBoard = async () => {
    const name = window.prompt("New PCB board name:", `Board ${projects.length + 1}`);
    if (!name || !name.trim()) return;
    try {
      const demo = buildDemoStudioBoard(catalog);
      const created = await api.createProject(name.trim(), "", demo);
      setProjects((prev) => [created.project, ...prev]);
      loadBoardIntoEditor(created.project);
      showToast(`Created ${name.trim()}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create board");
    }
  };

  const handleSwitchProject = async (id: number) => {
    if (dirty && !window.confirm("Discard unsaved changes and switch board?")) return;
    try {
      const res = await api.getProject(id);
      loadBoardIntoEditor(res.project);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not open board");
    }
  };

  const rotateSelected = useCallback(() => {
    if (!board || selected?.kind !== "component") return;
    handleBoardChange(
      {
        ...board,
        components: board.components.map((c) =>
          c.id === selected.id ? { ...c, rotation: (c.rotation + 90) % 360 } : c
        ),
      },
      true
    );
  }, [board, selected, handleBoardChange]);

  const deleteSelected = useCallback(() => {
    if (!board || !selected) return;
    if (selected.kind === "component") {
      handleBoardChange(
        { ...board, components: board.components.filter((c) => c.id !== selected.id) },
        true
      );
    } else if (selected.kind === "trace") {
      handleBoardChange(
        { ...board, traces: board.traces.filter((t) => t.id !== selected.id) },
        true
      );
    } else if (selected.kind === "via") {
      handleBoardChange(
        { ...board, vias: board.vias.filter((v) => v.id !== selected.id) },
        true
      );
    }
    setSelected(null);
  }, [board, selected, handleBoardChange]);

  const simActive = Boolean(simResult);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
        return;
      }
      if (inInput || simActive) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (e.key.toLowerCase() === "r") {
        rotateSelected();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        deleteSelected();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, undo, redo, rotateSelected, deleteSelected, simActive]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (SHORT_LABELS[p.slug] || "").toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [catalog, search]);

  const selectedComp =
    board && selected?.kind === "component"
      ? board.components.find((c) => c.id === selected.id) ?? null
      : null;

  // Automatic full-net highlighting across Top & Bottom copper when selecting a trace or via
  const netHighlight = useMemo(() => {
    const empty = { traceIds: new Set<string>(), viaIds: new Set<string>(), netNode: null as string | null };
    if (!board || !selected || selected.kind === "component") return empty;
    const netInfo = buildSpiceNetlist(board);
    const targetNode =
      selected.kind === "trace"
        ? netInfo.traceToNode[selected.id]
        : netInfo.viaToNode[selected.id];
    if (!targetNode) return empty;
    const traceIds = new Set<string>();
    const viaIds = new Set<string>();
    for (const [id, n] of Object.entries(netInfo.traceToNode)) {
      if (n === targetNode) traceIds.add(id);
    }
    for (const [id, n] of Object.entries(netInfo.viaToNode)) {
      if (n === targetNode) viaIds.add(id);
    }
    return { traceIds, viaIds, netNode: targetNode };
  }, [board, selected]);

  const handleRunDrc = useCallback(() => {
    if (!board) return;
    const report = runBoardDrc(board);
    setDrcReport(report);
    if (report.errorCount === 0 && report.warningCount === 0) {
      showToast("DRC passed: zero errors or warnings!");
    } else {
      showToast(`DRC: ${report.errorCount} error(s), ${report.warningCount} warning(s)`);
    }
  }, [board, showToast]);

  if (booting || !board) {
    return (
      <div className="app-boot">
        <div className="spinner" />
        <span>Loading 3D PCB Studio...</span>
      </div>
    );
  }

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="topbar-section">
          <div className="brand-group">
            <div className="brand-mark" title="Instacks ECE Simulations">
              <Cpu size={15} />
            </div>
            <div className="brand-text">
              <span className="brand-title">INSTACKS</span>
              <span className="brand-sub">ECE Lab</span>
            </div>
          </div>

          <div className="divider" />

          <select
            className="board-select"
            value={activeProject?.id ?? ""}
            onChange={(e) => void handleSwitchProject(Number(e.target.value))}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="tool-btn icon-only"
            onClick={() => void handleNewBoard()}
            title="New PCB Board"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={() => {
              const demo = buildDemoStudioBoard(catalog);
              handleStopSim();
              handleBoardChange(demo, true);
              setDrcReport(null);
              setTool("select");
              setArmedPart(null);
              showToast("Loaded dual-LED demo board. Press Run to simulate!");
            }}
            title="Load simulatable dual-LED demo board"
          >
            Demo
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={() => {
              const hasContent =
                board.components.length > 0 || board.traces.length > 0 || board.vias.length > 0;
              if (
                hasContent &&
                !window.confirm("Clear all parts, traces, and vias for a fresh empty board?")
              ) {
                return;
              }
              handleStopSim();
              const fresh: BoardJson = {
                ...board,
                components: [],
                traces: [],
                vias: [],
              };
              handleBoardChange(fresh, true);
              setDrcReport(null);
              setSelected(null);
              setArmedPart(null);
              setTool("select");
              setActiveLayer("top");
              studioRef.current?.setCameraPreset("iso");
              if (activeProject) {
                const saveSeq = editSeqRef.current;
                setSaving(true);
                void api
                  .updateProject(activeProject.id, { boardJson: fresh, saveVersion: true })
                  .then(() => {
                    if (editSeqRef.current === saveSeq) setDirty(false);
                    showToast("Cleared & saved! Fresh empty board ready (Ctrl+Z to undo).");
                  })
                  .catch(() => {
                    showToast("Cleared locally (click Save to persist).");
                  })
                  .finally(() => setSaving(false));
              } else {
                showToast("Cleared! Fresh empty board ready (Ctrl+Z to undo).");
              }
            }}
            title="Erase everything, save, and start with a fresh empty board"
          >
            <Eraser size={12} /> Clear
          </button>

          <div className="divider" />

          <div className="seg-group" role="group" aria-label="Editor tools">
            <button
              type="button"
              className={`seg-btn ${tool === "select" && !armedPart ? "active" : ""}`}
              onClick={() => {
                setTool("select");
                setArmedPart(null);
              }}
            >
              <MousePointer2 size={12} /> Select
            </button>
            <button
              type="button"
              className={`seg-btn ${tool === "trace" ? "active" : ""}`}
              disabled={simActive}
              onClick={() => {
                setTool("trace");
                setArmedPart(null);
              }}
            >
              <Waypoints size={12} /> Trace
            </button>
            <button
              type="button"
              className={`seg-btn ${tool === "via" ? "active" : ""}`}
              disabled={simActive}
              onClick={() => {
                setTool("via");
                setArmedPart(null);
              }}
            >
              <CircleDot size={12} /> Via
            </button>
            <button
              type="button"
              className={`seg-btn ${tool === "probe" ? "active" : ""}`}
              onClick={() => {
                setTool("probe");
                setArmedPart(null);
                if (!simResult) {
                  void handleRunSim();
                }
              }}
              title="Click any trace, pad, or via to measure voltage"
            >
              <Crosshair size={12} /> Probe
            </button>
            <button
              type="button"
              className={`seg-btn ${tool === "delete" ? "active" : ""}`}
              disabled={simActive}
              onClick={() => {
                setTool("delete");
                setArmedPart(null);
              }}
              title="Delete mode"
            >
              <Trash2 size={12} />
            </button>
          </div>

          <div className="seg-group" role="group" aria-label="Active copper layer">
            <button
              type="button"
              className={`seg-btn ${activeLayer === "top" ? "top-active" : ""}`}
              onClick={() => {
                setActiveLayer("top");
                studioRef.current?.setCameraPreset("top");
              }}
              title="Switch to Top copper layer and view"
            >
              <span className="layer-dot" style={{ background: "var(--copper-top)" }} />
              Top
            </button>
            <button
              type="button"
              className={`seg-btn ${activeLayer === "bottom" ? "bottom-active" : ""}`}
              onClick={() => {
                setActiveLayer("bottom");
                studioRef.current?.setCameraPreset("bottom");
              }}
              title="Switch to Bottom copper layer and flip board"
            >
              <span className="layer-dot" style={{ background: "var(--copper-bottom)" }} />
              Bottom
            </button>
          </div>
        </div>

        <div className="topbar-section">
          <button
            type="button"
            className={`tool-btn ${drcReport ? "active" : ""}`}
            onClick={handleRunDrc}
            title="Run Design Rule Check (collisions, board edge, clearance, unrouted pins)"
          >
            <ShieldCheck size={13} /> DRC
          </button>
          <button
            type="button"
            className={`btn-run ${simResult ? "running" : ""}`}
            disabled={simBusy}
            onClick={() => void handleRunSim()}
            title="Run real ngspice WASM simulation on this board"
          >
            <Play size={11} fill="currentColor" />
            {simBusy ? "Solving..." : simResult ? "Re-run" : "Run"}
          </button>
          {simResult && (
            <button
              type="button"
              className="tool-btn icon-only"
              onClick={handleStopSim}
              title="Stop simulation and unlock editing"
            >
              <Square size={11} fill="currentColor" />
            </button>
          )}

          <div className="divider" />

          <select
            className="board-select"
            style={{ width: 88 }}
            value={snapMm}
            onChange={(e) => setSnapMm(Number(e.target.value))}
            title="Drag snap grid"
          >
            <option value={0}>Smooth</option>
            <option value={1.27}>1.27 mm</option>
            <option value={2.54}>2.54 mm</option>
          </select>

          <button
            type="button"
            className="tool-btn icon-only"
            disabled={simActive || historyState.index <= 0}
            onClick={undo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="tool-btn icon-only"
            disabled={simActive || historyState.index >= historyState.items.length - 1}
            onClick={redo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            className={`tool-btn icon-only ${inspectorOpen ? "active" : ""}`}
            onClick={() => setInspectorOpen((o) => !o)}
            title="Toggle Inspector"
          >
            <PanelRight size={14} />
          </button>

          <div className="divider" />

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => void handleImportFile(e)}
          />
          <button
            type="button"
            className="tool-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Import a board JSON file"
          >
            <Upload size={13} /> Import
          </button>
          <div className="dropdown-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className={`tool-btn ${exportOpen ? "active" : ""}`}
              onClick={() => setExportOpen((o) => !o)}
              title="Export board as JSON, PNG, or Gerber ZIP"
            >
              <Download size={13} /> Export <ChevronDown size={11} />
            </button>
            {exportOpen && (
              <div className="dropdown-menu">
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    const f = exportBoardJson(board, activeProject?.title || "ece_board");
                    setExportOpen(false);
                    showToast(`Exported ${f}`);
                  }}
                >
                  <FileJson size={13} />
                  <span>Board JSON (.json)</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    const png = studioRef.current?.capturePng();
                    setExportOpen(false);
                    if (!png) {
                      showToast("Could not capture 3D PNG");
                      return;
                    }
                    const f = `${sanitizeSlug(activeProject?.title || "ece_board")}.png`;
                    downloadDataUrl(png, f);
                    showToast(`Exported ${f}`);
                  }}
                >
                  <ImageIcon size={13} />
                  <span>3D Image (.png)</span>
                </button>
                <div className="dropdown-sep" />
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setExportOpen(false);
                    void exportGerberZip(board, activeProject?.title || "ece_board")
                      .then((file) => showToast(`Exported ${file}`))
                      .catch((err) =>
                        showToast(err instanceof Error ? err.message : "Export failed")
                      );
                  }}
                >
                  <Package size={13} />
                  <span>Gerber + Drill (.zip)</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    const f = exportBomCsv(board, activeProject?.title || "ece_board");
                    setExportOpen(false);
                    showToast(`Exported ${f}`);
                  }}
                >
                  <Table2 size={13} />
                  <span>Bill of Materials (.csv)</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    const f = exportCplCsv(board, activeProject?.title || "ece_board");
                    setExportOpen(false);
                    showToast(`Exported ${f}`);
                  }}
                >
                  <Crosshair size={13} />
                  <span>Pick &amp; Place (.csv)</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn-save"
            onClick={() => void handleSave()}
            disabled={saving}
          >
            <Save size={13} /> {saving ? "Saving..." : dirty ? "Save*" : "Saved"}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className={`parts-rail ${simActive ? "locked" : ""}`}>
          <div className="panel-head">
            <span className="panel-head-title">
              {simActive ? "Locked (Sim)" : "Components"}
            </span>
            <span className="panel-count mono">{filteredCatalog.length}</span>
          </div>
          <div className="rail-search-wrap">
            <Search size={12} className="rail-search-icon" />
            <input
              className="rail-search"
              placeholder="Filter parts..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="parts-grid">
            {filteredCatalog.map((part) => {
              const thumb = thumbs[part.slug];
              const isArmed = armedPart?.slug === part.slug;
              return (
                <button
                  key={part.slug}
                  type="button"
                  className={`part-tile ${isArmed ? "armed" : ""}`}
                  title={part.name}
                  onClick={() => {
                    if (isArmed) {
                      setArmedPart(null);
                    } else {
                      setArmedPart(part);
                      setTool("select");
                    }
                  }}
                >
                  {thumb ? (
                    <img src={thumb} alt={part.name} className="part-thumb" draggable={false} />
                  ) : (
                    <div className="part-thumb-placeholder mono">{part.refPrefix}</div>
                  )}
                  <span className="part-tile-label">{SHORT_LABELS[part.slug] || part.name}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="viewport-stage">
          <PcbStudioCanvas
            ref={studioRef}
            board={board}
            tool={tool}
            activeLayer={activeLayer}
            snapMm={snapMm}
            armedPart={armedPart}
            selectedId={selected}
            layers={layers}
            simActive={simActive}
            simLedStates={simResult?.ledStateMap}
            simBuzzerStates={simResult?.buzzerStateMap}
            drcIssues={drcReport?.issues}
            highlightedTraceIds={netHighlight.traceIds}
            highlightedViaIds={netHighlight.viaIds}
            probes={probes}
            onProbeClick={(t) => void handleProbeClick(t)}
            onButtonPressChange={handleButtonPressChange}
            onSwitchToggle={handleSwitchToggle}
            onPotSelect={handlePotSelect}
            onPotWiperChange={handlePotWiperChange}
            onSelect={setSelected}
            onBoardChange={handleBoardChange}
            onPartPlaced={() => setArmedPart(null)}
            onCursorMove={setCursorMm}
            onBoardClick={() => setInspectorOpen(true)}
          />

          <div className="viewport-overlay">
            <div className={`hint-chip ${simActive ? "sim-live" : ""}`}>
              {simActive
                ? tool === "probe"
                  ? "SIM LIVE · Probe mode: click any trace, pad, or via to measure voltage"
                  : "SIM LIVE · Hold buttons · Click switches · Scroll pots · Stop to edit"
                : armedPart
                ? `Click board to place ${SHORT_LABELS[armedPart.slug] || armedPart.name} (Esc cancels)`
                : netHighlight.netNode !== null
                  ? `Highlighted Net N${netHighlight.netNode} (${netHighlight.traceIds.size} trace(s), ${netHighlight.viaIds.size} via(s))`
                  : tool === "trace"
                  ? `Trace (${activeLayer}): 90°/45° snap · Shift freehand · Double-click to finish`
                  : tool === "via"
                    ? "Click board to place via hole"
                    : tool === "probe"
                      ? "Probe mode: click any trace, pad, or via to measure voltage"
                      : tool === "delete"
                      ? "Click a component or trace to delete"
                      : "Drag parts smoothly · Drag empty space to orbit · Press Run to simulate"}
            </div>
          </div>

          <div className="view-controls">
            <button
              type="button"
              className="view-chip"
              onClick={() => studioRef.current?.setCameraPreset("iso")}
            >
              3D
            </button>
            <button
              type="button"
              className="view-chip"
              onClick={() => studioRef.current?.setCameraPreset("top")}
            >
              Top
            </button>
            <button
              type="button"
              className="view-chip"
              onClick={() => studioRef.current?.setCameraPreset("bottom")}
            >
              Bottom
            </button>
          </div>

          {/* Visual DRC Report Card */}
          {drcReport && (
            <div className="drc-panel">
              <div className="sim-panel-head">
                <span className="sim-panel-title">
                  <span
                    className={`dot-sm ${
                      drcReport.errorCount > 0 ? "err" : drcReport.warningCount > 0 ? "warn" : "ok"
                    }`}
                  />
                  DRC ({drcReport.errorCount} err, {drcReport.warningCount} warn)
                </span>
                <button
                  type="button"
                  className="sim-close"
                  onClick={() => setDrcReport(null)}
                  title="Close DRC"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="sim-block" style={{ borderBottom: "none" }}>
                {drcReport.issues.length === 0 ? (
                  <div className="drc-pass">All checks passed. Ready to manufacture!</div>
                ) : (
                  <div className="drc-list">
                    {drcReport.issues.map((iss) => (
                      <div key={iss.id} className={`sim-diag ${iss.level}`}>
                        <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>
                          <strong>[{iss.code}]</strong> {iss.message}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Real ngspice WASM Simulation Results Card */}
          {simResult && (
            <div className="sim-panel">
              <div className="sim-panel-head">
                <span className="sim-panel-title">
                  <span className={`dot-sm ${simResult.ok ? "ok" : "warn"}`} />
                  ngspice Simulation
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {simResult.buzzers.length > 0 && (
                    <button
                      type="button"
                      className="sim-link-btn"
                      onClick={() => setSoundMuted((m) => !m)}
                      title={soundMuted ? "Unmute buzzer audio" : "Mute buzzer audio"}
                      style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10.5 }}
                    >
                      {soundMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                      {soundMuted ? "Muted" : "Sound"}
                    </button>
                  )}
                  {probes.length > 0 && (
                    <button
                      type="button"
                      className="sim-link-btn"
                      onClick={() => setProbes([])}
                      style={{ fontSize: 10.5 }}
                    >
                      Clear probes
                    </button>
                  )}
                  <button
                    type="button"
                    className="sim-close"
                    onClick={handleStopSim}
                    title="Stop simulation and unlock editing"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              <div className="sim-tabs">
                <button
                  type="button"
                  className={`sim-tab ${simTab === "dc" ? "active" : ""}`}
                  onClick={() => setSimTab("dc")}
                >
                  DC Values
                </button>
                <button
                  type="button"
                  className={`sim-tab ${simTab === "wave" ? "active" : ""}`}
                  onClick={() => {
                    setSimTab("wave");
                    void handleRunWaveforms(tranStopMs);
                  }}
                >
                  <Activity size={11} /> Waveform
                </button>
              </div>

              {simTab === "wave" ? (
                <div className="sim-block" style={{ borderBottom: "none" }}>
                  <div className="sim-wave-bar">
                    <span className="sim-label" style={{ marginBottom: 0 }}>
                      Transient (.tran)
                    </span>
                    <select
                      className="wave-select"
                      value={tranStopMs}
                      onChange={(e) => {
                        const ms = Number(e.target.value);
                        setTranStopMs(ms);
                        void handleRunWaveforms(ms);
                      }}
                    >
                      <option value={10}>10 ms</option>
                      <option value={20}>20 ms</option>
                      <option value={50}>50 ms</option>
                    </select>
                  </div>
                  {tranBusy ? (
                    <div className="empty-insp" style={{ padding: "16px 0", textAlign: "center" }}>
                      Solving transient curve...
                    </div>
                  ) : tranResult ? (
                    <WaveformChart data={tranResult} />
                  ) : null}
                </div>
              ) : (
                <>
                  {simResult.buzzers.length > 0 && (
                    <div className="sim-block">
                      <div className="sim-label">Buzzers (Audio)</div>
                      {simResult.buzzers.map((bz) => (
                        <div key={bz.compId} className="sim-row">
                          <span className="sim-row-name">
                            <span
                              className="led-dot"
                              style={{
                                background: bz.isOn ? "#0284c7" : "#cbd5e1",
                              }}
                            />
                            {bz.ref}
                          </span>
                          <span className={`mono sim-row-val ${bz.isOn ? "on" : ""}`}>
                            {bz.isOn ? "BEEP" : "OFF"} · {Math.round(bz.freqHz)} Hz ·{" "}
                            {bz.voltageV.toFixed(2)} V
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {simResult.leds.length > 0 && (
                    <div className="sim-block">
                      <div className="sim-label">LEDs</div>
                      {simResult.leds.map((led) => (
                        <div key={led.compId} className="sim-row">
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span
                              className="led-ind"
                              style={{
                                background: led.isOn ? led.color : "#cbd5e1",
                                boxShadow: led.isOn ? `0 0 8px ${led.color}` : "none",
                              }}
                            />
                            <strong>{led.ref}</strong>
                          </span>
                          <span className="mono">
                            {led.isOn ? "ON" : "OFF"} · {led.currentMa.toFixed(1)} mA ·{" "}
                            {led.voltageDropV.toFixed(2)} V
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {simResult.sources.length > 0 && (
                    <div className="sim-block">
                      <div className="sim-label">Power Source</div>
                      {simResult.sources.map((src) => (
                        <div key={src.compId} className="sim-row">
                          <strong>{src.ref}</strong>
                          <span className="mono">
                            {src.voltageV.toFixed(1)} V · {src.currentMa.toFixed(1)} mA total
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {simResult.diagnostics.length > 0 && (
                    <div className="sim-block">
                      <div className="sim-label">Checks</div>
                      {simResult.diagnostics.map((d, i) => (
                        <div key={i} className={`sim-diag ${d.level}`}>
                          <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                          <span>{d.message}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {simResult.nodeVoltages.length > 0 && (
                    <div className="sim-block">
                      <div className="sim-label">Node Voltages</div>
                      <div className="sim-nodes">
                        {simResult.nodeVoltages.map((nv) => (
                          <div key={nv.node} className="sim-row mono">
                            <span style={{ color: "var(--text-muted)" }}>
                              N{nv.node} ({nv.label})
                            </span>
                            <strong>{nv.volts.toFixed(2)} V</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="sim-block" style={{ borderBottom: "none" }}>
                    <button
                      type="button"
                      className="sim-link-btn"
                      onClick={() => setShowNetlist((s) => !s)}
                    >
                      {showNetlist ? "Hide SPICE Netlist" : "View SPICE Netlist"}
                    </button>
                    {showNetlist && <pre className="sim-netlist mono">{simResult.netlist}</pre>}
                  </div>
                </>
              )}
            </div>
          )}
        </main>

        {inspectorOpen && (
          <aside className="inspector">
            <div className="panel-head">
              <span className="panel-head-title">Inspector</span>
              <button
                type="button"
                className="sim-close"
                onClick={() => setInspectorOpen(false)}
                title="Close inspector"
              >
                <X size={13} />
              </button>
            </div>
            <div className="insp-scroll">
            <div className="insp-section">
              <h4 className="insp-title">Selected</h4>
              {selectedComp ? (
                <div>
                  <div className="field">
                    <label>Reference</label>
                    <input
                      value={selectedComp.ref}
                      disabled={simActive}
                      onChange={(e) =>
                        handleBoardChange(
                          {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id ? { ...c, ref: e.target.value } : c
                            ),
                          },
                          false
                        )
                      }
                    />
                  </div>
                  <div className="field">
                    <label>
                      {selectedComp.catalogSlug === "power_dc"
                        ? "Voltage (e.g. 9V, 5V)"
                        : selectedComp.catalogSlug === "buzzer"
                          ? "Tone Frequency (e.g. 440Hz, 880Hz, 1.5kHz)"
                          : selectedComp.catalogSlug === "resistor" ||
                              selectedComp.catalogSlug === "potentiometer"
                            ? "Resistance (e.g. 330, 10k)"
                            : "Value"}
                    </label>
                    <input
                      value={selectedComp.value}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextBoard = {
                          ...board,
                          components: board.components.map((c) =>
                            c.id === selectedComp.id ? { ...c, value: val } : c
                          ),
                        };
                        handleBoardChange(nextBoard, false);
                        if (simResult) {
                          void handleRunSim(nextBoard);
                        }
                      }}
                    />
                  </div>
                  {selectedComp.catalogSlug === "potentiometer" && (
                    <div className="field">
                      <label>
                        Wiper Position:{" "}
                        <strong className="mono">
                          {typeof selectedComp.props?.wiper === "number"
                            ? selectedComp.props.wiper
                            : 50}
                          %
                        </strong>
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={99}
                        value={
                          typeof selectedComp.props?.wiper === "number"
                            ? selectedComp.props.wiper
                            : 50
                        }
                        onChange={(e) => {
                          const wiper = Number(e.target.value);
                          const nextBoard = {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id
                                ? { ...c, props: { ...c.props, wiper } }
                                : c
                            ),
                          };
                          handleBoardChange(nextBoard, false);
                          if (simResult) {
                            void handleRunSim(nextBoard);
                          }
                        }}
                      />
                    </div>
                  )}
                  {selectedComp.catalogSlug === "led" && (
                    <div className="field">
                      <label>LED Color</label>
                      <select
                        value={String(selectedComp.props?.ledColor || "#dc2626")}
                        onChange={(e) => {
                          const ledColor = e.target.value;
                          const nextBoard = {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id
                                ? { ...c, props: { ...c.props, ledColor } }
                                : c
                            ),
                          };
                          handleBoardChange(nextBoard, true);
                          if (simResult) {
                            void handleRunSim(nextBoard);
                          }
                        }}
                      >
                        <option value="#dc2626">Red</option>
                        <option value="#16a34a">Green</option>
                        <option value="#2563eb">Blue</option>
                        <option value="#eab308">Yellow</option>
                      </select>
                    </div>
                  )}
                  {selectedComp.catalogSlug === "push_button" && (
                    <label className="toggle-line">
                      <span>Button Pressed (Closed)</span>
                      <input
                        type="checkbox"
                        checked={selectedComp.props?.pressed === true}
                        onChange={(e) => {
                          if (simActive) {
                            handleButtonPressChange(selectedComp.id, e.target.checked);
                            return;
                          }
                          const nextBoard = {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id
                                ? { ...c, props: { ...c.props, pressed: e.target.checked } }
                                : c
                            ),
                          };
                          handleBoardChange(nextBoard, true);
                        }}
                      />
                    </label>
                  )}
                  {selectedComp.catalogSlug === "switch_toggle" && (
                    <div className="field">
                      <label>Switch Position (SPDT)</label>
                      <select
                        value={
                          selectedComp.props?.position === "B" ||
                          selectedComp.props?.closed === false
                            ? "B"
                            : "A"
                        }
                        onChange={(e) => {
                          const position = e.target.value;
                          const nextBoard = {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id
                                ? {
                                    ...c,
                                    props: {
                                      ...c.props,
                                      position,
                                      closed: position === "A",
                                    },
                                  }
                                : c
                            ),
                          };
                          handleBoardChange(nextBoard, true);
                          if (simResult) {
                            void handleRunSim(nextBoard);
                          }
                        }}
                      >
                        <option value="A">Position A (pin 1 - Common)</option>
                        <option value="B">Position B (Common - pin 3)</option>
                      </select>
                    </div>
                  )}
                  <div className="row-btns">
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ flex: 1 }}
                      disabled={simActive}
                      onClick={rotateSelected}
                    >
                      <RotateCw size={13} /> Rotate
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      disabled={simActive}
                      onClick={deleteSelected}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ) : selected?.kind === "trace" ? (
                <button
                  type="button"
                  className="btn-danger"
                  style={{ width: "100%" }}
                  disabled={simActive}
                  onClick={deleteSelected}
                >
                  <Trash2 size={13} /> Delete Trace
                </button>
              ) : (
                <div className="empty-insp">Click any 3D component on the board to edit it.</div>
              )}
            </div>

            <div className="insp-section">
              <h4 className="insp-title">Layers</h4>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "var(--copper-top)" }} />
                  Top Copper
                </span>
                <span className="switch">
                  <input
                    type="checkbox"
                    checked={layers.topCopper}
                    onChange={(e) => setLayers((l) => ({ ...l, topCopper: e.target.checked }))}
                  />
                  <span className="switch-track" />
                </span>
              </label>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "var(--copper-bottom)" }} />
                  Bottom Copper
                </span>
                <span className="switch">
                  <input
                    type="checkbox"
                    checked={layers.bottomCopper}
                    onChange={(e) => setLayers((l) => ({ ...l, bottomCopper: e.target.checked }))}
                  />
                  <span className="switch-track" />
                </span>
              </label>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "#374151" }} />
                  Silkscreen
                </span>
                <span className="switch">
                  <input
                    type="checkbox"
                    checked={layers.silkscreen}
                    onChange={(e) => setLayers((l) => ({ ...l, silkscreen: e.target.checked }))}
                  />
                  <span className="switch-track" />
                </span>
              </label>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "#165a3d" }} />
                  3D Models
                </span>
                <span className="switch">
                  <input
                    type="checkbox"
                    checked={layers.components}
                    onChange={(e) => setLayers((l) => ({ ...l, components: e.target.checked }))}
                  />
                  <span className="switch-track" />
                </span>
              </label>
            </div>

            <div className="insp-section">
              <h4 className="insp-title">Board</h4>
              <div className="stat-grid mono">
                <div className="stat-box">
                  <span className="stat-val">{board.components.length}</span>
                  <span className="stat-lbl">Parts</span>
                </div>
                <div className="stat-box">
                  <span className="stat-val">{board.traces.length}</span>
                  <span className="stat-lbl">Traces</span>
                </div>
                <div className="stat-box">
                  <span className="stat-val">{board.vias.length}</span>
                  <span className="stat-lbl">Vias</span>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <div className="field">
                  <label>Width</label>
                  <div className="input-unit-wrap">
                    <input
                      type="number"
                      className="mono"
                      min={30}
                      max={200}
                      step={1}
                      disabled={simActive}
                      value={widthDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setWidthDraft(raw);
                        const num = Number(raw);
                        if (raw.trim() !== "" && Number.isFinite(num) && num >= 30 && num <= 200) {
                          handleBoardChange(
                            {
                              ...board,
                              board: { ...board.board, widthMm: Math.round(num) },
                            },
                            false
                          );
                        }
                      }}
                      onBlur={() => {
                        const num = Number(widthDraft);
                        const nextW =
                          widthDraft.trim() !== "" && Number.isFinite(num)
                            ? Math.min(200, Math.max(30, Math.round(num)))
                            : board.board.widthMm;
                        setWidthDraft(String(nextW));
                        if (nextW !== board.board.widthMm) {
                          handleBoardChange(
                            { ...board, board: { ...board.board, widthMm: nextW } },
                            true
                          );
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      }}
                    />
                    <span className="input-unit mono">mm</span>
                  </div>
                </div>
                <div className="field">
                  <label>Height</label>
                  <div className="input-unit-wrap">
                    <input
                      type="number"
                      className="mono"
                      min={30}
                      max={200}
                      step={1}
                      disabled={simActive}
                      value={heightDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setHeightDraft(raw);
                        const num = Number(raw);
                        if (raw.trim() !== "" && Number.isFinite(num) && num >= 30 && num <= 200) {
                          handleBoardChange(
                            {
                              ...board,
                              board: { ...board.board, heightMm: Math.round(num) },
                            },
                            false
                          );
                        }
                      }}
                      onBlur={() => {
                        const num = Number(heightDraft);
                        const nextH =
                          heightDraft.trim() !== "" && Number.isFinite(num)
                            ? Math.min(200, Math.max(30, Math.round(num)))
                            : board.board.heightMm;
                        setHeightDraft(String(nextH));
                        if (nextH !== board.board.heightMm) {
                          handleBoardChange(
                            { ...board, board: { ...board.board, heightMm: nextH } },
                            true
                          );
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      }}
                    />
                    <span className="input-unit mono">mm</span>
                  </div>
                </div>
              </div>
              <div className="field" style={{ marginTop: 9 }}>
                <label>Solder Mask Color</label>
                <div className="mask-swatches">
                  {[
                    { hex: "#165a3d", name: "Classic Green" },
                    { hex: "#1c2026", name: "Matte Black" },
                    { hex: "#1e3a8a", name: "Cobalt Blue" },
                    { hex: "#7f1d1d", name: "Crimson Red" },
                    { hex: "#4c1d95", name: "Royal Purple" },
                    { hex: "#e5e7eb", name: "Lab White" },
                  ].map((c) => {
                    const active = (board.board.solderMaskColor || "#165a3d") === c.hex;
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.name}
                        className={`mask-dot ${active ? "active" : ""}`}
                        style={{ background: c.hex }}
                        onClick={() =>
                          handleBoardChange(
                            {
                              ...board,
                              board: { ...board.board, solderMaskColor: c.hex },
                            },
                            true
                          )
                        }
                      />
                    );
                  })}
                </div>
              </div>
              <div className="field">
                <label>Silkscreen Label</label>
                <input
                  value={board.board.silkscreenText ?? "INSTACKS ECE SIMULATIONS"}
                  maxLength={40}
                  onChange={(e) =>
                    handleBoardChange(
                      {
                        ...board,
                        board: { ...board.board, silkscreenText: e.target.value },
                      },
                      false
                    )
                  }
                />
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: "100%", marginTop: 10 }}
                disabled={simActive}
                onClick={() => {
                  const demo = buildDemoStudioBoard(catalog);
                  handleStopSim();
                  handleBoardChange(demo, true);
                  setDrcReport(null);
                  setTool("select");
                  setArmedPart(null);
                  setProbes([]);
                  showToast("Loaded Dual-LED Demo Circuit");
                }}
              >
                Load Demo Circuit
              </button>
            </div>

            <div className="insp-section" style={{ borderBottom: "none" }}>
              <h4 className="insp-title">Lab Shortcuts</h4>
              <div className="shortcut-list">
                <div className="shortcut-row">
                  <span>Rotate selected</span>
                  <kbd className="kbd">R</kbd>
                </div>
                <div className="shortcut-row">
                  <span>Delete selected</span>
                  <kbd className="kbd">Del</kbd>
                </div>
                <div className="shortcut-row">
                  <span>Undo / Redo</span>
                  <kbd className="kbd">Ctrl+Z/Y</kbd>
                </div>
                <div className="shortcut-row">
                  <span>Save to database</span>
                  <kbd className="kbd">Ctrl+S</kbd>
                </div>
                <div className="shortcut-row">
                  <span>Free drag (no snap)</span>
                  <kbd className="kbd">Shift</kbd>
                </div>
              </div>
            </div>
            </div>
          </aside>
        )}
      </div>

      <footer className="statusbar mono">
        <span className="status-group">
          <span className="status-ok">
            <span className="status-dot" />
            DB ONLINE
          </span>
          <span className="status-sep" />
          <span>
            X {cursorMm.x.toFixed(1)} · Y {cursorMm.y.toFixed(1)} mm
          </span>
          <span className="status-sep" />
          <span>SNAP: {snapMm === 0 ? "SMOOTH" : `${snapMm} MM`}</span>
        </span>
        <span className="status-group">
          <span>
            {board.board.widthMm}x{board.board.heightMm} MM
          </span>
          <span className="status-sep" />
          <span>
            {board.components.length} PARTS · {board.traces.length} TRACES
          </span>
          <span className="status-sep" />
          <span>NGSPICE WASM</span>
        </span>
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

export default App;
