import { type Output, type Result, type Source, stem, UserError } from './engine'

const LIMIT = 50_000_000 // pixels, so ordinary phones don't run out of memory
const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const QUALITY: Record<string, number> = { high: 0.92, balanced: 0.8, small: 0.6 }

function kindOf(h: Uint8Array): string | null {
  const text = new TextDecoder('latin1').decode(h.slice(0, 16))
  if (h[0] === 0xff && h[1] === 0xd8) return 'jpg'
  if ((h[0] === 0x89 && text.slice(1, 4) === 'PNG')) return 'png'
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'webp'
  if (text.startsWith('BM')) return 'bmp'
  if (/^....ftyp(hei|hev|mif|msf)/s.test(text)) return 'heic'
  return null
}

export async function open(file: Blob): Promise<ImageBitmap> {
  let im: ImageBitmap
  try { im = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { throw new UserError('This image is damaged, or this phone can’t open its format.', 'damaged') }
  if (im.width * im.height > LIMIT) { im.close(); throw new UserError('This image is too large for a phone. Use the desktop app.', 'too_large') }
  return im
}

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  if (!g) throw new UserError('This phone doesn’t have enough memory for this image.', 'memory')
  g.imageSmoothingQuality = 'high'
  return [c, g]
}

export const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob>((resolve, reject) =>
  c.toBlob((b) => (b && b.type === type ? resolve(b) : reject(new Error(`could not write ${type}`))), type, quality))

/** Writes the print resolution into a JPEG header, so 35 mm prints as 35 mm. */
export async function withDpi(blob: Blob, dpi: number): Promise<Blob> {
  const b = new Uint8Array(await blob.arrayBuffer())
  if (b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46) { b[13] = 1; b[14] = b[16] = dpi >> 8; b[15] = b[17] = dpi & 255 }
  return new Blob([b], { type: 'image/jpeg' })
}

async function small(im: CanvasImageSource, w: number, h: number, side = 900): Promise<Blob> {
  const s = Math.min(1, side / Math.max(w, h))
  const [c, g] = canvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)))
  g.drawImage(im, 0, 0, c.width, c.height)
  return toBlob(c, 'image/webp', 0.82)
}

export async function probe(file: File, head: Uint8Array) {
  const format = kindOf(head)
  if (!format) throw new UserError('On a phone, Fyltrix opens JPG, PNG, WebP, BMP and PDF files.', 'unsupported')
  if (format === 'heic') throw new UserError('HEIC photos can’t be opened on Android. Use the desktop app for this one.', 'unsupported')
  const im = await open(file)
  const info = { kind: 'image', format, width: im.width, height: im.height, alpha: format === 'png' || format === 'webp' }
  const preview = await small(im, im.width, im.height)
  im.close()
  return { info, preview }
}

/** Shrinks in halves first; one big step makes phones' canvas output look jagged. */
function scaled(im: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, w: number, h: number): HTMLCanvasElement {
  let source: CanvasImageSource = im
  while (sw / w > 2 && sh / h > 2) {
    const [c, g] = canvas(Math.ceil(sw / 2), Math.ceil(sh / 2))
    g.drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height)
    source = c
    sx = sy = 0
    sw = c.width
    sh = c.height
  }
  const [c, g] = canvas(w, h)
  g.drawImage(source, sx, sy, sw, sh, 0, 0, w, h)
  return c
}

const pixels = (v: number, unit: string, dpi: number) => Math.round(unit === 'px' ? v : (v / ({ in: 1, cm: 2.54, mm: 25.4 } as Record<string, number>)[unit]) * dpi)

export async function convert([src]: Source[], o: any): Promise<Result> {
  const im = await open(src.file)
  const warnings: string[] = []
  let target: string = o.format
  if (target === 'same') {
    target = src.info.format
    if (target === 'bmp') { target = 'jpg'; warnings.push('BMP files can’t be saved on a phone, so this one became a JPG.') }
  }
  if (o.mode === 'compress' && target === 'png') { target = 'webp'; warnings.push('PNG can’t be made smaller on a phone, so this one became a WebP.') }
  if (!TYPES[target]) throw new UserError('Choose JPG, PNG or WebP.', 'options')
  let [w, h] = [im.width, im.height]
  let box = [0, 0, w, h]
  let page = [w, h]
  const r = o.resize
  if (r) {
    const dpi = r.dpi || 300
    let tw = r.width ? pixels(r.width, r.unit, dpi) : 0
    let th = r.height ? pixels(r.height, r.unit, dpi) : 0
    if (!tw && !th) throw new UserError('Enter a width or a height.', 'options')
    tw ||= Math.max(1, Math.round((w * th) / h))
    th ||= Math.max(1, Math.round((h * tw) / w))
    if (tw * th > LIMIT) throw new UserError('That size is too large for a phone.', 'too_large')
    const scale = r.fit === 'crop' || r.fit === 'stretch' ? Math.max(tw / w, th / h) : Math.min(tw / w, th / h)
    if (scale > 1.05) warnings.push(`The original is only ${w} × ${h} pixels, so the enlarged image may look soft.`)
    if (r.fit === 'crop') { const cw = tw / scale, ch = th / scale; box = [(w - cw) / 2, (h - ch) / 2, cw, ch] }
    if (r.fit === 'crop' || r.fit === 'stretch') [w, h] = page = [tw, th]
    else { w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale)); page = r.fit === 'pad' ? [tw, th] : [w, h] }
  }
  let out = scaled(im, box[0], box[1], box[2], box[3], w, h)
  if (target === 'jpg' || page[0] !== w || page[1] !== h) {
    const [c, g] = canvas(page[0], page[1])
    g.fillStyle = o.background ?? '#ffffff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(out, Math.round((page[0] - w) / 2), Math.round((page[1] - h) / 2))
    out = c
  }
  im.close()
  let blob = await toBlob(out, TYPES[target], QUALITY[o.quality])
  if (target === 'jpg' && r && r.unit !== 'px') blob = await withDpi(blob, r.dpi || 300)
  if (o.mode === 'compress' && blob.size >= src.file.size) warnings.push('This image is already compact, so it couldn’t be made smaller.')
  return { outputs: [{ name: `${stem(src.name)}.${target}`, blob }], warnings, info: { width: out.width, height: out.height }, preview: await small(out, out.width, out.height) }
}

const PAPER: Record<string, [number, number]> = { a4: [210, 297], letter: [215.9, 279.4], '4x6': [101.6, 152.4], '5x7': [127, 177.8] }
const MARGIN = 6
const GAP = 3
const px = (mm: number) => Math.round((mm / 25.4) * 300)

export async function passport([src]: Source[], o: any): Promise<Result> {
  const im = await open(src.file)
  const warnings: string[] = []
  const side = o.rotate % 180 !== 0
  const [turned, t] = canvas(side ? im.height : im.width, side ? im.width : im.height)
  t.fillStyle = '#ffffff'
  t.fillRect(0, 0, turned.width, turned.height)
  t.translate(turned.width / 2, turned.height / 2)
  t.rotate((o.rotate * Math.PI) / 180)
  t.drawImage(im, -im.width / 2, -im.height / 2)
  im.close()
  const [pw, ph]: number[] = o.pixels ?? [px(o.widthMm), px(o.heightMm)]
  const sw = o.crop.w * turned.width
  if (sw < pw * 0.8) warnings.push('The cropped area is small, so the photo may look soft in print. Use a larger original if you can.')
  const photo = scaled(turned, o.crop.x * turned.width, o.crop.y * turned.height, sw, o.crop.h * turned.height, pw, ph)
  const name = stem(src.name)
  if (o.pixels || o.paper === 'single') {
    const blob = await withDpi(await toBlob(photo, 'image/jpeg', 0.95), 300)
    return { outputs: [{ name: `${name}-photo.jpg`, blob }], warnings, info: { count: 1 }, preview: await small(photo, pw, ph) }
  }
  let best = { size: PAPER[o.paper], cols: 0, rows: 0 }
  for (const size of [PAPER[o.paper], [...PAPER[o.paper]].reverse() as [number, number]]) {
    const cols = Math.floor((size[0] - 2 * MARGIN + GAP) / (o.widthMm + GAP))
    const rows = Math.floor((size[1] - 2 * MARGIN + GAP) / (o.heightMm + GAP))
    if (cols * rows > best.cols * best.rows) best = { size, cols, rows }
  }
  const { size, cols, rows } = best
  if (!(cols * rows > 0)) throw new UserError('This photo is too large for that paper.', 'options')
  const count = Math.min(o.copies, cols * rows)
  if (count < o.copies) warnings.push(`Only ${count} photos of this size fit on the sheet.`)
  const [sheet, g] = canvas(px(size[0]), px(size[1]))
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, sheet.width, sheet.height)
  g.strokeStyle = '#b0b0b0'
  const left = (size[0] - (cols * o.widthMm + (cols - 1) * GAP)) / 2
  for (let n = 0; n < count; n++) {
    const x = px(left + (n % cols) * (o.widthMm + GAP))
    const y = px(MARGIN + Math.floor(n / cols) * (o.heightMm + GAP))
    g.drawImage(photo, x, y)
    g.strokeRect(x - 0.5, y - 0.5, pw + 1, ph + 1)
  }
  const jpg = await withDpi(await toBlob(sheet, 'image/jpeg', 0.95), 300)
  let out: Output = { name: `${name}-sheet.jpg`, blob: jpg }
  if (o.sheetFormat !== 'jpg') {
    const { sheetPdf } = await import('./pdf')
    out = { name: `${name}-sheet.pdf`, blob: await sheetPdf(jpg, size) }
  }
  return { outputs: [out], warnings, info: { count, fits: cols * rows }, preview: await small(sheet, sheet.width, sheet.height, 1200) }
}
