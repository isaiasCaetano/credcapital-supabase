function normalizeIdentifier(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
}

function normalizeTableName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function normalizeHeader(value, fallback) {
  const base = normalizeIdentifier(value);
  if (base) {
    return base;
  }
  return normalizeIdentifier(fallback || "COLUNA");
}

function normalizeWhitespace(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function splitIntoByteChunks(text, bytesPerChunk) {
  const safeSize = Math.max(1, Number(bytesPerChunk) || 1024);
  const buffer = Buffer.from(String(text || ""), "utf8");
  const chunks = [];
  for (let start = 0, idx = 0; start < buffer.length; start += safeSize, idx += 1) {
    const slice = buffer.slice(start, start + safeSize);
    chunks.push({
      chunk_index: idx,
      content: slice.toString("utf8"),
      content_bytes: slice.length
    });
  }
  if (chunks.length === 0) {
    chunks.push({
      chunk_index: 0,
      content: "",
      content_bytes: 0
    });
  }
  return chunks;
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (value !== null && value !== undefined && String(value).trim() !== "") {
      return String(value).trim();
    }
  }
  return "";
}

module.exports = {
  normalizeIdentifier,
  normalizeTableName,
  normalizeHeader,
  normalizeWhitespace,
  splitIntoByteChunks,
  firstNonEmpty
};
