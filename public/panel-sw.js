// Service worker of the admin panel. It only shows notifications and opens their section.
// It has no "fetch" event and never uses the cache: no page or data of the panel is stored.

const HOME = '/admin'

/** Only sections of the panel, whatever the message says. */
function getPanelUrl(path) {
  try {
    const url = new URL(path, self.location.origin)
    const isPanel = url.origin === self.location.origin && (url.pathname === HOME || url.pathname.startsWith(`${HOME}/`))
    return isPanel ? url.href : new URL(HOME, self.location.origin).href
  } catch {
    return new URL(HOME, self.location.origin).href
  }
}

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('push', event => {
  let message = {}
  try {
    message = event.data?.json() ?? {}
  } catch {
    // Something always has to be shown: Safari withdraws the permission after silent messages
  }

  event.waitUntil(self.registration.showNotification(message.title || 'KevPhones Admin', {
    body: message.body || 'Hay novedades en el panel.',
    icon: '/icon-192.png',
    // The same notification received twice replaces itself
    tag: message.tag || 'panel',
    data: { path: message.path || HOME },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = getPanelUrl(event.notification.data?.path)

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // A window that is already in that section. Never move another one: it could have unsaved changes.
    const open = windows.find(client => client.url === url)
    if (open) return open.focus()
    return self.clients.openWindow(url)
  })())
})
