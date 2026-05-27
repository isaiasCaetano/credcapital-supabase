// Utilitários compartilhados entre App.jsx e páginas de relatório.
// Arquitetura: frontend chama Supabase direto via supabaseClient.js. Sem backend.


export const formatCurrency = (value) => {
  const num = Number(value)
  if (Number.isNaN(num)) return '-'
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export const formatCurrency0 = (value) => {
  const num = Number(value)
  if (Number.isNaN(num)) return '-'
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
}

export const getTodayFileDate = () => {
  const now = new Date()
  return `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`
}

// Data inicial e final da semana passada (segunda → domingo).
export const lastWeekRange = (today = new Date()) => {
  const d = new Date(today)
  // weekday: 0=Dom..6=Sab. Pegamos o domingo anterior como fim.
  const fim = new Date(d)
  fim.setDate(d.getDate() - d.getDay()) // domingo desta semana
  if (d.getDay() === 0) fim.setDate(fim.getDate() - 7) // se hoje for domingo, vai pro anterior
  const ini = new Date(fim)
  ini.setDate(fim.getDate() - 6) // segunda dessa semana

  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  return { dataInicio: iso(ini), dataFim: iso(fim) }
}

// Mês/ano anterior ao atual.
export const lastMonth = (today = new Date()) => {
  const d = new Date(today)
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return { mes: d.getMonth() + 1, ano: d.getFullYear() }
}

// Anos para o seletor (atual e 5 anteriores).
export const yearsForSelect = (today = new Date()) => {
  const y = today.getFullYear()
  return Array.from({ length: 6 }, (_, i) => y - i)
}

export const MESES_PT = [
  '01 – Janeiro', '02 – Fevereiro', '03 – Março', '04 – Abril',
  '05 – Maio', '06 – Junho', '07 – Julho', '08 – Agosto',
  '09 – Setembro', '10 – Outubro', '11 – Novembro', '12 – Dezembro',
]
