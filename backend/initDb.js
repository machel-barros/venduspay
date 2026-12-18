import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SQL_FILES = [
  "database.sql",
  "wallet.sql",
  "deposits.sql",
  "withdrawals.sql",
  "checkout_links.sql",
  path.join("migrations", "002_multi_vendor_payouts.sql"),
];

export async function ensureDatabaseSchema(pool) {
  for (const relPath of SQL_FILES) {
    const fullPath = path.join(__dirname, relPath);
    if (!fs.existsSync(fullPath)) continue;

    const sql = fs.readFileSync(fullPath, "utf8").trim();
    if (!sql) continue;

    try {
      await pool.query(sql);
    } catch (err) {
      console.warn(`[initDb] Aviso em ${relPath}:`, err.message);
    }
  }
}
