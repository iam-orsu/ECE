import React, { useCallback, useEffect, useState } from "react";
import type {
  BoardJson,
  CatalogComponent,
  ProjectDetail,
  ProjectSummary,
  UserSummary,
} from "../../shared/board";
import { api, getStoredToken, setStoredToken } from "./api";
import { AuthView } from "./components/AuthView";
import { DashboardView } from "./components/DashboardView";
import { EditorView } from "./components/EditorView";

export const App: React.FC = () => {
  const [booting, setBooting] = useState(true);
  const [dbHealthy, setDbHealthy] = useState<boolean | null>(null);
  const [user, setUser] = useState<UserSummary | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [catalog, setCatalog] = useState<CatalogComponent[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);

  const loadWorkspace = useCallback(async () => {
    const [projRes, catRes] = await Promise.all([api.listProjects(), api.listComponents()]);
    setProjects(projRes.projects);
    setCatalog(catRes.components);
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const health = await api.health();
        if (active) setDbHealthy(Boolean(health.ok && health.db));
      } catch {
        if (active) setDbHealthy(false);
      }

      if (getStoredToken()) {
        try {
          const meRes = await api.me();
          if (active) {
            setUser(meRes.user);
            await loadWorkspace();
          }
        } catch {
          setStoredToken(null);
        }
      }
      if (active) setBooting(false);
    };
    void init();
    return () => {
      active = false;
    };
  }, [loadWorkspace]);

  const handleAuthed = async (nextUser: UserSummary) => {
    setUser(nextUser);
    await loadWorkspace();
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setActiveProject(null);
    setProjects([]);
  };

  const handleCreateProject = async (title: string, description: string) => {
    const res = await api.createProject(title, description);
    setActiveProject(res.project);
    await loadWorkspace();
  };

  const handleOpenProject = async (id: number) => {
    const res = await api.getProject(id);
    setActiveProject(res.project);
  };

  const handleDeleteProject = async (id: number) => {
    await api.deleteProject(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
  };

  const handleSaveProject = async (title: string, board: BoardJson) => {
    if (!activeProject) return;
    await api.updateProject(activeProject.id, {
      title,
      boardJson: board,
      saveVersion: true,
    });
    setActiveProject((prev) =>
      prev
        ? {
            ...prev,
            title,
            boardJson: board,
            componentCount: board.components.length,
            traceCount: board.traces.length,
          }
        : null
    );
  };

  if (booting) {
    return (
      <div className="app-loading">
        <div className="spinner" />
        <span>Loading ECE Studio...</span>
      </div>
    );
  }

  if (!user) {
    return <AuthView dbHealthy={dbHealthy} onAuthed={(u) => void handleAuthed(u)} />;
  }

  if (activeProject) {
    return (
      <EditorView
        project={activeProject}
        catalog={catalog}
        onBack={() => {
          setActiveProject(null);
          void loadWorkspace();
        }}
        onSave={handleSaveProject}
      />
    );
  }

  return (
    <DashboardView
      user={user}
      projects={projects}
      onCreateProject={handleCreateProject}
      onOpenProject={(id) => void handleOpenProject(id)}
      onDeleteProject={handleDeleteProject}
      onLogout={handleLogout}
    />
  );
};

export default App;
