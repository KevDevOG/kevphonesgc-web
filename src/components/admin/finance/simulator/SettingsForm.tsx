'use client'

import { formatEuros, formatPercentage } from '@/lib/finance/format'
import { DEFAULT_SETTINGS, SETTING_LIMITS, type SimulatorSettings } from '@/lib/finance/simulator'
import { ExternalLink, formatNumber, NumberField } from './ui'
import { changeSettings, resetSettings } from './useSimulatorInputs'

type Field = { key: keyof typeof SETTING_LIMITS; label: string; unit: string; hint?: string }
const FIELDS: Field[] = [
  { key: 'itpRate', label: 'ITP', unit: '%', hint: 'Tipo que se aplica a las compras a particulares.' },
  { key: 'itpBase', label: 'Base imponible del ITP', unit: '% del precio', hint: '100 % es el precio de compra. Súbelo si el valor de mercado es mayor.' },
  { key: 'privateShare', label: 'Compras a particulares', unit: '%', hint: 'Hipótesis para las compras sin información del vendedor. 0 % las trataría como exentas.' },
  { key: 'irpfRate', label: 'Reserva para IRPF', unit: '%', hint: 'Orientativa, sobre el beneficio después de gastos, ITP y cuotas. No es una liquidación.' },
  { key: 'selfEmployedFee', label: 'Cuota de autónomo', unit: '€/mes' },
  { key: 'advisoryFee', label: 'Gestoría', unit: '€/mes' },
  { key: 'targetMargin', label: 'Margen objetivo por dispositivo', unit: '€', hint: 'Después del ITP. Lo usa la calculadora.' }
]

const GOAL_FIELDS: Field[] = [
  { key: 'monthlyGoal', label: 'Objetivo de beneficio neto', unit: '€/mes', hint: 'Lo que gana el negocio, antes de apartar la reserva para garantías.' },
  { key: 'availableGoal', label: 'Objetivo de dinero disponible', unit: '€/mes', hint: 'Lo que te queda después de apartar la reserva.' }
]
const RESERVE_FIELDS: Field[] = [
  { key: 'warrantyReserve', label: 'Reserva para garantías', unit: '€/vendido', hint: 'Se aparta por cada dispositivo vendido. No baja el beneficio neto.' }
]
const INCIDENT_FIELDS: Field[] = [
  { key: 'repairRate', label: 'Dispositivos con avería', unit: '%', hint: 'De los vendidos, los que reparas en garantía.' },
  { key: 'repairCost', label: 'Coste medio de una avería', unit: '€' },
  { key: 'returnRate', label: 'Dispositivos devueltos', unit: '%', hint: 'Se supone que los vuelves a vender más baratos.' },
  { key: 'returnDepreciation', label: 'Valor que pierde un devuelto', unit: '% del precio', hint: 'Lo que baja su precio al venderlo otra vez.' }
]

const Fields = ({ fields, settings }: { fields: Field[]; settings: SimulatorSettings }) => (
  <div className="admin-simulator__fields">
    {fields.map(({ key, ...field }) => (
      <NumberField key={key} {...field} value={settings[key]} limits={SETTING_LIMITS[key]} onChange={value => changeSettings({ [key]: value })} />
    ))}
  </div>
)

export function SettingsForm({ settings }: { settings: SimulatorSettings }) {
  const changed = (Object.keys(DEFAULT_SETTINGS) as (keyof SimulatorSettings)[]).some(key => settings[key] !== DEFAULT_SETTINGS[key])
  return (
    <>
      <Fields fields={FIELDS} settings={settings} />
      <ul className="admin-simulator__notes">
        <li>
          <strong>De dónde sale el {formatPercentage(DEFAULT_SETTINGS.itpRate)} de ITP:</strong> es el tipo general para bienes muebles en Canarias, según el artículo 31.1.d del Decreto Legislativo 1/2009, modificado por la Ley 9/2025.
          {' '}<ExternalLink href="https://www.boe.es/buscar/act.php?id=BOC-j-2009-90008#a31">Ver la norma en el BOE</ExternalLink>
        </li>
        <li>
          Comprobado en diciembre de 2026. Puedes cambiarlo si varía: solo afecta a esta simulación.
          {settings.itpRate !== DEFAULT_SETTINGS.itpRate && ` Ahora simulas con el ${formatPercentage(settings.itpRate)}, distinto del tipo general.`}
        </li>
      </ul>
      <h4 className="admin-simulator__subtitle">Objetivos mensuales</h4>
      <Fields fields={GOAL_FIELDS} settings={settings} />
      <h4 className="admin-simulator__subtitle">Garantías, averías y devoluciones</h4>
      <Fields fields={RESERVE_FIELDS} settings={settings} />
      <label className="admin-simulator__check">
        <input type="checkbox" checked={settings.simulateIncidents} onChange={event => changeSettings({ simulateIncidents: event.target.checked })} />
        <span>Simular averías y devoluciones</span>
      </label>
      {settings.simulateIncidents && <>
        <Fields fields={INCIDENT_FIELDS} settings={settings} />
        <p className="admin-simulator__context">
          Los porcentajes iniciales son un ejemplo: cámbialos por lo que te ocurre. La reserva paga primero estos costes, así que solo te quita dinero lo que la supere. Por prudencia, no rebajan la reserva de IRPF.
        </p>
      </>}
      <div className="admin-simulator__actions">
        <button type="button" disabled={!changed} onClick={resetSettings}>Restablecer valores</button>
        <p className="admin-simulator__context">Se guarda solo en este navegador. No cambia ningún dato del negocio.</p>
      </div>
    </>
  )
}

/** The suppositions behind the figures of a tab, and the way to change them. */
export function SettingsLine({ settings, onSettings }: { settings: SimulatorSettings; onSettings: () => void }) {
  return (
    <p className="admin-simulator__settings-line">
      <span>
        Hipótesis: ITP {formatPercentage(settings.itpRate)}{settings.itpBase !== 100 && ` sobre el ${formatNumber(settings.itpBase)} % del precio`}
        {' · '}IRPF {formatPercentage(settings.irpfRate)} · Autónomo {formatEuros(settings.selfEmployedFee)} · Gestoría {formatEuros(settings.advisoryFee)}
        {' · '}Garantía {formatEuros(settings.warrantyReserve)} por dispositivo{settings.simulateIncidents && ' · Con averías y devoluciones'}
      </span>
      <button type="button" onClick={onSettings}>Cambiar</button>
    </p>
  )
}
