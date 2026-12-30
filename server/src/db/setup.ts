import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import { STARTER_COMPONENTS } from "./seedComponents.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function runSetup() {
  const schemaPath = path.join(__dirname, "schema.sql");
  const schemaSql = await fs.readFile(schemaPath, "utf8");

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    multipleStatements: true,
  });

  try {
    console.log("Applying MySQL schema...");
    await conn.query(schemaSql);

    const dbName = process.env.DB_NAME || "ece_platform";
    await conn.query(`USE \`${dbName}\``);

    console.log(`Seeding ${STARTER_COMPONENTS.length} starter components...`);
    for (const part of STARTER_COMPONENTS) {
      await conn.query(
        `INSERT INTO components_catalog
          (slug, name, category, default_value, ref_prefix, description, footprint_json, spice_model_template, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           category = VALUES(category),
           default_value = VALUES(default_value),
           ref_prefix = VALUES(ref_prefix),
           description = VALUES(description),
           footprint_json = VALUES(footprint_json),
           spice_model_template = VALUES(spice_model_template),
           is_active = 1`,
        [
          part.slug,
          part.name,
          part.category,
          part.defaultValue,
          part.refPrefix,
          part.description,
          JSON.stringify(part.footprint),
          part.spiceModelTemplate,
        ]
      );
    }

    const [rows] = await conn.query("SELECT COUNT(*) AS count FROM components_catalog");
    const count = (rows as Array<{ count: number }>)[0]?.count ?? 0;
    console.log(`Done! components_catalog now has ${count} active components.`);
  } finally {
    await conn.end();
  }
}

runSetup().catch((err) => {
  console.error("Database setup failed:", err);
  process.exit(1);
});
