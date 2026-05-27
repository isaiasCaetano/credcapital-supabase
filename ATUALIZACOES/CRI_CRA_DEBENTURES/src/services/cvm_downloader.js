const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");
const { ensureDir, ensureParentDir } = require("../utils/fs");
const { sha256File } = require("../utils/hash");

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url, options, retries, logger) {
  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await fetch(url, options);
    } catch (err) {
      lastError = err;
      logger.warn(`Falha HTTP (tentativa ${attempt}/${retries})`, { url, error: err.message });
      await sleep(300 * attempt);
    }
  }
  throw lastError || new Error(`Falha ao acessar ${url}`);
}

async function downloadToFile(url, filePath, timeoutMs, retries, logger) {
  ensureParentDir(filePath);
  const response = await fetchWithRetry(
    url,
    { method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs) },
    retries,
    logger
  );
  if (!response.ok) {
    throw new Error(`Download falhou ${response.status} em ${url}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  fs.writeFileSync(filePath, Buffer.from(arrayBuffer));
}

async function headRequest(url, timeoutMs, retries, logger) {
  const response = await fetchWithRetry(
    url,
    { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(timeoutMs) },
    retries,
    logger
  );
  return response;
}

function buildCvmUrl(template, year) {
  return template.replace("{year}", String(year));
}

class CvmDownloader {
  constructor(config, db, logger) {
    this.config = config;
    this.db = db;
    this.logger = logger;
  }

  getYears() {
    const years = [];
    for (let y = this.config.startYear; y <= this.config.endYear; y += 1) {
      years.push(y);
    }
    return years;
  }

  async downloadAssetType(assetType) {
    const years = this.getYears();
    const template = this.config.cvmBaseUrls[assetType];
    const outputs = [];
    for (const year of years) {
      const sourceUrl = buildCvmUrl(template, year);
      const zipPath = path.join(this.config.downloadDir, "cvm", assetType.toLowerCase(), `${assetType.toLowerCase()}_${year}.zip`);
      const updatedAt = new Date().toISOString();

      try {
        const head = await headRequest(
          sourceUrl,
          this.config.downloadTimeoutMs,
          this.config.httpRetries,
          this.logger
        );

        if (head.status === 404) {
          await this.db.upsertSourceFile({
            source_url: sourceUrl,
            asset_type: assetType,
            year,
            status: "not_found",
            updated_at: updatedAt
          });
          continue;
        }

        if (!head.ok) {
          throw new Error(`HEAD status ${head.status}`);
        }

        const etag = head.headers.get("etag") || null;
        const lastModified = head.headers.get("last-modified") || null;
        const previous = await this.db.getSourceFileState(sourceUrl);

        const unchanged =
          !this.config.forceRedownload &&
          previous &&
          previous.etag === etag &&
          previous.last_modified === lastModified &&
          previous.status === "downloaded" &&
          fs.existsSync(zipPath);

        if (unchanged) {
          this.logger.info(`CVM ${assetType} ${year}: sem alterações`);
          outputs.push({
            assetType,
            year,
            sourceUrl,
            zipPath,
            downloaded: false
          });
          continue;
        }

        this.logger.info(`Baixando CVM ${assetType} ${year}`);
        await downloadToFile(sourceUrl, zipPath, this.config.downloadTimeoutMs, this.config.httpRetries, this.logger);
        const hash = sha256File(zipPath);
        await this.db.upsertSourceFile({
          source_url: sourceUrl,
          asset_type: assetType,
          year,
          etag,
          last_modified: lastModified,
          file_sha256: hash,
          local_path: zipPath,
          status: "downloaded",
          updated_at: updatedAt
        });

        outputs.push({
          assetType,
          year,
          sourceUrl,
          zipPath,
          downloaded: true,
          fileSha256: hash
        });
      } catch (error) {
        this.logger.error(`Falha no download CVM ${assetType} ${year}`, { sourceUrl, error: error.message });
        await this.db.upsertSourceFile({
          source_url: sourceUrl,
          asset_type: assetType,
          year,
          status: "error",
          updated_at: updatedAt
        });
      }
    }
    return outputs;
  }

  extractZip(zipPath, assetType, year) {
    const outputDir = path.join(this.config.extractedDir, "cvm", assetType.toLowerCase(), String(year));
    ensureDir(outputDir);
    const zip = new AdmZip(zipPath);
    const entries = zip.getEntries();
    const extractedFiles = [];
    for (const entry of entries) {
      if (entry.isDirectory) {
        continue;
      }
      const outPath = path.join(outputDir, entry.entryName);
      ensureParentDir(outPath);
      fs.writeFileSync(outPath, entry.getData());
      extractedFiles.push(outPath);
    }
    return extractedFiles;
  }

  extractDownloads(downloads) {
    const extracted = [];
    for (const file of downloads) {
      if (!file.downloaded) {
        continue;
      }
      if (!fs.existsSync(file.zipPath)) {
        continue;
      }
      const files = this.extractZip(file.zipPath, file.assetType, file.year);
      extracted.push({
        ...file,
        extractedFiles: files
      });
    }
    return extracted;
  }
}

module.exports = {
  CvmDownloader
};
