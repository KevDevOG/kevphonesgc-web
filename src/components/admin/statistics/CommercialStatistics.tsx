'use client'

import { useState } from 'react'
import { formatPercentage, formatSignedEuros } from '@/lib/finance/format'
import { getRate, type CommercialSummary, type EvolutionPoint, type ModelComparison, type ModelDemand, type WantedDemand } from '@/lib/statistics/commercial'

export type CommercialStatisticsData = {
  periodLabel: string
  /** Null for the whole history, which has nothing before it. */
  previousLabel: string | null
  summary: CommercialSummary
  /** Null when it could not be checked. */
  unidentifiedPurchases: number | null
  /** Since when each source has data, if the period starts before. */
  coverageNotes: string[]
  evolution: EvolutionPoint[]
  models: (ModelDemand & { name: string })[] | null
  configurations: (ModelDemand & { name: string })[] | null
  comparison: (ModelComparison & { name: string })[]
  salesAvailable: boolean
  wanted: WantedDemand[] | null
}

const integers = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 })
const plural = (count: number, one: string, many: string) => `${integers.format(count)} ${count === 1 ? one : many}`
/** Below this, one more operation changes the percentage too much to draw conclusions. */
const SMALL_SAMPLE = 20

function formatRate(part: number | null, total: number | null) {
  const rate = getRate(part, total)
  if (rate === null) return null
  return rate > 0 && rate < 0.1 ? '< 0,1 %' : formatPercentage(rate)
}

function describeChange(current: number, previous: number | null, previousLabel: string | null) {
  if (previousLabel === null) return undefined
  if (previous === null) return 'Sin periodo anterior comparable'
  if (current === previous) return `Igual que en ${previousLabel}`
  return `${integers.format(Math.abs(current - previous))} ${current > previous ? 'más' : 'menos'} que en ${previousLabel} (${integers.format(previous)})`
}

function Indicator({ label, value, context, note, primary }: { label: string; value: string | null; context?: string; note?: string; primary?: boolean }) {
  return (
    <div className="admin-statistics__metric" data-primary={primary || undefined}>
      <dt>{label}</dt>
      <dd data-available={value !== null}>{value ?? 'Sin datos'}</dd>
      {context && <p>{context}</p>}
      {note && <small>{note}</small>}
    </div>
  )
}

function Conversion({ data }: { data: CommercialStatisticsData }) {
  const { quotes, requests, wanted } = data.summary
  const count = (value: number | null | undefined) => value === null || value === undefined ? null : integers.format(value)
  const sample = (total: number) => total > 0 && total < SMALL_SAMPLE ? 'Muestra pequeña: porcentaje orientativo' : undefined
  const steps = quotes && quotes.linked !== null && quotes.purchased !== null ? [
    { label: 'Tasaciones', value: quotes.total, detail: 'Todas las del periodo' },
    { label: 'Con solicitud de venta', value: quotes.linked, detail: quotes.total ? `${formatRate(quotes.linked, quotes.total)} de las tasaciones` : 'Sin tasaciones' },
    { label: 'Compradas', value: quotes.purchased, detail: quotes.linked ? `${formatRate(quotes.purchased, quotes.linked)} de esas solicitudes` : 'Sin solicitudes vinculadas' }
  ] : null

  return (
    <section className="admin-statistics__section admin-statistics__commercial" aria-labelledby="statistics-conversion-title">
      <header><h2 id="statistics-conversion-title">Conversión comercial</h2><p>{data.periodLabel}</p></header>
      <p className="admin-statistics__context">Una tasación es un cálculo del cotizador, no una persona: el mismo cliente puede hacer varias.</p>
      <dl className="admin-statistics__period-grid">
        <Indicator primary label="Tasaciones realizadas" value={count(quotes?.total)}
          context={quotes ? describeChange(quotes.total, quotes.previous, data.previousLabel) : 'No se pudieron cargar'} />
        <Indicator primary label="Solicitudes de venta" value={count(requests?.total)}
          context={requests ? `${integers.format(requests.linked)} con tasación · ${integers.format(requests.direct)} sin tasación vinculada` : 'No se pudieron cargar'}
          note={requests ? describeChange(requests.total, requests.previous, data.previousLabel) : undefined} />
        <Indicator label="De tasación a solicitud" value={quotes && formatRate(quotes.linked, quotes.total)}
          context={quotes && quotes.linked !== null ? `${integers.format(quotes.linked)} de ${plural(quotes.total, 'tasación', 'tasaciones')}` : 'No se pudo calcular'}
          note={!quotes || quotes.linked === null ? undefined : sample(quotes.total) ?? (quotes.previous !== null && quotes.previousLinked !== null && quotes.previous > 0 ? `Antes: ${formatRate(quotes.previousLinked, quotes.previous)} (${integers.format(quotes.previousLinked)} de ${integers.format(quotes.previous)})` : undefined)} />
        <Indicator label="De solicitud a compra" value={requests && formatRate(requests.purchased, requests.total)}
          context={requests ? `${integers.format(requests.purchased)} de ${plural(requests.total, 'solicitud', 'solicitudes')}` : 'No se pudo calcular'}
          note={requests ? sample(requests.total) : undefined} />
        <Indicator label="Tasaciones compradas" value={count(quotes?.purchased)}
          context={quotes && quotes.purchased !== null ? 'Con su solicitud ya comprada' : 'No se pudo calcular'} />
        <Indicator label="Búsquedas de compradores" value={count(wanted?.total)}
          context={wanted ? describeChange(wanted.total, wanted.previous, data.previousLabel) : 'No se pudieron cargar'} />
      </dl>

      <div className="admin-statistics__rankings">
        <section aria-labelledby="statistics-funnel-title">
          <h3 id="statistics-funnel-title">De la tasación a la compra</h3>
          {!steps ? <p className="admin-statistics__empty">No se pudieron cargar las tasaciones y sus solicitudes.</p> : (
            <ol className="admin-statistics__bars">
              {steps.map(step => <li key={step.label}>
                <div><span>{step.label}</span><strong>{integers.format(step.value)}</strong></div>
                <div className="admin-statistics__bar" aria-hidden="true"><span style={{ width: `${getRate(step.value, steps[0].value) ?? 0}%` }} data-empty={step.value === 0 || undefined} /></div>
                <p>{step.detail}</p>
              </li>)}
            </ol>
          )}
          <p className="admin-statistics__context">Sigue solo las tasaciones de este periodo. Las solicitudes sin tasación vinculada no entran aquí.</p>
        </section>
        <section aria-labelledby="statistics-requests-title">
          <h3 id="statistics-requests-title">Solicitudes por estado</h3>
          {!requests ? <p className="admin-statistics__empty">No se pudieron cargar las solicitudes del periodo.</p> : (
            <dl className="admin-statistics__request-counts">
              <div className="admin-statistics__request-total"><dt>Recibidas en el periodo</dt><dd>{integers.format(requests.total)}</dd></div>
              <div data-status="new"><dt>Nuevas</dt><dd>{integers.format(requests.new)}</dd></div>
              <div data-status="in_progress"><dt>En proceso</dt><dd>{integers.format(requests.inProgress)}</dd></div>
              <div data-status="purchased"><dt>Compradas</dt><dd>{integers.format(requests.purchased)}</dd></div>
              <div data-status="discarded"><dt>Descartadas</dt><dd>{integers.format(requests.discarded)}</dd></div>
            </dl>
          )}
          {requests && requests.new + requests.inProgress > 0 && <p className="admin-statistics__context">{plural(requests.new + requests.inProgress, 'solicitud sigue abierta', 'solicitudes siguen abiertas')}: la conversión a compra todavía puede subir.</p>}
        </section>
      </div>

      <ul className="admin-statistics__notes">
        <li>«Sin tasación vinculada» incluye a quien tasó y envió la solicitud más de una hora después o con otros datos.</li>
        {requests && requests.purchased > 0 && data.unidentifiedPurchases === null && <li>No se pudo comprobar si las compras tienen su dispositivo registrado.</li>}
        {data.unidentifiedPurchases ? <li>{data.unidentifiedPurchases === 1 ? '1 solicitud comprada no tiene' : `${integers.format(data.unidentifiedPurchases)} solicitudes compradas no tienen`} un dispositivo enlazado que confirme la compra. Las primeras compras no guardaban ese enlace.</li> : null}
        {data.coverageNotes.map(note => <li key={note}>{note}</li>)}
      </ul>
    </section>
  )
}

const evolutionOptions = [
  { key: 'quotes', label: 'Tasaciones', caption: 'Tasaciones realizadas.' },
  { key: 'linked', label: 'Con solicitud', caption: 'Tasaciones con solicitud vinculada y su porcentaje, por fecha de la tasación.', total: 'quotes' },
  { key: 'requests', label: 'Solicitudes', caption: 'Solicitudes de venta recibidas, con y sin tasación.' },
  { key: 'purchased', label: 'Compradas', caption: 'Solicitudes ya compradas y su porcentaje, por fecha de la solicitud.', total: 'requests' },
  { key: 'wanted', label: 'Búsquedas', caption: 'Búsquedas enviadas por compradores.' }
] as const

function CommercialEvolution({ points }: { points: EvolutionPoint[] }) {
  const [selected, setSelected] = useState<typeof evolutionOptions[number]['key']>('quotes')
  const option = evolutionOptions.find(item => item.key === selected)!
  const total = 'total' in option ? option.total : null
  const max = Math.max(1, ...points.map(point => point[selected] ?? 0))
  const width = Math.max(280, points.length * 104)

  return (
    <section className="admin-statistics__section admin-statistics__evolution" aria-labelledby="statistics-commercial-evolution-title">
      <header><h2 id="statistics-commercial-evolution-title">Evolución comercial</h2></header>
      <div className="admin-statistics__chart-controls" role="group" aria-label="Indicador de la evolución comercial">
        {evolutionOptions.map(item => <button key={item.key} type="button" aria-pressed={selected === item.key} onClick={() => setSelected(item.key)}>{item.label}</button>)}
      </div>
      {points.every(point => point[selected] === null) ? <p className="admin-statistics__empty">Sin datos disponibles para este indicador.</p> : (
        <figure aria-label={`${option.label} por periodo`}>
          <figcaption className="admin-statistics__context">{option.caption}</figcaption>
          <div className="admin-statistics__chart-scroll" role="region" aria-label="Gráfico y valores; desplazamiento horizontal" tabIndex={0}>
            <div className="admin-statistics__chart-content" style={{ minWidth: width }}>
              <svg aria-hidden="true" viewBox={`0 0 ${width} 152`} preserveAspectRatio="none" className="admin-statistics__chart">
                <line x1="0" x2={width} y1="136" y2="136" className="admin-statistics__chart-baseline" />
                {points.map((point, index) => {
                  const value = point[selected]
                  if (value === null) return null
                  const height = value === 0 ? 1 : Math.max(2, value / max * 120)
                  return <rect key={point.key} x={(index + .5) * width / points.length - 14} y={136 - height} width="28" height={height} rx="2" data-tone={value ? 'brand' : undefined} />
                })}
              </svg>
              <dl className="admin-statistics__chart-values" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0,1fr))` }}>
                {points.map(point => {
                  const value = point[selected]
                  const rate = total && formatRate(value, point[total])
                  return <div key={point.key}><dt>{point.label}</dt><dd>{value === null ? 'Sin datos' : integers.format(value)}{rate && <span> · {rate}</span>}</dd></div>
                })}
              </dl>
            </div>
          </div>
        </figure>
      )}
    </section>
  )
}

function DemandRanking({ id, title, rows, previousLabel, active }: { id: string; title: string; rows: CommercialStatisticsData['models']; previousLabel: string | null; active: boolean }) {
  const describePrevious = (row: ModelDemand) => {
    if (row.previous === null) return null
    if (row.previous === 0) return 'Sin tasaciones antes'
    const change = row.quotes - row.previous
    return change === 0 ? `Igual que antes (${integers.format(row.previous)})` : `${change > 0 ? '+' : '−'}${integers.format(Math.abs(change))} (antes ${integers.format(row.previous)})`
  }
  return (
    <section aria-labelledby={id} data-active={active}>
      <h3 id={id}>{title}</h3>
      {!rows ? <p className="admin-statistics__empty">No se pudieron cargar los modelos tasados.</p> : !rows.length ? <p className="admin-statistics__empty">Sin tasaciones en este periodo.</p> : (
        <ol className="admin-statistics__bars" data-ranked>
          {rows.map(row => {
            const previous = previousLabel === null ? null : describePrevious(row)
            return <li key={row.key}>
              <div><span>{row.name}{row.storage && <em> {row.storage}</em>}</span><strong>{integers.format(row.quotes)} <small>{formatPercentage(row.share)}</small></strong></div>
              <div className="admin-statistics__bar" aria-hidden="true">
                {row.sell > 0 && <span style={{ width: `${row.sell / rows[0].quotes * 100}%` }} />}
                {row.tradeIn > 0 && <span data-kind="trade-in" style={{ width: `${row.tradeIn / rows[0].quotes * 100}%` }} />}
              </div>
              <p>
                <span>{integers.format(row.sell)} venta directa</span>
                <span>{integers.format(row.tradeIn)} parte de pago</span>
                <span>{row.linked === null ? 'Solicitudes sin datos' : plural(row.linked, 'solicitud', 'solicitudes')}</span>
                <span>{row.purchased === null ? 'Compras sin datos' : plural(row.purchased, 'compra', 'compras')}</span>
                {previous && <span>{previous}</span>}
              </p>
            </li>
          })}
        </ol>
      )}
    </section>
  )
}

function DemandAndSales({ data }: { data: CommercialStatisticsData }) {
  const columns = [
    { key: 'quotes', label: 'Tasaciones', help: 'nos lo ofrecen' },
    { key: 'sold', label: 'Vendidos', help: 'por nosotros' },
    { key: 'wanted', label: 'Búsquedas', help: 'lo piden' }
  ] as const
  const max = (key: typeof columns[number]['key']) => Math.max(1, ...data.comparison.map(row => row[key] ?? 0))
  const wantedTop = data.wanted

  return (
    <section className="admin-statistics__section admin-statistics__commercial" aria-labelledby="statistics-demand-title">
      <header><h2 id="statistics-demand-title">Demanda y ventas</h2><p>{data.periodLabel}</p></header>
      <ul className="admin-statistics__notes">
        <li><strong>Tasaciones:</strong> clientes que quieren vendernos ese modelo. No indican que haya compradores.</li>
        <li><strong>Vendidos y búsquedas:</strong> demanda real de compradores.</li>
      </ul>
      {!data.comparison.length ? <p className="admin-statistics__empty">{!data.models && !data.salesAvailable ? 'No se pudieron cargar los datos para comparar.' : 'Sin modelos para comparar en este periodo.'}</p> : (
        <table className="admin-statistics__compare">
          <caption>Los 5 modelos con más actividad en cada columna. Cada barra se compara solo con las de su columna.</caption>
          <thead><tr><th scope="col">Modelo</th>{columns.map(column => <th scope="col" key={column.key}>{column.label} <small>{column.help}</small></th>)}<th scope="col">Margen medio <small>bruto por unidad</small></th></tr></thead>
          <tbody>
            {data.comparison.map(row => <tr key={row.modelId}>
              <th scope="row">{row.name}</th>
              {columns.map(column => {
                const value = row[column.key]
                return <td key={column.key} data-label={column.label} data-zero={value === 0 || undefined}>
                  {value === null ? 'Sin datos' : integers.format(value)}
                  <div className="admin-statistics__bar" aria-hidden="true" data-column={column.key}><span style={{ width: `${(value ?? 0) / max(column.key) * 100}%` }} data-empty={!value || undefined} /></div>
                </td>
              })}
              <td data-label="Margen" data-zero={row.averageMargin === null || undefined}>{row.averageMargin !== null ? formatSignedEuros(row.averageMargin) : row.sold === 0 ? 'Sin ventas' : 'Sin datos'}</td>
            </tr>)}
          </tbody>
        </table>
      )}
      <section className="admin-statistics__wanted" aria-labelledby="statistics-wanted-title">
        <h3 id="statistics-wanted-title">Lo más pedido por los compradores</h3>
        {!wantedTop ? <p className="admin-statistics__empty">No se pudieron cargar las búsquedas.</p> : !wantedTop.length ? <p className="admin-statistics__empty">Sin búsquedas registradas en este periodo.</p> : (
          <ul className="admin-statistics__request-counts">
            {wantedTop.map(row => <li key={row.key}><span>{row.modelId ? row.label : `«${row.label}»`}{row.storage && ` · ${row.storage}`}</span><strong>{plural(row.count, 'búsqueda', 'búsquedas')}</strong></li>)}
          </ul>
        )}
        {wantedTop?.some(row => !row.modelId) && <p className="admin-statistics__context">Entre comillas, el texto escrito por el cliente cuando no coincide con un modelo del catálogo. No se suma a ningún modelo.</p>}
      </section>
    </section>
  )
}

function MostQuoted({ data }: { data: CommercialStatisticsData }) {
  // Only on narrow screens: there is room for both lists on the others
  const [byModel, setByModel] = useState(true)
  return (
    <section className="admin-statistics__section admin-statistics__commercial" aria-labelledby="statistics-quoted-title">
      <header><h2 id="statistics-quoted-title">Dispositivos más tasados</h2><p>{data.previousLabel ? `${data.periodLabel} · antes: ${data.previousLabel}` : data.periodLabel}</p></header>
      <div className="admin-statistics__chart-controls admin-statistics__ranking-switch" role="group" aria-label="Agrupar las tasaciones">
        <button type="button" aria-pressed={byModel} onClick={() => setByModel(true)}>Modelos</button>
        <button type="button" aria-pressed={!byModel} onClick={() => setByModel(false)}>Modelo y capacidad</button>
      </div>
      <p className="admin-statistics__legend"><span>Venta directa</span><span>Parte de pago</span></p>
      <div className="admin-statistics__rankings">
        <DemandRanking id="statistics-quoted-models" title="Por modelo" rows={data.models} previousLabel={data.previousLabel} active={byModel} />
        <DemandRanking id="statistics-quoted-configurations" title="Por modelo y capacidad" rows={data.configurations} previousLabel={data.previousLabel} active={!byModel} />
      </div>
    </section>
  )
}

export function CommercialStatistics({ data }: { data: CommercialStatisticsData }) {
  return (
    <>
      <Conversion data={data} />
      <CommercialEvolution points={data.evolution} />
      <MostQuoted data={data} />
      <DemandAndSales data={data} />
    </>
  )
}
