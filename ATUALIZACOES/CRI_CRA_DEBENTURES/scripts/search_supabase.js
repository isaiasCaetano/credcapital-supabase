const { config } = require("../src/config");
const { logger } = require("../src/logger");
const { MultiDb } = require("../src/db/multi_db");

async function main() {
  const term = process.argv[2];
  const limit = Number(process.argv[3] || 20);
  if (!term) {
    throw new Error("Uso: node scripts/search_supabase.js \"Sala Comercial\" [limit]");
  }
  if (!config.supabaseDbUrl) {
    throw new Error("SUPABASE_DB_URL não configurado no .env");
  }
  const db = MultiDb.fromConfig(config, logger);
  await db.init();
  try {
    const rows = await db.searchChunksReplica(term, limit);
    for (const row of rows) {
      // eslint-disable-next-line no-console
      console.log(
        `${row.asset_type} | ${row.asset_code} | doc=${row.document_id} | chunk=${row.chunk_index} | rank=${row.rank} | ${String(row.content || "").slice(0, 180)}`
      );
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err.message);
  process.exit(1);
});
