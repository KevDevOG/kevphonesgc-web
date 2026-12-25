# Notificaciones push del panel

Avisan en el iPhone o el ordenador del administrador cuando entra una solicitud de venta o una búsqueda de dispositivo. Los correos de Resend se envían aparte y no dependen de ellas.

## Puesta en marcha

1. Aplicar la migración `073_admin_push_notifications.sql`.
2. Crear en Vercel la variable `VAPID_PRIVATE_KEY`, solo en producción y marcada como «Sensitive». La clave pública se calcula a partir de ella: no hace falta otra variable.
3. Desplegar. Las variables nuevas solo valen para los despliegues posteriores.

Este comando genera la clave y la copia al portapapeles sin mostrarla:

```bash
npx web-push generate-vapid-keys --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).privateKey' | tr -d '\n' | pbcopy
```

Si se cambia la clave, hay que desactivar y volver a activar cada dispositivo. Sin la clave o sin la migración no hay avisos push, pero las solicitudes, las búsquedas y los correos funcionan igual.

## Instalación en el iPhone (iOS 16.4 o posterior)

1. Si ya hay un icono antiguo de KevPhones Admin, quitarlo.
2. En Safari, abrir `https://kevphones.es/admin` e iniciar sesión.
3. Compartir → «Añadir a pantalla de inicio». Si aparece «Abrir como app web», dejarlo activado.
4. Abrir el panel desde el icono nuevo e iniciar sesión si lo pide.
5. Configuración → «Notificaciones en este dispositivo» → «Activar notificaciones» → «Permitir».
6. «Enviar notificación de prueba».

Solo el panel (`/admin`) ofrece el manifiesto de la app; la web pública no tiene ninguno.

## Cómo funciona

- `src/lib/notifications/admin-push.ts` envía después de responder al cliente. Un fallo solo queda en los registros, sin direcciones ni claves.
- `claim_admin_push` decide en la base de datos: un aviso por registro y, por cada tipo, cinco en 10 minutos, después un resumen y silencio hasta que baje el ritmo.
- El mensaje es siempre genérico. No debe incluir nombres, teléfonos, notas ni textos escritos por clientes: se ve en la pantalla bloqueada.
- Solo se aceptan direcciones HTTPS de Apple, Google, Mozilla y Microsoft (`push-subscription.ts`).
- Un dispositivo que el servicio da por caducado (404 o 410) se borra solo. Desde el panel se puede quitar cualquiera.
- `public/panel-sw.js` no intercepta peticiones ni usa la caché. Tiene que seguir así: el panel muestra datos privados. Está fuera de `/admin`, igual que `panel.webmanifest`, porque el proxy redirige al login lo que empieza por `/admin`.
