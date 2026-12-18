const db = require("./db");
(async () => {
  await db.query(`
    ALTER TABLE ticket_orders
      ADD COLUMN IF NOT EXISTS partner_transaction_id VARCHAR(160),
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW()
  `);
  console.log("Colunas em ticket_orders verificadas!");
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
