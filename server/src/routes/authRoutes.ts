import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { hashPassword, requireAuth, signToken, verifyPassword, type AuthedRequest } from "../auth.js";

const router = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(190),
  password: z.string().min(6).max(120),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(190),
  password: z.string().min(1).max(120),
});

router.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Please provide a valid name, email, and password (6+ chars)." });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const passwordHash = hashPassword(parsed.data.password);

  try {
    const [result] = await pool.query(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'student')",
      [parsed.data.name, email, passwordHash]
    );
    const insertId = (result as { insertId: number }).insertId;

    const token = signToken({ userId: insertId, email, role: "student" });
    res.status(201).json({
      token,
      user: {
        id: insertId,
        name: parsed.data.name,
        email,
        role: "student",
        createdAt: new Date().toISOString(),
      },
    });
  } catch (err: unknown) {
    const mysqlErr = err as { code?: string };
    if (mysqlErr.code === "ER_DUP_ENTRY") {
      res.status(409).json({ error: "An account with this email already exists." });
      return;
    }
    console.error("Register error:", err);
    res.status(500).json({ error: "Could not create account." });
  }
});

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Please enter a valid email and password." });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  try {
    const [rows] = await pool.query(
      "SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = ? LIMIT 1",
      [email]
    );
    const user = (rows as Array<{
      id: number;
      name: string;
      email: string;
      password_hash: string;
      role: "student" | "admin";
      created_at: Date;
    }>)[0];

    if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }

    const token = signToken({ userId: user.id, email: user.email, role: user.role });
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.created_at.toISOString(),
      },
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Login failed." });
  }
});

router.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT id, name, email, role, created_at FROM users WHERE id = ? LIMIT 1",
      [req.user!.userId]
    );
    const user = (rows as Array<{
      id: number;
      name: string;
      email: string;
      role: "student" | "admin";
      created_at: Date;
    }>)[0];

    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.created_at.toISOString(),
      },
    });
  } catch (err) {
    console.error("Me error:", err);
    res.status(500).json({ error: "Failed to load user profile." });
  }
});

export default router;
