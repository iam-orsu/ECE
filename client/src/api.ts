import type {
  BoardJson,
  CatalogComponent,
  ProjectDetail,
  ProjectSummary,
  UserSummary,
} from "../../shared/board";

const TOKEN_KEY = "ece_studio_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api${path}`, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => request<{ ok: boolean; db: boolean }>("/health"),

  register: (name: string, email: string, password: string) =>
    request<{ token: string; user: UserSummary }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: UserSummary }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ user: UserSummary }>("/auth/me"),

  listComponents: (q = "", category = "") => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (category) params.set("category", category);
    const qs = params.toString();
    return request<{ components: CatalogComponent[] }>(`/components${qs ? `?${qs}` : ""}`);
  },

  listProjects: () => request<{ projects: ProjectSummary[] }>("/projects"),

  createProject: (title: string, description = "", boardJson?: BoardJson) =>
    request<{ project: ProjectDetail }>("/projects", {
      method: "POST",
      body: JSON.stringify({ title, description, boardJson }),
    }),

  getProject: (id: number) => request<{ project: ProjectDetail }>(`/projects/${id}`),

  updateProject: (
    id: number,
    payload: {
      title?: string;
      description?: string;
      boardJson?: BoardJson;
      saveVersion?: boolean;
      versionNote?: string;
    }
  ) =>
    request<{ ok: boolean; updatedAt: string }>(`/projects/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  deleteProject: (id: number) =>
    request<{ ok: boolean }>(`/projects/${id}`, { method: "DELETE" }),

  shareProject: (id: number) =>
    request<{ shareToken: string }>(`/projects/${id}/share`, { method: "POST" }),
};
