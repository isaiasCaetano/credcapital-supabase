import { useMemo, useState } from 'react'
import './App.css'

/**
 * Tabela com estilo idêntico ao da página de Pesquisa:
 *   - cabeçalhos sticky com .sortable-th
 *   - clique no header ordena asc/desc com indicador ▲/▼
 *   - linhas zebradas via .table-wrap > table
 *   - empty-state quando sem dados
 *
 * Props:
 *   cols       — array de strings com os nomes das colunas (também são as chaves)
 *   rows       — array de objetos
 *   renderCell — (col, row) => ReactNode  (opcional; default exibe row[col] ?? '-')
 *   emptyText  — texto exibido quando rows.length === 0
 */
function DataTable({ cols, rows, renderCell, emptyText = 'Nenhum registro.' }) {
  const [sortKey, setSortKey] = useState(null)
  const [sortDir, setSortDir] = useState('asc')

  const sorted = useMemo(() => {
    if (!sortKey) return rows
    const dir = sortDir === 'asc' ? 1 : -1
    const arr = [...rows]
    arr.sort((a, b) => {
      const va = a?.[sortKey], vb = b?.[sortKey]
      const na = Number(va), nb = Number(vb)
      const aIsNum = !Number.isNaN(na) && va !== '' && va != null
      const bIsNum = !Number.isNaN(nb) && vb !== '' && vb != null
      if (aIsNum && bIsNum) return (na - nb) * dir
      return String(va ?? '').localeCompare(String(vb ?? ''), 'pt-BR', { sensitivity: 'base' }) * dir
    })
    return arr
  }, [rows, sortKey, sortDir])

  const handleSort = (key) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }

  const indicator = (key) => sortKey !== key ? '' : sortDir === 'asc' ? ' ▲' : ' ▼'

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>
                <div
                  className="sortable-th"
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSort(c)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      handleSort(c)
                    }
                  }}
                >
                  {c.replace(/_/g, ' ')}{indicator(c)}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c}>
                  {renderCell
                    ? renderCell(c, r)
                    : (r?.[c] == null || r?.[c] === '' ? '-' : r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length === 0 && <div className="empty-state">{emptyText}</div>}
    </div>
  )
}

export default DataTable
