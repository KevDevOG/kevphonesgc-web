import { AdminPageShell } from './AdminPageShell'

/** Shown instead of a form when its catalog could not be read completely. */
export function CatalogUnavailable({ title, retryHref }: { title: string; retryHref: string }) {
  return (
    <AdminPageShell>
      <div className="flex flex-col gap-6 w-full max-w-6xl mx-auto">
        <h1 className="text-3xl lg:text-4xl font-extrabold text-white tracking-tight leading-none">{title}</h1>
        <div role="alert" className="flex flex-col items-start gap-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-5">
          <p className="text-sm text-red-300">
            No se ha podido cargar el catálogo completo. Para evitar guardar datos incorrectos, no se muestra el formulario. No se ha cambiado nada.
          </p>
          {/* Full page load on purpose: it repeats every read. */}
          <a href={retryHref} className="inline-flex min-h-11 items-center rounded-xl bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/15 transition-colors">
            Reintentar
          </a>
        </div>
      </div>
    </AdminPageShell>
  )
}
