const db = require("./db");
(async () => {
  await db.query(`
    ALTER TABLE ticket_orders
      ADD COLUMN IF NOT EXISTS customer_name VARCHAR(160),
      ADD COLUMN IF NOT EXISTS whatsapp_phone VARCHAR(40)
  `);
  console.log("Colunas customer_name e whatsapp_phone prontas.");
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
