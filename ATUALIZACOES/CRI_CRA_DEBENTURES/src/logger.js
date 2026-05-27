function log(level, message, meta = null) {
  const ts = new Date().toISOString();
  if (meta === null || meta === undefined) {
    // eslint-disable-next-line no-console
    console.log(`[${ts}] [${level}] ${message}`);
    return;
  }
  // eslint-disable-next-line no-console
  console.log(`[${ts}] [${level}] ${message}`, meta);
}

const logger = {
  info: (message, meta) => log("INFO", message, meta),
  warn: (message, meta) => log("WARN", message, meta),
  error: (message, meta) => log("ERROR", message, meta),
  debug: (message, meta) => log("DEBUG", message, meta)
};

module.exports = { logger };
