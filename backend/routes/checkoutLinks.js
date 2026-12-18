const express = require("express");
const router = express.Router();
const db = require("../db");
const { createPushPayment } = require("../venduspay.service");

const PAYMENT_METHODS = ["mpesa", "emola", "mkesh", "imali"];

// POST /api/checkout-links -> criar link (com opcao de valor livre pelo cliente)
router.post("/", async (req, res) => {
  const {
    title,
    slug,
    description = null,
    currency = "MZN",
    allow_custom_amount,
    allowCustomAmount,
    tiers,
  } = req.body || {};

  const customAmountEnabled = Boolean(allow_custom_amount ?? allowCustomAmount ?? false);

  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: "Titulo e obrigatorio." });
  }

  const hasTiers = Array.isArray(tiers) && tiers.length > 0;
  if (!hasTiers && !customAmountEnabled) {
    return res.status(400).json({ error: "Adiciona pelo menos 1 ticket ou ativa valor livre." });
  }

  const finalSlug = String(slug || title)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  if (!finalSlug) {
    return res.status(400).json({ error: "Slug invalido." });
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");

    const linkRes = await client.query(
      `INSERT INTO checkout_links (slug, title, description, currency, allow_custom_amount)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, slug, title, description, currency, allow_custom_amount`,
      [
        finalSlug,
        String(title).trim(),
        description ? String(description).trim() : null,
        currency,
        customAmountEnabled,
      ]
    );
    const link = linkRes.rows[0];

    if (hasTiers) {
      for (const tier of tiers) {
        const name = String(tier.name || "").trim();
        const price = Number(tier.price);
        const quantityTotal = Number(tier.quantity_total ?? tier.quantityTotal ?? 999999);
        const maxPerOrder = Number(tier.max_per_order ?? tier.maxPerOrder ?? 999999);

        if (!name || !Number.isFinite(price) || price < 0) {
          throw new Error("Cada item precisa de nome e preco >= 0.");
        }

        await client.query(
          `INSERT INTO ticket_tiers (checkout_link_id, name, price, quantity_total, max_per_order)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            link.id,
            name,
            price.toFixed(2),
            Number.isInteger(quantityTotal) && quantityTotal > 0 ? quantityTotal : 999999,
            Number.isInteger(maxPerOrder) && maxPerOrder > 0 ? maxPerOrder : 999999,
          ]
        );
      }
    }

    await client.query("COMMIT");
    return res.status(201).json(link);
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(409).json({ error: "Ja existe um link com esse slug. Escolhe outro." });
    }
    return res.status(400).json({ error: err.message || "Erro ao criar link." });
  } finally {
    client.release();
  }
});

// GET /api/checkout-links -> listar links criados
router.get("/", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, slug, title, description, currency, allow_custom_amount, is_active, created_at
       FROM checkout_links
       ORDER BY created_at DESC`
    );
    return res.json({ links: result.rows });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/checkout-links/:slug -> dados publicos do link
router.get("/:slug", async (req, res) => {
  try {
    const slug = String(req.params.slug || "").toLowerCase().trim();
    const linkRes = await db.query(
      `SELECT id, slug, title, description, currency, allow_custom_amount, is_active
       FROM checkout_links
       WHERE slug = $1`,
      [slug]
    );
    const link = linkRes.rows[0];
    if (!link || !link.is_active) {
      return res.status(404).json({ error: "Link de checkout nao encontrado ou inativo." });
    }

    const tiersRes = await db.query(
      `SELECT id, name, price, quantity_total, quantity_sold, max_per_order
       FROM ticket_tiers
       WHERE checkout_link_id = $1
       ORDER BY id ASC`,
      [link.id]
    );

    return res.json({
      slug: link.slug,
      title: link.title,
      description: link.description,
      currency: link.currency,
      allowCustomAmount: Boolean(link.allow_custom_amount),
      paymentMethods: PAYMENT_METHODS,
      tiers: tiersRes.rows,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// POST /api/checkout-links/:slug/pay -> criar pedido e disparar push C2B
router.post("/:slug/pay", async (req, res) => {
  const {
    customerName,
    customer_name,
    whatsappPhone,
    whatsapp_phone,
    whatsapp,
    phone,
    provider = "mpesa",
    payment_method,
    customAmount,
    custom_amount,
    selections,
  } = req.body || {};

  const cleanName = String(customerName ?? customer_name ?? "").trim();
  const cleanWhatsapp = String(whatsappPhone ?? whatsapp_phone ?? whatsapp ?? "").trim();
  const cleanPhone = String(phone || cleanWhatsapp || "").trim();
  const paymentMethod = String(provider || payment_method || "").toLowerCase().trim();
  const rawCustomAmount = Number(customAmount ?? custom_amount);

  if (!cleanName) {
    return res.status(400).json({ error: "Nome do cliente e obrigatorio." });
  }
  if (!/^(\+258)?[0-9]{9}$/.test(cleanWhatsapp)) {
    return res.status(400).json({ error: "Numero de WhatsApp invalido (ex.: 841234567)." });
  }
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return res.status(400).json({ error: "Opcao de pagamento invalida." });
  }
  if (!/^(\+258)?[0-9]{9}$/.test(cleanPhone)) {
    return res.status(400).json({ error: "Numero de pagamento invalido (ex.: 841234567)." });
  }

  const client = await db.connect();
  let orderId;
  let reference;
  let totalAmount = 0;
  let currency = "MZN";

  try {
    await client.query("BEGIN");

    const linkRes = await client.query(
      `SELECT id, title, currency, allow_custom_amount, is_active
       FROM checkout_links
       WHERE slug = $1`,
      [String(req.params.slug || "").toLowerCase().trim()]
    );
    const link = linkRes.rows[0];
    if (!link || !link.is_active) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Link de checkout invalido ou inativo." });
    }
    currency = link.currency;

    const items = [];

    if (link.allow_custom_amount) {
      if (!Number.isFinite(rawCustomAmount) || rawCustomAmount <= 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Informa um valor valido maior que zero." });
      }
      totalAmount = rawCustomAmount;
      items.push({ type: "custom_amount", label: link.title, qty: 1, unit_price: rawCustomAmount });
    } else {
      const tierRes = await client.query(
        `SELECT id, name, price
         FROM ticket_tiers
         WHERE checkout_link_id = $1
         ORDER BY id ASC
         LIMIT 1`,
        [link.id]
      );
      const defaultTier = tierRes.rows[0];

      for (const sel of Array.isArray(selections) ? selections : []) {
        const qty = Number(sel.qty || 0);
        if (!Number.isInteger(qty) || qty <= 0) continue;

        const foundRes = await client.query(
          `SELECT id, name, price
           FROM ticket_tiers
           WHERE id = $1 AND checkout_link_id = $2
           FOR UPDATE`,
          [Number(sel.tierId), link.id]
        );
        const tier = foundRes.rows[0];
        if (!tier) continue;

        const unitPrice = Number(tier.price);
        totalAmount += unitPrice * qty;
        items.push({ tier_id: tier.id, name: tier.name, unit_price: unitPrice, qty });
      }

      if (items.length === 0 && defaultTier) {
        const unitPrice = Number(defaultTier.price);
        totalAmount = unitPrice;
        items.push({ tier_id: defaultTier.id, name: defaultTier.name, unit_price: unitPrice, qty: 1 });
      }

      if (items.length === 0 || totalAmount <= 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Link sem valor configurado." });
      }
    }

    const orderRes = await client.query(
      `INSERT INTO ticket_orders
        (checkout_link_id, customer_name, whatsapp_phone, customer_phone, provider, items, total_amount, status)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'pending')
       RETURNING id`,
      [
        link.id,
        cleanName,
        cleanWhatsapp,
        cleanPhone,
        paymentMethod,
        JSON.stringify(items),
        totalAmount.toFixed(2),
      ]
    );
    orderId = orderRes.rows[0].id;
    reference = `TKT-${orderId}`;

    await client.query(
      `UPDATE ticket_orders SET payment_reference = $1 WHERE id = $2`,
      [reference, orderId]
    );

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    return res.status(400).json({ error: err.message || "Erro ao processar pedido." });
  } finally {
    client.release();
  }

  try {
    const providerRes = await createPushPayment({
      amount: totalAmount,
      payment_method: paymentMethod,
      client_account_number: cleanPhone,
    });

    if (!providerRes.success) {
      const errorMsg =
        providerRes.data?.message ||
        providerRes.data?.error ||
        `A VendusPay recusou o pedido (HTTP ${providerRes.httpStatus}).`;

      await db.query(
        `UPDATE ticket_orders SET status = 'failed', updated_at = NOW() WHERE id = $1`,
        [orderId]
      );

      return res.status(502).json({ error: errorMsg, orderId, reference });
    }

    const payload = providerRes.data?.data || providerRes.data || {};
    const partnerTransactionId = payload.partner_transaction_id || null;
    const providerTransactionId = payload.transaction_id || reference;

    await db.query(
      `UPDATE ticket_orders
       SET status = 'pending',
           partner_transaction_id = $1,
           payment_reference = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [partnerTransactionId, providerTransactionId, orderId]
    );

    return res.status(201).json({
      success: true,
      orderId,
      reference: providerTransactionId,
      partnerTransactionId,
      totalAmount: Number(totalAmount.toFixed(2)),
      currency,
      message: "Pedido enviado! Confirma o pagamento no telemovel com o PIN.",
    });
  } catch (err) {
    console.error("Erro ao disparar push na VendusPay (checkout):", err.message);
    await db.query(
      `UPDATE ticket_orders SET status = 'processing', updated_at = NOW() WHERE id = $1`,
      [orderId]
    );
    return res.status(202).json({
      success: true,
      orderId,
      reference,
      totalAmount: Number(totalAmount.toFixed(2)),
      currency,
      message: "Pedido registado. O estado esta a ser verificado junto da VendusPay.",
    });
  }
});



async function getPoolClient() {
  if (db && db.pool && typeof db.pool.connect === "function") return db.pool.connect();
  if (db && typeof db.connect === "function") return db.connect();
  if (typeof pool !== "undefined" && typeof pool.connect === "function") return pool.connect();
  throw new Error("Pool PostgreSQL indisponivel em routes/checkoutLinks.js");
}

router.delete("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "ID invalido." });
  }

  const client = await getPoolClient();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM ticket_tiers WHERE checkout_link_id = $1", [id]);
    const delRes = await client.query(
      "DELETE FROM checkout_links WHERE id = $1 RETURNING id, slug",
      [id]
    );
    await client.query("COMMIT");

    if (delRes.rowCount === 0) {
      return res.status(404).json({ error: "Checkout nao encontrado." });
    }
    return res.json({ deleted: true, link: delRes.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK");
    return res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

module.exports = router;
