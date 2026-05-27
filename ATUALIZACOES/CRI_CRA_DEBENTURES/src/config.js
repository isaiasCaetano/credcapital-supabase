const path = require("path");
const dotenv = require("dotenv");

const rootDir = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(rootDir, ".env") });

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return ["1", "true", "yes", "y"].includes(String(value).toLowerCase());
}

function parseNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const nowYear = new Date().getFullYear();
const minEndYear = parseNumber(process.env.MIN_END_YEAR, 2026);

const config = {
  rootDir,
  dataDir: path.join(rootDir, "data"),
  downloadDir: path.join(rootDir, "data", "downloads"),
  extractedDir: path.join(rootDir, "data", "extracted"),
  documentsDir: path.join(rootDir, "data", "documents"),
  sqliteDbPath: path.resolve(rootDir, process.env.SQLITE_DB_PATH || "./data/cvm_cri_cra_debentures.db"),
  supabaseDbUrl: process.env.SUPABASE_DB_URL || "",
  startYear: parseNumber(process.env.START_YEAR, 2021),
  endYear: Math.max(nowYear, minEndYear),
  chunkBytes: parseNumber(process.env.CHUNK_BYTES, 1024),
  headless: parseBoolean(process.env.PLAYWRIGHT_HEADLESS, true),
  anbimaPageSize: parseNumber(process.env.ANBIMA_PAGE_SIZE, 100),
  anbimaMaxPages: parseNumber(process.env.ANBIMA_MAX_PAGES, 0),
  anbimaEnrichLimitPerRun: parseNumber(process.env.ANBIMA_ENRICH_LIMIT_PER_RUN, 0),
  downloadTimeoutMs: parseNumber(process.env.DOWNLOAD_TIMEOUT_MS, 120000),
  httpRetries: parseNumber(process.env.HTTP_RETRIES, 3),
  forceRedownload: parseBoolean(process.env.FORCE_REDOWNLOAD, false),
  cvmBaseUrls: {
    CRA: "https://dados.cvm.gov.br/dados/SECURIT/DOC/INF_MENSAL_CRA/DADOS/inf_mensal_cra_{year}.zip",
    CRI: "https://dados.cvm.gov.br/dados/SECURIT/DOC/INF_MENSAL_CRI/DADOS/inf_mensal_cri_{year}.zip"
  },
  anbimaUrls: {
    certificadoRecebiveis: "https://data.anbima.com.br/certificado-de-recebiveis",
    debentures: "https://data.anbima.com.br/debentures",
    debenturesBusca: "https://data.anbima.com.br/busca/debentures"
  }
};

module.exports = {
  config,
  parseBoolean,
  parseNumber
};
