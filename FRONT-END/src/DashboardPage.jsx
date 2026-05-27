import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import './App.css'

const CARDS = [
  { key: 'FIDC',      label: 'FIDCs ativos'   },
  { key: 'FIAGRO',    label: 'FIAGROs ativos' },
  { key: 'CRI',       label: 'CRIs'           },
  { key: 'CRA',       label: 'CRAs'           },
  { key: 'DEBENTURE', label: 'Debêntures'     },
]

const fmtNum = (n) => Number(n || 0).toLocaleString('pt-BR')

const fmtPL = (v) => {
  const n = Number(v || 0)
  if (n >= 1e12) return `R$ ${(n / 1e12).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} tri`
  if (n >= 1e9)  return `R$ ${(n / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} bi`
  if (n >= 1e6)  return `R$ ${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
}

const fmtRef = (s) => {
  const m = String(s || '').match(/(\d{4})-(\d{2})/)
  return m ? `${m[2]}/${m[1]}` : (s || '')
}

const fmtDate = (s) => {
  if (!s) return '-'
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s
}

// ─── Tabela com colunas redimensionáveis ──────────────────────────────────────
//  - colunas com `fill: true` ocupam o espaço restante (sem largura fixa)
//  - `fit`: tabela ocupa 100% da largura do painel (sem scroll horizontal)
function DashTable({ columns, rows, emptyText = 'Sem registros.', fit = false }) {
  const [widths, setWidths] = useState(() =>
    Object.fromEntries(columns.filter((c) => !c.fill).map((c) => [c.key, c.width || 140])),
  )
  const resizing = useRef(null)

  useEffect(() => {
    const onMove = (e) => {
      if (!resizing.current) return
      const { key, startX, startW } = resizing.current
      const next = Math.max(48, startW + (e.clientX - startX))
      setWidths((w) => ({ ...w, [key]: next }))
    }
    const onUp = () => { resizing.current = null }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  const startResize = (e, key) => {
    e.preventDefault(); e.stopPropagation()
    resizing.current = { key, startX: e.clientX, startW: widths[key] || 140 }
  }

  return (
    <div className={`dash-table-wrap${fit ? ' dash-table-wrap--fit' : ''}`}>
      <table className="dash-mini-table" style={fit ? { width: '100%' } : undefined}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key}
                  style={{ width: c.fill ? undefined : widths[c.key], textAlign: c.align || 'left' }}>
                {c.label}
                {!c.fill && (
                  <span className="dash-col-resizer" onMouseDown={(e) => startResize(e, c.key)} />
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={columns.length}>{emptyText}</td></tr>}
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.key}
                    style={{ width: c.fill ? undefined : widths[c.key], textAlign: c.align || 'left' }}
                    title={typeof r[c.key] === 'string' ? r[c.key] : undefined}>
                  {c.render ? c.render(r) : (r[c.key] ?? '-')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function DashboardPage() {
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro]       = useState(null)

  useEffect(() => {
    let cancel = false
    ;(async () => {
      try {
        const { data, error } = await supabase.rpc('dashboard')
        if (cancel) return
        if (error) throw error
        setData(data)
        setLoading(false)
      } catch (e) {
        if (!cancel) { setErro(e.message); setLoading(false) }
      }
    })()
    return () => { cancel = true }
  }, [])

  if (loading) return <div className="report-page"><p>Carregando dashboard…</p></div>
  if (erro)    return <div className="report-page"><div className="report-error">Erro: {erro}</div></div>

  const m = data?.metricas || {}

  // Novos FIDCs/FIAGROs — sem coluna Administrador
  const colsNovos = [
    { key: 'nome',        label: 'Nome',          width: 320 },
    { key: 'data_inicio', label: 'Data de Início', width: 130, render: (r) => fmtDate(r.data_inicio) },
    { key: 'gestor',      label: 'Gestor',        width: 260 },
  ]

  // Maiores Gestores — Gestor flexível (fill), QTD e PL estreitos, sem scroll (fit)
  const colsGestores = (qtdLabel) => [
    { key: 'gestor',     label: 'Gestor',  fill: true },
    { key: 'qtd_fundos', label: qtdLabel,  width: 72,  align: 'right', render: (r) => fmtNum(r.qtd_fundos) },
    { key: 'pl',         label: 'PL total', width: 104, align: 'right', render: (r) => fmtPL(r.pl) },
  ]

  return (
    <div className="report-page dash">
      <div className="report-header">
        <p>Referência {fmtRef(data?.mes_referencia)}</p>
      </div>

      <div className="dash-cards">
        {CARDS.map((c) => (
          <div className="dash-card" key={c.key}>
            <span className="dash-card__label">{c.label}</span>
            <span className="dash-card__value">{fmtNum(m[c.key]?.total)}</span>
            <span className="dash-card__delta">+{fmtNum(m[c.key]?.novos)} novos no mês</span>
          </div>
        ))}
      </div>

      <div className="dash-grid">
        <section className="dash-panel">
          <h2 className="dash-panel__title">Novos FIDCs do mês</h2>
          <DashTable columns={colsNovos} rows={data?.novos_fidc || []} emptyText="Sem registros no mês." />
        </section>
        <section className="dash-panel">
          <h2 className="dash-panel__title">Novos FIAGROs do mês</h2>
          <DashTable columns={colsNovos} rows={data?.novos_fiagro || []} emptyText="Sem registros no mês." />
        </section>
        <section className="dash-panel">
          <h2 className="dash-panel__title">Maiores Gestores de FIDC</h2>
          <DashTable fit columns={colsGestores('QTD FIDC')} rows={data?.maiores_gestores_fidc || []} />
        </section>
        <section className="dash-panel">
          <h2 className="dash-panel__title">Maiores Gestores de FIAGRO</h2>
          <DashTable fit columns={colsGestores('QTD FIAGRO')} rows={data?.maiores_gestores_fiagro || []} />
        </section>
      </div>
    </div>
  )
}

export default DashboardPage
