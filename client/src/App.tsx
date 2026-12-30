import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CircleDot,
  Cpu,
  MousePointer2,
  PanelRight,
  Plus,
  Redo2,
  RotateCw,
  Save,
  Trash2,
  Undo2,
  Waypoints,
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
import { buildDemoStudioBoard } from "./editor/starterBoards";
import {
  PcbStudioCanvas,
  type PcbStudioHandle,
  type StudioLayerState,
  type StudioTool,
} from "./three/PcbStudioCanvas";
import {
  getComponentThumbnail,
  SHORT_LABELS,
} from "./three/stepModelLibrary";

export const App: React.FC = () => {
  const studioRef = useRef<PcbStudioHandle | null>(null);

  const [booting, setBooting] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);
  const [catalog, setCatalog] = useState<CatalogComponent[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  const [board, setBoard] = useState<BoardJson | null>(null);
  const [history, setHistory] = useState<BoardJson[]>([]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [tool, setTool] = useState<StudioTool>("select");
  const [activeLayer, setActiveLayer] = useState<CopperLayer>("top");
  const [snapMm, setSnapMm] = useState<number>(0); // Smooth continuous drag by default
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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? null : c)), 2200);
  }, []);

  const loadBoardIntoEditor = useCallback((proj: ProjectDetail) => {
    setActiveProject(proj);
    setBoard(proj.boardJson);
    setHistory([proj.boardJson]);
    setHistoryIdx(0);
    setDirty(false);
    setSelected(null);
    setArmedPart(null);
  }, []);

  // Boot directly into the 3D PCB Studio (auto-creates a real demo board if DB is empty)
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
          // If an older empty board exists, populate demo only when user asks or on brand-new DB
          loadBoardIntoEditor(first.project);
        } else {
          const demoBoard = buildDemoStudioBoard(catRes.components);
          const created = await api.createProject(
            "555 LED Demo Board",
            "Starter board with real 3D KiCad components",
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

  // Progressively auto-render crisp studio 3D icons from real KiCad STEP models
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
          // Keep placeholder gracefully if one model fails
        }
      }
    };
    void loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [catalog]);

  // Auto-open compact inspector when selecting a component
  useEffect(() => {
    if (selected) setInspectorOpen(true);
  }, [selected]);

  const handleBoardChange = useCallback(
    (next: BoardJson, recordHistory: boolean) => {
      setBoard(next);
      setDirty(true);
      if (recordHistory) {
        setHistory((prev) => {
          const sliced = prev.slice(0, historyIdx + 1);
          sliced.push(next);
          return sliced.slice(-40);
        });
        setHistoryIdx((prev) => Math.min(prev + 1, 39));
      }
    },
    [historyIdx]
  );

  const undo = useCallback(() => {
    if (historyIdx <= 0) return;
    const idx = historyIdx - 1;
    setHistoryIdx(idx);
    setBoard(history[idx]);
    setDirty(true);
  }, [history, historyIdx]);

  const redo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const idx = historyIdx + 1;
    setHistoryIdx(idx);
    setBoard(history[idx]);
    setDirty(true);
  }, [history, historyIdx]);

  const handleSave = useCallback(async () => {
    if (!activeProject || !board) return;
    setSaving(true);
    try {
      await api.updateProject(activeProject.id, {
        boardJson: board,
        saveVersion: true,
      });
      setDirty(false);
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
    const demo = buildDemoStudioBoard(catalog);
    const created = await api.createProject(name.trim(), "", demo);
    setProjects((prev) => [created.project, ...prev]);
    loadBoardIntoEditor(created.project);
    showToast(`Created ${name.trim()}`);
  };

  const handleSwitchProject = async (id: number) => {
    if (dirty && !window.confirm("Discard unsaved changes and switch board?")) return;
    const res = await api.getProject(id);
    loadBoardIntoEditor(res.project);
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

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
        return;
      }
      if (inInput) return;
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
  }, [handleSave, undo, redo, rotateSelected, deleteSelected]);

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
          <div className="brand-mark" title="ECE Studio 3D">
            <Cpu size={14} />
          </div>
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
            className="tool-btn"
            onClick={() => void handleNewBoard()}
            title="New PCB Board"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={() => {
              if (!board) return;
              const demo = buildDemoStudioBoard(catalog);
              handleBoardChange(demo, true);
              showToast("Loaded 3D Demo Board");
            }}
            title="Load 3D demo circuit with real KiCad components"
          >
            Demo
          </button>

          <div className="divider" />

          <button
            type="button"
            className={`tool-btn ${tool === "select" && !armedPart ? "active" : ""}`}
            onClick={() => {
              setTool("select");
              setArmedPart(null);
            }}
          >
            <MousePointer2 size={13} /> Select
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "trace" ? "active" : ""}`}
            onClick={() => {
              setTool("trace");
              setArmedPart(null);
            }}
          >
            <Waypoints size={13} /> Trace
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "via" ? "active" : ""}`}
            onClick={() => {
              setTool("via");
              setArmedPart(null);
            }}
          >
            <CircleDot size={13} /> Via
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "delete" ? "active" : ""}`}
            onClick={() => {
              setTool("delete");
              setArmedPart(null);
            }}
            title="Delete mode"
          >
            <Trash2 size={13} />
          </button>

          <div className="divider" />

          <button
            type="button"
            className={`layer-btn ${activeLayer === "top" ? "top-active" : ""}`}
            onClick={() => setActiveLayer("top")}
          >
            <span className="layer-dot" style={{ background: "var(--copper-top)" }} />
            Top
          </button>
          <button
            type="button"
            className={`layer-btn ${activeLayer === "bottom" ? "bottom-active" : ""}`}
            onClick={() => setActiveLayer("bottom")}
          >
            <span className="layer-dot" style={{ background: "var(--copper-bottom)" }} />
            Bottom
          </button>
        </div>

        <div className="topbar-section">
          <select
            className="board-select"
            style={{ width: 96 }}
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
            className="tool-btn"
            disabled={historyIdx <= 0}
            onClick={undo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={historyIdx >= history.length - 1}
            onClick={redo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            className={`tool-btn ${inspectorOpen ? "active" : ""}`}
            onClick={() => setInspectorOpen((o) => !o)}
            title="Toggle Inspector"
          >
            <PanelRight size={14} />
          </button>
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
        {/* Compact visual parts rail with real 3D rendered icons */}
        <aside className="parts-rail">
          <div className="rail-search-wrap">
            <input
              className="rail-search"
              placeholder="Search parts..."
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

        {/* Full-bleed 3D PCB Studio viewport */}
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
            onSelect={setSelected}
            onBoardChange={handleBoardChange}
            onPartPlaced={() => setArmedPart(null)}
            onCursorMove={setCursorMm}
          />

          <div className="viewport-overlay">
            <div className="hint-chip">
              {armedPart
                ? `Click board to place real 3D ${SHORT_LABELS[armedPart.slug] || armedPart.name} (Esc to cancel)`
                : tool === "trace"
                  ? `Click pads to route ${activeLayer} trace (double-click to finish)`
                  : tool === "via"
                    ? "Click board to place via hole"
                    : tool === "delete"
                      ? "Click a component or trace to delete"
                      : "Drag parts smoothly · Drag empty space to orbit · R rotates"}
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
        </main>

        {/* Collapsible minimal right Inspector */}
        {inspectorOpen && (
          <aside className="inspector">
            <div className="insp-section">
              <h4 className="insp-title">Selected</h4>
              {selectedComp ? (
                <div>
                  <div className="field">
                    <label>Reference</label>
                    <input
                      value={selectedComp.ref}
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
                    <label>Value</label>
                    <input
                      value={selectedComp.value}
                      onChange={(e) =>
                        handleBoardChange(
                          {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id ? { ...c, value: e.target.value } : c
                            ),
                          },
                          false
                        )
                      }
                    />
                  </div>
                  {selectedComp.catalogSlug === "led" && (
                    <>
                      <div className="field">
                        <label>LED Color</label>
                        <select
                          value={String(selectedComp.props?.ledColor || "#dc2626")}
                          onChange={(e) => {
                            const ledColor = e.target.value;
                            handleBoardChange(
                              {
                                ...board,
                                components: board.components.map((c) =>
                                  c.id === selectedComp.id
                                    ? { ...c, props: { ...c.props, ledColor } }
                                    : c
                                ),
                              },
                              true
                            );
                          }}
                        >
                          <option value="#dc2626">Red</option>
                          <option value="#16a34a">Green</option>
                          <option value="#2563eb">Blue</option>
                          <option value="#eab308">Yellow</option>
                        </select>
                      </div>
                      <label className="toggle-line">
                        <span>LED Glow (Preview)</span>
                        <input
                          type="checkbox"
                          checked={Boolean(selectedComp.props?.lit)}
                          onChange={(e) => {
                            const lit = e.target.checked;
                            handleBoardChange(
                              {
                                ...board,
                                components: board.components.map((c) =>
                                  c.id === selectedComp.id
                                    ? { ...c, props: { ...c.props, lit } }
                                    : c
                                ),
                              },
                              true
                            );
                          }}
                        />
                      </label>
                    </>
                  )}
                  <div className="row-btns">
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ flex: 1 }}
                      onClick={rotateSelected}
                    >
                      <RotateCw size={13} /> Rotate
                    </button>
                    <button type="button" className="btn-danger" onClick={deleteSelected}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ) : selected?.kind === "trace" ? (
                <button type="button" className="btn-danger" style={{ width: "100%" }} onClick={deleteSelected}>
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
                <input
                  type="checkbox"
                  checked={layers.topCopper}
                  onChange={(e) => setLayers((l) => ({ ...l, topCopper: e.target.checked }))}
                />
              </label>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "var(--copper-bottom)" }} />
                  Bottom Copper
                </span>
                <input
                  type="checkbox"
                  checked={layers.bottomCopper}
                  onChange={(e) => setLayers((l) => ({ ...l, bottomCopper: e.target.checked }))}
                />
              </label>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "#374151" }} />
                  Silkscreen
                </span>
                <input
                  type="checkbox"
                  checked={layers.silkscreen}
                  onChange={(e) => setLayers((l) => ({ ...l, silkscreen: e.target.checked }))}
                />
              </label>
              <label className="toggle-line">
                <span>
                  <span className="swatch" style={{ background: "#165a3d" }} />
                  3D Components
                </span>
                <input
                  type="checkbox"
                  checked={layers.components}
                  onChange={(e) => setLayers((l) => ({ ...l, components: e.target.checked }))}
                />
              </label>
            </div>

            <div className="insp-section">
              <h4 className="insp-title">Board</h4>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <div className="field">
                  <label>W (mm)</label>
                  <input
                    type="number"
                    min={30}
                    max={200}
                    value={board.board.widthMm}
                    onChange={(e) =>
                      handleBoardChange(
                        {
                          ...board,
                          board: {
                            ...board.board,
                            widthMm: Math.max(30, Number(e.target.value) || 82),
                          },
                        },
                        true
                      )
                    }
                  />
                </div>
                <div className="field">
                  <label>H (mm)</label>
                  <input
                    type="number"
                    min={30}
                    max={200}
                    value={board.board.heightMm}
                    onChange={(e) =>
                      handleBoardChange(
                        {
                          ...board,
                          board: {
                            ...board.board,
                            heightMm: Math.max(30, Number(e.target.value) || 56),
                          },
                        },
                        true
                      )
                    }
                  />
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: "100%", marginTop: 8 }}
                onClick={() => {
                  const demo = buildDemoStudioBoard(catalog);
                  handleBoardChange(demo, true);
                  showToast("Loaded demo 3D board");
                }}
              >
                Reset to Demo Board
              </button>
            </div>
          </aside>
        )}
      </div>

      <footer className="statusbar mono">
        <span className="status-ok">
          <span className="status-dot" />
          MySQL · X {cursorMm.x.toFixed(1)} · Y {cursorMm.y.toFixed(1)} mm · Snap:{" "}
          {snapMm === 0 ? "Smooth" : `${snapMm} mm`}
        </span>
        <span>
          {board.board.widthMm}×{board.board.heightMm} mm · {board.components.length} parts ·{" "}
          {board.traces.length} traces · Real KiCad 3D STEP
        </span>
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

export default App;
