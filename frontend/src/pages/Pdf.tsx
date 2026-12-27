import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { outputUrl, PHONE, supports, type Job } from '../api'
import { isActive, type Batch, type Item } from '../batch'
import { Action, Alert, Choice, Field, Page, Primary, Secondary, Select, Tile } from '../ui/controls'
import { DropArea, FileTable, ListActions, MainAction, Overall, useSave } from '../ui/files'
import { Icon, type IconName } from '../ui/icons'

const TOOLS: Record<string, { title: string; text: string; icon: IconName }> = {
  merge: { title: 'Merge PDFs', text: 'Join files into one', icon: 'merge' },
  split: { title: 'Split a PDF', text: 'Make several files from one', icon: 'split' },
  pages: { title: 'Organise pages', text: 'Reorder, rotate, delete', icon: 'pages' },
  compress: { title: 'Compress', text: 'Make a PDF smaller', icon: 'shrink' },
  'to-images': { title: 'PDF to images', text: 'Save pages as JPG or PNG', icon: 'image' },
  'from-images': { title: 'Images to PDF', text: 'Put pictures in one PDF', icon: 'pdf' },
  protect: { title: 'Add a password', text: 'Lock a PDF', icon: 'lock' },
  unlock: { title: 'Remove a password', text: 'When you know the password', icon: 'unlock' },
}

const OPS: Record<string, string> = { merge: 'pdf.merge', split: 'pdf.split', pages: 'pdf.pages', compress: 'pdf.compress', 'to-images': 'pdf.to_images', 'from-images': 'pdf.from_images', protect: 'pdf.protect', unlock: 'pdf.unlock' }

export function PdfHome({ batch }: { batch: Batch }) {
  const n = batch.items.length
  return (
    <Page title="PDF tools" sub={n ? `${n} ${n === 1 ? 'PDF is' : 'PDFs are'} ready. Choose what to do.` : 'Choose what you want to do'} action={<ListActions batch={batch} />}>
      <Alert>{batch.notice}</Alert>
      <div className="flex flex-wrap gap-4">
        {Object.entries(TOOLS).filter(([id]) => supports(OPS[id])).map(([id, t]) => <Tile key={id} to={`/pdf/${id}`} icon={t.icon} colour="#c5221f" title={t.title} text={t.text} />)}
      </div>
    </Page>
  )
}

const PICTURES = PHONE ? 'JPG, PNG, WebP or BMP.' : 'JPG, PNG, WebP, BMP, TIFF or HEIC.'
const Back = () => <Link to="/pdf" className="-mb-3 inline-flex min-h-11 items-center gap-2 self-start font-medium text-brand hover:underline"><Icon name="left" size={20} />All PDF tools</Link>

export function PdfTool({ batch, pictures }: { batch: Batch; pictures: Batch }) {
  const { tool = '' } = useParams()
  if (tool === 'merge') return <Combine key={tool} batch={batch} id="merge" op="pdf.merge" least={2} verb="Merge" />
  if (tool === 'from-images') return <Combine key={tool} batch={pictures} id="from-images" op="pdf.from_images" least={1} verb="Make PDF from" />
  if (tool === 'pages') return <Organise batch={batch} />
  if (tool in TOOLS) return <Simple key={tool} batch={batch} tool={tool} />
  return <PdfHome batch={batch} />
}

/** Several files in, one file out. */
function Combine({ batch, id, op, least, verb }: { batch: Batch; id: string; op: string; least: number; verb: string }) {
  const [paper, setPaper] = useState('a4')
  const [margin, setMargin] = useState('yes')
  const save = useSave()
  const options = id === 'merge' ? {} : { paper, margin: margin === 'yes' }
  const list = batch.items.filter((i) => i.file)
  const settings = JSON.stringify([options, list.map((i) => [i.key, i.password])])
  const run = batch.groups[id]
  const job = run && (run.settings === settings || isActive(run.job)) ? run.job : undefined
  const adding = batch.items.some((i) => !i.file && !i.error)
  return (
    <Page title={TOOLS[id].title} sub="Files are joined from top to bottom" action={<ListActions batch={batch} />} aside={
      <>
        {id === 'merge' ? <p className="text-[15px] text-sub">Use the arrows in the list to change the order.</p> : <>
          <Choice label="Page size" value={paper} onChange={setPaper} options={[['a4', 'A4'], ['letter', 'Letter'], ['fit', 'Same as picture']]} />
          {paper !== 'fit' && <Choice label="White margin" value={margin} onChange={setMargin} options={[['yes', 'Yes'], ['no', 'No']]} />}
        </>}
        <Action>
          {job?.status === 'failed' && <p role="alert" className="text-[15px] text-bad">{job.error}</p>}
          {job?.status === 'done' && job.warnings!.map((w) => <p key={w} className="text-[15px] text-note">{w}</p>)}
          {isActive(job) ? <><Primary disabled>Working on {list.length} files</Primary><Secondary onClick={() => batch.cancel(job!)}>Cancel</Secondary></>
            : job?.status === 'done' ? <Primary onClick={() => save.run([job])}>Save PDF ({job.info!.pages} pages)</Primary>
              : <Primary disabled={list.length < least || adding} onClick={() => batch.startGroup(id, op, list, options, settings)}>{list.length < least ? (least === 2 ? 'Add at least 2 PDFs' : 'Add pictures first') : `${verb} ${list.length} ${list.length === 1 ? 'file' : 'files'}`}</Primary>}
          {save.message}
        </Action>
      </>
    }>
      <Back />
      <Alert>{batch.notice}</Alert>
      {batch.items.length ? <FileTable batch={batch} tool={`${id}-row`} reorder /> : <DropArea batch={batch} what={id === 'merge' ? 'Add the PDFs you want to join.' : PICTURES} />}
    </Page>
  )
}

/** One result (or set of results) for each PDF. */
function Simple({ batch, tool }: { batch: Batch; tool: string }) {
  const [mode, setMode] = useState('each')
  const [every, setEvery] = useState('2')
  const [ranges, setRanges] = useState('')
  const [quality, setQuality] = useState('balanced')
  const [format, setFormat] = useState('jpg')
  const [dpi, setDpi] = useState(200)
  const [only, setOnly] = useState('')
  const [pass, setPass] = useState('')
  const [again, setAgain] = useState('')
  const setup: Record<string, { op: string; verb: string; options: object; ok?: boolean }> = {
    split: { op: 'pdf.split', verb: 'Split', options: { mode, every: +every, ranges }, ok: mode === 'each' || (mode === 'every' ? +every >= 1 : !!ranges.trim()) },
    compress: { op: 'pdf.compress', verb: 'Compress', options: { quality } },
    'to-images': { op: 'pdf.to_images', verb: 'Convert', options: { format, dpi, ranges: only.trim() } },
    protect: { op: 'pdf.protect', verb: 'Lock', options: { newPassword: pass }, ok: pass.length >= 4 && pass === again },
    unlock: { op: 'pdf.unlock', verb: 'Unlock', options: {}, ok: batch.items.every((i) => !i.file?.locked || i.password) },
  }
  const s = setup[tool]
  const settingsFor = (i: Item) => JSON.stringify([s.options, i.password])
  return (
    <Page title={TOOLS[tool].title} sub={TOOLS[tool].text} action={<ListActions batch={batch} />} aside={
      <>
        {tool === 'split' && <>
          <Choice label="How to split" value={mode} onChange={setMode} options={[['each', 'Every page'], ['every', 'Equal parts'], ['ranges', 'My pages']]} />
          {mode === 'every' && <Field label="Pages in each file" type="number" min={1} value={every} onChange={(e) => setEvery(e.target.value)} />}
          {mode === 'ranges' && <Field label="Pages" placeholder="1-3, 5, 8-10" value={ranges} onChange={(e) => setRanges(e.target.value)} hint="Each part becomes its own file." />}
        </>}
        {tool === 'compress' && <>
          <Choice label="Make files" value={quality} onChange={setQuality} options={[['high', 'A bit smaller'], ['balanced', 'Smaller'], ['small', 'Smallest']]} />
          <p className="text-[15px] text-sub">Pictures are saved at a lower quality. Text stays sharp.</p>
        </>}
        {tool === 'to-images' && <>
          <Choice label="Save pages as" value={format} onChange={setFormat} options={[['jpg', 'JPG'], ['png', 'PNG']]} />
          <Choice label="Sharpness" value={dpi} onChange={setDpi} options={[[100, 'Screen'], [200, 'Good'], [300, 'Print']]} />
          <Field label="Pages" placeholder="All pages" value={only} onChange={(e) => setOnly(e.target.value)} hint="For example 1-3, 5. Leave empty for all." />
        </>}
        {tool === 'protect' && <>
          <Field label="New password" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} hint="At least 4 characters. If you forget it, it can’t be recovered." />
          <Field label="Type it again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          {again && pass !== again && <p className="-mt-3 text-[15px] text-bad">The passwords don’t match.</p>}
        </>}
        {tool === 'unlock' && <p className="text-[15px] text-sub">Type each file’s password in the list. Fyltrix can’t guess or break passwords.</p>}
        <MainAction batch={batch} tool={tool} settingsFor={settingsFor} verb={s.verb} disabled={s.ok === false}
          onStart={(todo) => batch.start(tool, s.op, todo.map((item) => ({ item, settings: settingsFor(item) })), s.options)} />
      </>
    }>
      <Back />
      <Alert>{batch.notice}</Alert>
      <Overall batch={batch} tool={tool} />
      {batch.items.length ? <FileTable batch={batch} tool={tool} settingsFor={settingsFor} /> : <DropArea batch={batch} what="Add the PDFs you want to work on." />}
    </Page>
  )
}

interface Sheet { page: number; rotate: number }

function Organise({ batch }: { batch: Batch }) {
  const usable = batch.items.filter((i) => i.file)
  const [picked, setPicked] = useState('')
  const item = usable.find((i) => i.key === picked) ?? usable[0]
  return item ? <Grid key={item.key} batch={batch} item={item} usable={usable} pick={setPicked} /> : (
    <Page title="Organise pages" sub="Reorder, rotate and delete pages" action={<ListActions batch={batch} />}>
      <Back />
      <Alert>{batch.notice}</Alert>
      {batch.items.length ? <FileTable batch={batch} tool="pages" /> : <DropArea batch={batch} what="Add the PDF you want to change." />}
    </Page>
  )
}

function Grid({ batch, item, usable, pick }: { batch: Batch; item: Item; usable: Item[]; pick: (k: string) => void }) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null)
  const [past, setPast] = useState<Sheet[][]>([])
  const [password, setPassword] = useState(item.password ?? '')
  const [drag, setDrag] = useState<number | null>(null)
  const save = useSave()
  const thumbs: Job | undefined = item.runs.thumbs?.job
  const total = thumbs?.outputs?.length ?? 0
  const locked = item.file!.locked && !item.password

  useEffect(() => {
    if (!locked && !item.runs.thumbs) void batch.start('thumbs', 'pdf.thumbs', [{ item, settings: '' }], {})
  }, [locked, item.runs.thumbs]) // eslint-disable-line
  useEffect(() => { if (total && !sheets) setSheets(Array.from({ length: total }, (_, n) => ({ page: n + 1, rotate: 0 }))) }, [total, sheets])

  const change = (next: Sheet[]) => { setPast([...past, sheets!]); setSheets(next) }
  const move = (from: number, to: number) => {
    if (!sheets || from === to || to < 0 || to >= sheets.length) return
    const next = [...sheets]
    next.splice(to, 0, ...next.splice(from, 1))
    change(next)
  }
  const settings = JSON.stringify(sheets)
  const run = item.runs.pages
  const job = run && (run.settings === settings || isActive(run.job)) ? run.job : undefined
  const touched = sheets && (sheets.length !== total || sheets.some((s, n) => s.page !== n + 1 || s.rotate))
  const tryPassword = () => batch.patch(item.key, { password, runs: { ...item.runs, thumbs: undefined as never } })
  const round = 'flex h-11 w-11 items-center justify-center rounded-full hover:bg-ground disabled:opacity-30'
  return (
    <Page title="Organise pages" sub={sheets ? `${sheets.length} of ${total} pages kept` : 'Reorder, rotate and delete pages'} action={<ListActions batch={batch} />} aside={
      <>
        {usable.length > 1 && <Select label="File" value={item.key} onChange={pick} options={usable.map((i) => [i.key, i.name])} />}
        <p className="text-[15px] text-sub">Drag pages into a new order, or use the buttons under each page. Your original file isn’t changed.</p>
        <div className="flex flex-wrap gap-2.5">
          <Secondary disabled={!sheets} onClick={() => change(sheets!.map((s) => ({ ...s, rotate: (s.rotate + 90) % 360 })))}>Rotate all</Secondary>
          <Secondary disabled={!past.length} onClick={() => { setSheets(past[past.length - 1]); setPast(past.slice(0, -1)) }}>Undo</Secondary>
        </div>
        <Action>
          {job?.status === 'failed' && <p role="alert" className="text-[15px] text-bad">{job.error}</p>}
          {job?.status === 'done' && job.warnings!.map((w) => <p key={w} className="text-[15px] text-note">{w}</p>)}
          {isActive(job) ? <Primary disabled>Working on it</Primary>
            : job?.status === 'done' ? <Primary onClick={() => save.run([job])}>Save PDF</Primary>
              : <Primary disabled={!touched || !sheets!.length} onClick={() => batch.start('pages', 'pdf.pages', [{ item, settings }], { pages: sheets })}>Make new PDF</Primary>}
          {save.message}
        </Action>
      </>
    }>
      <Back />
      <Alert>{batch.notice}</Alert>
      {locked || thumbs?.code === 'password' ? (
        <form onSubmit={(e) => { e.preventDefault(); tryPassword() }} className="flex max-w-md flex-col gap-4 rounded-[28px] bg-white p-7">
          <Field label={`${item.name} is locked. Enter its password.`} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          {thumbs?.error && <p role="alert" className="text-[15px] text-bad">{thumbs.error}</p>}
          <Primary type="submit" disabled={!password}>Open</Primary>
        </form>
      ) : thumbs?.status === 'failed' ? <Alert>{thumbs.error}</Alert>
        : !sheets ? <p role="status" className="rounded-[28px] bg-white p-7 text-sub">Loading pages{thumbs?.progress ? `, ${thumbs.progress.done} of ${thumbs.progress.total}` : ''}</p>
          : (
            <ol className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-4">
              {sheets.map((s, n) => (
                <li key={s.page} draggable onDragStart={(e) => { setDrag(n); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', `${s.page}`) }}
                  onDragOver={(e) => { if (drag !== null) e.preventDefault() }} onDrop={(e) => { if (drag !== null) { e.preventDefault(); move(drag, n) } setDrag(null) }} onDragEnd={() => setDrag(null)}
                  className={`flex cursor-grab flex-col items-center gap-2 rounded-3xl bg-white px-2 pt-4 pb-2 [content-visibility:auto] ${drag === n ? 'opacity-40' : ''}`}>
                  <div className="flex h-44 w-full items-center justify-center">
                    <img src={outputUrl(thumbs!.id, s.page - 1, true)} alt={`Page ${s.page}`} loading="lazy" draggable={false} className="max-h-40 max-w-36 border border-line" style={{ transform: `rotate(${s.rotate}deg)` }} />
                  </div>
                  <span className="text-sm font-medium">Page {s.page}</span>
                  <div className="flex">
                    <button type="button" className={round} aria-label={`Move page ${s.page} earlier`} disabled={n === 0} onClick={() => move(n, n - 1)}><Icon name="left" size={18} /></button>
                    <button type="button" className={round} aria-label={`Rotate page ${s.page}`} onClick={() => change(sheets.map((x, k) => (k === n ? { ...x, rotate: (x.rotate + 90) % 360 } : x)))}><Icon name="turn" size={18} /></button>
                    <button type="button" className={`${round} text-bad`} aria-label={`Delete page ${s.page}`} disabled={sheets.length === 1} onClick={() => change(sheets.filter((_, k) => k !== n))}><Icon name="close" size={18} /></button>
                    <button type="button" className={round} aria-label={`Move page ${s.page} later`} disabled={n === sheets.length - 1} onClick={() => move(n, n + 1)}><Icon name="right" size={18} /></button>
                  </div>
                </li>
              ))}
            </ol>
          )}
    </Page>
  )
}
