
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("../db");
const { requireAuth, JWT_SECRET } = require("../middleware/auth");

const router = express.Router();
const pool = db.pool || db;

function signToken(user) {
  return jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

// REGISTAR CONTA
router.post("/register", async (req, res) => {
  try {
    const name = String(
      req.body?.name ?? req.body?.full_name ?? ""
    ).trim();

    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    const password = String(req.body?.password || "");

    const phoneDefault = req.body?.phone_default
      ? String(req.body.phone_default).trim()
      : null;

    const methodRaw = String(
      req.body?.default_method || "mpesa"
    ).toLowerCase();

    const allowedMethods = ["mpesa", "emola", "bim"];

    const defaultMethod = allowedMethods.includes(methodRaw)
      ? methodRaw
      : "mpesa";

    if (!name || !email || password.length < 6) {
      return res.status(400).json({
        error: "Nome, email e senha (minimo 6 caracteres) sao obrigatorios.",
      });
    }

    const exists = await pool.query(
      "SELECT id FROM users WHERE LOWER(email) = $1",
      [email]
    );

    if (exists.rows.length > 0) {
      return res.status(409).json({
        error: "Este email ja esta registado.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // O PostgreSQL gera automaticamente o BIGINT id.
    const inserted = await pool.query(
      `INSERT INTO users (
        full_name,
        email,
        password_hash,
        role,
        phone_default,
        default_method,
        is_active
      )
      VALUES ($1, $2, $3, 'user', $4, $5, TRUE)
      RETURNING
        id,
        full_name,
        email,
        role,
        phone_default,
        default_method,
        is_active,
        created_at`,
      [
        name,
        email,
        passwordHash,
        phoneDefault,
        defaultMethod,
      ]
    );

    const user = inserted.rows[0];
    const token = signToken(user);

    return res.status(201).json({
      token,
      user: {
        ...user,
        name: user.full_name,
      },
    });
  } catch (err) {
    console.error("Erro em /api/auth/register:", err);

    if (err.code === "23505") {
      return res.status(409).json({
        error: "Este email ja esta registado.",
      });
    }

    return res.status(500).json({
      error: "Erro ao criar conta.",
    });
  }
});

// INICIAR SESSAO
router.post("/login", async (req, res) => {
  try {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    const password = String(req.body?.password || "");

    if (!email || !password) {
      return res.status(400).json({
        error: "Email e senha sao obrigatorios.",
      });
    }

    const result = await pool.query(
      `SELECT
        id,
        full_name,
        email,
        password_hash,
        role,
        phone_default,
        default_method,
        is_active
      FROM users
      WHERE LOWER(email) = $1`,
      [email]
    );

    const user = result.rows[0];

    if (!user || !user.password_hash) {
      return res.status(401).json({
        error: "Email ou senha invalidos.",
      });
    }

    if (user.is_active === false) {
      return res.status(403).json({
        error: "Conta desativada.",
      });
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatches) {
      return res.status(401).json({
        error: "Email ou senha invalidos.",
      });
    }

    const token = signToken(user);

    delete user.password_hash;

    return res.json({
      token,
      user: {
        ...user,
        name: user.full_name,
      },
    });
  } catch (err) {
    console.error("Erro em /api/auth/login:", err);

    return res.status(500).json({
      error: "Erro ao iniciar sessao.",
    });
  }
});

// UTILIZADOR AUTENTICADO
router.get("/me", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        id,
        full_name,
        email,
        role,
        phone_default,
        default_method,
        is_active,
        created_at
      FROM users
      WHERE id = $1`,
      [req.user.sub]
    );

    const user = result.rows[0];

    if (!user) {
      return res.status(404).json({
        error: "Utilizador nao encontrado.",
      });
    }

    return res.json({
      user: {
        ...user,
        name: user.full_name,
      },
    });
  } catch (err) {
    console.error("Erro em /api/auth/me:", err);

    return res.status(500).json({
      error: "Erro ao carregar perfil.",
    });
  }
});

module.exports = router;
