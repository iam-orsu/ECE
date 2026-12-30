import dotenv from "dotenv";
import mysql from "mysql2/promise";

dotenv.config();

export const dbConfig = {
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "ece_platform",
};

export const pool = mysql.createPool({
  ...dbConfig,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

export async function pingDatabase(): Promise<boolean> {
  const [rows] = await pool.query("SELECT 1 AS ok");
  return Array.isArray(rows) && rows.length > 0;
}
