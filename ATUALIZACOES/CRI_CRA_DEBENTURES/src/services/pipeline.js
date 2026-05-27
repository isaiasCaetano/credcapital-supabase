const path = require("path");
const { sha256String } = require("../utils/hash");
const { firstNonEmpty, normalizeIdentifier } = require("../utils/text");
const { CvmDownloader } = require("./cvm_downloader");
const { CvmIngestor } = require("./cvm_ingestor");
const { AnbimaBrowserClient } = require("./anbima_browser");
const { DocumentProcessor } = require("./document_processor");

function resolveDevedor(characteristics) {
  for (const [key, value] of Object.entries(characteristics || {})) {
    if (/DEVEDOR|NOME_DEVEDOR|NOME_DO_DEVEDOR/i.test(key)) {
      return String(value || "").trim();
    }
  }
  return "";
}

function resolveDebentureFields(characteristics) {
  const entries = Object.entries(characteristics || {});
  const find = (patterns) => {
    for (const [key, value] of entries) {
      if (patterns.some((pattern) => key.includes(pattern))) {
        return String(value || "").trim();
      }
    }
    return "";
  };
  return {
    EMISSOR: find(["EMISSOR"]),
    SETOR: find(["SETOR"]),
    QUANTIDADE_SERIE_DATA_EMISSAO: find(["QUANTIDADE", "SERIE", "EMISSAO"]),
    VOLUME_SERIE_DATA_EMISSAO: find(["VOLUME", "SERIE", "EMISSAO"]),
    COORDENADOR_LIDER: find(["COORDENADOR_LIDER", "COORDENADOR LIDER"]),
    COORDENADORES: find(["COORDENADORES"]),
    AGENTE_FIDUCIARIO: find(["AGENTE_FIDUCIARIO", "AGENTE FIDUCIARIO"]),
    BANCO_MANDATARIO: find(["BANCO_MANDATARIO", "BANCO MANDATARIO"]),
    GARANTIA: find(["GARANTIA"])
  };
}

async function saveCharacteristicsAsAttributes(db, assetType, assetCode, characteristics, source) {
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(characteristics || {})) {
    await db.upsertAssetAttribute({
      asset_type: assetType,
      asset_code: assetCode,
      attribute_key: normalizeIdentifier(key),
      attribute_value: value === null || value === undefined ? null : String(value),
      source,
      updated_at: now
    });
  }
}

async function syncAssetDocuments({
  db,
  documentProcessor,
  anbima,
  assetType,
  assetCode,
  sourcePageUrl,
  links,
  logger,
  downloadFn
}) {
  for (const link of links) {
    const documentId = sha256String(link);
    const record = {
      document_id: documentId,
      asset_type: assetType,
      asset_code: assetCode,
      document_url: link,
      source_page_url: sourcePageUrl,
      extraction_status: "pending",
      downloaded_at: new Date().toISOString()
    };
    await db.upsertDocument(record);
    await documentProcessor.downloadAndIndexDocument(record, downloadFn);
  }
  logger.info(`Documentos sincronizados`, { assetType, assetCode, total: links.length });
}

async function enrichCriCra({ db, anbima, logger, limit = 0 }) {
  const assets = await db.getAssetsMissingDebtor(limit);
  logger.info(`Enriquecimento devedor CRI/CRA pendente`, { total: assets.length });
  for (const asset of assets) {
    const code = firstNonEmpty([asset.cetip_code, asset.asset_code]);
    if (!code) {
      continue;
    }
    try {
      const characteristics = await anbima.fetchCharacteristics(asset.asset_type, code);
      await saveCharacteristicsAsAttributes(db, asset.asset_type, code, characteristics, "ANBIMA_CARACTERISTICAS");
      const devedor = resolveDevedor(characteristics);
      await db.upsertAssetMaster({
        asset_type: asset.asset_type,
        asset_code: code,
        cetip_code: code,
        nome_devedor: devedor || null,
        details_json: { source: "ANBIMA_CARACTERISTICAS" },
        last_seen_at: new Date().toISOString(),
        anbima_checked_at: new Date().toISOString()
      });
    } catch (error) {
      logger.warn("Falha no enriquecimento CRI/CRA", {
        assetType: asset.asset_type,
        code,
        error: error.message
      });
    }
  }
}

async function enrichDebentures({ db, anbima, logger, limit = 0 }) {
  const assets = await db.getAssetsByType("DEBENTURE", limit);
  logger.info(`Enriquecimento debêntures`, { total: assets.length });
  for (const asset of assets) {
    const code = firstNonEmpty([asset.cetip_code, asset.asset_code]);
    if (!code) {
      continue;
    }
    try {
      const characteristics = await anbima.fetchCharacteristics("DEBENTURE", code);
      await saveCharacteristicsAsAttributes(db, "DEBENTURE", code, characteristics, "ANBIMA_DEBENTURE_CARACTERISTICAS");
      const fields = resolveDebentureFields(characteristics);
      await db.upsertAssetMaster({
        asset_type: "DEBENTURE",
        asset_code: code,
        cetip_code: code,
        emissor: fields.EMISSOR || null,
        setor: fields.SETOR || null,
        details_json: { source: "ANBIMA_DEBENTURE_CARACTERISTICAS" },
        last_seen_at: new Date().toISOString(),
        anbima_checked_at: new Date().toISOString()
      });
    } catch (error) {
      logger.warn("Falha no detalhe de debênture", { code, error: error.message });
    }
  }
}

async function syncDocumentsForType({ db, anbima, documentProcessor, assetType, logger, limit = 0 }) {
  const assets = await db.getAssetsByType(assetType, limit);
  logger.info(`Sincronizando documentos ${assetType}`, { total: assets.length });
  for (const asset of assets) {
    const code = firstNonEmpty([asset.cetip_code, asset.asset_code]);
    if (!code) {
      continue;
    }
    try {
      await anbima.withDocumentsSession(assetType, code, async ({ links, download, sourcePageUrl }) => {
        await syncAssetDocuments({
          db,
          documentProcessor,
          anbima,
          assetType,
          assetCode: code,
          sourcePageUrl,
          links,
          logger,
          downloadFn: download
        });
      });
    } catch (error) {
      logger.warn("Falha na sincronização de documentos", { assetType, code, error: error.message });
    }
  }
}

async function runPipeline({ config, db, logger, mode = "full" }) {
  const runId = `run_${Date.now()}`;
  const runStart = new Date().toISOString();
  await db.upsertIngestionRun({
    run_id: runId,
    run_mode: mode,
    started_at: runStart,
    ended_at: null,
    status: "running",
    message: null
  });

  const downloader = new CvmDownloader(config, db, logger);
  const ingestor = new CvmIngestor(db, logger);
  const documentProcessor = new DocumentProcessor(config, db, logger);

  try {
    const craDownloads = await downloader.downloadAssetType("CRA");
    const craExtracted = downloader.extractDownloads(craDownloads);
    await ingestor.ingestCvmExtracted(craExtracted);

    const criDownloads = await downloader.downloadAssetType("CRI");
    const criExtracted = downloader.extractDownloads(criDownloads);
    await ingestor.ingestCvmExtracted(criExtracted);

    const anbima = new AnbimaBrowserClient(config, logger);
    await anbima.init();
    try {
      const debentureRows = await anbima.collectDebentureList();
      await ingestor.ingestDebentureList(debentureRows);

      const enrichLimit = config.anbimaEnrichLimitPerRun > 0 ? config.anbimaEnrichLimitPerRun : 0;
      await enrichCriCra({ db, anbima, logger, limit: enrichLimit });
      await enrichDebentures({ db, anbima, logger, limit: enrichLimit });

      await syncDocumentsForType({
        db,
        anbima,
        documentProcessor,
        assetType: "CRI",
        logger,
        limit: enrichLimit
      });
      await syncDocumentsForType({
        db,
        anbima,
        documentProcessor,
        assetType: "CRA",
        logger,
        limit: enrichLimit
      });
      await syncDocumentsForType({
        db,
        anbima,
        documentProcessor,
        assetType: "DEBENTURE",
        logger,
        limit: enrichLimit
      });
    } finally {
      await anbima.close();
    }

    await db.setState("last_successful_update", new Date().toISOString());
    await db.upsertIngestionRun({
      run_id: runId,
      run_mode: mode,
      started_at: runStart,
      ended_at: new Date().toISOString(),
      status: "success",
      message: null
    });
  } catch (error) {
    await db.upsertIngestionRun({
      run_id: runId,
      run_mode: mode,
      started_at: runStart,
      ended_at: new Date().toISOString(),
      status: "error",
      message: error.message
    });
    throw error;
  }
}

module.exports = {
  runPipeline,
  syncDocumentsForType
};
