import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Banknote,
  ChevronLeft,
  History,
  LayoutDashboard,
  QrCode,
  Store,
  Users,
  BellRing,
  Volume2,
} from 'lucide-react'
import StaffNav from '../components/StaffNav'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, HeaderBadge, PageHeader, count } from '../components/console'
import { getBaristaSession } from '../lib/baristaAuth'
import OfflineBanner from '../components/OfflineBanner'
import { loadAdminSnapshot, useAdminCopy } from '../lib/adminCache'
import { amIPlatformAdmin, shopAccess, staffList, type ShopRole } from '../lib/staff'
import { useShop, useShopOrdersEnabled, useShopPath } from '../context/ShopContext'
import { useShopPlan } from '../components/PlanNotIncluded'
import { backend } from '../backend'
import { getDeliveryOrderInfo } from '../lib/delivery'
import { listOrders, listOrderArchive } from '../lib/orders'
import { listOpenTables } from '../lib/tables'
import { previewAlertChime } from '../lib/alertSound'
import { shopServing } from '../lib/shopRecord'
import { pushDevices, sendTestPush } from '../lib/push'

/**
 * /s/<slug>/admin/dashboard: the door to the console's own section.
 *
 * The top bar carries three things only - the board, this section, and the menu
 * settings - so the shop's phone header stops overflowing. Everything else lives
 * here, one row each: what the page is for, and the one number that page is opened
 * for. It is a page rather than a dropdown, so it behaves the same on a phone.
 */

type HubRow = {
  key: string
  path: string
  label: string
  note: string
  icon: typeof LayoutDashboard
  badge?: { text: string; tone: 'lime' | 'orange' | 'quiet' }
}

/** What the hub saves: the four counts and the access it opened under. */
type HubCopy = { counts: { online?: number; all?: number; tables?: number; staff?: number }; role: ShopRole | null; canManage: boolean }

export default function ConsoleHubPage() {
  const p = useShopPath()
  // A menu-only plan: the console says so where the owner starts his day, with the way out.
  const ordersEnabled = useShopOrdersEnabled()
  // A tile for a part the plan does not include leads to a locked screen: the hub is the
  // list of what the owner can actually open, so the plan takes its rows out of the list.
  const plan = useShopPlan()
  const shop = useShop()
  const [role, setRole] = useState<ShopRole | null>(null)
  const [admin, setAdmin] = useState(false)
  const [checking, setChecking] = useState(true)
  const [allowed, setAllowed] = useState(false)
  const [counts, setCounts] = useState<{ online?: number; all?: number; tables?: number; staff?: number }>({})
  const [userId, setUserId] = useState<string | null>(null)
  // The devices this shop has registered, and the answer to the last test.
  const [devices, setDevices] = useState<{ configured: boolean; devices: number } | null>(null)
  const [testing, setTesting] = useState(false)
  const [testNote, setTestNote] = useState<string | null>(null)
  // The plan's standing with the platform, and anything the platform told the shop.
  const [serving, setServing] = useState<{ state: 'active' | 'grace' | 'past_due'; grace_ends_on: string | null } | null>(null)
  const [notice, setNotice] = useState<{ id: string; body_ar: string } | null>(null)
  // The counts this phone last read, so the hub opens on them with no connection.
  const copy = useAdminCopy<HubCopy>('hub', shop.id, userId)

  useEffect(() => {
    let cancelled = false
    async function evaluate() {
      if (!backend.configured) return setChecking(false)
      const session = await getBaristaSession()
      if (!session) {
        if (!cancelled) { setChecking(false); setAllowed(false) }
        return
      }
      const access = await shopAccess(shop.id).catch(() => null)
      const platformAdmin = await amIPlatformAdmin().catch(() => false)
      if (cancelled) return
      const saved = access?.canManage ? null : loadAdminSnapshot<HubCopy>('hub', shop.id, session.user.id)
      setUserId(session.user.id)
      setRole(access?.role ?? saved?.data.role ?? null)
      setAdmin(platformAdmin)
      setAllowed(Boolean(access?.canManage) || platformAdmin || Boolean(saved?.data.canManage))
      setChecking(false)
    }
    void evaluate()
    return () => { cancelled = true }
  }, [shop.id])

  // The counts are the reason to open a row, so each one is fetched on its own and a
  // failure just leaves that row without a number instead of emptying the page.
  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    async function load() {
      const [online, all, tables, staff] = await Promise.allSettled([
        listOrders().then(async (orders) => {
          const info = orders.length ? await getDeliveryOrderInfo(orders.map((order) => order.id)) : {}
          return orders.filter((order) => order.status === 'new' && (info[order.id]?.channel ?? order.channel) === 'delivery').length
        }),
        listOrderArchive({}, 0, 1).then((result) => result.total),
        listOpenTables().then((rows) => rows.length),
        staffList(shop.id).then((list) => list.staff.length),
      ])
      if (cancelled) return
      const next = {
        online: online.status === 'fulfilled' ? online.value : undefined,
        all: all.status === 'fulfilled' ? all.value : undefined,
        tables: tables.status === 'fulfilled' ? tables.value : undefined,
        staff: staff.status === 'fulfilled' ? staff.value : undefined,
      }
      setCounts(next)
      // With no connection every count fails at once: the hub opens on the last
      // numbers this phone read instead of a row of blanks.
      if (next.online === undefined && next.all === undefined && next.tables === undefined && next.staff === undefined) {
        const saved = copy.restore()
        if (saved) setCounts(saved.counts)
      } else {
        copy.save({ counts: next, role, canManage: true })
      }
    }
    void load()
    return () => { cancelled = true }
  }, [allowed, copy.restore, copy.save, role, shop.id])

  // The device count is only worth asking for on a plan that sells orders: a menu-only
  // shop has nothing to be notified about, and the row is hidden there.
  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    shopServing(shop.id)
      .then((value) => {
        if (cancelled || !value) return
        setServing({ state: value.state, grace_ends_on: value.available ? null : value.grace_ends_on })
      })
      .catch(() => undefined)
    backend.call<{ notices?: { id: string; body_ar: string; read_at?: string | null }[] }>('shop_notices', { p_shop_id: shop.id })
      .then(({ data }) => {
        if (cancelled) return
        const unread = (data?.notices ?? []).find((row) => !row.read_at)
        setNotice(unread ? { id: unread.id, body_ar: unread.body_ar } : null)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [allowed, shop.id])

  useEffect(() => {
    if (!allowed || !ordersEnabled) return
    let cancelled = false
    pushDevices(shop.id).then((value) => { if (!cancelled) setDevices(value) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [allowed, ordersEnabled, shop.id])

  /** One test notification. With nothing registered there is nothing to send to, so the
   *  card says that instead of firing into the dark and reporting success. */
  async function testPush() {
    if (testing) return
    setTestNote(null)
    const known = devices ?? (await pushDevices(shop.id))
    setDevices(known)
    if (!known) return setTestNote('معرفناش نقرا أجهزة المحل. جرّب تاني.')
    if (!known.configured) return setTestNote('الإشعارات مش متظبطة على السيرفر، فمفيش إشعار هيتابع.')
    if (known.devices === 0) {
      return setTestNote('فعّل التنبيهات من الجرس اللي فوق، وبعدها جرّب الإشعار تاني.')
    }
    setTesting(true)
    try {
      const result = await sendTestPush(shop.id)
      if ('failed' in result) setTestNote('الإشعار مااتبعش. جرّب تاني.')
      else if (result.sent > 0) setTestNote(`اتبعت إشعار تجريبي على ${count(result.sent)} جهاز.`)
      else setTestNote('الإشعار ماتوصلش لأي جهاز. اقفل التنبيهات وافتحها من الجرس اللي فوق، وجرّب تاني.')
    } finally {
      setTesting(false)
    }
  }

  if (!backend.configured) {
    return <Centered>لوحة التحكم غير متاحة — لم يتم ربط قاعدة البيانات بعد</Centered>
  }
  if (checking) return <Centered>جارِ التحقق من الدخول...</Centered>
  if (!allowed) return <Centered>الشاشة دي لصاحب المحل أو المدير.</Centered>

  const rows = ([
    {
      key: 'overview',
      path: 'admin/overview',
      label: 'نظرة عامة',
      note: 'أرقام النهارده وآخر ٧ أيام في شاشة واحدة.',
      icon: LayoutDashboard,
    },
    {
      key: 'all',
      path: 'admin/all-orders',
      label: 'كل الطلبات',
      note: 'سجل المحل كله: فلتر بالتاريخ والحالة والقناة، وبحث بالكود أو الموبايل.',
      icon: History,
      badge: counts.all !== undefined ? { text: `${count(counts.all)} طلب`, tone: 'quiet' } : undefined,
    },
    {
      key: 'tables',
      path: 'admin/tables',
      label: 'الطاولات',
      note: 'أكواد الطاولات، والطلبات اللي على كل طاولة دلوقتي.',
      icon: QrCode,
      badge: counts.tables ? { text: `${count(counts.tables)} مفتوحة`, tone: 'lime' } : undefined,
    },
    {
      key: 'shop',
      path: 'admin/shop',
      label: 'بيانات المحل',
      note: 'الاسم والتليفون والعنوان والفروع وصورة الغلاف اللي العميل بيشوفها.',
      icon: Store,
    },
    {
      key: 'subscription',
      path: 'admin/subscription',
      label: 'الاشتراك والدفع',
      note: 'الباقة الحالية وميعاد التجديد، والتحويل ورقم العملية.',
      icon: Banknote,
    },
    {
      key: 'staff',
      path: 'admin/staff',
      label: 'الموظفين',
      note: 'مين شغّال في المحل وبأي صلاحية، وإضافة حد جديد.',
      icon: Users,
      badge: counts.staff !== undefined ? { text: `${count(counts.staff)} حساب`, tone: 'quiet' } : undefined,
    },
  ] satisfies HubRow[]).filter((row) => {
    if (row.key === 'all') return ordersEnabled
    if (row.key === 'overview') return plan?.overview !== false
    return true
  })

  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <ConsoleGlow />
      <StaffNav admin={admin} role={role} />
      <div className="relative z-10 mx-auto w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl pt-4">
        {copy.offline && (
          <OfflineBanner
            offline
            savedAt={copy.savedAt}
            pending={0}
            failed={[]}
            syncing={false}
            keptLabel="أرقام"
            onSync={() => { void Promise.resolve() }}
            onDropFailed={() => undefined}
          />
        )}
        <PageHeader
          icon={<LayoutDashboard className="h-4 w-4" aria-hidden="true" />}
          title="لوحة التحكم"
          subtitle={`كل أقسام ${shop.name_ar} في مكان واحد. اختار القسم اللي محتاجه.`}
        />

        {serving?.state === 'past_due' && (
          <div className="mb-2 rounded-2xl border border-c-danger/50 bg-c-danger/10 px-3.5 py-3">
            <p className="text-[13px] font-extrabold text-c-danger-ink">الاشتراك خلص، والمحل مش ظاهر للعملاء</p>
            <p className="mt-1 text-[12px] leading-5 text-c-ink-soft">
              المنيو مش بتفتح للناس لحد ما تسدد أو ترقّي الباقة. بياناتك ومحلك زي ما هما.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link to={p('admin/subscription')} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg">
                جدّد الاشتراك
              </Link>
              <Link to={p('admin/subscription')} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-c-accent/50 px-3 text-[12px] font-extrabold text-c-accent-ink">
                شوف الباقات
              </Link>
            </div>
          </div>
        )}
        {serving?.state === 'grace' && (
          <div className="mb-2 rounded-2xl border border-c-accent/40 bg-c-accent/10 px-3.5 py-3">
            <p className="text-[13px] font-extrabold text-c-accent-ink">اشتراكك خلص، وفاضل فترة السماح</p>
            <p className="mt-1 text-[12px] leading-5 text-c-ink-soft">
              المحل لسه ظاهر للعملاء لحد {serving.grace_ends_on ?? 'آخر يوم سماح'}. بعد كده بيقف لحد ما تجدّد.
            </p>
            <Link to={p('admin/subscription')} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg">
              جدّد الاشتراك
            </Link>
          </div>
        )}
        {notice && (
          <div className="mb-2 rounded-2xl border border-clay-500/40 bg-clay-500/10 px-3.5 py-3">
            <p className="text-[13px] font-extrabold text-c-accent-soft">من إدارة المنصة</p>
            <p className="mt-1 text-[12px] leading-6 text-c-ink-soft">{notice.body_ar}</p>
            <button
              type="button"
              onClick={() => {
                const id = notice.id
                setNotice(null)
                void backend.call('shop_notice_read', { p_notice_id: id, p_shop_id: shop.id })
              }}
              className="mt-2 inline-flex min-h-9 items-center rounded-xl border border-c-accent/40 px-3 text-[12px] font-extrabold text-c-accent-ink"
            >
              تمام
            </button>
          </div>
        )}
        {!ordersEnabled && (
          <div className="mb-2 rounded-2xl border border-c-accent/40 bg-c-accent/10 px-3.5 py-3">
            <p className="text-[13px] font-extrabold text-c-accent-ink">باقتك منيو للعرض بس</p>
            <p className="mt-1 text-[12px] leading-5 text-c-ink-soft">
              العملاء بيشوفوا المنيو والأسعار، بس مش بيقدروا يطلبوا. لو عايز تشغّل الطلبات، اطلب باقة فيها طلبات.
            </p>
            <Link
              to={p('admin/subscription')}
              className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg"
            >
              ترقية الباقة
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        )}

        <div className="grid gap-2 lg:grid-cols-2">
          {rows.map((row) => {
            const Icon = row.icon
            return (
              <Link
                key={row.key}
                to={p(row.path)}
                className="flex min-h-[68px] items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.045] px-3.5 py-3 transition hover:bg-white/[0.075] focus-visible:outline focus-visible:outline-2 focus-visible:outline-c-accent"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-c-accent">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[14px] font-extrabold text-c-ink">{row.label}</span>
                    {row.badge && <HeaderBadge tone={row.badge.tone}>{row.badge.text}</HeaderBadge>}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-5 text-c-ink-muted">{row.note}</span>
                </span>
                <ChevronLeft className="h-4 w-4 shrink-0 text-c-ink-muted" aria-hidden="true" />
              </Link>
            )
          })}
        </div>

        <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.02] px-3.5 py-3">
          <div className="flex min-h-[68px] items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-c-accent">
              <Volume2 className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-extrabold text-c-ink">صوت التنبيه</span>
              <span className="mt-0.5 block text-[12px] leading-5 text-c-ink-muted">ده نفس الصوت اللي بيشتغل مع كل طلب جديد. دوس جرّبه تسمعه من غير ما تعمل طلب.</span>
              <span className="mt-0.5 block text-[11px] leading-5 text-c-ink-faint">الصوت نفسه من الموقع، ومستواه من زرار الصوت في الموبايل.</span>
            </span>
            <button
              type="button"
              onClick={() => previewAlertChime()}
              className="shrink-0 rounded-xl border border-c-accent/50 bg-c-accent/15 px-3 py-2 text-[12px] font-extrabold text-c-accent-ink transition hover:bg-c-accent/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-c-accent"
            >
              جرّبه
            </button>
          </div>

          {ordersEnabled && (
            <div className="mt-2 flex min-h-[64px] items-center gap-3 border-t border-white/10 pt-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-c-accent">
                <BellRing className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-extrabold text-c-ink">إشعار الطلبات</span>
                <span className="mt-0.5 block text-[12px] leading-5 text-c-ink-muted">
                  {devices === null
                    ? 'بنتأكد من الأجهزة…'
                    : devices.devices === 0
                      ? 'مفيش أجهزة متسجلة'
                      : `${count(devices.devices)} ${devices.devices === 1 ? 'جهاز متسجل' : 'أجهزة متسجلة'}`}
                </span>
                {testNote && <span className="mt-0.5 block text-[11px] leading-5 text-c-ink-faint">{testNote}</span>}
              </span>
              <button
                type="button"
                onClick={() => { void testPush() }}
                disabled={testing}
                className="shrink-0 rounded-xl border border-c-accent/50 bg-c-accent/15 px-3 py-2 text-[12px] font-extrabold text-c-accent-ink transition hover:bg-c-accent/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-c-accent disabled:opacity-60"
              >
                {testing ? 'بيتبعت...' : 'جرّب الإشعار'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-c-bg px-6 text-center text-sm font-bold text-white/60">
      {children}
    </div>
  )
}
