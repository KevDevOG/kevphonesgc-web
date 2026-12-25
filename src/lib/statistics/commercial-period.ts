// Periods of the commercial statistics. Every limit is an exact instant of the Canary Islands
// calendar, because quotes, sale requests and wanted devices are stored with date and time.

export const STATISTICS_PERIODS = ['1', '30', '3', '6', '12', 'all'] as const
export type StatisticsPeriod = typeof STATISTICS_PERIODS[number]

/** Instants in milliseconds: `from` is included and `to` is not. */
export type Range = { from: number; to: number }
export type Bucket = Range & { key: string; label: string }

export type CommercialPeriod = {
  /** First day, or null for the whole history. */
  startDay: string | null
  from: number | null
  to: number
  label: string
  /** The same stretch of time immediately before, up to the same moment. Null for the whole history. */
  previous: (Range & { label: string }) | null
}

const DAY_MS = 86_400_000
const canaryClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Atlantic/Canary', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
})

const toDay = (time: number) => new Date(time).toISOString().slice(0, 10)
const addDays = (day: string, days: number) => toDay(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS)

/** Same day of another month, or its last day when that month is shorter. */
function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate()
  return toDay(Date.UTC(year, month - 1 + months, Math.min(date, last)))
}

/** Midnight of a day in the Canary Islands, which are at UTC+0 in winter and UTC+1 in summer. */
export function canaryMidnight(day: string): number {
  const utc = Date.parse(`${day}T00:00:00Z`)
  const summer = canaryClock.formatToParts(utc - 3_600_000)
  const part = (type: string) => summer.find(item => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}` === day && part('hour') === '00' ? utc - 3_600_000 : utc
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat('es-ES', { ...options, timeZone: 'UTC' })
  return (day: string) => formatter.format(new Date(`${day}T00:00:00Z`))
}
const monthAndYear = format({ month: 'short', year: 'numeric' })
const dayAndMonth = format({ day: 'numeric', month: 'short' })
const fullDay = format({ day: 'numeric', month: 'short', year: 'numeric' })

/** "1–25 nov", "26 nov – 2 dic" or, with the year, "1 oct – 25 dic 2026". */
export function formatDays(first: string, last: string, withYear = false): string {
  const end = withYear ? fullDay(last) : dayAndMonth(last)
  if (first === last) return end
  if (first.slice(0, 7) === last.slice(0, 7)) return `${Number(first.slice(8))}–${end}`
  return `${withYear && first.slice(0, 4) !== last.slice(0, 4) ? fullDay(first) : dayAndMonth(first)} – ${end}`
}

/** `today` is the current day in the Canary Islands and `now` the current instant. */
export function getCommercialPeriod(period: StatisticsPeriod, today: string, now: number): CommercialPeriod {
  if (period === 'all') return { startDay: null, from: null, to: now, label: 'Todo el histórico registrado', previous: null }

  const months = Number(period)
  const isDays = period === '30'
  const startDay = isDays ? addDays(today, -29) : addMonths(`${today.slice(0, 7)}-01`, 1 - months)
  const from = canaryMidnight(startDay)
  const previousStart = isDays ? addDays(startDay, -30) : addMonths(startDay, -months)
  const previousToday = isDays ? addDays(today, -30) : addMonths(today, -months)
  return {
    startDay, from, to: now, label: formatDays(startDay, today, true),
    previous: {
      from: canaryMidnight(previousStart),
      // Up to the same time of the equivalent day: a month in progress is not compared with a whole one
      to: Math.min(from, canaryMidnight(previousToday) + now - canaryMidnight(today)),
      label: formatDays(previousStart, previousToday, true)
    }
  }
}

/** Months, or groups of days for the current month (7) and for the last 30 days (6). */
export function getBuckets(period: StatisticsPeriod, startDay: string, today: string, now: number): Bucket[] {
  const buckets: Bucket[] = []
  const step = period === '1' ? 7 : period === '30' ? 6 : null
  for (let first = step ? startDay : `${startDay.slice(0, 7)}-01`; first <= today;) {
    const next = step ? addDays(first, step) : addMonths(first, 1)
    const last = addDays(next, -1) < today ? addDays(next, -1) : today
    buckets.push({
      key: first, label: step ? formatDays(first, last) : monthAndYear(first),
      from: canaryMidnight(first), to: Math.min(canaryMidnight(next), now)
    })
    first = next
  }
  return buckets
}
