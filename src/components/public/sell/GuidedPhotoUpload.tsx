'use client'

import React, { useState } from 'react'
import {
  getPhotoFileError,
  getPhotoMimeType,
  MAX_EXTRA_PHOTOS,
  PHOTO_INPUT_ACCEPT,
  SALE_PHOTO_LABELS,
  type SlotPhotoType
} from '@/lib/sale-requests/photos'

export interface SelectedPhoto {
  file: File
  previewUrl: string
}

export type SlotPhotos = Partial<Record<SlotPhotoType, SelectedPhoto>>

export interface GuidedPhotoUploadProps {
  requiredSlots: SlotPhotoType[]
  optionalSlots: SlotPhotoType[]
  slotPhotos: SlotPhotos
  extraPhotos: SelectedPhoto[]
  onSlotChange: (slot: SlotPhotoType, file: File | null) => void
  onExtraAdd: (file: File) => void
  onExtraRemove: (index: number) => void
  disabled?: boolean
}

const SLOT_HELP: Record<SlotPhotoType, string> = {
  front_off: 'Pantalla completa, apagada y sin funda.',
  front_on: 'Pantalla encendida y completamente visible.',
  back: 'Parte trasera completa y sin funda.',
  right_side: 'Muestra todo el lateral.',
  left_side: 'Muestra todo el lateral.',
  top: 'Muestra el borde superior.',
  bottom: 'Muestra conectores, altavoces y borde inferior.',
  box_front: 'La caja cerrada y completa.',
  box_back: 'Con los precintos visibles, si es posible.'
}

// Browsers cannot always draw HEIC files, so they show their name instead
const isHeic = (file: File) => ['image/heic', 'image/heif'].includes(getPhotoMimeType(file) ?? '')

function PhotoInput({ label, disabled, onFile }: { label: string; disabled?: boolean; onFile: (file: File) => void }) {
  return (
    <input
      type="file"
      aria-label={label}
      accept={PHOTO_INPUT_ACCEPT}
      className="sr-only"
      disabled={disabled}
      onChange={(e) => {
        const file = e.target.files?.[0]
        // Allows choosing the same file again after an error or after removing it
        e.target.value = ''
        if (file) onFile(file)
      }}
    />
  )
}

function PhotoPreview({ photo, label }: { photo: SelectedPhoto; label: string }) {
  if (!isHeic(photo.file)) {
    return <img src={photo.previewUrl} alt={label} className="w-full h-full object-contain" />
  }
  return (
    <div className="text-zinc-400 text-xs flex flex-col items-center">
      <svg aria-hidden="true" className="w-6 h-6 mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
      <span className="text-white font-medium mb-1">Foto seleccionada</span>
      <span className="truncate max-w-[150px]">{photo.file.name}</span>
    </div>
  )
}

export function GuidedPhotoUpload({
  requiredSlots,
  optionalSlots,
  slotPhotos,
  extraPhotos,
  onSlotChange,
  onExtraAdd,
  onExtraRemove,
  disabled
}: GuidedPhotoUploadProps) {
  // Shown next to the photo that caused it
  const [error, setError] = useState<{ place: SlotPhotoType | 'extra'; message: string } | null>(null)

  const optionalCount = optionalSlots.filter(slot => slotPhotos[slot]).length + extraPhotos.length
  const [startsOpen] = useState(optionalCount > 0)

  const handleFile = (place: SlotPhotoType | 'extra', file: File, onValid: (file: File) => void) => {
    const message = getPhotoFileError(file)
    setError(message ? { place, message } : null)
    if (!message) onValid(file)
  }

  const errorOf = (place: SlotPhotoType | 'extra') => error?.place === place && (
    <div role="alert" className="p-3 mb-3 bg-red-900/10 border border-red-500/20 text-red-400 text-sm rounded-[14px] font-medium">
      {error.message}
    </div>
  )

  const requiredCount = requiredSlots.filter(slot => slotPhotos[slot]).length
  const isComplete = requiredCount === requiredSlots.length

  const renderSlot = (slot: SlotPhotoType, required: boolean) => {
    const current = slotPhotos[slot]
    const label = SALE_PHOTO_LABELS[slot]
    const onFile = (file: File) => handleFile(slot, file, valid => onSlotChange(slot, valid))

    return (
      <div key={slot} data-photo-slot={slot} className={`bg-[#0B0B0E] border rounded-[20px] p-5 flex flex-col relative overflow-hidden transition-colors ${current ? 'border-purple-500/30' : 'border-[#1F1F24]'}`}>
        <div className="flex justify-between items-start mb-4">
          <div className="pr-2">
            <h3 className="font-medium text-white text-sm">{label}</h3>
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{SLOT_HELP[slot]}</p>
          </div>
          {current ? (
            <span className="text-[10px] uppercase tracking-wider font-semibold bg-emerald-500/20 text-emerald-400 px-2 py-1 rounded border border-emerald-500/20">Ok</span>
          ) : (
            <span className="text-[10px] uppercase tracking-wider font-semibold bg-[#1F1F24] text-zinc-400 px-2 py-1 rounded">{required ? 'Obligatoria' : 'Opcional'}</span>
          )}
        </div>

        <div className="mt-auto flex flex-col justify-end">
          {errorOf(slot)}
          {current ? (
            <div className="space-y-3">
              <div className="aspect-[4/3] bg-[#050506] rounded-xl overflow-hidden border border-[#1F1F24] flex items-center justify-center relative shadow-inner">
                <PhotoPreview photo={current} label={label} />
              </div>
              <div className="flex gap-2">
                <label className="block flex-1 text-center text-xs font-semibold py-2.5 rounded-lg bg-[#1F1F24] hover:bg-zinc-700 text-white cursor-pointer transition-colors">
                  Cambiar
                  <PhotoInput label={`Cambiar foto: ${label}`} disabled={disabled} onFile={onFile} />
                </label>
                {!required && (
                  <button
                    type="button"
                    aria-label={`Quitar foto: ${label}`}
                    onClick={() => onSlotChange(slot, null)}
                    disabled={disabled}
                    className="kevphones-sale-photos__remove"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>
          ) : (
            <label className="block w-full text-center text-sm py-8 border-2 border-dashed border-[#1F1F24] hover:border-purple-500/50 hover:bg-purple-500/5 rounded-xl text-purple-400 cursor-pointer transition-all">
              <svg aria-hidden="true" className="w-6 h-6 mx-auto mb-2 opacity-70" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <span className="font-medium text-xs">Añadir foto</span>
              <PhotoInput label={`Añadir foto: ${label}`} disabled={disabled} onFile={onFile} />
            </label>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="kevphones-sale-photos space-y-10">
      <div>
        <div className="kevphones-sale-photos__status" role="status">
          <div className="kevphones-sale-photos__count">
            {requiredCount} de {requiredSlots.length} fotos obligatorias
          </div>
          {isComplete && (
            <div className="text-sm text-emerald-400 flex items-center gap-1.5 font-medium animate-in fade-in">
              <svg aria-hidden="true" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              Completado
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {requiredSlots.map(slot => renderSlot(slot, true))}
        </div>
      </div>

      <details open={startsOpen} className="kevphones-sale-photos__optional">
        <summary>
          <span>Añadir más fotos (opcional)</span>
          {optionalCount > 0 && <span className="kevphones-sale-photos__count">{optionalCount} añadida{optionalCount === 1 ? '' : 's'}</span>}
        </summary>

        {optionalSlots.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {optionalSlots.map(slot => renderSlot(slot, false))}
          </div>
        )}

        <div>
          <h3 className="text-white font-medium mb-1">Otras fotos</h3>
          <p className="text-zinc-400 text-sm mb-4">
            Golpes, caja, factura o cualquier detalle. Máximo {MAX_EXTRA_PHOTOS}.
          </p>
          {errorOf('extra')}

          <div className="grid grid-cols-2 gap-4">
            {extraPhotos.map((photo, i) => (
              <div key={photo.previewUrl} className="bg-[#0B0B0E] border border-purple-500/30 rounded-[16px] p-2 relative">
                <div className="aspect-[4/3] bg-[#050506] rounded-xl overflow-hidden border border-[#1F1F24] flex items-center justify-center relative">
                  <PhotoPreview photo={photo} label={`Extra ${i + 1}`} />
                  <button
                    type="button"
                    aria-label={`Eliminar foto extra ${i + 1}`}
                    onClick={() => onExtraRemove(i)}
                    disabled={disabled}
                    className="absolute top-1.5 right-1.5 w-6 h-6 bg-black/70 backdrop-blur-sm rounded-full text-white text-xs flex items-center justify-center hover:bg-red-500 transition-colors"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}

            {extraPhotos.length < MAX_EXTRA_PHOTOS && (
              <label className="aspect-[4/3] bg-[#0B0B0E] border-2 border-dashed border-[#1F1F24] hover:border-purple-500/50 rounded-[16px] flex flex-col items-center justify-center text-purple-400 cursor-pointer transition-colors hover:bg-purple-500/5">
                <svg aria-hidden="true" className="w-5 h-5 mb-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span className="text-xs font-medium">Añadir extra</span>
                <PhotoInput label="Añadir foto extra" disabled={disabled} onFile={file => handleFile('extra', file, onExtraAdd)} />
              </label>
            )}
          </div>
        </div>
      </details>
    </div>
  )
}
