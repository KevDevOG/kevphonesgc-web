'use client'

import { trackWhatsappClick, type QuoteWhatsappSource } from '@/lib/analytics/events'

type Props = {
  href: string
  source: QuoteWhatsappSource
}

export default function QuoteWhatsAppLink({ href, source }: Props) {
  return (
    <>
      <a
        href={href}
        onClick={() => trackWhatsappClick(source)}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby="quote-whatsapp-note"
        className="kevphones-quote__whatsapp"
      >
        Continuar por WhatsApp
      </a>
      <p id="quote-whatsapp-note" className="kevphones-quote__whatsapp-note">
        Se abrirá WhatsApp con un mensaje preparado. Podrás editarlo y no se enviará nada hasta que tú lo decidas.
      </p>
    </>
  )
}
