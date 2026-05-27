import { useState } from 'react'
import * as XLSX from 'xlsx'
import { lastMonth, yearsForSelect, MESES_PT, formatCurrency } from './utils'
import { supabase } from './supabaseClient'
import DataTable from './DataTable'
import './App.css'

const COLS_TOP    = ['DATA_REFERENCIA', 'Denominacao Social', 'CNPJ do Fundo', 'Patrimonio Liquido (PL)', 'Gestor']
const COLS_INVEST = ['DATA_REFERENCIA', 'Denominacao Social', 'CNPJ do Fundo', 'Tipo de Ativo', 'CNPJ do Ativo', 'Denominacao do Ativo', 'Valor Comprado']
const COLS_BUYERS = ['DATA_REFERENCIA', 'Denominacao Social', 'CNPJ do Fundo', 'Patrimonio Liquido (PL)', 'Gestor', 'Quantidade comprada no mes (R$)']
const COLS_FIDCS  = ['DATA_REFERENCIA', 'Denominacao Social', 'CNPJ do Fundo', 'Tipo de Ativo', 'CNPJ do Ativo', 'Denominacao do Ativo', 'Valor Comprado']

const CURRENCY_COLS = new Set(['Patrimonio Liquido (PL)', 'Valor Comprado', 'Quantidade comprada no mes (R$)'])

function Top100MultimercadosPage() {
  const init = lastMonth()
  const [mes, setMes] = useState(init.mes)
  const [ano, setAno] = useState(init.ano)
  const [loading, setLoading] = useState(false)
  const [top, setTop]         = useState([])
  const [invest, setInvest]   = useState([])
  const [buyers, setBuyers]   = useState([])
  const [fidcs, setFidcs]     = useState([])
  const [carregou, setCarregou] = useState(false)
  const [erro, setErro]         = useState(null)

  const handleLoad = async () => {
    setLoading(true); setErro(null); setCarregou(false)
    try {
      const { data, error } = await supabase.rpc('relatorio_top100_multimercados', { mes, ano })
      if (error) {
        if (/Could not find the function|does not exist/i.test(error.message)) {
          throw new Error(
            'Relatório indisponível no PoC. Requer migração de INF_DIARIO_FI, ' +
            'REGISTRO_CLASSE completo e cda_* + criação da RPC relatorio_top100_multimercados.',
          )
        }
        throw error
      }
      setTop(data?.maiores_fim || [])
      setInvest(data?.invest_fim || [])
      setBuyers(data?.maiores_compradores_fidc || [])
      setFidcs(data?.fidcs_comprados || [])
      setCarregou(true)
    } catch (e) {
      setErro(e.message); setTop([]); setInvest([]); setBuyers([]); setFidcs([])
    } finally {
      setLoading(false)
    }
  }

  const exportXlsx = () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(top,    { header: COLS_TOP    }), 'MAIORES MULTIMERCADOS')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invest, { header: COLS_INVEST }), 'INVEST. MAIORES MULTI')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(buyers, { header: COLS_BUYERS }), 'MAIORES COMPRADORES FIDC')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fidcs,  { header: COLS_FIDCS  }), 'FIDCS COMPRADOS')
    const mm = String(mes).padStart(2, '0')
    XLSX.writeFile(wb, `MAIORES_MULTI_MERCADOS_${mm}_${ano}_A_${mm}_${ano}.xlsx`)
  }

  const anos = yearsForSelect()

  return (
    <div className="report-page">
      <div className="report-header">
        <p>Top 100 multimercados por PL e compras de FIDC do mês</p>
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
        {carregou && (top.length + invest.length + buyers.length + fidcs.length > 0) && (
          <button type="button" onClick={exportXlsx}>Exportar Excel</button>
        )}
      </div>

      {erro && <div className="report-error">Erro: {erro}</div>}

      {carregou && (
        <>
          <SheetSection title="MAIORES MULTIMERCADOS"    cols={COLS_TOP}    rows={top}    />
          <SheetSection title="INVEST. MAIORES MULTI"    cols={COLS_INVEST} rows={invest} />
          <SheetSection title="MAIORES COMPRADORES FIDC" cols={COLS_BUYERS} rows={buyers} />
          <SheetSection title="FIDCS COMPRADOS"          cols={COLS_FIDCS}  rows={fidcs}  />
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

export default Top100MultimercadosPage
