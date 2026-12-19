require("dotenv").config();
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const db = require("./db");
const { requireAuth, JWT_SECRET } = require("./middleware/auth");
const { createPushPayment } = require("./venduspay.service");

const authRoutes = require("./routes/auth");
const payoutsRoutes = require("./routes/payouts");
const adminRoutes = require("./routes/admin");

const app = express();
const pool = db.pool || db;
const { ensureDatabaseSchema } = require("./initDb");
ensureDatabaseSchema(pool).catch((err) => console.error("[initDb] Falha crítica:", err));
const PORT = Number(process.env.PORT || 3000);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// Auth opcional para rotas de checkout-links que mantÃªm compatibilidade com testes sem token
function optionalAuth(req, _res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  if (!token) return next();
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = { id: payload.sub, email: payload.email, role: payload.role };
  } catch {
    // ignora token invÃ¡lido em rotas opcionais
  }
  return next();
}

// --- Rotas multi-utilizador, saldo e admin ---
app.use("/api/auth", authRoutes);
app.use("/api/payouts", payoutsRoutes);
app.use("/api/admin", adminRoutes);

// --- Helper idempotente: chamar quando o webhook confirmar pagamento ---
async function creditSaleToSellerLedger({
  checkoutLinkId,
  paymentReference,
  grossAmount,
  currency = "MZN",
  platformFeeBps = null,
}) {
  const amount = Number(grossAmount);
  if (!checkoutLinkId || !paymentReference || !Number.isFinite(amount) || amount <= 0) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const linkRes = await client.query(
      `SELECT id, owner_user_id, platform_fee_bps
       FROM checkout_links
       WHERE id = $1`,
      [checkoutLinkId]
    );
    const link = linkRes.rows[0];
    if (!link || !link.owner_user_id) {
      await client.query("COMMIT");
      return;
    }

    const bps =
      platformFeeBps !== null && platformFeeBps !== undefined
        ? Number(platformFeeBps)
        : Number(link.platform_fee_bps || 0);

    await client.query(
      `INSERT INTO ledger_entries (user_id, entry_type, amount, currency, reference_type, reference_id, note)
       VALUES ($1, 'sale_credit', $2, $3, 'payment', $4, 'Credito de venda confirmada')
       ON CONFLICT DO NOTHING`,
      [link.owner_user_id, amount.toFixed(2), currency, String(paymentReference)]
    );

    if (bps > 0) {
      const feeAmount = Number(((amount * bps) / 10000).toFixed(2));
      if (feeAmount > 0) {
        await client.query(
          `INSERT INTO ledger_entries (user_id, entry_type, amount, currency, reference_type, reference_id, note)
           VALUES ($1, 'platform_fee', $2, $3, 'payment', $4, 'Taxa da plataforma')
           ON CONFLICT DO NOTHING`,
          [link.owner_user_id, (-feeAmount).toFixed(2), currency, String(paymentReference)]
        );
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Erro ao creditar ledger_entries:", err);
    throw err;
  } finally {
    client.release();
  }
}

// --- Checkout links com posse por vendedor (e acesso total para admin) ---
app.get("/api/checkout-links", optionalAuth, async (req, res) => {
  try {
    let result;
    if (req.user && req.user.role !== "admin") {
      result = await pool.query(
        `SELECT * FROM checkout_links WHERE owner_user_id = $1 ORDER BY id DESC`,
        [req.user.id]
      );
    } else {
      result = await pool.query(`SELECT * FROM checkout_links ORDER BY id DESC`);
    }
    return res.json({ links: result.rows });
  } catch (err) {
    console.error("Erro em GET /api/checkout-links:", err);
    return res.status(500).json({ error: "Erro ao listar links." });
  }
});

app.get("/api/checkout-links/:slug", async (req, res) => {
  try {
    const slug = String(req.params.slug || "").trim();
    if (!slug) {
      return res.status(400).json({ error: "Slug invalido." });
    }

    const result = await pool.query(
      "SELECT * FROM checkout_links WHERE slug = $1 LIMIT 1",
      [slug]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Link nao encontrado." });
    }

    const link = result.rows[0];
    const tiersRes = await pool.query(
      `SELECT id, name, price, sort_order
       FROM checkout_link_tiers
       WHERE link_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [link.id]
    );

    return res.json({ link: { ...link, tiers: tiersRes.rows } });
  } catch (err) {
    console.error("Erro em GET /api/checkout-links/:slug:", err);
    return res.status(500).json({ error: "Erro ao carregar link." });
  }
});

app.post("/api/checkout-links", optionalAuth, async (req, res) => {
  try {
    const slug = String(req.body.slug || "").trim();
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const currency = String(req.body.currency || "MZN").trim() || "MZN";
    const allowCustomAmount = Boolean(
      req.body.allow_custom_amount ?? req.body.allowCustomAmount
    );
    const ownerUserId = req.user ? req.user.id : null;
    const rawFee = req.body.platform_fee_bps;
    const platformFeeBps =
      rawFee !== undefined && rawFee !== null && rawFee !== "" ? Number(rawFee) : 0;

    const rawAmount = req.body.amount;
    const amount =
      allowCustomAmount || rawAmount === "" || rawAmount === null || rawAmount === undefined
        ? null
        : Number(rawAmount);

    if (!slug || !title) {
      return res.status(400).json({ error: "Slug e titulo sao obrigatorios." });
    }
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
      return res.status(400).json({ error: "Preco invalido." });
    }
    if (!Number.isFinite(platformFeeBps) || platformFeeBps < 0) {
      return res.status(400).json({ error: "Taxa de plataforma invalida." });
    }

    const inserted = await pool.query(
      `INSERT INTO checkout_links
         (slug, title, description, amount, currency, allow_custom_amount, is_active, owner_user_id, platform_fee_bps)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, $8)
       RETURNING *`,
      [
        slug,
        title,
        description,
        amount,
        currency,
        allowCustomAmount,
        ownerUserId,
        Math.trunc(platformFeeBps),
      ]
    );

    const row = inserted.rows[0];
    const tiersInput = Array.isArray(req.body.tiers) ? req.body.tiers : [];
    const savedTiers = [];

    for (let i = 0; i < tiersInput.length; i++) {
      const t = tiersInput[i] || {};
      const tName = String(t.name || t.label || `Opcao ${i + 1}`).trim();
      const tPrice = Number(t.price ?? t.amount ?? 0);
      if (!Number.isFinite(tPrice) || tPrice < 0) continue;

      const tRes = await pool.query(
        `INSERT INTO checkout_link_tiers (link_id, name, price, sort_order)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, price, sort_order`,
        [row.id, tName, tPrice, i]
      );
      savedTiers.push(tRes.rows[0]);
    }

    return res.status(201).json({
      link: { ...row, tiers: savedTiers },
      slug: row.slug,
    });
  } catch (err) {
    if (err && err.code === "23505") {
      return res.status(409).json({ error: "Ja existe um link com esse slug." });
    }
    console.error("Erro em POST /api/checkout-links:", err);
    return res.status(500).json({ error: "Erro ao criar link." });
  }
});

app.post("/api/checkout-links/:slug/pay", async (req, res) => {
  try {
    const slug = String(req.params.slug || "").trim();
    if (!slug) {
      return res.status(400).json({ error: "Slug invalido." });
    }

    const linkRes = await pool.query(
      "SELECT * FROM checkout_links WHERE slug = $1 AND is_active = TRUE LIMIT 1",
      [slug]
    );
    if (linkRes.rows.length === 0) {
      return res.status(404).json({ error: "Link de checkout nao encontrado ou inativo." });
    }

    const link = linkRes.rows[0];
    const tiersRes = await pool.query(
      `SELECT id, name, price, sort_order
       FROM checkout_link_tiers
       WHERE link_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [link.id]
    );

    const body = req.body || {};
    const requestedAmount = Number(
      body.amount ?? body.custom_amount ?? body.customAmount ?? NaN
    );

    let finalAmount = null;
    if (link.allow_custom_amount) {
      if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
        return res.status(400).json({ error: "Informe um valor valido para este checkout." });
      }
      finalAmount = requestedAmount;
    } else if (body.tier_id !== undefined && body.tier_id !== null) {
      const tier = tiersRes.rows.find((t) => Number(t.id) === Number(body.tier_id));
      if (!tier) {
        return res.status(400).json({ error: "Opcao/tier invalida." });
      }
      finalAmount = Number(tier.price);
    } else if (link.amount !== null && link.amount !== undefined) {
      finalAmount = Number(link.amount);
    } else if (tiersRes.rows.length > 0) {
      finalAmount = Number(tiersRes.rows[0].price);
    } else if (Number.isFinite(requestedAmount) && requestedAmount > 0) {
      finalAmount = requestedAmount;
    }

    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return res.status(400).json({ error: "Valor do link nao configurado." });
    }

    const methodUpper = String(body.method || body.provider || "MPESA").trim().toUpperCase();
    const paymentMethod = methodUpper.toLowerCase();
    const allowedMethods = ["mpesa", "emola", "mkesh", "imali"];
    if (!allowedMethods.includes(paymentMethod)) {
      return res.status(400).json({ error: "Metodo de pagamento invalido. Use mpesa, emola, mkesh ou imali." });
    }

    const phone = String(body.phone || body.customer_phone || body.payer_phone || "").trim();
    if (!/^(\+258)?[0-9]{9}$/.test(phone)) {
      return res.status(400).json({ error: "Introduza um numero valido (9 digitos ou +258)." });
    }

    const customerName = String(body.customer_name || body.name || "").trim();
    const reference = `VP-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    let gatewayResponse = null;
    try {
      gatewayResponse = await createPushPayment({
        amount: finalAmount,
        payment_method: paymentMethod,
        client_account_number: phone,
      });
    } catch (gatewayErr) {
      console.error("Erro ao disparar push na VendusPay (checkout):", gatewayErr);
      return res.status(502).json({
        error: gatewayErr.message || "Falha ao iniciar pedido de pagamento na operadora.",
      });
    }

    console.log("[Checkout Push VendusPay]", {
      slug: link.slug,
      paymentMethod,
      phone,
      finalAmount,
      httpStatus: gatewayResponse?.httpStatus,
      success: gatewayResponse?.success,
      data: gatewayResponse?.data,
    });

    if (gatewayResponse && gatewayResponse.success === false) {
      const gatewayMsg =
        gatewayResponse.data?.message ||
        gatewayResponse.data?.error ||
        `A VendusPay recusou o pedido (HTTP ${gatewayResponse.httpStatus || "erro"}).`;
      return res.status(502).json({ error: gatewayMsg, gateway: gatewayResponse.data || null });
    }

    const payload = gatewayResponse?.data?.data || gatewayResponse?.data || {};
    const promptByMethod = {
      MPESA: "Aprova o pedido USSD no telemovel para concluir.",
      EMOLA: "Confirma o pedido no menu e-Mola no telemovel.",
      MKESH: "Valida a solicitacao mKesh no telemovel.",
      IMALI: "Conclui a autorizacao iMali no teu canal.",
    };

    return res.status(200).json({
      ok: true,
      status: "PENDING",
      requires_pin: false,
      reference,
      slug: link.slug,
      currency: link.currency || "MZN",
      amount: finalAmount,
      method: methodUpper,
      customer_name: customerName || null,
      phone: phone || null,
      instructions: promptByMethod[methodUpper] || "Confirma o pagamento no teu telemovel.",
      message: "Pedido de pagamento registado.",
    });
  } catch (err) {
    console.error("Erro em POST /api/checkout-links/:slug/pay:", err);
    return res.status(500).json({ error: "Erro ao processar pagamento do checkout." });
  }
});

app.delete("/api/checkout-links/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  try {
    const check = await pool.query("SELECT id, owner_user_id FROM checkout_links WHERE id = $1", [id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: "Link nao encontrado." });
    }
    const row = check.rows[0];
    if (req.user.role !== "admin" && row.owner_user_id !== req.user.id) {
      return res.status(403).json({ error: "Sem permissao para apagar este link." });
    }
    await pool.query("DELETE FROM checkout_links WHERE id = $1", [id]);
    return res.json({ deleted: true, id });
  } catch (err) {
    console.error("Erro em DELETE /api/checkout-links/:id:", err);
    return res.status(500).json({ error: "Erro ao apagar link." });
  }
});

// Exemplo de hook no webhook (substitui pelos campos reais do teu gateway):
app.post("/api/webhooks/payment-confirmed", async (req, res) => {
  try {
    const { checkout_link_id, payment_reference, amount, currency } = req.body || {};
    await creditSaleToSellerLedger({
      checkoutLinkId: checkout_link_id,
      paymentReference: payment_reference,
      grossAmount: amount,
      currency: currency || "MZN",
    });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: "Falha ao processar webhook." });
  }
});

app.use("/api/wallet", require("./routes/wallet"));
app.use("/api/deposits", require("./routes/deposits"));
app.use("/api/withdrawals", require("./routes/withdrawals"));

app.get("/.well-known/appspecific/com.chrome.devtools.json", (_req, res) => {
  res.status(204).end();
});

app.get("/api/_debug-db", async (_req, res) => {
  const raw = process.env.DATABASE_URL || "";
  let host = null;
  try {
    if (raw) host = new URL(raw).hostname;
  } catch {
    host = "INVALID_URL";
  }

  try {
    const r = await pool.query("SELECT 1 AS ok");
    return res.json({ ok: true, hasDatabaseUrl: Boolean(raw), host, db: r.rows[0] });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      hasDatabaseUrl: Boolean(raw),
      host,
      code: err.code || null,
      errno: err.errno || null,
      message: err.message,
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor ativo em http://0.0.0.0:${PORT}`);
});

