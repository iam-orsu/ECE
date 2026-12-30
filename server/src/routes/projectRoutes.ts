import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { createEmptyBoard, type BoardJson } from "../../../shared/board.js";
import { requireAuth, type AuthedRequest } from "../auth.js";
import { pool } from "../db/pool.js";

const router = Router();

function parseBoard(raw: unknown): BoardJson {
  try {
    const parsed = typeof raw === "string" ? (JSON.parse(raw) as BoardJson) : (raw as BoardJson);
    if (!parsed || typeof parsed !== "object" || !parsed.board) {
      return createEmptyBoard();
    }
    return {
      ...createEmptyBoard(parsed.board.widthMm || 80, parsed.board.heightMm || 60),
      ...parsed,
      components: Array.isArray(parsed.components) ? parsed.components : [],
      traces: Array.isArray(parsed.traces) ? parsed.traces : [],
      vias: Array.isArray(parsed.vias) ? parsed.vias : [],
    };
  } catch {
    return createEmptyBoard();
  }
}

const createProjectSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(500).optional().default(""),
  boardJson: z.record(z.unknown()).optional(),
});

const updateProjectSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(500).optional(),
  isPublic: z.boolean().optional(),
  boardJson: z.record(z.unknown()).optional(),
  saveVersion: z.boolean().optional(),
  versionNote: z.string().trim().max(255).optional(),
});

router.get("/", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, title, description, board_type, board_json, is_public, created_at, updated_at
       FROM projects
       WHERE user_id = ?
       ORDER BY updated_at DESC`,
      [req.user!.userId]
    );

    const projects = (rows as Array<{
      id: number;
      title: string;
      description: string;
      board_type: "pcb" | "breadboard";
      board_json: unknown;
      is_public: number;
      created_at: Date;
      updated_at: Date;
    }>).map((row) => {
      const board = parseBoard(row.board_json);
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        boardType: row.board_type,
        isPublic: Boolean(row.is_public),
        componentCount: board.components?.length ?? 0,
        traceCount: board.traces?.length ?? 0,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      };
    });

    res.json({ projects });
  } catch (err) {
    console.error("List projects error:", err);
    res.status(500).json({ error: "Failed to load projects." });
  }
});

router.post("/", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Project title is required." });
    return;
  }

  const board = parsed.data.boardJson
    ? (parsed.data.boardJson as unknown as BoardJson)
    : createEmptyBoard();

  try {
    const [result] = await pool.query(
      `INSERT INTO projects (user_id, title, description, board_type, board_json)
       VALUES (?, ?, ?, 'pcb', ?)`,
      [req.user!.userId, parsed.data.title, parsed.data.description, JSON.stringify(board)]
    );
    const id = (result as { insertId: number }).insertId;

    await pool.query(
      `INSERT INTO project_versions (project_id, version_number, board_json, note)
       VALUES (?, 1, ?, 'Initial board')`,
      [id, JSON.stringify(board)]
    );

    const now = new Date().toISOString();
    res.status(201).json({
      project: {
        id,
        title: parsed.data.title,
        description: parsed.data.description,
        boardType: "pcb",
        isPublic: false,
        componentCount: board.components?.length ?? 0,
        traceCount: board.traces?.length ?? 0,
        boardJson: board,
        createdAt: now,
        updatedAt: now,
      },
    });
  } catch (err) {
    console.error("Create project error:", err);
    res.status(500).json({ error: "Failed to create project." });
  }
});

router.get("/:id", requireAuth, async (req: AuthedRequest, res) => {
  const projectId = Number(req.params.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    res.status(400).json({ error: "Invalid project ID." });
    return;
  }

  try {
    const [rows] = await pool.query(
      `SELECT id, user_id, title, description, board_type, board_json, is_public, created_at, updated_at
       FROM projects
       WHERE id = ? AND user_id = ?
       LIMIT 1`,
      [projectId, req.user!.userId]
    );
    const row = (rows as Array<{
      id: number;
      user_id: number;
      title: string;
      description: string;
      board_type: "pcb" | "breadboard";
      board_json: unknown;
      is_public: number;
      created_at: Date;
      updated_at: Date;
    }>)[0];

    if (!row) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    const board = parseBoard(row.board_json);
    res.json({
      project: {
        id: row.id,
        title: row.title,
        description: row.description,
        boardType: row.board_type,
        isPublic: Boolean(row.is_public),
        componentCount: board.components?.length ?? 0,
        traceCount: board.traces?.length ?? 0,
        boardJson: board,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      },
    });
  } catch (err) {
    console.error("Get project error:", err);
    res.status(500).json({ error: "Failed to load project." });
  }
});

router.put("/:id", requireAuth, async (req: AuthedRequest, res) => {
  const projectId = Number(req.params.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    res.status(400).json({ error: "Invalid project ID." });
    return;
  }

  const parsed = updateProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid project update payload." });
    return;
  }

  try {
    const [existingRows] = await pool.query(
      "SELECT id FROM projects WHERE id = ? AND user_id = ? LIMIT 1",
      [projectId, req.user!.userId]
    );
    if ((existingRows as Array<{ id: number }>).length === 0) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    const sets: string[] = [];
    const params: unknown[] = [];

    if (parsed.data.title !== undefined) {
      sets.push("title = ?");
      params.push(parsed.data.title);
    }
    if (parsed.data.description !== undefined) {
      sets.push("description = ?");
      params.push(parsed.data.description);
    }
    if (parsed.data.isPublic !== undefined) {
      sets.push("is_public = ?");
      params.push(parsed.data.isPublic ? 1 : 0);
    }
    if (parsed.data.boardJson !== undefined) {
      sets.push("board_json = ?");
      params.push(JSON.stringify(parsed.data.boardJson));
    }

    if (sets.length > 0) {
      params.push(projectId, req.user!.userId);
      await pool.query(
        `UPDATE projects SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`,
        params
      );
    }

    if (parsed.data.saveVersion && parsed.data.boardJson) {
      const jsonStr = JSON.stringify(parsed.data.boardJson);
      for (let attempt = 0; attempt < 3; attempt++) {
        const [maxRows] = await pool.query(
          "SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM project_versions WHERE project_id = ?",
          [projectId]
        );
        const nextVer = ((maxRows as Array<{ max_ver: number }>)[0]?.max_ver ?? 0) + 1;
        try {
          await pool.query(
            `INSERT INTO project_versions (project_id, version_number, board_json, note)
             VALUES (?, ?, ?, ?)`,
            [projectId, nextVer, jsonStr, parsed.data.versionNote || `Saved v${nextVer}`]
          );
          break;
        } catch (vErr: unknown) {
          const mysqlErr = vErr as { code?: string };
          if (mysqlErr.code !== "ER_DUP_ENTRY" || attempt === 2) {
            throw vErr;
          }
        }
      }
    }

    res.json({ ok: true, updatedAt: new Date().toISOString() });
  } catch (err) {
    console.error("Update project error:", err);
    res.status(500).json({ error: "Failed to save project." });
  }
});

router.delete("/:id", requireAuth, async (req: AuthedRequest, res) => {
  const projectId = Number(req.params.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    res.status(400).json({ error: "Invalid project ID." });
    return;
  }

  try {
    const [result] = await pool.query(
      "DELETE FROM projects WHERE id = ? AND user_id = ?",
      [projectId, req.user!.userId]
    );
    const affected = (result as { affectedRows: number }).affectedRows;
    if (affected === 0) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete project error:", err);
    res.status(500).json({ error: "Failed to delete project." });
  }
});

router.post("/:id/share", requireAuth, async (req: AuthedRequest, res) => {
  const projectId = Number(req.params.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    res.status(400).json({ error: "Invalid project ID." });
    return;
  }

  try {
    const [existingRows] = await pool.query(
      "SELECT id FROM projects WHERE id = ? AND user_id = ? LIMIT 1",
      [projectId, req.user!.userId]
    );
    if ((existingRows as Array<{ id: number }>).length === 0) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    const token = crypto.randomBytes(16).toString("hex");
    await pool.query(
      `INSERT INTO shared_links (project_id, share_token, permission)
       VALUES (?, ?, 'view')`,
      [projectId, token]
    );
    res.status(201).json({ shareToken: token });
  } catch (err) {
    console.error("Share project error:", err);
    res.status(500).json({ error: "Failed to create share link." });
  }
});

export default router;
