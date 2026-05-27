const { config } = require("./src/config");
const { logger } = require("./src/logger");
const { MultiDb } = require("./src/db/multi_db");
const { runPipeline } = require("./src/services/pipeline");
const { ensureDir } = require("./src/utils/fs");

function parseArgs(argv) {
  const args = { mode: "full" };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--mode" && argv[i + 1]) {
      args.mode = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureDir(config.dataDir);
  ensureDir(config.downloadDir);
  ensureDir(config.extractedDir);
  ensureDir(config.documentsDir);

  const db = MultiDb.fromConfig(config, logger);
  await db.init();
  try {
    logger.info("Iniciando pipeline", {
      mode: args.mode,
      years: `${config.startYear}-${config.endYear}`,
      sqlite: config.sqliteDbPath,
      supabaseEnabled: Boolean(config.supabaseDbUrl)
    });
    await runPipeline({ config, db, logger, mode: args.mode });
    logger.info("Pipeline finalizado com sucesso");
  } catch (error) {
    logger.error("Pipeline finalizado com erro", { error: error.message });
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}

main();
