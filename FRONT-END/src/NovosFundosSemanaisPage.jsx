import { useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { lastWeekRange } from './utils'
import { supabase } from './supabaseClient'
import DataTable from './DataTable'
import './App.css'

const COLS = [
  'DATA_INICIO', 'TIPO_FUNDO', 'NOME_FUNDO', 'CNPJ_FUNDO',
  'NOME_GESTORA', 'CNPJ_GESTORA', 'NOME_ADMINISTRADOR', 'CNPJ_ADMINISTRADOR',
]

const isFidc   = (r) => /\bFIDC\b/i.test(`${r.TIPO_FUNDO || ''} ${r.NOME_FUNDO || ''}`)
const isFiagro = (r) => /\bFIAGRO\b/i.test(`${r.TIPO_FUNDO || ''} ${r.NOME_FUNDO || ''}`)

function NovosFundosSemanaisPage() {
  const initial = lastWeekRange()
  const [dataInicio, setDataInicio] = useState(initial.dataInicio)
  const [dataFim, setDataFim]       = useState(initial.dataFim)
  const [loading, setLoading]       = useState(false)
  const [rows, setRows]             = useState([])
  const [carregou, setCarregou]     = useState(false)
  const [erro, setErro]             = useState(null)

  const handleLoad = async () => {
    setLoading(true); setErro(null); setCarregou(false)
    try {
      const { data, error } = await supabase.rpc('relatorio_novos_semanais', {
        data_inicio: dataInicio, data_fim: dataFim,
      })
      if (error) {
        if (/Could not find the function|does not exist/i.test(error.message)) {
          throw new Error(
            'Relatório indisponível no PoC. Requer migração completa das tabelas ' +
            'REGISTRO_FUNDO e INF_MENSAL_FIAGRO + criação da RPC relatorio_novos_semanais.',
          )
        }
        throw error
      }
      setRows(data?.fidcs || data || [])
      setCarregou(true)
    } catch (e) {
      setErro(e.message); setRows([])
    } finally {
      setLoading(false)
    }
  }

  const fidcs   = useMemo(() => rows.filter(isFidc),   [rows])
  const fiagros = useMemo(() => rows.filter(isFiagro), [rows])

  const exportXlsx = () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fidcs,   { header: COLS }), 'FIDCs')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fiagros, { header: COLS }), 'Fiagro')
    const di = dataInicio.replaceAll('-', '')
    const df = dataFim.replaceAll('-', '')
    XLSX.writeFile(wb, `NOVOS_FUNDOS_${di}_${df}.xlsx`)
  }

  return (
    <div className="report-page">
      <div className="report-header">
        <p>FIDCs e FIAGROs criados em uma janela de datas</p>
      </div>

      <div className="report-filters">
        <label>
          <span>Data inicial</span>
          <input type="date" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} />
        </label>
        <label>
          <span>Data final</span>
          <input type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} />
        </label>
        <button type="button" onClick={handleLoad} disabled={loading}>
          {loading ? 'Carregando...' : 'Buscar'}
        </button>
        {carregou && (fidcs.length > 0 || fiagros.length > 0) && (
          <button type="button" onClick={exportXlsx}>Exportar Excel</button>
        )}
      </div>

      {erro && <div className="report-error">Erro: {erro}</div>}

      {carregou && (
        <>
          <SheetSection title="FIDCs"  cols={COLS} rows={fidcs} />
          <SheetSection title="Fiagro" cols={COLS} rows={fiagros} />
        </>
      )}
    </div>
  )
}

function SheetSection({ title, cols, rows }) {
  return (
    <section className="report-section">
      <h2>{title} <span className="report-count">({rows.length})</span></h2>
      <DataTable cols={cols} rows={rows} emptyText="Nenhum registro nesse período." />
    </section>
  )
}

export default NovosFundosSemanaisPage
