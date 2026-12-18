const express = require("express");
const db = require("../db");
const { requireAuth, requireAdmin } = require("../middleware/auth");

const router = express.Router();
const pool = db.pool || db;

router.use(requireAuth, requireAdmin);

router.get("/sellers", async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        u.id,
        u.full_name AS name,
        u.email,
        u.role,
        u.phone_default,
        u.default_method,
        u.is_active,
        u.created_at,
        COUNT(DISTINCT cl.id)::int AS links_count,
        COALESCE(SUM(CASE WHEN le.entry_type = 'sale_credit' THEN le.amount ELSE 0 END), 0)::numeric(14,2) AS gross_revenue,
        COALESCE(SUM(CASE WHEN le.entry_type = 'platform_fee' THEN ABS(le.amount) ELSE 0 END), 0)::numeric(14,2) AS platform_fees,
        COALESCE(SUM(CASE WHEN le.entry_type IN ('sale_credit', 'platform_fee', 'payout_hold', 'payout_refund') THEN le.amount ELSE 0 END), 0)::numeric(14,2) AS available_balance,
        COALESCE(SUM(CASE WHEN le.entry_type = 'payout_paid' THEN le.amount ELSE 0 END), 0)::numeric(14,2) AS paid_total,
        COALESCE((
          SELECT SUM(pr.amount)::numeric(14,2)
          FROM payout_requests pr
          WHERE pr.user_id = u.id AND pr.status IN ('pending', 'gateway_withdrawn')
        ), 0)::numeric(14,2) AS pending_payout_amount
      FROM users u
      LEFT JOIN checkout_links cl ON cl.owner_user_id = u.id
      LEFT JOIN ledger_entries le ON le.user_id = u.id
      GROUP BY u.id
      ORDER BY gross_revenue DESC, u.id ASC
    `);

    return res.json({ sellers: result.rows });
  } catch (err) {
    console.error("Erro em /api/admin/sellers:", err);
    return res.status(500).json({ error: "Erro ao carregar faturamento dos vendedores." });
  }
});

router.get("/payouts", async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status).trim() : null;
    const params = [];
    let where = "";
    if (status && ["pending", "gateway_withdrawn", "paid", "rejected"].includes(status)) {
      params.push(status);
      where = "WHERE pr.status = $1";
    }

    const result = await pool.query(
      `SELECT
         pr.*,
         u.full_name AS seller_name,
         u.email AS seller_email
       FROM payout_requests pr
       JOIN users u ON u.id = pr.user_id
       ${where}
       ORDER BY pr.requested_at DESC`,
      params
    );

    return res.json({ payouts: result.rows });
  } catch (err) {
    console.error("Erro em /api/admin/payouts:", err);
    return res.status(500).json({ error: "Erro ao listar pedidos de saque." });
  }
});

// Passo 1 do Admin: registar que o valor foi sacado na plataforma responsavel pela API
router.patch("/payouts/:id/gateway-withdrawn", async (req, res) => {
  const id = Number(req.params.id);
  const ref = req.body.gateway_withdrawal_ref ? String(req.body.gateway_withdrawal_ref).trim() : null;

  try {
    const updated = await pool.query(
      `UPDATE payout_requests
       SET status = 'gateway_withdrawn',
           gateway_withdrawal_ref = COALESCE($2, gateway_withdrawal_ref),
           gateway_withdrawn_at = NOW(),
           processed_by = $3
       WHERE id = $1 AND status = 'pending'
       RETURNING *`,
      [id, ref, req.user.id]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ error: "Pedido nao encontrado ou nao esta pendente." });
    }
    return res.json({ payout: updated.rows[0] });
  } catch (err) {
    console.error("Erro em gateway-withdrawn:", err);
    return res.status(500).json({ error: "Erro ao registar saque na API." });
  }
});

// Passo 2 do Admin: confirmar que o vendedor foi pago manualmente
router.patch("/payouts/:id/mark-paid", async (req, res) => {
  const id = Number(req.params.id);
  const manualRef = req.body.manual_payout_ref ? String(req.body.manual_payout_ref).trim() : null;
  const note = req.body.admin_note ? String(req.body.admin_note).trim() : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const updated = await client.query(
      `UPDATE payout_requests
       SET status = 'paid',
           manual_payout_ref = COALESCE($2, manual_payout_ref),
           admin_note = COALESCE($3, admin_note),
           processed_at = NOW(),
           processed_by = $4
       WHERE id = $1 AND status IN ('pending', 'gateway_withdrawn')
       RETURNING *`,
      [id, manualRef, note, req.user.id]
    );

    if (updated.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Pedido nao encontrado ou ja encerrado." });
    }

    const payout = updated.rows[0];
    await client.query(
      `INSERT INTO ledger_entries (user_id, entry_type, amount, currency, reference_type, reference_id, note)
       VALUES ($1, 'payout_paid', $2, $3, 'payout_request', $4, 'Pagamento manual confirmado pelo admin')`,
      [payout.user_id, payout.amount, payout.currency, String(payout.id)]
    );

    await client.query("COMMIT");
    return res.json({ payout });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Erro em mark-paid:", err);
    return res.status(500).json({ error: "Erro ao marcar saque como pago." });
  } finally {
    client.release();
  }
});

// Rejeitar pedido e devolver o saldo ao vendedor
router.patch("/payouts/:id/reject", async (req, res) => {
  const id = Number(req.params.id);
  const note = req.body.admin_note ? String(req.body.admin_note).trim() : "Pedido rejeitado pelo admin";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const updated = await client.query(
      `UPDATE payout_requests
       SET status = 'rejected',
           admin_note = $2,
           processed_at = NOW(),
           processed_by = $3
       WHERE id = $1 AND status IN ('pending', 'gateway_withdrawn')
       RETURNING *`,
      [id, note, req.user.id]
    );

    if (updated.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Pedido nao encontrado ou ja encerrado." });
    }

    const payout = updated.rows[0];
    await client.query(
      `INSERT INTO ledger_entries (user_id, entry_type, amount, currency, reference_type, reference_id, note)
       VALUES ($1, 'payout_refund', $2, $3, 'payout_request', $4, $5)`,
      [payout.user_id, payout.amount, payout.currency, String(payout.id), note]
    );

    await client.query("COMMIT");
    return res.json({ payout });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Erro em reject:", err);
    return res.status(500).json({ error: "Erro ao rejeitar saque." });
  } finally {
    client.release();
  }
});

module.exports = router;