const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { ensureDir } = require("../utils/fs");

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, "\"\"")}"`;
}

class SQLiteTarget {
  constructor(dbPath, logger) {
    this.dbPath = dbPath;
    this.logger = logger;
    ensureDir(path.dirname(dbPath));
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  async init() {
    this.ensureCoreSchema();
  }

  ensureCoreSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ingestion_runs (
        run_id TEXT PRIMARY KEY,
        run_mode TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        status TEXT NOT NULL,
        message TEXT
      );

      CREATE TABLE IF NOT EXISTS schema_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        changed_at TEXT NOT NULL,
        database_name TEXT NOT NULL,
        table_name TEXT NOT NULL,
        column_name TEXT NOT NULL,
        change_type TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS source_files (
        source_url TEXT PRIMARY KEY,
        asset_type TEXT NOT NULL,
        year INTEGER NOT NULL,
        etag TEXT,
        last_modified TEXT,
        file_sha256 TEXT,
        local_path TEXT,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_state (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS asset_master (
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        cetip_code TEXT,
        nome_devedor TEXT,
        emissor TEXT,
        setor TEXT,
        details_json TEXT,
        last_seen_at TEXT NOT NULL,
        anbima_checked_at TEXT,
        PRIMARY KEY (asset_type, asset_code)
      );

      CREATE TABLE IF NOT EXISTS asset_attributes (
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        attribute_key TEXT NOT NULL,
        attribute_value TEXT,
        source TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (asset_type, asset_code, attribute_key)
      );

      CREATE TABLE IF NOT EXISTS asset_documents (
        document_id TEXT PRIMARY KEY,
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        document_url TEXT NOT NULL UNIQUE,
        source_page_url TEXT,
        local_path TEXT,
        file_sha256 TEXT,
        downloaded_at TEXT NOT NULL,
        extraction_status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS document_text_chunks (
        chunk_id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        content_bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(document_id) REFERENCES asset_documents(document_id) ON DELETE CASCADE ON UPDATE CASCADE,
        UNIQUE(document_id, chunk_index)
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS document_text_chunks_fts
      USING fts5(asset_type, asset_code, content, content='document_text_chunks', content_rowid='chunk_id');

      CREATE TRIGGER IF NOT EXISTS document_text_chunks_ai AFTER INSERT ON document_text_chunks BEGIN
        INSERT INTO document_text_chunks_fts(rowid, asset_type, asset_code, content)
        VALUES (new.chunk_id, new.asset_type, new.asset_code, new.content);
      END;

      CREATE TRIGGER IF NOT EXISTS document_text_chunks_ad AFTER DELETE ON document_text_chunks BEGIN
        INSERT INTO document_text_chunks_fts(document_text_chunks_fts, rowid, asset_type, asset_code, content)
        VALUES ('delete', old.chunk_id, old.asset_type, old.asset_code, old.content);
      END;

      CREATE TRIGGER IF NOT EXISTS document_text_chunks_au AFTER UPDATE ON document_text_chunks BEGIN
        INSERT INTO document_text_chunks_fts(document_text_chunks_fts, rowid, asset_type, asset_code, content)
        VALUES ('delete', old.chunk_id, old.asset_type, old.asset_code, old.content);
        INSERT INTO document_text_chunks_fts(rowid, asset_type, asset_code, content)
        VALUES (new.chunk_id, new.asset_type, new.asset_code, new.content);
      END;
    `);
  }

  getTableColumns(tableName) {
    const stmt = this.db.prepare(`PRAGMA table_info(${quoteIdent(tableName)})`);
    const rows = stmt.all();
    return new Set(rows.map((r) => r.name));
  }

  async ensureDynamicTable(tableName, columns) {
    const baseColumns = {
      _SYS_ROW_HASH: "TEXT PRIMARY KEY",
      _SYS_SOURCE_FILE: "TEXT",
      _SYS_ASSET_TYPE: "TEXT",
      _SYS_YEAR: "INTEGER",
      _SYS_INGESTED_AT: "TEXT"
    };

    const dynamicColumns = {};
    for (const columnName of Object.keys(columns)) {
      dynamicColumns[columnName] = "TEXT";
    }

    const createColumns = { ...baseColumns, ...dynamicColumns };
    const createSql = Object.entries(createColumns)
      .map(([name, definition]) => `${quoteIdent(name)} ${definition}`)
      .join(", ");

    this.db.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdent(tableName)} (${createSql});`);

    const existing = this.getTableColumns(tableName);
    for (const col of Object.keys(dynamicColumns)) {
      if (!existing.has(col)) {
        this.db.exec(`ALTER TABLE ${quoteIdent(tableName)} ADD COLUMN ${quoteIdent(col)} TEXT;`);
        await this.recordSchemaChange(tableName, col, "ADD_COLUMN");
      }
    }
  }

  async recordSchemaChange(tableName, columnName, changeType) {
    const stmt = this.db.prepare(`
      INSERT INTO schema_changes(changed_at, database_name, table_name, column_name, change_type)
      VALUES (?, 'sqlite', ?, ?, ?)
    `);
    stmt.run(new Date().toISOString(), tableName, columnName, changeType);
  }

  async upsertIngestionRun(run) {
    const stmt = this.db.prepare(`
      INSERT INTO ingestion_runs(run_id, run_mode, started_at, ended_at, status, message)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        run_mode=excluded.run_mode,
        started_at=excluded.started_at,
        ended_at=excluded.ended_at,
        status=excluded.status,
        message=excluded.message
    `);
    stmt.run(run.run_id, run.run_mode, run.started_at, run.ended_at || null, run.status, run.message || null);
  }

  async getSourceFileState(sourceUrl) {
    const stmt = this.db.prepare("SELECT * FROM source_files WHERE source_url = ?");
    return stmt.get(sourceUrl) || null;
  }

  async upsertSourceFile(fileInfo) {
    const stmt = this.db.prepare(`
      INSERT INTO source_files(source_url, asset_type, year, etag, last_modified, file_sha256, local_path, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_url) DO UPDATE SET
        asset_type=excluded.asset_type,
        year=excluded.year,
        etag=excluded.etag,
        last_modified=excluded.last_modified,
        file_sha256=excluded.file_sha256,
        local_path=excluded.local_path,
        status=excluded.status,
        updated_at=excluded.updated_at
    `);
    stmt.run(
      fileInfo.source_url,
      fileInfo.asset_type,
      fileInfo.year,
      fileInfo.etag || null,
      fileInfo.last_modified || null,
      fileInfo.file_sha256 || null,
      fileInfo.local_path || null,
      fileInfo.status,
      fileInfo.updated_at || new Date().toISOString()
    );
  }

  async insertRawRow(tableName, row) {
    const columns = Object.keys(row);
    const placeholders = columns.map(() => "?").join(", ");
    const sql = `
      INSERT OR REPLACE INTO ${quoteIdent(tableName)} (${columns.map(quoteIdent).join(", ")})
      VALUES (${placeholders})
    `;
    this.db.prepare(sql).run(...columns.map((c) => row[c]));
  }

  async upsertAssetMaster(asset) {
    const stmt = this.db.prepare(`
      INSERT INTO asset_master(asset_type, asset_code, cetip_code, nome_devedor, emissor, setor, details_json, last_seen_at, anbima_checked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_type, asset_code) DO UPDATE SET
        cetip_code=COALESCE(excluded.cetip_code, asset_master.cetip_code),
        nome_devedor=COALESCE(excluded.nome_devedor, asset_master.nome_devedor),
        emissor=COALESCE(excluded.emissor, asset_master.emissor),
        setor=COALESCE(excluded.setor, asset_master.setor),
        details_json=COALESCE(excluded.details_json, asset_master.details_json),
        last_seen_at=excluded.last_seen_at,
        anbima_checked_at=COALESCE(excluded.anbima_checked_at, asset_master.anbima_checked_at)
    `);
    stmt.run(
      asset.asset_type,
      asset.asset_code,
      asset.cetip_code || null,
      asset.nome_devedor || null,
      asset.emissor || null,
      asset.setor || null,
      asset.details_json ? JSON.stringify(asset.details_json) : null,
      asset.last_seen_at || new Date().toISOString(),
      asset.anbima_checked_at || null
    );
  }

  async upsertAssetAttribute(attribute) {
    const stmt = this.db.prepare(`
      INSERT INTO asset_attributes(asset_type, asset_code, attribute_key, attribute_value, source, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_type, asset_code, attribute_key) DO UPDATE SET
        attribute_value=excluded.attribute_value,
        source=excluded.source,
        updated_at=excluded.updated_at
    `);
    stmt.run(
      attribute.asset_type,
      attribute.asset_code,
      attribute.attribute_key,
      attribute.attribute_value || null,
      attribute.source,
      attribute.updated_at || new Date().toISOString()
    );
  }

  async upsertDocument(document) {
    const stmt = this.db.prepare(`
      INSERT INTO asset_documents(document_id, asset_type, asset_code, document_url, source_page_url, local_path, file_sha256, downloaded_at, extraction_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(document_url) DO UPDATE SET
        document_id=excluded.document_id,
        asset_type=excluded.asset_type,
        asset_code=excluded.asset_code,
        source_page_url=COALESCE(excluded.source_page_url, asset_documents.source_page_url),
        local_path=COALESCE(excluded.local_path, asset_documents.local_path),
        file_sha256=COALESCE(excluded.file_sha256, asset_documents.file_sha256),
        extraction_status=excluded.extraction_status,
        downloaded_at=excluded.downloaded_at
    `);
    stmt.run(
      document.document_id,
      document.asset_type,
      document.asset_code,
      document.document_url,
      document.source_page_url || null,
      document.local_path || null,
      document.file_sha256 || null,
      document.downloaded_at || new Date().toISOString(),
      document.extraction_status || "pending"
    );
  }

  async setDocumentExtractionStatus(documentId, extractionStatus) {
    const stmt = this.db.prepare("UPDATE asset_documents SET extraction_status = ?, downloaded_at = ? WHERE document_id = ?");
    stmt.run(extractionStatus, new Date().toISOString(), documentId);
  }

  async replaceDocumentChunks(documentId, assetType, assetCode, chunks) {
    this.db.exec("BEGIN TRANSACTION;");
    try {
      const deleteStmt = this.db.prepare("DELETE FROM document_text_chunks WHERE document_id = ?");
      deleteStmt.run(documentId);
      const insertStmt = this.db.prepare(`
        INSERT INTO document_text_chunks(document_id, asset_type, asset_code, chunk_index, content, content_bytes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const now = new Date().toISOString();
      for (const row of chunks) {
        insertStmt.run(documentId, assetType, assetCode, row.chunk_index, row.content, row.content_bytes, now);
      }
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  async hasDocumentChunks(documentId) {
    const row = this.db.prepare("SELECT 1 AS ok FROM document_text_chunks WHERE document_id = ? LIMIT 1").get(documentId);
    return Boolean(row);
  }

  async getAssetsMissingDebtor(limit = 0) {
    let sql = `
      SELECT asset_type, asset_code, cetip_code
      FROM asset_master
      WHERE asset_type IN ('CRI', 'CRA')
        AND (nome_devedor IS NULL OR TRIM(nome_devedor) = '')
      ORDER BY last_seen_at DESC
    `;
    if (limit > 0) {
      sql += ` LIMIT ${Number(limit)}`;
    }
    return this.db.prepare(sql).all();
  }

  async getAssetsByType(assetType, limit = 0) {
    let sql = `
      SELECT asset_type, asset_code, cetip_code, nome_devedor, emissor, setor
      FROM asset_master
      WHERE asset_type = ?
      ORDER BY last_seen_at DESC
    `;
    if (limit > 0) {
      sql += ` LIMIT ${Number(limit)}`;
    }
    return this.db.prepare(sql).all(assetType);
  }

  async setState(key, value) {
    const stmt = this.db.prepare(`
      INSERT INTO sync_state(key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
    `);
    stmt.run(key, value, new Date().toISOString());
  }

  async getState(key) {
    const row = this.db.prepare("SELECT value FROM sync_state WHERE key = ?").get(key);
    return row ? row.value : null;
  }

  async searchChunks(term, limit = 20) {
    const stmt = this.db.prepare(`
      SELECT c.asset_type, c.asset_code, c.document_id, c.chunk_index, c.content
      FROM document_text_chunks_fts f
      JOIN document_text_chunks c ON c.chunk_id = f.rowid
      WHERE document_text_chunks_fts MATCH ?
      LIMIT ?
    `);
    return stmt.all(term, Number(limit));
  }

  async close() {
    this.db.close();
  }
}

module.exports = {
  SQLiteTarget
};
