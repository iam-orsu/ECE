import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { pingDatabase, pool } from "./db/pool.js";
import authRoutes from "./routes/authRoutes.js";
import componentRoutes from "./routes/componentRoutes.js";
import projectRoutes from "./routes/projectRoutes.js";

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 4000);
const clientOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173";

app.use(cors({ origin: clientOrigin, credentials: true }));
app.use(express.json({ limit: "5mb" }));

app.get("/api/health", async (_req, res) => {
  try {
    const dbOk = await pingDatabase();
    res.json({ ok: true, db: dbOk, service: "ece-platform-server" });
  } catch (err) {
    console.error("Healthcheck DB error:", err);
    res.status(500).json({ ok: false, db: false, error: "Database connection failed." });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/components", componentRoutes);
app.use("/api/projects", projectRoutes);

app.get("/api/share/:token", async (req, res) => {
  const token = req.params.token.trim();
  if (!token) {
    res.status(400).json({ error: "Invalid share token." });
    return;
  }

  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.title, p.description, p.board_type, p.board_json, p.updated_at, s.permission
       FROM shared_links s
       JOIN projects p ON p.id = s.project_id
       WHERE s.share_token = ?
         AND (s.expires_at IS NULL OR s.expires_at > NOW())
       LIMIT 1`,
      [token]
    );
    const row = (rows as Array<{
      id: number;
      title: string;
      description: string;
      board_type: string;
      board_json: unknown;
      updated_at: Date;
      permission: string;
    }>)[0];

    if (!row) {
      res.status(404).json({ error: "Shared board not found or expired." });
      return;
    }

    res.json({
      project: {
        id: row.id,
        title: row.title,
        description: row.description,
        boardType: row.board_type,
        permission: row.permission,
        boardJson: typeof row.board_json === "string" ? JSON.parse(row.board_json) : row.board_json,
        updatedAt: row.updated_at.toISOString(),
      },
    });
  } catch (err) {
    console.error("Share view error:", err);
    res.status(500).json({ error: "Failed to load shared project." });
  }
});

app.listen(port, () => {
  console.log(`ECE Platform API listening on http://localhost:${port}`);
});
