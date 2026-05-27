// Job: Lê arquivos .txt de uma pasta e indexa em fundos + busca_chunks.
// Equivalente Node do INDEXAR_DADOS.py.

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { supabase, insertBatch } = require("../lib/supabase");

const PASTA_DEFAULT = path.resolve(
  process.env.PASTA_TEXTOS ||
    "C:\\Users\\isaias.nascimento_cr\\Desktop\\PESQUISAS_MERCADO\\ATUALIZACOES\\FUNDOS\\DADOS_OCR",
);
const TAMANHO_CHUNK = 1024;
const OVERLAP = 102;

function limparNomeFundo(nomeArquivo) {
  return nomeArquivo.replace(/-[^-]+-\d{2}-\d{2}-\d{4}(\.txt)?$/i, "");
}

function chunksDe(texto, tamanho = TAMANHO_CHUNK, overlap = OVERLAP) {
  const out = [];
  let i = 0;
  while (i < texto.length) {
    out.push(texto.slice(i, i + tamanho));
    if (i + tamanho >= texto.length) break;
    i += tamanho - overlap;
  }
  return out;
}

async function fundosJaIndexados() {
  const { data, error } = await supabase
    .from("fundos")
    .select("arquivo_original")
    .not("arquivo_original", "is", null);
  if (error) throw new Error(`Erro listando fundos: ${error.message}`);
  return new Set(data.map((d) => d.arquivo_original));
}

async function proximoId() {
  const { data, error } = await supabase
    .from("fundos")
    .select("id")
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw new Error(`Erro buscando max id: ${error.message}`);
  return (data?.[0]?.id || 0) + 1;
}

async function rodar({ pasta = PASTA_DEFAULT, reset = false } = {}) {
  console.log(`\n╔══════════════════════════════════════════════════════════════╗`);
  console.log(`║  INDEXAR CHUNKS  — pasta: ${pasta}`);
  console.log(`╚══════════════════════════════════════════════════════════════╝`);

  if (!fs.existsSync(pasta)) {
    throw new Error(`Pasta não encontrada: ${pasta}`);
  }

  if (reset) {
    console.log("--reset: limpando busca_chunks e fundos...");
    await supabase.from("busca_chunks").delete().neq("id", -1);
    await supabase.from("fundos").delete().neq("id", -1);
  }

  const arquivos = fs
    .readdirSync(pasta)
    .filter((n) => n.toLowerCase().endsWith(".txt"))
    .sort();
  console.log(`Arquivos encontrados: ${arquivos.length}`);

  const ja = await fundosJaIndexados();
  console.log(`Já indexados: ${ja.size} (pulados)`);

  const novosFundos = [];
  const novosChunks = [];
  let nextId = await proximoId();

  for (const nome of arquivos) {
    if (ja.has(nome)) continue;
    try {
      const caminho = path.join(pasta, nome);
      const texto = fs.readFileSync(caminho, "utf-8");
      const ch = chunksDe(texto);
      const fundoId = nextId++;
      const nomeLimpo = limparNomeFundo(nome);
      novosFundos.push({ id: fundoId, nome_limpo: nomeLimpo, arquivo_original: nome });
      for (const c of ch) {
        novosChunks.push({ fundo_id: String(fundoId), conteudo: c });
      }
    } catch (e) {
      console.error(`  [ERRO] ${nome}: ${e.message}`);
    }
  }

  if (!novosFundos.length) {
    console.log("Nada novo para indexar.");
    return { fundos: 0, chunks: 0 };
  }

  console.log(`\nInserindo ${novosFundos.length} fundos novos...`);
  await insertBatch("fundos", novosFundos, { onConflict: "id", ignoreDuplicates: false });

  console.log(`\nInserindo ${novosChunks.length} chunks (tsvector gerado automaticamente)...`);
  await insertBatch("busca_chunks", novosChunks, { ignoreDuplicates: false });

  console.log(`\nOK.`);
  return { fundos: novosFundos.length, chunks: novosChunks.length };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const reset = args.includes("--reset");
  const pastaIdx = args.indexOf("--pasta");
  const pasta = pastaIdx >= 0 ? args[pastaIdx + 1] : PASTA_DEFAULT;
  rodar({ pasta, reset }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { rodar };
