const express = require("express");
const db = require("../db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

// CONSULTAR CARTEIRA
router.get("/", requireAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, currency, available_balance, pending_balance, created_at
       FROM wallets
       WHERE user_id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Carteira não encontrada."
      });
    }

    return res.json({
      success: true,
      wallet: result.rows[0]
    });

  } catch (error) {
    console.error("Erro ao consultar carteira:", error.message);

    return res.status(500).json({
      success: false,
      message: "Não foi possível consultar a carteira."
    });
  }
});

// CONSULTAR HISTÓRICO DE TRANSAÇÕES
router.get("/transactions", requireAuth, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT
         reference,
         type,
         status,
         amount,
         currency,
         description,
         created_at,
         completed_at
       FROM wallet_transactions
       WHERE wallet_id = (
         SELECT id FROM wallets WHERE user_id = $1
       )
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id]
    );

    return res.json({
      success: true,
      transactions: result.rows
    });

  } catch (error) {
    console.error("Erro no histórico:", error.message);

    return res.status(500).json({
      success: false,
      message: "Não foi possível consultar o histórico."
    });
  }
});

module.exports = router;