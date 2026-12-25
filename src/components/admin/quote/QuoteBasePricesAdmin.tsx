'use client'

import { useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { saveQuoteBasePrices } from '@/actions/quote-config'
import {
  formatRange, getPriceChange, getPriceKey, getReview, parseIdealPrice, PRICES_UNCONFIRMED_ERROR, TOP_DEMAND,
  type PriceChange, type PriceEdit, type SavedPrice
} from '@/lib/quotes/base-price-review'
import { QuotePricesConfirmDialog } from './QuotePricesConfirmDialog'

type DeviceModel = {
  id: string
  name: string
  sort_order: number
}

type DeviceVariant = {
  id: string
  model_id: string
  value: string
  sort_order: number
}

interface QuoteBasePricesAdminProps {
  models: DeviceModel[]
  variants: DeviceVariant[]
  prices: Record<string, SavedPrice>
  /** Quotes of the last 30 days, or null when they could not be read. */
  demand: Record<string, number> | null
  /** Current day in the Canary Islands. */
  today: string
}

type View = 'all' | 'top' | 'pending' | 'unpriced'

export type PriceConfiguration = {
  key: string
  model: DeviceModel
  variant: DeviceVariant
  saved: SavedPrice | undefined
  /** null: unknown. Without an active price the quoter offers no valuation, so there is nothing to count. */
  quotes: number | null
  change: PriceChange | null
}

export function QuoteBasePricesAdmin({ models, variants, prices, demand, today }: QuoteBasePricesAdminProps) {
  const uiId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const savingRef = useRef(false)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<View>('all')
  // Only what the administrator touches. Everything else is never sent.
  const [edits, setEdits] = useState<Record<string, PriceEdit>>({})
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const configurations: PriceConfiguration[] = models.flatMap(model =>
    variants.filter(variant => variant.model_id === model.id).map(variant => {
      const key = getPriceKey(model.id, variant.value)
      const saved = prices[key]
      const quotes = !demand ? null : demand[key] ?? (saved?.active ? 0 : null)
      return { key, model, variant, saved, quotes, change: getPriceChange(saved, edits[key], today) }
    })
  )

  // The sort is stable: with the same demand they keep the order of the catalog
  const byDemand = (list: PriceConfiguration[]) => [...list].sort((a, b) => (b.quotes ?? 0) - (a.quotes ?? 0))
  const lists: Record<View, PriceConfiguration[]> = {
    all: configurations,
    top: byDemand(configurations.filter(({ quotes }) => quotes)).slice(0, TOP_DEMAND),
    pending: byDemand(configurations.filter(({ saved }) => saved && getReview(saved.reviewedOn, today).pending)),
    unpriced: configurations.filter(({ saved }) => !saved)
  }
  const views: { id: View; label: string }[] = [
    { id: 'all', label: 'Todas' },
    { id: 'top', label: 'Más tasadas' },
    { id: 'pending', label: 'Pendientes de revisión' },
    { id: 'unpriced', label: 'Sin precio' }
  ]

  const query = search.trim().toLowerCase()
  const visible = lists[view].filter(({ model, variant }) =>
    !query || `${model.name} ${variant.value}`.toLowerCase().includes(query))
  const isFiltered = !!query || view !== 'all'

  // Lists sorted by demand are not grouped: each row says its model
  const isRanked = view === 'top' || view === 'pending'
  const groups = isRanked
    ? [{ id: 'ranked', name: null, rows: visible }]
    : models
      .map(model => ({ id: model.id, name: model.name, rows: visible.filter(row => row.model.id === model.id) }))
      .filter(group => group.rows.length > 0)

  const changed = configurations.filter(({ change }) => change)
  const reviewedCount = changed.filter(({ change }) => change?.type === 'review').length
  const priceCount = changed.length - reviewedCount

  const setEdit = (key: string, edit: PriceEdit | null) => {
    setEdits(previous => {
      const next = { ...previous }
      if (edit) next[key] = edit
      else delete next[key]
      return next
    })
    setSuccess('')
    setError('')
  }

  // An edit keeps the version it started from, even if the saved price changes meanwhile
  const startEdit = ({ key, saved, change }: PriceConfiguration): PriceEdit =>
    change ? edits[key] : { version: saved?.version ?? null, price: saved?.max_price ?? null }

  const clearFilters = () => {
    setSearch('')
    setView('all')
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setSuccess('')
    setError('')
    if (changed.length === 0) return setError('No hay cambios para guardar.')

    const blocked = changed.find(({ change }) => change?.type === 'outdated') ?? changed.find(({ change }) => change?.type === 'invalid')
    if (blocked) {
      const name = `${blocked.model.name} ${blocked.variant.value}`
      flushSync(() => {
        setError(blocked.change?.type === 'outdated'
          ? `El precio de ${name} ha cambiado desde que lo editaste. Deshaz tu cambio y revisa el precio actual.`
          : `El precio de ${name} no es válido: debe estar entre 30 € y 10.000 €, con dos decimales como máximo.`)
        if (!visible.includes(blocked)) clearFilters()
      })
      formRef.current?.querySelector<HTMLElement>(`[data-price="${CSS.escape(blocked.key)}"]`)?.focus()
      return
    }

    setConfirming(true)
  }

  const handleConfirm = async () => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const result = await saveQuoteBasePrices(changed.map(({ key, model, variant, change }) => ({
        model_id: model.id,
        storage: variant.value,
        ideal_price: change?.type === 'price' || change?.type === 'new' ? change.price : null,
        version: edits[key].version
      })))
      if (result.success) {
        setEdits({})
        setSuccess(`Guardado. ${describeChanges(priceCount, reviewedCount)}.`)
      } else {
        setError(result.error)
      }
    } catch {
      setError(PRICES_UNCONFIRMED_ERROR)
    }
    savingRef.current = false
    setSaving(false)
    setConfirming(false)
  }

  const renderRow = (row: PriceConfiguration) => {
    const { key, model, variant, saved, quotes, change } = row
    // Keeps what is being typed even when it equals the saved price: "850,0" can be on its way to "850,05"
    const text = change || edits[key]?.version === saved?.version ? edits[key]?.text : undefined
    const value = text ?? (saved ? String(saved.max_price).replace('.', ',') : '')
    const ideal = parseIdealPrice(value)
    const review = saved && getReview(saved.reviewedOn, today)
    const inputId = `${uiId}-${variant.id}-price`
    const statusId = `${uiId}-${variant.id}-status`
    const name = `${model.name}, ${variant.value}`

    return (
      <div key={variant.id} className="admin-quote-prices__row" data-changed={change ? change.type : undefined}>
        <div className="admin-quote-prices__storage">
          {isRanked && <strong>{model.name}</strong>}
          <span>{variant.value}</span>
          {saved && !saved.active && <em>Desactivada: no se ofrece en el cotizador</em>}
        </div>
        <div className="admin-quote-prices__demand">
          <span className="admin-quote-prices__mobile-label">Tasaciones (30 días)</span>
          <span>{quotes ?? <><span aria-hidden="true">—</span><span className="sr-only">Sin datos</span></>}</span>
        </div>
        <label className="admin-quote-prices__price" htmlFor={inputId}>
          <span className="admin-quote-prices__mobile-label" aria-hidden="true">Precio ideal</span>
          <span className="sr-only">Precio ideal de {name}, en euros</span>
          <span className="admin-quote-prices__input">
            <span aria-hidden="true">€</span>
            <input
              id={inputId}
              data-price={key}
              // Not a number field: the mouse wheel would change the price without noticing
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={event => setEdit(key, { ...startEdit(row), text: event.target.value })}
              placeholder="Sin precio"
              aria-invalid={change?.type === 'invalid' || change?.type === 'outdated'}
              aria-describedby={statusId}
            />
          </span>
        </label>
        <div className="admin-quote-prices__range">
          <span className="admin-quote-prices__mobile-label">Rango resultante</span>
          {ideal !== null
            ? <span>{formatRange(ideal)}</span>
            : <span className="admin-quote-prices__unconfigured">{value ? 'No válido' : 'Sin configurar'}</span>}
        </div>
        <div className="admin-quote-prices__review">
          <span id={statusId} data-pending={!change && review?.pending ? true : undefined}>
            {change ? describeChange(change, saved) : review ? <>{review.pending && saved.reviewedOn && 'Revisar. '}{review.label}</> : 'No aparece en el cotizador'}
          </span>
          {change
            ? <button type="button" onClick={() => setEdit(key, null)}>Deshacer<span className="sr-only"> el cambio de {name}</span></button>
            : saved && <button type="button" onClick={() => setEdit(key, startEdit(row))}>Marcar revisado<span className="sr-only">: {name}</span></button>}
        </div>
      </div>
    )
  }

  return (
    <section className="admin-quote-prices" aria-labelledby={`${uiId}-title`}>
      <header className="admin-quote-prices__intro">
        <h2 id={`${uiId}-title`}>Precios base</h2>
        <p>Introduce el máximo que pagarías por el dispositivo en condiciones ideales.</p>
        <p>El cliente verá automáticamente un intervalo de 30 € por debajo. <span>Ej: 850 € → 820–850 €</span></p>
      </header>

      <div className="admin-quote-prices__views" role="group" aria-label="Mostrar configuraciones">
        {views.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={view === id} disabled={id === 'top' && !demand} onClick={() => setView(id)}>
            {label} <strong>{id === 'top' && !demand ? '—' : lists[id].length}</strong>
          </button>
        ))}
      </div>

      {!demand && <p role="alert" className="admin-quote-prices__notice">No se han podido cargar las tasaciones de los últimos 30 días. Puedes gestionar los precios igualmente; recarga la página para volver a intentarlo.</p>}
      {view === 'unpriced' && <p className="admin-quote-prices__notice">Los clientes no pueden tasar una configuración sin precio, así que no hay datos de demanda.</p>}

      <div className="admin-quote-prices__toolbar">
        <label className="admin-quote-prices__search">
          <span className="sr-only">Buscar por modelo o almacenamiento</span>
          <span className="material-symbols-outlined" aria-hidden="true">search</span>
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar modelo..." />
        </label>
        {query && <button type="button" className="admin-quote-prices__reset" onClick={() => setSearch('')}>Limpiar búsqueda</button>}
        <span className="admin-quote-prices__count" role="status">{visible.length} {visible.length === 1 ? 'combinación' : 'combinaciones'}</span>
      </div>

      <form ref={formRef} onSubmit={handleSubmit} className="admin-quote-prices__form" noValidate>
        <div className="admin-quote-prices__columns" aria-hidden="true">
          <span>Modelo / almacenamiento</span><span>Tasaciones 30 días</span><span>Precio ideal</span><span>Rango resultante</span><span>Última revisión</span>
        </div>
        <div className="admin-quote-prices__models">
          {groups.map(group => group.name === null
            ? <div key={group.id} className="admin-quote-prices__model">{group.rows.map(renderRow)}</div>
            : (
              <section key={group.id} className="admin-quote-prices__model" aria-labelledby={`${uiId}-${group.id}`}>
                <h3 id={`${uiId}-${group.id}`}>{group.name}</h3>
                {group.rows.map(renderRow)}
              </section>
            ))}
        </div>

        {!visible.length && <div className="admin-quote-prices__empty">
          <p>{!models.length ? 'No hay modelos disponibles.'
            : !configurations.length ? 'No hay variantes de almacenamiento disponibles.'
              : query ? 'No hay precios que coincidan con tu búsqueda.'
                : view === 'pending' ? 'Todos los precios están revisados.'
                  : view === 'top' ? 'No hay tasaciones en los últimos 30 días.' : 'Todas las configuraciones tienen precio.'}</p>
          {isFiltered && <button type="button" className="admin-quote-prices__reset" onClick={clearFilters}>Ver todas</button>}
        </div>}

        <div className="admin-quote-prices__save">
          <div className="admin-quote-prices__feedback">
            {error && <p className="admin-quote-prices__error" role="alert">{error}</p>}
            {success && <p role="status" className="admin-quote-prices__success">{success}</p>}
            <p>{changed.length ? `Sin guardar: ${describeChanges(priceCount, reviewedCount)}.` : 'Solo se guarda lo que cambies o marques como revisado.'}</p>
          </div>
          {changed.length > 0 && <button type="button" className="admin-quote-prices__discard" onClick={() => { setEdits({}); setError('') }}>Descartar</button>}
          <button type="submit" disabled={!changed.length}>Revisar y guardar</button>
        </div>
      </form>

      {confirming && (
        <QuotePricesConfirmDialog changes={changed} saving={saving} onConfirm={handleConfirm} onClose={() => setConfirming(false)} />
      )}
    </section>
  )
}

function describeChanges(prices: number, reviewed: number) {
  return [
    prices && `${prices} ${prices === 1 ? 'precio' : 'precios'}`,
    reviewed && `${reviewed} ${reviewed === 1 ? 'revisado' : 'revisados'} sin cambiar el precio`
  ].filter(Boolean).join(' y ')
}

function describeChange(change: PriceChange, saved: SavedPrice | undefined) {
  switch (change.type) {
    case 'new': return 'Se añadirá al cotizador'
    case 'price': return `Antes: ${formatRange(saved!.max_price)}`
    case 'review': return 'Se marcará como revisado'
    case 'invalid': return 'Precio no válido'
    case 'outdated': return saved ? `Ha cambiado: ahora es ${formatRange(saved.max_price)}` : 'Este precio ya no existe'
  }
}
