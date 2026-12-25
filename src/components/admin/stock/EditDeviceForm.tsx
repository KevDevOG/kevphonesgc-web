'use client'

import { useState, useRef, useId, useEffect } from 'react'
import { updateDeviceAction } from '@/actions/devices'
import { DEVICE_SAVE_UNCONFIRMED_ERROR } from '@/lib/devices/device-edit'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'

type Model = {
  id: string
  category: string
  name: string
  supports_battery_health: boolean
  supports_cycles: boolean
}

type Variant = {
  id: string
  model_id: string
  variant_type: string
  value: string
}

type DeviceImage = {
  id: string
  device_id: string
  storage_path: string
  position: number
}

type Device = {
  id: string
  model_id: string
  storage: string | null
  color: string | null
  size: string | null
  connectivity: string | null
  chip: string | null
  memory: string | null
  case_type: string | null
  case_material: string | null
  imei_serial: string
  condition: string
  battery_health: number | null
  battery_cycles: number | null
  has_box: boolean
  has_cable: boolean
  has_invoice: boolean
  warranty_until: string | null
  original_parts: boolean
  fully_functional: boolean
  purchase_price: number
  listing_price: number
  purchase_location: string | null
  purchased_at: string
  updated_at: string
  internal_notes: string | null
  discount_price?: number | null
  custom_product_type?: string | null
  custom_specs?: Record<string, any> | string | null
  device_models: {
    category: string
    brand?: string
    name?: string
  }
  device_images: DeviceImage[]
  clients: {
    name: string
    phone: string
    location: string | null
  } | null
}

type CatalogImage = {
  model_id: string
  color: string
  storage_path: string
}

type Compatibility = {
  id: string
  model_id: string
  parent_variant_type: string
  parent_value: string
  child_variant_type: string
  child_value: string
}

type EditDeviceFormProps = {
  device: Device
  models: Model[]
  variants: Variant[]
  compatibilities?: Compatibility[]
  catalogImages?: CatalogImage[]
}

const initialState = { error: '', success: false }

type ExistingImage = {
  isNew: false
  storage_path: string
  publicUrl: string
}

type NewImage = {
  isNew: true
  file: File
  preview: string
}

type ImageItem = ExistingImage | NewImage

export function EditDeviceForm({ device, models, variants, compatibilities = [], catalogImages = [] }: EditDeviceFormProps) {
  const router = useRouter()
  const supabase = createClient()
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  
  const [category, setCategory] = useState<string>(device.device_models.category)
  const [modelId, setModelId] = useState<string>(device.model_id)
  const [chip, setChip] = useState<string>(device.chip || '')
  const [memory, setMemory] = useState<string>(device.memory || '')
  const [storage, setStorage] = useState<string>(device.storage || '')
  const [color, setColor] = useState<string>(device.color || '')
  const [size, setSize] = useState<string>(device.size || '')
  const [connectivity, setConnectivity] = useState<string>(device.connectivity || '')
  const [caseType, setCaseType] = useState<string>(device.case_type || '')
  const [caseMaterial, setCaseMaterial] = useState<string>(device.case_material || '')
  const [condition, setCondition] = useState<string>(device.condition)
  const [batteryHealth, setBatteryHealth] = useState<string>(device.battery_health?.toString() || '')
  const [batteryCycles, setBatteryCycles] = useState<string>(device.battery_cycles?.toString() || '')

  // Other category state preloading
  const initialCustomSpecs: Record<string, string> = (() => {
    if (!device.custom_specs) return {}
    if (typeof device.custom_specs === 'string') {
      try {
        const parsed = JSON.parse(device.custom_specs)
        return typeof parsed === 'object' && parsed !== null ? parsed : {}
      } catch {
        return {}
      }
    }
    return typeof device.custom_specs === 'object' ? device.custom_specs : {}
  })()

  const knownTypes = ['android_phone', 'laptop', 'desktop_pc', 'tablet', 'console']
  const rawType = device.custom_product_type || 'android_phone'
  const isKnown = knownTypes.includes(rawType)

  const [productType, setProductType] = useState<string>(isKnown ? rawType : 'other')
  const [customProductType, setCustomProductType] = useState<string>(!isKnown && rawType !== 'other' ? rawType : '')
  const [customBrand, setCustomBrand] = useState<string>(device.device_models?.brand || '')
  const [customModelName, setCustomModelName] = useState<string>(device.device_models?.name || '')

  // Known preset keys per product type
  const presetKeysMap: Record<string, string[]> = {
    android_phone: ['RAM', 'Almacenamiento', 'Color'],
    laptop: ['Procesador', 'Gráfica', 'RAM', 'Almacenamiento', 'Tamaño de pantalla'],
    desktop_pc: ['Procesador', 'Gráfica', 'RAM', 'Almacenamiento', 'Placa base', 'Fuente de alimentación'],
    tablet: ['RAM', 'Almacenamiento', 'Color'],
    console: ['Almacenamiento', 'Color'],
    other: []
  }

  const activePresetKeys = presetKeysMap[isKnown ? rawType : 'other'] || []

  const initialPresets: Record<string, string> = {}
  const initialCustomRows: { id: string; name: string; value: string }[] = []

  Object.entries(initialCustomSpecs).forEach(([key, val]) => {
    const keyTrim = String(key).trim()
    const valStr = String(val ?? '')
    if (activePresetKeys.includes(keyTrim)) {
      initialPresets[keyTrim] = valStr
    } else {
      initialCustomRows.push({ id: crypto.randomUUID(), name: keyTrim, value: valStr })
    }
  })

  // Also fallback storage and color into presetSpecs if not present
  if (device.storage && !initialPresets['Almacenamiento'] && activePresetKeys.includes('Almacenamiento')) {
    initialPresets['Almacenamiento'] = device.storage
  }
  if (device.color && !initialPresets['Color'] && activePresetKeys.includes('Color')) {
    initialPresets['Color'] = device.color
  }

  const [presetSpecs, setPresetSpecs] = useState<Record<string, string>>(initialPresets)
  const [customSpecRows, setCustomSpecRows] = useState<{ id: string; name: string; value: string }[]>(initialCustomRows)
  
  const [listingPrice, setListingPrice] = useState<string>(device.listing_price.toString())
  const [discountPrice, setDiscountPrice] = useState<string>(device.discount_price ? device.discount_price.toString() : '')
  const [isOfferActive, setIsOfferActive] = useState<boolean>(!!device.discount_price)

  // What this form was opened with. It never follows later changes of `device`: the fields do not
  // either, so saving must compare against the version they show.
  const [opened] = useState(() => ({
    updatedAt: device.updated_at,
    imagePaths: [...(device.device_images || [])]
      .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1)) // Same order as the database function
      .map(img => img.storage_path)
  }))
  const [images, setImages] = useState<ImageItem[]>(() => opened.imagePaths.map(path => ({
    isNew: false,
    storage_path: path,
    publicUrl: supabase.storage.from('device-images').getPublicUrl(path).data.publicUrl
  })))
  
  const [uploading, setUploading] = useState(false)
  const [formState, setFormState] = useState(initialState)
  const [isTradeInReceived, setIsTradeInReceived] = useState(false)
  
  const fileInputRef = useRef<HTMLInputElement>(null)
  const savingRef = useRef(false)
  // Files already uploaded by a failed attempt, to use them again instead of uploading another copy
  const uploadedPathsRef = useRef(new Map<File, string>())

  useEffect(() => {
    async function checkTradeIn() {
      const { data } = await supabase
        .from('trade_in_operations')
        .select('id')
        .eq('received_device_id', device.id)
        .maybeSingle()
      if (data) {
        setIsTradeInReceived(true)
      }
    }
    checkTradeIn()
  }, [device.id, supabase])

  const selectedModel = models.find(m => m.id === modelId)
  const selectedCatalogImage = modelId && color
    ? catalogImages.find(ci => ci.model_id === modelId && ci.color === color)
    : null
  
  const availableModels = models.filter(m => m.category === category)
  
  const availableChips = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'chip') : []
  
  const rawMemories = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'memory') : []
  const availableMemories = chip && category === 'macbook'
    ? rawMemories.filter(m => compatibilities.some(c => c.model_id === modelId && c.parent_variant_type === 'chip' && c.parent_value === chip && c.child_variant_type === 'memory' && c.child_value === m.value))
    : rawMemories

  const rawStorages = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'storage') : []
  const availableStorage = chip && category === 'macbook'
    ? rawStorages.filter(s => compatibilities.some(c => c.model_id === modelId && c.parent_variant_type === 'chip' && c.parent_value === chip && c.child_variant_type === 'storage' && c.child_value === s.value))
    : rawStorages

  const availableColors = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'color') : []
  const availableSizes = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'size') : []
  const availableConnectivities = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'connectivity') : []
  const availableCaseTypes = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'case_type') : []
  const availableCaseMaterials = selectedModel ? variants.filter(v => v.model_id === modelId && v.variant_type === 'case_material') : []

  const handleCategoryChange = (val: string) => {
    setCategory(val)
    setModelId('')
    setChip('')
    setMemory('')
    setStorage('')
    setColor('')
    setSize('')
    setConnectivity('')
    setCaseType('')
    setCaseMaterial('')
    setBatteryHealth('')
    setBatteryCycles('')
    if (val !== 'other') {
      setPresetSpecs({})
      setCustomSpecRows([])
    }
  }

  const handleModelChange = (val: string) => {
    setModelId(val)
    setChip('')
    setMemory('')
    setStorage('')
    setColor('')
    setSize('')
    setConnectivity('')
    setCaseType('')
    setCaseMaterial('')
    setBatteryHealth('')
    setBatteryCycles('')
  }

  const handleChipChange = (val: string) => {
    setChip(val)
    setMemory('')
    setStorage('')
  }

  const showBatteryHealth = selectedModel?.supports_battery_health && condition !== 'sealed'
  const showBatteryCycles = selectedModel?.supports_cycles && condition !== 'sealed'

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const filesArray = Array.from(e.target.files)
      
      const validFiles = filesArray.filter(file => {
        const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
        const validSize = file.size <= 8 * 1024 * 1024
        return validTypes.includes(file.type) && validSize
      })

      if (validFiles.length !== filesArray.length) {
        alert("Algunos archivos fueron ignorados (tipo no soportado o tamaño mayor a 8MB).")
      }

      const newItems: NewImage[] = validFiles.map(file => ({
        isNew: true,
        file,
        preview: URL.createObjectURL(file)
      }))

      setImages(prev => [...prev, ...newItems])
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeImage = (index: number) => {
    setImages(prev => {
      const img = prev[index]
      if (img.isNew) {
        URL.revokeObjectURL(img.preview)
      }
      return prev.filter((_, i) => i !== index)
    })
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (savingRef.current) return
    
    // Client-side validation for discount
    const lp = parseFloat(listingPrice)
    if (isOfferActive) {
      const dp = parseFloat(discountPrice)
      if (isNaN(dp) || dp <= 0 || dp >= lp) {
        setFormState({ error: 'El precio en oferta debe ser menor que el precio habitual.', success: false })
        return
      }
    }

    savingRef.current = true
    setUploading(true)
    setFormState(initialState)
    let saved = false
    let sent = false
    
    try {
      const formData = new FormData(e.currentTarget)
      
      if (category === 'other') {
        const finalCustomSpecs: Record<string, string> = {}
        // Add preset specs
        Object.entries(presetSpecs).forEach(([k, v]) => {
          if (k.trim() && v.trim()) {
            finalCustomSpecs[k.trim()] = v.trim()
          }
        })
        // Add custom key/value rows
        customSpecRows.forEach(row => {
          if (row.name.trim() && row.value.trim()) {
            finalCustomSpecs[row.name.trim()] = row.value.trim()
          }
        })
        formData.set('custom_specs', JSON.stringify(finalCustomSpecs))
        
        const finalProdType = productType === 'other' ? (customProductType.trim() || 'other') : productType
        formData.set('custom_product_type', finalProdType)
        formData.set('custom_brand', customBrand.trim())
        formData.set('custom_model_name', customModelName.trim())
      }

      if (!isOfferActive) {
        formData.set('discount_price', '')
      }
      
      const finalImagePaths: string[] = []
      
      for (let i = 0; i < images.length; i++) {
        const img = images[i]
        if (img.isNew) {
          const file = img.file
          const uploadedPath = uploadedPathsRef.current.get(file)
          if (uploadedPath) {
            finalImagePaths.push(uploadedPath)
            continue
          }
          const fileExt = file.name.split('.').pop()
          const fileName = `${crypto.randomUUID()}.${fileExt}`
          const storagePath = `${device.id}/${fileName}`
          
          const { error: uploadError } = await supabase.storage
            .from('device-images')
            .upload(storagePath, file)
            
          if (uploadError) {
            throw new Error('Error al subir las imágenes. Inténtalo de nuevo.')
          }
          uploadedPathsRef.current.set(file, storagePath)
          finalImagePaths.push(storagePath)
        } else {
          finalImagePaths.push(img.storage_path)
        }
      }
      
      formData.set('image_paths', JSON.stringify(finalImagePaths))
      formData.set('expected_updated_at', opened.updatedAt)
      formData.set('expected_image_paths', JSON.stringify(opened.imagePaths))
      
      if (!formData.has('has_box')) formData.set('has_box', 'off')
      if (!formData.has('has_cable')) formData.set('has_cable', 'off')
      if (!formData.has('has_invoice')) formData.set('has_invoice', 'off')
      if (!formData.has('original_parts')) formData.set('original_parts', 'off')
      if (!formData.has('fully_functional')) formData.set('fully_functional', 'off')
      
      if (!showBatteryHealth || !batteryHealth) {
        formData.set('battery_health', '')
      } else {
        formData.set('battery_health', batteryHealth)
      }
      if (!showBatteryCycles || !batteryCycles) {
        formData.set('battery_cycles', '')
      } else {
        formData.set('battery_cycles', batteryCycles)
      }

      sent = true
      const result = await updateDeviceAction(device.id, formData)
      
      if (result.error) {
        setFormState({ error: result.error, success: false })
      } else if (result.success) {
        saved = true
        router.push(`/admin/stock/${device.id}`)
      }
    } catch (error: any) {
      // Once sent, a lost answer does not mean that it was not saved
      setFormState({ error: sent ? DEVICE_SAVE_UNCONFIRMED_ERROR : error.message || 'Error inesperado.', success: false })
    } finally {
      // After saving, the form stays locked until the device page opens
      if (!saved) {
        savingRef.current = false
        setUploading(false)
      }
    }
  }

  const fieldId = useId()

  const inputClass = "w-full bg-[#121217] border border-[#1F1F24] rounded-xl px-4 py-3 text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#7a32d4]/50 focus:ring-1 focus:ring-[#7a32d4]/50 transition-all"
  const labelClass = "admin-device-form__label"
  const sectionClass = "admin-device-form__section"
  const sectionTitleClass = "admin-device-form__section-title"

  let discountPercentage: number | null = null
  const lpVal = parseFloat(listingPrice)
  const dpVal = parseFloat(discountPrice)
  if (isOfferActive && !isNaN(lpVal) && !isNaN(dpVal) && lpVal > 0 && dpVal < lpVal && dpVal > 0) {
    discountPercentage = Math.round(((lpVal - dpVal) / lpVal) * 100)
  }

  return (
    <form onSubmit={handleSubmit} data-embedded="false" data-sticky-save="true" className="admin-device-form admin-device-form--edit">
      <div className="admin-device-form__columns">
        
        {/* LEFT COLUMN */}
        <div className="flex flex-col gap-6 lg:gap-8">
          
          {/* DISPOSITIVO */}
          <section className={sectionClass}>
            <h2 className={sectionTitleClass}>
              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">smartphone</span> Dispositivo
            </h2>
            
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className={labelClass}>Categoría</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                  {[{ id: 'iphone', label: 'iPhone' }, { id: 'apple_watch', label: 'Apple Watch' }, { id: 'airpods', label: 'AirPods' }, { id: 'ipad', label: 'iPad' }, { id: 'macbook', label: 'MacBook' }, { id: 'ps5', label: 'PlayStation' }, { id: 'nintendo_switch', label: 'Nintendo Switch' }, { id: 'other', label: 'Otros' }].map(c => (
                    <label key={c.id} className="cursor-pointer relative h-full">
                      <input 
                        type="radio" 
                        name="category" 
                        value={c.id} 
                        checked={category === c.id}
                        onChange={(e) => handleCategoryChange(e.target.value)}
                        className="peer sr-only" 
                      />
                      <div className="h-full flex items-center justify-center p-3 text-center rounded-xl border border-[#1F1F24] bg-[#121217] hover:bg-[#1F1F24] peer-checked:bg-[#7a32d4]/10 peer-checked:border-[#7a32d4]/30 peer-checked:text-[#d7baff] peer-checked:font-bold peer-focus-visible:ring-2 peer-focus-visible:ring-[#7a32d4]/50 text-zinc-400 text-[13px] font-semibold transition-colors leading-snug">
                        {c.label}
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {category === 'other' ? (
                <>
                  {/* Tipo de producto */}
                  <div className="flex flex-col gap-1.5">
                    <label className={labelClass} htmlFor={`${fieldId}-control-1`}>Tipo de producto</label>
                    <select id={`${fieldId}-control-1`}
                      value={productType}
                      onChange={(e) => {
                        setProductType(e.target.value)
                        setPresetSpecs({})
                      }}
                      className={inputClass}
                    >
                      <option value="android_phone">Móvil Android</option>
                      <option value="laptop">Portátil</option>
                      <option value="desktop_pc">PC sobremesa</option>
                      <option value="tablet">Tablet</option>
                      <option value="console">Consola</option>
                      <option value="other">Otro</option>
                    </select>
                  </div>

                  {productType === 'other' && (
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-control-2`}>Tipo personalizado</label>
                      <input id={`${fieldId}-control-2`}
                        type="text"
                        value={customProductType}
                        onChange={(e) => setCustomProductType(e.target.value)}
                        placeholder="Ej: Monitor, Smartwatch Android, VR Headset..."
                        className={inputClass}
                      />
                    </div>
                  )}

                  {/* Marca y Modelo */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-control-3`}>Marca</label>
                      <input id={`${fieldId}-control-3`}
                        type="text"
                        value={customBrand}
                        onChange={(e) => setCustomBrand(e.target.value)}
                        placeholder="Ej: Samsung, Lenovo, ASUS..."
                        required
                        className={inputClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-control-4`}>Modelo / Nombre</label>
                      <input id={`${fieldId}-control-4`}
                        type="text"
                        value={customModelName}
                        onChange={(e) => setCustomModelName(e.target.value)}
                        placeholder="Ej: Galaxy S24 Ultra, Legion 5 Pro..."
                        required
                        className={inputClass}
                      />
                    </div>
                  </div>

                  {/* Preset Common Specs */}
                  {productType === 'android_phone' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-5`}>RAM</label>
                        <input id={`${fieldId}-control-5`}
                          type="text"
                          value={presetSpecs['RAM'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'RAM': e.target.value }))}
                          placeholder="Ej: 12GB"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-storage`}>Almacenamiento</label>
                        <input
                          type="text"
                          name="storage" id={`${fieldId}-storage`}
                          value={storage}
                          onChange={(e) => {
                            setStorage(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Almacenamiento': e.target.value }))
                          }}
                          placeholder="Ej: 256GB"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                        <input
                          type="text"
                          name="color" id={`${fieldId}-color`}
                          value={color}
                          onChange={(e) => {
                            setColor(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Color': e.target.value }))
                          }}
                          placeholder="Ej: Titanium Gray"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {productType === 'laptop' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-6`}>Procesador</label>
                        <input id={`${fieldId}-control-6`}
                          type="text"
                          value={presetSpecs['Procesador'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Procesador': e.target.value }))}
                          placeholder="Ej: Intel Core i7-13700H"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-7`}>Gráfica</label>
                        <input id={`${fieldId}-control-7`}
                          type="text"
                          value={presetSpecs['Gráfica'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Gráfica': e.target.value }))}
                          placeholder="Ej: NVIDIA RTX 4060"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-8`}>RAM</label>
                        <input id={`${fieldId}-control-8`}
                          type="text"
                          value={presetSpecs['RAM'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'RAM': e.target.value }))}
                          placeholder="Ej: 16GB DDR5"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-storage`}>Almacenamiento</label>
                        <input
                          type="text"
                          name="storage" id={`${fieldId}-storage`}
                          value={storage}
                          onChange={(e) => {
                            setStorage(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Almacenamiento': e.target.value }))
                          }}
                          placeholder="Ej: 1TB SSD NVMe"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5 sm:col-span-2">
                        <label className={labelClass} htmlFor={`${fieldId}-control-9`}>Tamaño de pantalla</label>
                        <input id={`${fieldId}-control-9`}
                          type="text"
                          value={presetSpecs['Tamaño de pantalla'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Tamaño de pantalla': e.target.value }))}
                          placeholder="Ej: 16 pulg 165Hz WQXGA"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {productType === 'desktop_pc' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-10`}>Procesador</label>
                        <input id={`${fieldId}-control-10`}
                          type="text"
                          value={presetSpecs['Procesador'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Procesador': e.target.value }))}
                          placeholder="Ej: AMD Ryzen 7 7800X3D"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-11`}>Gráfica</label>
                        <input id={`${fieldId}-control-11`}
                          type="text"
                          value={presetSpecs['Gráfica'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Gráfica': e.target.value }))}
                          placeholder="Ej: RTX 4070 Ti Super 16GB"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-12`}>RAM</label>
                        <input id={`${fieldId}-control-12`}
                          type="text"
                          value={presetSpecs['RAM'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'RAM': e.target.value }))}
                          placeholder="Ej: 32GB (2x16GB) DDR5 6000MHz"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-storage`}>Almacenamiento</label>
                        <input
                          type="text"
                          name="storage" id={`${fieldId}-storage`}
                          value={storage}
                          onChange={(e) => {
                            setStorage(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Almacenamiento': e.target.value }))
                          }}
                          placeholder="Ej: 2TB Kingston KC3000 PCIe 4.0"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-13`}>Placa base</label>
                        <input id={`${fieldId}-control-13`}
                          type="text"
                          value={presetSpecs['Placa base'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Placa base': e.target.value }))}
                          placeholder="Ej: MSI B650 Gaming Plus WiFi"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-14`}>Fuente de alimentación</label>
                        <input id={`${fieldId}-control-14`}
                          type="text"
                          value={presetSpecs['Fuente de alimentación'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'Fuente de alimentación': e.target.value }))}
                          placeholder="Ej: Corsair RM750e 750W 80 Plus Gold"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {productType === 'tablet' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-control-15`}>RAM</label>
                        <input id={`${fieldId}-control-15`}
                          type="text"
                          value={presetSpecs['RAM'] || ''}
                          onChange={(e) => setPresetSpecs(prev => ({ ...prev, 'RAM': e.target.value }))}
                          placeholder="Ej: 8GB"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-storage`}>Almacenamiento</label>
                        <input
                          type="text"
                          name="storage" id={`${fieldId}-storage`}
                          value={storage}
                          onChange={(e) => {
                            setStorage(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Almacenamiento': e.target.value }))
                          }}
                          placeholder="Ej: 128GB"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                        <input
                          type="text"
                          name="color" id={`${fieldId}-color`}
                          value={color}
                          onChange={(e) => {
                            setColor(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Color': e.target.value }))
                          }}
                          placeholder="Ej: Graphite"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {productType === 'console' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-storage`}>Almacenamiento</label>
                        <input
                          type="text"
                          name="storage" id={`${fieldId}-storage`}
                          value={storage}
                          onChange={(e) => {
                            setStorage(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Almacenamiento': e.target.value }))
                          }}
                          placeholder="Ej: 512GB"
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                        <input
                          type="text"
                          name="color" id={`${fieldId}-color`}
                          value={color}
                          onChange={(e) => {
                            setColor(e.target.value)
                            setPresetSpecs(prev => ({ ...prev, 'Color': e.target.value }))
                          }}
                          placeholder="Ej: Negro"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}

                  {/* Custom Key/Value Specifications */}
                  <div className="flex flex-col gap-3 pt-2 border-t border-[#1F1F24]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-zinc-400 uppercase tracking-wider">Especificaciones personalizadas</span>
                      <button
                        type="button"
                        onClick={() => setCustomSpecRows(prev => [...prev, { id: crypto.randomUUID(), name: '', value: '' }])}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#d7baff] hover:text-white transition-colors"
                      >
                        <span aria-hidden="true" className="material-symbols-outlined text-[16px]">add</span>
                        + Añadir especificación
                      </button>
                    </div>

                    {customSpecRows.map((row, idx) => (
                      <div key={row.id} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) => {
                            const val = e.target.value
                            setCustomSpecRows(prev => prev.map((r, i) => i === idx ? { ...r, name: val } : r))
                          }}
                          placeholder="Nombre (ej: Refrigeración)"
                          className="flex-1 bg-[#121217] border border-[#1F1F24] rounded-xl px-3 py-2 text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#7a32d4]/50"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) => {
                            const val = e.target.value
                            setCustomSpecRows(prev => prev.map((r, i) => i === idx ? { ...r, value: val } : r))
                          }}
                          placeholder="Valor (ej: NZXT Kraken 240)"
                          className="flex-1 bg-[#121217] border border-[#1F1F24] rounded-xl px-3 py-2 text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#7a32d4]/50"
                        />
                        <button
                          type="button"
                          aria-label="Eliminar especificación"
                          onClick={() => setCustomSpecRows(prev => prev.filter((_, i) => i !== idx))}
                          className="p-2 text-zinc-500 hover:text-red-400 transition-colors rounded-lg hover:bg-red-500/10"
                        >
                          <span aria-hidden="true" className="material-symbols-outlined text-[18px]">delete</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
              <div className="flex flex-col gap-1.5">
                <label className={labelClass} htmlFor={`${fieldId}-model_id`}>Modelo</label>
                <select name="model_id" id={`${fieldId}-model_id`} value={modelId} onChange={e => handleModelChange(e.target.value)} required className={inputClass}>
                  <option value="">Selecciona un modelo...</option>
                  {availableModels.map(m => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {category !== 'apple_watch' && category !== 'airpods' && (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-storage`}>Capacidad</label>
                      <select name="storage" id={`${fieldId}-storage`} value={storage} onChange={e => setStorage(e.target.value)} required={availableStorage.length > 0} className={inputClass} disabled={availableStorage.length === 0}>
                        <option value="">{availableStorage.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableStorage.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                      <select name="color" id={`${fieldId}-color`} value={color} onChange={e => setColor(e.target.value)} required={availableColors.length > 0} className={inputClass} disabled={availableColors.length === 0}>
                        <option value="">{availableColors.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableColors.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                  </>
                )}

                {category === 'ipad' && (
                  <div className="flex flex-col gap-1.5">
                    <label className={labelClass} htmlFor={`${fieldId}-connectivity`}>Conectividad</label>
                    <select name="connectivity" id={`${fieldId}-connectivity`} value={connectivity} onChange={e => setConnectivity(e.target.value)} required={availableConnectivities.length > 0} className={inputClass} disabled={availableConnectivities.length === 0}>
                      <option value="">{availableConnectivities.length > 0 ? "Selecciona..." : "N/A"}</option>
                      {availableConnectivities.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                    </select>
                  </div>
                )}
                
                {category === 'apple_watch' && (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-size`}>Tamaño</label>
                      <select name="size" id={`${fieldId}-size`} value={size} onChange={e => setSize(e.target.value)} required={availableSizes.length > 0} className={inputClass} disabled={availableSizes.length === 0}>
                        <option value="">{availableSizes.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableSizes.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-connectivity`}>Conectividad</label>
                      <select name="connectivity" id={`${fieldId}-connectivity`} value={connectivity} onChange={e => setConnectivity(e.target.value)} required={availableConnectivities.length > 0} className={inputClass} disabled={availableConnectivities.length === 0}>
                        <option value="">{availableConnectivities.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableConnectivities.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-case_material`}>Material de caja</label>
                      <select name="case_material" id={`${fieldId}-case_material`} value={caseMaterial} onChange={e => setCaseMaterial(e.target.value)} required={availableCaseMaterials.length > 0} className={inputClass} disabled={availableCaseMaterials.length === 0}>
                        <option value="">{availableCaseMaterials.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableCaseMaterials.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                      <select name="color" id={`${fieldId}-color`} value={color} onChange={e => setColor(e.target.value)} required={availableColors.length > 0} className={inputClass} disabled={availableColors.length === 0}>
                        <option value="">{availableColors.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableColors.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                  </>
                )}
                
                {category === 'airpods' && (
                  <>
                    {availableCaseTypes.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-case_type`}>Tipo de estuche</label>
                        <select name="case_type" id={`${fieldId}-case_type`} value={caseType} onChange={e => setCaseType(e.target.value)} required className={inputClass}>
                          <option value="">Selecciona...</option>
                          {availableCaseTypes.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                        </select>
                      </div>
                    )}
                    {availableColors.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                        <select name="color" id={`${fieldId}-color`} value={color} onChange={e => setColor(e.target.value)} required className={inputClass}>
                          <option value="">Selecciona...</option>
                          {availableColors.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                        </select>
                      </div>
                    )}
                  </>
                )}

                {category === 'macbook' && (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-chip`}>Chip (Procesador)</label>
                      <select name="chip" id={`${fieldId}-chip`} value={chip} onChange={e => handleChipChange(e.target.value)} required={availableChips.length > 0} className={inputClass} disabled={availableChips.length === 0}>
                        <option value="">{availableChips.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableChips.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-memory`}>Memoria Unificada</label>
                      <select name="memory" id={`${fieldId}-memory`} value={memory} onChange={e => setMemory(e.target.value)} required={availableMemories.length > 0} className={inputClass} disabled={availableMemories.length === 0 || (!chip && availableChips.length > 0)}>
                        <option value="">{availableMemories.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableMemories.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-storage`}>Almacenamiento SSD</label>
                      <select name="storage" id={`${fieldId}-storage`} value={storage} onChange={e => setStorage(e.target.value)} required={availableStorage.length > 0} className={inputClass} disabled={availableStorage.length === 0 || (!chip && availableChips.length > 0)}>
                        <option value="">{availableStorage.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableStorage.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-color`}>Color</label>
                      <select name="color" id={`${fieldId}-color`} value={color} onChange={e => setColor(e.target.value)} required={availableColors.length > 0} className={inputClass} disabled={availableColors.length === 0}>
                        <option value="">{availableColors.length > 0 ? "Selecciona..." : "N/A"}</option>
                        {availableColors.map(v => <option key={v.id} value={v.value}>{v.value}</option>)}
                      </select>
                    </div>
                  </>
                )}
              </div>
                </>
              )}

              <div className="flex flex-col gap-1.5">
                <label className={labelClass} htmlFor={`${fieldId}-imei_serial`}>IMEI / Número de serie (Opcional)</label>
                <input type="text" name="imei_serial" id={`${fieldId}-imei_serial`} placeholder="Introduce IMEI o Serie" defaultValue={device.imei_serial || ''} className={inputClass} />
              </div>
            </div>
          </section>

          {/* ESTADO / BATERIA */}
          <section className={sectionClass}>
            <h2 className={sectionTitleClass}>
              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">health_and_safety</span> Estado y Batería
            </h2>
            
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className={labelClass} htmlFor={`${fieldId}-condition`}>Estado físico</label>
                <select name="condition" id={`${fieldId}-condition`} value={condition} onChange={e => setCondition(e.target.value)} required className={inputClass}>
                  <option value="sealed">Precintado</option>
                  <option value="like_new">Como nuevo</option>
                  <option value="good">Buen estado</option>
                  <option value="marked">Con marcas</option>
                </select>
              </div>
              
              {(showBatteryHealth || showBatteryCycles) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {showBatteryHealth && (
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-battery_health`}>Salud de batería (%)</label>
                      <input type="number" name="battery_health" id={`${fieldId}-battery_health`} min="0" max="100" value={batteryHealth} onChange={e => setBatteryHealth(e.target.value)} required className={inputClass} />
                    </div>
                  )}
                  {showBatteryCycles && (
                    <div className="flex flex-col gap-1.5">
                      <label className={labelClass} htmlFor={`${fieldId}-battery_cycles`}>Ciclos de carga</label>
                      <input type="number" name="battery_cycles" id={`${fieldId}-battery_cycles`} min="0" value={batteryCycles} onChange={e => setBatteryCycles(e.target.value)} className={inputClass} placeholder="Ej. 317" />
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* ACCESORIOS */}
          <section className={sectionClass}>
            <h2 className={sectionTitleClass}>
              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">inventory_2</span> Accesorios
            </h2>
            <div className="flex flex-col gap-3">
              {[
                { name: 'has_box', label: 'Tiene caja', defaultChecked: device.has_box },
                { name: 'has_cable', label: 'Tiene cable', defaultChecked: device.has_cable },
                { name: 'has_invoice', label: 'Tiene factura', defaultChecked: device.has_invoice },
                { name: 'original_parts', label: 'Piezas originales', defaultChecked: device.original_parts },
                { name: 'fully_functional', label: 'Funcionamiento completo', defaultChecked: device.fully_functional }
              ].map(field => (
                <div key={field.name} className="flex justify-between items-center py-2.5 border-b border-[#1F1F24] last:border-0">
                  <span className="text-zinc-300 text-[14px] font-medium">{field.label}</span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" aria-label={field.label} name={field.name} defaultChecked={field.defaultChecked} className="sr-only peer" />
                    <div className="w-11 h-6 bg-[#1F1F24] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all transition-colors peer-checked:bg-[#7a32d4]"></div>
                  </label>
                </div>
              ))}
              
              <div className="flex flex-col gap-1.5 mt-2">
                <label className={labelClass} htmlFor={`${fieldId}-warranty_until`}>Garantía oficial hasta (Opcional)</label>
                <input type="date" name="warranty_until" id={`${fieldId}-warranty_until`} defaultValue={device.warranty_until || ''} className={`${inputClass} [color-scheme:dark]`} />
              </div>
            </div>
          </section>

        </div>

        {/* RIGHT COLUMN */}
        <div className="flex flex-col gap-6 lg:gap-8">
          
          {/* PRECIOS Y COMPRA */}
          <section className={sectionClass}>
            <div className="flex flex-col gap-4">
              <div className="flex justify-between items-center">
                <h2 className={sectionTitleClass}>
                  <span aria-hidden="true" className="material-symbols-outlined text-[16px]">payments</span> Compra y Precios
                </h2>
              </div>

              {isTradeInReceived && (
                <div className="bg-[#B98AFF]/10 border border-[#B98AFF]/30 p-3.5 rounded-xl flex items-start gap-3">
                  <span aria-hidden="true" className="material-symbols-outlined text-[#B98AFF] text-[20px] mt-0.5">info</span>
                  <p className="text-sm text-[#d7baff] font-medium">
                    Estos datos pertenecen a una parte de pago. Modifícalos desde «Editar operación».
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5 relative">
                  <label className={labelClass} htmlFor={`${fieldId}-purchase_price`}>Precio de compra</label>
                  <span className="absolute left-4 top-[35px] text-zinc-500">€</span>
                  <input type="number" step="0.01" min="0" name="purchase_price" id={`${fieldId}-purchase_price`} defaultValue={device.purchase_price} required disabled={isTradeInReceived} className={`${inputClass} pl-8 disabled:opacity-50 disabled:cursor-not-allowed`} />
                </div>
                <div className="flex flex-col gap-1.5 relative">
                  <label className={labelClass} htmlFor={`${fieldId}-listing_price`}>Precio de publicación</label>
                  <span className="absolute left-4 top-[35px] text-zinc-500">€</span>
                  <input type="number" step="0.01" min="0" name="listing_price" id={`${fieldId}-listing_price`} value={listingPrice} onChange={e => setListingPrice(e.target.value)} required className={`${inputClass} pl-8 font-bold text-[#d7baff] border-[#7a32d4]/30 bg-[#7a32d4]/5`} />
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass} htmlFor={`${fieldId}-purchased_at`}>Fecha de compra</label>
                  <input type="date" name="purchased_at" id={`${fieldId}-purchased_at`} required defaultValue={device.purchased_at} disabled={isTradeInReceived} className={`${inputClass} [color-scheme:dark] disabled:opacity-50 disabled:cursor-not-allowed`} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass} htmlFor={`${fieldId}-purchase_location`}>Lugar de compra (Opcional)</label>
                  <input type="text" name="purchase_location" id={`${fieldId}-purchase_location`} defaultValue={device.purchase_location || ''} disabled={isTradeInReceived} className={`${inputClass} disabled:opacity-50 disabled:cursor-not-allowed`} placeholder="Ej. Tienda física" />
                </div>
              </div>
              
              <div className="flex flex-col gap-1.5">
                <label className={labelClass} htmlFor={`${fieldId}-internal_notes`}>Notas internas (Opcional)</label>
                <textarea name="internal_notes" id={`${fieldId}-internal_notes`} rows={3} defaultValue={device.internal_notes || ''} className={`${inputClass} resize-none`} placeholder="Notas visibles solo para administradores."></textarea>
              </div>
            </div>
          </section>

          {/* OFERTA */}
          <section className={sectionClass}>
            <div className="flex justify-between items-center">
              <h2 className={sectionTitleClass}>
                <span aria-hidden="true" className="material-symbols-outlined text-[16px]">local_offer</span> Oferta
              </h2>
              {isOfferActive ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsOfferActive(false)
                    setDiscountPrice('')
                  }}
                  className="text-xs font-semibold text-red-400 hover:text-red-300 bg-red-400/10 hover:bg-red-400/20 px-3 py-1 rounded-full transition-colors"
                >
                  Quitar oferta
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsOfferActive(true)}
                  className="text-xs font-semibold text-[#d7baff] hover:text-white bg-[#7a32d4]/10 hover:bg-[#7a32d4]/20 px-3 py-1 rounded-full transition-colors"
                >
                  Activar oferta
                </button>
              )}
            </div>
            
            <p className="text-sm text-zinc-400 -mt-2">
              Aplica un precio rebajado temporalmente a este dispositivo.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label className={labelClass}>Precio habitual</label>
                <div className="bg-[#121217] border border-[#1F1F24] rounded-xl px-4 py-3 text-[14px] text-zinc-400">
                  {listingPrice || '0'} €
                </div>
              </div>
              
              {isOfferActive && (
                <div className="flex flex-col gap-1.5 relative">
                  <div className="flex justify-between">
                    <label className={labelClass}>Precio en oferta</label>
                    {discountPercentage !== null && (
                      <span className="text-xs font-bold text-green-400 bg-green-400/10 px-2 rounded-md">
                        -{discountPercentage}%
                      </span>
                    )}
                  </div>
                  <span className="absolute left-4 top-[35px] text-zinc-500">€</span>
                  <input 
                    type="number" 
                    step="0.01" 
                    min="0" 
                    name="discount_price" 
                    value={discountPrice}
                    onChange={(e) => setDiscountPrice(e.target.value)}
                    required={isOfferActive} 
                    className={`${inputClass} pl-8 font-bold text-green-400 border-green-400/30 bg-green-400/5`} 
                  />
                </div>
              )}
            </div>
          </section>

          {/* VENDEDOR */}
          <section className={sectionClass}>
            <h2 className={sectionTitleClass}>
              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">person</span> Vendedor
            </h2>
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass} htmlFor={`${fieldId}-seller_name`}>Nombre *</label>
                  <input type="text" name="seller_name" id={`${fieldId}-seller_name`} required defaultValue={device.clients?.name || ''} className={inputClass} placeholder="Ej. Juan Pérez" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass} htmlFor={`${fieldId}-seller_phone`}>Teléfono *</label>
                  <input type="text" name="seller_phone" id={`${fieldId}-seller_phone`} required defaultValue={device.clients?.phone || ''} className={inputClass} placeholder="Ej. 600 000 000" />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={labelClass} htmlFor={`${fieldId}-seller_location`}>Ubicación (Opcional)</label>
                <input type="text" name="seller_location" id={`${fieldId}-seller_location`} defaultValue={device.clients?.location || ''} className={inputClass} placeholder="Ej. Las Palmas" />
              </div>
            </div>
          </section>

          {/* IMAGEN DE CATÁLOGO */}
          {modelId && color && (
            <section className={sectionClass}>
              <h2 className={sectionTitleClass}>
                <span aria-hidden="true" className="material-symbols-outlined text-[16px]">image</span> Imagen de catálogo
              </h2>
              
              {selectedCatalogImage ? (
                <div className="flex items-center gap-4 bg-[#121217] p-4 rounded-xl border border-[#1F1F24]">
                  <div className="w-16 h-16 shrink-0 bg-white rounded-lg flex items-center justify-center p-1">
                    <img 
                      src={`${supabaseUrl}/storage/v1/object/public/model-images/${selectedCatalogImage.storage_path}`} 
                      alt="Catálogo"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="flex flex-col">
                    <span className="text-sm font-semibold text-white">Imagen asignada</span>
                    <span className="text-xs text-zinc-400">Visible en la tienda pública.</span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-4 bg-[#121217] p-4 rounded-xl border border-[#1F1F24]">
                  <div className="w-16 h-16 shrink-0 bg-[#1F1F24] rounded-lg flex items-center justify-center text-zinc-600">
                    <span aria-hidden="true" className="material-symbols-outlined">image_not_supported</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-semibold text-white">Sin imagen asignada</span>
                    <Link href="/admin/modelos" target="_blank" className="text-xs font-semibold text-[#d7baff] hover:underline">
                      Gestionar en Modelos
                    </Link>
                  </div>
                </div>
              )}
            </section>
          )}

        </div>
      </div>

      {/* FULL WIDTH BOTTOM: FOTOS Y SUBMIT */}
      <section className={sectionClass}>
        <div className="flex justify-between items-end mb-2">
          <h2 className={sectionTitleClass}>
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">photo_camera</span> Fotos reales
          </h2>
          <span className="text-[11px] text-zinc-500 font-semibold uppercase">Máx 8MB/foto</span>
        </div>
        
        <div className="admin-device-form__photos">
          <button 
            type="button" 
            onClick={() => fileInputRef.current?.click()}
            className="aspect-square flex flex-col items-center justify-center bg-[#121217] border-2 border-dashed border-[#2a2a30] rounded-xl text-zinc-500 hover:text-[#d7baff] hover:border-[#d7baff]/50 transition-colors hover:bg-[#7a32d4]/5"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-2xl mb-1">add_photo_alternate</span>
            <span className="text-[11px] font-semibold">Añadir foto</span>
          </button>
          
          <input 
            type="file" 
            aria-label="Añadir fotos del dispositivo"
            ref={fileInputRef} 
            onChange={handleFileChange} 
            multiple 
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
            className="hidden" 
          />

          {images.map((img, idx) => (
            <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-[#1F1F24] group bg-[#121217]">
              <img src={img.isNew ? img.preview : img.publicUrl} alt={`Foto ${idx + 1}`} className="w-full h-full object-cover" />
              <button 
                type="button" 
                onClick={() => removeImage(idx)}
                className="admin-device-form__photo-remove"
                title="Eliminar foto"
                aria-label={`Eliminar foto ${idx + 1}`}
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[14px]">close</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      <div className="admin-device-form__actions">
          {formState.error && <p className="admin-device-form__error" role="alert">{formState.error}</p>}
          <div className="admin-device-form__submit-row">
        <button 
          type="submit" 
          disabled={uploading}
          className="w-full lg:w-auto bg-[#7a32d4]/10 hover:bg-[#7a32d4]/20 border border-[#7a32d4]/30 text-[#d7baff] font-bold text-sm py-4 px-10 rounded-xl transition-all disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {uploading ? (
            'Guardando...'
          ) : (
            <>
              <span aria-hidden="true" className="material-symbols-outlined text-[18px]">save</span>
              Guardar cambios
            </>
          )}
        </button>
      </div>
      </div>
    </form>
  )
}
