import { useRef } from 'react'
import { PHONE } from '../api'
import { accept } from '../batch'
import { Primary, Tile } from '../ui/controls'
import { Icon } from '../ui/icons'

export default function Home({ onFiles }: { onFiles: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <main className="flex flex-col gap-7 px-6 pt-14 pb-8">
      <h1 className="text-[44px] max-[600px]:text-[32px] leading-tight font-medium">What do you want to convert?</h1>
      <section aria-label="Add files" className="flex flex-col items-center justify-center gap-4 rounded-[28px] bg-white px-8 py-12 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-brand-soft text-brand"><Icon name="up" size={34} /></span>
        <p className="text-[22px] font-medium">{PHONE ? 'Add your files' : 'Drop your files here'}</p>
        <p className="text-sub">{PHONE ? 'Images and PDFs.' : 'Images, PDFs, Word, Excel and PowerPoint.'} Up to 10 files at a time.</p>
        <div><Primary onClick={() => input.current?.click()}>Choose files</Primary></div>
        <input ref={input} type="file" hidden multiple accept={accept(PHONE ? ['image', 'pdf'] : ['image', 'pdf', 'word', 'excel', 'powerpoint'])}
          onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f) }} />
      </section>
      <h2 className="text-xl font-medium">Or pick a tool</h2>
      <div className="flex flex-wrap gap-4">
        <Tile to="/images" icon="image" colour="#0b57d0" title="Images" text="Convert, resize, compress" />
        <Tile to="/passport" icon="person" colour="#00796b" title="Passport photos" text="Crop and print on A4" />
        <Tile to="/pdf" icon="pdf" colour="#c5221f" title="PDF tools" text="Merge, split, organise" />
        {!PHONE && <Tile to="/office" icon="office" colour="#b54708" title="Office to PDF" text="Word, Excel, PowerPoint" />}
        {!PHONE && <Tile to="/word" icon="swap" colour="#5b4bc4" title="PDF to Word" text="Make a PDF editable" />}
      </div>
    </main>
  )
}
