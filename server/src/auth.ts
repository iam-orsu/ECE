import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { pool } from "./db/pool.js";

const JWT_SECRET = process.env.JWT_SECRET || "dev-only-change-me";
const AUTH_REQUIRED = process.env.AUTH_REQUIRED === "true";

let cachedGuestId: number | null = null;
let guestInitPromise: Promise<AuthPayload> | null = null;

async function getGuestUser(): Promise<AuthPayload> {
  if (cachedGuestId !== null) {
    return { userId: cachedGuestId, email: "guest@ecestudio.local", role: "student" };
  }
  if (guestInitPromise) {
    return guestInitPromise;
  }

  guestInitPromise = (async (): Promise<AuthPayload> => {
    const findGuest = async () => {
      const [rows] = await pool.query(
        "SELECT id, email, role FROM users WHERE email = ? LIMIT 1",
        ["guest@ecestudio.local"]
      );
      return (rows as Array<{ id: number; email: string; role: "student" | "admin" }>)[0] ?? null;
    };

    const existing = await findGuest();
    if (existing) {
      cachedGuestId = existing.id;
      return { userId: existing.id, email: existing.email, role: existing.role };
    }

    try {
      const [result] = await pool.query(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'student')",
        ["Guest Student", "guest@ecestudio.local", "guest-mode-no-password"]
      );
      const insertId = (result as { insertId: number }).insertId;
      cachedGuestId = insertId;
      return { userId: insertId, email: "guest@ecestudio.local", role: "student" as const };
    } catch (err: unknown) {
      const mysqlErr = err as { code?: string };
      if (mysqlErr.code === "ER_DUP_ENTRY") {
        const retry = await findGuest();
        if (retry) {
          cachedGuestId = retry.id;
          return { userId: retry.id, email: retry.email, role: retry.role };
        }
      }
      throw err;
    }
  })();

  try {
    return await guestInitPromise;
  } finally {
    guestInitPromise = null;
  }
}

export interface AuthPayload {
  userId: number;
  email: string;
  role: "student" | "admin";
}

export interface AuthedRequest extends Request {
  user?: AuthPayload;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
      req.user = decoded;
      next();
      return;
    } catch {
      if (AUTH_REQUIRED) {
        res.status(401).json({ error: "Invalid or expired session token." });
        return;
      }
    }
  }

  if (AUTH_REQUIRED) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  try {
    req.user = await getGuestUser();
    next();
  } catch (err) {
    console.error("Guest user setup error:", err);
    res.status(500).json({ error: "Could not initialize guest workspace." });
  }
}
