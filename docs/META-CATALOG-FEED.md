# Feed del catálogo de Meta («KevPhones GC · Stock»)

Fuente de datos CSV que sincroniza automáticamente los dispositivos de kevphones.es con el catálogo de Meta Commerce Manager y, a través de él, con el catálogo de WhatsApp Business.

- **URL:** `https://kevphones.es/api/feeds/meta`
- **Formato:** CSV UTF-8 separado por comas (RFC 4180), con una fila por unidad física.
- **Autenticación HTTP básica obligatoria** (usuario y contraseña), que es el método que documenta Meta para los feeds programados. **No existe modo abierto:** si falta cualquiera de las dos credenciales, el endpoint responde 503 sin datos en todos los entornos y ni siquiera consulta Supabase.

## Origen de los datos

| Dato | Origen | Clave |
| --- | --- | --- |
| Unidades disponibles (`in stock`) | Vista pública `public_stock`: `available`, `is_published = true` y modelo activo. | Publishable, sin cookies, como cualquier visitante. |
| Fotos | Vista `public_device_images` (bucket público `device-images`) y `device_model_catalog_images` (bucket público `model-images`). | Publishable. |
| Recuento de verificación | `devices` con `available`, `is_published = true` y modelo activo (solo el número). | Service role, solo en el servidor. |
| Vendidas recientes (`out of stock`) | `devices` con `status = sold`, `is_published = true` y `updated_at` de los últimos 30 días, como máximo 200. Lista explícita de columnas públicas y sus fotos. | Service role, solo en el servidor. |

La venta no modifica `is_published`, así que «vendida y publicada» significa exactamente que la unidad estuvo a la vista del público. Las unidades que nunca se publicaron no salen nunca en el feed.

## Comportamiento

| Situación | Qué recibe Meta |
| --- | --- |
| Publicar un dispositivo | La unidad aparece como `in stock` en el siguiente fetch. |
| Cambiar el precio | Se actualiza `price` del mismo producto (mismo `id`). |
| Poner un descuento | `price` pasa a ser el precio rebajado y la descripción indica «Precio rebajado: antes X €, ahora Y €». |
| Quitar el descuento | `price` vuelve al precio normal y la frase de rebaja desaparece de la descripción. |
| Vender | La unidad pasa a `out of stock` durante 30 días y después sale del archivo (Meta la borra). |
| Vender la última unidad | Respuesta 200 con todas las unidades `out of stock`: nada queda como disponible. |
| Eliminar un dispositivo en el admin (retirar) | Sale del archivo y Meta lo borra en la siguiente subida *Replace*. |
| Reservar | No existe ese estado en la base de datos. Ver «Reservas» más abajo. |

`sale_price` no se usa a propósito. Meta solo documenta cómo borrar un campo opcional (enviar una cadena vacía) para la API por lotes, no para archivos. Así, quitar un descuento nunca depende de que Meta borre una celda vacía, porque el `price` siempre se sobrescribe.

### Fallo, respuesta incompleta y cero legítimo

Una subida *Replace* borra los productos que faltan en el archivo, y Meta advierte de que «un archivo incompleto por error puede borrar artículos». Por eso el endpoint distingue estos casos:

| Caso | Detección | Respuesta |
| --- | --- | --- |
| **Fallo de consulta** | Error en `public_stock`, `public_device_images` o `device_model_catalog_images`, o falta configuración. | **503** sin CSV (`Retry-After: 900`). |
| **Respuesta incompleta** | La vista pública devuelve menos unidades que el recuento de verificación (cambio de RLS o permisos, límite de filas, carrera). | **503** `incomplete_public_view`. |
| **Vacío no verificable** | La vista pública devuelve 0 y el recuento no se ha podido ejecutar (sin service role o con error). | **503** `unverified_empty_inventory`. |
| **Cero legítimo** | La vista pública devuelve 0 y el recuento confirma 0. | **200**: las vendidas recientes van como `out of stock`; si no hay ninguna, el CSV solo lleva la cabecera. |
| Verificación caída con stock | La vista pública tiene unidades, pero el recuento o la consulta de vendidas fallan. | **200** con lo disponible y cabecera `X-Feed-Degraded`. Las vendidas que falten se borrarán y volverán como `out of stock` en el siguiente fetch correcto. |

Lo que Meta hace con un fetch que falla (HTTP 503) o con un archivo que solo lleva la cabecera **no está descrito** en la documentación oficial consultada (guías de *scheduled feeds* y *Feed API*). Por eso el diseño evita depender de ello:

- Ante un fallo, nunca se envía un archivo parcial.
- Al vender la última unidad, el archivo **no** queda vacío: las unidades vendidas siguen 30 días como `out of stock`, que es lo que recomienda Meta («marca los artículos como agotados en lugar de borrarlos»).
- El archivo solo lleva la cabecera si no hay stock y no hubo ventas publicadas en 30 días. Si Meta rechazara ese archivo, los productos que tuviera ya estarían como `out of stock`. La única excepción es que la última unidad se **elimine** en lugar de venderse; en ese caso, bórrala a mano en Commerce Manager (ver «Operación»).

### Reservas

No existe un estado «reservado» y añadirlo exige cambiar la base de datos (no autorizado en esta tarea). Hoy, una unidad reservada sigue `in stock` hasta que se vende. Opciones, de menor a mayor esfuerzo:

1. Registrar la venta en cuanto se confirme la reserva y, si se cae, anularla con la corrección de ventas existente.
2. Tarea futura: añadir `reserved` a `devices.status` y mapearlo a `out of stock` en el feed.

### Privacidad

- El CSV solo puede contener las columnas de `META_FEED_COLUMNS` (`src/lib/meta-feed/meta-catalog-feed.ts`).
- Las consultas con service role piden una lista explícita de columnas públicas: nunca `purchase_price`, `imei_serial`, `seller_client_id`, `purchase_location`, `purchased_at` ni `internal_notes`.
- Las pruebas verifican que esos valores no pueden aparecer en el CSV aunque llegaran en la fila de origen.
- Los registros solo contienen códigos de etapa, recuentos e ids públicos de dispositivo; nunca credenciales, cabeceras ni errores completos de Supabase.

### Caché

- `dynamic = 'force-dynamic'` y `fetchCache = 'force-no-store'`.
- Cada petición a Supabase se hace con `cache: 'no-store'`.
- Todas las respuestas (200, 401 y 503) llevan `Cache-Control: no-store, max-age=0`, así que ni Vercel ni intermediarios las guardan.

### Imágenes y enlaces

- Los buckets `device-images` y `model-images` son públicos. Comprobado en producción el 14-12-2026 con el user-agent `facebookexternalhit`: las páginas y las fotos responden 200 sin autenticación.
- Las fotos HEIC/HEIF se excluyen, porque la subida del admin las admite pero navegadores y Meta no las muestran de forma fiable. WebP se envía tal cual.
- El enlace `https://kevphones.es/stock?producto=<id>` abre directamente la ficha. Si la unidad ya no está disponible, muestra el catálogo.

## Campos

| Columna Meta | Contenido |
| --- | --- |
| `id` | UUID del dispositivo (`devices.id`), único y persistente. |
| `title` | Modelo + almacenamiento/color (o tamaño/conectividad según la categoría) + «Seminuevo» / «Nuevo precintado». |
| `description` | Estado, especificaciones, salud y ciclos de batería, accesorios, piezas originales, funcionamiento, garantía vigente y rebaja. Las vendidas empiezan por «Vendido: esta unidad ya no está disponible». |
| `availability` | `in stock` o `out of stock`. |
| `condition` | `new` si está precintada; `used` para `like_new`, `good` y `marked`. |
| `price` | Precio que paga hoy el cliente, en EUR (`789.00 EUR`). |
| `link` | `https://kevphones.es/stock?producto=<id>` |
| `image_link` / `additional_image_link` | Fotos reales por orden y después la imagen de catálogo (máximo 11 en total). |
| `brand`, `color`, `product_type` | Del modelo y del dispositivo. |
| `custom_label_0..3` | Almacenamiento, `Batería NN%`, estado en español y `Nuevo`/`Usado`. |

Cabeceras de diagnóstico: `X-Feed-Items`, `X-Feed-In-Stock`, `X-Feed-Out-Of-Stock`, `X-Feed-Skipped`, `X-Feed-Empty-Inventory` y `X-Feed-Degraded`.

## Variables de entorno (Vercel, Production)

| Variable | Estado | Uso |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Ya existe | Supabase. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Ya existe | Lectura pública del stock. |
| `SUPABASE_SERVICE_ROLE_KEY` | Ya existe (la usa el cotizador) | Recuento de verificación y vendidas recientes. Sin ella el feed funciona, pero rechaza (503) un inventario vacío y no marca las vendidas como `out of stock`. |
| `NEXT_PUBLIC_SITE_URL` | Ya existe | Dominio de los enlaces. Si no es HTTPS válido, se usa `https://kevphones.es`. |
| `META_FEED_USERNAME` | **Nueva, obligatoria** | Usuario de autenticación básica (sin `:`). |
| `META_FEED_PASSWORD` | **Nueva, obligatoria** | Contraseña aleatoria de **16 caracteres como mínimo**. |

**Falla cerrado.** Si falta alguna de las dos variables (o las dos), el usuario contiene `:` o la contraseña tiene menos de 16 caracteres, el endpoint responde **503** `auth_config`. No envía datos de inventario, no consulta Supabase y no se puede cachear. Meta registra un error de subida y conserva el catálogo. La comprobación se hace antes de cualquier acceso a datos.

Las credenciales viajan en la cabecera `Authorization`, nunca en la URL, así que no quedan en los registros de acceso. Se comparan en tiempo constante y nunca se registran.

**Orden de despliegue:** crea las dos variables en Vercel **antes** de desplegar. Si no, el endpoint responderá 503 hasta que existan, sin otro efecto.

## Conexión en Commerce Manager (tras desplegar)

1. Comprueba el feed: `curl -u USUARIO:CONTRASEÑA -i https://kevphones.es/api/feeds/meta`. Debe dar 200, `text/csv` y una fila por unidad. Sin credenciales o con credenciales incorrectas debe dar 401; si da 503 `auth_config`, faltan las variables en Vercel.
2. Abre [Commerce Manager](https://business.facebook.com/commerce) → catálogo **KevPhones GC · Stock** → **Catálogo** → **Fuentes de datos** → **Añadir artículos** → **Fuente de datos (subida masiva)**.
3. Elige **Subidas programadas** e introduce la URL `https://kevphones.es/api/feeds/meta`. En los campos de inicio de sesión del feed, pon `META_FEED_USERNAME` y `META_FEED_PASSWORD`.
4. Frecuencia: **cada hora**, el mínimo que admite Meta. Modo: **Reemplazar** (*Replace*), que es el predeterminado. No uses solo *Update*, porque no borra artículos.
5. Moneda predeterminada: **EUR**.
6. Sube y revisa **Fuentes de datos → Historial de subidas**. Es normal ver avisos sobre campos opcionales (GTIN, etc.).
7. Si el catálogo tenía productos creados a mano, elimínalos. Meta desaconseja mezclar un feed con cambios manuales o por API sobre los mismos artículos.
8. En **WhatsApp Manager → Catálogo**, confirma que «KevPhones GC · Stock» sigue conectado y visible.

### Comprobaciones tras conectar

- **Publicación nueva:** aparece en una hora como máximo (o al momento con «Actualizar ahora»).
- **Cambio de precio, y poner o quitar un descuento:** cambia `price` en el mismo producto.
- **Venta:** el producto pasa a «Agotado» y WhatsApp deja de ofrecerlo como disponible.
- **En la primera prueba, quita el descuento de una unidad** y confirma en Commerce Manager que el precio vuelve al normal (comportamiento verificado solo en local).

## Operación

- **Fallos:** cada 503 aparece en los logs de Vercel como `[Meta feed] …`, junto con la etapa o el motivo, y en Commerce Manager como error de subida. Mientras dura, Meta no recibe archivo nuevo.
- **Unidad eliminada que era la última:** bórrala a mano en Commerce Manager → Catálogo → Artículos.
- **Forzar una actualización:** Fuentes de datos → la fuente → **Actualizar ahora**.

## Despliegue

1. Revisar e integrar la rama `aaos/kevphones-integracion-automati-20261213` en `main` (requiere aprobación).
2. En Vercel → Settings → Environment Variables (Production), crear `META_FEED_USERNAME` y `META_FEED_PASSWORD`, y confirmar que existe `SUPABASE_SERVICE_ROLE_KEY`.
3. Desplegar `main` en producción.
4. Smoke test: hacer `curl` con y sin credenciales, abrir `https://kevphones.es/stock?producto=<id real>` y revisar `/stock`, `/stock/iphone` y la portada.
5. Conectar la fuente de datos en Commerce Manager (sección anterior).

No requiere migraciones de base de datos ni dependencias nuevas.

## Plan de reversión

Según el punto en el que esté el despliegue:

1. **Antes de conectar Meta:** basta con revertir el despliegue en Vercel (*Instant Rollback* al despliegue anterior). El endpoint deja de existir y nada más depende de él.
2. **Con Meta conectado, para detener la sincronización sin tocar el catálogo:** en Commerce Manager → Fuentes de datos → la fuente → **pausar** la programación o borrar la fuente de datos. Comprueba antes si borrar la fuente borra sus artículos, porque eso no está verificado.
3. **Para revertir el código:** `git revert <commit>` en `main` y desplegar. **Antes, pausa la fuente programada en Meta.** Con el endpoint eliminado, Meta recibiría 404, y su comportamiento ante fetches fallidos no está documentado.
4. **Si se publicaron datos incorrectos:** pausa la fuente y corrige o borra los artículos en Commerce Manager. Después, corrige y vuelve a desplegar.

Revertir no toca la base de datos, porque esta integración solo lee.

## Pruebas

```bash
npm test
```

Ejecuta `tests/meta-feed.test.mjs` con el runner nativo de Node (necesita Node ≥ 22.18 o ≥ 23.6 por la eliminación de tipos de TypeScript; probado con Node 26).
