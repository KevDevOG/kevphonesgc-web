const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const percentage = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })
const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

export const formatEuros = (amount: number) => euros.format(amount)
/** With an explicit sign: +150,00 €, -150,00 €, 0,00 €. */
export const formatSignedEuros = (amount: number) => `${amount > 0 ? '+' : ''}${euros.format(amount)}`
export const formatPercentage = (value: number) => `${percentage.format(value)} %`

/** Calendar day (YYYY-MM-DD), without moving it to another time zone. */
export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export const getMonthName = (month: string) => months[Number(month.slice(5, 7)) - 1]
export const getTone = (amount: number) => amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'neutral'
