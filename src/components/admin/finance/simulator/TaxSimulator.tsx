'use client'

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Ledger } from '@/lib/finance/simulator'
import { CalculatorTab } from './CalculatorTab'
import { ForecastTab } from './ForecastTab'
import { HistoryTab } from './HistoryTab'
import { SummaryTab } from './SummaryTab'
import { SIMULATOR_TABS, type SimulatorTab } from './tabs'
import { useSimulatorInputs } from './useSimulatorInputs'

export function TaxSimulator({ ledger, today, initialTab }: { ledger: Ledger; today: string; initialTab: SimulatorTab }) {
  const [tab, setTab] = useState(initialTab)
  const { settings, scenario } = useSimulatorInputs()
  const tabs = useRef<HTMLDivElement>(null)

  const select = (next: SimulatorTab) => {
    setTab(next)
    // Reloading keeps the tab, without asking the server for the data again
    window.history.replaceState(null, '', `?vista=${next}`)
  }
  const handleKey = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const index = (SIMULATOR_TABS.findIndex(item => item.id === tab) + step + SIMULATOR_TABS.length) % SIMULATOR_TABS.length
    select(SIMULATOR_TABS[index].id)
    tabs.current?.querySelectorAll('button')[index].focus()
  }

  const goToSettings = () => {
    select('resumen')
    requestAnimationFrame(() => document.getElementById('simulator-settings')?.scrollIntoView({ block: 'start' }))
  }

  const content: Record<SimulatorTab, ReactNode> = {
    resumen: <SummaryTab ledger={ledger} settings={settings} scenario={scenario} today={today} />,
    historico: <HistoryTab ledger={ledger} settings={settings} today={today} onSettings={goToSettings} />,
    prevision: <ForecastTab ledger={ledger} settings={settings} scenario={scenario} today={today} onSettings={goToSettings} />,
    calculadora: <CalculatorTab settings={settings} onSettings={goToSettings} />
  }

  return (
    <>
      <p className="admin-simulator__disclaimer" role="note">
        <span aria-hidden="true" className="material-symbols-outlined">info</span>
        Cálculos hipotéticos y orientativos: no modifican tus obligaciones fiscales reales.
      </p>
      <div ref={tabs} role="tablist" aria-label="Apartados del simulador" className="admin-simulator__tabs" onKeyDown={handleKey}>
        {SIMULATOR_TABS.map(item => (
          <button key={item.id} type="button" role="tab" id={`simulator-tab-${item.id}`} aria-controls={`simulator-panel-${item.id}`}
            aria-selected={item.id === tab} tabIndex={item.id === tab ? 0 : -1} onClick={() => select(item.id)}>{item.label}</button>
        ))}
      </div>
      {/* All of them stay mounted, so changing tab does not lose the period nor the device typed */}
      {SIMULATOR_TABS.map(item => (
        <div key={item.id} role="tabpanel" id={`simulator-panel-${item.id}`} aria-labelledby={`simulator-tab-${item.id}`}
          hidden={item.id !== tab} className="admin-simulator__panel">{content[item.id]}</div>
      ))}
    </>
  )
}
