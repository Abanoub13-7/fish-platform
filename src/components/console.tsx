import type { ReactNode } from 'react'
/**
 * The platform owner console: one visual language for every page the platform owner
 * opens. The colours come from the platform's own mark (public/brand/platform-badge.png) -
 * navy and orange - and every figure moves the same way, so the platform dashboard and a
 * shop's dashboard read as the same product.
 */
import { useEffect, useRef, useState } from 'react'

/** The console's accent, second-rank amber and navy, read from the tokens so a value used
 *  in an inline style or a gradient follows the theme like everything else. */
export const ACCENT = 'rgb(var(--c-accent))'
export const AMBER = 'rgb(var(--c-accent-soft))'
export const INK = 'rgb(var(--c-bg))'

/** Latin digits everywhere in the console: the owner reads them off his shop screens,
 *  and an Arabic zero at hero size renders as a dot. Labels stay Arabic. */
export function money(value: number) {
  return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })} جنيه`
}

export function count(value: number) {
  return Number(value).toLocaleString('en-US')
}

/** Arabic counts in threes: one and two have their own words, three to ten take the
 *  plural, and from eleven the noun goes back to the singular. "16 طلبات" is the kind
 *  of sentence that makes a screen read as translated instead of written. */
export function counted(value: number, one: string, two: string, few: string, many: string) {
  const n = Math.abs(value)
  const rest = n % 100
  if (n === 1) return one
  if (n === 2) return two
  if (rest >= 3 && rest <= 10) return `${count(n)} ${few}`
  return `${count(n)} ${many}`
}

/** One sentence for an arrival, because the sentence changes shape with the number. */
export function newOrdersPhrase(value: number) {
  if (value === 1) return 'وصل طلب جديد!'
  if (value === 2) return 'وصل طلبين جديدين'
  if (value >= 3 && value <= 10) return `وصلت ${count(value)} طلبات جديدة`
  return `وصل ${count(value)} طلب جديد`
}

export function orderPhrase(value: number) {
  return counted(value, 'طلب واحد', 'طلبين', 'طلبات', 'طلب')
}

export function tablePhrase(value: number) {
  return counted(value, 'طاولة واحدة', 'طاولتين', 'طاولات', 'طاولة')
}

/** Counts up to the figure once, then follows it. Reduced motion shows it at once. */
export function useCountUp(target: number, duration = 900) {
  const [shown, setShown] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const quiet = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (quiet) { from.current = target; setShown(target); return }
    const start = performance.now()
    const begin = from.current
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setShown(begin + (target - begin) * eased)
      if (t < 1) frame = requestAnimationFrame(tick)
      else from.current = target
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])
  return shown
}

export function Num({ value, format }: { value: number; format: (n: number) => string }) {
  const shown = useCountUp(Number(value) || 0)
  const decimals = Number.isInteger(Number(value)) ? 0 : 2
  return <span className="tabular-nums">{format(decimals ? Math.round(shown * 100) / 100 : Math.round(shown))}</span>
}

/** The console's motion: one keyframe set and one reduced-motion rule for every page. */
export function ConsoleStyle() {
  return (
    <style>{`
      @keyframes pf-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
      @keyframes pf-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
      @keyframes pf-fill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
      @keyframes pf-pulse{0%{box-shadow:0 0 0 0 rgb(var(--c-accent) / .55)}100%{box-shadow:0 0 0 9px rgb(var(--c-accent) / 0)}}
      @keyframes pf-float{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-6px) rotate(2deg)}}
      .pf-rise{animation:pf-rise .6s cubic-bezier(.2,.8,.2,1) both}
      .pf-grow{transform-origin:bottom;animation:pf-grow .8s cubic-bezier(.2,.8,.2,1) both}
      .pf-fill{transform-origin:right;animation:pf-fill .9s cubic-bezier(.2,.8,.2,1) both}
      .pf-live{animation:pf-pulse 1.8s ease-out infinite}
      .pf-float{animation:pf-float 6s ease-in-out infinite}
      @media (prefers-reduced-motion:reduce){.pf-rise,.pf-grow,.pf-fill,.pf-live,.pf-float{animation:none}}
      /* A console page takes its form controls with it. Without this an input keeps the
         browser's white box and the console's pale ink on top of it, which is unreadable.
         color-scheme dark also draws the native checkbox, the select arrow and the open
         option list in the dark, so nothing white is left inside a panel. */
      .pf-console{color-scheme:dark}
      .pf-console input:not([type=checkbox]):not([type=radio]):not([type=file]),
      .pf-console select,.pf-console textarea{background-color:var(--c-panel-strong);color:var(--c-ink);border-color:var(--c-line-strong)}
      .pf-console input::placeholder,.pf-console textarea::placeholder{color:var(--c-ink-faint)}
      .pf-console input:disabled,.pf-console select:disabled,.pf-console textarea:disabled{opacity:.65}
      .pf-console select option{background-color:var(--c-bg-deep);color:var(--c-ink)}
    `}</style>
  )
}

export const CONSOLE_PAGE = 'relative min-h-screen overflow-hidden bg-c-bg px-4 pb-10 pt-5 text-c-ink'
export const PANEL = 'rounded-[28px] border border-white/10 bg-white/[0.045] p-4 backdrop-blur'

/** The two soft lights behind the content, in the logo's two colours. */
export function ConsoleGlow() {
  return (
    <>
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-c-accent/15 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-28 top-72 h-72 w-72 rounded-full bg-c-accent-soft/10 blur-3xl" />
    </>
  )
}

/**
 * The header every console page wears: the title, what it is for, and the one
 * action that belongs to it.
 *
 * The badge rides in the same wrapping line as the title instead of floating
 * beside it, so a long title at 360px pushes it onto the next line rather than
 * under it, and nothing ever collides.
 */
export function PageHeader({
  title,
  subtitle,
  badge,
  action,
  icon,
}: {
  title: string
  subtitle?: string
  badge?: ReactNode
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {icon && <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-c-accent">{icon}</span>}
        <h1 className="font-display text-[21px] font-bold leading-tight text-white">{title}</h1>
        {badge}
      </div>
      {subtitle && <p className="mt-1.5 max-w-[46ch] text-[13px] leading-6 text-white/50">{subtitle}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

/** A small pill for a count or a state that belongs in a page header. */
export function HeaderBadge({ children, tone = 'lime' }: { children: ReactNode; tone?: 'lime' | 'orange' | 'quiet' }) {
  const tones = {
    lime: 'bg-c-accent/15 text-c-accent-ink border-c-accent/30',
    orange: 'bg-c-accent-soft text-c-bg border-transparent',
    quiet: 'bg-white/10 text-white/60 border-transparent',
  }
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[11.5px] font-bold ${tones[tone]}`}>
      {children}
    </span>
  )
}
