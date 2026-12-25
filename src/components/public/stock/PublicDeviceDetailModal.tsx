'use client'

import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { PublicStockItem } from '@/lib/catalog/public-device'
import { PublicDeviceActions, PublicDeviceDetail } from './PublicDeviceDetail'

interface PublicDeviceDetailModalProps {
  device: PublicStockItem
  onClose: () => void
  whatsappPhone: string | null
  contactEnabled: boolean
}

export function PublicDeviceDetailModal({ device, onClose, whatsappPhone, contactEnabled }: PublicDeviceDetailModalProps) {
  const [mounted, setMounted] = useState(false)

  // Safe History & Mount Logic
  const modalOpenRef = useRef(false)
  const previousOverflowRef = useRef<string>('')
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setMounted(true)
    
    if (!modalOpenRef.current) {
      window.history.pushState({ deviceModal: true }, '')
      modalOpenRef.current = true
    }
    
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    previousOverflowRef.current = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    
    return () => {
      document.body.style.overflow = previousOverflowRef.current
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    if (mounted) closeButtonRef.current?.focus({ preventScroll: true })
  }, [mounted])

  const safeClose = () => {
    if (modalOpenRef.current) {
      modalOpenRef.current = false
      if (window.history.state?.deviceModal) {
        window.history.back()
      }
    }
    onClose()
  }

  useEffect(() => {
    const handlePopState = () => {
      if (modalOpenRef.current) {
        modalOpenRef.current = false
        onClose()
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalOpenRef.current) {
        safeClose()
      }
      if (e.key === 'Tab' && modalOpenRef.current && panelRef.current) {
        const controls = Array.from(panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], summary, [tabindex="0"]'
        )).filter(element => element.getClientRects().length > 0)
        const first = controls[0]
        const last = controls[controls.length - 1]
        if (first && (e.shiftKey && document.activeElement === first)) {
          e.preventDefault()
          last.focus()
        } else if (first && ((!e.shiftKey && document.activeElement === last) || !panelRef.current.contains(document.activeElement))) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    
    window.addEventListener('popstate', handlePopState)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('popstate', handlePopState)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  if (!mounted) return null

  return createPortal(
    <div className="kevphones-device-detail" onClick={safeClose}>
      <div
        ref={panelRef}
        className="kevphones-device-detail__panel"
        onClick={event => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <header className="kevphones-device-detail__header">
          <button ref={closeButtonRef} type="button" onClick={safeClose} aria-label="Cerrar ficha y volver al catálogo">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path strokeLinecap="round" strokeLinejoin="round" d="m14 6-6 6 6 6M8 12h12" />
            </svg>
            Volver
          </button>
          <span>KevPhonesGC</span>
        </header>

        <div className="kevphones-device-detail__body">
          <PublicDeviceDetail
            device={device}
            variant="modal"
            titleId="modal-title"
            onTradeIn={() => {
              document.body.style.overflow = previousOverflowRef.current
            }}
          />
        </div>

        <PublicDeviceActions device={device} whatsappPhone={whatsappPhone} contactEnabled={contactEnabled} />
      </div>
    </div>,
    document.body
  )
}
