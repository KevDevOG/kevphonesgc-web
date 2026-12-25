/** Shown instead of the financial figures when any of their reads failed or was incomplete. */
export function FinanceUnavailable({ retryHref }: { retryHref: string }) {
  return (
    <div role="alert" className="admin-finance-unavailable">
      <div>
        <h2>No se han podido leer todos los datos financieros</h2>
        <p>Para no enseñar importes incorrectos, no se muestra ninguna cifra. No se ha cambiado nada.</p>
      </div>
      {/* Full page load on purpose: it repeats every read. */}
      <a href={retryHref}>Reintentar</a>
    </div>
  )
}
