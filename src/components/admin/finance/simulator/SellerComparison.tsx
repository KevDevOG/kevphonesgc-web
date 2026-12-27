export type SellerComparisonRow = { label: string; individual: string; professional: string; total?: boolean }

/** The same purchase to both kinds of seller, side by side. */
export function SellerComparison({ caption, rows }: { caption: string; rows: SellerComparisonRow[] }) {
  return (
    <>
      <table className="admin-simulator__table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Concepto</th>
            <th scope="col">Particular<small>Sujeta a ITP</small></th>
            <th scope="col">Profesional<small>No sujeta</small></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.total ? <strong>{row.individual}</strong> : row.individual}</td>
              <td>{row.total ? <strong>{row.professional}</strong> : row.professional}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="admin-simulator__context">
        La compra a un profesional no paga ITP si vende como empresa y te da factura. Esa factura puede llevar IGIC, que aquí no se calcula: súmalo al precio si no lo recuperas.
      </p>
    </>
  )
}
