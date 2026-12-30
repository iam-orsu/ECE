import React, { useState } from "react";
import { CircuitBoard, Cpu, FolderOpen, LogOut, Plus, Trash2 } from "lucide-react";
import type { ProjectSummary, UserSummary } from "../../../shared/board";

interface DashboardViewProps {
  user: UserSummary;
  projects: ProjectSummary[];
  onCreateProject: (title: string, description: string) => Promise<void>;
  onOpenProject: (id: number) => void;
  onDeleteProject: (id: number) => Promise<void>;
  onLogout: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  projects,
  onCreateProject,
  onOpenProject,
  onDeleteProject,
  onLogout,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreateProject(title.trim(), description.trim());
      setTitle("");
      setDescription("");
      setShowModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create project.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dashboard">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-badge" style={{ width: 30, height: 30 }}>
            <Cpu size={16} />
          </div>
          <strong>ECE Studio</strong>
          <span className="status-pill">V1 PCB Lab</span>
        </div>
        <div className="topbar-right">
          <span style={{ color: "var(--text-muted)", fontSize: 13 }}>Hi, {user.name}</span>
          <button type="button" className="btn btn-secondary" onClick={onLogout}>
            <LogOut size={14} /> Log Out
          </button>
        </div>
      </header>

      <main className="dash-content">
        <div className="dash-header">
          <div>
            <h2>Your PCB Boards</h2>
            <p>Design directly on a 2-layer board and save everything to MySQL.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
            <Plus size={15} /> New PCB Board
          </button>
        </div>

        {projects.length === 0 ? (
          <div className="empty-state">
            <CircuitBoard size={38} color="#38bdf8" />
            <h3>No boards yet</h3>
            <p>Create your first PCB project and start placing components right on the board.</p>
            <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
              <Plus size={15} /> Create First Board
            </button>
          </div>
        ) : (
          <div className="project-grid">
            {projects.map((p) => (
              <div key={p.id} className="project-card">
                <div className="project-preview">
                  {p.componentCount} parts · {p.traceCount} traces
                </div>
                <div>
                  <p className="project-title">{p.title}</p>
                  <div className="project-meta">
                    {p.description || "2-layer PCB project"} · Updated{" "}
                    {new Date(p.updatedAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="project-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => onOpenProject(p.id)}
                  >
                    <FolderOpen size={14} /> Open
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    title="Delete project"
                    onClick={() => {
                      if (window.confirm(`Delete "${p.title}"?`)) {
                        void onDeleteProject(p.id);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {showModal && (
        <div className="modal-backdrop" onClick={() => setShowModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Create New PCB Board</h3>
            {error && <div className="error-banner">{error}</div>}
            <form onSubmit={submitCreate}>
              <div className="field">
                <label htmlFor="proj-title">Board Name</label>
                <input
                  id="proj-title"
                  type="text"
                  placeholder="e.g. LED Blinker Lab 1"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <div className="field">
                <label htmlFor="proj-desc">Short Note (optional)</label>
                <input
                  id="proj-desc"
                  type="text"
                  placeholder="Simple 9V battery + resistor + LED"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? "Creating..." : "Create Board"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
