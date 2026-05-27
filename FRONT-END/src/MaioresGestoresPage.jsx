import { useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { lastMonth, yearsForSelect, MESES_PT, formatCurrency } from './utils'
import { supabase } from './supabaseClient'
import DataTable from './DataTable'
import './App.css'

const COLS_FIDC    = ['NOME_GESTORA', 'CNPJ_GESTOR', 'FIDC']
const COLS_FIAGRO  = ['NOME_GESTORA', 'CNPJ_GESTOR', 'FIAGRO']
const COLS_COMPRAS = [
  'NOME_GESTORA', 'CNPJ_GESTOR', 'NOME_FUNDO', 'CNPJ_FUNDO',
  'NOME_FUNDO_INVESTIDO', 'CNPJ_FUNDO_INVESTIDO', 'TIPO_FUNDO_INVESTIDO',
  'VALOR_COMPRADO', 'VALOR_VENDIDO', 'SALDO_MES',
]
const COLS_NOVOS = ['NOME_GESTORA', 'CNPJ_GESTOR', 'NOME_FUNDO', 'CNPJ_FUNDO', 'TIPO_FUNDO', 'DATA_INICIO']

const CURRENCY_COLS = new Set(['FIDC', 'FIAGRO', 'VALOR_COMPRADO', 'VALOR_VENDIDO', 'SALDO_MES'])

function MaioresGestoresPage() {
  const init = lastMonth()
  const [mes, setMes] = useState(init.mes)
  const [ano, setAno] = useState(init.ano)
  const [loading, setLoading]   = useState(false)
  const [gestores, setGestores] = useState([])
  const [compras, setCompras]   = useState([])
  const [novos, setNovos]       = useState([])
  const [carregou, setCarregou] = useState(false)
  const [erro, setErro]         = useState(null)

  const handleLoad = async () => {
    setLoading(true); setErro(null); setCarregou(false)
    try {
      const { data, error } = await supabase.rpc('relatorio_maiores_gestores', { mes, ano })
      if (error) {
        if (/Could not find the function|does not exist/i.test(error.message)) {
          throw new Error(
            'Relatório indisponível no PoC. Requer migração completa de cda_* + ' +
            'REGISTRO_FUNDO completo + criação da RPC relatorio_maiores_gestores.',
          )
        }
        throw error
      }
      setGestores(data?.gestores || [])
      setCompras(data?.compras || [])
      setNovos(data?.novos_fundos || [])
      setCarregou(true)
    } catch (e) {
      setErro(e.message); setGestores([]); setCompras([]); setNovos([])
    } finally {
      setLoading(false)
    }
  }

  // Listas separadas: gestoras com FIDC>0 e gestoras com FIAGRO>0 (ordenadas desc)
  const gestoresFidc   = useMemo(
    () => gestores.filter((g) => Number(g.FIDC)   > 0).sort((a, b) => Number(b.FIDC)   - Number(a.FIDC)),
    [gestores]
  )
  const gestoresFiagro = useMemo(
    () => gestores.filter((g) => Number(g.FIAGRO) > 0).sort((a, b) => Number(b.FIAGRO) - Number(a.FIAGRO)),
    [gestores]
  )

  const exportXlsx = () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(gestoresFidc,   { header: COLS_FIDC    }), 'MAIORES GESTORES FIDC')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(gestoresFiagro, { header: COLS_FIAGRO  }), 'MAIORES GESTORES FIAGRO')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(compras,        { header: COLS_COMPRAS }), 'COMPRAS MAIORES GESTORES')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(novos,          { header: COLS_NOVOS   }), 'NOVOS FIDCS FIAGROS')
    XLSX.writeFile(wb, `MAIORES_GESTORES_${String(mes).padStart(2,'0')}_${ano}.xlsx`)
  }

  const anos = yearsForSelect()
  const algumDado = gestoresFidc.length + gestoresFiagro.length + compras.length + novos.length > 0

  return (
    <div className="report-page">
      <div className="report-header">
        <p>PL FIDC/FIAGRO por gestora, compras CDA e novos FIDCs/FIAGROs no mês</p>
      </div>

      <div className="report-filters">
        <label>
          <span>Mês</span>
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))}>
            {MESES_PT.map((label, idx) => <option key={idx + 1} value={idx + 1}>{label}</option>)}
          </select>
        </label>
        <label>
          <span>Ano</span>
          <select value={ano} onChange={(e) => setAno(Number(e.target.value))}>
            {anos.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <button type="button" onClick={handleLoad} disabled={loading}>
          {loading ? 'Carregando...' : 'Atualizar'}
        </button>
        {carregou && algumDado && (
          <button type="button" onClick={exportXlsx}>Exportar Excel</button>
        )}
      </div>

      {erro && <div className="report-error">Erro: {erro}</div>}

      {carregou && (
        <>
          <SheetSection title="MAIORES GESTORES FIDC"    cols={COLS_FIDC}    rows={gestoresFidc}   />
          <SheetSection title="MAIORES GESTORES FIAGRO"  cols={COLS_FIAGRO}  rows={gestoresFiagro} />
          <SheetSection title="COMPRAS MAIORES GESTORES" cols={COLS_COMPRAS} rows={compras}        />
          <SheetSection title="NOVOS FIDCS FIAGROS"      cols={COLS_NOVOS}   rows={novos}          />
        </>
      )}
    </div>
  )
}

function SheetSection({ title, cols, rows }) {
  const renderCell = (c, r) => {
    const v = r?.[c]
    if (v == null || v === '') return '-'
    if (CURRENCY_COLS.has(c))  return formatCurrency(v)
    return v
  }
  return (
    <section className="report-section">
      <h2>{title} <span className="report-count">({rows.length})</span></h2>
      <DataTable cols={cols} rows={rows} renderCell={renderCell} emptyText="Nenhum registro nesse período." />
    </section>
  )
}

export default MaioresGestoresPage
