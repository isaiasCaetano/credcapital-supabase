const path = require("path");
const { parseCsvFile } = require("../utils/csv");
const { sha256String } = require("../utils/hash");
const { firstNonEmpty, normalizeTableName } = require("../utils/text");

const CETIP_CANDIDATE_COLUMNS = [
  "CODIGO_CETIP",
  "CODIGO_B3",
  "CODIGO",
  "CODIGO_ATIVO",
  "CD_CETIP",
  "CD_ATIVO",
  "ISIN"
];

function extractCetipCode(record) {
  for (const col of CETIP_CANDIDATE_COLUMNS) {
    if (record[col] && String(record[col]).trim()) {
      return String(record[col]).trim();
    }
  }

  for (const [key, value] of Object.entries(record)) {
    if (/_CETIP$|CODIGO_B3|^ISIN$/i.test(key) && value) {
      return String(value).trim();
    }
  }
  return "";
}

function extractDebtorName(record) {
  const keys = Object.keys(record);
  const debtorKey = keys.find((k) => /DEVEDOR|NOME_DEVEDOR/i.test(k));
  if (!debtorKey) {
    return "";
  }
  return firstNonEmpty([record[debtorKey]]);
}

class CvmIngestor {
  constructor(db, logger) {
    this.db = db;
    this.logger = logger;
  }

  buildRawTableName(prefix, assetType, sourceFile) {
    const fileName = path.parse(sourceFile).name;
    const normalized = normalizeTableName(fileName);
    return `${prefix}_${assetType.toLowerCase()}_${normalized}`;
  }

  async ingestCvmExtracted(extractedGroup) {
    for (const group of extractedGroup) {
      for (const filePath of group.extractedFiles) {
        if (!filePath.toLowerCase().endsWith(".csv")) {
          continue;
        }
        await this.ingestCvmCsv(filePath, group.assetType, group.year);
      }
    }
  }

  async ingestCvmCsv(filePath, assetType, year) {
    this.logger.info(`Ingerindo CSV CVM: ${filePath}`);
    const parsed = parseCsvFile(filePath);
    const tableName = this.buildRawTableName("raw_cvm", assetType, filePath);
    const columns = {};
    if (parsed.records.length > 0) {
      for (const col of Object.keys(parsed.records[0])) {
        columns[col] = "TEXT";
      }
    }

    await this.db.ensureDynamicTable(tableName, columns);

    let ingested = 0;
    for (const record of parsed.records) {
      const rowHash = sha256String(`${tableName}|${JSON.stringify(record)}`);
      const row = {
        _SYS_ROW_HASH: rowHash,
        _SYS_SOURCE_FILE: filePath,
        _SYS_ASSET_TYPE: assetType,
        _SYS_YEAR: year,
        _SYS_INGESTED_AT: new Date().toISOString(),
        ...record
      };
      await this.db.insertRawRow(tableName, row);
      ingested += 1;

      const cetipCode = extractCetipCode(record);
      if (cetipCode) {
        const debtor = extractDebtorName(record);
        await this.db.upsertAssetMaster({
          asset_type: assetType,
          asset_code: cetipCode,
          cetip_code: cetipCode,
          nome_devedor: debtor || null,
          details_json: { source: "CVM", table: tableName },
          last_seen_at: new Date().toISOString()
        });
      }
    }

    this.logger.info(`CSV ingerido ${filePath}`, { rows: ingested, tableName, encoding: parsed.encoding });
  }

  async ingestDebentureList(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      return;
    }
    const tableName = "raw_anbima_debentures_caracteristicas";
    const allColumns = {};
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        allColumns[String(key).toUpperCase()] = "TEXT";
      }
    }
    await this.db.ensureDynamicTable(tableName, allColumns);

    for (const row of rows) {
      const normalizedRow = {};
      for (const [key, value] of Object.entries(row)) {
        normalizedRow[String(key).toUpperCase()] = value === null || value === undefined ? null : String(value);
      }
      const code = firstNonEmpty([row.codigo_b3, row.codigoCetip, row.codigo, row.ativo]);
      const rowHash = sha256String(`${tableName}|${JSON.stringify(normalizedRow)}`);
      await this.db.insertRawRow(tableName, {
        _SYS_ROW_HASH: rowHash,
        _SYS_SOURCE_FILE: "ANBIMA_DEBENTURES_BUSCA",
        _SYS_ASSET_TYPE: "DEBENTURE",
        _SYS_YEAR: new Date().getFullYear(),
        _SYS_INGESTED_AT: new Date().toISOString(),
        ...normalizedRow
      });

      if (code) {
        await this.db.upsertAssetMaster({
          asset_type: "DEBENTURE",
          asset_code: code,
          cetip_code: code,
          emissor: firstNonEmpty([row.emissor]),
          setor: firstNonEmpty([row.setor]),
          details_json: { source: "ANBIMA_DEBENTURES_LIST" },
          last_seen_at: new Date().toISOString()
        });
      }
    }
  }
}

module.exports = {
  CvmIngestor,
  extractCetipCode
};
