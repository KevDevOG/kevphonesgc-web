import 'server-only'

import { after } from 'next/server'

const RESEND_URL = 'https://api.resend.com/emails'
const ATTEMPT_TIMEOUT_MS = 8000
const RETRY_DELAY_MS = 1000
const MAX_ATTEMPTS = 2

export type AdminEmail = {
  subject: string
  title: string
  fields: Array<{ label: string; value: string }>
  /** Button to the section of the admin panel. The path starts with "/admin". */
  action: { label: string; path: string }
  /** One key per saved record: Resend sends a repeated key only once (it remembers it for 24 hours). */
  idempotencyKey: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderText({ title, fields, action }: AdminEmail, url: string): string {
  const lines = fields.map(({ label, value }) => `${label}: ${value}`)
  return `${title}\n\n${lines.join('\n')}\n\n${action.label}: ${url}`
}

function renderHtml({ title, fields, action }: AdminEmail, url: string): string {
  const fieldsHtml = fields.map(({ label, value }) => `
            <div class="field">
              <div class="label">${escapeHtml(label)}</div>
              <div class="value">${escapeHtml(value)}</div>
            </div>
`).join('')

  return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; }
            .container { background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 24px; }
            h1 { font-size: 20px; font-weight: 600; margin-top: 0; margin-bottom: 20px; color: #111827; border-bottom: 1px solid #e5e7eb; padding-bottom: 12px; }
            .field { margin-bottom: 16px; }
            .label { font-size: 13px; font-weight: 600; color: #6b7280; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
            .value { font-size: 16px; font-weight: 500; color: #111827; }
            .cta-container { margin-top: 32px; text-align: center; }
            .cta-button { display: inline-block; background-color: #7a32d4; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 24px; border-radius: 6px; font-size: 15px; }
          </style>
        </head>
        <body>
          <div class="container">
            <h1>${escapeHtml(title)}</h1>
            ${fieldsHtml}
            <div class="cta-container">
              <a href="${escapeHtml(url)}" class="cta-button">${escapeHtml(action.label)}</a>
            </div>
          </div>
        </body>
      </html>
    `
}

/** The name of the error only: its message can contain the address of the recipient. */
async function readErrorName(response: Response): Promise<string> {
  const body = await response.json().catch(() => null)
  return typeof body?.name === 'string' ? body.name : 'unknown'
}

/** Sends an internal email to the administrator. It never throws: a failure is only logged. */
export async function sendAdminEmail(email: AdminEmail): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  const to = process.env.SALE_REQUEST_NOTIFICATION_EMAIL
  const from = process.env.RESEND_FROM_EMAIL
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')

  if (!apiKey || !to || !from || !siteUrl) {
    console.error(`[admin-email] ${email.idempotencyKey}: missing environment variables, not sent.`)
    return
  }

  const url = `${siteUrl}${email.action.path}`
  const body = JSON.stringify({
    from,
    to: [to],
    subject: email.subject.replace(/\s+/g, ' ').trim(),
    text: renderText(email, url),
    html: renderHtml(email, url)
  })

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let failure: string
    try {
      const response = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': email.idempotencyKey
        },
        body,
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)
      })
      // 409: Resend already has this key from an earlier attempt
      if (response.ok || response.status === 409) return

      failure = `Resend error ${response.status} (${await readErrorName(response)})`
      if (response.status !== 429 && response.status < 500) attempt = MAX_ATTEMPTS
    } catch (err) {
      failure = err instanceof Error ? err.name : 'unknown error'
    }

    if (attempt >= MAX_ATTEMPTS) {
      console.error(`[admin-email] ${email.idempotencyKey}: not sent, ${failure}.`)
      return
    }
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
  }
}

/**
 * Runs a notification once the customer already has the answer, so that a slow or failed email
 * can neither delay nor undo a request that is saved.
 */
export function notifyAfterResponse(notify: () => Promise<void>): void {
  try {
    after(async () => {
      try {
        await notify()
      } catch (err) {
        console.error('[notifications] Unexpected error:', err)
      }
    })
  } catch (err) {
    console.error('[notifications] Could not schedule the notification:', err)
  }
}
