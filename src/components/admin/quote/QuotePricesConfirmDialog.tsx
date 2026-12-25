'use client'

import { useEffect, useRef } from 'react'
import { formatPrice, formatRange, getPriceDifference } from '@/lib/quotes/base-price-review'
import type { PriceConfiguration } from './QuoteBasePricesAdmin'

type Props = {
  changes: PriceConfiguration[]
  saving: boolean
  onConfirm: () => void
  onClose: () => void
}

export function QuotePricesConfirmDialog({ changes, saving, onConfirm, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  const added = changes.filter(({ change }) => change?.type === 'new')
  const updated = changes.filter(({ change }) => change?.type === 'price')
  const reviewed = changes.filter(({ change }) => change?.type === 'review')

  const disabledNote = ({ saved }: PriceConfiguration) => saved && !saved.active && <em>Sigue desactivada: no se ofrecerá en el cotizador.</em>
  const title = ({ model, variant }: PriceConfiguration) => <strong>{model.name} · {variant.value}</strong>

  return (
    <dialog
      ref={dialogRef}
      className="admin-quote-confirm"
      aria-labelledby="quote-confirm-title"
      // Escape. While saving, the answer has to be shown
      onCancel={event => { event.preventDefault(); if (!saving) onClose() }}
    >
      <h3 id="quote-confirm-title">Confirmar precios</h3>
      <p>Se aplicarán a las nuevas valoraciones. Las tasaciones ya hechas no cambian.</p>

      <div className="admin-quote-confirm__lists">
        {added.length > 0 && <section>
          <h4>Se añaden al cotizador ({added.length})</h4>
          <p>Ahora no están disponibles. Los clientes podrán tasarlas en cuanto guardes.</p>
          <ul>{added.map(row => <li key={row.key}>
            {title(row)}
            <span>Sin precio → <b>{formatPrice(newPrice(row))}</b></span>
            <small>El cliente verá {formatRange(newPrice(row))}</small>
          </li>)}</ul>
        </section>}

        {updated.length > 0 && <section>
          <h4>Cambian de precio ({updated.length})</h4>
          <ul>{updated.map(row => {
            const before = row.saved!.max_price
            const difference = getPriceDifference(before, newPrice(row))
            return <li key={row.key} data-large={difference.large || undefined}>
              {title(row)}
              <span>{formatPrice(before)} → <b>{formatPrice(newPrice(row))}</b></span>
              <small>{difference.label}. El cliente verá {formatRange(newPrice(row))}</small>
              {difference.large && <em>Cambio grande: comprueba que el precio está bien escrito.</em>}
              {disabledNote(row)}
            </li>
          })}</ul>
        </section>}

        {reviewed.length > 0 && <section>
          <h4>Revisados sin cambiar el precio ({reviewed.length})</h4>
          <ul>{reviewed.map(row => <li key={row.key}>
            {title(row)}
            <span>Sigue en <b>{formatPrice(row.saved!.max_price)}</b></span>
            {disabledNote(row)}
          </li>)}</ul>
        </section>}
      </div>

      <div className="admin-quote-confirm__actions">
        <button type="button" autoFocus onClick={onClose} disabled={saving}>Cancelar</button>
        <button type="button" onClick={onConfirm} disabled={saving} aria-busy={saving}>{saving ? 'Guardando...' : 'Confirmar y guardar'}</button>
      </div>
    </dialog>
  )
}

function newPrice({ change }: PriceConfiguration) {
  return change?.type === 'new' || change?.type === 'price' ? change.price : 0
}
