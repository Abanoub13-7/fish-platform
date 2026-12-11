import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AlertTriangle, LayoutDashboard, LogOut, ReceiptText, Settings2 } from 'lucide-react'
import ThemeToggle from './ThemeToggle'
import DeviceAlertsButton from './DeviceAlertsButton'
import { signOutBarista } from '../lib/baristaAuth'
import { amIPlatformAdmin } from '../lib/staff'
import { useShopLogo, useShopOrdersEnabled, useShopPath, useShopIfReady, useShopSubscription, useStoreConfig } from '../context/ShopContext'
import ShopMark from './ShopMark'
import { addDays, cairoToday, dayMonth, duePhase, shopBilling, type ShopBilling } from '../lib/platform'
import type { ShopRole } from '../lib/staff'

type Props = { admin?: boolean; role?: ShopRole | null }

/**
 * The staff header, shared by every page of one shop: the board, the menu settings
 * and the staff list. Add a section by adding one entry to the list below.
 */
export default function StaffNav({ admin, role }: Props) {
  const storeConfig = useStoreConfig()
  const subscription = useShopSubscription()
  const suspended = subscription?.subscription_status === 'suspended'
  const expired = subscription?.subscription_status === 'expired'
  const shop = useShopIfReady()
  const shopId = shop?.id
  const [billing, setBilling] = useState<ShopBilling | null>(null)
  const logo = useShopLogo()
  const [logoBroken] = useState(false)
  const [noticeRead, setNoticeRead] = useState(false)
  const noticeKey = billing?.due_on ? `sub-notice-${shopId}-${billing.due_on}` : ''

  // The notice comes back on every open until it is dismissed for this browser tab.
  useEffect(() => {
    setNoticeRead(noticeKey ? window.sessionStorage.getItem(noticeKey) === '1' : false)
  }, [noticeKey])

  function dismissNotice() {
    if (noticeKey) window.sessionStorage.setItem(noticeKey, '1')
    setNoticeRead(true)
  }

  // The billing date is staff-only, so it is read here rather than on the customer page.
  useEffect(() => {
    if (!shopId) return
    let cancelled = false
    void shopBilling(shopId)
      .then((value) => {
        if (!cancelled) setBilling(value)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [shopId])

  // A plan that runs out no longer closes the shop by itself: the owner is warned, and the
  // platform owner is the one who decides to switch it off.
  const warning = (() => {
    if (suspended) return null
    if (expired) return 'الاشتراك منتهي. المحل شغال عادي، وجدّد الباقة عشان تفضل مرتاح.'
    if (!billing?.due_on) return null
    const today = cairoToday()
    const phase = duePhase(billing.due_on, billing.grace_days, today)
    if (phase === 'none' || phase === 'upcoming') return null
    const lastOpen = addDays(billing.due_on, billing.grace_days)
    if (phase === 'due-today') {
      return `الاشتراك مستحق النهارده ولسه ما اتسجلش دفع. آخر يوم للاشتراك ${dayMonth(lastOpen)}.`
    }
    if (phase === 'grace') {
      return today === lastOpen
        ? `آخر يوم في فترة السماح للاشتراك (${dayMonth(lastOpen)}).`
        : `الاشتراك في فترة السماح لحد ${dayMonth(lastOpen)}.`
    }
    return 'الاشتراك مستحق ولسه ما اتسجلش دفع.'
  })()
  const warningTitle = expired ? 'اشتراك المحل منتهي' : 'اشتراك المحل مستحق'
  const p = useShopPath()
  const location = useLocation()
  const [platformAdmin, setPlatformAdmin] = useState(false)
  // A platform admin opens every shop as if it were its manager; a shop login sees
  // the manager sections only with the role it holds inside that shop.
  const manager = role === 'owner' || role === 'admin' || Boolean(admin && !role) || platformAdmin
  const ordersEnabled = useShopOrdersEnabled()

  useEffect(() => {
    let cancelled = false
    void amIPlatformAdmin()
      .catch(() => false)
      .then((isAdmin) => {
        if (!cancelled) setPlatformAdmin(isAdmin)
      })
    return () => { cancelled = true }
  }, [])

  // Three tabs and no more, so the header fits a phone: the board, the console's own
  // section, and the menu settings. Everything else is a page inside «لوحة التحكم», and
  // that tab lights up for every page of the section.
  const sections: { to: string; label: string; icon?: typeof ReceiptText; show: boolean; also?: string[] }[] = [
    // A plan with no orders has no orders to board: the tab goes, and the pages behind it
    // refuse on the server, so hiding it is a courtesy and not the guard.
    { to: p('barista'), label: 'الطلبات', icon: ReceiptText, show: ordersEnabled },
    {
      to: p('admin/dashboard'),
      label: 'لوحة التحكم',
      icon: LayoutDashboard,
      show: manager,
      also: ['admin/overview', 'admin/day', 'admin/all-orders', 'admin/tables', 'admin/staff', 'admin/shop', 'admin/subscription'].map((path) => p(path)),
    },
    { to: p('admin/menu'), label: 'إعدادات المنيو', icon: Settings2, show: manager, also: [p('admin/prices')] },
  ]

  const markedSection = (() => {
    const owned = sections
      .filter((section) => section.show)
      .flatMap((section) => [section.to, ...(section.also ?? [])].map((path) => ({ tab: section.to, path })))
      .filter(({ path }) => location.pathname === path || location.pathname.startsWith(`${path}/`))
      .sort((a, b) => b.path.length - a.path.length)
    return owned[0]?.tab ?? null
  })()

  // The row scrolls on a phone, so the open page has to bring its own tab into
  // view; otherwise a section far along the row would look unselected.
  const navRef = useRef<HTMLElement | null>(null)
  const activeRef = useRef<HTMLAnchorElement | null>(null)
  const [edges, setEdges] = useState({ start: false, end: false })

  const updateEdges = useCallback(() => {
    const nav = navRef.current
    if (!nav) return
    const room = nav.scrollWidth - nav.clientWidth
    const pos = Math.abs(nav.scrollLeft)
    setEdges({ start: pos > 2, end: pos < room - 2 })
  }, [])

  useEffect(() => {
    const nav = navRef.current
    const active = activeRef.current
    if (!nav) return
    if (active) {
      const navBox = nav.getBoundingClientRect()
      const tabBox = active.getBoundingClientRect()
      const delta = tabBox.left + tabBox.width / 2 - (navBox.left + navBox.width / 2)
      if (Math.abs(delta) > 2) nav.scrollLeft += delta
    }
    updateEdges()
  }, [location.pathname, updateEdges])

  useEffect(() => {
    window.addEventListener('resize', updateEdges)
    return () => window.removeEventListener('resize', updateEdges)
  }, [updateEdges])

  return (
    <header className="border-b border-white/10 bg-c-bg">
      {/* Row one is who you are, and the two things that are not navigation. */}
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 pt-3 sm:px-6 sm:pt-4">
        <Link
          // The shop's mark goes to the board the shop opens on. On a plan without
          // orders that board is locked, so the mark leads to the console instead.
          to={ordersEnabled ? p('barista') : p('admin/dashboard')}
          title={ordersEnabled ? 'الطلبات — الصفحة الرئيسية للمحل' : 'لوحة التحكم'}
          className="flex min-w-0 items-center gap-2 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-c-accent"
        >
          <ShopMark src={logoBroken ? null : logo} name={storeConfig.nameAr} size="h-8 w-8 sm:h-9 sm:w-9" initialClassName="text-[14px] sm:text-[16px]" />
          <span className="min-w-0">
            {/* On a narrow phone the name wraps rather than ends in an ellipsis: the
                shop's own name is the one thing in the header that must read whole. */}
            <span className="block font-display text-[13px] font-bold leading-tight text-c-ink sm:truncate sm:text-[16px]">{storeConfig.nameAr}</span>
            {storeConfig.nameEn && storeConfig.nameEn !== storeConfig.nameAr && (
              <span dir="ltr" className="hidden truncate text-[10px] font-normal leading-tight text-c-ink-faint sm:block">{storeConfig.nameEn}</span>
            )}
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-1.5">
          {platformAdmin && (
            <Link
              to="/platform"
              aria-label="لوحة المنصة"
              title="لوحة المنصة"
              className="flex h-9 items-center gap-1.5 rounded-full border border-white/15 px-2 text-[11px] font-bold text-c-ink-soft sm:h-9 sm:px-2.5 sm:text-[11px]"
            >
              <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">المنصة</span>
            </Link>
          )}
          <Link
            to={p('')}
            aria-label="منيو المحل للزوار"
            title="منيو المحل للزوار"
            className="flex h-9 items-center gap-1.5 rounded-full border border-white/15 px-2 text-[11px] font-bold text-c-ink-soft sm:h-9 sm:px-2.5 sm:text-[11px]"
          >
            <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">المنيو</span>
          </Link>
          <DeviceAlertsButton className="h-8 w-8 sm:h-9 sm:w-9" />
          <ThemeToggle className="h-8 w-8 sm:h-9 sm:w-9" />
          <button
            type="button"
            onClick={() => void signOutBarista()}
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 text-c-ink-soft sm:h-9 sm:w-9"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Row two is one line of sections, the same gap between each, scrolling
          sideways on a narrow phone instead of wrapping into uneven rows. A fade on
          the side that still has tabs tells the finger there is more to scroll. */}
      <div className="relative">
        <nav
          ref={navRef}
          onScroll={updateEdges}
          aria-label="تنقل الموظفين"
          className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-2 pb-2.5 pt-2.5 sm:gap-1.5 sm:px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {sections.filter((section) => section.show).map((section) => {
            const Icon = section.icon
            // Exactly one tab is marked, always. Every page a tab owns is listed, and
            // the deepest address wins, so a section page never lights its parent too.
            const active = markedSection === section.to
            return (
              <Link
                key={section.to}
                to={section.to}
                ref={active ? activeRef : undefined}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 text-[12px] font-bold transition sm:gap-1.5 sm:px-3 ${
                  active ? 'bg-c-accent text-c-bg' : 'text-c-ink-muted hover:bg-white/[0.06]'
                }`}
              >
                {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />} {section.label}
              </Link>
            )
          })}
        </nav>
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-c-bg to-transparent transition-opacity ${edges.start ? 'opacity-100' : 'opacity-0'}`}
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-c-bg to-transparent transition-opacity ${edges.end ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
      {warning && !noticeRead && (
        <div dir="rtl" className="border-t-2 border-c-accent-soft/50 bg-c-accent-soft/10">
          <div className="mx-auto flex max-w-6xl flex-col gap-2.5 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-c-accent-soft text-c-bg">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-[13px] font-bold text-c-accent-ink">{warningTitle}</p>
                <p className="mt-0.5 text-[12px] font-bold leading-relaxed text-c-accent-ink">{warning}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link
                to={p('admin/subscription')}
                className="flex min-h-9 items-center rounded-full border border-c-accent-soft/60 px-3 text-[12px] font-bold text-c-accent-ink"
              >
                تفاصيل الاشتراك
              </Link>
              <button
                type="button"
                onClick={dismissNotice}
                className="min-h-9 shrink-0 rounded-full bg-c-accent-soft px-4 text-[12px] font-bold text-c-bg"
              >
                فهمت، كمّل
              </button>
            </div>
          </div>
        </div>
      )}
      {warning && noticeRead && (
        <div dir="rtl" className="border-t border-c-accent-soft/30 bg-c-accent-soft/10 px-3 py-2 text-center text-[12px] font-bold leading-relaxed text-c-accent-ink">
          {warning}
        </div>
      )}
      {suspended && (
        <div dir="rtl" className="border-t border-c-danger/30 bg-c-danger/10 px-3 py-2 text-center text-[12px] font-bold leading-relaxed text-c-danger-ink">
          اشتراك المحل موقوف مؤقتًا: الطلبات الجديدة متوقفة، والمنيو مش ظاهر للعملاء. كل بياناتك ومكانها زي ما هي.
        </div>
      )}
    </header>
  )
}
