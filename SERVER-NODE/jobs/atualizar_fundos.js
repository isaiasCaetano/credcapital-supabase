// Job: Atualizar dados de FUNDOS direto da CVM → Supabase.
//
// Espelha o que ATUALIZAR_DADOS.py original faz, mas:
//  - Sem passar por SQLite
//  - Sem `to_sql` dinâmico — usa tabelas já criadas no Supabase
//  - Faz delete-then-insert por mês (idempotente)
//
// Cobre as principais bases mensais da CVM:
//  - INF_MENSAL_FIDC (informes mensais) — cad.cvm.gov.br/FIDC/.../inf_mensal_fidc_YYYYMM.zip
//  - REGISTRO_FUNDO  / REGISTRO_CLASSE  / REGISTRO_SUBCLASSE — cadastro
//  - CDA            — composição de carteira
//
// Para rodar UM mês específico: passar via argv ou env MES_ESCOLHIDO
// Para o último mês fechado: nada.

require("dotenv").config();
const path = require("path");
const { supabase, insertBatch, deleteWhere } = require("../lib/supabase");
const { baixarZip, lerCSVdoZip, listarArquivosZip, mesAnoToInt, mesAnterior } = require("../lib/cvm");

// ─── Configurações ───────────────────────────────────────────────────────────
// Mapeamento <sufixo TAB> → <nome tabela Supabase>
const MAPA_TAB = {
  I: "INF_MENSAL_TAB_I",
  II: "INF_MENSAL_TAB_II",
  III: "INF_MENSAL_TAB_III",
  IV: "INF_MENSAL_TAB_IV",
  V: "INF_MENSAL_TAB_V",
  VI: "INF_MENSAL_TAB_VI",
  VII: "INF_MENSAL_TAB_VII",
  IX: "INF_MENSAL_TAB_IX",
  X: "INF_MENSAL_TAB_X",
  X_1: "INF_MENSAL_TAB_X_1",
  X_1_1: "INF_MENSAL_TAB_X_1_1",
  X_2: "INF_MENSAL_TAB_X_2",
  X_3: "INF_MENSAL_TAB_X_3",
  X_4: "INF_MENSAL_TAB_X_4",
  X_5: "INF_MENSAL_TAB_X_5",
  X_6: "INF_MENSAL_TAB_X_6",
  X_7: "INF_MENSAL_TAB_X_7",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────
function getMesAnoArg() {
  const fromArgv = process.argv.find((a) => /^\d{6}$/.test(a));
  if (fromArgv) return mesAnoToInt(fromArgv);
  if (process.env.MES_ESCOLHIDO) return mesAnoToInt(process.env.MES_ESCOLHIDO);
  return mesAnterior(new Date());
}

function detectaSufixoTabela(nomeArquivo) {
  // Ex: 'inf_mensal_fidc_tab_X_2_202411.csv' → 'X_2'
  const m = nomeArquivo.match(/tab_([IVX0-9_]+?)_\d{6}\.csv/i);
  return m ? m[1].toUpperCase() : null;
}

function normalizeRow(row, mesAno) {
  // Adiciona ID_MES_ANO em todas as linhas (chave usada em todas as tabelas mensais)
  const out = { ...row, ID_MES_ANO: mesAno };
  // Limpa chaves com BOM (ufeff) e espaços
  const cleaned = {};
  for (const [k, v] of Object.entries(out)) {
    const kClean = k.replace(/﻿/g, "").trim();
    cleaned[kClean] = v === "" ? null : v;
  }
  return cleaned;
}

// ─── 1. INFORMES MENSAIS FIDC (uma URL por mês) ──────────────────────────────
async function atualizarInformesMensais(mesAno) {
  const mesStr = String(mesAno).padStart(6, "0");
  const url = `https://dados.cvm.gov.br/dados/FIDC/DOC/INF_MENSAL/DADOS/inf_mensal_fidc_${mesStr}.zip`;

  console.log(`\n=== INFORMES MENSAIS FIDC ${mesStr} ===`);
  const zip = await baixarZip(url);
  const arquivos = listarArquivosZip(zip);
  console.log(`  Arquivos no ZIP: ${arquivos.length}`);

  for (const nome of arquivos) {
    if (!nome.endsWith(".csv")) continue;
    const suf = detectaSufixoTabela(nome);
    const tabela = MAPA_TAB[suf];
    if (!tabela) {
      console.log(`  [SKIP] ${nome} (sufixo desconhecido)`);
      continue;
    }
    console.log(`\n  → ${nome}  →  ${tabela}`);
    const rows = lerCSVdoZip(zip, nome).map((r) => normalizeRow(r, mesAno));
    if (!rows.length) continue;

    // Delete-then-insert por mês (idempotente)
    await deleteWhere(tabela, "ID_MES_ANO", mesAno);
    await insertBatch(tabela, rows, { ignoreDuplicates: false });
  }
}

// ─── 2. CADASTRO (REGISTRO_FUNDO / CLASSE / SUBCLASSE) ───────────────────────
async function atualizarCadastros() {
  const url = "https://dados.cvm.gov.br/dados/FI/CAD/DADOS/registro_fundo_classe.zip";
  console.log(`\n=== CADASTROS (registro_fundo_classe.zip) ===`);
  const zip = await baixarZip(url);

  const mapa = {
    "registro_fundo.csv": "REGISTRO_FUNDO",
    "registro_classe.csv": "REGISTRO_CLASSE",
    "registro_subclasse.csv": "REGISTRO_SUBCLASSE",
  };

  for (const [arq, tabela] of Object.entries(mapa)) {
    console.log(`\n  → ${arq}  →  ${tabela}`);
    const rows = lerCSVdoZip(zip, arq).map((r) => {
      const cleaned = {};
      for (const [k, v] of Object.entries(r)) {
        const kClean = k.replace(/﻿/g, "").trim();
        cleaned[kClean] = v === "" ? null : v;
      }
      return cleaned;
    });
    if (!rows.length) continue;
    // Truncate + insert (cadastros são snapshots — não fazem por mês)
    const { error } = await supabase.from(tabela).delete().neq("ID_REGISTRO_FUNDO_PK", -999999);
    if (error && error.code !== "PGRST116") {
      // ignora se a coluna não existir nesta tabela
    }
    await insertBatch(tabela, rows, { ignoreDuplicates: false });
  }
}

// ─── 3. CDA (composição de carteira) ─────────────────────────────────────────
async function atualizarCDA(mesAno) {
  const mesStr = String(mesAno).padStart(6, "0");
  const url = `https://dados.cvm.gov.br/dados/FI/DOC/CDA/DADOS/cda_fi_${mesStr}.zip`;
  console.log(`\n=== CDA FUNDOS ${mesStr} ===`);
  let zip;
  try {
    zip = await baixarZip(url);
  } catch (e) {
    console.log(`  [AVISO] CDA do mês ${mesStr} indisponível: ${e.message}`);
    return;
  }
  const arquivos = listarArquivosZip(zip).filter((n) => n.endsWith(".csv"));

  // Mapeia nome do CSV → tabela Supabase. Ex: cda_fi_BLC_2_202411.csv → cda_fi_BLC_2
  for (const nome of arquivos) {
    const m = nome.match(/^(cda_fi_(?:BLC_\d+|PL))_\d{6}\.csv$/i);
    if (!m) {
      console.log(`  [SKIP] ${nome}`);
      continue;
    }
    const tabela = m[1];
    console.log(`\n  → ${nome}  →  ${tabela}`);
    const rows = lerCSVdoZip(zip, nome).map((r) => normalizeRow(r, mesAno));
    if (!rows.length) continue;
    await deleteWhere(tabela, "ID_MES_ANO", mesAno);
    await insertBatch(tabela, rows, { ignoreDuplicates: false });
  }
}

// ─── Entry point ─────────────────────────────────────────────────────────────
async function rodar({ mesAno } = {}) {
  const alvo = mesAno || getMesAnoArg();
  console.log(`\n╔══════════════════════════════════════════════════════════════╗`);
  console.log(`║  ATUALIZACAO FUNDOS — mes alvo: ${String(alvo)}                  ║`);
  console.log(`╚══════════════════════════════════════════════════════════════╝`);

  const inicio = Date.now();
  try {
    await atualizarInformesMensais(alvo);
  } catch (e) {
    console.error(`  [ERRO informes mensais] ${e.message}`);
  }
  try {
    await atualizarCadastros();
  } catch (e) {
    console.error(`  [ERRO cadastros] ${e.message}`);
  }
  try {
    await atualizarCDA(alvo);
  } catch (e) {
    console.error(`  [ERRO CDA] ${e.message}`);
  }

  const segundos = ((Date.now() - inicio) / 1000).toFixed(0);
  console.log(`\n=== Concluído em ${segundos}s ===`);
  return { mesAno: alvo, segundos };
}

if (require.main === module) {
  rodar().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { rodar };
