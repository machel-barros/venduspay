const fs = require("fs");
const db = require("./db");

async function main() {
  const info = await db.query("SELECT current_database() AS db, current_schema() AS sc");
  console.log("Ligado a:", info.rows[0]);

  const sql = fs.readFileSync("checkout_links.sql", "utf8").replace(/^\uFEFF/, "");
  await db.query(sql);

  const chk = await db.query(
    "SELECT to_regclass('public.checkout_links') AS t1, to_regclass('public.ticket_tiers') AS t2, to_regclass('public.ticket_orders') AS t3"
  );
  console.log("Tabelas:", chk.rows[0]);
  process.exit(0);
}

main().catch((err) => {
  console.error("ERRO:", err.message);
  process.exit(1);
});

