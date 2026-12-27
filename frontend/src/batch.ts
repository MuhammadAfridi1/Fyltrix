import { useCallback, useEffect, useRef, useState } from 'react'
import { call, upload, type FileInfo, type Job, type Kind } from './api'

export interface Item {
  key: string
  name: string
  size: number
  progress: number
  file?: FileInfo
  error?: string
  password?: string
  format?: string
  /** The latest run for each tool, with the settings it used. */
  runs: Record<string, Run>
}
export interface Run { job: Job; settings: string }

export const isActive = (j?: Job) => j?.status === 'queued' || j?.status === 'running'
const EXT: Record<string, Kind> = {
  jpg: 'image', jpeg: 'image', jfif: 'image', png: 'image', webp: 'image', bmp: 'image', tif: 'tiff' as Kind, tiff: 'image', heic: 'image', heif: 'image',
  pdf: 'pdf', doc: 'word', docx: 'word', docm: 'word', xls: 'excel', xlsx: 'excel', xlsm: 'excel', xlsb: 'excel', ppt: 'powerpoint', pptx: 'powerpoint', pptm: 'powerpoint',
}
EXT.tif = 'image'
export const guessKind = (name: string): Kind | undefined => EXT[name.split('.').pop()?.toLowerCase() ?? '']
export const accept = (kinds: Kind[]) => Object.entries(EXT).filter(([, k]) => kinds.includes(k)).map(([e]) => '.' + e).join(',')

let counter = 0

export function useBatch(kinds: Kind[], wrongKind: string, max = 10) {
  const [items, setItems] = useState<Item[]>([])
  const [groups, setGroups] = useState<Record<string, Run>>({})
  const [notice, setNotice] = useState('')
  const live = useRef(items)
  live.current = items
  const liveGroups = useRef(groups)
  liveGroups.current = groups
  const aborts = useRef(new Map<string, () => void>())

  const change = useCallback((next: (old: Item[]) => Item[]) => {
    live.current = next(live.current)
    setItems(live.current)
  }, [])
  const patch = useCallback((key: string, p: Partial<Item>) => change((old) => old.map((i) => (i.key === key ? { ...i, ...p } : i))), [change])

  const drop = (i: Item) => {
    aborts.current.get(i.key)?.()
    if (i.file) void call(`/api/files/${i.file.id}`, { method: 'DELETE' }).catch(() => {})
  }

  const add = useCallback((files: File[]) => {
    const room = Math.max(0, max - live.current.length)
    const taken = files.slice(0, room)
    setNotice(files.length > room ? `You can add ${max} ${max === 1 ? 'file' : 'files'} at a time, so ${files.length - room} ${files.length - room === 1 ? 'was' : 'were'} left out.` : '')
    const fresh = taken.map((f) => ({ f, item: { key: `f${++counter}`, name: f.name, size: f.size, progress: 0, runs: {} } as Item }))
    change((old) => [...old, ...fresh.map((x) => x.item)])
    // Two at a time keeps the window responsive with large files.
    const waiting = [...fresh]
    const next = async (): Promise<void> => {
      const x = waiting.shift()
      if (!x) return
      if (live.current.some((i) => i.key === x.item.key)) {
        try {
          const u = upload(x.f, (progress) => patch(x.item.key, { progress }))
          aborts.current.set(x.item.key, u.abort)
          const file = await u.done
          if (!live.current.some((i) => i.key === x.item.key)) void call(`/api/files/${file.id}`, { method: 'DELETE' }).catch(() => {})
          else if (!kinds.includes(file.kind)) {
            void call(`/api/files/${file.id}`, { method: 'DELETE' }).catch(() => {})
            patch(x.item.key, { error: wrongKind })
          } else patch(x.item.key, { file, name: file.name, progress: 1 })
        } catch (e) {
          patch(x.item.key, { error: (e as Error).message })
        }
        aborts.current.delete(x.item.key)
      }
      return next()
    }
    void next()
    void next()
  }, [change, patch, kinds, wrongKind, max])

  const remove = (key: string) => { setNotice(''); change((old) => old.filter((i) => (i.key === key ? (drop(i), false) : true))) }
  const clear = () => { setNotice(''); live.current.forEach(drop); change(() => []); setGroups({}) }
  const move = (key: string, by: number) => change((old) => {
    const from = old.findIndex((i) => i.key === key)
    const to = from + by
    if (from < 0 || to < 0 || to >= old.length) return old
    const next = [...old]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
  })

  /** Starts one job per file. `settings` identifies the options, so finished files aren't converted twice. */
  const start = async (tool: string, op: string, todo: { item: Item; settings: string; options?: object }[], options: object) => {
    setNotice('')
    try {
      const jobs = await call<Job[]>('/api/jobs', { json: {
        op, options, files: todo.map((t) => t.item.file!.id),
        each: Object.fromEntries(todo.filter((t) => t.options).map((t) => [t.item.file!.id, t.options])),
        passwords: Object.fromEntries(todo.filter((t) => t.item.password).map((t) => [t.item.file!.id, t.item.password])),
      } })
      const by = new Map(todo.map((t, n) => [t.item.key, { job: jobs[n], settings: t.settings }]))
      change((old) => old.map((i) => (by.has(i.key) ? { ...i, runs: { ...i.runs, [tool]: by.get(i.key)! } } : i)))
    } catch (e) { setNotice((e as Error).message) }
  }

  /** Starts one job that combines all the files. */
  const startGroup = async (tool: string, op: string, list: Item[], options: object, settings: string) => {
    setNotice('')
    try {
      const [job] = await call<Job[]>('/api/jobs', { json: { op, options, files: list.map((i) => i.file!.id),
        passwords: Object.fromEntries(list.filter((i) => i.password).map((i) => [i.file!.id, i.password])) } })
      setGroups((g) => ({ ...g, [tool]: { job, settings } }))
    } catch (e) { setNotice((e as Error).message) }
  }

  const cancel = (job: Job) => void call(`/api/jobs/${job.id}/cancel`, { method: 'POST' }).catch(() => {})

  const activeIds = [...items.flatMap((i) => Object.values(i.runs)), ...Object.values(groups)].filter((r) => isActive(r.job)).map((r) => r.job.id).join(',')
  useEffect(() => {
    if (!activeIds) return
    let on = true
    let misses = 0
    const tick = async () => {
      try {
        const jobs = new Map((await call<Job[]>(`/api/jobs?ids=${activeIds}`)).map((j) => [j.id, j]))
        if (!on) return
        misses = 0
        const renew = (runs: Record<string, Run>) => Object.fromEntries(Object.entries(runs).map(([t, r]) => [t, jobs.has(r.job.id) ? { ...r, job: jobs.get(r.job.id)! } : r]))
        change((old) => old.map((i) => ({ ...i, runs: renew(i.runs) })))
        setGroups((g) => renew(g))
      } catch (e) {
        if (on && ++misses === 5) setNotice((e as Error).message)
      }
      if (on) timer = window.setTimeout(tick, 400)
    }
    let timer = window.setTimeout(tick, 250)
    return () => { on = false; clearTimeout(timer) }
  }, [activeIds, change])

  return { items, groups, notice, setNotice, add, remove, clear, move, patch, start, startGroup, cancel, kinds, max }
}
export type Batch = ReturnType<typeof useBatch>
