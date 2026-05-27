// Servidor HTTP que serve frontend (opcional) + roda jobs de atualização CVM.
// Pode ser hospedado em Vercel / Railway / Render / Fly.io / qualquer Node host.
//
// Uso local:
//   npm install
//   npm start                      # http://localhost:8080
//
// Endpoints:
//   GET  /                         status básico
//   GET  /admin/status             diagnóstico (precisa de X-Cron-Token)
//   POST /admin/atualizar-fundos   dispara job manual (precisa de X-Cron-Token)
//   POST /admin/indexar-chunks     dispara job manual (precisa de X-Cron-Token)
//
// Crons internos (controlados via CRON_ENABLED):
//   - CRON_ATUALIZAR_FUNDOS  default: '0 3 1 * *' (dia 1 do mês às 3h)

require("dotenv").config();
const express = require("express");
const cron = require("node-cron");

const adminRoutes = require("./routes/admin");
const atualizarFundos = require("./jobs/atualizar_fundos");

const app = express();
app.use(express.json({ limit: "1mb" }));

// CORS aberto pra simplicidade — endpoints de admin protegidos por token
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type, X-Cron-Token");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

app.get("/", (req, res) => {
  res.json({
    name: "credcapital-pipeline-node",
    status: "ok",
    timestamp: new Date().toISOString(),
    env: {
      supabase_url: process.env.SUPABASE_URL ? "configurado" : "AUSENTE",
      service_role_key: process.env.SUPABASE_SERVICE_ROLE_KEY ? "configurado" : "AUSENTE",
      cron_enabled: process.env.CRON_ENABLED === "true",
      cron_atualizar_fundos: process.env.CRON_ATUALIZAR_FUNDOS || "0 3 1 * *",
    },
  });
});

app.use("/admin", adminRoutes);

// ─── Crons internos ──────────────────────────────────────────────────────────
function inicializarCrons() {
  if (process.env.CRON_ENABLED !== "true") {
    console.log("[cron] desabilitado (CRON_ENABLED != 'true')");
    return;
  }

  const schedule = process.env.CRON_ATUALIZAR_FUNDOS || "0 3 1 * *";
  if (!cron.validate(schedule)) {
    console.error(`[cron] schedule inválido: ${schedule}`);
    return;
  }
  console.log(`[cron] atualizar-fundos agendado: '${schedule}' (timezone do servidor)`);
  cron.schedule(schedule, async () => {
    console.log(`[cron] disparado: atualizar-fundos`);
    try {
      const r = await atualizarFundos.rodar();
      console.log(`[cron] atualizar-fundos OK — mês ${r.mesAno} em ${r.segundos}s`);
    } catch (e) {
      console.error(`[cron] atualizar-fundos FALHOU:`, e.message);
    }
  });
}

// ─── Start ───────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || "8080", 10);
app.listen(PORT, () => {
  console.log(`╔══════════════════════════════════════════════════════════════╗`);
  console.log(`║  credcapital-pipeline-node  http://localhost:${PORT}`);
  console.log(`╚══════════════════════════════════════════════════════════════╝`);
  inicializarCrons();
});
