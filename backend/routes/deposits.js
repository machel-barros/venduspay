const express = require("express");
const crypto = require("crypto");
const db = require("../db");
const { requireAuth } = require("../middleware/auth");
const { createPushPayment, getPaymentStatus } = require("../venduspay.service");

const router = express.Router();

const PAYMENT_METHODS = ["mpesa", "emola", "mkesh", "imali"];

async function creditDepositInTransaction({ depositId, partnerTransactionId, paymentReference, newStatus }) {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const lockedResult = depositId
      ? await client.query(
          `SELECT id, wallet_id, reference, amount, currency, status, payment_reference
           FROM deposits
           WHERE id = $1
           FOR UPDATE`,
          [depositId]
        )
      : await client.query(
          `SELECT id, wallet_id, reference, amount, currency, status, payment_reference
           FROM deposits
           WHERE partner_transaction_id = $1
           FOR UPDATE`,
          [partnerTransactionId]
        );

    if (lockedResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return { found: false };
    }

    const deposit = lockedResult.rows[0];

    if (["completed", "failed", "cancelled", "expired"].includes(deposit.status)) {
      await client.query("COMMIT");
      return { found: true, deposit, alreadyFinal: true };
    }

    const normalized = String(newStatus || "").toUpperCase();

    if (normalized === "SUCCESS") {
      const updated = await client.query(
        `UPDATE deposits
         SET status = 'completed',
             payment_reference = COALESCE($1, payment_reference),
             confirmed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING id, reference, amount, currency, payment_method, client_account_number,
                   status, partner_transaction_id, payment_reference, expiration_datetime,
                   created_at, confirmed_at`,
        [paymentReference || null, deposit.id]
      );

      await client.query(
        `UPDATE wallets
         SET available_balance = available_balance + $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [deposit.amount, deposit.wallet_id]
      );

      await client.query(
        `UPDATE wallet_transactions
         SET status = 'completed',
             completed_at = CURRENT_TIMESTAMP
         WHERE reference = $1`,
        [deposit.reference]
      );

      await client.query("COMMIT");
      return { found: true, deposit: updated.rows[0], alreadyFinal: false };
    }

    if (normalized === "FAILED" || normalized === "EXPIRED") {
      const finalStatus = normalized === "EXPIRED" ? "expired" : "failed";

      const updated = await client.query(
        `UPDATE deposits
         SET status = $1,
             payment_reference = COALESCE($2, payment_reference),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING id, reference, amount, currency, payment_method, client_account_number,
                   status, partner_transaction_id, payment_reference, expiration_datetime,
                   created_at, confirmed_at`,
        [finalStatus, paymentReference || null, deposit.id]
      );

      await client.query(
        `UPDATE wallet_transactions
         SET status = 'failed'
         WHERE reference = $1`,
        [deposit.reference]
      );

      await client.query("COMMIT");
      return { found: true, deposit: updated.rows[0], alreadyFinal: false };
    }

    await client.query("COMMIT");
    return { found: true, deposit, alreadyFinal: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// INICIAR DEPÓSITO (PUSH PAYMENT C2B)
router.post("/", requireAuth, async (req, res) => {
  const depositAmount = Number(req.body.amount);
  const paymentMethod = String(req.body.payment_method || "").toLowerCase();
  const accountNumber = String(req.body.client_account_number || "").trim();

  if (!Number.isFinite(depositAmount) || depositAmount < 10 || depositAmount > 100000000) {
    return res.status(400).json({
      success: false,
      message: "O valor mínimo de depósito é 10 MT.",
    });
  }

  if (Math.round(depositAmount * 100) !== depositAmount * 100) {
    return res.status(400).json({
      success: false,
      message: "O valor deve ter no máximo duas casas decimais.",
    });
  }

  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return res.status(400).json({
      success: false,
      message: "Método de pagamento inválido. Use mpesa, emola, mkesh ou imali.",
    });
  }

  if (!/^(\+258)?[0-9]{9}$/.test(accountNumber)) {
    return res.status(400).json({
      success: false,
      message: "Introduza um número de telefone ou conta iMali válido (9 dígitos).",
    });
  }

  let deposit;

  try {
    const walletResult = await db.query(
      "SELECT id, currency FROM wallets WHERE user_id = $1",
      [req.user.id]
    );

    if (walletResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Carteira não encontrada.",
      });
    }

    const wallet = walletResult.rows[0];
    const reference = "DEP-" + crypto.randomUUID();
    const formattedAmount = depositAmount.toFixed(2);

    const insertResult = await db.query(
      `INSERT INTO deposits
       (wallet_id, user_id, reference, amount, currency, payment_method, client_account_number, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
       RETURNING id, reference, amount, currency, payment_method, client_account_number, status, created_at`,
      [
        wallet.id,
        req.user.id,
        reference,
        formattedAmount,
        wallet.currency,
        paymentMethod,
        accountNumber,
      ]
    );

    deposit = insertResult.rows[0];

    await db.query(
      `INSERT INTO wallet_transactions
       (wallet_id, reference, type, status, amount, currency, description, metadata)
       VALUES ($1, $2, 'deposit', 'pending', $3, $4, $5, $6::jsonb)`,
      [
        wallet.id,
        reference,
        formattedAmount,
        wallet.currency,
        "Depósito via VendusPay Push C2B",
        JSON.stringify({
          deposit_reference: reference,
          payment_method: paymentMethod,
          client_account_number: accountNumber,
        }),
      ]
    );
  } catch (error) {
    console.error("Erro ao criar registo de depósito:", error);
    return res.status(500).json({
      success: false,
      message: "Não foi possível iniciar o depósito.",
      detail: error.message,
    });
  }

  // ENVIAR PEDIDO PUSH PAYMENT À VENDUSPAY
  try {
    const providerRes = await createPushPayment({
      amount: depositAmount,
      payment_method: paymentMethod,
      client_account_number: accountNumber,
    });

    if (!providerRes.success) {
      const errorMsg =
        providerRes.data?.message ||
        providerRes.data?.error ||
        `A VendusPay recusou o pedido (HTTP ${providerRes.httpStatus}).`;

      await db.query(
        `UPDATE deposits
         SET status = 'failed', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [deposit.id]
      );

      await db.query(
        `UPDATE wallet_transactions
         SET status = 'failed'
         WHERE reference = $1`,
        [deposit.reference]
      );

      return res.status(502).json({
        success: false,
        message: errorMsg,
      });
    }

    const payload = providerRes.data?.data || providerRes.data || {};
    const partnerTransactionId = payload.partner_transaction_id || null;
    const providerTransactionId = payload.transaction_id || null;
    const expirationDatetime = payload.expiration_datetime || null;

    const updatedResult = await db.query(
      `UPDATE deposits
       SET status = 'pending',
           partner_transaction_id = $1,
           payment_reference = $2,
           expiration_datetime = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4
       RETURNING id, reference, amount, currency, payment_method, client_account_number,
                 status, partner_transaction_id, payment_reference, expiration_datetime, created_at`,
      [partnerTransactionId, providerTransactionId, expirationDatetime, deposit.id]
    );

    return res.status(201).json({
      success: true,
      message: "Pedido enviado! Confirme o pagamento no seu telemóvel com o PIN.",
      deposit: updatedResult.rows[0],
    });
  } catch (error) {
    console.error("Erro na comunicação com a VendusPay (depósito):", error.message);

    await db.query(
      `UPDATE deposits
       SET status = 'processing', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [deposit.id]
    );

    return res.status(202).json({
      success: true,
      message: "Pedido registado. O estado está a ser verificado junto da VendusPay.",
      deposit: {
        ...deposit,
        status: "processing",
      },
    });
  }
});

// LISTAR DEPÓSITOS DO UTILIZADOR
router.get("/", requireAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT reference, amount, currency, payment_method, client_account_number,
              status, partner_transaction_id, payment_reference, expiration_datetime,
              created_at, updated_at, confirmed_at
       FROM deposits
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id]
    );

    return res.json({
      success: true,
      deposits: result.rows,
    });
  } catch (error) {
    console.error("Erro ao consultar depósitos:", error.message);

    return res.status(500).json({
      success: false,
      message: "Não foi possível consultar os depósitos.",
    });
  }
});

// CONSULTAR / SINCRONIZAR ESTADO DE UM DEPÓSITO NA VENDUSPAY
router.get("/:reference/status", requireAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, reference, amount, currency, payment_method, client_account_number,
              status, partner_transaction_id, payment_reference, expiration_datetime,
              created_at, confirmed_at
       FROM deposits
       WHERE reference = $1 AND user_id = $2`,
      [req.params.reference, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Depósito não encontrado.",
      });
    }

    const deposit = result.rows[0];

    if (["completed", "failed", "cancelled", "expired"].includes(deposit.status)) {
      return res.json({
        success: true,
        deposit,
      });
    }

    if (!deposit.partner_transaction_id) {
      return res.json({
        success: true,
        deposit,
        message: "Sem partner_transaction_id para consultar na VendusPay.",
      });
    }

    const statusRes = await getPaymentStatus({
      partner_transaction_id: deposit.partner_transaction_id,
      payment_type: "push",
    });

    if (!statusRes.success) {
      return res.json({
        success: true,
        deposit,
        message: "Não foi possível atualizar o estado neste momento.",
      });
    }

    const data = statusRes.data?.data || statusRes.data || {};
    const remoteStatus = String(data.status || "").toUpperCase();

    if (remoteStatus === "SUCCESS" || remoteStatus === "FAILED" || remoteStatus === "EXPIRED") {
      const updated = await creditDepositInTransaction({
        depositId: deposit.id,
        paymentReference: data.transaction_id || null,
        newStatus: remoteStatus,
      });

      return res.json({
        success: true,
        deposit: updated.deposit || deposit,
        left_time: data.left_time || null,
      });
    }

    return res.json({
      success: true,
      deposit,
      remote_status: remoteStatus || "PENDING",
      left_time: data.left_time || null,
    });
  } catch (error) {
    console.error("Erro ao sincronizar estado do depósito:", error.message);
    return res.status(500).json({
      success: false,
      message: "Erro ao verificar estado do depósito.",
    });
  }
});

module.exports = router;
module.exports.creditDepositInTransaction = creditDepositInTransaction;