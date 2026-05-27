const fs = require("fs");
const { parse } = require("csv-parse/sync");
const { normalizeHeader } = require("./text");

function detectDelimiter(firstLine) {
  const delimiters = [";", ",", "\t", "|"];
  let best = delimiters[0];
  let bestCount = -1;
  for (const delimiter of delimiters) {
    const count = firstLine.split(delimiter).length;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function tryParseCsv(content, delimiter) {
  return parse(content, {
    delimiter,
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    bom: true,
    trim: false
  });
}

function parseCsvFile(filePath) {
  const bytes = fs.readFileSync(filePath);
  const utf8 = bytes.toString("utf8");
  const latin1 = bytes.toString("latin1");
  const firstLineUtf8 = utf8.split(/\r?\n/, 1)[0] || "";
  const firstLineLatin1 = latin1.split(/\r?\n/, 1)[0] || "";

  let records = null;
  let headers = [];
  let encoding = "utf8";

  const attempts = [
    { text: utf8, firstLine: firstLineUtf8, encoding: "utf8" },
    { text: latin1, firstLine: firstLineLatin1, encoding: "latin1" }
  ];

  let lastError = null;
  for (const attempt of attempts) {
    try {
      const delimiter = detectDelimiter(attempt.firstLine);
      const parsed = tryParseCsv(attempt.text, delimiter);
      records = parsed;
      encoding = attempt.encoding;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!records) {
    throw lastError || new Error(`Falha ao ler CSV: ${filePath}`);
  }

  if (records.length > 0) {
    headers = Object.keys(records[0]);
  }

  const normalizedHeaderMap = {};
  const used = new Set();
  headers.forEach((raw, idx) => {
    let normalized = normalizeHeader(raw, `COLUNA_${idx + 1}`);
    let suffix = 1;
    while (used.has(normalized)) {
      suffix += 1;
      normalized = `${normalized}_${suffix}`;
    }
    used.add(normalized);
    normalizedHeaderMap[raw] = normalized;
  });

  const normalizedRecords = records.map((row) => {
    const out = {};
    for (const [rawKey, value] of Object.entries(row)) {
      const normalizedKey = normalizedHeaderMap[rawKey] || normalizeHeader(rawKey, "COLUNA");
      out[normalizedKey] = value === undefined || value === null ? null : String(value).trim();
    }
    return out;
  });

  return {
    encoding,
    headers,
    normalizedHeaderMap,
    records: normalizedRecords
  };
}

module.exports = {
  parseCsvFile
};
