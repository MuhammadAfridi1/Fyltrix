/** The Android engine: the same calls as the desktop engine, answered on the phone itself. */
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { FileInfo, Job, SaveResult, Status } from '../api'
import * as images from './images'
import * as pdf from './pdf'

export class UserError extends Error {
  constructor(message: string, public code = 'failed') { super(message) }
}
export interface Source { file: Blob; name: string; info: FileInfo; password?: string }
export interface Output { name: string; blob: Blob }
export interface Result { outputs: Output[]; warnings?: string[]; info?: Record<string, unknown>; preview?: Blob }
export type Progress = (done: number, total: number) => void
type Work = (sources: Source[], options: any, progress: Progress, stopped: () => boolean) => Promise<Result>

const MANY = new Set(['pdf.merge', 'pdf.from_images'])
const WORK: Record<string, Work> = {
  'image.convert': images.convert, 'passport.sheet': images.passport, 'pdf.from_images': pdf.fromImages, 'pdf.merge': pdf.merge,
  'pdf.pages': pdf.pages, 'pdf.split': pdf.split, 'pdf.protect': pdf.protect, 'pdf.unlock': pdf.unlock, 'pdf.to_images': pdf.toImages, 'pdf.thumbs': pdf.thumbs,
}
export const SUPPORTED = new Set(Object.keys(WORK))

interface Held { source: Source; preview?: string }
interface Running { job: Job; files: string[]; blobs: Blob[]; urls: string[]; preview?: string; stop: boolean }
const files = new Map<string, Held>()
const jobs = new Map<string, Running>()
const MAX_MB = 100
const id = () => crypto.randomUUID().replace(/-/g, '')
export const stem = (name: string) => name.replace(/\.[^.]*$/, '') || 'file'

export async function addFile(file: File): Promise<FileInfo> {
  if (!file.size) throw new UserError('This file is empty.')
  if (file.size > MAX_MB * 1024 * 1024) throw new UserError(`This file is larger than ${MAX_MB} MB, which is the limit on a phone.`)
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  const base = { id: id(), name: file.name, size: file.size }
  const isPdf = new TextDecoder('latin1').decode(head).includes('%PDF-')
  const { info, preview } = isPdf ? await pdf.probe(file) : await images.probe(file, head)
  const full = { ...base, ...info, preview: !!preview } as FileInfo
  files.set(full.id, { source: { file, name: file.name, info: full }, preview: preview && URL.createObjectURL(preview) })
  return full
}

function forget(jobId: string) {
  const j = jobs.get(jobId)
  if (!j) return
  j.stop = true
  ;[...j.urls, j.preview].forEach((u) => u && URL.revokeObjectURL(u))
  jobs.delete(jobId)
}

let line: Promise<unknown> = Promise.resolve() // one job at a time keeps memory use low

function start(op: string, ids: string[], options: object, passwords: Record<string, string>): Job {
  const job: Job = { id: id(), status: 'queued', warnings: [], outputs: [] }
  const run: Running = { job, files: ids, blobs: [], urls: [], stop: false }
  jobs.set(job.id, run)
  const sources = ids.map((i) => ({ ...files.get(i)!.source, password: passwords[i] }))
  line = line.then(async () => {
    if (run.stop) { job.status = 'cancelled'; return }
    job.status = 'running'
    try {
      const r = await WORK[op](sources, options, (done, total) => { job.progress = { done, total } }, () => run.stop)
      if (run.stop) { job.status = 'cancelled'; return }
      if (r.outputs.some((o) => !o.blob.size)) throw new Error('empty output')
      run.blobs = r.outputs.map((o) => o.blob)
      run.urls = run.blobs.map((b) => URL.createObjectURL(b))
      run.preview = r.preview && URL.createObjectURL(r.preview)
      Object.assign(job, { outputs: r.outputs.map((o) => ({ name: o.name, size: o.blob.size })), warnings: r.warnings ?? [], info: { ...r.info, preview: !!r.preview }, status: 'done' })
    } catch (e) {
      if (!(e instanceof UserError)) console.error(op, e)
      Object.assign(job, run.stop ? { status: 'cancelled' } : {
        status: 'failed', code: e instanceof UserError ? e.code : 'failed',
        error: e instanceof UserError ? e.message : 'This file couldn’t be processed. It may be damaged or too large for this phone.',
      })
    }
  })
  return job
}

/** Answers the same routes as the desktop engine. */
export async function handle(path: string, method: string, body: any): Promise<unknown> {
  const url = new URL(path, 'http://local')
  const [, , kind, key] = url.pathname.split('/')
  if (kind === 'status') return { office: { word: null, excel: null, powerpoint: null, pdf_to_word: null }, limits: { batch: 10, fileMb: MAX_MB, retentionMinutes: 0 } } satisfies Status
  if (kind === 'files' && method === 'DELETE') {
    const held = files.get(key)
    if (held?.preview) URL.revokeObjectURL(held.preview)
    files.delete(key)
    for (const [j, r] of jobs) if (r.files.includes(key)) forget(j)
    return { ok: true }
  }
  if (kind === 'jobs' && method === 'POST' && key) {
    const r = jobs.get(key)
    if (r) { r.stop = true; if (r.job.status === 'queued') r.job.status = 'cancelled' }
    return { ok: true }
  }
  if (kind === 'jobs' && method === 'POST') {
    if (!WORK[body.op]) throw new UserError('This tool isn’t available on a phone.')
    if (body.files.some((i: string) => !files.has(i))) throw new UserError('This file is no longer open. Add it again.')
    const each = body.each ?? {}
    const list = MANY.has(body.op) ? [start(body.op, body.files, body.options, body.passwords ?? {})]
      : body.files.map((i: string) => start(body.op, [i], { ...body.options, ...each[i] }, body.passwords ?? {}))
    return list.map((j: Job) => ({ ...j }))
  }
  if (kind === 'jobs') return url.searchParams.get('ids')!.split(',').map((i) => ({ ...(jobs.get(i)?.job ?? { id: i, status: 'gone' }) }))
  throw new UserError('Not found.')
}

export const filePreview = (i: string) => files.get(i)?.preview ?? ''
export const jobPreview = (i: string) => jobs.get(i)?.preview ?? ''
export const outputUrl = (i: string, n: number) => jobs.get(i)?.urls[n] ?? ''

// ---- saving: into Documents/Fyltrix, then optionally shared to another app

const base64 = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve((r.result as string).split(',')[1] ?? '')
  r.onerror = () => reject(r.error)
  r.readAsDataURL(b)
})
const clean = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '') || 'file'

async function write(name: string, blob: Blob): Promise<string> {
  const safe = clean(name)
  for (let n = 1; ; n++) {
    const path = `Fyltrix/${n === 1 ? safe : safe.replace(/(\.[^.]*)?$/, ` (${n})$1`)}`
    if (await Filesystem.stat({ path, directory: Directory.Documents }).then(() => true, () => false)) continue
    const step = 3 * 512 * 1024 // a multiple of 3, so base64 pieces join cleanly
    await Filesystem.writeFile({ path, directory: Directory.Documents, data: await base64(blob.slice(0, step)), recursive: true })
    for (let at = step; at < blob.size; at += step) await Filesystem.appendFile({ path, directory: Directory.Documents, data: await base64(blob.slice(at, at + step)) })
    return (await Filesystem.getUri({ path, directory: Directory.Documents })).uri
  }
}

let last: string[] = []
async function saveJobs(ids: string[]): Promise<SaveResult> {
  try {
    if (Capacitor.getPlatform() === 'android') {
      const p = await Filesystem.requestPermissions()
      if (p.publicStorage === 'denied') return { error: 'Allow Fyltrix to save files in your phone’s settings, then try again.' }
    }
    last = []
    for (const i of ids) {
      const r = jobs.get(i)
      if (!r) return { error: 'This result has been deleted. Convert the file again.' }
      for (let n = 0; n < r.blobs.length; n++) last.push(await write(r.job.outputs![n].name, r.blobs[n]))
    }
    return { count: last.length, path: 'Documents/Fyltrix' }
  } catch (e) {
    console.error(e)
    return { error: 'The files couldn’t be saved. Check that your phone has free space.' }
  }
}
export const desktop = {
  saveFile: (job: string) => saveJobs([job]),
  saveAll: saveJobs,
  saveZip: saveJobs,
  show: () => void Share.share({ files: last }).catch(() => {}),
}
