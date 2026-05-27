const { Pool } = require("pg");

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, "\"\"")}"`;
}

class PostgresTarget {
  constructor(connectionString, logger) {
    this.connectionString = connectionString;
    this.logger = logger;
    this.pool = new Pool({ connectionString });
  }

  async init() {
    await this.pool.query("CREATE EXTENSION IF NOT EXISTS pg_trgm;");
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ingestion_runs (
        run_id TEXT PRIMARY KEY,
        run_mode TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL,
        ended_at TIMESTAMPTZ,
        status TEXT NOT NULL,
        message TEXT
      );
      CREATE TABLE IF NOT EXISTS schema_changes (
        id BIGSERIAL PRIMARY KEY,
        changed_at TIMESTAMPTZ NOT NULL,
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
        updated_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sync_state (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS asset_master (
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        cetip_code TEXT,
        nome_devedor TEXT,
        emissor TEXT,
        setor TEXT,
        details_json JSONB,
        last_seen_at TIMESTAMPTZ NOT NULL,
        anbima_checked_at TIMESTAMPTZ,
        PRIMARY KEY (asset_type, asset_code)
      );
      CREATE TABLE IF NOT EXISTS asset_attributes (
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        attribute_key TEXT NOT NULL,
        attribute_value TEXT,
        source TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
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
        downloaded_at TIMESTAMPTZ NOT NULL,
        extraction_status TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS document_text_chunks (
        chunk_id BIGSERIAL PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES asset_documents(document_id) ON DELETE CASCADE ON UPDATE CASCADE,
        asset_type TEXT NOT NULL,
        asset_code TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        content_bytes INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        search_tsv TSVECTOR,
        UNIQUE(document_id, chunk_index)
      );
      CREATE INDEX IF NOT EXISTS idx_document_text_chunks_tsv ON document_text_chunks USING gin(search_tsv);
      CREATE OR REPLACE FUNCTION document_text_chunks_tsvector()
      RETURNS trigger AS $$
      BEGIN
        NEW.search_tsv := to_tsvector('portuguese', COALESCE(NEW.content, ''));
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_document_text_chunks_tsvector ON document_text_chunks;
      CREATE TRIGGER trg_document_text_chunks_tsvector
      BEFORE INSERT OR UPDATE ON document_text_chunks
      FOR EACH ROW EXECUTE FUNCTION document_text_chunks_tsvector();
    `);
  }

  async getTableColumns(tableName) {
    const result = await this.pool.query(
      `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = $1
      `,
      [tableName]
    );
    return new Set(result.rows.map((r) => r.column_name));
  }

  async ensureDynamicTable(tableName, columns) {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${quoteIdent(tableName)} (
        "_SYS_ROW_HASH" TEXT PRIMARY KEY,
        "_SYS_SOURCE_FILE" TEXT,
        "_SYS_ASSET_TYPE" TEXT,
        "_SYS_YEAR" INTEGER,
        "_SYS_INGESTED_AT" TIMESTAMPTZ
      )
    `);

    const existing = await this.getTableColumns(tableName);
    for (const column of Object.keys(columns)) {
      if (!existing.has(column)) {
        await this.pool.query(`ALTER TABLE ${quoteIdent(tableName)} ADD COLUMN ${quoteIdent(column)} TEXT`);
        await this.recordSchemaChange(tableName, column, "ADD_COLUMN");
      }
    }
  }

  async recordSchemaChange(tableName, columnName, changeType) {
    await this.pool.query(
      `
      INSERT INTO schema_changes(changed_at, database_name, table_name, column_name, change_type)
      VALUES (NOW(), 'supabase', $1, $2, $3)
      `,
      [tableName, columnName, changeType]
    );
  }

  async upsertIngestionRun(run) {
    await this.pool.query(
      `
      INSERT INTO ingestion_runs(run_id, run_mode, started_at, ended_at, status, message)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT(run_id) DO UPDATE SET
        run_mode = EXCLUDED.run_mode,
        started_at = EXCLUDED.started_at,
        ended_at = EXCLUDED.ended_at,
        status = EXCLUDED.status,
        message = EXCLUDED.message
      `,
      [run.run_id, run.run_mode, run.started_at, run.ended_at || null, run.status, run.message || null]
    );
  }

  async getSourceFileState(sourceUrl) {
    const result = await this.pool.query("SELECT * FROM source_files WHERE source_url = $1", [sourceUrl]);
    return result.rows[0] || null;
  }

  async upsertSourceFile(fileInfo) {
    await this.pool.query(
      `
      INSERT INTO source_files(source_url, asset_type, year, etag, last_modified, file_sha256, local_path, status, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT(source_url) DO UPDATE SET
        asset_type=EXCLUDED.asset_type,
        year=EXCLUDED.year,
        etag=EXCLUDED.etag,
        last_modified=EXCLUDED.last_modified,
        file_sha256=EXCLUDED.file_sha256,
        local_path=EXCLUDED.local_path,
        status=EXCLUDED.status,
        updated_at=EXCLUDED.updated_at
      `,
      [
        fileInfo.source_url,
        fileInfo.asset_type,
        fileInfo.year,
        fileInfo.etag || null,
        fileInfo.last_modified || null,
        fileInfo.file_sha256 || null,
        fileInfo.local_path || null,
        fileInfo.status,
        fileInfo.updated_at || new Date().toISOString()
      ]
    );
  }

  async insertRawRow(tableName, row) {
    const columns = Object.keys(row);
    const values = columns.map((c) => row[c]);
    const params = columns.map((_, i) => `$${i + 1}`).join(", ");
    const updates = columns
      .filter((c) => c !== "_SYS_ROW_HASH")
      .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
      .join(", ");
    const sql = `
      INSERT INTO ${quoteIdent(tableName)} (${columns.map(quoteIdent).join(", ")})
      VALUES (${params})
      ON CONFLICT("_SYS_ROW_HASH") DO UPDATE SET ${updates}
    `;
    await this.pool.query(sql, values);
  }

  async upsertAssetMaster(asset) {
    await this.pool.query(
      `
      INSERT INTO asset_master(asset_type, asset_code, cetip_code, nome_devedor, emissor, setor, details_json, last_seen_at, anbima_checked_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
      ON CONFLICT(asset_type, asset_code) DO UPDATE SET
        cetip_code=COALESCE(EXCLUDED.cetip_code, asset_master.cetip_code),
        nome_devedor=COALESCE(EXCLUDED.nome_devedor, asset_master.nome_devedor),
        emissor=COALESCE(EXCLUDED.emissor, asset_master.emissor),
        setor=COALESCE(EXCLUDED.setor, asset_master.setor),
        details_json=COALESCE(EXCLUDED.details_json, asset_master.details_json),
        last_seen_at=EXCLUDED.last_seen_at,
        anbima_checked_at=COALESCE(EXCLUDED.anbima_checked_at, asset_master.anbima_checked_at)
      `,
      [
        asset.asset_type,
        asset.asset_code,
        asset.cetip_code || null,
        asset.nome_devedor || null,
        asset.emissor || null,
        asset.setor || null,
        asset.details_json ? JSON.stringify(asset.details_json) : null,
        asset.last_seen_at || new Date().toISOString(),
        asset.anbima_checked_at || null
      ]
    );
  }

  async upsertAssetAttribute(attribute) {
    await this.pool.query(
      `
      INSERT INTO asset_attributes(asset_type, asset_code, attribute_key, attribute_value, source, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT(asset_type, asset_code, attribute_key) DO UPDATE SET
        attribute_value=EXCLUDED.attribute_value,
        source=EXCLUDED.source,
        updated_at=EXCLUDED.updated_at
      `,
      [
        attribute.asset_type,
        attribute.asset_code,
        attribute.attribute_key,
        attribute.attribute_value || null,
        attribute.source,
        attribute.updated_at || new Date().toISOString()
      ]
    );
  }

  async upsertDocument(document) {
    await this.pool.query(
      `
      INSERT INTO asset_documents(document_id, asset_type, asset_code, document_url, source_page_url, local_path, file_sha256, downloaded_at, extraction_status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT(document_url) DO UPDATE SET
        document_id=EXCLUDED.document_id,
        asset_type=EXCLUDED.asset_type,
        asset_code=EXCLUDED.asset_code,
        source_page_url=COALESCE(EXCLUDED.source_page_url, asset_documents.source_page_url),
        local_path=COALESCE(EXCLUDED.local_path, asset_documents.local_path),
        file_sha256=COALESCE(EXCLUDED.file_sha256, asset_documents.file_sha256),
        extraction_status=EXCLUDED.extraction_status,
        downloaded_at=EXCLUDED.downloaded_at
      `,
      [
        document.document_id,
        document.asset_type,
        document.asset_code,
        document.document_url,
        document.source_page_url || null,
        document.local_path || null,
        document.file_sha256 || null,
        document.downloaded_at || new Date().toISOString(),
        document.extraction_status || "pending"
      ]
    );
  }

  async setDocumentExtractionStatus(documentId, extractionStatus) {
    await this.pool.query(
      "UPDATE asset_documents SET extraction_status = $1, downloaded_at = NOW() WHERE document_id = $2",
      [extractionStatus, documentId]
    );
  }

  async replaceDocumentChunks(documentId, assetType, assetCode, chunks) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM document_text_chunks WHERE document_id = $1", [documentId]);
      for (const chunk of chunks) {
        await client.query(
          `
          INSERT INTO document_text_chunks(document_id, asset_type, asset_code, chunk_index, content, content_bytes, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, NOW())
          `,
          [documentId, assetType, assetCode, chunk.chunk_index, chunk.content, chunk.content_bytes]
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async hasDocumentChunks(documentId) {
    const result = await this.pool.query("SELECT 1 FROM document_text_chunks WHERE document_id = $1 LIMIT 1", [documentId]);
    return result.rowCount > 0;
  }

  async getAssetsMissingDebtor(limit = 0) {
    const sql = `
      SELECT asset_type, asset_code, cetip_code
      FROM asset_master
      WHERE asset_type IN ('CRI', 'CRA')
        AND (nome_devedor IS NULL OR BTRIM(nome_devedor) = '')
      ORDER BY last_seen_at DESC
      ${limit > 0 ? `LIMIT ${Number(limit)}` : ""}
    `;
    const result = await this.pool.query(sql);
    return result.rows;
  }

  async getAssetsByType(assetType, limit = 0) {
    const sql = `
      SELECT asset_type, asset_code, cetip_code, nome_devedor, emissor, setor
      FROM asset_master
      WHERE asset_type = $1
      ORDER BY last_seen_at DESC
      ${limit > 0 ? `LIMIT ${Number(limit)}` : ""}
    `;
    const result = await this.pool.query(sql, [assetType]);
    return result.rows;
  }

  async setState(key, value) {
    await this.pool.query(
      `
      INSERT INTO sync_state(key, value, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at
      `,
      [key, value]
    );
  }

  async getState(key) {
    const result = await this.pool.query("SELECT value FROM sync_state WHERE key = $1", [key]);
    return result.rows[0] ? result.rows[0].value : null;
  }

  async searchChunks(term, limit = 20) {
    const result = await this.pool.query(
      `
      SELECT asset_type, asset_code, document_id, chunk_index, content,
             ts_rank(search_tsv, plainto_tsquery('portuguese', $1)) AS rank
      FROM document_text_chunks
      WHERE search_tsv @@ plainto_tsquery('portuguese', $1)
      ORDER BY rank DESC
      LIMIT $2
      `,
      [term, Number(limit)]
    );
    return result.rows;
  }

  async close() {
    await this.pool.end();
  }
}

module.exports = {
  PostgresTarget
};
