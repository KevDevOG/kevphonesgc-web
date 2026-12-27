'use client'

import { useState } from 'react'
import { formatEuros, formatPercentage, getTone } from '@/lib/finance/format'
import { calculateDevice, compareSellers, SCENARIO_LIMITS, SETTING_LIMITS, type SellerType, type SimulatorSettings } from '@/lib/finance/simulator'
import { SellerComparison } from './SellerComparison'
import { SettingsLine } from './SettingsForm'
import { Figures, formatNumber, Notice, NumberField, Section, Statement } from './ui'
import { changeSettings } from './useSimulatorInputs'
import { getWarrantyFigures, getWarrantyLines, WarrantyNote } from './Warranty'

const SELLERS: { id: SellerType; label: string }[] = [
  { id: 'private', label: 'Particular' }, { id: 'professional', label: 'Profesional' }, { id: 'unknown', label: 'No lo sé' }
]

export function CalculatorTab({ settings, onSettings }: { settings: SimulatorSettings; onSettings: () => void }) {
  const [purchasePrice, setPurchasePrice] = useState(500)
  const [salePrice, setSalePrice] = useState(650)
  const [seller, setSeller] = useState<SellerType>('private')
  const [taxBase, setTaxBase] = useState<number | null>(null)
  const device = calculateDevice({ purchasePrice, salePrice, seller, taxBase }, settings)
  const { individual, professional, equivalentPrice } = compareSellers({ purchasePrice, salePrice, taxBase }, settings)
  const formatMaxPrice = (price: number | null) => price === null ? 'No se alcanza' : formatEuros(price)
  const target = formatEuros(settings.targetMargin)

  return (
    <>
      <Section title="Datos del dispositivo" context="No se guarda ni se añade al stock.">
        <div className="admin-simulator__fields">
          <NumberField label="Precio de compra" unit="€" value={purchasePrice} limits={SCENARIO_LIMITS.purchasePrice} onChange={setPurchasePrice} />
          <NumberField label="Precio de venta estimado" unit="€" value={salePrice} limits={SCENARIO_LIMITS.salePrice} onChange={setSalePrice} />
          <NumberField label="Margen deseado después del ITP" unit="€" value={settings.targetMargin} limits={SETTING_LIMITS.targetMargin} onChange={targetMargin => changeSettings({ targetMargin })} />
        </div>
        <fieldset className="admin-simulator__fieldset">
          <legend>Tipo de vendedor</legend>
          <div className="admin-simulator__options">
            {SELLERS.map(item => <button key={item.id} type="button" aria-pressed={item.id === seller} onClick={() => setSeller(item.id)}>{item.label}</button>)}
          </div>
          <p className="admin-simulator__context">
            {seller === 'private' ? 'La compra paga ITP.'
              : seller === 'professional' ? 'Con factura de un profesional, la compra no paga ITP. La factura puede llevar IGIC, que aquí no se calcula.'
              : `No se da por exenta: se aplica tu hipótesis del ${formatNumber(settings.privateShare)} % de compras a particulares.`}
          </p>
        </fieldset>
        <fieldset className="admin-simulator__fieldset">
          <legend>Base fiscal del ITP</legend>
          <div className="admin-simulator__options">
            <button type="button" aria-pressed={taxBase === null} onClick={() => setTaxBase(null)}>
              {settings.itpBase === 100 ? 'El precio de compra' : `El ${formatNumber(settings.itpBase)} % del precio`}
            </button>
            <button type="button" aria-pressed={taxBase !== null} onClick={() => setTaxBase(taxBase ?? purchasePrice)}>Otro importe</button>
          </div>
          {taxBase === null && <p className="admin-simulator__context">Elige «Otro importe» si el valor de mercado no coincide con lo que pagas.</p>}
        </fieldset>
        {taxBase !== null && <div className="admin-simulator__fields">
          <NumberField label="Importe de la base fiscal" unit="€" value={taxBase} limits={SCENARIO_LIMITS.salePrice} onChange={setTaxBase}
            hint={seller === 'professional' ? 'No cambia nada en esta compra: a un profesional no se paga ITP.'
              : taxBase < purchasePrice ? 'Es menor que el precio de compra. Lo habitual es que la base no baje del precio pagado.'
              : 'El ITP se calcula sobre este importe. El margen, sobre lo que pagas.'} />
        </div>}
      </Section>

      <Section title="Resultado">
        {device.reachesTarget
          ? <Notice tone="good" title={`Deja al menos los ${target} que buscas`}>Quedan {formatEuros(device.marginAfterItp)} después del ITP.</Notice>
          : <Notice tone="warning" title={`No llega a los ${target} que buscas`}>
              {device.maxPurchasePrice === null ? `Con esa venta no hay precio de compra que lo consiga. Habría que vender por ${formatEuros(device.minSalePrice)}.`
                : `Compra por ${formatEuros(device.maxPurchasePrice)} como máximo, o vende por ${formatEuros(device.minSalePrice)} como mínimo.`}
            </Notice>}
        <Figures items={[
          { label: 'Beneficio neto estimado', value: formatEuros(device.netProfit), tone: getTone(device.netProfit), context: 'Antes de gastos y cuotas del mes', primary: true },
          ...getWarrantyFigures(device),
          { label: 'Precio máximo de compra', value: formatMaxPrice(device.maxPurchasePrice), context: `Vendiendo a ${formatEuros(salePrice)}` },
          { label: 'Precio mínimo de venta', value: formatEuros(device.minSalePrice), context: `Comprando a ${formatEuros(purchasePrice)}` }
        ]} />
        <SettingsLine settings={settings} onSettings={onSettings} />
        <Statement lines={[
          { label: 'Margen bruto', amount: device.grossMargin, detail: 'Venta menos compra', total: true },
          { label: 'ITP estimado', amount: -device.itp, detail: device.share === 0 ? 'No se aplica' : `${formatPercentage(settings.itpRate)} de ${formatEuros(device.base)}${device.share < 100 ? `, al ${formatNumber(device.share)} %` : ''}` },
          { label: 'Margen después del ITP', amount: device.marginAfterItp, total: true },
          { label: 'Reserva orientativa de IRPF', amount: -device.irpf, detail: device.marginAfterItp > 0 ? `${formatPercentage(settings.irpfRate)} del margen. No es una liquidación` : 'Sin margen no hay reserva' },
          ...getWarrantyLines(device, 1, settings)
        ]} />
        <WarrantyNote warranty={device} settings={settings} />
      </Section>

      <Section title="¿Comprar a un particular o a un profesional?" context="El mismo dispositivo, al mismo precio de compra y de venta.">
        <Notice tone="info" title={`${formatEuros(purchasePrice)} a un particular cuestan como ${formatEuros(equivalentPrice)} a un profesional`}>
          Por debajo de ese precio sale mejor el profesional; por encima, el particular.
        </Notice>
        <SellerComparison caption="Resultado de este dispositivo según quién lo venda" rows={[
          { label: 'ITP estimado', individual: formatEuros(individual.itp), professional: formatEuros(professional.itp) },
          { label: 'Margen después del ITP', individual: formatEuros(individual.marginAfterItp), professional: formatEuros(professional.marginAfterItp) },
          { label: 'Beneficio neto estimado', individual: formatEuros(individual.netProfit), professional: formatEuros(professional.netProfit), total: true },
          { label: 'Disponible tras la reserva', individual: formatEuros(individual.available), professional: formatEuros(professional.available), total: true },
          { label: 'Precio máximo de compra', individual: formatMaxPrice(individual.maxPurchasePrice), professional: formatMaxPrice(professional.maxPurchasePrice) },
          { label: 'Precio mínimo de venta', individual: formatEuros(individual.minSalePrice), professional: formatEuros(professional.minSalePrice) }
        ]} />
      </Section>
    </>
  )
}
