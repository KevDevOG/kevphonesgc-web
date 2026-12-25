/** Shown above a form that works without the catalog sample images. */
export function CatalogImagesNotice() {
  return (
    <p role="status" className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-200">
      No se han podido cargar las imágenes de muestra del catálogo. Puedes continuar y guardar: aunque aquí no aparezca ninguna imagen asignada, las del catálogo y las fotos del dispositivo no cambian.
    </p>
  )
}
