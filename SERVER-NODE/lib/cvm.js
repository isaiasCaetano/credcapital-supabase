// Helpers genéricos para baixar e parsear arquivos da CVM (dados.cvm.gov.br).
// Todos os arquivos da CVM vêm em ZIP com CSVs em latin-1 separados por ';'.

const AdmZip = require("adm-zip");
const { parse } = require("csv-parse/sync");
const iconv = require("iconv-lite");

/**
 * Baixa um ZIP da CVM e retorna um AdmZip pronto para uso.
 * @param {string} url
 * @returns {Promise<AdmZip>}
 */
async function baixarZip(url) {
  console.log(`  GET ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ao baixar ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  console.log(`    ${(buf.length / 1024 / 1024).toFixed(1)} MB recebidos`);
  return new AdmZip(buf);
}

/**
 * Lê um CSV de dentro do ZIP, decodifica latin-1 e retorna array de objetos.
 * @param {AdmZip} zip
 * @param {string} nomeArquivo  ex: 'cad_fi_completo_202411.csv'
 * @returns {Array<object>}
 */
function lerCSVdoZip(zip, nomeArquivo) {
  const entry = zip.getEntry(nomeArquivo);
  if (!entry) {
    throw new Error(`Arquivo "${nomeArquivo}" não encontrado no ZIP. Disponíveis: ${zip.getEntries().map(e => e.entryName).join(", ")}`);
  }
  const buf = entry.getData();
  // CVM usa latin-1 (ISO-8859-1)
  const texto = iconv.decode(buf, "latin1");
  const rows = parse(texto, {
    delimiter: ";",
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_quotes: true,
    relax_column_count: true,
  });
  return rows;
}

/**
 * Lista os nomes de arquivos dentro do ZIP (pra debug).
 */
function listarArquivosZip(zip) {
  return zip.getEntries().map((e) => e.entryName);
}

/**
 * Calcula o ID_MES_ANO inteiro do mês passado.
 * Ex: ('202411') → 202411 (int)
 */
function mesAnoToInt(s) {
  const n = parseInt(String(s).replace(/\D/g, ""), 10);
  if (n < 200001 || n > 209912) {
    throw new Error(`mes_ano inválido: ${s}`);
  }
  return n;
}

/**
 * Faixa de meses YYYYMM entre [inicio, fim] inclusive.
 */
function faixaMeses(inicio, fim) {
  const out = [];
  let y = Math.floor(inicio / 100);
  let m = inicio % 100;
  const endY = Math.floor(fim / 100);
  const endM = fim % 100;
  while (y < endY || (y === endY && m <= endM)) {
    out.push(y * 100 + m);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/**
 * Mês anterior (formato YYYYMM int).
 */
function mesAnterior(d = new Date()) {
  const ano = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
  const mes = d.getMonth() === 0 ? 12 : d.getMonth(); // getMonth é 0-based; -1 é mês anterior natural
  return ano * 100 + mes;
}

module.exports = { baixarZip, lerCSVdoZip, listarArquivosZip, mesAnoToInt, faixaMeses, mesAnterior };
