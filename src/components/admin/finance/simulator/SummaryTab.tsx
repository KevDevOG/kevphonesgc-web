'use client'

import { useState } from 'react'
import { formatEuros, formatPercentage, formatSignedEuros, getTone } from '@/lib/finance/format'
import {
  addMonths, getFirstMonth, getMonthRange, getRecentScenario, getStock, getTaxCalendar, getYearRange, simulateForecast, simulatePeriod,
  type CalendarState, type Ledger, type Scenario, type SimulatorSettings
} from '@/lib/finance/simulator'
import { ComparisonChart } from './ComparisonChart'
import { GoalProgress, GoalUnitsTable } from './Goals'
import { SettingsForm } from './SettingsForm'
import { ExternalLink, Figures, formatMonth, formatMonthSpan, formatUnits, Section } from './ui'
import { getWarrantyFigures } from './Warranty'

const RECENT_MONTHS = 6
const STATE_LABELS: Record<CalendarState, string> = { inactive: 'Sin actividad', recorded: 'Registrado', current: 'En curso', forecast: 'Previsto' }

type Props = { ledger: Ledger; settings: SimulatorSettings; scenario: Scenario; today: string }

export function SummaryTab({ ledger, settings, scenario, today }: Props) {
  const current = today.slice(0, 7)
  const first = getFirstMonth(ledger) ?? current
  const month = simulatePeriod(ledger, getMonthRange(current), settings, today)
  const year = simulatePeriod(ledger, getYearRange(Number(today.slice(0, 4))), settings, today)
  const recent = Array.from({ length: RECENT_MONTHS }, (_, index) => addMonths(current, index - RECENT_MONTHS + 1)).filter(key => key >= first)
  const goals = { netProfit: settings.monthlyGoal, available: settings.availableGoal }
  const average = getRecentScenario(ledger, today)
  const getUnits = (values: Scenario) => {
    const forecast = simulateForecast(values, settings)
    return { netProfit: forecast.unitsForGoal, available: forecast.unitsForAvailableGoal, breakEven: forecast.breakEvenUnits }
  }

  return (
    <>
      <Section title={`${formatMonth(current)}, en curso`} context="Con las ventas y gastos registrados hasta hoy, y las cuotas del mes enteras.">
        <GoalProgress amounts={month} goals={goals} />
        <p className="admin-simulator__context">
          La diferencia entre los dos es la reserva para garantías: {formatEuros(month.reserveLeft)} este mes.
          {month.coveredByReserve > 0 && ` Otros ${formatEuros(month.coveredByReserve)} de la reserva ya pagan averías y devoluciones.`}
        </p>
      </Section>

      <Section title="Cuántos dispositivos necesitas vender al mes" context={`En ${formatMonth(current).toLowerCase()} llevas ${formatUnits(month.units)}.`}>
        <GoalUnitsTable goals={goals} columns={[
          ...(average ? [{ title: 'Con tu media real', detail: `De ${formatMonthSpan(average.months)}`, units: getUnits({ ...average.scenario, itpShare: settings.privateShare }) }] : []),
          { title: 'Con tu previsión', detail: 'Pestaña Previsión', units: getUnits(scenario) }
        ]} />
        <p className="admin-simulator__context">Se supone que compras y vendes esos dispositivos dentro del mes, con los precios y gastos de cada columna.</p>
      </Section>

      <Section title={`${today.slice(0, 4)}, hasta hoy`}>
        <Figures items={[
          { label: 'Beneficio neto estimado', data: false, value: formatEuros(year.netProfit), tone: getTone(year.netProfit), context: `Objetivo hasta este mes: ${formatEuros(year.goal)}`, primary: true },
          ...getWarrantyFigures(year, { data: false, goal: `Objetivo hasta este mes: ${formatEuros(year.availableGoal)}` }),
          { label: 'Beneficio registrado', value: formatEuros(year.recordedProfit), data: true, context: formatUnits(year.units) },
          { label: 'Diferencia', data: false, value: formatSignedEuros(year.difference), context: `Lo que se irían en ITP, cuotas, gestoría${settings.simulateIncidents ? ', IRPF, averías y devoluciones' : ' e IRPF'}` }
        ]} />
      </Section>

      <Section title="Registrado y estimado, mes a mes" context="Importes redondeados al euro. Los objetivos son mensuales.">
        <ComparisonChart goals={goals} months={recent.map(key => {
          const period = simulatePeriod(ledger, getMonthRange(key), settings, today)
          return { month: key, recorded: period.recordedProfit, amounts: period, current: key === current }
        })} />
      </Section>

      <div id="simulator-settings">
        <Section title="Configuración simulada" context="Estas hipótesis se aplican a las cuatro pestañas.">
          <SettingsForm settings={settings} />
        </Section>
      </div>

      <Calendar ledger={ledger} settings={settings} scenario={scenario} today={today} firstYear={Number(first.slice(0, 4))} />
    </>
  )
}

function Calendar({ ledger, settings, scenario, today, firstYear }: Props & { firstYear: number }) {
  const thisYear = Number(today.slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const { months, quarters, totals, undatedPurchases } = getTaxCalendar(ledger, year, settings, scenario, today)
  const stock = getStock(ledger, settings)
  const years = Array.from({ length: thisYear + 2 - firstYear }, (_, index) => firstYear + index)

  return (
    <>
      <Section title="Calendario fiscal informativo" context="Dinero que convendría apartar cada mes. No es una liquidación ni una declaración.">
        <div role="group" aria-label="Año del calendario" className="admin-simulator__options">
          {years.map(item => <button key={item} type="button" aria-pressed={item === year} onClick={() => setYear(item)}>{item}</button>)}
        </div>

        <table className="admin-simulator__table admin-simulator__calendar">
          <caption className="sr-only">Importes simulados que apartar en cada mes de {year}</caption>
          <thead>
            <tr>
              <th scope="col">Mes</th><th scope="col">Autónomo</th><th scope="col">Gestoría</th><th scope="col">ITP de las compras</th>
              <th scope="col">Reserva de IRPF</th><th scope="col">Total a apartar</th><th scope="col">ITP de lo vendido (no se suma)</th>
            </tr>
          </thead>
          <tbody>
            {months.filter(month => month.state !== 'inactive').map(month => (
              <tr key={month.month} data-state={month.state}>
                <th scope="row">{formatMonth(month.month)}<small>{STATE_LABELS[month.state]}</small></th>
                <td data-label="Autónomo">{formatEuros(month.selfEmployedFee)}</td>
                <td data-label="Gestoría">{formatEuros(month.advisoryFee)}</td>
                <td data-label="ITP de las compras">{formatEuros(month.purchasesItp)}<small>{month.purchases} {month.purchases === 1 ? 'compra' : 'compras'}</small></td>
                <td data-label="Reserva de IRPF">{Number(month.month.slice(5)) % 3 === 0 ? formatEuros(month.irpf) : '—'}</td>
                <td data-label="Total a apartar"><strong>{formatEuros(month.total)}</strong></td>
                <td data-label="ITP de lo vendido (no se suma)">{formatEuros(month.soldItp)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total {year}</th>
              <td data-label="Autónomo">{formatEuros(totals.selfEmployedFee)}</td>
              <td data-label="Gestoría">{formatEuros(totals.advisoryFee)}</td>
              <td data-label="ITP de las compras">{formatEuros(totals.purchasesItp)}</td>
              <td data-label="Reserva de IRPF">{formatEuros(totals.irpf)}</td>
              <td data-label="Total a apartar"><strong>{formatEuros(totals.total)}</strong></td>
              <td data-label="ITP de lo vendido (no se suma)">{formatEuros(totals.soldItp)}</td>
            </tr>
          </tfoot>
        </table>

        <ul className="admin-simulator__notes">
          <li>
            El ITP va agrupado por meses porque quien compra habitualmente a particulares para revender declara juntas las compras de cada mes natural, durante el mes siguiente (artículo 39 septies del Decreto Legislativo 1/2009).
            {' '}<ExternalLink href="https://www.boe.es/buscar/act.php?id=BOC-j-2009-90008#a3-4">Ver en el BOE</ExternalLink>
          </li>
          <li>El ITP nace al comprar y solo resta beneficio cuando el dispositivo se vende. Son dos vistas del mismo impuesto, por eso nunca se suman.</li>
          {stock.units > 0 && <li>Ahora hay {formatUnits(stock.units)} sin vender, con {formatEuros(stock.itp)} de ITP simulado que aún no cuenta en ningún resultado.</li>}
          {months.some(month => month.state === 'forecast') && <li>Los meses previstos usan los valores de la pestaña Previsión.</li>}
          {undatedPurchases > 0 && <li>{undatedPurchases} compras históricas no tienen fecha y no aparecen en ningún mes.</li>}
          <li>No incluye IGIC ni otros impuestos o recargos. Consulta con una gestoría qué te correspondería.</li>
          <li>La reserva para garantías no es un impuesto, por eso no está en este calendario.</li>
        </ul>
      </Section>

      <Section title={`Reserva de IRPF de ${year}, por trimestres`} context="Dinero que apartas por prudencia. No es lo que pagarías a Hacienda.">
        <dl className="admin-simulator__quarters" aria-label={`Reserva de IRPF por trimestre de ${year}`}>
          {quarters.map(quarter => (
            <div key={quarter.quarter}>
              <dt>Reserva T{quarter.quarter} <span>{STATE_LABELS[quarter.state]}</span></dt>
              <dd>{quarter.state === 'inactive' ? '—' : formatEuros(quarter.reserve)}</dd>
              {quarter.state !== 'inactive' && <dd className="admin-simulator__context">Beneficio acumulado del año: {formatEuros(quarter.accumulated)}</dd>}
            </div>
          ))}
        </dl>
        <div className="admin-simulator__versus">
          <div>
            <h4>Esta reserva</h4>
            <ul>
              <li>Es un {formatPercentage(settings.irpfRate)} fijo de un beneficio hipotético.</li>
              <li>Usa las ventas y gastos del panel, tengan factura o no.</li>
              <li>Se calcula sobre lo acumulado en el año: un trimestre con pérdidas reduce la del siguiente.</li>
              <li>No se presenta ni se paga: el dinero sigue siendo tuyo.</li>
            </ul>
          </div>
          <div>
            <h4>Un pago fraccionado real</h4>
            <ul>
              <li>Es una declaración oficial (modelo 130), para quien está de alta y obligado a presentarla. Se presenta en abril, julio, octubre y enero.</li>
              <li>Cuenta todos los ingresos y solo los gastos deducibles, con su factura.</li>
              <li>Descuenta los pagos de trimestres anteriores y las retenciones.</li>
              <li>Es un anticipo: la declaración de la Renta ajusta el total al año siguiente.</li>
            </ul>
          </div>
          <div data-wide="true">
            <h4>Qué cambia en los pagos fraccionados desde el 1 de enero de 2027</h4>
            <ul>
              <li>El porcentaje baja del 20 % al 19 % si la última declaración de la Renta presentada recoge menos de 250.000 € de facturación.</li>
              <li>No hay que hacerlos si esa facturación es menor de 85.000 € y la Renta salió negativa por un importe igual o mayor que los pagos fraccionados hechos.</li>
              <li>Con menos de 250.000 € y una Renta negativa se puede elegir otro cálculo: el 25 % del rendimiento neto por el tipo medio de gravamen. Para 2027 se elige en marzo.</li>
              <li>Si aún no has declarado esta actividad, pregunta a una gestoría cómo se te aplicarían estos límites.</li>
              <li><strong>El simulador no aplica ninguno de estos cambios:</strong> tu reserva sigue siendo el {formatPercentage(settings.irpfRate)} que hayas elegido.</li>
            </ul>
            <p><ExternalLink href="https://sede.agenciatributaria.gob.es/Sede/ayuda/calendario-contribuyente/calendario-contribuyente-2027/novedades-ano.html">Ver las novedades en la Agencia Tributaria</ExternalLink></p>
          </div>
        </div>
      </Section>
    </>
  )
}
