import { useRef, useState, type ReactNode } from 'react'
import { desktop, filePreview, jobPreview, outputUrl, PHONE, sizeText, type Job, type SaveResult } from '../api'
import { accept, isActive, type Batch, type Item } from '../batch'
import { Action, Primary, Secondary, TextButton } from './controls'
import { Icon } from './icons'

export function DropArea({ batch, what }: { batch: Batch; what: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <section aria-label="Add files" className="flex min-h-75 flex-1 flex-col items-center justify-center gap-4 rounded-[28px] bg-white px-8 py-12 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-brand-soft text-brand"><Icon name="up" size={34} /></span>
      <p className="text-[22px] font-medium">{PHONE ? 'Add' : 'Drop'} {batch.max === 1 ? 'a file' : 'files'}{PHONE ? '' : ' here'}</p>
      <p className="max-w-md text-sub">{what}{batch.max > 1 && ` Up to ${batch.max} at a time.`}</p>
      <div><Primary onClick={() => input.current?.click()}>Choose {batch.max === 1 ? 'a file' : 'files'}</Primary></div>
      <Picker inputRef={input} batch={batch} />
    </section>
  )
}

const Picker = ({ inputRef, batch }: { inputRef: React.RefObject<HTMLInputElement | null>; batch: Batch }) => (
  <input ref={inputRef} type="file" hidden multiple={batch.max > 1} accept={accept(batch.kinds)}
    onChange={(e) => { batch.add([...(e.target.files ?? [])]); e.target.value = '' }} />
)

export function ListActions({ batch }: { batch: Batch }) {
  const input = useRef<HTMLInputElement>(null)
  if (!batch.items.length) return null
  return (
    <div className="flex flex-wrap gap-2.5">
      {batch.items.length < batch.max && <Secondary onClick={() => input.current?.click()}>Add files</Secondary>}
      <Secondary onClick={batch.clear}>{batch.max === 1 ? 'Change photo' : 'Clear list'}</Secondary>
      <Picker inputRef={input} batch={batch} />
    </div>
  )
}

const jobText = (j: Job) =>
  j.status === 'queued' ? 'Waiting'
    : j.status === 'running' ? (j.progress && j.progress.total > 1 ? `${j.progress.done} of ${j.progress.total}` : 'Converting')
      : j.status === 'done' ? 'Done' : j.status === 'cancelled' ? 'Cancelled' : j.status === 'gone' ? 'Expired' : 'Failed'

const describe = (i: Item) => {
  const f = i.file
  if (!f) return sizeText(i.size)
  const more = f.kind === 'image' ? `${f.width} × ${f.height}` : f.pages ? `${f.pages} ${f.pages === 1 ? 'page' : 'pages'}` : ''
  return more ? `${sizeText(f.size)}, ${more}` : sizeText(f.size)
}

export function FileTable({ batch, tool, settingsFor, extra, reorder, needsPassword = true }: {
  batch: Batch; tool: string; settingsFor?: (i: Item) => string; extra?: { title: string; cell: (i: Item) => ReactNode }; reorder?: boolean; needsPassword?: boolean
}) {
  const [zoom, setZoom] = useState<Item | null>(null)
  const save = useSave()
  return (
    <div className="overflow-x-auto rounded-[28px] bg-white">
      <table className="files w-full min-w-140 border-collapse text-[15px]">
        <thead>
          <tr className="border-b border-line text-left text-sm text-sub">
            <th scope="col" className="h-12 pr-2 pl-6 font-medium">File</th>
            {extra && <th scope="col" className="px-2 font-medium">{extra.title}</th>}
            <th scope="col" className="w-32 px-2 font-medium">Status</th>
            <th scope="col" className="w-44 pr-6 pl-2 text-right font-medium">Action</th>
          </tr>
        </thead>
        <tbody>
          {batch.items.map((i, n) => {
            const run = i.runs[tool]
            const job = run && (!settingsFor || run.settings === settingsFor(i) || isActive(run.job)) ? run.job : undefined
            const out = job?.status === 'done' ? job.outputs! : []
            const bad = i.error ?? (job?.status === 'failed' ? job.error : null)
            const locked = needsPassword && i.file && (i.file.locked || job?.code === 'password')
            const notes = [...(i.file?.note ? [i.file.note] : []), ...(job?.warnings ?? [])]
            const colour = bad ? 'text-bad' : job?.status === 'done' ? 'text-good' : isActive(job) || !i.file ? 'text-brand' : 'text-sub'
            const seen = i.file?.preview
            return (
              <tr key={i.key} className="border-b border-line last:border-0">
                <th scope="row" className="py-2 pr-2 pl-6 text-left font-medium">
                  <div className="flex items-center gap-3.5">
                    {seen ? (
                      <button type="button" aria-label={`Look at ${i.name}`} onClick={() => setZoom(i)} className="h-11 w-11 flex-none overflow-hidden rounded-xl bg-ground">
                        <img src={filePreview(i.file!.id)} alt="" className="h-full w-full object-cover" />
                      </button>
                    ) : <span className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-ground text-sub"><Icon name={i.file?.locked ? 'lock' : i.file?.kind === 'pdf' ? 'pdf' : i.file && i.file.kind !== 'image' ? 'office' : 'pdf'} /></span>}
                    <div className="min-w-0">
                      <div className="break-words">{i.name}</div>
                      <div className="text-sm font-normal text-sub">{describe(i)}{out.length === 1 && `. New size ${sizeText(out[0].size)}`}{out.length > 1 && `. ${out.length} files made`}</div>
                    </div>
                  </div>
                  {bad && <p className="mt-1.5 text-sm font-normal text-bad">{bad}</p>}
                  {notes.map((w) => <p key={w} className="mt-1.5 text-sm font-normal text-note">{w}</p>)}
                  {locked && (
                    <label className="mt-2 mb-1 flex flex-wrap items-center gap-2 text-sm font-normal">Password
                      <input type="password" autoComplete="off" value={i.password ?? ''} onChange={(e) => batch.patch(i.key, { password: e.target.value })} className="min-h-11 w-52 rounded-xl border border-[#74777f] px-3 text-base" />
                    </label>
                  )}
                </th>
                {extra && <td className="px-2">{i.file && extra.cell(i)}</td>}
                <td className={`px-2 font-medium ${colour}`} aria-live="polite">
                  {i.error ? 'Not added' : !i.file ? (i.progress < 1 ? `Adding ${Math.round(i.progress * 100)}%` : 'Checking') : job ? jobText(job) : 'Ready'}
                </td>
                <td className="pr-6 pl-2 text-right whitespace-nowrap">
                  {reorder && (
                    <>
                      <button type="button" aria-label={`Move ${i.name} up`} disabled={n === 0} onClick={() => batch.move(i.key, -1)} className="h-11 w-11 rounded-full align-middle hover:bg-ground disabled:opacity-30"><Icon name="up" size={20} /></button>
                      <button type="button" aria-label={`Move ${i.name} down`} disabled={n === batch.items.length - 1} onClick={() => batch.move(i.key, 1)} className="mr-2 h-11 w-11 rounded-full align-middle hover:bg-ground disabled:opacity-30"><Icon name="down" size={20} /></button>
                    </>
                  )}
                  {out.length > 0 && <TextButton className="mr-4" aria-label={`Save ${i.name}`} onClick={() => save.run([job!])}>Save</TextButton>}
                  {isActive(job)
                    ? <TextButton aria-label={`Cancel ${i.name}`} onClick={() => batch.cancel(job!)}>Cancel</TextButton>
                    : <TextButton aria-label={`Remove ${i.name}`} onClick={() => batch.remove(i.key)}>Remove</TextButton>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {save.message && <div className="border-t border-line px-6 py-3">{save.message}</div>}
      {zoom && <Compare item={zoom} job={zoom.runs[tool]?.job} onClose={() => setZoom(null)} />}
    </div>
  )
}

function Compare({ item, job, onClose }: { item: Item; job?: Job; onClose: () => void }) {
  const after = job?.status === 'done' && job.info?.preview
  const Pic = ({ src, label }: { src: string; label: string }) => (
    <figure className="flex min-w-0 flex-1 flex-col gap-3">
      <img src={src} alt={label} className="max-h-[62vh] min-h-0 w-full rounded-2xl bg-[repeating-conic-gradient(#dfe1e6_0_25%,#fff_0_50%)] bg-[length:20px_20px] object-contain" />
      <figcaption className="text-center text-[15px]">{label}</figcaption>
    </figure>
  )
  return (
    <dialog ref={(d) => { if (d && !d.open) d.showModal() }} onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="m-auto w-[min(960px,92vw)] rounded-[28px] bg-white p-6 text-ink backdrop:bg-black/50">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="min-w-0 text-xl font-medium break-words">{item.name}</h2>
        <button type="button" aria-label="Close" onClick={(e) => e.currentTarget.closest('dialog')!.close()} className="flex h-11 w-11 flex-none items-center justify-center rounded-full hover:bg-ground"><Icon name="close" /></button>
      </div>
      <div className="flex gap-5">
        <Pic src={filePreview(item.file!.id)} label={`Original, ${describe(item)}`} />
        {after && <Pic src={jobPreview(job!.id)} label={`New, ${sizeText(job!.outputs![0].size)}, ${job!.info!.width} × ${job!.info!.height}`} />}
      </div>
    </dialog>
  )
}

/** Saves results through the system's own save window. */
export function useSave() {
  const [result, setResult] = useState<SaveResult>(null)
  const run = async (jobs: Job[], zip = false) => {
    setResult(null)
    const outputs = jobs.flatMap((j) => j.outputs!.map((o, n) => ({ ...o, job: j.id, n })))
    if (!desktop) { // only when working on the screens in a browser
      for (const o of outputs) { const a = document.createElement('a'); a.href = outputUrl(o.job, o.n); a.download = o.name; a.click() }
      return
    }
    const ids = jobs.map((j) => j.id)
    setResult(zip ? await desktop.saveZip(ids, 'Fyltrix files.zip') : outputs.length === 1 ? await desktop.saveFile(ids[0], outputs[0].name) : await desktop.saveAll(ids))
  }
  const message = !result ? null : result.error
    ? <p role="alert" className="text-[15px] text-bad">{result.error}</p>
    : <p role="status" className="text-[15px]">{result.count === 1 ? 'Saved' : `${result.count} files saved`} to <span className="break-all">{result.path}</span>. <TextButton className="ml-1" onClick={() => desktop!.show(result.path!)}>{PHONE ? 'Share' : 'Show in folder'}</TextButton></p>
  return { run, message }
}

/** The one main button: convert what's new, or save what's finished. */
export function MainAction({ batch, tool, settingsFor, onStart, verb, disabled, hint }: {
  batch: Batch; tool: string; settingsFor: (i: Item) => string; onStart: (todo: Item[]) => void; verb: string; disabled?: boolean; hint?: string
}) {
  const save = useSave()
  const ready = batch.items.filter((i) => i.file)
  const adding = batch.items.some((i) => !i.file && !i.error)
  const active = ready.filter((i) => isActive(i.runs[tool]?.job))
  const todo = ready.filter((i) => { const r = i.runs[tool]; return !r || (!isActive(r.job) && (r.settings !== settingsFor(i) || r.job.status === 'cancelled' || r.job.status === 'gone')) })
  const done = ready.filter((i) => i.runs[tool]?.job.status === 'done' && i.runs[tool].settings === settingsFor(i)).map((i) => i.runs[tool].job)
  const count = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`
  const made = done.reduce((n, j) => n + j.outputs!.length, 0)
  return (
    <Action>
      {hint && !active.length && todo.length > 0 && <p className="text-sm text-sub">{hint}</p>}
      {active.length ? <Primary disabled>Working on {count(active.length)}</Primary>
        : todo.length || !done.length ? <Primary disabled={!todo.length || adding || disabled} onClick={() => onStart(todo)}>{adding ? 'Adding files' : todo.length ? `${verb} ${count(todo.length)}` : verb}</Primary>
          : <Primary onClick={() => save.run(done)}>Save {count(made)}</Primary>}
      {!active.length && !todo.length && made > 1 && !PHONE && <Secondary onClick={() => save.run(done, true)}>Save as one ZIP</Secondary>}
      {save.message}
    </Action>
  )
}

export const Overall = ({ batch, tool }: { batch: Batch; tool: string }) => {
  const runs = batch.items.map((i) => i.runs[tool]?.job).filter((j) => j)
  if (!runs.some(isActive) || runs.length < 2) return null
  const done = runs.filter((j) => !isActive(j)).length
  return (
    <div role="progressbar" aria-label="Files finished" aria-valuemin={0} aria-valuemax={runs.length} aria-valuenow={done} className="h-2 flex-none overflow-hidden rounded bg-[#d5d8de]">
      <div className="h-2 rounded bg-brand" style={{ width: `${(done / runs.length) * 100}%` }} />
    </div>
  )
}
