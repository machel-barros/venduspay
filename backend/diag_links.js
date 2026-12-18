const db = require("./db");
(async () => {
  const links = await db.query("SELECT id, slug, title, is_active FROM checkout_links ORDER BY id DESC");
  console.log("LINKS:", links.rows);
  const tiers = await db.query("SELECT id, checkout_link_id, name, price, quantity_total, quantity_sold FROM ticket_tiers ORDER BY id ASC");
  console.log("TIERS:", tiers.rows);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
