const express = require("express");
const db = require("../db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();
const pool = db.pool || db;

const ALLOWED_METHODS = new Set(["mpesa", "emola", "mkesh", "imali", "bim"]);
const MIN_PAYOUT = Number(process.env.MIN_PAYOUT_MZN || 100);

async function getUserBalanceSummary(client, userId) {
  const ledgerRes = await client.query(
    `SELECT
       COALESCE(SUM(CASE WHEN entry_type = 'sale_credit' THEN amount ELSE 0 END), 0)::numeric(14,2) AS gross_revenue,
       COALESCE(SUM(CASE WHEN entry_type = 'platform_fee' THEN ABS(amount) ELSE 0 END), 0)::numeric(14,2) AS platform_fees,
       COALESCE(SUM(CASE WHEN entry_type IN ('sale_credit', 'platform_fee', 'payout_hold', 'payout_refund') THEN amount ELSE 0 END), 0)::numeric(14,2) AS available_balance,
       COALESCE(SUM(CASE WHEN entry_type = 'payout_paid' THEN amount ELSE 0 END), 0)::numeric(14,2) AS paid_total
     FROM ledger_entries
     WHERE user_id = $1`,
    [userId]
  );

  const payoutsRes = await client.query(
    `SELECT
       COALESCE(SUM(CASE WHEN status IN ('pending', 'gateway_withdrawn') THEN amount ELSE 0 END), 0)::numeric(14,2) AS locked_in_payouts,
       COUNT(*) FILTER (WHERE status IN ('pending', 'gateway_withdrawn'))::int AS open_requests
     FROM payout_requests
     WHERE user_id = $1`,
    [userId]
  );

  return {
    ...ledgerRes.rows[0],
    ...payoutsRes.rows[0],
  };
}

router.get("/summary", requireAuth, async (req, res) => {
  try {
    const summary = await getUserBalanceSummary(pool, req.user.id);
    const history = await pool.query(
      `SELECT id, amount, currency, method, account_phone, status,
              gateway_withdrawal_ref, manual_payout_ref, admin_note,
              requested_at, processed_at
       FROM payout_requests
       WHERE user_id = $1
       ORDER BY requested_at DESC
       LIMIT 50`,
      [req.user.id]
    );
    return res.json({ summary, payouts: history.rows });
  } catch (err) {
    console.error("Erro em /api/payouts/summary:", err);
    return res.status(500).json({ error: "Erro ao consultar saldo e saques." });
  }
});

router.post("/request", requireAuth, async (req, res) => {
  const amount = Number(req.body.amount);
  const method = String(req.body.method || "").trim().toLowerCase();
  const accountPhone = String(req.body.account_phone || "").trim();

  if (!Number.isFinite(amount) || amount < MIN_PAYOUT) {
    return res.status(400).json({
      error: `Valor minimo de saque e ${MIN_PAYOUT} MZN.`,
    });
  }
  if (!ALLOWED_METHODS.has(method)) {
    return res.status(400).json({ error: "Metodo de saque invalido." });
  }
  if (!accountPhone) {
    return res.status(400).json({ error: "Numero ou conta de destino e obrigatorio." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [req.user.id]);

    const summary = await getUserBalanceSummary(client, req.user.id);
    const available = Number(summary.available_balance || 0);

    if (amount > available) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        error: `Saldo insuficiente. Disponivel: ${available.toFixed(2)} MZN.`,
      });
    }

    const payoutIns = await client.query(
      `INSERT INTO payout_requests (user_id, amount, currency, method, account_phone, status)
       VALUES ($1, $2, 'MZN', $3, $4, 'pending')
       RETURNING *`,
      [req.user.id, amount.toFixed(2), method, accountPhone]
    );

    const payout = payoutIns.rows[0];

    await client.query(
      `INSERT INTO ledger_entries (user_id, entry_type, amount, currency, reference_type, reference_id, note)
       VALUES ($1, 'payout_hold', $2, 'MZN', 'payout_request', $3, 'Saldo cativado por pedido de saque')`,
      [req.user.id, (-Math.abs(amount)).toFixed(2), String(payout.id)]
    );

    await client.query("COMMIT");
    return res.status(201).json({ payout });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Erro em /api/payouts/request:", err);
    return res.status(500).json({ error: "Erro ao solicitar saque." });
  } finally {
    client.release();
  }
});

module.exports = router;