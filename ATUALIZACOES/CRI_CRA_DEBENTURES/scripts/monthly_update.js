const { DatabaseSync } = require("node:sqlite");
const { config } = require("../src/config");
const { logger } = require("../src/logger");
const { MultiDb } = require("../src/db/multi_db");
const { runPipeline } = require("../src/services/pipeline");

const TIPO = "renda_fixa";

function garantirTabelaDownload(dbPath) {
  const sdb = new DatabaseSync(dbPath);
  sdb.exec(`
    CREATE TABLE IF NOT EXISTS DATA_DOWNLOAD_DADOS (
      ID_DATA_DOWNLOAD_DADOS INTEGER PRIMARY KEY AUTOINCREMENT,
      DATA_ANTERIOR          TEXT,
      DATA_FINAL             TEXT NOT NULL,
      TIPO                   TEXT NOT NULL
    )
  `);
  sdb.close();
}

function obterDataAnterior(dbPath, tipo) {
  const sdb = new DatabaseSync(dbPath);
  const row = sdb.prepare(
    "SELECT MAX(DATA_FINAL) AS ultima FROM DATA_DOWNLOAD_DADOS WHERE TIPO = ?"
  ).get(tipo);
  sdb.close();
  return row?.ultima || null;
}

function registrarDownload(dbPath, tipo, dataAnterior, dataFinal) {
  const sdb = new DatabaseSync(dbPath);
  sdb.prepare(
    "INSERT INTO DATA_DOWNLOAD_DADOS (DATA_ANTERIOR, DATA_FINAL, TIPO) VALUES (?, ?, ?)"
  ).run(dataAnterior, dataFinal, tipo);
  sdb.close();
}

async function main() {
  const dbPath = config.sqliteDbPath;
  garantirTabelaDownload(dbPath);
  const dataAnterior = obterDataAnterior(dbPath, TIPO) ?? "2026-03-23";
  const dataFinal = new Date().toISOString().split("T")[0];

  logger.info("Período do download", {
    DATA_ANTERIOR: dataAnterior || "(primeira execução)",
    DATA_FINAL: dataFinal,
    TIPO,
  });

  const db = MultiDb.fromConfig(config, logger);
  await db.init();
  try {
    await runPipeline({ config, db, logger, mode: "monthly" });
    registrarDownload(dbPath, TIPO, dataAnterior, dataFinal);
  } catch (error) {
    logger.error("Atualização mensal falhou", { error: error.message });
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}

main();
