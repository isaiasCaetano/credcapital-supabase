import { useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from './supabaseClient'
import RelatorioPage from './RelatorioPage'
import NovosFundosSemanaisPage from './NovosFundosSemanaisPage'
import MaioresGestoresPage from './MaioresGestoresPage'
import Top100MultimercadosPage from './Top100MultimercadosPage'
import DashboardPage from './DashboardPage'
import './App.css'
import './RelatorioPage.css'

const MENU_ITEMS = [
  { id: 'dashboard',        label: 'Dashboard',         icon: '📈' },
  { id: 'pesquisa',         label: 'Pesquisa',          icon: '\u{1F50D}' },
  { id: 'novos_semanais',   label: 'Novos Fundos',      icon: '\u{1F4C5}' },
  { id: 'maiores_gestores', label: 'Maiores Gestores',  icon: '\u{1F3E2}' },
  { id: 'top100',           label: 'TOP100 FIM Ativos', icon: '\u{1F4CA}' },
]

// ─── Colunas opcionais por modo ──────────────────────────────────────────────

const INFO_OPTIONS_FUNDOS = [
  { key: 'Cota_CVM',                   label: 'Classe de Cotas' },
  { key: 'Inicio do Fundo',            label: 'Inicio do Fundo' },
  { key: 'Gestão',                     label: 'Gestor' },
  { key: 'Administrador',              label: 'Administrador' },
  { key: 'PL',                         label: 'Patrimônio Líquido' },
  { key: 'Volume de Emissão do FIDC',  label: 'Volume de Emissão'  },
]

const INFO_OPTIONS_ATIVOS = [
  { key: 'Codigo_CETIP',   label: 'Codigo CETIP'     },
  { key: 'Devedor',        label: 'Devedor'           },
  { key: 'Emissor',        label: 'Emissor'           },
  { key: 'Setor',          label: 'Setor'             },
  { key: 'Volume_Emissao', label: 'Volume de Emissão' },
  { key: 'Data_Emissao',   label: 'Data de Emissão'   },
  { key: 'Data_Vencimento',label: 'Data de Vencimento'},
  { key: 'Remuneracao',    label: 'Remuneração'       },
]

const SITUATION_OPTIONS = [
  { key: 'funcionamento_normal', label: 'Em Funcionamento Normal' },
  { key: 'situacao_especial',    label: 'Em Situação Especial'    },
  { key: 'liquidacao',           label: 'Em Liquidação'           },
  { key: 'pre_operacional',      label: 'Fase Pré-Operacional'    },
  { key: 'incorporacao',         label: 'Incorporação'            },
  { key: 'em_analise',           label: 'Em Análise'              },
  { key: 'cancelado',            label: 'Cancelado'               },
]

// ─── Larguras de colunas padrão ───────────────────────────────────────────────

const DEFAULT_WIDTHS_FUNDOS = {
  Nome:                       280,
  CNPJ:                       170,
  Cota_CVM:                   190,
  'Inicio do Fundo':          150,
  'Gestão':                   180,
  Administrador:              190,
  PL:                         180,
  'Volume de Emissão do FIDC':190,
  Situacao:                   180,
}

const DEFAULT_WIDTHS_ATIVOS = {
  Tipo:           120,
  Codigo:         200,
  Codigo_CETIP:   160,
  Devedor:        260,
  Emissor:        220,
  Setor:          180,
  Volume_Emissao: 180,
  Data_Emissao:   140,
  Data_Vencimento:140,
  Remuneracao:    200,
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const formatCurrency = (value) => {
  const num = Number(value)
  if (Number.isNaN(num)) return '-'
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const formatDate = (value) => {
  if (!value) return '-'
  const raw = String(value).trim()
  const brPattern = /^(\d{2})\/(\d{2})\/(\d{4})$/
  if (brPattern.test(raw)) return raw
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleDateString('pt-BR')
  return raw
}

const toExcelDate = (value) => {
  if (!value) return null
  const raw = String(value).trim()
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3])
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (br) return new Date(+br[3], +br[2] - 1, +br[1])
  const d = new Date(raw)
  return isNaN(d) ? value : d
}

const getTodayFileDate = () => {
  const now = new Date()
  return `${String(now.getDate()).padStart(2,'0')}-${String(now.getMonth()+1).padStart(2,'0')}-${now.getFullYear()}`
}

const normalizeText = (value) =>
  String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

// Corrige caracteres corrompidos (U+FFFD) nos valores de segmento CVM.
// Os arquivos CVM foram ingeridos com encoding errado; como os campos s\u00e3o enums
// fixos o mapeamento completo \u00e9 poss\u00edvel sem perda de informa\u00e7\u00e3o.
const _R = '\ufffd' // caractere de substitui\u00e7\u00e3o Unicode armazenado pelo bug de ingest\u00e3o
const SETOR_FIX = {
  [`Gr${_R}os`]:                     'Gr\u00e3os',
  [`H${_R}brido`]:                   'H\u00edbrido',
  [`Log${_R}stica`]:                 'Log\u00edstica',
  [`Pecu${_R}ria`]:                  'Pecu\u00e1ria',
  [`Imobili${_R}rio - Comercial`]:   'Imobili\u00e1rio - Comercial',
  [`Imobili${_R}rio - Residencial`]: 'Imobili\u00e1rio - Residencial',
}
const fixSetor = (val) => (val ? (SETOR_FIX[val] ?? val) : val)

const getSituationRaw = (item) =>
  item?.Situação || item?.Situacao || item?.['Situação do Fundo'] ||
  item?.['Situacao do Fundo'] || item?.Status || item?.['Status do Fundo'] || ''

const matchesSituation = (item, selectedSituations) => {
  if (selectedSituations.length === 0) return true
  const normalized = normalizeText(getSituationRaw(item))
  return selectedSituations.some((sel) => {
    if (sel === 'funcionamento_normal') return normalized.includes('funcionamento') || normalized.includes('operacao normal') || normalized.includes('ativo')
    if (sel === 'situacao_especial')    return normalized.includes('situacao especial')
    if (sel === 'liquidacao')           return normalized.includes('liquidacao')
    if (sel === 'pre_operacional')      return normalized.includes('pre operacional') || normalized.includes('pre-operacional')
    if (sel === 'incorporacao')         return normalized.includes('incorporacao')
    if (sel === 'em_analise')           return normalized.includes('analise')
    if (sel === 'cancelado')            return normalized.includes('cancelado') || normalized.includes('encerrado') || normalized.includes('inativo')
    return false
  })
}

// ─── Componente principal ─────────────────────────────────────────────────────

function App() {
  // Página atual + estado do sidebar (colapsado/expandido)
  const [currentPage, setCurrentPage]   = useState('dashboard')
  const [sidebarOpen, setSidebarOpen]   = useState(false)

  // Tema (claro/escuro) — persiste em localStorage; default escuro
  const [theme, setTheme] = useState(() => localStorage.getItem('tema') || 'dark')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('tema', theme)
  }, [theme])

  // Modo de busca: 'fundos' (FIDC/FIAGRO) | 'ativos' (CRI/CRA/Debêntures)
  const [searchMode, setSearchMode]           = useState('fundos')

  const [term, setTerm]                       = useState('')
  const [keywords, setKeywords]               = useState([])
  const [queryOperator, setQueryOperator]     = useState('OR')
  const [results, setResults]                 = useState([])
  const [loading, setLoading]                 = useState(false)
  const [searched, setSearched]               = useState(false)
  const [selectedSituations, setSelectedSituations] = useState([])
  const [dateStart, setDateStart]                   = useState('')
  const [dateEnd, setDateEnd]                       = useState('')
  const [selectedRows, setSelectedRows]       = useState(new Set())
  const [sortConfig, setSortConfig]           = useState({ key: null, direction: 'asc' })
  const [resizing, setResizing]               = useState(null)
  const [view, setView]                       = useState('search') // 'search' | 'relatorios'

  // Colunas opcionais independentes por modo
  const [selectedInfoFundos, setSelectedInfoFundos] = useState(INFO_OPTIONS_FUNDOS.map(o => o.key))
  const [selectedInfoAtivos, setSelectedInfoAtivos] = useState(INFO_OPTIONS_ATIVOS.map(o => o.key))
  const [columnWidths, setColumnWidths]             = useState(DEFAULT_WIDTHS_FUNDOS)

  const selectAllRef = useRef(null)

  // Muda modo: limpa resultados e ajusta larguras
  const handleModeChange = (mode) => {
    setSearchMode(mode)
    setResults([])
    setSearched(false)
    setSelectedRows(new Set())
    setSortConfig({ key: null, direction: 'asc' })
    setColumnWidths(mode === 'fundos' ? DEFAULT_WIDTHS_FUNDOS : DEFAULT_WIDTHS_ATIVOS)
  }

  const modeLabel = {
    fundos: 'FIDC / FIAGRO',
    CRI: 'CRI',
    CRA: 'CRA',
    DEBENTURE: 'Debêntures',
  }

  // ── Colunas visíveis ────────────────────────────────────────────────────────
  const displayedColumns = useMemo(() => {
    if (searchMode !== 'fundos') {
      const cols = [
        // Tipo e Código são sempre fixos nos modos CRI/CRA/Debêntures
        { key: 'Tipo',   label: 'Tipo',   render: (item) => item.Tipo   || searchMode },
        { key: 'Codigo', label: 'Código',  render: (item) => item.Codigo || '-' },
      ]
      if (selectedInfoAtivos.includes('Codigo_CETIP'))   cols.push({ key: 'Codigo_CETIP',   label: 'Codigo CETIP',      render: (item) => item.Codigo_CETIP   || '-' })
      if (selectedInfoAtivos.includes('Devedor'))        cols.push({ key: 'Devedor',        label: 'Devedor',           render: (item) => item.Devedor        || '-' })
      if (selectedInfoAtivos.includes('Emissor'))        cols.push({ key: 'Emissor',        label: 'Emissor',           render: (item) => item.Emissor        || '-' })
      if (selectedInfoAtivos.includes('Setor'))          cols.push({ key: 'Setor',          label: 'Setor',             render: (item) => fixSetor(item.Setor) || '-' })
      if (selectedInfoAtivos.includes('Volume_Emissao')) cols.push({ key: 'Volume_Emissao', label: 'Volume de Emissão', render: (item) => item.Volume_Emissao != null ? Number(item.Volume_Emissao).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) : '-' })
      if (selectedInfoAtivos.includes('Data_Emissao'))   cols.push({ key: 'Data_Emissao',   label: 'Data de Emissão',   render: (item) => item.Data_Emissao   || '-' })
      if (selectedInfoAtivos.includes('Data_Vencimento'))cols.push({ key: 'Data_Vencimento',label: 'Data de Vencimento',render: (item) => item.Data_Vencimento || '-' })
      if (selectedInfoAtivos.includes('Remuneracao'))    cols.push({ key: 'Remuneracao',    label: 'Remuneração',       render: (item) => item.Remuneracao    || '-' })
      return cols
    }

    // modo fundos
    const cols = [
      { key: 'Nome', label: 'Denominação Social', render: (item) => item.Nome || '-' },
      { key: 'CNPJ', label: 'CNPJ',               render: (item) => item.CNPJ || '-' },
    ]
    if (selectedInfoFundos.includes('Cota_CVM'))                  cols.push({ key: 'Cota_CVM',                  label: 'Classe de Cotas',    render: (item) => item.Cota_CVM || '-' })
    if (selectedInfoFundos.includes('Inicio do Fundo'))           cols.push({ key: 'Inicio do Fundo',           label: 'Início do Fundo',    isDate: true, render: (item) => formatDate(item['Inicio do Fundo']) })
    if (selectedInfoFundos.includes('Gestão'))                    cols.push({ key: 'Gestão',                    label: 'Gestor',             render: (item) => item['Gestão'] || '-' })
    if (selectedInfoFundos.includes('Administrador'))             cols.push({ key: 'Administrador',             label: 'Administrador',      render: (item) => item.Administrador || '-' })
    if (selectedInfoFundos.includes('PL'))                        cols.push({ key: 'PL',                        label: 'Patrimônio Líquido', render: (item) => formatCurrency(item.PL) })
    if (selectedInfoFundos.includes('Volume de Emissão do FIDC')) cols.push({ key: 'Volume de Emissão do FIDC', label: 'Volume de Emissão',  render: (item) => formatCurrency(item['Volume de Emissão do FIDC']) })
    if (selectedSituations.length > 0)                            cols.push({ key: 'Situacao',                  label: 'Situação',           render: (item) => getSituationRaw(item) || '-' })
    return cols
  }, [searchMode, selectedInfoFundos, selectedInfoAtivos, selectedSituations.length])

  // ── Filtros e ordenação ─────────────────────────────────────────────────────

  // Converte qualquer formato de data (ISO, BR, Excel serial) para Date
  const parseItemDate = (val) => {
    if (!val) return null
    const raw = String(val).trim()
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3])
    const br  = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
    if (br)  return new Date(+br[3], +br[2] - 1, +br[1])
    const num = Number(raw)
    if (!Number.isNaN(num) && num > 10000) {
      // Excel serial date (days since 1900-01-01, com bug do dia 29/02/1900)
      return new Date(Date.UTC(1899, 11, 30) + num * 86400000)
    }
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d
  }

  const filteredResults = useMemo(() => {
    let items = results

    if (searchMode === 'fundos') {
      items = items.filter((item) => matchesSituation(item, selectedSituations))

      const dStart = dateStart ? new Date(dateStart) : null
      // Data final só entra se data inicial também estiver preenchida
      const dEnd   = (dateStart && dateEnd) ? new Date(dateEnd) : null

      if (dStart) {
        items = items.filter((item) => {
          const d = parseItemDate(item['Inicio do Fundo'])
          if (!d) return false          // sem data → excluído quando há filtro
          if (dStart && d < dStart) return false
          if (dEnd   && d > dEnd)   return false
          return true
        })
      }
    }

    return items
  }, [results, selectedSituations, searchMode, dateStart, dateEnd])

  const getSortValue = (item, key) => {
    if (key === 'Situacao') return getSituationRaw(item)
    return item?.[key] ?? ''
  }

  const compareValues = (a, b, direction) => {
    const order = direction === 'asc' ? 1 : -1
    const numA = Number(a), numB = Number(b)
    const isNum = (v, n) => !Number.isNaN(n) && v !== ''
    if (isNum(a, numA) && isNum(b, numB)) return (numA - numB) * order
    return String(a).localeCompare(String(b), 'pt-BR', { sensitivity: 'base' }) * order
  }

  const groupedAndSortedResults = useMemo(() => {
    if (searchMode !== 'fundos') {
      if (!sortConfig.key) return filteredResults
      return [...filteredResults].sort((a, b) =>
        compareValues(getSortValue(a, sortConfig.key), getSortValue(b, sortConfig.key), sortConfig.direction)
      )
    }
    // modo fundos: agrupa por CNPJ
    const groupMap = new Map()
    filteredResults.forEach((item, index) => {
      const key = item?.CNPJ || `sem-cnpj-${index}`
      if (!groupMap.has(key)) groupMap.set(key, [])
      groupMap.get(key).push(item)
    })
    const groups = Array.from(groupMap.values())
    if (sortConfig.key) {
      groups.sort((gA, gB) =>
        compareValues(getSortValue(gA[0], sortConfig.key), getSortValue(gB[0], sortConfig.key), sortConfig.direction)
      )
    }
    return groups.flat()
  }, [filteredResults, sortConfig, searchMode])

  const visibleRowIds = useMemo(() => groupedAndSortedResults.map((item) => item.__rowId), [groupedAndSortedResults])
  const selectedVisibleCount = useMemo(() => { let c = 0; visibleRowIds.forEach(id => { if (selectedRows.has(id)) c++ }); return c }, [visibleRowIds, selectedRows])
  const allVisibleSelected = visibleRowIds.length > 0 && selectedVisibleCount === visibleRowIds.length
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected

  useEffect(() => { if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected }, [someVisibleSelected])

  // ── Redimensionamento de colunas ────────────────────────────────────────────
  useEffect(() => {
    if (!resizing) return undefined
    const onMouseMove = (e) => {
      const diff = e.clientX - resizing.startX
      const nextWidth = Math.max(90, resizing.startWidth + diff)
      setColumnWidths((prev) => ({ ...prev, [resizing.key]: nextWidth }))
    }
    const onMouseUp = () => setResizing(null)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => { window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('mouseup', onMouseUp) }
  }, [resizing])

  // ── Handlers ────────────────────────────────────────────────────────────────
  const handleAdd = () => {
    const clean = term.trim()
    if (!clean || keywords.includes(clean)) return
    setKeywords((prev) => [...prev, clean])
    setTerm('')
  }

  const handleSearch = async () => {
    if (keywords.length === 0) { window.alert('Adicione pelo menos um termo antes de pesquisar.'); return }
    // Data final sem data inicial não faz sentido — limpa silenciosamente
    if (!dateStart && dateEnd) setDateEnd('')
    setLoading(true)
    setSearched(true)
    setSelectedRows(new Set())

    const termoBusca = keywords.join(` ${queryOperator} `)
    const isAtivos = searchMode !== 'fundos'

    try {
      // Chama as RPCs do Supabase direto — sem backend Python no caminho.
      const { data, error } = isAtivos
        ? await supabase.rpc('pesquisar_ativos', { termo: termoBusca, tipo: searchMode })
        : await supabase.rpc('pesquisar_fundos', { termo: termoBusca })

      if (error) throw error

      const prepared = Array.isArray(data)
        ? data.map((item, index) => {
            const key = isAtivos
              ? `${item?.Tipo||''}-${item?.Codigo||''}-${index}`
              : `${item?.CNPJ || 'sem-cnpj'}-${index}`
            return { ...item, __rowId: key }
          })
        : []
      setResults(prepared)
    } catch (error) {
      console.error(error)
      window.alert(`Erro ao consultar Supabase.\n\nDetalhe: ${error instanceof Error ? error.message : String(error)}`)
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  const handleClear = () => {
    setTerm(''); setKeywords([]); setQueryOperator('OR')
    setResults([]); setSearched(false)
    setSelectedSituations([]); setSelectedRows(new Set())
    setDateStart(''); setDateEnd('')
    setView('search')
  }

  const toggleInfo = (key) => {
    if (searchMode !== 'fundos') {
      setSelectedInfoAtivos((prev) => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key])
    } else {
      setSelectedInfoFundos((prev) => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key])
    }
  }

  const handleSort = (key) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc'
    }))
  }

  const sortIndicator = (key) => sortConfig.key !== key ? '' : sortConfig.direction === 'asc' ? ' ▲' : ' ▼'

  const toggleRowSelection = (rowId) => {
    setSelectedRows((prev) => {
      const next = new Set(prev)
      const isSelected = next.has(rowId)

      if (searchMode === 'fundos') {
        // Seleciona/desseleciona todo o grupo com mesmo CNPJ
        const item = groupedAndSortedResults.find((r) => r.__rowId === rowId)
        const cnpj = item?.CNPJ
        if (cnpj) {
          const grupo = groupedAndSortedResults
            .filter((r) => r.CNPJ === cnpj)
            .map((r) => r.__rowId)
          isSelected
            ? grupo.forEach((id) => next.delete(id))
            : grupo.forEach((id) => next.add(id))
          return next
        }
      }

      isSelected ? next.delete(rowId) : next.add(rowId)
      return next
    })
  }

  // CNPJs únicos entre as linhas selecionadas (para relatório)
  const uniqueSelectedCnpjs = useMemo(() => {
    const seen = new Set()
    return groupedAndSortedResults
      .filter((item) => selectedRows.has(item.__rowId) && item.CNPJ)
      .filter((item) => { if (seen.has(item.CNPJ)) return false; seen.add(item.CNPJ); return true })
      .map((item) => ({ cnpj: item.CNPJ, nome: item.Nome }))
  }, [groupedAndSortedResults, selectedRows])

  const toggleSelectAllVisible = () => {
    setSelectedRows((prev) => {
      const next = new Set(prev)
      allVisibleSelected ? visibleRowIds.forEach(id => next.delete(id)) : visibleRowIds.forEach(id => next.add(id))
      return next
    })
  }

  const startResize = (e, key) => {
    e.preventDefault(); e.stopPropagation()
    setResizing({ key, startX: e.clientX, startWidth: columnWidths[key] || 150 })
  }

  const selectedVisibleRows = useMemo(
    () => groupedAndSortedResults.filter((item) => selectedRows.has(item.__rowId)),
    [groupedAndSortedResults, selectedRows]
  )

  const exportRowsToXlsx = (rows, filename) => {
    if (rows.length === 0) { window.alert('Não há resultados para exportar.'); return }
    const exportData = rows.map((item) => {
      const row = {}
      displayedColumns.forEach((col) => {
        row[col.label] = col.isDate ? toExcelDate(item[col.key]) : col.render(item)
      })
      return row
    })
    const ws = XLSX.utils.json_to_sheet(exportData, { cellDates: true })
    // Aplica formato de data nas colunas marcadas com isDate
    const dateLabels = new Set(displayedColumns.filter(c => c.isDate).map(c => c.label))
    if (dateLabels.size > 0) {
      const range = XLSX.utils.decode_range(ws['!ref'])
      const dateColIndices = {}
      for (let C = range.s.c; C <= range.e.c; C++) {
        const header = ws[XLSX.utils.encode_cell({ r: 0, c: C })]
        if (header && dateLabels.has(header.v)) dateColIndices[C] = true
      }
      for (let R = range.s.r + 1; R <= range.e.r; R++) {
        for (const C in dateColIndices) {
          const addr = XLSX.utils.encode_cell({ r: R, c: +C })
          if (ws[addr]) ws[addr].z = 'DD/MM/YYYY'
        }
      }
    }
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, searchMode === 'ativos' ? 'CRI_CRA_Deb' : 'Resultados FIDC')
    XLSX.writeFile(wb, filename)
  }

  const exportToXlsx = () => exportRowsToXlsx(groupedAndSortedResults, `${searchMode}_Resultados_${getTodayFileDate()}.xlsx`)
  const exportSelectedToXlsx = () => exportRowsToXlsx(selectedVisibleRows, `${searchMode}_Selecionados_${getTodayFileDate()}.xlsx`)

  const currentInfoOptions = searchMode !== 'fundos' ? INFO_OPTIONS_ATIVOS : INFO_OPTIONS_FUNDOS
  const currentSelectedInfo = searchMode !== 'fundos' ? selectedInfoAtivos : selectedInfoFundos

  // ── Render ──────────────────────────────────────────────────────────────────
  const Sidebar = (
    <nav className={`app-sidebar ${sidebarOpen ? 'app-sidebar--expanded' : ''}`}>
      <button
        type="button"
        className="app-sidebar__toggle"
        onClick={() => setSidebarOpen((v) => !v)}
        aria-label={sidebarOpen ? 'Fechar menu' : 'Abrir menu'}
      >
        <span className="app-sidebar__icon">{sidebarOpen ? '✕' : '☰'}</span>
        <span className="app-sidebar__label">Menu</span>
      </button>
      {MENU_ITEMS.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`app-sidebar__item ${currentPage === m.id ? 'app-sidebar__item--active' : ''}`}
          onClick={() => { setCurrentPage(m.id); setSidebarOpen(false) }}
          title={m.label}
        >
          <span className="app-sidebar__icon">{m.icon}</span>
          <span className="app-sidebar__label">{m.label}</span>
        </button>
      ))}
      {/* Botão de tema claro/escuro — rodapé do sidebar */}
      <button
        type="button"
        className="app-sidebar__theme"
        onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        title={theme === 'dark' ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
        aria-label="Alternar tema"
      >
        <span className="app-sidebar__icon">{theme === 'dark' ? '☀️' : '🌙'}</span>
        <span className="app-sidebar__label">{theme === 'dark' ? 'Modo claro' : 'Modo escuro'}</span>
      </button>
    </nav>
  )

  if (view === 'relatorios') {
    return (
      <RelatorioPage
        selectedCnpjs={uniqueSelectedCnpjs}
        onBack={() => setView('search')}
      />
    )
  }

  // Todas as 4 páginas ficam SEMPRE montadas — só escondemos via display:none.
  // Assim o estado interno (resultados, filtros, datas) persiste ao trocar de página.
  const hidden = { display: 'none' }
  const show   = {}

  // Subtítulo dinâmico: na Pesquisa reflete o tipo selecionado; nos relatórios usa o label do menu
  const pageSubtitle = currentPage === 'pesquisa'
    ? `Pesquisar ${modeLabel[searchMode]}`
    : currentPage === 'dashboard'
    ? 'Visão geral do mercado'
    : (MENU_ITEMS.find((m) => m.id === currentPage)?.label ?? '')

  return (
    <main className="app-shell">
      {Sidebar}
      <div className="app-main">
      <header className="app-header">
        <h1>Ferramenta de Busca - CREDCAPITAL</h1>
        <p className="app-header__subtitle">{pageSubtitle}</p>
      </header>
      <div style={currentPage === 'dashboard'        ? show : hidden}><DashboardPage /></div>
      <div style={currentPage === 'novos_semanais'   ? show : hidden}><NovosFundosSemanaisPage /></div>
      <div style={currentPage === 'maiores_gestores' ? show : hidden}><MaioresGestoresPage /></div>
      <div style={currentPage === 'top100'           ? show : hidden}><Top100MultimercadosPage /></div>
      <section className="search-card" style={currentPage === 'pesquisa' ? show : hidden}>

        <p>Adicione palavras-chave para filtrar a base de dados</p>

        {/* ── Input ── */}
        <input
          type="text"
          placeholder={searchMode === 'fundos'
            ? 'Ex: Consignado, CLT, Agro...'
            : 'Ex: Shopping, Energia, Logistica...'}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
        />

        {/* ── Seletor de tipo abaixo do input ── */}
        <div className="type-selector">
          {[
            { value: 'fundos',    label: 'Fundos'     },
            { value: 'CRI',       label: 'CRI'        },
            { value: 'CRA',       label: 'CRA'        },
            { value: 'DEBENTURE', label: 'Debêntures' },
          ].map(({ value, label }) => (
            <label key={value} className={`type-option ${searchMode === value ? 'type-option--active' : ''}`}>
              <input
                type="radio"
                name="searchMode"
                value={value}
                checked={searchMode === value}
                onChange={() => handleModeChange(value)}
              />
              {label}
            </label>
          ))}
        </div>

        <div className="actions">
          <button type="button" onClick={handleAdd}>Adicionar</button>
          <button type="button" onClick={handleSearch} disabled={loading}>
            {loading ? 'Pesquisando...' : 'Pesquisar'}
          </button>
          <button type="button" onClick={handleClear}>Limpar</button>
        </div>

        {keywords.length > 0 && (
          <div className="chips" aria-label="Palavras-chave adicionadas">
            {keywords.map((word) => (
              <span className="chip" key={word}>
                <span>{word}</span>
                <button type="button" className="chip-remove" aria-label={`Remover ${word}`}
                  onClick={() => setKeywords((prev) => prev.filter((w) => w !== word))}>x</button>
              </span>
            ))}
          </div>
        )}

        <div className="logic-control">
          <label htmlFor="logic-operator">Operador entre palavras-chave</label>
          <select id="logic-operator" className="logic-select" value={queryOperator}
            onChange={(e) => setQueryOperator(e.target.value)}>
            <option value="OR">OR</option>
            <option value="AND">AND</option>
          </select>
        </div>

        <div className="filters-block">
          <h2>Informações exibidas na tabela</h2>
          <div className="options-grid">
            {currentInfoOptions.map((option) => (
              <label className="option-item" key={option.key}>
                <input type="checkbox"
                  checked={currentSelectedInfo.includes(option.key)}
                  onChange={() => toggleInfo(option.key)} />
                <span>{option.label}</span>
              </label>
            ))}
          </div>

          {/* Filtro de situação e data só fazem sentido no modo fundos */}
          {searchMode === 'fundos' && (
            <>
              <h2>Situação do fundo</h2>
              <div className="options-grid situation-grid">
                {SITUATION_OPTIONS.map((option) => (
                  <label className="option-item" key={option.key}>
                    <input type="checkbox"
                      checked={selectedSituations.includes(option.key)}
                      onChange={() => setSelectedSituations((prev) =>
                        prev.includes(option.key) ? prev.filter(k => k !== option.key) : [...prev, option.key]
                      )} />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>

              <div className="date-filter-row">
                <label className="date-filter-label">
                  <span>Data inicial</span>
                  <input
                    type="date"
                    className="date-input"
                    value={dateStart}
                    onChange={(e) => setDateStart(e.target.value)}
                  />
                </label>
                <label className={`date-filter-label ${!dateStart ? 'date-filter-label--disabled' : ''}`}>
                  <span>Data final <em>(opcional)</em></span>
                  <input
                    type="date"
                    className="date-input"
                    value={dateEnd}
                    disabled={!dateStart}
                    onChange={(e) => setDateEnd(e.target.value)}
                  />
                </label>
              </div>
              {!dateStart && dateEnd && (
                <p className="date-filter-hint">Data final ignorada — preencha a data inicial primeiro.</p>
              )}
            </>
          )}
        </div>

        {searched && (
          <section className="results-block">
            <div className="results-head">
              <h2>Resultados</h2>
              <div className="results-actions">
                <span>{groupedAndSortedResults.length} encontrados</span>
                <span>{selectedVisibleCount} selecionados</span>
                <button type="button" onClick={exportToXlsx}>Exportar todos</button>
                {selectedVisibleCount > 0 && (
                  <>
                    <button type="button" onClick={exportSelectedToXlsx}>Exportar selecionados</button>
                    {searchMode === 'fundos' && (
                      <button type="button" className="btn-relatorio" onClick={() => setView('relatorios')}>
                        Gerar Relatório
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="select-col">
                      <input ref={selectAllRef} type="checkbox" className="row-selector"
                        checked={allVisibleSelected} onChange={toggleSelectAllVisible}
                        aria-label="Selecionar todas as linhas visíveis" />
                    </th>
                    {displayedColumns.map((column) => (
                      <th key={column.key} style={{ width: `${columnWidths[column.key] || 160}px` }}>
                        <div className="sortable-th" role="button" tabIndex={0}
                          onClick={() => handleSort(column.key)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSort(column.key) } }}>
                          {column.label}{sortIndicator(column.key)}
                        </div>
                        <div className="col-resizer" onMouseDown={(e) => startResize(e, column.key)} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groupedAndSortedResults.map((item) => (
                    <tr key={item.__rowId}>
                      <td className="select-col">
                        <input type="checkbox" className="row-selector"
                          checked={selectedRows.has(item.__rowId)}
                          onChange={() => toggleRowSelection(item.__rowId)}
                          aria-label="Selecionar linha" />
                      </td>
                      {displayedColumns.map((column) => (
                        <td key={`${item.__rowId}-${column.key}`}>{column.render(item)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && groupedAndSortedResults.length === 0 && (
                <div className="empty-state">Nenhum resultado encontrado.</div>
              )}
            </div>
          </section>
        )}
      </section>
      </div>
    </main>
  )
}

export default App
