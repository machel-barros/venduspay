
const express = require("express");
const crypto = require("crypto");
const db = require("../db");
const { requireAuth } = require("../middleware/auth");
const { createPayout } = require("../venduspay.service");

const router = express.Router();

const PAYMENT_METHODS = ["mpesa", "emola", "mkesh", "imali"];
const ACTIVE_STATUSES = ["pending", "processing"];

function getProviderReference(data) {
  return (
    data?.reference ||
    data?.payout?.reference ||
    data?.transaction_id ||
    data?.partner_transaction_id ||
    data?.id ||
    null
  );
}

// SOLICITAR LEVANTAMENTO
router.post("/", requireAuth, async (req, res) => {
  const amount = Number(req.body.amount);
  const paymentMethod = String(req.body.payment_method || "").toLowerCase();
  const phone = String(req.body.client_account_number || "").trim();
  const idempotencyKey =
    String(req.headers["idempotency-key"] || "").trim() || null;

  if (!Number.isFinite(amount) || amount < 50 || amount > 100000000) {
    return res.status(400).json({
      success: false,
      message: "O valor mínimo de levantamento é 50 MT."
    });
  }

  if (Math.round(amount * 100) !== amount * 100) {
    return res.status(400).json({
      success: false,
      message: "O valor deve ter no máximo duas casas decimais."
    });
  }

  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return res.status(400).json({
      success: false,
      message: "Método de pagamento inválido."
    });
  }

  if (!/^(\+258)?8[0-9]{8}$/.test(phone)) {
    return res.status(400).json({
      success: false,
      message: "Introduza um número móvel válido de Moçambique."
    });
  }

  if (idempotencyKey && idempotencyKey.length > 100) {
    return res.status(400).json({
      success: false,
      message: "Chave de idempotência demasiado longa."
    });
  }

  const client = await db.connect();
  let withdrawal;

  try {
    await client.query("BEGIN");

    const walletResult = await client.query(
      `SELECT id, currency, available_balance, pending_balance
       FROM wallets
       WHERE user_id = $1
       FOR UPDATE`,
      [req.user.id]
    );

    if (walletResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Carteira não encontrada."
      });
    }

    const wallet = walletResult.rows[0];

    if (wallet.currency !== "MZN") {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Os levantamentos VendusPay estão configurados em Meticais."
      });
    }

    if (idempotencyKey) {
      const previous = await client.query(
        `SELECT reference, amount, status
         FROM withdrawals
         WHERE idempotency_key = $1
         AND user_id = $2`,
        [idempotencyKey, req.user.id]
      );

      if (previous.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(200).json({
          success: true,
          message: "Este pedido já foi registado.",
          withdrawal: previous.rows[0]
        });
      }
    }

    const activeCount = await client.query(
      `SELECT COUNT(*)::int AS total
       FROM withdrawals
       WHERE user_id = $1
       AND status = ANY($2::varchar[])`,
      [req.user.id, ACTIVE_STATUSES]
    );

    if (activeCount.rows[0].total >= 3) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Já possui três levantamentos pendentes ou em processamento."
      });
    }

    if (Number(wallet.available_balance) < amount) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Saldo disponível insuficiente."
      });
    }

    const reference = "WDR-" + crypto.randomUUID();

    const withdrawalResult = await client.query(
      `INSERT INTO withdrawals
       (wallet_id, user_id, reference, idempotency_key,
        amount, currency, phone_number, payment_method, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
       RETURNING id, reference, amount, currency,
                 phone_number, payment_method, status, created_at`,
      [
        wallet.id,
        req.user.id,
        reference,
        idempotencyKey,
        amount.toFixed(2),
        wallet.currency,
        phone,
        paymentMethod
      ]
    );

    withdrawal = withdrawalResult.rows[0];

    await client.query(
      `UPDATE wallets
       SET available_balance = available_balance - $1,
           pending_balance = pending_balance + $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [amount.toFixed(2), wallet.id]
    );

    await client.query(
      `INSERT INTO wallet_transactions
       (wallet_id, reference, type, status, amount,
        currency, description, idempotency_key, metadata)
       VALUES ($1, $2, 'withdrawal', 'pending', $3,
               $4, $5, $6, $7::jsonb)`,
      [
        wallet.id,
        reference,
        amount.toFixed(2),
        wallet.currency,
        "Reserva para levantamento VendusPay",
        idempotencyKey,
        JSON.stringify({
          withdrawal_reference: reference,
          payment_method: paymentMethod,
          phone_number: phone
        })
      ]
    );

    await client.query("COMMIT");

  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "Este pedido já foi registado. Consulte o histórico."
      });
    }

    console.error("Erro ao reservar levantamento:", error.message);

    return res.status(500).json({
      success: false,
      message: "Não foi possível registar o levantamento."
    });

  } finally {
    client.release();
  }

  // ENVIAR PEDIDO À VENDUSPAY
  try {
    const payout = await createPayout({
      amount: Number(withdrawal.amount),
      payment_method: paymentMethod,
      client_account_number: phone
    });

    if (!payout.success) {
      if (payout.httpStatus >= 400 && payout.httpStatus < 500) {
        const refundClient = await db.connect();

        try {
          await refundClient.query("BEGIN");

          const locked = await refundClient.query(
            `SELECT wallet_id, amount
             FROM withdrawals
             WHERE reference = $1
             AND status = 'pending'
             FOR UPDATE`,
            [withdrawal.reference]
          );

          if (locked.rows.length > 0) {
            const item = locked.rows[0];

            await refundClient.query(
              `UPDATE wallets
               SET available_balance = available_balance + $1,
                   pending_balance = pending_balance - $1,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $2`,
              [item.amount, item.wallet_id]
            );

            await refundClient.query(
              `UPDATE withdrawals
               SET status = 'failed',
                   failure_reason = $1,
                   updated_at = CURRENT_TIMESTAMP
               WHERE reference = $2`,
              [
                `VendusPay recusou o pedido (HTTP ${payout.httpStatus}).`,
                withdrawal.reference
              ]
            );

            await refundClient.query(
              `UPDATE wallet_transactions
               SET status = 'failed'
               WHERE reference = $1`,
              [withdrawal.reference]
            );
          }

          await refundClient.query("COMMIT");

        } catch (refundError) {
          await refundClient.query("ROLLBACK").catch(() => {});
          console.error("Erro ao libertar reserva:", refundError.message);

        } finally {
          refundClient.release();
        }

        return res.status(502).json({
          success: false,
          message: "A VendusPay recusou o pedido. Consulte o histórico."
        });
      }

      await db.query(
        `UPDATE withdrawals
         SET status = 'processing',
             failure_reason = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE reference = $2`,
        [
          `Resposta incerta da VendusPay (HTTP ${payout.httpStatus}). Verificação necessária.`,
          withdrawal.reference
        ]
      );

      return res.status(202).json({
        success: true,
        message: "Pedido registado. O resultado está a ser verificado.",
        reference: withdrawal.reference,
        status: "processing"
      });
    }

    const providerReference = getProviderReference(payout.data);

    await db.query(
      `UPDATE withdrawals
       SET status = 'pending',
           venduspay_reference = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE reference = $2`,
      [providerReference, withdrawal.reference]
    );

    return res.status(201).json({
      success: true,
      message: "Pedido enviado à VendusPay e aguarda aprovação.",
      withdrawal: {
        ...withdrawal,
        status: "pending",
        venduspay_reference: providerReference
      }
    });

  } catch (error) {
    await db.query(
      `UPDATE withdrawals
       SET status = 'processing',
           failure_reason = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE reference = $2`,
      [error.message, withdrawal.reference]
    );

    console.error("Resultado VendusPay desconhecido:", error.message);

    return res.status(202).json({
      success: true,
      message: "Pedido registado. É necessário verificar o resultado junto da VendusPay.",
      reference: withdrawal.reference,
      status: "processing"
    });
  }
});

// LISTAR LEVANTAMENTOS
router.get("/", requireAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT reference, amount, currency, phone_number,
              payment_method, status, venduspay_reference,
              failure_reason, created_at, updated_at, completed_at
       FROM withdrawals
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id]
    );

    return res.json({
      success: true,
      withdrawals: result.rows
    });

  } catch (error) {
    console.error("Erro ao consultar levantamentos:", error.message);

    return res.status(500).json({
      success: false,
      message: "Não foi possível consultar os levantamentos."
    });
  }
});

// CONSULTAR LEVANTAMENTO INDIVIDUAL
router.get("/:reference", requireAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT reference, amount, currency, phone_number,
              payment_method, status, venduspay_reference,
              failure_reason, created_at, updated_at, completed_at
       FROM withdrawals
       WHERE reference = $1 AND user_id = $2`,
      [req.params.reference, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Levantamento não encontrado."
      });
    }

    return res.json({
      success: true,
      withdrawal: result.rows[0]
    });

  } catch (error) {
    console.error("Erro ao consultar levantamento:", error.message);

    return res.status(500).json({
      success: false,
      message: "Não foi possível consultar o levantamento."
    });
  }
});

module.exports = router;
