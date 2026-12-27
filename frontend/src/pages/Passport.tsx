import { useEffect, useRef, useState } from 'react'
import { filePreview, jobPreview } from '../api'
import type { Batch, Item } from '../batch'
import { isActive } from '../batch'
import { Action, Alert, Choice, Field, Page, Primary, Secondary, Select } from '../ui/controls'
import { DropArea, ListActions, useSave } from '../ui/files'

interface Size { name: string; w: number; h: number; head?: [number, number]; pixels?: [number, number]; rule?: string; source?: string; unchecked?: string }
/** Head = chin to top of head, in mm. `source` is the official page. Use `rule` only for numbers read on that page on the date below. Otherwise use `unchecked`. */
const CHECKED = '27 December 2026'
const SIZES: Record<string, Size> = {
  general: { name: 'General, 35 × 45 mm', w: 35, h: 45 },
  us: { name: 'United States, 2 × 2 in', w: 50.8, h: 50.8, head: [25, 35], unchecked: 'Head 25 to 35 mm, chin to top. We couldn’t confirm this with the passport office.', source: 'https://travel.state.gov/en/passports/apply/help/photos.html' },
  uk: { name: 'United Kingdom, 35 × 45 mm', w: 35, h: 45, head: [29, 34], rule: 'Head 29 to 34 mm, chin to crown. Print rules only.', source: 'https://www.gov.uk/photos-for-passports/photo-requirements' },
  ca: { name: 'Canada, 50 × 70 mm', w: 50, h: 70, head: [31, 36], rule: 'Face 31 to 36 mm, chin to crown.', source: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html' },
  au: { name: 'Australia, 35 × 45 mm', w: 35, h: 45, head: [32, 36], unchecked: 'Face 32 to 36 mm, chin to crown. We couldn’t confirm this with the passport office.', source: 'https://www.passports.gov.au/help/passport-photos' },
  in: { name: 'India, 630 × 810 px upload', w: 35, h: 45, head: [36, 38.25], pixels: [630, 810], unchecked: 'Face fills 80 to 85% of the photo. This is the upload size; print sizes vary by office. We couldn’t confirm this with the passport office.', source: 'https://www.indembassybern.gov.in/docs/1764255598Guidelines%20for%20ICAO%20Compliant%20Photographs%20for%20Passport%20Application.pdf' },
  pk: { name: 'Pakistan, 35 × 45 mm', w: 35, h: 45, unchecked: 'The size comes from photo services, not the passport office. The head lines are a general guide.', source: 'https://onlinemrp.dgip.gov.pk/photo-requirements/' },
  custom: { name: 'My own size', w: 35, h: 45 },
}

export default function Passport({ batch }: { batch: Batch }) {
  const item = batch.items.find((i) => i.file)
  if (item) return <Editor key={item.key} batch={batch} item={item} />
  const failed = batch.items.find((i) => i.error)
  return (
    <Page title="Passport photos" sub="Crop a photo to an exact size and print it">
      <Alert>{failed ? `${failed.name}: ${failed.error}` : batch.notice}</Alert>
      {batch.items.length && !failed ? <p role="status" className="rounded-[28px] bg-white p-7 text-sub">Opening your photo</p>
        : failed ? <div><Secondary onClick={batch.clear}>Choose another photo</Secondary></div>
          : <DropArea batch={batch} what="Use a sharp, front-facing photo with a plain background." />}
    </Page>
  )
}

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b)

function Editor({ batch, item }: { batch: Batch; item: Item }) {
  const [sizeId, setSizeId] = useState('general')
  const [own, setOwn] = useState({ w: '35', h: '45' })
  const [paper, setPaper] = useState('a4')
  const [copies, setCopies] = useState('8')
  const [kind, setKind] = useState('pdf')
  const [zoom, setZoom] = useState(1)
  const [turn, setTurn] = useState(0)
  const [centre, setCentre] = useState({ x: 0.5, y: 0.5 })
  const [src, setSrc] = useState('')
  const save = useSave()
  const hold = useRef<{ px: number; py: number; x: number; y: number } | null>(null)
  const frame = useRef<HTMLDivElement>(null)

  const base = SIZES[sizeId]
  const size: Size = sizeId === 'custom' ? { ...base, w: +own.w, h: +own.h } : base
  const valid = size.w >= 10 && size.w <= 200 && size.h >= 10 && size.h <= 200
  const { w, h } = valid ? size : { w: 35, h: 45 }
  const ratio = size.pixels ? size.pixels[0] / size.pixels[1] : w / h

  // The preview is turned here; the real photo is turned the same way by the converter.
  useEffect(() => {
    const url = filePreview(item.file!.id)
    if (!turn) { setSrc(url); return }
    let on = true
    const im = new Image()
    im.onload = () => {
      const c = document.createElement('canvas')
      const side = turn % 180 !== 0
      c.width = side ? im.height : im.width
      c.height = side ? im.width : im.height
      const g = c.getContext('2d')!
      g.translate(c.width / 2, c.height / 2)
      g.rotate((turn * Math.PI) / 180)
      g.drawImage(im, -im.width / 2, -im.height / 2)
      if (on) setSrc(c.toDataURL('image/jpeg', 0.9))
    }
    im.src = url
    return () => { on = false }
  }, [turn, item.file])

  const side = turn % 180 !== 0
  const W = side ? item.file!.height! : item.file!.width!
  const H = side ? item.file!.width! : item.file!.height!
  const wide = W / H > ratio
  const cw = (wide ? (ratio * H) / W : 1) / zoom
  const ch = (wide ? 1 : W / (H * ratio)) / zoom
  const x = clamp(centre.x - cw / 2, 0, 1 - cw)
  const y = clamp(centre.y - ch / 2, 0, 1 - ch)
  const put = (nx: number, ny: number) => setCentre({ x: clamp(nx, 0, 1 - cw) + cw / 2, y: clamp(ny, 0, 1 - ch) + ch / 2 })

  const single = paper === 'single' || !!size.pixels
  const options = {
    crop: { x, y, w: cw, h: ch }, rotate: turn, widthMm: w, heightMm: h,
    ...(size.pixels ? { pixels: size.pixels } : { paper, copies: Math.max(1, Math.round(+copies) || 1), sheetFormat: kind }),
  }
  const settings = JSON.stringify(options)
  const run = item.runs.passport
  const job = run && (run.settings === settings || isActive(run.job)) ? run.job : undefined

  // Guide positions, as a share of the photo's height. Without an official rule, 70 to 80% is a common guide.
  const head = size.head ?? [h * 0.7, h * 0.8]
  const chin = 1 - ((h - (head[0] + head[1]) / 2) * 0.6) / h
  const band = [chin - head[1] / h, chin - head[0] / h]
  const pct = (v: number) => `${v * 100}%`

  return (
    <Page title="Passport photos" sub="Put the chin on the lower line and the top of the head inside the blue band" action={<ListActions batch={batch} />} aside={
      <>
        <div>
          <Select label="Photo size" value={sizeId} onChange={setSizeId} options={Object.entries(SIZES).map(([k, s]) => [k, s.name])} />
          {base.unchecked ? (
            <p className="mt-3 text-sm text-sub">{base.unchecked} Check the <a href={base.source} target="_blank" rel="noreferrer" className="font-medium text-brand underline">official page</a> before you print or upload.</p>
          ) : base.source ? (
            <p className="mt-3 text-sm text-sub">{base.rule} <a href={base.source} target="_blank" rel="noreferrer" className="font-medium text-brand underline">Official page</a>, checked {CHECKED}. Rules can change, so look before you print or upload.</p>
          ) : <p className="mt-3 text-sm text-sub">Not tied to a country. Check what your office asks for.</p>}
        </div>
        {sizeId === 'custom' && <div className="flex gap-3"><Field label="Width (mm)" type="number" min={10} max={200} value={own.w} onChange={(e) => setOwn({ ...own, w: e.target.value })} /><Field label="Height (mm)" type="number" min={10} max={200} value={own.h} onChange={(e) => setOwn({ ...own, h: e.target.value })} /></div>}
        {!size.pixels && <Choice label="Print on" value={paper} onChange={setPaper} options={[['a4', 'A4'], ['letter', 'Letter'], ['4x6', '4 × 6 in'], ['5x7', '5 × 7 in'], ['single', 'One photo']]} />}
        {!single && <>
          <Field label="Number of photos" type="number" min={1} max={100} value={copies} onChange={(e) => setCopies(e.target.value)} />
          <Choice label="Save sheet as" value={kind} onChange={setKind} options={[['pdf', 'PDF'], ['jpg', 'JPG']]} />
        </>}
        {job?.status === 'done' && !single && <img src={jobPreview(job.id)} alt={`Sheet with ${job.info!.count} photos`} className="max-h-60 self-center border border-line object-contain" />}
        <Action>
          {!valid && <p className="text-[15px] text-bad">Each side must be between 10 and 200 mm.</p>}
          {job?.status === 'failed' && <p role="alert" className="text-[15px] text-bad">{job.error}</p>}
          {job?.status === 'done' && <>
            {job.warnings!.map((t) => <p key={t} className="text-[15px] text-note">{t}</p>)}
            {!single && <p className="text-sm text-sub">Print at 100% or “Actual size”, or the photos will be the wrong size.</p>}
          </>}
          {isActive(job) ? <Primary disabled>Making your {single ? 'photo' : 'sheet'}</Primary>
            : job?.status === 'done' ? <Primary onClick={() => save.run([job])}>Save {single ? 'photo' : 'sheet'}</Primary>
              : <Primary disabled={!valid} onClick={() => batch.start('passport', 'passport.sheet', [{ item, settings }], options)}>Make {single ? 'photo' : 'sheet'}</Primary>}
          {save.message}
        </Action>
      </>
    }>
      <Alert>{batch.notice}</Alert>
      <div className="flex flex-col items-center gap-6 rounded-[28px] bg-white p-7">
        <div className="relative" style={{ width: `min(100%, calc(56vh * ${ratio}), 440px)` }}>
          <div ref={frame} role="application" tabIndex={0} aria-label="Photo frame. Drag or use the arrow keys to move the photo, plus and minus to zoom."
            className="relative w-full cursor-move touch-none overflow-hidden bg-soft select-none" style={{ aspectRatio: ratio }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); hold.current = { px: e.clientX, py: e.clientY, x, y } }}
            onPointerMove={(e) => { const s = hold.current; if (!s) return; const r = frame.current!.getBoundingClientRect(); put(s.x - ((e.clientX - s.px) / r.width) * cw, s.y - ((e.clientY - s.py) / r.height) * ch) }}
            onPointerUp={() => { hold.current = null }} onPointerCancel={() => { hold.current = null }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.05 : 0.01
              const d = ({ ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, number[]>)[e.key]
              if (d) { e.preventDefault(); put(x + d[0] * step * cw, y + d[1] * step * ch) }
              if (e.key === '+' || e.key === '=') setZoom(clamp(zoom + 0.05, 1, 4))
              if (e.key === '-') setZoom(clamp(zoom - 0.05, 1, 4))
            }}>
            {src && <img src={src} alt="Your photo" draggable={false} className="absolute max-w-none" style={{ width: pct(1 / cw), height: pct(1 / ch), left: pct(-x / cw), top: pct(-y / ch) }} />}
            <div aria-hidden className="absolute inset-x-0 border-y-2 border-dashed border-brand bg-brand/20" style={{ top: pct(band[0]), height: pct(band[1] - band[0]) }} />
            <div aria-hidden className="absolute inset-x-0 border-t-2 border-dashed border-brand" style={{ top: pct(chin) }} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
          <label className="flex items-center gap-3 font-medium">Zoom<input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZoom(+e.target.value)} className="h-11 w-52 accent-brand" /></label>
          <Secondary onClick={() => { setTurn((turn + 90) % 360); setCentre({ x: 0.5, y: 0.5 }) }}>Rotate</Secondary>
          <Secondary onClick={() => { setTurn(0); setZoom(1); setCentre({ x: 0.5, y: 0.5 }) }}>Reset</Secondary>
        </div>
      </div>
    </Page>
  )
}
