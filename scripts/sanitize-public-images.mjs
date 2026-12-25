// Removes the private metadata (GPS and others) of the photos that are already in the public buckets.
// Instructions, recovery and rollback: docs/PUBLIC-IMAGES.md
//
// Without --step it is a dry run: it reads, processes in memory and prints a summary. It never prints
// a metadata value, a coordinate or the address of a file.

import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createClient } from '@supabase/supabase-js'

registerHooks({
  resolve: (specifier, context, next) => specifier.startsWith('@/')
    ? next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context)
    : next(specifier, context),
})
const { findExtraData } = await import('@/lib/images/image-metadata')
const { processPublicImage } = await import('@/lib/images/process-public-image')
const { fetchAllRows } = await import('@/lib/supabase/fetch-all-rows')

const TABLES = {
  'device-images': { table: 'device_images', columns: 'id, storage_path, position, device_id' },
  'model-images': { table: 'device_model_catalog_images', columns: 'id, storage_path, model_id, color' },
}
const STEPS = ['copy', 'switch', 'retire', 'rollback']
const WORKERS = 4
/** A clean file is only replaced if that saves at least this part of its size. */
const MIN_SAVING = 0.2
/** A newer file without a reference may belong to a form that is being saved right now. */
const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000

const { values: args } = parseArgs({
  options: {
    step: { type: 'string' },
    'work-dir': { type: 'string' },
    confirm: { type: 'string' },
    inventory: { type: 'string' },
    'include-orphans': { type: 'boolean', default: false },
    'republish-originals': { type: 'boolean', default: false },
  },
})

const fail = message => { console.error(`\nDETENIDO: ${message}`); process.exit(1) }
const sha256 = data => createHash('sha256').update(data).digest('hex')
const megabytes = bytes => `${(bytes / 1e6).toFixed(1)} MB`
const keyOf = file => `${file.bucket}/${file.path}`

const step = args.step
if (step !== undefined && !STEPS.includes(step)) fail(`--step debe ser uno de: ${STEPS.join(', ')}.`)
if (step && args.inventory) fail('--inventory solo sirve para la simulación.')

const supabaseUrl = process.env.SUPABASE_URL
if (!supabaseUrl) fail('Falta la variable SUPABASE_URL.')
const projectRef = new URL(supabaseUrl).hostname.split('.')[0]

/** During the dry run nothing that could write leaves this computer, whatever the code below does. */
const readOnlyFetch = (input, init) => {
  const { method, url } = new Request(input, init)
  const isRead = method === 'GET' || method === 'HEAD' || (method === 'POST' && new URL(url).pathname.startsWith('/storage/v1/object/list/'))
  if (!isRead) throw new Error(`Blocked during the dry run: ${method}`)
  return fetch(input, init)
}

let supabase = null
if (!args.inventory) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) fail('Falta la variable SUPABASE_SERVICE_ROLE_KEY.')
  supabase = createClient(supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: step ? fetch : readOnlyFetch },
  })
}

// ---------------------------------------------------------------- private folder: backup and progress

let workDir
let state = { project: projectRef, files: {} }

async function openWorkDir() {
  if (args.confirm !== projectRef) fail(`Este paso escribe en el proyecto ${projectRef}. Repítelo con --confirm=${projectRef}`)
  if (!args['work-dir']) fail('Falta --work-dir: la carpeta privada de la copia de seguridad.')
  workDir = path.resolve(args['work-dir'])
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  if (`${workDir}${path.sep}`.startsWith(`${repository}${path.sep}`)) fail('La carpeta de la copia debe estar fuera del proyecto.')

  await mkdir(workDir, { recursive: true, mode: 0o700 })
  await chmod(workDir, 0o700)
  try {
    state = JSON.parse(await readFile(path.join(workDir, 'state.json'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') fail('No se puede leer state.json de la carpeta de la copia.')
    if (step !== 'copy') fail('Esta carpeta no tiene ninguna copia. El primer paso es --step=copy.')
  }
  if (state.project !== projectRef) fail('Esta carpeta es de otro proyecto.')
}

/** Never leaves half a file: writes another one and swaps them. */
async function writePrivate(file, data) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${randomUUID()}.tmp`
  await writeFile(temporary, data, { mode: 0o600, flush: true })
  await rename(temporary, file)
}

let saving = Promise.resolve()
function record(file, changes) {
  state.files[keyOf(file)] = { ...state.files[keyOf(file)], ...changes }
  saving = saving.then(() => writePrivate(path.join(workDir, 'state.json'), JSON.stringify(state, null, 1)))
  return saving
}

const backupPath = file => path.join(workDir, 'originals', file.bucket, ...file.path.split('/'))

async function readBackup(file) {
  const data = await readFile(backupPath(file)).catch(() => null)
  return data && sha256(data) === file.sha256 ? data : null
}

// ---------------------------------------------------------------- Supabase

async function listFiles(bucket, folder = '') {
  const files = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(bucket)
      .list(folder, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(`No se ha podido leer el contenido de ${bucket}.`)
    for (const item of data) {
      const itemPath = folder ? `${folder}/${item.name}` : item.name
      if (item.id === null) files.push(...await listFiles(bucket, itemPath))
      else files.push({ bucket, path: itemPath, size: item.metadata?.size, createdAt: item.created_at })
    }
    if (data.length < 1000) return files
  }
}

async function readReferences() {
  const all = await Promise.all(Object.entries(TABLES).map(async ([bucket, { table, columns }]) => {
    const rows = await fetchAllRows(table, () => supabase.from(table).select(columns, { count: 'exact' }))
    return rows.map(row => ({ bucket, ...row }))
  }))
  return all.flat()
}

async function findReferences(bucket, storagePath) {
  const { table, columns } = TABLES[bucket]
  const { data, error } = await supabase.from(table).select(columns).eq('storage_path', storagePath).order('id')
  if (error) throw new Error('No se han podido leer las referencias.')
  return data
}

/** The file as it is stored, or null if it does not exist. Any other problem is an error. */
async function download({ bucket, path: storagePath }) {
  if (!supabase) {
    const response = await fetch(`${supabaseUrl}/storage/v1/object/public/${bucket}/${storagePath}`)
    if (!response.ok) throw new Error(`No se ha podido descargar (${response.status}).`)
    return Buffer.from(await response.arrayBuffer())
  }
  const { data, error } = await supabase.storage.from(bucket).download(storagePath, { cacheNonce: randomUUID() })
  if (data) return Buffer.from(await data.arrayBuffer())
  const { data: exists } = await supabase.storage.from(bucket).exists(storagePath)
  if (exists === false) return null
  throw new Error(`No se ha podido descargar: ${error.name}.`)
}

/** Moves the references from one path to another. The rows keep their id, position and everything else. */
async function moveReferences(bucket, from, to) {
  const before = await findReferences(bucket, from)
  if (before.length === 0) return 0
  const { error } = await supabase.from(TABLES[bucket].table).update({ storage_path: to }).eq('storage_path', from)
  if (error) throw new Error('No se ha podido cambiar la referencia.')

  const after = await findReferences(bucket, to)
  for (const row of before) {
    const moved = after.find(candidate => candidate.id === row.id)
    if (JSON.stringify(moved) !== JSON.stringify({ ...row, storage_path: to })) throw new Error('Una referencia no ha quedado como se esperaba.')
  }
  return before.length
}

// ---------------------------------------------------------------- shared by the steps

async function forEach(items, work) {
  const queue = [...items]
  const errors = []
  let done = 0
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        await work(item)
      } catch (error) {
        errors.push({ item, message: error.message })
      }
      if (++done % 50 === 0) console.log(`  ${done}/${items.length}`)
    }
  }))
  return errors
}

function finish(errors) {
  if (errors.length === 0) return console.log('\nTerminado sin errores.')
  // Grouped, and without addresses: the files are in state.json, in the private folder
  const groups = Map.groupBy(errors, error => error.message)
  console.log(`\n${errors.length} archivos con error. Los demás están terminados; al repetir el paso solo se reintentan estos:`)
  for (const [message, items] of groups) console.log(`  ${items.length} × ${message}`)
  process.exitCode = 1
}

const isPrivate = extra => extra.some(name => name !== 'ICC')
const isWorthIt = (extra, before, after) => isPrivate(extra) || after < before * (1 - MIN_SAVING)

// ---------------------------------------------------------------- steps

async function dryRun() {
  const { objects, references } = args.inventory
    ? JSON.parse(await readFile(args.inventory, 'utf8'))
    : { objects: (await Promise.all(Object.keys(TABLES).map(bucket => listFiles(bucket)))).flat(), references: await readReferences() }
  const referenced = new Map()
  for (const row of references) referenced.set(keyOf({ bucket: row.bucket, path: row.storage_path }), (referenced.get(keyOf({ bucket: row.bucket, path: row.storage_path })) ?? 0) + 1)
  const known = new Set(objects.map(keyOf))

  console.log(`SIMULACIÓN en ${projectRef}: no se escribe ni se borra nada.\n${objects.length} archivos, ${references.length} referencias.\n`)
  const totals = {}
  const errors = await forEach(objects, async file => {
    const count = referenced.get(keyOf(file)) ?? 0
    const total = totals[`${file.bucket}${count ? '' : ' (sin referencia)'}`] ??= { files: 0, affected: 0, replaced: 0, references: 0, before: 0, after: 0, extra: {} }
    const original = await download(file)
    if (!original) throw new Error('El archivo ya no existe.')
    const extra = findExtraData(original)
    total.files++
    total.before += original.length
    if (isPrivate(extra)) total.affected++
    for (const name of extra) total.extra[name] = (total.extra[name] ?? 0) + 1
    if (count === 0) return

    const image = await processPublicImage(original)
    const replace = isWorthIt(extra, original.length, image.data.length)
    if (replace) { total.replaced++; total.references += count }
    total.after += replace ? image.data.length : original.length
  })

  for (const [name, total] of Object.entries(totals).sort()) {
    const isOrphan = name.endsWith(')')
    console.log(`${name}: ${total.files} archivos, ${megabytes(total.before)}`)
    console.log(`  con metadatos: ${total.affected} · ${Object.entries(total.extra).map(([key, n]) => `${key} ${n}`).join(', ') || 'ninguno'}`)
    if (isOrphan) console.log('  se copiarían en privado; solo se borrarían con --include-orphans')
    else {
      console.log(`  se sustituirían: ${total.replaced} archivos y ${total.references} referencias; sin tocar: ${total.files - total.replaced}`)
      console.log(`  peso: ${megabytes(total.before)} → ${megabytes(total.after)} · media ${Math.round(total.before / total.files / 1000)} KB → ${Math.round(total.after / total.files / 1000)} KB`)
    }
  }
  const missing = references.filter(row => !known.has(keyOf({ bucket: row.bucket, path: row.storage_path }))).length
  console.log(`\nReferencias sin archivo: ${missing}`)
  finish(errors)
}

/** Backup, new version and upload to a new path. The website does not change. */
async function copy() {
  const [files, references] = await Promise.all([
    Promise.all(Object.keys(TABLES).map(bucket => listFiles(bucket))).then(lists => lists.flat()), readReferences(),
  ])
  const referenced = new Set(references.map(row => keyOf({ bucket: row.bucket, path: row.storage_path })))
  const ownFiles = new Set(Object.values(state.files).filter(file => file.newPath).map(file => keyOf({ bucket: file.bucket, path: file.newPath })))
  const pending = files.filter(file => !ownFiles.has(keyOf(file)) && !['copied', 'switched', 'retired', 'clean'].includes(state.files[keyOf(file)]?.status))
  console.log(`${files.length} archivos; por preparar: ${pending.length}.`)

  finish(await forEach(pending, async file => {
    const original = await download(file)
    if (!original) throw new Error('El archivo ya no existe.')
    if (file.size !== undefined && file.size !== original.length) throw new Error('La descarga está incompleta.')
    const extra = findExtraData(original)
    const isOrphan = !referenced.has(keyOf(file))
    const image = isOrphan ? null : await processPublicImage(original)
    const entry = { bucket: file.bucket, path: file.path, size: original.length, sha256: sha256(original), createdAt: file.createdAt }
    if (image && !isWorthIt(extra, original.length, image.data.length)) return record(file, { ...entry, status: 'clean' })

    await writePrivate(backupPath(file), original)
    if (!await readBackup(entry)) throw new Error('La copia de seguridad no coincide con el original.')
    if (isOrphan) return record(file, { ...entry, status: 'orphan' })

    // The name depends on the content: if this step stops halfway, the next attempt finds the same file
    const id = sha256(`${keyOf(file)}\n${sha256(image.data)}`)
    const name = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}.${image.extension}`
    const newPath = `${path.posix.dirname(file.path)}/${name}`
    const target = { bucket: file.bucket, path: newPath }
    let stored = await download(target)
    if (!stored) {
      const { error } = await supabase.storage.from(file.bucket).upload(newPath, image.data, { contentType: image.contentType, upsert: false })
      if (error) throw new Error('No se ha podido subir la versión nueva.')
      stored = await download(target)
    }
    if (!stored || sha256(stored) !== sha256(image.data) || findExtraData(stored).length > 0) throw new Error('La versión nueva no se ha guardado bien.')
    await record(file, { ...entry, newPath, newSha256: sha256(image.data), newSize: image.data.length, status: 'copied' })
  }))
}

/** The website starts using the new files. The originals are still there. */
async function switchReferences() {
  const pending = Object.values(state.files).filter(file => file.status === 'copied')
  console.log(`Por cambiar: ${pending.length}.`)
  let unused = 0
  finish(await forEach(pending, async file => {
    const stored = await download({ bucket: file.bucket, path: file.newPath })
    if (!stored || sha256(stored) !== file.newSha256) throw new Error('Falta la versión nueva. Repite --step=copy.')
    const moved = await moveReferences(file.bucket, file.path, file.newPath)
    // Zero: moved by an attempt that stopped before saving its progress, or removed by an edit meanwhile
    if (moved === 0 && (await findReferences(file.bucket, file.newPath)).length === 0) {
      unused++
      return record(file, { status: 'orphan' })
    }
    await record(file, { status: 'switched' })
  }))
  if (unused) console.log(`${unused} fotos ya no las usa nadie: quedan como archivos sin referencia.`)
}

/** Deletes the originals from the public buckets, and checks that their addresses stopped working. */
async function retire() {
  const files = Object.values(state.files)
  const isOldOrphan = file => file.status === 'orphan' && Date.now() - Date.parse(file.createdAt) > ORPHAN_MIN_AGE_MS
  const pending = files.filter(file => file.status === 'switched' || file.status === 'deleting' || (args['include-orphans'] && isOldOrphan(file)))
  console.log(`Originales por retirar: ${pending.length}.`)
  const orphans = files.filter(file => file.status === 'orphan').length
  if (orphans > 0 && !args['include-orphans']) console.log(`Archivos sin referencia, con copia privada: ${orphans}. Se conservan; para retirarlos: --include-orphans`)

  const retired = files.filter(file => file.status === 'retired')
  const errors = await forEach(pending, async file => {
    if ((await findReferences(file.bucket, file.path)).length > 0) throw new Error('El original todavía se usa. No se borra.')
    if (file.status === 'switched' && !await download({ bucket: file.bucket, path: file.newPath })) throw new Error('Falta la versión nueva. No se borra el original.')
    if (!await readBackup(file)) throw new Error('Falta la copia de seguridad. No se borra el original.')
    await record(file, { status: 'deleting' })
    const { error } = await supabase.storage.from(file.bucket).remove([file.path])
    if (error) throw new Error('No se ha podido borrar el original.')
    if (await download(file)) throw new Error('El original sigue en Storage.')
    await record(file, { status: 'retired' })
    retired.push(file)
  })

  // The public address, as anybody would open it. The CDN may need about a minute to forget a file.
  let served = retired
  for (let attempt = 0; served.length > 0 && attempt < 10; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 15_000))
    const still = []
    await forEach(served, async file => {
      const response = await fetch(`${supabaseUrl}/storage/v1/object/public/${file.bucket}/${file.path}`, { method: 'HEAD' }).catch(() => null)
      if (!response || ![400, 404].includes(response.status)) still.push(file)
    })
    served = still
    if (served.length > 0) console.log(`  direcciones antiguas que aún responden: ${served.length}`)
  }
  console.log(`Direcciones antiguas comprobadas: ${retired.length}; todavía accesibles: ${served.length}.`)
  finish([...errors, ...served.map(item => ({ item, message: 'La dirección antigua todavía responde. Repite el paso más tarde.' }))])
}

/** Back to the original paths, in reverse order. */
async function rollback() {
  const pending = Object.values(state.files).filter(file => ['switched', 'deleting', 'retired'].includes(file.status) && file.newPath)
  console.log(`Por revertir: ${pending.length}.`)
  finish(await forEach(pending, async file => {
    if (!await download(file)) {
      if (!args['republish-originals']) throw new Error('El original ya se retiró. Volver a publicarlo expone su ubicación: hace falta --republish-originals.')
      const original = await readBackup(file)
      if (!original) throw new Error('Falta la copia de seguridad.')
      const { error } = await supabase.storage.from(file.bucket).upload(file.path, original, { contentType: file.path.endsWith('.png') ? 'image/png' : file.path.endsWith('.webp') ? 'image/webp' : 'image/jpeg', upsert: false })
      if (error) throw new Error('No se ha podido restaurar el original.')
    }
    await moveReferences(file.bucket, file.newPath, file.path)
    await record(file, { status: 'copied' })
  }))
}

if (step) await openWorkDir()
try {
  await { undefined: dryRun, copy, switch: switchReferences, retire, rollback }[step]()
} catch (error) {
  await saving
  fail(`${error.message} Lo que ya estaba terminado se conserva: repite el mismo paso.`)
}
await saving
if (step) {
  const counts = Object.groupBy(Object.values(state.files), file => file.status)
  console.log(`Estado: ${Object.entries(counts).map(([status, list]) => `${status} ${list.length}`).join(', ')}`)
}
