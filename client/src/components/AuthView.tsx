import React, { useState } from "react";
import { Cpu } from "lucide-react";
import { api, setStoredToken } from "../api";
import type { UserSummary } from "../../../shared/board";

interface AuthViewProps {
  dbHealthy: boolean | null;
  onAuthed: (user: UserSummary) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ dbHealthy, onAuthed }) => {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "register"
          ? await api.register(name, email, password)
          : await api.login(email, password);
      setStoredToken(res.token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand-row">
          <div className="brand-badge">
            <Cpu size={19} />
          </div>
          <h1>ECE Studio</h1>
        </div>
        <p className="auth-subtitle">
          Online 2D PCB designer and circuit lab built for engineering students.
        </p>

        <div className="auth-tabs">
          <button
            type="button"
            className={`auth-tab ${mode === "register" ? "active" : ""}`}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
          >
            Create Account
          </button>
          <button
            type="button"
            className={`auth-tab ${mode === "login" ? "active" : ""}`}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
          >
            Sign In
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <form onSubmit={handleSubmit}>
          {mode === "register" && (
            <div className="field">
              <label htmlFor="auth-name">Full Name</label>
              <input
                id="auth-name"
                type="text"
                placeholder="e.g. Vamsi"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              type="email"
              placeholder="student@college.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              placeholder={mode === "register" ? "At least 6 characters" : "Enter password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === "register" ? 6 : 1}
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={busy}>
            {busy ? "Please wait..." : mode === "register" ? "Start Designing" : "Sign In"}
          </button>
        </form>

        <div style={{ marginTop: 18, display: "flex", justifyContent: "center" }}>
          <span className="status-pill">
            <span className={`dot ${dbHealthy === true ? "ok" : dbHealthy === false ? "warn" : ""}`} />
            {dbHealthy === true
              ? "API & MySQL connected"
              : dbHealthy === false
                ? "API/MySQL offline"
                : "Checking backend..."}
          </span>
        </div>
      </div>
    </div>
  );
};
