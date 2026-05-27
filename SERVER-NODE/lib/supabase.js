// Cliente Supabase server-side com service_role (escrita total).
// NUNCA importar este arquivo no frontend.
require("dotenv").config();
const { createClient } = require("@supabase/supabase-js");

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!URL || !KEY) {
  throw new Error("SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios no .env");
}

const supabase = createClient(URL, KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  db: { schema: "public" },
});

/**
 * Insert em batch: usa upsert pra ser idempotente.
 * @param {string} table
 * @param {Array<object>} rows
 * @param {object} opts  { onConflict, batchSize, ignoreDuplicates }
 */
async function insertBatch(table, rows, opts = {}) {
  const { onConflict, batchSize = 500, ignoreDuplicates = true } = opts;
  if (!rows.length) return { count: 0 };

  let sent = 0;
  const t0 = Date.now();
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const query = supabase.from(table).upsert(chunk, {
      onConflict,
      ignoreDuplicates,
    });
    const { error } = await query;
    if (error) {
      throw new Error(`Erro insert em ${table}: ${error.message}`);
    }
    sent += chunk.length;
    const elapsed = (Date.now() - t0) / 1000;
    const rate = elapsed > 0 ? Math.round(sent / elapsed) : 0;
    console.log(`  [${table}] ${sent}/${rows.length}  (${rate}/s, ${elapsed.toFixed(0)}s)`);
  }
  return { count: sent };
}

/**
 * DELETE por filtro (ex: deletar tudo de um mês antes de re-inserir).
 */
async function deleteWhere(table, column, value) {
  const { error } = await supabase.from(table).delete().eq(column, value);
  if (error) throw new Error(`Erro delete em ${table}: ${error.message}`);
}

/**
 * Conta linhas de uma tabela (head/exact pra ser rápido).
 */
async function count(table, filter = null) {
  let q = supabase.from(table).select("*", { count: "exact", head: true });
  if (filter) q = q.match(filter);
  const { count: n, error } = await q;
  if (error) throw new Error(`Erro count em ${table}: ${error.message}`);
  return n;
}

module.exports = { supabase, insertBatch, deleteWhere, count };
