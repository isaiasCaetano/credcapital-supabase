const { DatabaseSync } = require("node:sqlite");
const { config } = require("../src/config");
const { logger } = require("../src/logger");
const { MultiDb } = require("../src/db/multi_db");
const { AnbimaBrowserClient } = require("../src/services/anbima_browser");
const { DocumentProcessor } = require("../src/services/document_processor");
const { syncDocumentsForType } = require("../src/services/pipeline");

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

function parseArgs(argv) {
  const args = { assetType: "ALL", limit: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--asset-type" && argv[i + 1]) {
      args.assetType = String(argv[i + 1]).toUpperCase();
      i += 1;
    } else if (token === "--limit" && argv[i + 1]) {
      args.limit = Number(argv[i + 1]) || 0;
      i += 1;
    }
  }
  return args;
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

  const args = parseArgs(process.argv.slice(2));
  const types = args.assetType === "ALL" ? ["CRI", "CRA", "DEBENTURE"] : [args.assetType];

  const db = MultiDb.fromConfig(config, logger);
  await db.init();
  const anbima = new AnbimaBrowserClient(config, logger);
  await anbima.init();
  const documentProcessor = new DocumentProcessor(config, db, logger);

  try {
    for (const assetType of types) {
      await syncDocumentsForType({
        db,
        anbima,
        documentProcessor,
        assetType,
        logger,
        limit: args.limit
      });
    }
    registrarDownload(dbPath, TIPO, dataAnterior, dataFinal);
  } catch (error) {
    logger.error("Falha no sync de documentos", { error: error.message });
    process.exitCode = 1;
  } finally {
    await anbima.close();
    await db.close();
  }
}

main();
