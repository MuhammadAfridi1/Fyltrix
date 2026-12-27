import { useState } from 'react'
import { PHONE } from '../api'
import type { Batch, Item } from '../batch'
import { Alert, Choice, Colour, Field, Page, Select, Switch } from '../ui/controls'
import { DropArea, FileTable, ListActions, MainAction, Overall } from '../ui/files'

type Tab = 'convert' | 'resize' | 'compress'
const FORMATS: [string, string][] = [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP'], ...(PHONE ? [] : [['bmp', 'BMP'], ['tiff', 'TIFF']] as [string, string][])]
const PRESETS: [string, string, [number, number, string, number]?][] = [
  ['custom', 'My own size'],
  ['a4', 'A4 page, 300 DPI', [210, 297, 'mm', 300]], ['a5', 'A5 page, 300 DPI', [148, 210, 'mm', 300]],
  ['4x6', '4 × 6 inch print', [4, 6, 'in', 300]], ['5x7', '5 × 7 inch print', [5, 7, 'in', 300]],
  ['square', 'Square post, 1080 × 1080', [1080, 1080, 'px', 300]], ['portrait', 'Portrait post, 1080 × 1350', [1080, 1350, 'px', 300]],
  ['story', 'Story, 1080 × 1920', [1080, 1920, 'px', 300]], ['thumb', 'YouTube thumbnail, 1280 × 720', [1280, 720, 'px', 300]],
  ['hd', 'Full HD, 1920 × 1080', [1920, 1080, 'px', 300]],
]

export default function Images({ batch }: { batch: Batch }) {
  const [tab, setTab] = useState<Tab>('convert')
  const [format, setFormat] = useState('jpg')
  const [resizeFormat, setResizeFormat] = useState('same')
  const [quality, setQuality] = useState('high')
  const [level, setLevel] = useState('balanced')
  const [background, setBackground] = useState('#ffffff')
  const [strip, setStrip] = useState(true)
  const [preset, setPreset] = useState('custom')
  const [size, setSize] = useState({ width: '1200', height: '', unit: 'px', dpi: '300' })
  const [fit, setFit] = useState('contain')

  const both = !!size.width && !!size.height
  const base = { stripMetadata: strip, background }
  const options = tab === 'convert' ? { ...base, format, quality }
    : tab === 'compress' ? { ...base, format: 'same', mode: 'compress', quality: level }
      : { ...base, format: resizeFormat, quality: 'high', resize: { width: +size.width || null, height: +size.height || null, unit: size.unit, dpi: +size.dpi || 300, fit: both ? fit : 'contain' } }
  const own = (i: Item) => (tab === 'convert' && i.format ? { format: i.format } : undefined)
  const settingsFor = (i: Item) => JSON.stringify({ ...options, ...own(i) })
  const dpi = +size.dpi
  const good = tab !== 'resize' || ((+size.width > 0 || +size.height > 0) && +size.width >= 0 && +size.height >= 0 && (size.unit === 'px' || (dpi >= 30 && dpi <= 1200)))

  const targets = batch.items.filter((i) => i.file).map((i) => (tab === 'convert' ? i.format ?? format : tab === 'compress' || resizeFormat === 'same' ? i.file!.format : resizeFormat))
  const files = batch.items.filter((i) => i.file)
  const fills = files.some((i, n) => i.file!.alpha && ['jpg', 'bmp'].includes(targets[n])) || (tab === 'resize' && both && fit === 'pad')

  const choose = (id: string) => {
    setPreset(id)
    const p = PRESETS.find((x) => x[0] === id)?.[2]
    if (p) { setSize({ width: `${p[0]}`, height: `${p[1]}`, unit: p[2], dpi: `${p[3]}` }); setFit('crop') }
  }
  const type = (k: keyof typeof size) => (e: { target: { value: string } }) => { setPreset('custom'); setSize({ ...size, [k]: e.target.value }) }

  const title = { convert: 'Convert images', resize: 'Resize images', compress: 'Compress images' }[tab]
  return (
    <Page title={title} sub={PHONE ? 'JPG, PNG, WebP and BMP' : 'JPG, PNG, WebP, BMP, TIFF and HEIC'} action={<ListActions batch={batch} />} aside={
      <>
        <Choice label="What to do" value={tab} onChange={setTab} options={[['convert', 'Convert'], ['resize', 'Resize'], ['compress', 'Compress']]} />
        {tab === 'convert' && <>
          <Choice label="Convert to" value={format} onChange={setFormat} options={FORMATS} />
          {targets.some((t) => t === 'jpg' || t === 'webp') || !targets.length ? <Choice label="Quality" value={quality} onChange={setQuality} options={[['high', 'High'], ['balanced', 'Balanced'], ['small', 'Small file']]} /> : null}
        </>}
        {tab === 'resize' && <>
          <Select label="Size" value={preset} onChange={choose} options={PRESETS.map((p) => [p[0], p[1]])} />
          <div className="flex gap-3">
            <Field label="Width" type="number" min={0} step="any" inputMode="decimal" placeholder="Auto" value={size.width} onChange={type('width')} />
            <Field label="Height" type="number" min={0} step="any" inputMode="decimal" placeholder="Auto" value={size.height} onChange={type('height')} />
          </div>
          {!both && <p className="-mt-4 text-sm text-sub">Leave one side empty to keep the picture’s shape.</p>}
          <Choice label="Measured in" value={size.unit} onChange={(unit) => { setPreset('custom'); setSize({ ...size, unit }) }} options={[['px', 'Pixels'], ['mm', 'mm'], ['cm', 'cm'], ['in', 'Inches']]} />
          {size.unit !== 'px' && <Field label="Print resolution (DPI)" type="number" min={30} max={1200} value={size.dpi} onChange={type('dpi')} hint="300 is right for most prints." />}
          {both && <Choice label="If the shape is different" value={fit} onChange={setFit} options={[['contain', 'Fit inside'], ['crop', 'Crop'], ['pad', 'Add a border'], ['stretch', 'Stretch']]} />}
          <Select label="Save as" value={resizeFormat} onChange={setResizeFormat} options={[['same', 'Same type as the original'], ...FORMATS]} />
        </>}
        {tab === 'compress' && <Choice label="Make files" value={level} onChange={setLevel} options={[['high', 'A bit smaller'], ['balanced', 'Smaller'], ['small', 'Smallest']]} />}
        {fills && <Colour label={tab === 'resize' && fit === 'pad' && both ? 'Border colour' : 'Fill transparent areas with'} value={background} onChange={setBackground} />}
        {PHONE ? <p className="text-[15px] text-sub">Location and camera data are always removed.</p> : <Switch label="Remove location and camera data" checked={strip} onChange={setStrip} />}
        <MainAction batch={batch} tool={tab} settingsFor={settingsFor} verb={{ convert: 'Convert', resize: 'Resize', compress: 'Compress' }[tab]} disabled={!good}
          onStart={(todo) => batch.start(tab, 'image.convert', todo.map((item) => ({ item, settings: settingsFor(item), options: own(item) })), options)} />
      </>
    }>
      <Alert>{batch.notice}</Alert>
      <Overall batch={batch} tool={tab} />
      {batch.items.length ? (
        <FileTable batch={batch} tool={tab} settingsFor={settingsFor} extra={tab !== 'convert' ? undefined : {
          title: 'Convert to',
          cell: (i) => (
            <select aria-label={`Convert ${i.name} to`} value={i.format ?? ''} onChange={(e) => batch.patch(i.key, { format: e.target.value || undefined })} className="min-h-11 rounded-xl border border-[#c3c6cc] bg-white px-2.5">
              <option value="">{FORMATS.find((f) => f[0] === format)![1]}</option>
              {FORMATS.filter((f) => f[0] !== format).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          ),
        }} />
      ) : <DropArea batch={batch} what={PHONE ? 'JPG, PNG, WebP or BMP.' : 'JPG, PNG, WebP, BMP, TIFF or HEIC.'} />}
    </Page>
  )
}
