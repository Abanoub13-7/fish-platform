import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { useShopOrdersEnabled, useShopPath } from '../context/ShopContext'
import { useShopPlan } from './PlanNotIncluded'

/**
 * The strip under a console page's header: the pages that make up «لوحة التحكم»,
 * with the one you are on lit, and the way back to the hub that lists them all. A page that
 * prints that way back in its own header passes back={false} so it is not printed twice.
 *
 * It wraps instead of scrolling, so every page of the section is visible on a phone
 * without a sideways swipe and without pushing the page itself sideways.
 */
export type ConsoleSectionKey = 'overview' | 'day' | 'online' | 'all' | 'tables' | 'delivery' | 'staff'

const PAGES: { key: ConsoleSectionKey; path: string; label: string }[] = [
  { key: 'overview', path: 'admin/overview', label: 'نظرة عامة' },
  { key: 'day', path: 'admin/day', label: 'الطلبات والمنتجات' },
  { key: 'all', path: 'admin/all-orders', label: 'كل الطلبات' },
  { key: 'tables', path: 'admin/tables', label: 'الطاولات' },
  { key: 'staff', path: 'admin/staff', label: 'الموظفين' },
]

export default function ConsoleSectionNav({ current, back = true }: { current: ConsoleSectionKey; back?: boolean }) {
  const p = useShopPath()
  // The strip is the section's own map, so it follows the plan exactly as the hub does:
  // a link to a page the plan does not include is a link to a locked screen.
  const plan = useShopPlan()
  const ordersEnabled = useShopOrdersEnabled()
  const pages = PAGES.filter((page) => {
    if (page.key === 'overview') return plan?.overview !== false
    if (page.key === 'day' || page.key === 'all') return ordersEnabled
    return true
  })
  return (
    <nav aria-label="أقسام لوحة التحكم" className="mb-4">
      {back && (
        <Link
          to={p('admin/dashboard')}
          className="mb-2 inline-flex min-h-8 items-center gap-1 text-[12px] font-bold text-c-ink-muted"
        >
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          كل الأقسام
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {pages.map((page) => {
          const active = page.key === current
          return (
            <Link
              key={page.key}
              to={p(page.path)}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex min-h-9 items-center rounded-full border px-3 text-[12px] font-bold transition ${
                active
                  ? 'border-c-accent bg-c-accent text-c-bg'
                  : 'border-white/10 text-c-ink-muted hover:bg-white/[0.06]'
              }`}
            >
              {page.label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
