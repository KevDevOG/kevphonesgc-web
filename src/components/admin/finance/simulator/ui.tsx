'use client'

import { useId, useState, type ReactNode } from 'react'
import { formatEuros, formatSignedEuros, getMonthName } from '@/lib/finance/format'
import type { Limits } from '@/lib/finance/simulator'

const wholeEuros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const numbers = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
export const formatWholeEuros = (amount: number) => wholeEuros.format(amount)
export const formatNumber = (value: number) => numbers.format(value)
export const formatUnits = (units: number) => `${numbers.format(units)} ${units === 1 ? 'dispositivo' : 'dispositivos'}`
export const formatMonth = (month: string) => `${getMonthName(month)} ${month.slice(0, 4)}`
/** "septiembre a noviembre 2026", or a single month. */
export const formatMonthSpan = (months: string[]) => months.length > 1
  ? `${getMonthName(months[0]).toLowerCase()} a ${formatMonth(months[months.length - 1]).toLowerCase()}` : formatMonth(months[0]).toLowerCase()
export const formatShortMonth = (month: string) => `${getMonthName(month).slice(0, 3)} ${month.slice(2, 4)}`

type NumberFieldProps = {
  label: string
  value: number
  onChange: (value: number) => void
  limits: Limits
  unit: string
  step?: number
  hint?: ReactNode
}

/** Only valid numbers reach the simulation. An unfinished one stays in the field until leaving it. */
export function NumberField({ label, value, onChange, limits, unit, step = 0.01, hint }: NumberFieldProps) {
  const id = useId()
  const [draft, setDraft] = useState<{ text: string; value: number } | null>(null)
  // Another field, or the reset button, may have changed the value since it was typed
  const text = draft !== null && draft.value === value ? draft.text : String(value)

  const parse = (input: string): number | null => {
    const number = input.trim() === '' ? NaN : Number(input)
    return number >= limits.min && number <= limits.max && (step !== 1 || Number.isInteger(number)) ? number : null
  }
  const invalid = parse(text) === null

  return (
    <div className="admin-simulator__field">
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} type="number" inputMode={step === 1 ? 'numeric' : 'decimal'} min={limits.min} max={limits.max} step={step} value={text}
          aria-invalid={invalid} aria-describedby={hint || invalid ? `${id}-hint` : undefined}
          onChange={event => {
            const number = parse(event.target.value)
            setDraft({ text: event.target.value, value: number ?? value })
            if (number !== null) onChange(number)
          }}
          onBlur={() => setDraft(null)} />
        <span aria-hidden="true">{unit}</span>
      </div>
      {(invalid || hint) && <p id={`${id}-hint`} data-invalid={invalid}>
        {invalid ? `Escribe un número${step === 1 ? ' entero' : ''} entre ${formatNumber(limits.min)} y ${formatNumber(limits.max)}.` : hint}
      </p>}
    </div>
  )
}

/** Tells the recorded data apart from the suppositions, always with words. Not needed where all is simulated. */
export function Origin({ data }: { data: boolean | undefined }) {
  if (data === undefined) return null
  return <span className="admin-simulator__origin" data-origin={data ? 'data' : 'estimate'}>{data ? 'Registrado' : 'Simulado'}</span>
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="admin-simulator__source">{children}<span className="sr-only"> (se abre en otra pestaña)</span></a>
}

const NOTICE_ICONS = { good: 'check_circle', warning: 'warning', info: 'info' }
export function Notice({ tone, title, children }: { tone: keyof typeof NOTICE_ICONS; title: string; children?: ReactNode }) {
  return (
    <div className="admin-simulator__notice" data-tone={tone}>
      <span aria-hidden="true" className="material-symbols-outlined">{NOTICE_ICONS[tone]}</span>
      <div><strong>{title}</strong>{children && <p>{children}</p>}</div>
    </div>
  )
}

export function Section({ title, context, children }: { title: string; context?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section className="admin-simulator__section" aria-labelledby={id}>
      <header><h3 id={id}>{title}</h3>{context && <p>{context}</p>}</header>
      {children}
    </section>
  )
}

export type FigureData = { label: string; value: string; context?: ReactNode; data?: boolean; tone?: string; primary?: boolean }
export function Figures({ items }: { items: FigureData[] }) {
  return (
    <dl className="admin-simulator__figures">
      {items.map(item => (
        <div key={item.label} data-primary={item.primary}>
          <dt>{item.label}<Origin data={item.data} /></dt>
          <dd data-tone={item.tone}>{item.value}</dd>
          {item.context && <dd className="admin-simulator__context">{item.context}</dd>}
        </div>
      ))}
    </dl>
  )
}

export type StatementLine = { label: string; amount: number; detail?: ReactNode; data?: boolean; total?: boolean }
/** From the revenue to the simulated net profit, one line per step. Totals are the lines in bold. */
export function Statement({ lines }: { lines: StatementLine[] }) {
  return (
    <dl className="admin-simulator__statement">
      {lines.map(line => (
        <div key={line.label} data-total={line.total}>
          <dt>{line.label}<Origin data={line.data} />{line.detail && <small>{line.detail}</small>}</dt>
          <dd data-tone={line.total && line.amount < 0 ? 'negative' : undefined}>{/* `|| 0`: a subtracted zero is -0 */ line.total ? formatEuros(line.amount || 0) : formatSignedEuros(line.amount || 0)}</dd>
        </div>
      ))}
    </dl>
  )
}
