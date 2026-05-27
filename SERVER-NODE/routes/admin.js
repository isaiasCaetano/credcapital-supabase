// Rotas de admin: disparam jobs manualmente.
// Protegidas por token simples (header X-Cron-Token === CRON_AUTH_TOKEN).
const express = require("express");
const router = express.Router();

const atualizarFundos = require("../jobs/atualizar_fundos");
const indexarChunks = require("../jobs/indexar_chunks");

// Middleware de auth
router.use((req, res, next) => {
  const sent = req.header("X-Cron-Token") || req.query.token;
  if (!process.env.CRON_AUTH_TOKEN) {
    return res.status(500).json({ error: "CRON_AUTH_TOKEN não configurado no servidor" });
  }
  if (sent !== process.env.CRON_AUTH_TOKEN) {
    return res.status(401).json({ error: "token inválido" });
  }
  next();
});

// POST /admin/atualizar-fundos
// Body opcional: { mesAno: 202411 }   → default: mês anterior
router.post("/atualizar-fundos", async (req, res) => {
  const mesAno = req.body?.mesAno || null;
  console.log(`[admin] atualizar-fundos disparado (mesAno=${mesAno || "auto"})`);
  // Roda em background, responde imediatamente
  atualizarFundos.rodar({ mesAno }).catch((e) => {
    console.error(`[admin] atualizar-fundos falhou:`, e);
  });
  res.json({ status: "iniciado", mesAno: mesAno || "auto" });
});

// POST /admin/indexar-chunks
// Body opcional: { pasta: "/path/x", reset: false }
router.post("/indexar-chunks", async (req, res) => {
  const { pasta, reset = false } = req.body || {};
  console.log(`[admin] indexar-chunks disparado (pasta=${pasta || "default"} reset=${reset})`);
  indexarChunks.rodar({ pasta, reset }).catch((e) => {
    console.error(`[admin] indexar-chunks falhou:`, e);
  });
  res.json({ status: "iniciado" });
});

// GET /admin/status — diagnóstico rápido
router.get("/status", async (req, res) => {
  try {
    const { supabase } = require("../lib/supabase");
    const { data, error } = await supabase
      .from("fundos")
      .select("*", { count: "exact", head: true });
    if (error) throw error;
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      supabase_url: process.env.SUPABASE_URL,
      tables: { fundos_existe: !error },
    });
  } catch (e) {
    res.status(500).json({ status: "erro", message: e.message });
  }
});

module.exports = router;
