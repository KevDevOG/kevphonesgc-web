export const SIMULATOR_TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'historico', label: 'Histórico' },
  { id: 'prevision', label: 'Previsión' },
  { id: 'calculadora', label: 'Calculadora' }
] as const
export type SimulatorTab = typeof SIMULATOR_TABS[number]['id']

export const getSimulatorTab = (value: unknown): SimulatorTab => SIMULATOR_TABS.find(tab => tab.id === value)?.id ?? 'resumen'
