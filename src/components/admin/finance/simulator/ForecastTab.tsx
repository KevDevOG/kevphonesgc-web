'use client'

import { useState, type PointerEvent } from 'react'
import { formatEuros, formatPercentage, getTone } from '@/lib/finance/format'
import { getRecentScenario, SCENARIO_LIMITS, simulateForecast, type Forecast, type Ledger, type Scenario, type SimulatorSettings } from '@/lib/finance/simulator'
import { formatGoalUnits, GoalNotices, METRICS, MetricSwitch, type Amounts, type Metric } from './Goals'
import { SellerComparison } from './SellerComparison'
import { SettingsLine } from './SettingsForm'
import { Figures, formatMonthSpan, formatNumber, formatUnits, formatWholeEuros, NumberField, Section, Statement } from './ui'
import { changeScenario, resetScenario } from './useSimulatorInputs'
import { getWarrantyFigures, getWarrantyLines, WarrantyNote } from './Warranty'

type Props = { ledger: Ledger; settings: SimulatorSettings; scenario: Scenario; today: string; onSettings: () => void }

const formatCount = (units: number | null) => units === null ? 'No se alcanza' : formatNumber(units)
const toCents = (amount: number) => Math.round(amount * 100) / 100

export function ForecastTab({ ledger, settings, scenario, today, onSettings }: Props) {
  const forecast = simulateForecast(scenario, settings)
  const individual = simulateForecast({ ...scenario, itpShare: 100 }, settings)
  const professional = simulateForecast({ ...scenario, itpShare: 0 }, settings)
  const recent = getRecentScenario(ledger, today)
  const goals = { netProfit: settings.monthlyGoal, available: settings.availableGoal }
  const margin = forecast.unitMargin
  const maxPrice = SCENARIO_LIMITS.salePrice.max

  return (
    <>
      <Section title="Un mes tipo" context="Se supone que cada mes se compran y venden los mismos dispositivos.">
        <div className="admin-simulator__fields">
          <NumberField label="Dispositivos vendidos al mes" unit="uds." step={1} value={scenario.units} limits={SCENARIO_LIMITS.units} onChange={units => changeScenario({ units })} />
          <NumberField label="Precio medio de compra" unit="€" value={scenario.purchasePrice} limits={SCENARIO_LIMITS.purchasePrice} hint="Al cambiarlo se mantiene el margen."
            onChange={purchasePrice => changeScenario({ purchasePrice, salePrice: Math.min(maxPrice, Math.max(0, toCents(purchasePrice + margin))) })} />
          <NumberField label="Precio medio de venta" unit="€" value={scenario.salePrice} limits={SCENARIO_LIMITS.salePrice} hint="Al cambiarlo se recalcula el margen."
            onChange={salePrice => changeScenario({ salePrice })} />
          <NumberField label="Margen bruto medio" unit="€" value={margin} limits={{ min: -scenario.purchasePrice, max: toCents(maxPrice - scenario.purchasePrice) }} hint="Al cambiarlo se recalcula la venta."
            onChange={value => changeScenario({ salePrice: toCents(scenario.purchasePrice + value) })} />
          <NumberField label="Gastos operativos" unit="€/mes" value={scenario.expenses} limits={SCENARIO_LIMITS.expenses} hint="Sin la cuota de autónomo ni la gestoría."
            onChange={expenses => changeScenario({ expenses })} />
          <NumberField label="Compras sujetas a ITP" unit="%" value={scenario.itpShare} limits={SCENARIO_LIMITS.itpShare} onChange={itpShare => changeScenario({ itpShare })} />
        </div>
        <div className="admin-simulator__actions">
          {recent && <button type="button" onClick={() => changeScenario(recent.scenario)}>
            Usar mi media real de {formatMonthSpan(recent.months)}
          </button>}
          <button type="button" onClick={resetScenario}>Volver al ejemplo</button>
        </div>
      </Section>

      <Section title="Resultado">
        <GoalNotices amounts={forecast} goals={goals} units={{ netProfit: forecast.unitsForGoal, available: forecast.unitsForAvailableGoal }}
          lossReason="Con estos precios, lo que deja cada dispositivo no cubre sus costes: vender más no lo arregla." />
        <Figures items={[
          { label: 'Beneficio neto estimado al mes', value: formatEuros(forecast.netProfit), tone: getTone(forecast.netProfit), context: `Al año: ${formatEuros(forecast.annualNetProfit)}`, primary: true },
          ...getWarrantyFigures(forecast),
          { label: 'Facturación mensual', value: formatEuros(forecast.revenue), context: `Al año: ${formatEuros(forecast.annualRevenue)}` },
          { label: 'Capital para las compras', value: formatEuros(forecast.purchases), context: `Con el ITP: ${formatEuros(forecast.capital)}` },
          { label: 'Para el objetivo neto', value: formatGoalUnits(forecast.unitsForGoal), context: `${formatEuros(settings.monthlyGoal)} de beneficio neto al mes` },
          { label: 'Para el objetivo disponible', value: formatGoalUnits(forecast.unitsForAvailableGoal), context: `${formatEuros(settings.availableGoal)} después de la reserva` },
          { label: 'Punto de equilibrio', value: formatGoalUnits(forecast.breakEvenUnits), context: 'Desde aquí no se pierde dinero' }
        ]} />
      </Section>

      <Section title="Resultado según lo que vendas" context="Con los mismos precios y gastos.">
        <UnitsChart forecast={forecast} goals={goals} />
      </Section>

      <Section title="Del margen al beneficio neto" context="Importes de un mes.">
        <SettingsLine settings={settings} onSettings={onSettings} />
        <Statement lines={[
          { label: 'Margen bruto', amount: forecast.grossProfit, detail: `${formatUnits(scenario.units)} × ${formatEuros(margin)}`, total: true },
          { label: 'ITP simulado', amount: -forecast.itp, detail: `${formatPercentage(scenario.itpShare)} de las compras · ${formatEuros(forecast.unitItp)} de media por dispositivo` },
          { label: 'Gastos operativos', amount: -scenario.expenses },
          { label: 'Cuota de autónomo y gestoría', amount: -forecast.fees },
          { label: 'Beneficio antes de IRPF', amount: forecast.profitBeforeIrpf, total: true },
          { label: 'Reserva orientativa de IRPF', amount: -forecast.irpf, detail: forecast.profitBeforeIrpf > 0 ? `${formatPercentage(settings.irpfRate)} del beneficio. No es una liquidación` : 'Sin beneficio no hay reserva' },
          ...getWarrantyLines(forecast, scenario.units, settings)
        ]} />
        <WarrantyNote warranty={forecast} settings={settings} />
      </Section>

      <Section title="Todo a particulares o todo a profesionales" context="Un mes con los mismos precios, unidades y gastos.">
        <SellerComparison caption="Resultado del mes según a quién se compre" rows={[
          { label: 'ITP simulado', individual: formatEuros(individual.itp), professional: formatEuros(professional.itp) },
          { label: 'Beneficio neto estimado', individual: formatEuros(individual.netProfit), professional: formatEuros(professional.netProfit), total: true },
          { label: 'Disponible tras la reserva', individual: formatEuros(individual.available), professional: formatEuros(professional.available), total: true },
          { label: 'Capital con el ITP', individual: formatEuros(individual.capital), professional: formatEuros(professional.capital) },
          { label: 'Unidades para el objetivo neto', individual: formatCount(individual.unitsForGoal), professional: formatCount(professional.unitsForGoal) },
          { label: 'Unidades para el disponible', individual: formatCount(individual.unitsForAvailableGoal), professional: formatCount(professional.unitsForAvailableGoal) },
          { label: 'Unidades para no perder', individual: formatCount(individual.breakEvenUnits), professional: formatCount(professional.breakEvenUnits) }
        ]} />
      </Section>
    </>
  )
}

function UnitsChart({ forecast, goals }: { forecast: Forecast; goals: Amounts }) {
  const [metric, setMetric] = useState<Metric>('netProfit')
  const goal = goals[metric], { label } = METRICS.find(item => item.id === metric)!
  const [pointed, setPointed] = useState<number | null>(null)
  const max = Math.min(SCENARIO_LIMITS.units.max, Math.max(10, Math.ceil(Math.max(forecast.units, forecast.unitsForGoal ?? 0, forecast.unitsForAvailableGoal ?? 0) * 1.25)))
  // The slope only changes where the IRPF reserve starts
  const points = [0, forecast.irpfUnits ?? 0, max].filter((units, index, all) => units <= max && all.indexOf(units) === index)
    .map(units => ({ units, profit: forecast.simulate(units)[metric] }))
  const values = points.map(point => point.profit)
  const high = Math.max(...values, goal, 0), low = Math.min(...values, 0)
  const span = (high - low || 1) * 1.12
  const x = (units: number) => units / max * 100
  const y = (profit: number) => (high + (high - low || 1) * 0.06 - profit) / span * 100

  const shown = pointed ?? forecast.units
  const profit = forecast.simulate(shown)[metric]
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    setPointed(Math.min(max, Math.max(0, Math.round((event.clientX - box.left) / box.width * max))))
  }

  return (
    <div className="admin-simulator__units">
      <MetricSwitch value={metric} onChange={setMetric} />
      <p aria-live="off"><strong>{formatUnits(shown)}</strong>: {formatEuros(profit)} al mes de {label.toLowerCase()}{pointed === null && ' (tu previsión)'}</p>
      <div className="admin-simulator__plot" aria-hidden="true" onPointerMove={point} onPointerDown={point} onPointerLeave={() => setPointed(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <line data-line="zero" x1="0" x2="100" y1={y(0)} y2={y(0)} />
          <line data-line="goal" x1="0" x2="100" y1={y(goal)} y2={y(goal)} />
          <polyline points={points.map(item => `${x(item.units)},${y(item.profit)}`).join(' ')} />
        </svg>
        <i style={{ left: `${x(shown)}%`, top: `${y(profit)}%` }} />
        <span data-line="goal" style={{ top: `${y(goal)}%` }}>Objetivo {formatWholeEuros(goal)}</span>
        <span data-line="zero" style={{ top: `${y(0)}%` }}>0 €</span>
      </div>
      <p className="admin-simulator__axis" aria-hidden="true"><span>0</span><span>Dispositivos al mes</span><span>{formatNumber(max)}</span></p>
    </div>
  )
}
