import { useEffect, useRef, useState } from 'react'
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ReferenceLine, ResponsiveContainer,
} from 'recharts'
import jsPDF from 'jspdf'
import html2canvas from 'html2canvas'
import { supabase } from './supabaseClient'
import './RelatorioPage.css'

// ─── Paleta CredCapital ───────────────────────────────────────────────────────
const CC = {
  bg:      '#020617',
  surface: '#0f172a',
  border:  '#1e293b',
  text:    '#f1f5f9',
  soft:    '#64748b',
  purple:  '#a855f7',
  cyan:    '#22d3ee',
  magenta: '#e879f9',
  // classes em sequência — 14 cores distintas, sem repetição
  classes: [
    '#a855f7', '#22d3ee', '#f97316', '#22c55e', '#f43f5e', '#eab308',
    '#3b82f6', '#14b8a6', '#ec4899', '#84cc16', '#06b6d4', '#8b5cf6',
    '#ef4444', '#d97706',
  ],
  total:   '#f1f5f9',
  over30:  '#f87171',
  over60:  '#fb923c',
  over90:  '#facc15',
  aloc:    '#22d3ee',
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
const MESES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']
const fmtMes = (v) => { const s = String(v); return `${MESES[+s.slice(4)-1]}/${s.slice(2,4)}` }
const fmtBRL = (v) => (v == null ? '-' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const fmtBRLShort = (v) => {
  const n = Number(v)
  if (!v || isNaN(n)) return ''
  if (Math.abs(n) >= 1e9) return `R$${(n/1e9).toFixed(1)}B`
  if (Math.abs(n) >= 1e6) return `R$${(n/1e6).toFixed(1)}M`
  if (Math.abs(n) >= 1e3) return `R$${(n/1e3).toFixed(0)}K`
  return `R$${n.toFixed(0)}`
}
const fmtPct = (v) => (v == null ? '-' : `${Number(v).toFixed(2)}%`)

const TT_STYLE  = { fontSize: '10px', lineHeight: 1.4, margin: 0 }
const TT_LABEL  = { fontSize: '10px', fontWeight: 600, color: CC.cyan, margin: '0 0 2px' }

const TooltipBRL = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="cc-tooltip">
      <p style={TT_LABEL}>{label}</p>
      {payload.map((p) => (
        <p key={p.dataKey} style={{ ...TT_STYLE, color: p.color }}>
          {p.name}: {fmtBRL(p.value)}
        </p>
      ))}
    </div>
  )
}
const TooltipPct = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="cc-tooltip">
      <p style={TT_LABEL}>{label}</p>
      {payload.map((p) => (
        <p key={p.dataKey} style={{ ...TT_STYLE, color: p.color }}>
          {p.name}: {fmtPct(p.value)}
        </p>
      ))}
    </div>
  )
}

const axisProps = { stroke: CC.soft, tick: { fill: CC.soft, fontSize: 11 } }
const gridProps = { strokeDasharray: '3 3', stroke: CC.border }

// ─── Card de um fundo ─────────────────────────────────────────────────────────
function FundoRelatorio({ cnpj, nome, cardRef }) {
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { data, error } = await supabase.rpc('relatorio_fundo', { cnpj })
        if (cancelled) return
        if (error) {
          if (/Could not find the function|does not exist/i.test(error.message)) {
            throw new Error(
              'Relatório indisponível no PoC. Requer migração de INF_MENSAL_TAB_X_2, ' +
              'INF_MENSAL_TAB_V, INF_MENSAL_TAB_VI, cda_* + criação da RPC relatorio_fundo.',
            )
          }
          throw error
        }
        setData(data || {})
        setLoading(false)
      } catch (e) {
        if (!cancelled) { setError(e.message); setLoading(false) }
      }
    })()
    return () => { cancelled = true }
  }, [cnpj])

  if (loading) return <div ref={cardRef} className="cc-card cc-card--loading">Carregando {nome || cnpj}…</div>
  if (error)   return <div ref={cardRef} className="cc-card cc-card--error">Erro: {error}</div>
  if (!data)   return null

  const classes = data.classes || []

  // ── Monta dados do gráfico PL ─────────────────────────────────────────────
  // Cada série/subclasse recebe um índice numérico como dataKey (seguro no recharts)
  const seriesIndexMap = {}
  classes.forEach((cl, i) => { seriesIndexMap[cl.nome] = i })

  // Agrupa por mês → {mes, classe_0: pl, classe_1: pl, ..., total}
  const plByMes = {}
  ;(data.historico_pl || []).forEach((r) => {
    const key = r.ID_MES_ANO
    if (!plByMes[key]) plByMes[key] = { mes: fmtMes(key), total: 0 }
    const idx = seriesIndexMap[r.serie]
    if (idx !== undefined) plByMes[key][`classe_${idx}`] = r.pl
    plByMes[key].total = (plByMes[key].total || 0) + (r.pl || 0)
  })
  const plData = Object.values(plByMes)

  // ── Inadimplência ─────────────────────────────────────────────────────────
  const inadData = (data.inadimplencia || []).map((r) => ({
    mes: fmtMes(r.ID_MES_ANO),
    'Over 30': r.over30,
    'Over 60': r.over60,
    'Over 90': r.over90,
  }))

  // ── Alocação ──────────────────────────────────────────────────────────────
  const alocData = (data.alocacao || []).map((r) => ({
    mes: fmtMes(r.ID_MES_ANO),
    'Alocação DC': r.aloc_pct,
  }))

  // ── Estatísticas rápidas ──────────────────────────────────────────────────
  const ultimoPL      = plData.at(-1)?.total
  const ultimoOver30  = inadData.at(-1)?.['Over 30']
  const ultimoAloc    = alocData.at(-1)?.['Alocação DC']
  const nomeFundo     = data.historico_pl[0]?.DENOM_SOCIAL || nome || cnpj

  return (
    <div ref={cardRef} className="cc-card">
      {/* Cabeçalho */}
      <div className="cc-card-header">
        <div>
          <h2 className="cc-fund-name">{nomeFundo}</h2>
          <p className="cc-fund-info"><span>Gestor:</span> {data.gestor || '-'}</p>
          <p className="cc-fund-info"><span>Administrador:</span> {data.administrador || '-'}</p>
          <span className="cc-fund-cnpj">CNPJ: {cnpj}</span>
          <p className="cc-fund-info cc-fund-pl">
            <span>PL Total:</span> {fmtBRL(ultimoPL)}
          </p>
        </div>
        <div className="cc-stats">
          <div className="cc-stat">
            <span className="cc-stat-label">Alocação DC</span>
            <span className="cc-stat-value" style={{ color: CC.aloc }}>{fmtPct(ultimoAloc)}</span>
          </div>
          <div className="cc-stat">
            <span className="cc-stat-label">Carteira Adimplente</span>
            <span className="cc-stat-value" style={{ color: CC.cyan }}>{fmtBRL(data.carteira_adimplente)}</span>
          </div>
          <div className="cc-stat">
            <span className="cc-stat-label">Valor em Atraso</span>
            <span className="cc-stat-value" style={{ color: CC.over60 }}>{fmtBRL(data.valor_atraso)}</span>
          </div>
          <div className="cc-stat">
            <span className="cc-stat-label">PDD</span>
            <span className="cc-stat-value" style={{ color: CC.magenta }}>{fmtBRL(data.provisao)}</span>
          </div>
          <div className="cc-stat">
            <span className="cc-stat-label">Over 30</span>
            <span className="cc-stat-value" style={{ color: CC.over30 }}>{fmtPct(ultimoOver30)}</span>
          </div>
        </div>
      </div>

      {/* Gráfico PL — sempre visível para layout uniforme */}
      <div className="cc-chart-block">
        <h3 className="cc-chart-title">Patrimônio Líquido Total</h3>
        {plData.length > 0 ? (
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={plData} margin={{ top: 8, right: 20, left: 10, bottom: 8 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="mes" {...axisProps} />
              <YAxis tickFormatter={fmtBRLShort} {...axisProps} width={72} />
              <Tooltip content={<TooltipBRL />} wrapperStyle={{ background: 'transparent', border: 'none', boxShadow: 'none' }} />
              <Legend wrapperStyle={{ color: CC.soft, fontSize: 12 }} />
              <Line
                type="monotone"
                dataKey="total"
                name="PL Total"
                stroke={CC.cyan}
                dot={false}
                strokeWidth={2.5}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="cc-no-data">Sem dados de PL disponíveis</div>
        )}
      </div>

      {/* Gráfico Atrasos (Over) */}
      <div className="cc-chart-block">
        <h3 className="cc-chart-title">Atrasos (Over)</h3>
        {inadData.length > 0 ? (
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={inadData} margin={{ top: 8, right: 20, left: 10, bottom: 8 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="mes" {...axisProps} />
              <YAxis tickFormatter={(v) => `${v}%`} {...axisProps} width={52} />
              <Tooltip content={<TooltipPct />} wrapperStyle={{ background: 'transparent', border: 'none', boxShadow: 'none' }} />
              <Legend wrapperStyle={{ color: CC.soft, fontSize: 12 }} />
              <Line type="monotone" dataKey="Over 30" stroke={CC.over30} dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="Over 60" stroke={CC.over60} dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="Over 90" stroke={CC.over90} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="cc-no-data">Sem dados de atrasos disponíveis</div>
        )}
      </div>

      {/* Gráfico Provisão */}
      {(() => {
        const provData = (data.historico_provisao || []).map(r => ({
          mes: fmtMes(r.ID_MES_ANO),
          'Provisão': r.provisao,
        }))
        return (
          <div className="cc-chart-block">
            <h3 className="cc-chart-title">Provisão</h3>
            {provData.length > 0 ? (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={provData} margin={{ top: 8, right: 20, left: 10, bottom: 8 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="mes" {...axisProps} />
                  <YAxis tickFormatter={fmtBRLShort} {...axisProps} width={72} />
                  <Tooltip content={<TooltipBRL />} wrapperStyle={{ background: 'transparent', border: 'none', boxShadow: 'none' }} />
                  <Legend wrapperStyle={{ color: CC.soft, fontSize: 12 }} />
                  <Line type="monotone" dataKey="Provisão" stroke={CC.magenta} dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="cc-no-data">Sem dados de provisão disponíveis</div>
            )}
          </div>
        )
      })()}

      {/* Gráfico Alocação — sempre visível para layout uniforme */}
      <div className="cc-chart-block">
        <h3 className="cc-chart-title">Alocação em Direitos Creditórios / PL (%)</h3>
        {alocData.length > 0 ? (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={alocData} margin={{ top: 8, right: 20, left: 10, bottom: 8 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="mes" {...axisProps} />
              <YAxis tickFormatter={(v) => `${v}%`} {...axisProps} width={52} />
              <Tooltip content={<TooltipPct />} wrapperStyle={{ background: 'transparent', border: 'none', boxShadow: 'none' }} />
              <Legend wrapperStyle={{ color: CC.soft, fontSize: 12 }} />
              <ReferenceLine y={50} stroke={CC.magenta} strokeDasharray="5 3"
                label={{ value: 'Mín. 50%', fill: CC.magenta, fontSize: 11 }} />
              <Line type="monotone" dataKey="Alocação DC" stroke={CC.aloc} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="cc-no-data">Sem dados de alocação disponíveis</div>
        )}
      </div>

      {/* Tabelas de carteira: prazo de vencimento e inadimplência */}
      {data.carteira && (
        <div className="cc-chart-block">
          <div className="cc-carteira-grid">
            {/* Tabela a) Por Prazo de Vencimento */}
            <div className="cc-cart-panel">
              <h3 className="cc-chart-title">a) Por Prazo de Vencimento (R$)</h3>
              <table className="cc-cart-table">
                <tbody>
                  <tr className="cc-cart-tr cc-cart-tr--total">
                    <td className="cc-cart-td cc-cart-td--label">Total a Vencer</td>
                    <td className="cc-cart-td cc-cart-td--val">{fmtBRL(data.carteira.a_total)}</td>
                  </tr>
                  {[
                    ['Até 30 dias',        'a1'],
                    ['De 31 a 60 dias',    'a2'],
                    ['De 61 a 90 dias',    'a3'],
                    ['De 91 a 120 dias',   'a4'],
                    ['De 121 a 150 dias',  'a5'],
                    ['De 151 a 180 dias',  'a6'],
                    ['De 181 a 360 dias',  'a7'],
                    ['De 361 a 720 dias',  'a8'],
                    ['De 721 a 1080 dias', 'a9'],
                    ['Acima de 1080 dias', 'a10'],
                  ].map(([label, key]) => (
                    <tr key={key} className="cc-cart-tr">
                      <td className="cc-cart-td cc-cart-td--label">{label}</td>
                      <td className="cc-cart-td cc-cart-td--val">{fmtBRL(data.carteira[key])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Tabela b) Inadimplentes */}
            <div className="cc-cart-panel">
              <h3 className="cc-chart-title">b) Inadimplentes (R$)</h3>
              <table className="cc-cart-table">
                <tbody>
                  <tr className="cc-cart-tr cc-cart-tr--total">
                    <td className="cc-cart-td cc-cart-td--label">Total em Atraso</td>
                    <td className="cc-cart-td cc-cart-td--val" style={{ color: CC.over30 }}>{fmtBRL(data.carteira.b_total)}</td>
                  </tr>
                  {[
                    ['1 a 30 dias',        'b1'],
                    ['31 a 60 dias',       'b2'],
                    ['61 a 90 dias',       'b3'],
                    ['91 a 120 dias',      'b4'],
                    ['121 a 150 dias',     'b5'],
                    ['151 a 180 dias',     'b6'],
                    ['181 a 360 dias',     'b7'],
                    ['361 a 720 dias',     'b8'],
                    ['721 a 1080 dias',    'b9'],
                    ['Acima de 1080 dias', 'b10'],
                  ].map(([label, key]) => (
                    <tr key={key} className="cc-cart-tr">
                      <td className="cc-cart-td cc-cart-td--label">{label}</td>
                      <td className="cc-cart-td cc-cart-td--val"
                          style={{ color: (data.carteira[key] || 0) > 0 ? CC.over30 : CC.soft }}>
                        {fmtBRL(data.carteira[key] ?? 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Desempenho Realizado — últimos 12 meses */}
      <div className="cc-chart-block">
        <h3 className="cc-chart-title">Desempenho Realizado</h3>
        {data.rentabilidade?.length > 0 ? (() => {
          const meses = data.meses_rentabilidade || []
          const mesLabel = (id) => {
            const a = Math.floor(id / 100), m = id % 100
            return `${MESES[m - 1]}/${String(a).slice(2)}`
          }
          return (
            <div className="cc-rent-wrap">
              <table className="cc-rent-table">
                <thead>
                  <tr>
                    <th className="cc-rent-th cc-rent-col-serie">Série</th>
                    {meses.map(id => (
                      <th key={id} className="cc-rent-th">{mesLabel(id)}</th>
                    ))}
                    <th className="cc-rent-th cc-rent-th--acum">Acum. 12m</th>
                  </tr>
                  <tr>
                    <th className="cc-rent-th cc-rent-col-serie" />
                    {meses.map(id => (
                      <th key={id} className="cc-rent-th cc-rent-subhead">% a.m.</th>
                    ))}
                    <th className="cc-rent-th cc-rent-subhead cc-rent-th--acum">%</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rentabilidade.map((row, ri) => (
                    <tr key={ri} className="cc-rent-tr">
                      <td className="cc-rent-td cc-rent-col-serie">{row.serie}</td>
                      {meses.map(id => {
                        const v = row[String(id)]
                        return (
                          <td key={id} className="cc-rent-td"
                              style={{ color: v == null ? CC.soft : v >= 0 ? CC.cyan : CC.over30 }}>
                            {v != null ? `${Number(v).toFixed(2)}%` : '—'}
                          </td>
                        )
                      })}
                      <td className="cc-rent-td cc-rent-td--acum"
                          style={{ color: row.acum == null ? CC.soft : row.acum >= 0 ? CC.purple : CC.over30 }}>
                        {row.acum != null ? `${Number(row.acum).toFixed(2)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        })() : (
          <div className="cc-no-data">Sem dados de desempenho disponíveis</div>
        )}
      </div>
    </div>
  )
}

// ─── Página principal ─────────────────────────────────────────────────────────
export default function RelatorioPage({ selectedCnpjs, onBack }) {
  const cardRefs  = useRef({})
  const [pdfLoading, setPdfLoading] = useState(false)

  const setRef = (cnpj) => (el) => { if (el) cardRefs.current[cnpj] = el }

  const handleGeneratePdf = async () => {
    setPdfLoading(true)
    const frame = () => new Promise(r => requestAnimationFrame(r))
    try {
      const pdf     = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const pageW   = pdf.internal.pageSize.getWidth()
      const pageH   = pdf.internal.pageSize.getHeight()
      const MARGIN  = 6
      const INNER_W = pageW - MARGIN * 2
      const GAP     = 3
      const PDF_BG     = '#1d1f24'
      const PDF_BG_RGB = [29, 31, 36]

      const fillPageBg = () => {
        pdf.setFillColor(...PDF_BG_RGB)
        pdf.rect(0, 0, pageW, pageH, 'F')
      }

      const capture = async (el) => {
        const canvas = await html2canvas(el, {
          scale: 2, backgroundColor: PDF_BG, useCORS: true, logging: false,
        })
        // JPEG evita problemas de assinatura PNG no jsPDF
        const imgData = canvas.toDataURL('image/jpeg', 0.92)
        const pdfH    = (canvas.height / canvas.width) * INNER_W
        return { imgData, pdfH }
      }

      let curY  = MARGIN
      let first = true
      const newPage = () => { pdf.addPage(); fillPageBg(); curY = MARGIN }

      const placeImage = ({ imgData, pdfH }) => {
        if (curY + pdfH > pageH - MARGIN) newPage()
        pdf.addImage(imgData, 'JPEG', MARGIN, curY, INNER_W, pdfH)
        curY += pdfH + GAP
      }

      for (const { cnpj } of selectedCnpjs) {
        const cardEl = cardRefs.current[cnpj]
        if (!cardEl) continue
        if (!first) newPage()
        first = false
        fillPageBg()
        curY = MARGIN

        const headerEl = cardEl.querySelector('.cc-card-header')
        if (headerEl) placeImage(await capture(headerEl))

        for (const block of cardEl.querySelectorAll('.cc-chart-block')) {
          const wraps = block.querySelectorAll('.cc-rent-wrap')
          wraps.forEach(w => { w.style.overflow = 'visible' })
          await frame()
          placeImage(await capture(block))
          wraps.forEach(w => { w.style.overflow = '' })
          await frame()
        }
      }

      const hoje  = new Date()
      const label = `${String(hoje.getDate()).padStart(2,'0')}-${String(hoje.getMonth()+1).padStart(2,'0')}-${hoje.getFullYear()}`
      pdf.save(`Relatorios_FIDC_${label}.pdf`)
    } catch (e) {
      window.alert(`Erro ao gerar PDF: ${e.message}`)
    } finally {
      setPdfLoading(false)
    }
  }

  return (
    <main className="cc-shell">
      <div className="cc-page-header">
        <button type="button" className="cc-btn-back" onClick={onBack}>← Voltar</button>
        <div className="cc-page-title">
          <h1>Relatórios Gerados</h1>
          <p>{selectedCnpjs.length} fundo(s) selecionado(s)</p>
        </div>
        <button
          type="button"
          className="cc-btn-pdf"
          onClick={handleGeneratePdf}
          disabled={pdfLoading}
        >
          {pdfLoading ? 'Gerando PDF…' : '⬇ Exportar PDF'}
        </button>
      </div>

      <div className="cc-relatorios-list">
        {selectedCnpjs.map(({ cnpj, nome }) => (
          <FundoRelatorio key={cnpj} cnpj={cnpj} nome={nome} cardRef={setRef(cnpj)} />
        ))}
      </div>
    </main>
  )
}
