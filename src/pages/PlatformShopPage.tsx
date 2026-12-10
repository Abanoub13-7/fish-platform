import ThemeToggle from '../components/ThemeToggle'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  FileDown,
  KeyRound,
  Link2,
  LogIn,
  Printer,
  Share2,
  Trash2,
  Wallet,
} from 'lucide-react'
import { getBaristaSession } from '../lib/baristaAuth'
import { amIPlatformAdmin } from '../lib/staff'
import {
  addDays,
  cairoToday,
  dayMonth,
  duePhase,
  platformOverview,
  platformSaveShopPosterLayout,
  platformShopLive,
  platformShopPosterLayout,
  platformShopStats,
  resetAccountPassword,
  shopSubscriptionStates,
  shopThemeStates,
  subscribeToOrders,
  type PlatformShopLive,
  type PlatformShopRow,
  type PlatformShopStats,
  type ResetResult,
  type ShopSubscriptionState,
  type ShopThemeState,
  type SubscriptionStatus,
} from '../lib/platform'
import QRCode from 'qrcode'
import { backend } from '../backend'
import { listTables, platformTableLimit, setTableLimit, TableError } from '../lib/tables'
import MenuExportProgress from '../components/MenuExportProgress'
import MenuPdfPreview from '../components/MenuPdfPreview'
import DeleteShopDialog from '../components/DeleteShopDialog'
import QrPosterEditor from '../components/QrPosterEditor'
import ShopDetailsForm from '../components/ShopDetailsForm'
import ShopThemePanel from '../components/ShopThemePanel'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, ACCENT, Num, AMBER, PANEL, count, money, tablePhrase } from '../components/console'

function cairoDayOf(iso: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso))
}

/** The last order the way he reads it: today, yesterday, or the date, with a plain line when the shop has gone quiet. */
function lastOrderFigure(iso: string | null): { text: string; quiet: string | null } {
  if (!iso) return { text: 'لسه مفيش طلبات', quiet: null }
  const day = cairoDayOf(iso)
  const today = cairoToday()
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000)
  const time = new Date(iso).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' })
  if (diff <= 0) return { text: `النهارده · ${time}`, quiet: null }
  if (diff === 1) return { text: `امبارح · ${time}`, quiet: null }
  return { text: `${dayMonth(day)} · ${time}`, quiet: diff >= 5 ? `بقاله ${count(diff)} أيام من غير طلب` : null }
}

/** "من 3 ساعات" for a moment that already happened. */
function sinceText(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000))
  if (minutes < 1) return 'دلوقتي'
  if (minutes < 60) return `من ${count(minutes)} دقيقة`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `من ${count(hours)} ساعة`
  return `من ${count(Math.round(hours / 24))} يوم`
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('ar-EG-u-nu-latn', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Africa/Cairo' })
}



/** One collapsed row per area: the title, a one-line summary of what is inside, and a chevron. */
function Accordion({
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  title: string
  summary?: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="mb-2.5 overflow-hidden rounded-[24px] border border-white/10 bg-white/[0.045]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-right active:bg-white/[0.08]"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[15px] font-bold leading-tight text-[#eef3fb]">{title}</span>
          {summary && !open && <span className="mt-1 block truncate text-[11px] leading-tight text-[#7f93b0]">{summary}</span>}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#7f93b0] transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      {open && <div className="border-t border-white/10 px-4 py-3.5">{children}</div>}
    </section>
  )
}

/**
 * The most tables this shop may have, set from the platform side.
 *
 * The shop owner sets how many of them he actually uses from his own tables tab;
 * this number is only the ceiling over it. The shop cannot save past it, and
 * lowering it here never removes a table: one with guests on it keeps working
 * until it empties.
 */
function PlatformTablesCard({ shopId }: { shopId: string }) {
  const [current, setCurrent] = useState<number | null>(null)
  const [limit, setLimit] = useState<number | null>(null)
  const [defaultLimit, setDefaultLimit] = useState(false)
  const [limitInput, setLimitInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([listTables(shopId), platformTableLimit(shopId)])
      .then(([rows, state]) => {
        if (cancelled) return
        setCurrent(rows.length)
        setLimit(state.ceiling)
        setDefaultLimit(state.isDefault)
        setLimitInput(String(state.ceiling))
      })
      .catch(() => {
        if (!cancelled) setProblem('تعذر تحميل عدد الطاولات')
      })
    return () => { cancelled = true }
  }, [shopId])

  async function save() {
    const parsed = Number.parseInt(limitInput, 10)
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 200) {
      setProblem('اكتب رقم من 0 لـ 200')
      return
    }
    setBusy(true)
    setProblem(null)
    setNote(null)
    try {
      const result = await setTableLimit(parsed, shopId)
      setLimit(result.limit)
      setDefaultLimit(false)
      setLimitInput(String(result.limit))
      setCurrent(result.count)
      setNote(`تم حفظ الحد الأقصى: ${tablePhrase(result.limit)}`)
    } catch (err) {
      setProblem(err instanceof TableError ? err.userMessage : 'تعذر حفظ الحد الأقصى')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12px] font-bold text-[#cfe0f5]">
          الطاولات الحالية: {current === null ? '...' : count(current)}
        </p>
        <span className="text-[10.5px] text-[#9fb3cf]">
          الحد الأقصى الحالي: {limit === null ? 'مش محدد' : `${tablePhrase(limit)}${defaultLimit ? ' (افتراضي)' : ''}`}
        </span>
      </div>
      <div className="mt-2 flex items-stretch gap-2">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={200}
          value={limitInput}
          onChange={(event) => setLimitInput(event.target.value)}
          aria-label="الحد الأقصى للطاولات"
          placeholder="الحد الأقصى"
          className="h-11 w-24 rounded-xl border border-white/10 bg-[#00132e] px-3 text-center text-base font-bold text-white outline-none focus:border-[#fc7c01]"
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy}
          className="h-11 flex-1 rounded-xl bg-[#fc7c01] px-4 text-sm font-extrabold text-[#00132e] active:scale-[0.99] disabled:opacity-50"
        >
          {busy ? 'بيتحفظ...' : 'حفظ الحد الأقصى'}
        </button>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-[#9fb3cf]">
        صاحب المحل أو المدير بيحدد عدد الطاولات اللي بيستخدمها، من 0 لـ الحد الأقصى ده. لو طلب أكتر منه بيترفض ومش بيتحفظ. ولو نزّلت الحد تحت العدد المستخدم، الطاولات اللي فيها ناس دلوقتي مش بتتحذف. لو المحل ما حددش حد، الافتراضي 10 طاولات.
      </p>
      {note && <p className="mt-1.5 text-[11px] font-bold text-[#ffb684]">{note}</p>}
      {problem && <p className="mt-1.5 text-[11px] font-bold text-[#ffb4b4]">{problem}</p>}
    </div>
  )
}

/** /platform/shop/:shopId: everything about one shop, split into sections instead of one long card. */
export default function PlatformShopPage() {
  const { shopId = '' } = useParams()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [allowed, setAllowed] = useState(false)
  const [row, setRow] = useState<PlatformShopRow | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [resetting, setResetting] = useState<string | null>(null)
  const [reset, setReset] = useState<ResetResult | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleted, setDeleted] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [menuPreview, setMenuPreview] = useState<{ pages: string[]; file: Blob; shop: string } | null>(null)
  const [menuPreviewError, setMenuPreviewError] = useState<string | null>(null)
  const [menuWorking, setMenuWorking] = useState(false)
  const [menuFailure, setMenuFailure] = useState<string | null>(null)
  const [menuBusy, setMenuBusy] = useState(false)
  const [menuNote, setMenuNote] = useState<string | null>(null)
  const [qrOpen, setQrOpen] = useState(false)
  const [qrSvg, setQrSvg] = useState<string | null>(null)
  const [savedLayout, setSavedLayout] = useState<unknown>(null)
  const [state, setState] = useState<ShopSubscriptionState | null>(null)
  const [subsReady, setSubsReady] = useState(false)
  const [theme, setTheme] = useState<ShopThemeState | null>(null)
  const [stats, setStats] = useState<PlatformShopStats | null>(null)
  const [shopLive, setShopLive] = useState<PlatformShopLive | null>(null)
  // The menu sheet needs the shop's code even when the links section is collapsed.
  const refreshRef = useRef<() => void>(() => {})

  const load = useCallback(async () => {
    try {
      const [list, states, looks, figures, liveNow] = await Promise.all([
        platformOverview(),
        shopSubscriptionStates().catch(() => null),
        shopThemeStates().catch(() => [] as ShopThemeState[]),
        platformShopStats(shopId),
        platformShopLive(shopId).catch(() => null),
      ])
      setStats(figures)
      setShopLive(liveNow)
      const found = list.find((item) => item.shop_id === shopId) ?? null
      setRow(found)
      setMissing(!found)
      setSubsReady(states !== null)
      setState((states ?? []).find((item) => item.shop_id === shopId) ?? null)
      setTheme(looks.find((item) => item.shop_id === shopId) ?? null)
      setError(null)
    } catch {
      setError('تعذر تحميل بيانات المحل')
    }
  }, [shopId])

  useEffect(() => {
    refreshRef.current = () => void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    async function check() {
      if (!backend.configured) {
        setError('قاعدة البيانات مش متوصّلة حاليًا')
        setLoading(false)
        return
      }
      const session = await getBaristaSession()
      if (!session) {
        navigate('/login', { replace: true })
        return
      }
      const isAdmin = await amIPlatformAdmin().catch(() => false)
      if (cancelled) return
      setAllowed(isAdmin)
      if (isAdmin) await load()
      if (!cancelled) setLoading(false)
    }
    void check()
    return () => { cancelled = true }
  }, [navigate, load])

  useEffect(() => {
    if (!allowed) return
    const stop = subscribeToOrders(() => refreshRef.current())
    setLive(true)
    return () => {
      setLive(false)
      stop()
    }
  }, [allowed])

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
      window.setTimeout(() => setCopied(null), 2000)
    } catch {
      setError('مش قادر أنسخ، انسخ الرابط بإيدك')
    }
  }

  async function newPassword(email: string) {
    setResetting(email)
    setError(null)
    try {
      setReset(await resetAccountPassword(email))
    } catch {
      setError('تعذر إنشاء كلمة مرور جديدة')
    } finally {
      setResetting(null)
    }
  }

  async function share(url: string, shopName: string) {
    try {
      if (navigator.share) {
        await navigator.share({ title: shopName, text: `منيو ${shopName}`, url })
        return
      }
      await copy(url, 'share')
    } catch {
      // the share sheet was dismissed; nothing to report
    }
  }

  async function openQr() {
    setExporting(true)
    setError(null)
    try {
      // drawn here from the shop's menu link, so it never depends on a code being on screen
      if (!row) throw new Error('no-shop')
      const svg = await QRCode.toString(`${origin}/s/${row.shop_id}`, {
        type: 'svg',
        margin: 0,
        errorCorrectionLevel: 'H',
        width: 512,
        // the poster's own blue, so the code sits in the design instead of on top of it
        color: { dark: '#000aff', light: '#ffffff' },
      })
      setQrSvg(svg)
      setSavedLayout(row ? await platformShopPosterLayout(row.shop_id) : null)
      setQrOpen(true)
    } catch {
      setError('تعذر تجهيز بوستر الـ QR')
    } finally {
      setExporting(false)
    }
  }

  /**
   * The shop's own A3 menu, printed from this shop's rows.
   *
   * Every read behind it is one the server refuses to anyone outside the platform: the
   * shop details call is platform-admin only, so a shop account cannot produce this sheet
   * even if it asked for it directly. The control is drawn on the platform page for the
   * same reason, and the two together are what keeps the export with the platform owner.
   */
  async function menuToken(): Promise<string> {
    if (!backend.configured) throw new Error('الاتصال بالسيرفر مش متظبط')
    const token = await backend.auth.accessToken()
    if (!token) throw new Error('الجلسة خلصت، سجّل دخول تاني')
    return token
  }

  async function menuRequest(query: string): Promise<Response> {
    const token = await menuToken()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 58_000)
    try {
      return await fetch(`/api/menu-pdf?${query}`, { headers: { authorization: `Bearer ${token}` }, signal: controller.signal })
    } catch {
      throw new Error('السيرفر اتأخر في تجهيز المنيو')
    } finally {
      window.clearTimeout(timer)
    }
  }

  async function menuProblem(response: Response): Promise<Error> {
    let reason = ''
    try {
      reason = ((await response.json()) as { error?: string }).error ?? ''
    } catch {
      /* not JSON */
    }
    if (response.status === 401 || reason === 'sign-in-required') return new Error('الجلسة خلصت، سجّل دخول تاني')
    if (response.status === 403) return new Error('الحساب ده مش مسموح له بتصدير المنيو')
    if (reason === 'no-menu') return new Error('المحل ده معندوش منيو يتصدّر')
    return new Error(`السيرفر مقدرش يجهّز الملف (${response.status})`)
  }

  async function exportMenu() {
    if (!row) return
    setMenuBusy(true)
    setMenuWorking(true)
    setMenuFailure(null)
    setMenuNote(null)
    setError(null)
    try {
      // The file and the picture of its pages are asked for together, so he waits once; the
      // file is kept in the page and saved from there when he presses the button.
      const shop = encodeURIComponent(row.shop_id)
      const [fileResponse, previewResponse] = await Promise.all([
        menuRequest(`shop=${shop}`),
        menuRequest(`shop=${shop}&mode=preview`),
      ])
      const type = fileResponse.headers.get('content-type') ?? ''
      if (!fileResponse.ok || !type.includes('application/pdf')) throw await menuProblem(fileResponse)
      if (!previewResponse.ok) throw await menuProblem(previewResponse)
      const file = await fileResponse.blob()
      const preview = (await previewResponse.json()) as { pages?: string[] }
      if (!preview.pages?.length) throw new Error('الرد جه ناقص')
      setMenuPreviewError(null)
      setMenuPreview({ pages: preview.pages, file, shop: row.shop_id })
      setMenuWorking(false)
    } catch (failure) {
      setMenuFailure(`تعذر تجهيز منيو المحل: ${failure instanceof Error ? failure.message : 'خطأ غير معروف'}.`)
    } finally {
      setMenuBusy(false)
    }
  }

  /** Saves the file that was already made and shown; nothing is asked of the server again. */
  function downloadMenu() {
    if (!menuPreview) return
    try {
      const link = document.createElement('a')
      const href = URL.createObjectURL(menuPreview.file)
      link.href = href
      link.download = `${menuPreview.shop}-menu-A3.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(href), 60_000)
      setMenuPreview(null)
      setMenuPreviewError(null)
      setMenuNote('اتنزّل ملف المنيو PDF بمقاس A3 بالعرض، هتلاقيه في التحميلات.')
    } catch {
      setMenuPreviewError('تعذر حفظ الملف على الجهاز، اضغط تاني.')
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#00132e] px-6 text-sm text-[#9fb3cf]">جارِ التحميل...</div>
    )
  }

  if (!allowed) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#00132e] px-6 text-center">
        <p className="text-sm text-[#9fb3cf]">الصفحة دي لصاحب المنصة بس</p>
        <Link to="/shops" className="text-sm font-bold text-[#fc7c01]">كل المحلات</Link>
      </div>
    )
  }

  const origin = typeof window === 'undefined' ? '' : window.location.origin

  if (missing || !row) {
    return (
      <div dir="rtl" className={CONSOLE_PAGE}>
        <ConsoleStyle />
        <div className="relative mx-auto w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl">
          <Link to="/platform" className="text-[12px] font-bold text-[#fc7c01]">← كل المحلات</Link>
          <p className="mt-6 rounded-[28px] border border-white/10 bg-white/[0.045] px-4 py-6 text-center text-sm text-[#9fb3cf]">
            {deleted ?? 'المحل ده مش موجود'}
          </p>
        </div>
      </div>
    )
  }

  const menuUrl = `${origin}/s/${row.shop_id}`
  const loginUrl = `${origin}/s/${row.shop_id}/barista/login`
  const status: SubscriptionStatus = state?.status ?? 'active'
  const suspended = status === 'suspended'
  const expired = status === 'expired'
  const grace = state?.grace_days ?? 0
  const phase = duePhase(state?.due_on ?? null, grace, cairoToday())
  const late = !suspended && !expired && (phase === 'due-today' || phase === 'grace' || phase === 'late')
  const lastOrder = lastOrderFigure(row.last_order_at)
  const dueLine = (() => {
    if (!state?.due_on || phase === 'none') return 'مفيش استحقاق مسجّل'
    const due = dayMonth(state.due_on)
    const lastOpen = addDays(state.due_on, grace)
    if (expired) return `الاشتراك منتهي · كان مستحق ${due} · المحل شغال لحد ما تقرر`
    if (phase === 'upcoming') return `الاستحقاق الجاي: ${due}${grace > 0 ? ` · سماح ${count(grace)} يوم` : ''}`
    if (phase === 'due-today') return `الاستحقاق النهارده · آخر يوم ${dayMonth(lastOpen)}`
    if (phase === 'grace') return `في فترة السماح · آخر يوم ${dayMonth(lastOpen)}`
    return `متأخر · المحل شغال لحد ما تقرر`
  })()

  const accountSummary = (row.owner_emails ?? '').split(',')[0]?.trim() || 'إيميل الدخول والروابط'

  // The shop's own figures, in the same rhythm as the platform dashboard: the day's
  // numbers first, then the shape of the last two weeks, then the lifetime totals.
  const window14 = (stats?.by_day ?? []).slice(-14)
  const maxDay = Math.max(1, ...window14.map((point) => point.orders))
  // The line beside the chart states the same window the chart draws.
  const windowOrders = window14.reduce((total, point) => total + point.orders, 0)
  const windowRevenue = window14.reduce((total, point) => total + point.revenue, 0)
  const statusItems = ([
    ['جديد', stats?.by_status.new ?? 0, AMBER],
    ['قيد التحضير', stats?.by_status.preparing ?? 0, '#ffd166'],
    ['جاهز', stats?.by_status.ready ?? 0, ACCENT],
    ['مكتمل', stats?.by_status.completed ?? 0, '#3f8f5a'],
    ['ملغي', stats?.by_status.canceled ?? 0, '#ff6b6b'],
  ] as [string, number, string][]).filter((item) => item[1] > 0)
  const busiest = (stats?.by_hour ?? [])
    .filter((slot) => slot.orders > 0)
    .slice()
    .sort((a, b) => b.orders - a.orders)
    .slice(0, 2)

  // What the shop is doing at this moment. One call holds all of it, so the top of the page
  // never has to wait on three different reads to say whether anything is wrong.
  const liveOrders = shopLive?.orders
  const liveTables = shopLive?.tables
  const staffRows = shopLive?.staff ?? []
  const hourAgo = Date.now() - 60 * 60 * 1000
  const activeStaff = staffRows.filter((person) => person.last_seen && Date.parse(person.last_seen) >= hourAgo)
  const signupUrl = `${origin}/login`
  const openTableLine = liveTables && liveTables.open > 0
    ? `طاولة ${(liveTables.open_numbers ?? []).slice(0, 8).map((number) => count(number)).join(' · ')}`
    : 'مفيش طاولة مفتوحة'
  const pushQuietDays = shopLive?.push.last_seen
    ? Math.floor((Date.now() - Date.parse(shopLive.push.last_seen)) / 86_400_000)
    : null
  const quietHours = liveOrders?.last_order_at
    ? Math.floor((Date.now() - Date.parse(liveOrders.last_order_at)) / 3_600_000)
    : null

  // The faults worth waking him for, the ones that grow if nobody looks: an order nobody
  // accepted, a table left open for days, a menu that emptied, a phone that stopped
  // receiving. Each line says what is wrong and why it matters, in one breath.
  const faults: { key: string; tone: 'red' | 'orange'; title: string; detail: string }[] = []
  if (liveOrders && liveOrders.new > 0 && (liveOrders.oldest_new_minutes ?? 0) >= 10) {
    faults.push({
      key: 'unaccepted',
      tone: 'red',
      title: 'طلبات مستنية القبول',
      detail: `${count(liveOrders.new)} طلب مستني من ${count(liveOrders.oldest_new_minutes ?? 0)} دقيقة`,
    })
  }
  if (liveTables && (liveTables.oldest_open_hours ?? 0) >= 12) {
    faults.push({
      key: 'tables',
      tone: 'orange',
      title: 'طاولات مفتوحة من غير ما تتقفل',
      detail: `${count(liveTables.open)} طاولة · أقدمها مفتوحة من ${count(liveTables.oldest_open_hours ?? 0)} ساعة`,
    })
  }
  if (suspended) faults.push({ key: 'suspended', tone: 'red', title: 'الاشتراك موقوف', detail: dueLine })
  else if (expired) faults.push({ key: 'expired', tone: 'red', title: 'الاشتراك منتهي', detail: dueLine })
  else if (late) faults.push({ key: 'late', tone: 'orange', title: 'الاشتراك متأخر', detail: dueLine })
  if (shopLive && shopLive.menu.products === 0) {
    faults.push({ key: 'menu', tone: 'red', title: 'مفيش منيو على المحل', detail: 'المنيو فاضي، يعني الزبون مش هيلاقي حاجة يطلبها' })
  }
  if (shopLive && !shopLive.shop.delivery_enabled && shopLive.shop.delivery_areas > 0) {
    faults.push({
      key: 'delivery',
      tone: 'orange',
      title: 'التوصيل مقفول',
      detail: `فيه ${count(shopLive.shop.delivery_areas)} منطقة توصيل متسجلة، والتوصيل مقفول`, 
    })
  }
  if (shopLive && shopLive.push.active === 0) {
    faults.push({ key: 'push', tone: 'red', title: 'الإشعارات مش واصلة', detail: 'مفيش جهاز مسجل يستقبل طلبات المحل' })
  } else if (pushQuietDays !== null && pushQuietDays >= 2) {
    faults.push({ key: 'push-quiet', tone: 'orange', title: 'أجهزة المحل مش بتسجل', detail: `آخر جهاز سجّل من ${count(pushQuietDays)} يوم` })
  }
  if (shopLive && shopLive.push.dead > 0) {
    faults.push({ key: 'push-dead', tone: 'orange', title: 'أجهزة إشعارات ميتة', detail: `${count(shopLive.push.dead)} جهاز رفضته خدمة الإشعارات` })
  }
  // No captcha alarm: the order layer never asks for one (a guest's order is accepted
  // without it, proven end to end), so a shop without Turnstile keys is not broken.
  // The keys setting stays in the security panel for the day something enforces it.
  if (shopLive && shopLive.payment_channels === 0) {
    faults.push({ key: 'channels', tone: 'orange', title: 'مفيش رقم دفع للمحلات', detail: 'المحل مش هيقدر يحوّل ولا يبعت طلب تجديد' })
  }
  if (shopLive && !shopLive.shop.is_active) {
    faults.push({ key: 'closed', tone: 'red', title: 'المحل مقفول', detail: 'المحل مش ظاهر للزباين دلوقتي' })
  }
  if (shopLive && staffRows.length === 0) {
    faults.push({ key: 'no-staff', tone: 'red', title: 'مفيش حساب لصاحب المحل', detail: 'مفيش حد يقدر يدخل يدير المحل' })
  }
  if (shopLive && shopLive.alerts_open > 0) {
    faults.push({ key: 'alerts', tone: 'orange', title: 'تنبيهات أمنية مفتوحة', detail: `${count(shopLive.alerts_open)} تنبيه على المحل ده` })
  }
  if (quietHours !== null && quietHours >= 24 && !suspended && !expired) {
    faults.push({ key: 'quiet', tone: 'orange', title: 'المحل من غير طلبات', detail: `آخر طلب من ${count(quietHours)} ساعة` })
  }
  const redFaults = faults.filter((fault) => fault.tone === 'red').length

  return (
    <div dir="rtl" className={CONSOLE_PAGE}>
      <ConsoleStyle />
      <ConsoleGlow />

      <div className="relative mx-auto w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl">
        <div className="flex items-center justify-between gap-3">
          <Link to="/platform" className="inline-flex items-center gap-1 text-[12px] font-bold text-[#fc7c01]">
            ← كل المحلات
          </Link>
          <ThemeToggle className="h-9 w-9" />
        </div>

        <header className="pf-rise mb-4 mt-3 flex items-center gap-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-1">
            {theme?.logo_url
              ? <img src={theme.logo_url} alt="" className="h-full w-full object-contain" />
              : <span className="font-display text-lg text-[#5c6b60]">{row.name_ar.slice(0, 1)}</span>}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="break-words font-display text-xl font-extrabold leading-tight">{row.name_ar}</h1>
            <p dir="ltr" className="truncate text-right text-[11px] text-[#7f93b0]">{row.name_en} · {row.shop_id}</p>
          </div>
          {subsReady && (
            <span
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                suspended
                  ? 'border-[#ff6b6b]/40 bg-[#ff6b6b]/15 text-[#ffb4b4]'
                  : expired
                    ? 'border-[#ffb35c]/45 bg-[#ffb35c]/15 text-[#ffdcb4]'
                    : late
                      ? 'border-[#ffb35c]/40 bg-[#ffb35c]/15 text-[#ffdcb4]'
                      : 'border-[#fc7c01]/40 bg-[#fc7c01]/15 text-[#ffc49b]'
              }`}
            >
              {suspended ? 'موقوف' : expired ? 'منتهي' : late ? 'متأخر' : 'نشط'}
            </span>
          )}
        </header>

        {deleted && (
          <div className="mb-4 rounded-2xl border border-[#fc7c01]/30 bg-[#fc7c01]/10 px-4 py-3">
            <p className="text-sm font-bold">{deleted}</p>
            <Link to="/platform" className="mt-1 inline-block text-[11px] font-bold text-[#fc7c01]">رجوع للمحلات</Link>
          </div>
        )}
        {error && <p className="mb-4 rounded-2xl bg-[#3b1616] px-4 py-3 text-sm text-[#ffb4b4]">{error}</p>}

        {/* 1. What the shop is doing right now: the tables, the orders, the last one, who is there. */}
        <section className="pf-rise mb-3" style={{ animationDelay: '40ms' }}>
          <div className="mb-2 flex items-center justify-between gap-3 px-1">
            <h2 className="flex items-center gap-1.5 font-display text-base font-bold">
              <Activity className="h-4 w-4 text-[#fc7c01]" aria-hidden="true" />
              المحل دلوقتي
            </h2>
            <span className="flex items-center gap-1.5 text-[10px] text-[#9fb3cf]">
              <span className={`h-2 w-2 rounded-full ${live ? 'pf-live bg-[#fc7c01]' : 'bg-[#6b7d70]'}`} aria-hidden="true" />
              {live ? 'بيتحدّث مع كل طلب' : 'التحديث التلقائي مش شغال'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className={`rounded-2xl border px-3 py-3 ${(liveTables?.open ?? 0) > 0 ? 'border-[#fc7c01]/35 bg-[#fc7c01]/10' : 'border-white/10 bg-white/[0.05]'}`}>
              <p className="text-[10.5px] text-[#9fb3cf]">طاولات مفتوحة</p>
              <p className="mt-1 font-display text-2xl font-extrabold leading-none text-white">
                <Num value={liveTables?.open ?? 0} format={count} />
                <span className="text-[11px] font-bold text-[#7f93b0]"> من {count(liveTables?.total ?? 0)}</span>
              </p>
              <p className="mt-1 truncate text-[10px] text-[#7f93b0]">{openTableLine}</p>
            </div>

            <div className={`rounded-2xl border px-3 py-3 ${(liveOrders?.in_flight ?? 0) > 0 ? 'border-[#ffb35c]/35 bg-[#ffb35c]/10' : 'border-white/10 bg-white/[0.05]'}`}>
              <p className="text-[10.5px] text-[#9fb3cf]">طلبات شغالة</p>
              <p className="mt-1 font-display text-2xl font-extrabold leading-none text-white">
                <Num value={liveOrders?.in_flight ?? 0} format={count} />
              </p>
              <p className="mt-1 truncate text-[10px] text-[#7f93b0]">
                {(liveOrders?.in_flight ?? 0) === 0
                  ? 'مفيش طلب في النص'
                  : `${count(liveOrders?.new ?? 0)} مستني · ${count(liveOrders?.preparing ?? 0)} بيتجهّز · ${count(liveOrders?.ready ?? 0)} جاهز`}
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.05] px-3 py-3">
              <p className="text-[10.5px] text-[#9fb3cf]">آخر طلب</p>
              <p className="mt-1 font-display text-[15px] font-extrabold leading-tight text-white">{lastOrder.text}</p>
              <p className="mt-1 truncate text-[10px] text-[#7f93b0]">
                {lastOrder.quiet ?? `${count(liveOrders?.today ?? row.orders_today)} طلب النهارده · ${count(liveOrders?.settled_7d ?? 0)} في آخر 7 أيام`}
              </p>
            </div>

            <div className={`rounded-2xl border px-3 py-3 ${activeStaff.length > 0 ? 'border-[#fc7c01]/30 bg-[#fc7c01]/10' : 'border-white/10 bg-white/[0.05]'}`}>
              <p className="text-[10.5px] text-[#9fb3cf]">مين شغال</p>
              <p className="mt-1 font-display text-2xl font-extrabold leading-none text-white">
                <Num value={activeStaff.length} format={count} />
                <span className="text-[11px] font-bold text-[#7f93b0]"> من {count(staffRows.length)}</span>
              </p>
              <p className="mt-1 truncate text-[10px] text-[#7f93b0]">
                {activeStaff.length > 0 ? 'فيه جهاز مفتوح على المحل دلوقتي' : 'مفيش جهاز مفتوح دلوقتي'}
              </p>
            </div>
          </div>

          {staffRows.length > 0 && (
            <div className={`${PANEL} mt-2.5 !rounded-[20px] !p-0 overflow-hidden`}>
              <ul>
                {staffRows.map((person) => {
                  const onNow = Boolean(person.last_seen && Date.parse(person.last_seen) >= hourAgo)
                  return (
                    <li key={person.email} className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5 last:border-b-0">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${onNow ? 'bg-[#fc7c01]' : 'bg-white/25'}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span dir="ltr" className="block truncate text-left text-[11.5px] font-bold text-white/85">{person.email}</span>
                        <span className="block truncate text-[10px] text-white/40">
                          {person.role === 'owner' ? 'صاحب المحل' : person.role === 'manager' ? 'مدير' : 'موظف'}
                          {' · '}
                          {person.last_seen ? `آخر ظهور ${sinceText(person.last_seen)}` : 'مسجلش دخول من جهاز'}
                          {person.last_action_at ? ` · حرّك طلب ${sinceText(person.last_action_at)}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-[10px] text-white/35">{count(person.actions_7d)}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </section>

        {/* 2. Subscriptions are not on this platform yet: one line, no badge, no button. */}
        <section className="pf-rise mb-3" style={{ animationDelay: '70ms' }}>
          <div className="mb-2 flex items-center gap-1.5 px-1">
            <h2 className="flex items-center gap-1.5 font-display text-base font-bold">
              <Wallet className="h-4 w-4 text-[#fc7c01]" aria-hidden="true" />
              الاشتراك
            </h2>
          </div>
          <p className="rounded-[20px] border border-white/10 bg-white/[0.04] px-3.5 py-3 text-[12px] leading-6 text-white/55">
            الاشتراكات مش موجودة لسه على المنصة — مفيش باقة ولا دفعة ولا استحقاق متسجل للمحل ده.
          </p>
        </section>


        {/* 3. The link he hands a shop: the code to scan, the link to copy, and the login it goes with. */}
        <section className="pf-rise mb-3" style={{ animationDelay: '95ms' }}>
          <div className="mb-2 flex items-center justify-between gap-3 px-1">
            <h2 className="flex items-center gap-1.5 font-display text-base font-bold">
              <Link2 className="h-4 w-4 text-[#fc7c01]" aria-hidden="true" />
              لينك التسجيل
            </h2>
            <span className="truncate text-[10px] text-[#7f93b0]">{accountSummary}</span>
          </div>

          <div className={`${PANEL} !rounded-[20px]`}>
            <div className="flex items-start gap-3">
              <div className="shrink-0 rounded-xl bg-white p-1.5">
                <QRCodeSVG value={signupUrl} size={84} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] leading-5 text-[#9fb3cf]">ابعته للمحل مع الإيميل وكلمة المرور، وهو يسجّل ويدخل من هنا</p>
                <p dir="ltr" className="mt-1 truncate rounded-lg border border-white/15 bg-black/25 px-2 py-1.5 text-[11px] text-[#cfe0f5]">{signupUrl}</p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copy(signupUrl, 'signup')}
                    className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl bg-[#fc7c01] px-2 text-[11px] font-extrabold text-[#00132e]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    {copied === 'signup' ? 'اتنسخ' : 'انسخ اللينك'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void share(signupUrl, row.name_ar)}
                    className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 text-[11px] font-bold text-[#cfe0f5]"
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    إرسال
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-2.5 border-t border-white/10 pt-2.5">
              <p className="text-[11px] text-[#9fb3cf]">إيميل صاحب المحل</p>
              <div className="mt-1 flex items-center gap-2">
                <span dir="ltr" className="min-w-0 flex-1 truncate rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] text-[#cfe0f5]">
                  {row.owner_emails ?? 'مفيش صاحب محل مسجّل'}
                </span>
                {row.owner_emails && (
                  <button
                    type="button"
                    onClick={() => void copy(row.owner_emails as string, 'mail')}
                    className="shrink-0 rounded-lg border border-white/15 px-2 py-1.5 text-[11px] font-bold text-[#fc7c01]"
                  >
                    {copied === 'mail' ? 'اتنسخ' : 'نسخ'}
                  </button>
                )}
              </div>
              {(row.owner_emails ?? '').split(',').map((email) => email.trim()).filter(Boolean).length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(row.owner_emails ?? '').split(',').map((email) => email.trim()).filter(Boolean).map((email) => (
                    <button
                      key={email}
                      type="button"
                      disabled={resetting === email}
                      onClick={() => void newPassword(email)}
                      className="inline-flex items-center gap-1 rounded-full border border-white/15 px-2.5 py-1 text-[10.5px] font-bold text-[#fc7c01] disabled:opacity-50"
                    >
                      <KeyRound className="h-3 w-3" aria-hidden="true" />
                      كلمة مرور جديدة
                    </button>
                  ))}
                </div>
              )}
              {reset && (
                <div className="mt-2 rounded-xl border border-[#fc7c01]/30 bg-[#001a3d] px-2.5 py-2">
                  <p className="mb-1 text-[11px] font-bold">كلمة المرور الجديدة لـ {reset.email}</p>
                  <div className="flex items-center gap-2">
                    <code dir="ltr" className="min-w-0 flex-1 truncate rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-[11px]">
                      {reset.password}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copy(reset.password, 'new-pass')}
                      className="rounded-lg border border-[#fc7c01]/40 px-2 py-1.5 text-[10.5px] font-bold text-[#fc7c01]"
                    >
                      {copied === 'new-pass' ? 'اتنسخ' : 'انسخ'}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[10px] leading-5 text-[#9fb3cf]">{reset.password_notice}</p>
                  {reset.sessions_warning && <p className="mt-1 text-[10px] text-[#ffb4b4]">{reset.sessions_warning}</p>}
                  <button type="button" onClick={() => setReset(null)} className="mt-1.5 text-[10px] font-bold text-[#fc7c01]">
                    تمام، قفلتها
                  </button>
                </div>
              )}
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-white/10 pt-2.5">
              <button
                type="button"
                onClick={() => void copy(menuUrl, 'link')}
                className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 text-[10.5px] font-bold text-[#cfe0f5]"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                {copied === 'link' ? 'اتنسخ' : 'نسخ رابط المنيو'}
              </button>
              <button
                type="button"
                onClick={() => void copy(loginUrl, 'login')}
                className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 text-[10.5px] font-bold text-[#cfe0f5]"
              >
                <KeyRound className="h-3 w-3" aria-hidden="true" />
                {copied === 'login' ? 'اتنسخ' : 'نسخ رابط الموظفين'}
              </button>
              <a
                href={menuUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 text-[10.5px] font-bold text-[#cfe0f5]"
              >
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                افتح المنيو
              </a>
              <Link
                to={`/s/${row.shop_id}/barista`}
                className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 text-[10.5px] font-bold text-[#cfe0f5]"
              >
                <LogIn className="h-3 w-3" aria-hidden="true" />
                افتح المحل
              </Link>
            </div>
          </div>
        </section>

        {/* 4. Anything wrong, early, in the order it hurts. */}
        <section className="pf-rise mb-3" style={{ animationDelay: '120ms' }}>
          <div className="mb-2 flex items-center justify-between gap-3 px-1">
            <h2 className="flex items-center gap-1.5 font-display text-base font-bold">
              <AlertTriangle
                className={`h-4 w-4 ${redFaults > 0 ? 'text-[#ff6b6b]' : faults.length > 0 ? 'text-[#ffb35c]' : 'text-[#fc7c01]'}`}
                aria-hidden="true"
              />
              مشاكل ومحتاجة نظرة
            </h2>
            {faults.length > 0 && (
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-[#cfe0f5]">{count(faults.length)}</span>
            )}
          </div>

          {faults.length === 0 ? (
            <p className={`${PANEL} !rounded-[20px] flex items-start gap-2 text-[11.5px] leading-6 text-[#9fb3cf]`}>
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#fc7c01]" aria-hidden="true" />
              مفيش حاجة بايظة دلوقتي: المنيو موجود، والتوصيل شغال، والإشعارات واصلة.
            </p>
          ) : (
            <ul className={`${PANEL} !rounded-[20px] !p-0 overflow-hidden`}>
              {faults.map((fault) => (
                <li key={fault.key} className="flex items-start gap-2 border-b border-white/10 px-3.5 py-2.5 last:border-b-0">
                  <span
                    className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${fault.tone === 'red' ? 'bg-[#ff6b6b]' : 'bg-[#ffb35c]'}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-bold text-white">{fault.title}</span>
                    <span className="mt-0.5 block text-[10.5px] leading-5 text-white/50">{fault.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 5. The numbers he did not ask for, folded away: revenue, averages, the best sellers. */}
        <Accordion title="الأرقام والتحليلات" summary="الإيراد والمتوسط والأكثر طلبًا وآخر 14 يوم">
        <section
          className="pf-rise relative mb-4 overflow-hidden rounded-[32px] border border-[#fc7c01]/25 bg-gradient-to-br from-[#001a3d] via-[#0d2b18] to-[#0a2013] p-5"
          style={{ animationDelay: '60ms' }}
        >
          <div aria-hidden="true" className="absolute -left-10 -top-10 h-40 w-40 rounded-full border-[14px] border-[#ffb35c]/20" />
          <div className="relative flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#cfe0f5]">النهارده</h2>
            <span className="flex items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-1 text-[10px] text-[#cfe0f5]">
              <span className={`h-2 w-2 rounded-full ${live ? 'pf-live bg-[#fc7c01]' : 'bg-[#6b7d70]'}`} aria-hidden="true" />
              {live ? 'بيتحدّث لوحده مع كل طلب جديد' : 'التحديث التلقائي مش شغال'}
            </span>
          </div>

          <div className="relative mt-4 flex items-end justify-between gap-3">
            <div>
              <p className="text-[11px] text-[#9fb3cf]">طلبات النهارده</p>
              <p className="font-display text-6xl font-extrabold leading-none text-white"><Num value={row.orders_today} format={count} /></p>
            </div>
            <div className="shrink-0 rounded-2xl border border-[#ffb35c]/30 bg-[#ffb35c]/10 px-3 py-2 text-left">
              <p className="text-[11px] text-[#e9c79a]">إيراد النهارده</p>
              <p className="font-display text-2xl font-extrabold leading-tight" style={{ color: AMBER }}><Num value={row.revenue_today} format={money} /></p>
            </div>
          </div>

          <div className="relative mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] text-[#9fb3cf]">
            <span>{count(row.staff_count)} حساب · {count(row.catalog_count)} صف منيو</span>
            <span className="rounded-full bg-black/25 px-2 py-0.5">
              أول طلب {stats?.first_order_at ? shortDate(stats.first_order_at) : '—'}
            </span>
            <span className="rounded-full bg-black/25 px-2 py-0.5">من 6 الصبح بتوقيت القاهرة</span>
          </div>

          {lastOrder.quiet && <p className="relative mt-2 text-[11px] font-bold text-[#ffdcb4]">{lastOrder.quiet}</p>}
        </section>

        {window14.length > 0 && (
          <section className={`${PANEL} pf-rise mb-4`} style={{ animationDelay: '120ms' }}>
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 className="font-display text-base font-bold">آخر 14 يوم</h2>
              <span className="text-[11px] text-[#9fb3cf]">
                {count(windowOrders)} طلب · {money(windowRevenue)} في 14 يوم
              </span>
            </div>
            <div className="relative" style={{ height: 164 }}>
              {[0.25, 0.5, 0.75, 1].map((g) => (
                <div key={g} aria-hidden="true" className="absolute inset-x-0 border-t border-dashed border-white/10" style={{ top: 14 + 120 - 120 * g }} />
              ))}
              <div className="absolute inset-x-0 top-0 flex items-end justify-between gap-1" style={{ height: 164 }}>
                {window14.map((point, index) => {
                  const isToday = index === window14.length - 1
                  const h = point.orders > 0 ? Math.max(8, Math.round((point.orders / maxDay) * 120)) : 4
                  return (
                    <div
                      key={point.day}
                      // Fourteen days do not fit a phone: the older bars step aside below
                      // the sm breakpoint and the last week keeps the room it needs.
                      className={`min-w-0 flex-1 flex-col items-center justify-end gap-1 ${index < window14.length - 7 ? 'hidden sm:flex' : 'flex'}`}
                      style={{ height: 164 }}
                      title={`${point.day}: ${point.orders}`}
                    >
                      <span className="text-[10px] font-bold text-[#cfe0f5] sm:text-[11px]">{point.orders > 0 ? count(point.orders) : ''}</span>
                      <div
                        className="pf-grow w-full rounded-t-lg"
                        style={{
                          height: h,
                          animationDelay: `${index * 45}ms`,
                          background: point.orders === 0
                            ? 'rgba(255,255,255,.12)'
                            : isToday ? `linear-gradient(${AMBER},#ffdcb4)` : `linear-gradient(${ACCENT},#b4530a)`,
                        }}
                      />
                      <span className={`text-[10px] sm:text-[11px] ${isToday ? 'font-extrabold text-[#ffc06a]' : 'font-bold text-[#a9c3b2]'}`}>{point.day.slice(8)}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>
        )}

        <section className="pf-rise mb-4" style={{ animationDelay: '180ms' }}>
          <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
            <h2 className="font-display text-base font-bold">المحل من أول يوم</h2>
            <span className="text-[11px] text-[#9fb3cf]">{stats ? `${count(stats.orders_total)} طلب` : 'مش متاح'}</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {([
              ['إجمالي الطلبات', stats ? <Num key="a" value={stats.orders_total} format={count} /> : '—', true],
              ['إجمالي الإيراد', stats ? <Num key="b" value={stats.revenue_total} format={money} /> : '—', false],
              ['متوسط الطلب (30 يوم)', stats ? <Num key="c" value={stats.avg_order_30d} format={money} /> : '—', false],
              ['آخر طلب', lastOrder.text, false],
            ] as [string, ReactNode, boolean][]).map(([label, value, lead]) => (
              <div
                key={label}
                className={`relative overflow-hidden rounded-2xl border px-3 py-3 ${
                  lead ? 'border-[#fc7c01]/35 bg-[#fc7c01]/10' : 'border-white/10 bg-white/[0.05]'
                }`}
              >
                <p className="text-[10px] text-[#9fb3cf]">{label}</p>
                <p className="mt-1 font-display text-lg font-extrabold leading-tight">{value}</p>
              </div>
            ))}
          </div>

          {statusItems.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 px-1">
              <span className="text-[10px] text-[#7f93b0]">كل الطلبات:</span>
              {statusItems.map(([label, value, color]) => (
                <span key={label} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[10px] text-[#cfe0f5]">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} aria-hidden="true" />
                  {label} · {count(value)}
                </span>
              ))}
            </div>
          )}

          {busiest.length > 0 && (
            <p className="mt-3 px-1 text-[11px] text-[#9fb3cf]">
              أزحم وقت في 30 يوم: {busiest.map((slot) => `${String(slot.hour).padStart(2, '0')}:00 (${count(slot.orders)})`).join(' · ')}
            </p>
          )}
        </section>

        {stats && stats.top_products.length > 0 && (
          <section className={`${PANEL} pf-rise mb-4`} style={{ animationDelay: '210ms' }}>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 className="font-display text-base font-bold">الأكثر طلبًا</h2>
              <span className="text-[11px] text-[#9fb3cf]">آخر 30 يوم</span>
            </div>
            <ul className="space-y-2">
              {stats.top_products.slice(0, 5).map((product, index) => (
                <li key={product.product_id} className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-[10px] font-bold text-[#cfe0f5]">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px]">{product.name}</span>
                  <span className="shrink-0 text-[11px] font-bold text-[#cfe0f5]">{count(product.quantity)}</span>
                  <span className="shrink-0 text-[11px] text-[#7f93b0]">{money(product.revenue)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!stats && (
          <p className="mb-4 rounded-2xl border border-white/10 bg-white/[0.045] px-4 py-3 text-[11px] leading-relaxed text-[#9fb3cf]">
            الأرقام التفصيلية (الإجمالي، آخر 30 يوم، الأكثر طلبًا) بتظهر أول ما دالة الإحصائيات تتطبق على قاعدة البيانات.
          </p>
        )}
        </Accordion>

        <Accordion title="بيانات المحل" summary="الاسم والوصف والعنوان والموبايل والعملة">
          <ShopDetailsForm shopId={shopId} onSaved={() => void load()} />
        </Accordion>

        <Accordion title="الطاولات" summary="الحد الأقصى للطاولات وأكواد الـQR">
          <PlatformTablesCard shopId={shopId} />
        </Accordion>


        <Accordion title="الشكل والتصميم" summary="الشعار والغلاف والألوان وبوستر الـ QR ومنيو المطبوع">
          <button
            type="button"
            onClick={() => void exportMenu()}
            disabled={menuBusy}
            className="mb-1 flex w-full items-center gap-3 rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-right active:bg-white/10 disabled:opacity-50"
          >
            <Printer className="h-4 w-4 shrink-0 text-[#fc7c01]" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold">منيو المحل PDF</span>
              <span className="mt-0.5 block text-[10px] text-[#7f93b0]">مقاس A3، من أقسام وأسعار المحل ده</span>
            </span>
            <span className="shrink-0 text-[10px] font-bold text-[#fc7c01]">{menuBusy ? 'بيتجهز، استنى لحد نص دقيقة...' : 'صدّر'}</span>
          </button>
          <p className="mb-2.5 text-[10px] leading-relaxed text-[#7f93b0]">
            بيجهّز المنيو ويعرضه عليك الأول، وبعدها زرار واحد ينزّل نفس الملف على جهازك، من غير شاشة طباعة.
          </p>
          {menuNote && <p className="mb-2.5 rounded-lg bg-[#fc7c01]/10 px-2.5 py-2 text-[10px] text-[#fc7c01]">{menuNote}</p>}
          <button
            type="button"
            onClick={() => void openQr()}
            disabled={exporting}
            className="mb-2.5 flex w-full items-center gap-3 rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-right active:bg-white/10 disabled:opacity-50"
          >
            <FileDown className="h-4 w-4 shrink-0 text-[#fc7c01]" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold">بوستر الـ QR</span>
              <span className="mt-0.5 block text-[10px] text-[#7f93b0]">رتّب اللوجو والاسم والكود ونزّل PDF</span>
            </span>
            <span className="shrink-0 text-[10px] font-bold text-[#fc7c01]">{exporting ? 'بيتجهز...' : 'افتح'}</span>
          </button>
          <ShopThemePanel
            shopId={row.shop_id}
            nameAr={row.name_ar}
            theme={theme}
            onSaved={(saved) => setTheme(saved)}
          />
        </Accordion>

        <Accordion title="إدارة المحل" summary="حذف المحل">
          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="inline-flex items-center gap-1 rounded-full border border-[#ff6b6b]/40 px-3 py-1.5 text-[11px] font-bold text-[#ffb4b4]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            حذف المحل
          </button>
        </Accordion>
      </div>

      {qrOpen && qrSvg && row && (
        <QrPosterEditor
          nameAr={row.name_ar}
          nameEn={row.name_en}
          slug={row.shop_id}
          url={`${origin}/s/${row.shop_id}`}
          qrSvg={qrSvg}
          logoUrl={theme?.logo_url ?? null}
          savedLayout={savedLayout}
          onSave={(layout) => platformSaveShopPosterLayout(row.shop_id, layout)}
          onClose={() => setQrOpen(false)}
        />
      )}

      {menuWorking && !menuPreview && (
        <MenuExportProgress
          shopName={row?.name_ar ?? row?.shop_id ?? ''}
          failure={menuFailure}
          onRetry={() => void exportMenu()}
          onClose={() => {
            setMenuWorking(false)
            setMenuFailure(null)
          }}
        />
      )}

      {menuPreview && (
        <MenuPdfPreview
          shopName={row?.name_ar ?? menuPreview.shop}
          pages={menuPreview.pages}
          busy={menuBusy}
          error={menuPreviewError}
          onDownload={downloadMenu}
          onClose={() => {
            setMenuPreview(null)
            setMenuPreviewError(null)
          }}
        />
      )}

      {deleteOpen && (
        <DeleteShopDialog
          shop={row}
          onClose={() => setDeleteOpen(false)}
          onDeleted={(result) => {
            setDeleteOpen(false)
            setDeleted(
              `اتحذف «${result.name_ar}»: ${count(result.deleted_products)} منتج، ${count(result.deleted_categories)} فئة، ` +
              `${count(result.deleted_addons)} إضافة، ${count(result.deleted_staff)} حساب، ${count(result.deleted_orders)} طلب.`,
            )
            setRow(null)
            setMissing(true)
          }}
        />
      )}
    </div>
  )
}
