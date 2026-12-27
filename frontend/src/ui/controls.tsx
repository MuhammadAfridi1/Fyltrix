import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './icons'

type B = ButtonHTMLAttributes<HTMLButtonElement>
export const Primary = ({ className = '', ...p }: B) => (
  <button type="button" {...p} className={`min-h-13 w-full rounded-full bg-brand px-7 font-medium text-white hover:bg-brand-deep disabled:bg-[#c9ccd2] disabled:text-[#4c5058] ${className}`} />
)
export const Secondary = ({ className = '', ...p }: B) => (
  <button type="button" {...p} className={`min-h-12 rounded-full bg-soft px-5.5 text-[15px] font-medium hover:bg-[#d2d5db] disabled:text-[#6b6f77] ${className}`} />
)
export const TextButton = ({ className = '', ...p }: B) => (
  <button type="button" {...p} className={`min-h-11 rounded-lg text-[15px] font-medium text-brand hover:underline ${className}`} />
)

export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const name = useId()
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, text]) => (
          <label key={v} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-[#c3c6cc] bg-white px-4.5 text-[15px] font-medium hover:bg-ground has-checked:border-brand has-checked:bg-brand-soft has-checked:text-brand-deep has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand">
            <input type="radio" name={name} className="sr-only" checked={v === value} onChange={() => onChange(v)} />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 leading-snug font-medium">
      {label}
      <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

const box = 'min-h-12 w-full rounded-2xl border border-[#74777f] bg-white px-4 text-base'
export function Field({ label, hint, ...p }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="mb-2 block text-[15px] font-medium">{label}</label>
      <input id={id} aria-describedby={hint ? id + 'h' : undefined} {...p} className={box} />
      {hint && <p id={id + 'h'} className="mt-2 text-sm text-sub">{hint}</p>}
    </div>
  )
}
export function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-3 block font-medium">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={box}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  )
}

export const Colour = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
  <div>
    <Choice label={label} value={value === '#ffffff' ? 'w' : value === '#000000' ? 'b' : 'o'} options={[['w', 'White'], ['b', 'Black'], ['o', 'Other']]}
      onChange={(v) => onChange(v === 'w' ? '#ffffff' : v === 'b' ? '#000000' : '#7aa7e8')} />
    {value !== '#ffffff' && value !== '#000000' && (
      <label className="mt-3 flex items-center gap-3 text-[15px]"><input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-16" />Pick a colour</label>
    )}
  </div>
)

export const Page = ({ title, sub, action, children, aside }: { title: string; sub: ReactNode; action?: ReactNode; children: ReactNode; aside?: ReactNode }) => (
  <div className="flex min-h-full flex-wrap">
    <main className="flex min-w-0 flex-[999_1_480px] flex-col gap-5 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h1 className="text-4xl leading-tight max-[600px]:text-[28px] font-medium">{title}</h1><p className="mt-2 text-sub">{sub}</p></div>
        {action}
      </div>
      {children}
    </main>
    {aside && (
      <aside aria-label="Settings" className="flex flex-[1_0_330px] flex-col py-8 pr-6 max-[900px]:pl-6">
        <div className="flex flex-col min-[901px]:sticky min-[901px]:top-8 min-[901px]:min-h-[min(calc(100vh-4rem),46rem)] gap-7 overflow-y-auto rounded-[28px] bg-white px-6 py-6.5 min-[901px]:max-h-[calc(100vh-4rem)]">{aside}</div>
      </aside>
    )}
  </div>
)

export const Tile = ({ to, icon, colour, title, text }: { to: string; icon: IconName; colour: string; title: string; text: string }) => (
  <Link to={to} className="flex min-h-26 flex-[1_1_260px] items-center gap-4.5 rounded-[28px] bg-white px-5.5 py-5 hover:bg-[#fafbfc]">
    <span className="flex h-14 w-14 flex-none items-center justify-center rounded-[20px] text-white" style={{ background: colour }}><Icon name={icon} size={28} /></span>
    <span><span className="block text-lg font-medium">{title}</span><span className="block text-[15px] text-sub">{text}</span></span>
  </Link>
)

/** The bottom of the settings panel. It stays in view while the settings scroll. */
export const Action = ({ children }: { children: ReactNode }) => <div className="sticky bottom-[-1.625rem] mt-auto -mb-6.5 flex flex-col gap-3 bg-white pt-3 pb-6.5">{children}</div>

export const Alert = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="rounded-2xl bg-[#fdeccb] px-5 py-3.5 text-[15px] text-[#5c3900]">{children}</p> : null)
