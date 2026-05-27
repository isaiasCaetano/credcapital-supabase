const { config } = require("../src/config");
const { logger } = require("../src/logger");
const { MultiDb } = require("../src/db/multi_db");

async function main() {
  const term = process.argv[2];
  const limit = Number(process.argv[3] || 20);
  if (!term) {
    throw new Error("Uso: node scripts/search_sqlite.js \"Sala Comercial\" [limit]");
  }
  const db = MultiDb.fromConfig(config, logger);
  await db.init();
  try {
    const rows = await db.searchChunksPrimary(term, limit);
    for (const row of rows) {
      // eslint-disable-next-line no-console
      console.log(
        `${row.asset_type} | ${row.asset_code} | doc=${row.document_id} | chunk=${row.chunk_index} | ${String(row.content || "").slice(0, 180)}`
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
