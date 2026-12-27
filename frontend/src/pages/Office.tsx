import { useState } from 'react'
import type { Status } from '../api'
import type { Batch, Item } from '../batch'
import { Alert, Page, Switch } from '../ui/controls'
import { DropArea, FileTable, ListActions, MainAction, Overall } from '../ui/files'

const NAMES = { word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint' } as const

export function OfficePage({ batch, status }: { batch: Batch; status: Status | null }) {
  const [fitWidth, setFit] = useState(true)
  const missing = status ? (Object.keys(NAMES) as (keyof typeof NAMES)[]).filter((k) => !status.office[k]) : []
  const sheets = batch.items.some((i) => i.file?.kind === 'excel')
  const settingsFor = (i: Item) => (i.file?.kind === 'excel' ? `fit:${fitWidth}` : 'std')
  return (
    <Page title="Office to PDF" sub="Word, Excel and PowerPoint files become PDFs" action={<ListActions batch={batch} />} aside={
      <>
        <h2 className="text-xl font-medium">How it works</h2>
        <p className="text-[15px] text-sub">{status?.office.word === 'office' ? 'Fyltrix uses the Microsoft Office on this computer, so the PDF looks the way Office prints it.' : 'Fyltrix uses LibreOffice on this computer. Some layouts may differ slightly from Microsoft Office.'} Your originals aren’t changed, and macros never run.</p>
        {(sheets || !batch.items.length) && <Switch label="Fit all spreadsheet columns on one page width" checked={fitWidth} onChange={setFit} />}
        <MainAction batch={batch} tool="office" settingsFor={settingsFor} verb="Convert" hint="Files are converted one after another. This can take a little while."
          onStart={(todo) => batch.start('office', 'office.to_pdf', todo.map((item) => ({ item, settings: settingsFor(item) })), { fitWidth })} />
      </>
    }>
      {missing.length > 0 && <Alert>{missing.map((k) => NAMES[k]).join(', ')} files can’t be converted yet. Install Microsoft Office or LibreOffice (free), then open Fyltrix again.</Alert>}
      <Alert>{batch.notice}</Alert>
      <Overall batch={batch} tool="office" />
      {batch.items.length ? <FileTable batch={batch} tool="office" settingsFor={settingsFor} needsPassword={false} /> : <DropArea batch={batch} what="DOC, DOCX, XLS, XLSX, PPT or PPTX." />}
    </Page>
  )
}

export function WordPage({ batch, status }: { batch: Batch; status: Status | null }) {
  const settingsFor = (i: Item) => `std${i.password ?? ''}`
  if (status && !status.office.pdf_to_word)
    return <Page title="PDF to Word" sub="Make a PDF editable"><Alert>This tool needs Microsoft Word for Windows on this computer.</Alert></Page>
  return (
    <Page title="PDF to Word" sub="Turns a PDF into a Word file you can edit" action={<ListActions batch={batch} />} aside={
      <>
        <h2 className="text-xl font-medium">What to expect</h2>
        <ul className="flex list-disc flex-col gap-2.5 pl-5 text-[15px] text-sub">
          <li>Letters, reports and simple tables usually convert well.</li>
          <li>Complex layouts, forms and unusual fonts may need fixing in Word.</li>
          <li>Scanned pages can’t be converted, because they’re pictures of text.</li>
        </ul>
        <MainAction batch={batch} tool="word" settingsFor={settingsFor} verb="Convert"
          onStart={(todo) => batch.start('word', 'pdf.to_word', todo.map((item) => ({ item, settings: settingsFor(item) })), {})} />
      </>
    }>
      <Alert>{batch.notice}</Alert>
      <Overall batch={batch} tool="word" />
      {batch.items.length ? <FileTable batch={batch} tool="word" settingsFor={settingsFor} /> : <DropArea batch={batch} what="PDFs with real text, not scans." />}
    </Page>
  )
}
