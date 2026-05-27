const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const pdfParse = require("pdf-parse");
const { ensureParentDir, safeFileName } = require("../utils/fs");
const { sha256Buffer } = require("../utils/hash");
const { splitIntoByteChunks } = require("../utils/text");

const OCR_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".gif"];
const TEXT_EXTENSIONS = [".txt", ".csv", ".json", ".xml", ".html", ".htm", ".md", ".rtf"];

let cachedHasTesseract = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasTesseractBinary() {
  if (cachedHasTesseract !== null) {
    return cachedHasTesseract;
  }
  const result = spawnSync("tesseract", ["--version"], { encoding: "utf8" });
  cachedHasTesseract = result.status === 0;
  return cachedHasTesseract;
}

function normalizeExt(ext) {
  if (!ext) {
    return "";
  }
  return ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
}

function sniffExtension(buffer, contentType) {
  const ct = String(contentType || "").toLowerCase();
  if (buffer.length >= 4 && buffer.slice(0, 4).toString("ascii") === "%PDF") {
    return ".pdf";
  }
  if (buffer.length >= 2 && buffer.slice(0, 2).toString("ascii") === "PK") {
    if (ct.includes("wordprocessingml")) {
      return ".docx";
    }
    if (ct.includes("spreadsheetml")) {
      return ".xlsx";
    }
    return ".zip";
  }
  if (buffer.length >= 5 && buffer.slice(0, 5).toString("ascii") === "{\\rtf") {
    return ".rtf";
  }
  if (ct.includes("application/pdf")) return ".pdf";
  if (ct.includes("application/zip")) return ".zip";
  if (ct.includes("application/msword")) return ".doc";
  if (ct.includes("application/vnd.ms-excel")) return ".xls";
  if (ct.includes("application/vnd.openxmlformats-officedocument.wordprocessingml.document")) return ".docx";
  if (ct.includes("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")) return ".xlsx";
  if (ct.includes("text/plain")) return ".txt";
  if (ct.includes("text/html")) return ".html";
  return "";
}

function looksLikeHtml(buffer) {
  const sample = buffer.slice(0, 400).toString("utf8").toLowerCase();
  return sample.includes("<!doctype html") || sample.includes("<html") || sample.includes("<head") || sample.includes("<body");
}

function extractFilenameFromContentDisposition(headerValue) {
  const value = String(headerValue || "");
  const match = /filename\\*?=([^;]+)/i.exec(value);
  if (!match) return "";
  let filename = match[1].trim();
  filename = filename.replace(/^utf-8''/i, "");
  filename = filename.replace(/^\"|\"$/g, "");
  return filename;
}

function buildOutputPath(basePath, desiredExt) {
  const currentExt = path.extname(basePath).toLowerCase();
  if (!desiredExt) {
    return basePath;
  }
  if (!currentExt) {
    return `${basePath}${desiredExt}`;
  }
  if (currentExt === desiredExt) {
    return basePath;
  }
  return basePath.slice(0, -currentExt.length) + desiredExt;
}

function avoidOverwrite(filePath) {
  if (!fs.existsSync(filePath)) {
    return filePath;
  }
  const dir = path.dirname(filePath);
  const base = path.basename(filePath, path.extname(filePath));
  const ext = path.extname(filePath);
  for (let i = 1; i <= 1000; i += 1) {
    const candidate = path.join(dir, `${base}_${i}${ext}`);
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return filePath;
}

async function downloadFile(url, outputPath, timeoutMs, downloadFn) {
  let buffer;
  let contentType = "";
  let contentDisposition = "";
  if (downloadFn) {
    const result = await downloadFn(url);
    if (!result || !result.ok) {
      throw new Error(`Falha download ${result ? result.status : "sem resposta"}: ${url}`);
    }
    buffer = Buffer.from(result.buffer);
    contentType = result.contentType || "";
    contentDisposition = result.contentDisposition || "";
  } else {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      throw new Error(`Falha download ${response.status}: ${url}`);
    }
    const arr = await response.arrayBuffer();
    buffer = Buffer.from(arr);
    contentType = response.headers.get("content-type") || "";
    contentDisposition = response.headers.get("content-disposition") || "";
  }
  const suggestedName = extractFilenameFromContentDisposition(contentDisposition);
  let desiredExt = normalizeExt(path.extname(suggestedName));
  if (!desiredExt) {
    desiredExt = sniffExtension(buffer, contentType);
  }

  let finalPath = buildOutputPath(outputPath, desiredExt);
  finalPath = avoidOverwrite(finalPath);
  ensureParentDir(finalPath);
  fs.writeFileSync(finalPath, buffer);

  if (looksLikeHtml(buffer) && desiredExt === ".html") {
    return {
      bytes: buffer.length,
      sha256: sha256Buffer(buffer),
      contentType,
      filePath: finalPath,
      isHtml: true
    };
  }
  return {
    bytes: buffer.length,
    sha256: sha256Buffer(buffer),
    contentType,
    filePath: finalPath,
    isHtml: false
  };
}

function runTesseract(filePath) {
  const args = [filePath, "stdout", "-l", "por+eng"];
  const result = spawnSync("tesseract", args, { encoding: "utf8", maxBuffer: 40 * 1024 * 1024 });
  if (result.status !== 0) {
    return "";
  }
  return String(result.stdout || "").trim();
}

async function extractText(filePath, logger) {
  const ext = path.extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.includes(ext)) {
    return fs.readFileSync(filePath, "utf8");
  }

  if (ext === ".pdf") {
    const dataBuffer = fs.readFileSync(filePath);
    try {
      const parsed = await pdfParse(dataBuffer);
      const text = String(parsed.text || "").trim();
      if (text.length >= 20) {
        return text;
      }
    } catch (error) {
      logger.warn("Falha ao extrair PDF com pdf-parse", { filePath, error: error.message });
    }
    if (hasTesseractBinary()) {
      return runTesseract(filePath);
    }
    return "";
  }

  if (OCR_IMAGE_EXTENSIONS.includes(ext)) {
    if (hasTesseractBinary()) {
      return runTesseract(filePath);
    }
    return "";
  }

  return "";
}

function guessDocumentNameFromUrl(url, fallback = "documento") {
  try {
    const parsed = new URL(url);
    const raw = parsed.pathname.split("/").pop() || fallback;
    const clean = safeFileName(raw || fallback);
    return clean || `${fallback}.bin`;
  } catch (_) {
    return `${fallback}.bin`;
  }
}

class DocumentProcessor {
  constructor(config, db, logger, downloadFn = null) {
    this.config = config;
    this.db = db;
    this.logger = logger;
    this.downloadFn = downloadFn;
  }

  async downloadAndIndexDocument(documentRecord, downloadFnOverride = null) {
    let localPath = documentRecord.local_path;
    let fileHash = documentRecord.file_sha256;
    const activeDownloadFn = downloadFnOverride || this.downloadFn;
    try {
      let downloadedThisRun = false;
      if (!localPath) {
        const defaultName = guessDocumentNameFromUrl(documentRecord.document_url, documentRecord.document_id);
        localPath = path.join(
          this.config.documentsDir,
          documentRecord.asset_type.toLowerCase(),
          safeFileName(documentRecord.asset_code),
          defaultName
        );
      }

      const maxAttempts = Math.max(1, Number(this.config.httpRetries) || 1);
      if (!fs.existsSync(localPath)) {
        let downloaded = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
          downloaded = await downloadFile(
            documentRecord.document_url,
            localPath,
            this.config.downloadTimeoutMs,
            activeDownloadFn
          );
          fileHash = downloaded.sha256;
          localPath = downloaded.filePath || localPath;
          downloadedThisRun = true;
          if (!downloaded.isHtml) {
            break;
          }
          if (attempt < maxAttempts) {
            await sleep(800 * attempt);
          }
        }
        if (downloaded && downloaded.isHtml) {
          await this.db.upsertDocument({
            ...documentRecord,
            local_path: localPath,
            file_sha256: fileHash,
            extraction_status: "error_html",
            downloaded_at: new Date().toISOString()
          });
          return;
        }
      }
      let buffer = fs.readFileSync(localPath);
      if (looksLikeHtml(buffer)) {
        if (!downloadedThisRun) {
          // Arquivo invalido de execucao anterior, tenta baixar novamente com retries.
          fs.unlinkSync(localPath);
          let downloaded = null;
          for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            downloaded = await downloadFile(
              documentRecord.document_url,
              localPath,
              this.config.downloadTimeoutMs,
              activeDownloadFn
            );
            fileHash = downloaded.sha256;
            localPath = downloaded.filePath || localPath;
            downloadedThisRun = true;
            if (!downloaded.isHtml) {
              break;
            }
            if (attempt < maxAttempts) {
              await sleep(800 * attempt);
            }
          }
          if (downloaded && downloaded.isHtml) {
            await this.db.upsertDocument({
              ...documentRecord,
              local_path: localPath,
              file_sha256: fileHash,
              extraction_status: "error_html",
              downloaded_at: new Date().toISOString()
            });
            return;
          }
          buffer = fs.readFileSync(localPath);
        } else {
          await this.db.upsertDocument({
            ...documentRecord,
            local_path: localPath,
            file_sha256: fileHash,
            extraction_status: "error_html",
            downloaded_at: new Date().toISOString()
          });
          return;
        }
      }

      fileHash = sha256Buffer(buffer);
      const detectedExt = sniffExtension(buffer, "");
      if (detectedExt) {
        const currentExt = path.extname(localPath).toLowerCase();
        if (!currentExt || currentExt === ".bin" || currentExt !== detectedExt) {
          const updatedPath = avoidOverwrite(buildOutputPath(localPath, detectedExt));
          if (updatedPath !== localPath) {
            ensureParentDir(updatedPath);
            fs.renameSync(localPath, updatedPath);
            localPath = updatedPath;
          }
        }
      }

      await this.db.upsertDocument({
        ...documentRecord,
        local_path: localPath,
        file_sha256: fileHash,
        extraction_status: "downloaded",
        downloaded_at: new Date().toISOString()
      });

      const alreadyIndexed = await this.db.hasDocumentChunks(documentRecord.document_id);
      if (alreadyIndexed) {
        return;
      }

      const text = await extractText(localPath, this.logger);
      if (!text || text.trim().length === 0) {
        await this.db.setDocumentExtractionStatus(documentRecord.document_id, "no_text");
        return;
      }

      const chunks = splitIntoByteChunks(text, this.config.chunkBytes);
      await this.db.replaceDocumentChunks(
        documentRecord.document_id,
        documentRecord.asset_type,
        documentRecord.asset_code,
        chunks
      );
      await this.db.setDocumentExtractionStatus(documentRecord.document_id, "indexed");
    } catch (error) {
      this.logger.error("Falha ao processar documento", {
        documentId: documentRecord.document_id,
        url: documentRecord.document_url,
        error: error.message
      });
      await this.db.setDocumentExtractionStatus(documentRecord.document_id, "error");
    }
  }
}

module.exports = {
  DocumentProcessor,
  guessDocumentNameFromUrl
};
