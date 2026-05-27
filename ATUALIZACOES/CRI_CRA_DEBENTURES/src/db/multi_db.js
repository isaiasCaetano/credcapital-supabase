const { SQLiteTarget } = require("./sqlite");
const { PostgresTarget } = require("./postgres");

class MultiDb {
  constructor(primary, replicas = []) {
    this.primary = primary;
    this.replicas = replicas;
    this.targets = [primary, ...replicas];
  }

  static fromConfig(config, logger) {
    const sqlite = new SQLiteTarget(config.sqliteDbPath, logger);
    const replicas = [];
    if (config.supabaseDbUrl) {
      replicas.push(new PostgresTarget(config.supabaseDbUrl, logger));
    }
    return new MultiDb(sqlite, replicas);
  }

  async init() {
    for (const target of this.targets) {
      await target.init();
    }
  }

  async upsertIngestionRun(run) {
    for (const target of this.targets) {
      await target.upsertIngestionRun(run);
    }
  }

  async ensureDynamicTable(tableName, columns) {
    for (const target of this.targets) {
      await target.ensureDynamicTable(tableName, columns);
    }
  }

  async insertRawRow(tableName, row) {
    for (const target of this.targets) {
      await target.insertRawRow(tableName, row);
    }
  }

  async upsertSourceFile(fileInfo) {
    for (const target of this.targets) {
      await target.upsertSourceFile(fileInfo);
    }
  }

  async getSourceFileState(sourceUrl) {
    return this.primary.getSourceFileState(sourceUrl);
  }

  async upsertAssetMaster(asset) {
    for (const target of this.targets) {
      await target.upsertAssetMaster(asset);
    }
  }

  async upsertAssetAttribute(attribute) {
    for (const target of this.targets) {
      await target.upsertAssetAttribute(attribute);
    }
  }

  async upsertDocument(document) {
    for (const target of this.targets) {
      await target.upsertDocument(document);
    }
  }

  async setDocumentExtractionStatus(documentId, extractionStatus) {
    for (const target of this.targets) {
      await target.setDocumentExtractionStatus(documentId, extractionStatus);
    }
  }

  async replaceDocumentChunks(documentId, assetType, assetCode, chunks) {
    for (const target of this.targets) {
      await target.replaceDocumentChunks(documentId, assetType, assetCode, chunks);
    }
  }

  async hasDocumentChunks(documentId) {
    return this.primary.hasDocumentChunks(documentId);
  }

  async getAssetsMissingDebtor(limit = 0) {
    return this.primary.getAssetsMissingDebtor(limit);
  }

  async getAssetsByType(assetType, limit = 0) {
    return this.primary.getAssetsByType(assetType, limit);
  }

  async setState(key, value) {
    for (const target of this.targets) {
      await target.setState(key, value);
    }
  }

  async getState(key) {
    return this.primary.getState(key);
  }

  async searchChunksPrimary(term, limit = 20) {
    return this.primary.searchChunks(term, limit);
  }

  async searchChunksReplica(term, limit = 20) {
    if (this.replicas.length === 0) {
      return [];
    }
    return this.replicas[0].searchChunks(term, limit);
  }

  async close() {
    for (const target of this.targets) {
      await target.close();
    }
  }
}

module.exports = {
  MultiDb
};
