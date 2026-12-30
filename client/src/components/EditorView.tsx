import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CircleDot,
  Hand,
  MousePointer2,
  Redo2,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  BoardJson,
  CatalogComponent,
  CopperLayer,
  ProjectDetail,
  TracePoint,
} from "../../../shared/board";
import { buildLedStarterBoard } from "../editor/boardMath";
import { PcbCanvas, type EditorTool, type LayerVisibility } from "../editor/PcbCanvas";

interface EditorViewProps {
  project: ProjectDetail;
  catalog: CatalogComponent[];
  onBack: () => void;
  onSave: (title: string, board: BoardJson) => Promise<void>;
}

const CATEGORIES = [
  { id: "", label: "All" },
  { id: "power", label: "Power" },
  { id: "passive", label: "Passive" },
  { id: "semiconductor", label: "Diode/LED" },
  { id: "ic", label: "ICs" },
  { id: "connector", label: "IO" },
  { id: "mcu", label: "MCU" },
];

export const EditorView: React.FC<EditorViewProps> = ({
  project,
  catalog,
  onBack,
  onSave,
}) => {
  const [title, setTitle] = useState(project.title);
  const [board, setBoard] = useState<BoardJson>(project.boardJson);
  const [history, setHistory] = useState<BoardJson[]>([project.boardJson]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [tool, setTool] = useState<EditorTool>("select");
  const [activeLayer, setActiveLayer] = useState<CopperLayer>("top");
  const [armedPart, setArmedPart] = useState<CatalogComponent | null>(null);
  const [selected, setSelected] = useState<{
    kind: "component" | "trace" | "via";
    id: string;
  } | null>(null);
  const [zoom, setZoom] = useState(8);
  const [cursorMm, setCursorMm] = useState<TracePoint>({ x: 0, y: 0 });

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");

  const [layers, setLayers] = useState<LayerVisibility>({
    topCopper: true,
    bottomCopper: true,
    silkscreen: true,
    outline: true,
    grid: true,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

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
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setBoard(history[nextIdx]);
    setDirty(true);
  }, [history, historyIdx]);

  const redo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setBoard(history[nextIdx]);
    setDirty(true);
  }, [history, historyIdx]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      await onSave(title.trim() || "Untitled PCB", board);
      setDirty(false);
      showToast("Saved to MySQL!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }, [onSave, title, board, showToast]);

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
      } else if (e.key.toLowerCase() === "r" && selected?.kind === "component") {
        handleBoardChange(
          {
            ...board,
            components: board.components.map((c) =>
              c.id === selected.id ? { ...c, rotation: (c.rotation + 90) % 360 } : c
            ),
          },
          true
        );
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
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
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, undo, redo, selected, board, handleBoardChange]);

  const filteredParts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((part) => {
      if (category && part.category !== category) return false;
      if (!q) return true;
      return (
        part.name.toLowerCase().includes(q) ||
        part.slug.toLowerCase().includes(q) ||
        part.description.toLowerCase().includes(q)
      );
    });
  }, [catalog, search, category]);

  const selectedComp =
    selected?.kind === "component"
      ? board.components.find((c) => c.id === selected.id) ?? null
      : null;

  const selectedTrace =
    selected?.kind === "trace"
      ? board.traces.find((t) => t.id === selected.id) ?? null
      : null;

  return (
    <div className="editor-shell">
      <header className="editor-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (!dirty || window.confirm("You have unsaved changes. Go back anyway?")) {
                onBack();
              }
            }}
          >
            <ArrowLeft size={16} />
          </button>
          <input
            className="editor-title-input"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
            aria-label="Project title"
          />

          <div className="toolbar-group">
            <button
              type="button"
              className={`tool-btn ${tool === "select" && !armedPart ? "active" : ""}`}
              onClick={() => {
                setTool("select");
                setArmedPart(null);
              }}
              title="Select & Move"
            >
              <MousePointer2 size={14} /> Select
            </button>
            <button
              type="button"
              className={`tool-btn ${tool === "pan" ? "active" : ""}`}
              onClick={() => {
                setTool("pan");
                setArmedPart(null);
              }}
              title="Pan Canvas (or hold Space)"
            >
              <Hand size={14} /> Pan
            </button>
            <button
              type="button"
              className={`tool-btn ${tool === "trace" ? "active" : ""}`}
              onClick={() => {
                setTool("trace");
                setArmedPart(null);
              }}
              title="Draw Copper Trace"
            >
              <Waypoints size={14} /> Trace
            </button>
            <button
              type="button"
              className={`tool-btn ${tool === "via" ? "active" : ""}`}
              onClick={() => {
                setTool("via");
                setArmedPart(null);
              }}
              title="Place Via Hole"
            >
              <CircleDot size={14} /> Via
            </button>
            <button
              type="button"
              className={`tool-btn ${tool === "delete" ? "active" : ""}`}
              onClick={() => {
                setTool("delete");
                setArmedPart(null);
              }}
              title="Delete Item"
            >
              <Trash2 size={14} />
            </button>
          </div>

          <div className="toolbar-group">
            <button
              type="button"
              className={`layer-chip ${activeLayer === "top" ? "active-top" : ""}`}
              onClick={() => setActiveLayer("top")}
            >
              <span className="swatch" style={{ background: "var(--copper-top)", marginRight: 0 }} />
              Top
            </button>
            <button
              type="button"
              className={`layer-chip ${activeLayer === "bottom" ? "active-bottom" : ""}`}
              onClick={() => setActiveLayer("bottom")}
            >
              <span
                className="swatch"
                style={{ background: "var(--copper-bottom)", marginRight: 0 }}
              />
              Bottom
            </button>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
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
            className="tool-btn"
            onClick={() => setZoom((z) => Math.max(2.5, Number((z * 0.85).toFixed(2))))}
            title="Zoom Out"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={() => setZoom((z) => Math.min(36, Number((z * 1.18).toFixed(2))))}
            title="Zoom In"
          >
            <ZoomIn size={14} />
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleSave()}
            disabled={saving}
          >
            <Save size={14} /> {saving ? "Saving..." : dirty ? "Save*" : "Saved"}
          </button>
        </div>
      </header>

      <div className="editor-body">
        {/* Left Sidebar: Starter Component Library */}
        <aside className="sidebar">
          <div className="sidebar-header">Parts Library ({filteredParts.length})</div>
          <div className="sidebar-search">
            <input
              className="search-input"
              placeholder="Search resistor, LED, 555..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="category-pills">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id || "all"}
                  type="button"
                  className={`cat-pill ${category === c.id ? "active" : ""}`}
                  onClick={() => setCategory(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="parts-list">
            {filteredParts.map((part) => (
              <button
                key={part.slug}
                type="button"
                className={`part-item ${armedPart?.slug === part.slug ? "armed" : ""}`}
                onClick={() => {
                  if (armedPart?.slug === part.slug) {
                    setArmedPart(null);
                  } else {
                    setArmedPart(part);
                    setTool("select");
                  }
                }}
              >
                <div className="part-item-top">
                  <span className="part-name">{part.name}</span>
                  <span className="part-tag">{part.refPrefix}</span>
                </div>
                <span className="part-desc">{part.description}</span>
              </button>
            ))}
          </div>
        </aside>

        {/* Center 2D PCB Canvas */}
        <main className="canvas-stage">
          <PcbCanvas
            board={board}
            tool={tool}
            activeLayer={activeLayer}
            armedPart={armedPart}
            selectedId={selected}
            layers={layers}
            zoom={zoom}
            onZoomChange={setZoom}
            onSelect={setSelected}
            onBoardChange={handleBoardChange}
            onPartPlaced={() => setArmedPart(null)}
            onCursorMove={setCursorMm}
          />

          <div className="canvas-hud-top">
            <div className="hud-pill">
              {armedPart
                ? `Click board to place ${armedPart.name} (Esc cancels)`
                : tool === "trace"
                  ? `Trace mode (${activeLayer}): Click pads to route, Enter/Double-click to finish`
                  : tool === "via"
                    ? "Via mode: Click board to place plated hole"
                    : tool === "delete"
                      ? "Delete mode: Click any part, trace, or via"
                      : "Drag parts to move · R rotates · Wheel zooms · Space+drag pans"}
            </div>
          </div>

          {board.components.length === 0 && (
            <div className="canvas-empty-cta">
              <span style={{ color: "var(--text-muted)", fontSize: 13 }}>
                Empty board? Pick a part on the left or try a starter circuit:
              </span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const sample = buildLedStarterBoard(catalog);
                  handleBoardChange(sample, true);
                  showToast("Loaded LED + Resistor starter board!");
                }}
              >
                <Sparkles size={14} /> Load LED Starter
              </button>
            </div>
          )}
        </main>

        {/* Right Sidebar: Properties & Layers */}
        <aside className="sidebar sidebar-right">
          <div className="sidebar-header">Inspector</div>

          <div className="inspector-section">
            <h4>Selected Item</h4>
            {selectedComp ? (
              <div>
                <div className="field">
                  <label>Reference (e.g. R1, LED1)</label>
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
                  <label>Value / Part Label</label>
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
                  <div className="field">
                    <label>LED Color</label>
                    <select
                      value={String(selectedComp.props?.ledColor || "#ef4444")}
                      onChange={(e) => {
                        const color = e.target.value;
                        handleBoardChange(
                          {
                            ...board,
                            components: board.components.map((c) =>
                              c.id === selectedComp.id
                                ? { ...c, props: { ...c.props, ledColor: color } }
                                : c
                            ),
                          },
                          true
                        );
                      }}
                    >
                      <option value="#ef4444">Red</option>
                      <option value="#22c55e">Green</option>
                      <option value="#3b82f6">Blue</option>
                      <option value="#eab308">Yellow</option>
                    </select>
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() =>
                      handleBoardChange(
                        {
                          ...board,
                          components: board.components.map((c) =>
                            c.id === selectedComp.id
                              ? { ...c, rotation: (c.rotation + 90) % 360 }
                              : c
                          ),
                        },
                        true
                      )
                    }
                  >
                    <RotateCw size={14} /> Rotate 90°
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      handleBoardChange(
                        {
                          ...board,
                          components: board.components.filter((c) => c.id !== selectedComp.id),
                        },
                        true
                      );
                      setSelected(null);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ) : selectedTrace ? (
              <div>
                <div className="field">
                  <label>Net Name</label>
                  <input
                    value={selectedTrace.net}
                    onChange={(e) =>
                      handleBoardChange(
                        {
                          ...board,
                          traces: board.traces.map((t) =>
                            t.id === selectedTrace.id ? { ...t, net: e.target.value } : t
                          ),
                        },
                        false
                      )
                    }
                  />
                </div>
                <div className="field">
                  <label>Trace Width (mm)</label>
                  <input
                    type="number"
                    min="0.2"
                    max="4"
                    step="0.1"
                    value={selectedTrace.widthMm}
                    onChange={(e) =>
                      handleBoardChange(
                        {
                          ...board,
                          traces: board.traces.map((t) =>
                            t.id === selectedTrace.id
                              ? { ...t, widthMm: Math.max(0.2, Number(e.target.value) || 0.6) }
                              : t
                          ),
                        },
                        true
                      )
                    }
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-full"
                  onClick={() => {
                    handleBoardChange(
                      { ...board, traces: board.traces.filter((t) => t.id !== selectedTrace.id) },
                      true
                    );
                    setSelected(null);
                  }}
                >
                  <Trash2 size={14} /> Delete Trace
                </button>
              </div>
            ) : (
              <div className="hint-box">
                Click any component or copper trace on the board to edit its properties.
              </div>
            )}
          </div>

          <div className="inspector-section">
            <h4>Layer Visibility</h4>
            <label className="toggle-row">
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
            <label className="toggle-row">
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
            <label className="toggle-row">
              <span>
                <span className="swatch" style={{ background: "#f8fafc" }} />
                Silkscreen & Labels
              </span>
              <input
                type="checkbox"
                checked={layers.silkscreen}
                onChange={(e) => setLayers((l) => ({ ...l, silkscreen: e.target.checked }))}
              />
            </label>
            <label className="toggle-row">
              <span>
                <span className="swatch" style={{ background: "#fde047" }} />
                Board Outline
              </span>
              <input
                type="checkbox"
                checked={layers.outline}
                onChange={(e) => setLayers((l) => ({ ...l, outline: e.target.checked }))}
              />
            </label>
            <label className="toggle-row">
              <span>
                <span className="swatch" style={{ background: "#64748b" }} />
                Snap Grid
              </span>
              <input
                type="checkbox"
                checked={layers.grid}
                onChange={(e) => setLayers((l) => ({ ...l, grid: e.target.checked }))}
              />
            </label>
          </div>

          <div className="inspector-section">
            <h4>Board Settings</h4>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Width (mm)</label>
                <input
                  type="number"
                  min={20}
                  max={200}
                  value={board.board.widthMm}
                  onChange={(e) =>
                    handleBoardChange(
                      {
                        ...board,
                        board: {
                          ...board.board,
                          widthMm: Math.max(20, Number(e.target.value) || 80),
                        },
                      },
                      true
                    )
                  }
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Height (mm)</label>
                <input
                  type="number"
                  min={20}
                  max={200}
                  value={board.board.heightMm}
                  onChange={(e) =>
                    handleBoardChange(
                      {
                        ...board,
                        board: {
                          ...board.board,
                          heightMm: Math.max(20, Number(e.target.value) || 60),
                        },
                      },
                      true
                    )
                  }
                />
              </div>
            </div>
            <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
              <label>Grid Spacing</label>
              <select
                value={board.board.gridMm}
                onChange={(e) =>
                  handleBoardChange(
                    {
                      ...board,
                      board: { ...board.board, gridMm: Number(e.target.value) },
                    },
                    false
                  )
                }
              >
                <option value={2.54}>2.54 mm (standard 0.1&quot;)</option>
                <option value={1.27}>1.27 mm (half pitch)</option>
                <option value={1}>1.0 mm</option>
              </select>
            </div>
          </div>

          <div className="inspector-section">
            <h4>Coming Next (Week 2 & 3)</h4>
            <div className="hint-box">
              DRC error checks, Gerber export, and browser <strong>ngspice</strong> simulation plug
              directly into this same Board JSON.
            </div>
          </div>
        </aside>
      </div>

      <footer className="statusbar">
        <span>
          X: {cursorMm.x.toFixed(2)} mm · Y: {cursorMm.y.toFixed(2)} mm · Grid: {board.board.gridMm}{" "}
          mm
        </span>
        <span>
          Board: {board.board.widthMm} x {board.board.heightMm} mm · {board.components.length} parts ·{" "}
          {board.traces.length} traces · {board.vias.length} vias
        </span>
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
