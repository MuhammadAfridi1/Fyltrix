export type Kind = 'image' | 'pdf' | 'word' | 'excel' | 'powerpoint'

export interface FileInfo {
  id: string
  name: string
  size: number
  kind: Kind
  format: string
  width?: number
  height?: number
  alpha?: boolean
  pages?: number
  locked?: boolean
  encrypted?: boolean
  scanned?: boolean
  preview?: boolean
  note?: string | null
}

export interface Job {
  id: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'gone'
  progress?: { done: number; total: number } | null
  warnings?: string[]
  error?: string | null
  code?: string | null
  info?: Record<string, any> | null
  outputs?: { name: string; size: number }[]
}

export interface Status {
  office: Record<'word' | 'excel' | 'powerpoint' | 'pdf_to_word', string | null>
  limits: { batch: number; fileMb: number; retentionMinutes: number }
}

interface Desktop {
  saveFile(jobId: string, name: string): Promise<SaveResult>
  saveAll(jobIds: string[]): Promise<SaveResult>
  saveZip(jobIds: string[], name: string): Promise<SaveResult>
  show(path: string): void
}
export type SaveResult = { path?: string; count?: number; error?: string } | null

declare global {
  interface Window { fyltrix?: Desktop }
}
/** True in the Android build, where a small engine inside the app does the work. */
export const PHONE = import.meta.env.MODE === 'mobile'
const phone = PHONE ? await import('./mobile/engine') : null
export const desktop: Desktop | undefined = phone?.desktop ?? window.fyltrix
export const supports = (op: string) => !phone || phone.SUPPORTED.has(op)

const OFFLINE = 'The converter isn’t responding. Close Fyltrix and open it again.'

export async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  if (phone) return (await phone.handle(path, init?.json === undefined ? init?.method ?? 'GET' : 'POST', init?.json)) as T
  let r: Response
  try {
    r = await fetch(path, init?.json === undefined ? init : { ...init, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.json) })
  } catch {
    throw new Error(OFFLINE)
  }
  const body = await r.json().catch(() => null)
  if (!r.ok) throw new Error(body?.message ?? 'Something went wrong. Try again.')
  return body as T
}

/** Sends a file from disk without loading it into memory. */
export function upload(file: File, onProgress: (part: number) => void): { done: Promise<FileInfo>; abort: () => void } {
  if (phone) return { done: phone.addFile(file), abort: () => {} }
  const x = new XMLHttpRequest()
  const done = new Promise<FileInfo>((resolve, reject) => {
    x.upload.onprogress = (e) => e.total && onProgress(e.loaded / e.total)
    x.onload = () => {
      let body: any = null
      try { body = JSON.parse(x.responseText) } catch { /* handled below */ }
      if (x.status === 200 && body) resolve(body)
      else reject(new Error(body?.message ?? 'This file couldn’t be added.'))
    }
    x.onerror = () => reject(new Error('This file couldn’t be read. Check that it still exists and isn’t larger than the limit.'))
    x.onabort = () => reject(new Error('Cancelled'))
    x.open('POST', `/api/files?name=${encodeURIComponent(file.name)}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.send(file)
  })
  return { done, abort: () => x.abort() }
}

export const filePreview = (id: string) => (phone ? phone.filePreview(id) : `/api/files/${id}/preview`)
export const jobPreview = (id: string) => (phone ? phone.jobPreview(id) : `/api/jobs/${id}/preview`)
export const outputUrl = (job: string, index: number, inline = false) => phone ? phone.outputUrl(job, index) : `/api/jobs/${job}/outputs/${index}${inline ? '?inline=true' : ''}`

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let u = 0
  while (v >= 1000 && u < 2) { v /= 1024; u++ }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`
}
