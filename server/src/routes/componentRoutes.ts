import { Router } from "express";
import type { FootprintDefinition } from "../../../shared/board.js";
import { pool } from "../db/pool.js";

const router = Router();

function parseJson<T>(raw: unknown): T {
  if (typeof raw === "string") {
    return JSON.parse(raw) as T;
  }
  return raw as T;
}

router.get("/", async (req, res) => {
  const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
  const search = typeof req.query.q === "string" ? req.query.q.trim() : "";

  try {
    const clauses = ["is_active = 1"];
    const params: unknown[] = [];

    if (category) {
      clauses.push("category = ?");
      params.push(category);
    }

    if (search) {
      clauses.push("(name LIKE ? OR slug LIKE ? OR description LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const [rows] = await pool.query(
      `SELECT id, slug, name, category, default_value, ref_prefix, description,
              footprint_json, spice_model_template, model_3d_url
       FROM components_catalog
       WHERE ${clauses.join(" AND ")}
       ORDER BY FIELD(category, 'power', 'passive', 'semiconductor', 'ic', 'connector', 'mcu'), name ASC`,
      params
    );

    const components = (rows as Array<{
      id: number;
      slug: string;
      name: string;
      category: string;
      default_value: string;
      ref_prefix: string;
      description: string;
      footprint_json: unknown;
      spice_model_template: string | null;
      model_3d_url: string | null;
    }>).map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      category: row.category,
      defaultValue: row.default_value,
      refPrefix: row.ref_prefix,
      description: row.description,
      footprint: parseJson<FootprintDefinition>(row.footprint_json),
      spiceModelTemplate: row.spice_model_template,
      model3dUrl: row.model_3d_url,
    }));

    res.json({ components });
  } catch (err) {
    console.error("Components error:", err);
    res.status(500).json({ error: "Failed to load component catalog." });
  }
});

export default router;
