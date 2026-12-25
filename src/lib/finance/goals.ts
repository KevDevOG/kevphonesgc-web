import type { MonthlyResults } from './results'

/** Official goals. The profit goal covers only this calendar year; nothing earlier counts. */
export const GOAL_YEAR = 2027
export const PROFIT_GOAL = 25_000
export const CAPITAL_GOAL = 10_000
/** Reference to follow the year, not a goal for each month. */
export const MONTHLY_REFERENCE = PROFIT_GOAL / 12
export const QUARTERLY_REFERENCE = PROFIT_GOAL / 4

const round = (amount: number) => Math.round(amount * 100) / 100
const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`

/** Percentage with one decimal, rounded down: 24.999,99 of 25.000 must not read as 100 %. */
export function getGoalPercentage(amount: number, goal: number): number {
  return Math.floor(round(amount) * 1000 / goal) / 10
}

/** Part of a bar to fill, from 0 to 100. Only the drawing is limited, never the amount. */
export const getBarFill = (percentage: number) => Math.min(100, Math.max(0, percentage))

/**
 * Goal in proportion to the date: whole months plus the days already finished of the current one.
 * Counting by months makes it match the quarterly milestones exactly (6.250 on 1 April).
 */
export function getExpectedProfit(today: string): number {
  const [year, month, day] = today.split('-').map(Number)
  if (year < GOAL_YEAR) return 0
  if (year > GOAL_YEAR) return PROFIT_GOAL
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return round(MONTHLY_REFERENCE * (month - 1 + (day - 1) / daysInMonth))
}

export type GoalStatus = 'pending' | 'behind' | 'on_track' | 'reached' | 'missed'

export type QuarterProgress = {
  quarter: number
  /** Accumulated profit that the year should have at the end of the quarter. */
  milestone: number
  state: 'future' | 'current' | 'complete'
  /** Profit of the quarter on its own, and accumulated since January. Null before it starts. */
  profit: number | null
  accumulated: number | null
}

export function getProfitGoal(results: MonthlyResults, today: string) {
  const [year, month] = today.split('-').map(Number)
  const started = year >= GOAL_YEAR
  const finished = year > GOAL_YEAR
  const currentMonth = finished ? 12 : started ? month : 0
  const profitBetween = (first: number, last: number) => {
    let total = 0
    for (let index = first; index <= Math.min(last, currentMonth); index++) total += results.get(monthKey(GOAL_YEAR, index))?.netProfit ?? 0
    return round(total)
  }

  const accumulated = profitBetween(1, 12)
  const expected = getExpectedProfit(today)
  const status: GoalStatus = !started ? 'pending'
    : accumulated >= PROFIT_GOAL ? 'reached'
    : finished ? 'missed'
    : accumulated < expected ? 'behind' : 'on_track'

  const quarters: QuarterProgress[] = [1, 2, 3, 4].map(quarter => {
    const last = quarter * 3
    const state = currentMonth < last - 2 ? 'future' : currentMonth > last || finished ? 'complete' : 'current'
    return {
      quarter, state, milestone: QUARTERLY_REFERENCE * quarter,
      profit: state === 'future' ? null : profitBetween(last - 2, last),
      accumulated: state === 'future' ? null : profitBetween(1, last)
    }
  })

  return {
    status, accumulated, expected, quarters,
    daysToStart: started ? 0 : Math.round((Date.UTC(GOAL_YEAR, 0, 1) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000),
    percentage: getGoalPercentage(accumulated, PROFIT_GOAL),
    /** Negative when the goal has been exceeded. */
    remaining: round(PROFIT_GOAL - accumulated),
    difference: round(accumulated - expected)
  }
}

export type ProfitGoal = ReturnType<typeof getProfitGoal>

export function getCapitalGoal(cash: number, stock: number) {
  const total = round(cash + stock)
  return { total, cash, stock, percentage: getGoalPercentage(total, CAPITAL_GOAL), remaining: round(CAPITAL_GOAL - total) }
}

export type CapitalGoal = ReturnType<typeof getCapitalGoal>

export type ProfitPeriod = {
  /** YYYY-MM */
  key: string
  profit: number | null
  state: 'complete' | 'current' | 'future'
  /** Monthly reference: only the months of the goal year have one. */
  reference: number | null
}

export type ProfitView = { id: string; label: string; periods: ProfitPeriod[]; accumulated: number | null }

/** Views of the profit chart: the last six months and each year with records, newest last. */
export function getProfitViews(results: MonthlyResults, today: string): ProfitView[] {
  const [year, month] = today.split('-').map(Number)
  const current = today.slice(0, 7)
  const period = (key: string): ProfitPeriod => ({
    key,
    profit: key > current ? null : results.get(key)?.netProfit ?? 0,
    state: key > current ? 'future' : key === current ? 'current' : 'complete',
    reference: key.startsWith(`${GOAL_YEAR}-`) ? MONTHLY_REFERENCE : null
  })

  const recent = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 6 + index, 1))
    return period(monthKey(date.getUTCFullYear(), date.getUTCMonth() + 1))
  })
  const views: ProfitView[] = [{ id: 'recent', label: '6 meses', periods: recent, accumulated: null }]

  const first = [...results.keys()].filter(key => key <= current).sort()[0] ?? current
  for (let view = Number(first.slice(0, 4)); view <= year; view++) {
    // The first year starts at the first month with records: earlier months are unknown, not zero
    const periods = Array.from({ length: 12 }, (_, index) => monthKey(view, index + 1)).filter(key => key >= first).map(period)
    views.push({ id: String(view), label: String(view), periods, accumulated: round(periods.reduce((total, item) => total + (item.profit ?? 0), 0)) })
  }
  return views
}
