import { useEffect, useRef, useState } from 'react'
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { call, PHONE, type Status } from './api'
import { guessKind, useBatch, type Batch } from './batch'
import Home from './pages/Home'
import Images from './pages/Images'
import { OfficePage, WordPage } from './pages/Office'
import Passport from './pages/Passport'
import { PdfHome, PdfTool } from './pages/Pdf'
import { Alert } from './ui/controls'
import { Icon, type IconName } from './ui/icons'

const NAV = ([
  ['/', 'Home', 'home'], ['/images', 'Images', 'image'], ['/passport', 'Passport photos', 'person'],
  ['/pdf', 'PDF tools', 'pdf'], ['/office', 'Office to PDF', 'office'], ['/word', 'PDF to Word', 'swap'],
] as [string, string, IconName][]).filter(([to]) => !PHONE || (to !== '/office' && to !== '/word'))

const IMAGE_ONLY = 'This tool works with images only.'
const PDF_ONLY = 'This tool works with PDFs only.'

export default function App() {
  const [status, setStatus] = useState<Status | null>(null)
  const [problem, setProblem] = useState('')
  const [dragging, setDragging] = useState(false)
  const images = useBatch(['image'], IMAGE_ONLY)
  const passport = useBatch(['image'], IMAGE_ONLY, 1)
  const pdf = useBatch(['pdf'], PDF_ONLY)
  const pictures = useBatch(['image'], IMAGE_ONLY)
  const office = useBatch(['word', 'excel', 'powerpoint'], 'This tool works with Word, Excel and PowerPoint files only.')
  const word = useBatch(['pdf'], PDF_ONLY)
  const { pathname } = useLocation()
  const go = useNavigate()
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => { call<Status>('/api/status').then(setStatus, (e) => setProblem(e.message)) }, [])
  useEffect(() => { top.current?.scrollTo(0, 0) }, [pathname])

  const here: Batch | undefined = pathname.startsWith('/images') ? images : pathname === '/passport' ? passport
    : pathname === '/pdf/from-images' ? pictures : pathname.startsWith('/pdf') ? pdf : pathname === '/office' ? office : pathname === '/word' ? word : undefined

  /** From the home page, each file goes to the section that can use it. */
  const sort = (files: File[]) => {
    const groups: [string, Batch, File[]][] = [['/images', images, []], ['/pdf', pdf, []], ['/office', office, []]]
    const unknown: File[] = []
    for (const f of files) {
      const k = guessKind(f.name)
      if (!k) unknown.push(f)
      else groups[k === 'image' ? 0 : k === 'pdf' ? 1 : 2][2].push(f)
    }
    const used = groups.filter((g) => g[2].length)
    used.forEach(([, b, list]) => b.add(list))
    setProblem(unknown.length ? `Fyltrix can’t convert ${unknown.map((f) => f.name).slice(0, 3).join(', ')}${unknown.length > 3 ? ' and others' : ''}.` : '')
    if (used.length) go(used[0][0])
  }
  const receive = useRef(sort)
  receive.current = here ? here.add : sort

  useEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    let depth = 0
    const enter = (e: DragEvent) => { if (files(e)) { depth++; setDragging(true) } }
    const leave = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setDragging(false) } }
    const over = (e: DragEvent) => { if (files(e)) e.preventDefault() }
    const drop = (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      if (!document.querySelector('dialog[open]')) receive.current([...e.dataTransfer!.files])
    }
    const all = [['dragenter', enter], ['dragleave', leave], ['dragover', over], ['drop', drop]] as const
    all.forEach(([n, f]) => window.addEventListener(n, f))
    return () => all.forEach(([n, f]) => window.removeEventListener(n, f))
  }, [])

  return (
    <div className="flex h-full max-[760px]:flex-col">
      <nav aria-label="Tools" className="flex w-60 flex-none flex-col gap-1 overflow-y-auto px-4 pt-8 pb-6 max-[760px]:w-full max-[760px]:flex-row max-[760px]:overflow-x-auto max-[760px]:pt-[calc(env(safe-area-inset-top)+0.75rem)] max-[760px]:pb-2">
        <div className="flex items-center gap-3 px-4 pb-6 text-2xl font-bold max-[760px]:hidden"><img src="/icon.svg" alt="" className="h-9 w-9" />Fyltrix</div>
        {NAV.map(([to, name, icon]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `flex min-h-13 flex-none items-center gap-3.5 rounded-full px-4.5 font-medium ${isActive ? 'bg-brand-soft text-brand-deep' : 'hover:bg-[#e4e6ea]'}`}>
            <Icon name={icon} />{name}
          </NavLink>
        ))}
        <p className="mt-auto px-4.5 pt-6 text-sm text-sub max-[760px]:hidden">
          Everything stays on this computer. Working copies are deleted {status ? `after ${status.limits.retentionMinutes} minutes, or` : ''} when you close Fyltrix.
        </p>
        <p className="px-4.5 pt-3 text-sm text-sub max-[760px]:hidden">
          Made by <a href="https://github.com/MuhammadAfridi1" target="_blank" rel="noreferrer" className="hover:underline">Muhammad Saad Afridi</a> and <a href="https://github.com/Jawaria-Javid" target="_blank" rel="noreferrer" className="hover:underline">Jawaria Javid</a>
        </p>
      </nav>
      <div ref={top} className="min-w-0 flex-1 overflow-y-auto">
        {problem && <div className="px-6 pt-6"><Alert>{problem}</Alert></div>}
        <Routes>
          <Route path="/" element={<Home onFiles={sort} />} />
          <Route path="/images" element={<Images batch={images} />} />
          <Route path="/passport" element={<Passport batch={passport} />} />
          <Route path="/pdf" element={<PdfHome batch={pdf} />} />
          <Route path="/pdf/:tool" element={<PdfTool batch={pdf} pictures={pictures} />} />
          <Route path="/office" element={<OfficePage batch={office} status={status} />} />
          <Route path="/word" element={<WordPage batch={word} status={status} />} />
          <Route path="*" element={<Home onFiles={sort} />} />
        </Routes>
      </div>
      {dragging && <div aria-hidden className="pointer-events-none fixed inset-3 z-10 flex items-center justify-center rounded-[28px] border-4 border-brand bg-brand-soft/90 text-3xl font-medium text-brand-deep">Drop to add</div>}
    </div>
  )
}
