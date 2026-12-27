import { degrees, PDFDocument, PrintScaling } from '@cantoo/pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { type Progress, type Result, type Source, stem, UserError } from './engine'
import { canvas, open as openImage, toBlob, withDpi } from './images'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const ASSETS = { cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/' }
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const asPdf = (b: Uint8Array) => new Blob([b as BlobPart], { type: 'application/pdf' })

/** Opens a PDF for drawing. Also the judge of passwords, for every tool. */
async function view(file: Blob, password?: string) {
  const task = pdfjs.getDocument({ data: await bytes(file), password, isEvalSupported: false, enableXfa: false, ...ASSETS } as Parameters<typeof pdfjs.getDocument>[0])
  try { return await task.promise } catch (e) {
    void task.destroy()
    if ((e as Error).name === 'PasswordException') throw new UserError(password ? 'That password isn’t right.' : 'This PDF is locked. Enter its password first.', 'password')
    throw new UserError('This PDF is damaged and can’t be opened.', 'damaged')
  }
}

async function edit(src: Source, extract = false): Promise<PDFDocument> {
  const seen = await view(src.file, src.password)
  const allowed = await seen.getPermissions()
  void seen.loadingTask.destroy()
  const { MODIFY_CONTENTS, ASSEMBLE, COPY } = pdfjs.PermissionFlag
  // Someone who typed a password that opens the file may work on it. Otherwise the author's limits apply.
  if (allowed && !src.password && !(extract ? allowed.has(COPY) : allowed.has(MODIFY_CONTENTS) && allowed.has(ASSEMBLE)))
    throw new UserError('The author of this PDF has restricted it. Enter the owner password to continue.', 'password')
  try { return await PDFDocument.load(await bytes(src.file), { password: src.password ?? '', updateMetadata: false }) } catch (e) {
    console.error(e)
    throw new UserError('This PDF uses features that can’t be changed on a phone. Use the desktop app.', 'unsupported')
  }
}

async function finish(doc: PDFDocument, pages: number, password?: string): Promise<Blob> {
  const blob = asPdf(await doc.save())
  const check = await view(blob, password) // read the result back with a separate engine
  const got = check.numPages
  void check.loadingTask.destroy()
  if (got !== pages) throw new Error(`expected ${pages} pages, found ${got}`)
  return blob
}

async function draw(doc: pdfjs.PDFDocumentProxy, n: number, scaleFor: (w: number, h: number) => number) {
  const page = await doc.getPage(n)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: scaleFor(base.width, base.height) })
  const [c, g] = canvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)))
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, c.width, c.height)
  await page.render({ canvas: c, canvasContext: g, viewport }).promise
  page.cleanup()
  return c
}

export async function probe(file: File) {
  let doc
  try { doc = await view(file) } catch (e) {
    if ((e as UserError).code === 'password') return { info: { kind: 'pdf', format: 'pdf', locked: true, encrypted: true }, preview: undefined }
    throw e
  }
  const preview = await toBlob(await draw(doc, 1, (w, h) => 600 / Math.max(w, h)), 'image/webp', 0.85)
  const info = { kind: 'pdf', format: 'pdf', pages: doc.numPages, locked: false }
  void doc.loadingTask.destroy()
  return { info, preview }
}

export async function thumbs([src]: Source[], _o: unknown, progress: Progress, stopped: () => boolean): Promise<Result> {
  const doc = await view(src.file, src.password)
  const outputs = []
  for (let n = 1; n <= doc.numPages && !stopped(); n++) {
    outputs.push({ name: `${n}.jpg`, blob: await toBlob(await draw(doc, n, (w, h) => Math.min(260 / w, 340 / h)), 'image/jpeg', 0.8) })
    progress(n, doc.numPages)
  }
  void doc.loadingTask.destroy()
  return { outputs, info: { pages: outputs.length } }
}

async function pick(from: PDFDocument, list: { page: number; rotate: number }[]) {
  const out = await PDFDocument.create()
  const copied = await out.copyPages(from, list.map((p) => p.page - 1))
  copied.forEach((p, n) => {
    if (list[n].rotate) p.setRotation(degrees((p.getRotation().angle + list[n].rotate) % 360))
    out.addPage(p)
  })
  return finish(out, list.length)
}

export async function merge(list: Source[], _o: unknown, progress: Progress): Promise<Result> {
  if (list.length < 2) throw new UserError('Add at least two PDFs to merge.', 'options')
  const out = await PDFDocument.create()
  for (const [n, src] of list.entries()) {
    try {
      const doc = await edit(src)
      for (const p of await out.copyPages(doc, doc.getPageIndices())) out.addPage(p)
    } catch (e) {
      if (e instanceof UserError) throw new UserError(`${src.name}: ${e.message}`, e.code)
      throw e
    }
    progress(n + 1, list.length)
  }
  const pages = out.getPageCount()
  return { outputs: [{ name: 'merged.pdf', blob: await finish(out, pages) }], info: { pages } }
}

export async function pages([src]: Source[], o: any): Promise<Result> {
  if (!o.pages?.length) throw new UserError('Keep at least one page.', 'options')
  return { outputs: [{ name: `${stem(src.name)}-edited.pdf`, blob: await pick(await edit(src), o.pages) }], info: { pages: o.pages.length } }
}

function ranges(text: string, total: number): number[][] {
  const groups = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part)
    if (!m) throw new UserError(`“${part}” isn’t a page range. Use something like 1-3, 5.`, 'options')
    const a = +m[1], b = +(m[2] ?? m[1])
    if (a < 1 || b > total || a > b) throw new UserError(`“${part}” doesn’t fit this PDF, which has ${total} pages.`, 'options')
    return Array.from({ length: b - a + 1 }, (_, n) => a + n)
  })
  if (!groups.length) throw new UserError('Enter the pages you want, such as 1-3, 5.', 'options')
  return groups
}

export async function split([src]: Source[], o: any, progress: Progress, stopped: () => boolean): Promise<Result> {
  const doc = await edit(src)
  const total = doc.getPageCount()
  const step = o.mode === 'each' ? 1 : o.every
  const groups = o.mode === 'ranges' ? ranges(o.ranges, total)
    : Array.from({ length: Math.ceil(total / step) }, (_, n) => Array.from({ length: Math.min(step, total - n * step) }, (_, k) => n * step + k + 1))
  if (groups.length === 1 && groups[0].length === total) throw new UserError('These settings keep the PDF in one piece, so there’s nothing to split.', 'options')
  const pad = (n: number) => `${n}`.padStart(`${total}`.length, '0')
  const outputs = []
  for (const [n, g] of groups.entries()) {
    if (stopped()) break
    outputs.push({ name: `${stem(src.name)}-page-${pad(g[0])}${g.length > 1 ? '-' + pad(g[g.length - 1]) : ''}.pdf`, blob: await pick(doc, g.map((page) => ({ page, rotate: 0 }))) })
    progress(n + 1, groups.length)
  }
  return { outputs, info: { files: outputs.length } }
}

export async function protect([src]: Source[], o: any): Promise<Result> {
  if ((o.newPassword ?? '').length < 4) throw new UserError('Use a password with at least 4 characters.', 'options')
  const from = await edit(src)
  const doc = await PDFDocument.create()
  for (const p of await doc.copyPages(from, from.getPageIndices())) doc.addPage(p)
  const count = doc.getPageCount()
  doc.encrypt({ userPassword: o.newPassword, ownerPassword: o.newPassword })
  const blob = await finish(doc, count, o.newPassword)
  // Make sure it really is locked before calling it done.
  if (!(await view(blob).then(() => false, (e) => e.code === 'password'))) throw new Error('not locked')
  return { outputs: [{ name: `${stem(src.name)}-protected.pdf`, blob }], info: { pages: count } }
}

export async function unlock([src]: Source[]): Promise<Result> {
  const text = new TextDecoder('latin1').decode(await bytes(src.file))
  if (!src.info.locked && !text.includes('/Encrypt')) throw new UserError('This PDF has no password, so there’s nothing to remove.', 'options')
  const doc = await edit(src)
  const list = doc.getPageIndices().map((n) => ({ page: n + 1, rotate: 0 }))
  return { outputs: [{ name: `${stem(src.name)}-unlocked.pdf`, blob: await pick(doc, list) }], info: { pages: list.length } }
}

export async function toImages([src]: Source[], o: any, progress: Progress, stopped: () => boolean): Promise<Result> {
  const doc = await view(src.file, src.password)
  const allowed = await doc.getPermissions()
  if (allowed && !src.password && !allowed.has(pdfjs.PermissionFlag.COPY)) throw new UserError('The author of this PDF has restricted it. Enter the owner password to continue.', 'password')
  const total = doc.numPages
  const chosen = o.ranges ? [...new Set(ranges(o.ranges, total).flat())] : Array.from({ length: total }, (_, n) => n + 1)
  const outputs = []
  for (const [i, n] of chosen.entries()) {
    if (stopped()) break
    const c = await draw(doc, n, (w, h) => Math.min(o.dpi / 72, Math.sqrt(30_000_000 / (w * h))))
    const jpg = o.format === 'jpg'
    const blob = await toBlob(c, jpg ? 'image/jpeg' : 'image/png', 0.92)
    outputs.push({ name: `${stem(src.name)}-page-${`${n}`.padStart(`${total}`.length, '0')}.${o.format}`, blob: jpg ? await withDpi(blob, o.dpi) : blob })
    c.width = 0 // frees its memory straight away
    progress(i + 1, chosen.length)
  }
  void doc.loadingTask.destroy()
  return { outputs, info: { files: outputs.length } }
}

export async function fromImages(list: Source[], o: any, progress: Progress): Promise<Result> {
  const doc = await PDFDocument.create()
  const paper = ({ a4: [595.276, 841.89], letter: [612, 792] } as Record<string, [number, number]>)[o.paper]
  const margin = o.margin === false ? 0 : 28.35
  for (const [n, src] of list.entries()) {
    const im = await openImage(src.file)
    const [c, g] = canvas(im.width, im.height)
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(im, 0, 0)
    im.close()
    const pic = await doc.embedJpg(await bytes(await toBlob(c, 'image/jpeg', 0.94)))
    const [w, h] = [c.width, c.height]
    c.width = 0
    const size: [number, number] = !paper ? [w * 0.48, h * 0.48] : w > h ? [paper[1], paper[0]] : paper
    const room = paper ? margin : 0
    const s = Math.min((size[0] - 2 * room) / w, (size[1] - 2 * room) / h)
    doc.addPage(size).drawImage(pic, { x: (size[0] - w * s) / 2, y: (size[1] - h * s) / 2, width: w * s, height: h * s })
    progress(n + 1, list.length)
  }
  return { outputs: [{ name: list.length === 1 ? `${stem(list[0].name)}.pdf` : 'images.pdf', blob: await finish(doc, list.length) }], info: { pages: list.length } }
}

export async function sheetPdf(jpg: Blob, mm: [number, number]): Promise<Blob> {
  const doc = await PDFDocument.create()
  const [w, h] = mm.map((v) => (v / 25.4) * 72)
  doc.addPage([w, h]).drawImage(await doc.embedJpg(await bytes(jpg)), { x: 0, y: 0, width: w, height: h })
  doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  return finish(doc, 1)
}
