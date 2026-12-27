'use client'

import { useId, useState } from 'react'
import { formatDay, formatEuros, formatPercentage, formatSignedEuros, getTone } from '@/lib/finance/format'
import {
  getFirstMonth, getMonthRange, getMonths, getQuarterRange, getYearRange, simulatePeriod,
  type DayRange, type Ledger, type SimulatorSettings
} from '@/lib/finance/simulator'
import { ComparisonChart } from './ComparisonChart'
import { GoalNotices } from './Goals'
import { SettingsLine } from './SettingsForm'
import { Figures, formatMonth, formatNumber, formatUnits, Notice, Section, Statement } from './ui'
import { getWarrantyFigures, getWarrantyLines, WarrantyNote } from './Warranty'

const KINDS = [
  { id: 'month', label: 'Mes' }, { id: 'quarter', label: 'Trimestre' }, { id: 'year', label: 'Año' }, { id: 'custom', label: 'Intervalo' }
] as const
type Kind = typeof KINDS[number]['id']

const getQuarter = (month: string) => `${month.slice(0, 4)}-${Math.ceil(Number(month.slice(5, 7)) / 3)}`
const unique = (values: string[]) => [...new Set(values)]

type Props = { ledger: Ledger; settings: SimulatorSettings; today: string; onSettings: () => void }

export function HistoryTab({ ledger, settings, today, onSettings }: Props) {
  const id = useId()
  const current = today.slice(0, 7)
  const first = getFirstMonth(ledger) ?? current
  const allMonths = getMonths({ from: first, to: current }).reverse()

  const [kind, setKind] = useState<Kind>('month')
  const [month, setMonth] = useState(current)
  const [quarter, setQuarter] = useState(getQuarter(current))
  const [year, setYear] = useState(current.slice(0, 4))
  const [custom, setCustom] = useState<DayRange>({ from: `${current}-01`, to: today })

  const ranges: Record<Kind, DayRange> = {
    month: getMonthRange(month), quarter: getQuarterRange(Number(quarter.slice(0, 4)), Number(quarter.slice(5))), year: getYearRange(Number(year)), custom
  }
  const range = ranges[kind]
  const valid = range.from !== '' && range.to !== '' && range.from <= range.to
  const label = {
    month: formatMonth(month), quarter: `T${quarter.slice(5)} ${quarter.slice(0, 4)}`, year,
    custom: valid ? `${formatDay(range.from)} – ${formatDay(range.to)}` : ''
  }[kind]

  const selects = {
    month: { label: 'Mes', value: month, set: setMonth, options: allMonths.map(value => ({ value, label: formatMonth(value) })) },
    quarter: { label: 'Trimestre', value: quarter, set: setQuarter, options: unique(allMonths.map(getQuarter)).map(value => ({ value, label: `T${value.slice(5)} ${value.slice(0, 4)}` })) },
    year: { label: 'Año', value: year, set: setYear, options: unique(allMonths.map(value => value.slice(0, 4))).map(value => ({ value, label: value })) }
  }
  const select = kind === 'custom' ? null : selects[kind]

  return (
    <>
      <Section title="Periodo">
        <div className="admin-simulator__period">
          <div role="group" aria-label="Tipo de periodo" className="admin-simulator__options">
            {KINDS.map(item => <button key={item.id} type="button" aria-pressed={item.id === kind} onClick={() => setKind(item.id)}>{item.label}</button>)}
          </div>
          {select ? (
            <div className="admin-simulator__field">
              <label htmlFor={`${id}-period`}>{select.label}</label>
              <select id={`${id}-period`} value={select.value} onChange={event => select.set(event.target.value)}>
                {select.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>
          ) : (['from', 'to'] as const).map(limit => (
            <div key={limit} className="admin-simulator__field">
              <label htmlFor={`${id}-${limit}`}>{limit === 'from' ? 'Desde' : 'Hasta'}</label>
              <input id={`${id}-${limit}`} type="date" min={`${first}-01`} max={today} value={custom[limit]} aria-invalid={!valid}
                onChange={event => setCustom({ ...custom, [limit]: event.target.value })} />
            </div>
          ))}
        </div>
      </Section>
      {valid
        ? <PeriodResult ledger={ledger} settings={settings} range={range} label={label} today={today} first={first} onSettings={onSettings} />
        : <Notice tone="info" title="Elige una fecha inicial y una final que no sea anterior" />}
    </>
  )
}

function PeriodResult({ ledger, settings, range, label, today, first, onSettings }: Omit<Props, 'onSettings'> & { range: DayRange; label: string; first: string; onSettings: () => void }) {
  const current = today.slice(0, 7)
  const period = simulatePeriod(ledger, range, settings, today)
  const months = getMonths(range).filter(month => month >= first && month <= current)
  const whole = range.from.endsWith('-01') && range.to === getMonthRange(range.to.slice(0, 7)).to
  const unknown = period.units - period.knownSellers
  const feeDetail = (fee: number) => `${formatNumber(Math.round(period.feeMonths * 100) / 100)} ${period.feeMonths === 1 ? 'mes' : 'meses'} × ${formatEuros(fee)}`

  return (
    <>
      <Section title={label} context={range.to >= today ? 'Periodo en curso, con lo registrado hasta hoy.' : undefined}>
        {period.units === 0 && <Notice tone="info" title="Sin ventas en este periodo">{period.feeMonths > 0 && 'La cuota de autónomo y la gestoría se pagarían igualmente.'}</Notice>}
        {period.feeMonths > 0 && <GoalNotices amounts={period} goals={{ netProfit: period.goal, available: period.availableGoal }} />}
        <Figures items={[
          { label: 'Beneficio neto estimado', data: false, value: formatEuros(period.netProfit), tone: getTone(period.netProfit), context: `Después de ITP, cuotas, gestoría${settings.simulateIncidents ? ', IRPF, averías y devoluciones' : ' e IRPF'}`, primary: true },
          ...getWarrantyFigures(period, { data: false }),
          { label: 'Beneficio registrado', value: formatEuros(period.recordedProfit), data: true, context: 'El mismo que en Inicio' },
          { label: 'Diferencia', data: false, value: formatSignedEuros(period.difference), context: 'Neto estimado menos registrado' },
          { label: 'Dispositivos vendidos', value: formatNumber(period.units), data: true },
          { label: 'Margen medio por dispositivo', value: period.averageMargin === null ? 'Sin ventas' : formatEuros(period.averageMargin), data: true, context: 'Antes de gastos e impuestos' }
        ]} />
      </Section>

      <Section title="De la facturación al beneficio neto">
        <SettingsLine settings={settings} onSettings={onSettings} />
        <Statement lines={[
          { label: 'Facturación', amount: period.revenue, data: true, total: true },
          { label: 'Coste de adquisición de los vendidos', amount: -period.cost, data: true },
          { label: 'Gastos operativos', amount: -period.expenses, data: true },
          { label: 'Beneficio registrado', amount: period.recordedProfit, data: true, total: true },
          { label: 'ITP estimado', data: false, amount: -period.itp, detail: 'Solo de los dispositivos vendidos en el periodo' },
          { label: 'Cuota de autónomo estimada', data: false, amount: -period.selfEmployedFee, detail: feeDetail(settings.selfEmployedFee) },
          { label: 'Gestoría estimada', data: false, amount: -period.advisoryFee, detail: feeDetail(settings.advisoryFee) },
          { label: 'Beneficio antes de IRPF', data: false, amount: period.profitBeforeIrpf, total: true },
          { label: 'Reserva orientativa de IRPF', data: false, amount: -period.irpf, detail: period.profitBeforeIrpf > 0 ? `${formatPercentage(settings.irpfRate)} del beneficio. No es una liquidación` : 'Sin beneficio no hay reserva' },
          ...getWarrantyLines(period, period.units, settings, false)
        ]} />
        <WarrantyNote warranty={period} settings={settings} />
      </Section>

      {months.length > 1 && whole && (
        <Section title="Comparación por meses" context="Importes redondeados al euro.">
          <ComparisonChart goals={{ netProfit: settings.monthlyGoal, available: settings.availableGoal }} months={months.map(month => {
            const own = simulatePeriod(ledger, getMonthRange(month), settings, today)
            return { month, recorded: own.recordedProfit, amounts: own, current: month === current }
          })} />
        </Section>
      )}

      <Section title="Qué es dato y qué es hipótesis">
        <ul className="admin-simulator__notes">
          <li><strong>Registrado:</strong> ventas actuales e históricas, coste de compra y gastos. Un parte de pago cuenta como una venta y una compra, cada una por su precio completo.</li>
          <li><strong>Simulado:</strong> ITP, cuota, gestoría, reserva de IRPF, reserva para garantías{settings.simulateIncidents && ', averías y devoluciones'}.</li>
          {settings.simulateIncidents && <li>Si ya has registrado como gasto alguna reparación en garantía, está dentro del beneficio registrado. Baja el porcentaje de averías para no contarla dos veces.</li>}
          {period.units > 0 && <li>
            {unknown === 0 ? 'Se conoce la situación fiscal del vendedor en todas las compras.'
              : `${unknown} de ${formatUnits(period.units)} no tienen información fiscal del vendedor. Se supone que el ${formatNumber(settings.privateShare)} % se compró a particulares.`}
          </li>}
          <li>Las cuotas cuentan por meses naturales desde {formatMonth(first).toLowerCase()}, el primero con actividad. En un intervalo parcial, por días.</li>
          {months.length > 1 && <li>La reserva de IRPF se calcula sobre el total del periodo, así que puede no coincidir con la suma de los meses si alguno tiene pérdidas.</li>}
        </ul>
      </Section>
    </>
  )
}
