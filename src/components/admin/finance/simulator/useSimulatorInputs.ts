'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { DEFAULT_SCENARIO, DEFAULT_SETTINGS, restoreScenario, restoreSettings, type Scenario, type SimulatorSettings } from '@/lib/finance/simulator'

// The settings are only suppositions, so they stay in this browser and never reach the database.
const KEY = 'kevphones-admin:tax-simulator'
const listeners = new Set<() => void>()
/** Keeps the values during the visit when the browser does not allow saving them. */
let unsaved: string | null = null

function read(): string | null {
  try {
    return localStorage.getItem(KEY) ?? unsaved
  } catch {
    return unsaved
  }
}

function write(value: string | null) {
  unsaved = value
  try {
    if (value === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, value)
  } catch {
    // Private browsing or storage full: `unsaved` keeps them
  }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

function parse(saved: string | null): { settings: SimulatorSettings; scenario: Scenario } {
  let values: { settings?: unknown; scenario?: unknown } | null = null
  try {
    values = saved === null ? null : JSON.parse(saved)
  } catch {
    // Not readable: the default values
  }
  return { settings: restoreSettings(values?.settings), scenario: restoreScenario(values?.scenario) }
}

const update = (changes: { settings?: Partial<SimulatorSettings>; scenario?: Partial<Scenario> }) => {
  const { settings, scenario } = parse(read())
  write(JSON.stringify({ settings: { ...settings, ...changes.settings }, scenario: { ...scenario, ...changes.scenario } }))
}
export const changeSettings = (settings: Partial<SimulatorSettings>) => update({ settings })
export const changeScenario = (scenario: Partial<Scenario>) => update({ scenario })
export const resetSettings = () => update({ settings: DEFAULT_SETTINGS })
export const resetScenario = () => update({ scenario: DEFAULT_SCENARIO })

export function useSimulatorInputs() {
  const saved = useSyncExternalStore(subscribe, read, () => null)
  return useMemo(() => parse(saved), [saved])
}
