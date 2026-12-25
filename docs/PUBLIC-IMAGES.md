# Fotos públicas: privacidad y peso

Los buckets `device-images` y `model-images` son públicos: cualquiera puede descargar el archivo original. Las fotos de un iPhone llevan la ubicación GPS, la fecha y los datos del teléfono, así que **un archivo sin procesar nunca debe llegar a ellos**.

## Subidas nuevas

1. El formulario envía la foto a `POST /api/admin/images` (`src/lib/images/upload-public-images.ts`). El navegador solo la convierte antes si es HEIC (Safari sabe leerlo; el servidor no) o si pasa de 4 MB, el límite de Vercel.
2. El servidor crea un archivo nuevo en memoria (`src/lib/images/process-public-image.ts`): orientación corregida, sRGB, sin metadatos. JPEG de calidad 85 y 2.000 px; si hay transparencia, PNG de 1.200 px. Nunca amplía ni recorta.
3. Las fotos se procesan de una en una en cada instancia del servidor, que en Vercel Hobby tiene 2 GB para todas las peticiones. Se rechazan las de más de 50 megapíxeles.
4. `findExtraData` (`src/lib/images/image-metadata.ts`) comprueba el resultado con una lista de lo permitido. Si algo falla, no se guarda nada.
5. Al guardar el dispositivo o la imagen de catálogo, `checkNewImages` vuelve a leer los archivos nuevos. Si uno llegó por otra vía (una pestaña antigua), lo borra y rechaza el cambio.

La migración `072_public_images_server_only.sql` quita además al navegador el permiso para escribir en los dos buckets: solo el servidor puede subir, reemplazar, copiar o mover archivos. Una vía nueva de subida tiene que usar `uploadPublicImages`, no `supabase.storage`.

## Fotos que ya estaban publicadas

`scripts/sanitize-public-images.mjs` las sustituye por versiones limpias **con una ruta nueva**, para que ninguna caché siga sirviendo la antigua. No muestra nunca coordenadas, valores ni direcciones.

Necesita Node 24 y dos variables en la terminal, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. La clave no se escribe en ningún archivo ni se pega en un chat.

```bash
node --no-warnings scripts/sanitize-public-images.mjs
```

Sin `--step` es una **simulación**: solo lee, y bloquea cualquier petición que pudiera escribir. Los pasos reales piden además `--work-dir=<carpeta privada fuera del proyecto>` y `--confirm=<referencia del proyecto>`:

| Paso | Qué hace | Qué cambia en la web |
|---|---|---|
| `--step=copy` | Guarda cada original en la carpeta privada, crea la versión limpia, la sube a una ruta nueva y la compara | Nada |
| `--step=switch` | Cambia cada referencia. Conserva la fila, el orden y el resto de datos | Se ven las fotos nuevas |
| `--step=retire` | Borra los originales y comprueba que sus direcciones ya no responden | Nada |
| `--step=rollback` | Vuelve a las rutas originales | Se ven las fotos anteriores |

- **Repetible:** el progreso está en `state.json`, dentro de la carpeta privada. Si un paso se corta, se repite el mismo comando y solo hace lo que falta.
- **`retire` no borra** un original que todavía se use, cuya versión nueva falte o cuya copia privada no coincida.
- **Archivos sin referencia:** se copian siempre; solo se borran con `--include-orphans`, y nunca si tienen menos de 24 horas.
- **Volver atrás después de `retire`** publica otra vez los originales con su ubicación, por eso exige `--republish-originals`.
- **Fotos del panel abiertas durante el cambio:** si se guarda una ficha que se abrió antes de `switch`, la base de datos la rechaza y pide recargar.
- **La carpeta privada contiene ubicaciones.** No debe estar en una carpeta sincronizada ni compartida.

## Orden de la primera publicación

La versión que está en producción sigue sirviendo el catálogo durante todo el proceso. Lo único que no funciona, desde el paso 1 hasta el 7, es añadir fotos desde el panel: el formulario muestra un error y no guarda nada.

1. Aplicar la migración 072. Desde aquí no puede entrar ninguna foto sin limpiar.
2. Simulación. Debe dar las mismas cifras que la anterior, sin errores.
3. `--step=copy`. Guardar una segunda copia de la carpeta privada antes de seguir.
4. `--step=switch`. Revisar el catálogo, varias fichas, el panel y el feed de Meta.
5. Esperar al menos una hora, para que caduquen las páginas y cachés con direcciones antiguas, y a que Meta lea el feed con las nuevas.
6. `--step=retire`. Después, y solo si se ha autorizado, `--step=retire --include-orphans`. Otra simulación debe terminar con 0 archivos con metadatos.
7. Publicar la aplicación y subir una foto real desde el iPhone.

Para volver atrás:

- **Antes del paso 6:** `--step=rollback`.
- **La aplicación, después del paso 7:** se puede volver a la versión anterior; las fotos ya limpias funcionan igual, pero no se podrán añadir nuevas.
- **La migración:** el SQL que restaura los permisos está en su cabecera. Con la versión anterior vuelve a permitir que se publiquen fotos con su ubicación.
