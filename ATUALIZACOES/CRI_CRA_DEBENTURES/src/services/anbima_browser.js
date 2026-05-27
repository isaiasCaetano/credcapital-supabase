const { chromium } = require("playwright");
const { normalizeIdentifier, normalizeWhitespace } = require("../utils/text");

function assetBasePath(assetType) {
  if (assetType === "DEBENTURE") {
    return "debentures";
  }
  return "certificado-de-recebiveis";
}

function detailUrl(assetType, code) {
  const base = assetBasePath(assetType);
  return `https://data.anbima.com.br/${base}/${encodeURIComponent(code)}/caracteristicas`;
}

function documentsUrl(assetType, code) {
  const base = assetBasePath(assetType);
  return `https://data.anbima.com.br/${base}/${encodeURIComponent(code)}/documentos`;
}

class AnbimaBrowserClient {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
    this.browser = null;
  }

  async init() {
    this.browser = await chromium.launch({
      headless: this.config.headless
    });
  }

  async close() {
    if (this.browser) {
      await this.browser.close();
    }
  }

  async withPage(fn) {
    const context = await this.browser.newContext({
      locale: "pt-BR",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    try {
      return await fn(page);
    } finally {
      await page.close();
      await context.close();
    }
  }

  async getDocumentLinksFromPage(page) {
    const networkLinks = new Set();
    page.on("response", async (response) => {
      const responseUrl = response.url();
      if (/\.(pdf|doc|docx|xls|xlsx|zip|txt|rtf)(\?|$)/i.test(responseUrl)) {
        networkLinks.add(responseUrl);
      }
    });

    await page.mouse.wheel(0, 30000);
    await page.waitForTimeout(2500);

    const anchors = await page.evaluate(() => {
      const links = new Set();
      const items = Array.from(document.querySelectorAll("a[href]"));
      for (const item of items) {
        const href = item.getAttribute("href");
        if (!href) {
          continue;
        }
        const absolute = new URL(href, window.location.origin).toString();
        if (
          /\.(pdf|doc|docx|xls|xlsx|zip|txt|rtf)(\?|$)/i.test(absolute) ||
          /document|download|arquivo|anexo/i.test(absolute)
        ) {
          links.add(absolute);
        }
      }
      return Array.from(links);
    });

    const clickableLinks = new Set();
    const candidates = page
      .locator("a, button, [role='button']")
      .filter({ hasText: /baixar|download|relat[oó]rio|documento|arquivo/i });
    const count = await candidates.count();
    for (let i = 0; i < count; i += 1) {
      const el = candidates.nth(i);
      const downloadPromise = page.waitForEvent("download", { timeout: 5000 }).catch(() => null);
      const popupPromise = page.waitForEvent("popup", { timeout: 5000 }).catch(() => null);
      try {
        await el.click({ force: true });
      } catch (_) {
        continue;
      }
      const result = await Promise.race([downloadPromise, popupPromise]);
      if (result && typeof result.url === "function") {
        const url = result.url();
        if (url && !url.startsWith("about:")) {
          clickableLinks.add(url);
        }
      } else if (result) {
        try {
          await result.waitForLoadState("domcontentloaded", { timeout: 5000 });
          const popupUrl = result.url();
          if (popupUrl && !popupUrl.startsWith("about:")) {
            clickableLinks.add(popupUrl);
          }
          await result.close();
        } catch (_) {
          // ignore popup errors
        }
      }
    }

    return Array.from(new Set([...anchors, ...Array.from(networkLinks), ...Array.from(clickableLinks)]));
  }

  async withDocumentsSession(assetType, code, fn) {
    const context = await this.browser.newContext({
      locale: "pt-BR",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    const sourcePageUrl = documentsUrl(assetType, code);
    try {
      await page.goto(sourcePageUrl, { waitUntil: "domcontentloaded" });
      if (page.url().includes("/robo")) {
        throw new Error(`ANBIMA bloqueou acesso automatizado para documentos ${assetType} ${code}`);
      }
      const links = await this.getDocumentLinksFromPage(page);

      const download = async (url) => {
        const response = await context.request.get(url, {
          timeout: this.config.downloadTimeoutMs,
          headers: { referer: sourcePageUrl }
        });
        const buffer = await response.body();
        const headers = response.headers();
        return {
          ok: response.ok(),
          status: response.status(),
          buffer,
          contentType: headers["content-type"] || "",
          contentDisposition: headers["content-disposition"] || ""
        };
      };

      return await fn({ links, download, sourcePageUrl });
    } finally {
      await page.close();
      await context.close();
    }
  }

  async createDocumentDownloader(sourcePageUrl) {
    const context = await this.browser.newContext({
      locale: "pt-BR",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    try {
      if (sourcePageUrl) {
        await page.goto(sourcePageUrl, { waitUntil: "domcontentloaded" });
      }
    } catch (error) {
      this.logger.warn("Falha ao abrir pagina de documentos para cookies", { url: sourcePageUrl, error: error.message });
    }

    const download = async (url) => {
      const response = await context.request.get(url, {
        timeout: this.config.downloadTimeoutMs,
        headers: {
          ...(sourcePageUrl ? { referer: sourcePageUrl } : {}),
          accept:
            "application/pdf,application/octet-stream,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,*/*"
        }
      });
      const buffer = await response.body();
      const headers = response.headers();
      return {
        ok: response.ok(),
        status: response.status(),
        buffer,
        contentType: headers["content-type"] || "",
        contentDisposition: headers["content-disposition"] || ""
      };
    };

    const close = async () => {
      await page.close();
      await context.close();
    };

    return { download, close };
  }

  async fetchCharacteristics(assetType, code) {
    const url = detailUrl(assetType, code);
    return this.withPage(async (page) => {
      await page.goto(url, { waitUntil: "networkidle" });
      if (page.url().includes("/robo")) {
        throw new Error(`ANBIMA bloqueou acesso automatizado para ${assetType} ${code}`);
      }
      await page.waitForTimeout(2000);
      const kvPairs = await page.evaluate(() => {
        const map = {};
        const add = (key, value) => {
          const k = String(key || "").trim();
          const v = String(value || "").trim();
          if (!k || !v) {
            return;
          }
          map[k] = v;
        };

        for (const tr of Array.from(document.querySelectorAll("table tr"))) {
          const cells = Array.from(tr.querySelectorAll("th,td")).map((c) => (c.textContent || "").trim());
          if (cells.length >= 2) {
            add(cells[0], cells.slice(1).join(" "));
          }
        }

        for (const dl of Array.from(document.querySelectorAll("dl"))) {
          const dts = Array.from(dl.querySelectorAll("dt"));
          const dds = Array.from(dl.querySelectorAll("dd"));
          const length = Math.min(dts.length, dds.length);
          for (let i = 0; i < length; i += 1) {
            add((dts[i].textContent || "").trim(), (dds[i].textContent || "").trim());
          }
        }

        const scanNodes = Array.from(document.querySelectorAll("p,li,div,span")).slice(0, 3000);
        for (const node of scanNodes) {
          const text = (node.textContent || "").trim();
          if (!text || text.length < 4 || text.length > 220 || !text.includes(":")) {
            continue;
          }
          const firstColon = text.indexOf(":");
          const key = text.slice(0, firstColon).trim();
          const value = text.slice(firstColon + 1).trim();
          if (key.length >= 2 && key.length <= 80 && value.length >= 1) {
            add(key, value);
          }
        }

        return map;
      });

      const normalized = {};
      for (const [key, value] of Object.entries(kvPairs || {})) {
        normalized[normalizeIdentifier(key)] = normalizeWhitespace(value);
      }
      return normalized;
    });
  }

  async fetchDocumentLinks(assetType, code) {
    const url = documentsUrl(assetType, code);
    return this.withPage(async (page) => {
      await page.goto(url, { waitUntil: "networkidle" });
      if (page.url().includes("/robo")) {
        throw new Error(`ANBIMA bloqueou acesso automatizado para documentos ${assetType} ${code}`);
      }
      return this.getDocumentLinksFromPage(page);
    });
  }

  async collectDebentureList() {
    const pageSize = this.config.anbimaPageSize;
    const maxPages = this.config.anbimaMaxPages > 0 ? this.config.anbimaMaxPages : Number.MAX_SAFE_INTEGER;

    return this.withPage(async (page) => {
      const rows = [];
      let totalPages = 1;
      let currentPage = 0;

      while (currentPage < totalPages && currentPage < maxPages) {
        let payload = null;
        const payloads = [];
        const expectedPage = currentPage;
        const handler = async (response) => {
          const url = response.url();
          if (url.includes("/web-bff/v1/debentures") && url.includes("view=caracteristicas")) {
            try {
              const parsed = await response.json();
              payloads.push({ url, parsed });
              if (url.includes(`page=${expectedPage}`)) {
                payload = parsed;
              }
            } catch (_) {
              // Ignora respostas não JSON.
            }
          }
        };

        page.on("response", handler);
        const url = `${this.config.anbimaUrls.debenturesBusca}?view=caracteristicas&page=${expectedPage}&size=${pageSize}`;
        await page.goto(url, { waitUntil: "networkidle" });
        if (page.url().includes("/robo")) {
          throw new Error("ANBIMA bloqueou a captura de debêntures.");
        }
        await page.waitForTimeout(2000);
        page.off("response", handler);

        if (!payload && payloads.length > 0) {
          payload = payloads[payloads.length - 1].parsed;
        }
        if (!payload) {
          throw new Error(`Não foi possível capturar resposta JSON da página ${expectedPage} de debêntures.`);
        }
        const content = Array.isArray(payload.content) ? payload.content : [];
        if (expectedPage === 0) {
          totalPages = Number(payload.total_pages || 1);
          if (!Number.isFinite(totalPages) || totalPages <= 0) {
            totalPages = 1;
          }
        }
        rows.push(...content);
        this.logger.info(`Debêntures ANBIMA coletadas na página ${expectedPage + 1}/${Math.min(totalPages, maxPages)}`);
        currentPage += 1;
      }
      return rows;
    });
  }
}

module.exports = {
  AnbimaBrowserClient
};
