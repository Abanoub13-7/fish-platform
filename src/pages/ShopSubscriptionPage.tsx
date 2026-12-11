import { useCallback, useEffect, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { BadgeCheck, Banknote, CalendarCheck, Clock, Eye, RefreshCw, Send, ShoppingBag, X, type LucideIcon } from 'lucide-react'
import StaffNav from '../components/StaffNav'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, PageHeader, PANEL } from '../components/console'
import { getBaristaSession } from '../lib/baristaAuth'
import { useShopOrdersEnabled } from '../context/ShopContext'
import { amIPlatformAdmin, shopAccess, type ShopRole } from '../lib/staff'
import { useShop } from '../context/ShopContext'
import { backend } from '../backend'
import {
  cancelSubscriptionRequest,
  dayMonth,
  PLAN_ACTION_LABEL,
  planPrice,
  planQuote,
  requestSubscription,
  shopBillingOverview,
  subscriptionProofUrl,
  uploadSubscriptionProof,
  type BillingOverview,
  type PaymentChannel,
  type PlanQuote,
  type SubscriptionStatus,
} from '../lib/platform'

/**
 * /s/<slug>/admin/subscription: the shop owner's own subscription page.
 *
 * The terms page has described this screen for a while - the plan, where to transfer,
 * the transfer reference and the picture of the receipt - and until now there was no
 * page behind it. Everything shown here comes from `shop_billing_overview`; the price
 * the request is filed at comes from the plan row in the database, never from this page.
 */

const STATUS_WORD: Record<SubscriptionStatus, string> = {
  active: 'الاشتراك شغّال',
  expired: 'الاشتراك منتهي',
  suspended: 'الاشتراك موقوف',
}

const STATUS_TONE: Record<SubscriptionStatus, string> = {
  active: 'bg-[#b6f36a]/15 text-[#d6ff9c] border-[#b6f36a]/30',
  expired: 'bg-c-accent-soft/15 text-c-accent-ink border-c-accent-soft/30',
  suspended: 'bg-c-danger/15 text-c-danger-ink border-c-danger/30',
}

const REQUEST_WORD: Record<string, string> = {
  pending: 'مستني تأكيد المنصة',
  confirmed: 'اتأكد',
  rejected: 'اترفض',
  canceled: 'اتلغى',
}

/** A backend sentence is shown as it is; a bare code never reaches the screen. */
function arabic(error: unknown, fallback: string): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  if (!text) return fallback
  return /[\u0600-\u06FF]/.test(text) ? text : fallback
}

/** A price as he reads it: the figure and the currency. */
function egp(value: number | string | null | undefined): string {
  return `${planPrice(value)} جنيه`
}

/** One mark per plan, the same shape and the same place on every card, so «منيو» and
 *  «أوردر» and «أوردر سنوي» are told apart at a glance instead of read twice. */
const PLAN_LOOK: Record<string, { icon: LucideIcon; label: string; tone: string }> = {
  menu: { icon: Eye, label: 'منيو للعرض', tone: 'border-c-ink-muted/40 bg-c-ink-muted/10 text-c-ink-muted' },
  orders_monthly: { icon: ShoppingBag, label: 'طلبات شهري', tone: 'border-c-accent/50 bg-c-accent/15 text-c-accent' },
  orders_yearly: { icon: CalendarCheck, label: 'سنة كاملة', tone: 'border-c-success/50 bg-c-success/15 text-c-success' },
}

function PlanBadge({ code, className = '' }: { code: string; className?: string }) {
  const look = PLAN_LOOK[code] ?? { icon: BadgeCheck, label: 'باقة', tone: 'border-c-line bg-c-panel text-c-ink-muted' }
  const Icon = look.icon
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-extrabold leading-5 ${look.tone} ${className}`}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {look.label}
    </span>
  )
}

function day(value: string | null | undefined): string {
  if (!value) return '—'
  const clean = String(value).slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? dayMonth(clean) : '—'
}

export default function ShopSubscriptionPage() {
  // Menu-only plan: the page says so before anything is paid.
  const ordersEnabled = useShopOrdersEnabled()
  const shop = useShop()
  const navigate = useNavigate()
  const [checking, setChecking] = useState(true)
  const [role, setRole] = useState<ShopRole | null>(null)
  const [platformAdmin, setPlatformAdmin] = useState(false)
  const [allowed, setAllowed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [data, setData] = useState<BillingOverview | null>(null)
  const [planCode, setPlanCode] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [proof, setProof] = useState<File | null>(null)
  const [quote, setQuote] = useState<PlanQuote | null>(null)
  const [confirmSwitch, setConfirmSwitch] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const overview = await shopBillingOverview(shop.id)
      setData(overview)
      setPlanCode((current) => current ?? overview?.plan?.code ?? overview?.plans[0]?.code ?? null)
      setError(null)
    } catch (err) {
      setError(arabic(err, 'تعذر تحميل بيانات الاشتراك دلوقتي. جرّب تاني.'))
    } finally {
      setLoading(false)
    }
  }, [shop.id])

  useEffect(() => {
    let cancelled = false
    async function evaluate() {
      if (!backend.configured) {
        setChecking(false)
        setLoading(false)
        return
      }
      const session = await getBaristaSession()
      if (!session) {
        navigate(`/s/${shop.id}/barista/login`, { replace: true })
        return
      }
      const [access, admin] = await Promise.all([
        shopAccess(shop.id).catch(() => null),
        amIPlatformAdmin().catch(() => false),
      ])
      if (cancelled) return
      setRole(access?.role ?? (admin ? 'owner' : null))
      setPlatformAdmin(admin)
      const maySee = Boolean(access?.canManage) || Boolean(admin)
      setAllowed(maySee)
      setChecking(false)
      if (maySee) await refresh()
      else setLoading(false)
    }
    void evaluate()
    return () => { cancelled = true }
  }, [navigate, refresh, shop.id])

  const pending = data?.pending ?? null
  const chosen = data?.plans.find((plan) => plan.code === planCode) ?? null

  // What the move costs, straight from the server, whenever another plan is picked.
  useEffect(() => {
    let cancelled = false
    setConfirmSwitch(false)
    if (!planCode || !data?.plan || planCode === data.plan.code) { setQuote(null); return }
    planQuote(shop.id, planCode)
      .then((result) => { if (!cancelled) setQuote(result) })
      .catch(() => { if (!cancelled) setQuote(null) })
    return () => { cancelled = true }
  }, [planCode, data?.plan?.code, shop.id])

  const switching = Boolean(quote?.switching)

  async function openProof(path: string | null | undefined) {
    if (!path) return
    try {
      const url = await subscriptionProofUrl(path)
      if (url) window.open(url, '_blank', 'noopener')
      else setError('مش لاقي صورة التحويل.')
    } catch (err) {
      setError(arabic(err, 'مش لاقي صورة التحويل.'))
    }
  }

  function pickProof(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null
    setProof(file)
    setNotice(null)
  }

  async function submit() {
    if (!chosen) return
    if (!reference.trim()) {
      setError('اكتب رقم عملية التحويل الأول.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      // A receipt that will not upload is not a reason to lose the request: it is sent,
      // and the page says plainly that the picture is not attached.
      let proofPath = ''
      let proofFailed = false
      if (proof) {
        try {
          proofPath = await uploadSubscriptionProof(shop.id, proof)
        } catch {
          proofFailed = true
        }
      }
      const result = await requestSubscription(
        shop.id,
        chosen.code,
        data?.channels[0]?.method ?? null,
        reference.trim(),
        note.trim() || null,
        proofPath,
      )
      setNotice(
        `وصل طلب ${chosen.name_ar} (${egp(result.amount_egp)}). المدة المحسوبة: من ${day(result.period_start)} لحد ${day(result.period_end)}. الباقة بتتفعل أول ما المنصة تأكد استلام المبلغ.`
        + (proofFailed ? ' ملحوظة: صورة التحويل ما اترفعتش، ابعت الصورة للمنصة على الواتس.' : ''),
      )
      setReference('')
      setNote('')
      setProof(null)
      await refresh()
    } catch (err) {
      setError(arabic(err, 'الطلب ما اتبعتش. جرّب تاني.'))
    } finally {
      setBusy(false)
    }
  }

  async function withdraw() {
    if (!pending) return
    setBusy(true)
    setError(null)
    try {
      await cancelSubscriptionRequest(pending.id)
      setConfirmingCancel(false)
      setNotice('طلب التجديد اتلغى.')
      await refresh()
    } catch (err) {
      setError(arabic(err, 'الطلب ما اتلغاش. جرّب تاني.'))
    } finally {
      setBusy(false)
    }
  }

  if (!backend.configured) {
    return <Centered>صفحة الاشتراك مش متاحة — قاعدة البيانات مش مربوطة.</Centered>
  }
  if (checking) return <Centered>جارِ التحقق من الدخول...</Centered>
  if (!allowed) return <Centered>الشاشة دي لصاحب المحل أو المدير.</Centered>

  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <ConsoleGlow />
      <StaffNav admin={platformAdmin} role={role} />
      <div className="relative z-10 mx-auto w-full max-w-3xl lg:max-w-4xl xl:max-w-5xl 2xl:max-w-6xl pt-4">
        <PageHeader
          icon={<Banknote className="h-4 w-4" aria-hidden="true" />}
          title="الاشتراك والدفع"
          subtitle={`باقة ${shop.name_ar} وميعاد التجديد وطريقة الدفع.`}
          action={
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              aria-label="تحديث"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-c-ink-soft disabled:opacity-40"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          }
        />

        {error && (
          <p className="mb-2 rounded-2xl border border-c-danger/40 bg-c-danger/10 px-3.5 py-2.5 text-[12px] font-bold leading-relaxed text-c-danger-ink">{error}</p>
        )}
        {notice && (
          <p className="mb-2 rounded-2xl border border-[#b6f36a]/40 bg-[#b6f36a]/10 px-3.5 py-2.5 text-[12px] font-bold leading-relaxed text-[#d6ff9c]">{notice}</p>
        )}

        {/* The state of the plan, and the one date that matters. */}
        <div className={`${PANEL} mb-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-extrabold ${STATUS_TONE[data?.status ?? 'active']}`}>
              <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {STATUS_WORD[data?.status ?? 'active']}
            </span>
            {typeof data?.days_left === 'number' && (
              <span className="text-[12px] font-bold text-c-ink-muted">
                {data.days_left >= 0
                  ? <>باقي <span dir="ltr" className="font-extrabold text-c-ink">{data.days_left}</span> يوم</>
                  : <>متأخر <span dir="ltr" className="font-extrabold text-c-danger-ink">{Math.abs(data.days_left)}</span> يوم</>}
              </span>
            )}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
              <dt className="text-[11px] font-bold text-c-ink-muted">الباقة الحالية</dt>
              <dd className="mt-0.5 font-extrabold text-c-ink">{data?.plan ? `${data.plan.name_ar} · ${egp(data.plan.amount_egp)}` : 'مفيش باقة مسجلة'}</dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
              <dt className="text-[11px] font-bold text-c-ink-muted">آخر يوم في الباقة</dt>
              <dd className="mt-0.5 font-extrabold text-c-ink">{day(data?.due_on)}</dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
              <dt className="text-[11px] font-bold text-c-ink-muted">المدة المدفوعة</dt>
              <dd className="mt-0.5 font-extrabold text-c-ink">{data?.plan ? `${day(data.plan.period_start)} — ${day(data.plan.period_end)}` : '—'}</dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
              <dt className="text-[11px] font-bold text-c-ink-muted">فترة السماح</dt>
              <dd className="mt-0.5 font-extrabold text-c-ink"><span dir="ltr">{data?.grace_days ?? 0}</span> يوم</dd>
            </div>
          </dl>
        </div>

        {/* An open request: what was asked, and how to take it back. */}
        {pending && (
          <div className={`${PANEL} mb-3 border-c-accent-soft/35 bg-c-accent-soft/[0.07]`}>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-c-accent-soft text-c-bg">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-extrabold text-c-accent-ink">طلب {pending.plan_name_ar} مستني تأكيد المنصة</p>
                <p className="mt-1 text-[12px] font-bold leading-relaxed text-c-accent-ink">
                  <span dir="ltr">{egp(pending.amount_egp)}</span> · اتبعت {day(pending.requested_at)}
                  {pending.reference ? <> · رقم العملية <span dir="ltr">{pending.reference}</span></> : null}
                </p>
                {pending.proof_path && (
                  <button
                    type="button"
                    onClick={() => void openProof(pending.proof_path)}
                    className="mt-2 min-h-9 rounded-full border border-c-accent-soft/50 px-3 text-[12px] font-bold text-c-accent-ink"
                  >
                    شوف صورة التحويل
                  </button>
                )}
              </div>
            </div>
            {confirmingCancel ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-bold text-c-accent-ink">تلغي طلب {pending.plan_name_ar} خلاص؟</span>
                <button
                  type="button"
                  onClick={() => void withdraw()}
                  disabled={busy}
                  className="min-h-10 rounded-xl bg-c-danger px-3.5 text-[12px] font-extrabold text-c-bg disabled:opacity-40"
                >
                  {busy ? 'بيلغي...' : 'أيوه، الغيه'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingCancel(false)}
                  disabled={busy}
                  className="min-h-10 rounded-xl border border-white/20 px-3.5 text-[12px] font-extrabold text-c-ink-soft disabled:opacity-40"
                >
                  رجوع
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingCancel(true)}
                disabled={busy}
                className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-c-danger/40 px-3.5 text-[12px] font-extrabold text-c-danger-ink disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" /> الغي الطلب
              </button>
            )}
          </div>
        )}

        {/* Asking for a plan. Hidden while a request waits, because a second one is refused. */}
        {!ordersEnabled && (
          <div className={`${PANEL} mb-3 border-c-accent/40`}>
            <p className="text-[13px] font-extrabold text-c-accent-ink">باقتك الحالية منيو للعرض بس</p>
            <p className="mt-1 text-[12px] leading-5 text-c-ink-soft">
              المنيو شغال والأسعار بتظهر، بس العملاء مش بيقدروا يطلبوا. اختار باقة فيها طلبات من تحت، والطلبات هتشتغل أول ما الدفعة تتأكد.
            </p>
          </div>
        )}

        {!pending && (
          <div className={`${PANEL} mb-3`}>
            <p className="text-[13px] font-extrabold text-c-ink">اطلب باقة</p>
            <p className="mt-1 text-[12px] leading-5 text-c-ink-muted">
              {data?.renewal_open
                ? 'التجديد مفتوح. المدة الجديدة بتتحسب من آخر يوم في باقتك، مش من يوم الدفع.'
                : data?.renewal_opens_on
                  ? `التجديد بيفتح يوم ${day(data.renewal_opens_on)}.`
                  : 'تقدر تطلب باقة من هنا في أي وقت.'}
            </p>

            {(data?.plans ?? []).length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2">
                <span className="text-[11px] font-extrabold text-c-ink-muted">علامة كل باقة:</span>
                {(data?.plans ?? []).map((plan) => <PlanBadge key={`legend-${plan.code}`} code={plan.code} />)}
              </div>
            )}

            <div className="mt-3 grid gap-2">
              {(data?.plans ?? []).map((plan) => {
                const active = plan.code === planCode
                return (
                  <button
                    key={plan.code}
                    type="button"
                    onClick={() => { setPlanCode(plan.code); setNotice(null) }}
                    aria-pressed={active}
                    className={`rounded-2xl border px-3.5 py-3 text-right transition ${
                      active ? 'border-c-accent bg-c-accent/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="mb-1.5 flex items-center justify-between gap-2">
                      <PlanBadge code={plan.code} />
                      {data?.plan?.code === plan.code && (
                        <span className="text-[10px] font-extrabold text-c-ink-muted">باقتك الحالية</span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-[13px] font-extrabold text-c-ink">{plan.name_ar}</span>
                      <span className="text-[13px] font-extrabold text-c-accent"><span dir="ltr">{egp(plan.price_egp)}</span></span>
                    </span>
                    <span className="mt-0.5 block text-[11px] font-bold text-c-ink-muted">
                      <span dir="ltr">{plan.months}</span> شهر
                      {plan.offer_note_ar ? ` · ${plan.offer_note_ar}` : ''}
                    </span>
                    {(plan.features_ar ?? []).length > 0 && (
                      <span className="mt-1.5 block text-[11px] leading-5 text-c-ink-muted">{(plan.features_ar ?? []).join(' · ')}</span>
                    )}
                    {plan.orders_enabled === false && (
                      <span className="mt-1.5 block rounded-lg bg-c-accent-soft/10 px-2 py-1 text-[11px] font-extrabold leading-5 text-c-accent-soft">
                        منيو للعرض بس — من غير سلة ومن غير طلبات
                      </span>
                    )}
                  </button>
                )
              })}
              {(data?.plans ?? []).length === 0 && (
                <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[12px] font-bold text-c-ink-muted">
                  مفيش باقات متاحة دلوقتي. كلّم صاحب المنصة.
                </p>
              )}
            </div>

            {switching && quote && (
              <div className="mt-3 rounded-2xl border border-c-accent/40 bg-c-accent/[0.07] px-3.5 py-3">
                <p className="text-[12px] font-extrabold text-c-accent-ink">الانتقال من {quote.current_plan_name_ar} إلى {quote.plan_name_ar}</p>
                <ul className="mt-2 space-y-1 text-[12px] leading-6 text-c-ink-soft">
                  <li className="flex items-center justify-between gap-2"><span>سعر {quote.plan_name_ar}</span><span dir="ltr" className="font-extrabold text-c-ink">{egp(quote.price_egp)}</span></li>
                  <li className="flex items-center justify-between gap-2"><span>المتبقي في {quote.current_plan_name_ar} ({quote.days_left} يوم)</span><span dir="ltr" className="font-extrabold text-c-ink">- {egp(quote.credit_egp)}</span></li>
                  <li className="flex items-center justify-between gap-2 border-t border-white/10 pt-1"><span className="font-extrabold text-c-ink">اللي هتدفعه دلوقتي</span><span dir="ltr" className="text-[13px] font-extrabold text-c-accent">{egp(quote.payable_egp)}</span></li>
                </ul>
                <p className="mt-1.5 text-[11px] font-bold leading-5 text-c-ink-muted">
                  الباقة الجديدة تبدأ النهارده وتنتهي {day(quote.period_end)}
                  {quote.extra_days > 0 ? `، وزدنا لك ${quote.extra_days} يوم من فرق السعر` : ''}.
                  {' '}باقتك الحالية شغالة زي ما هي لحد ما المنصة تأكد التحويل.
                </p>
              </div>
            )}

            {(data?.channels ?? []).length > 0 && (
              <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
                <p className="text-[12px] font-extrabold text-c-ink">حوّل على</p>
                <ul className="mt-1.5 space-y-1.5">
                  {(data?.channels ?? []).map((channel: PaymentChannel) => (
                    <li key={channel.method} className="text-[12px] leading-6 text-c-ink-soft">
                      <span className="font-extrabold">{channel.label_ar ?? channel.method}</span>
                      {channel.account ? <> · <span dir="ltr" className="font-extrabold text-c-ink">{channel.account}</span></> : null}
                      {channel.holder ? <> · {channel.holder}</> : null}
                      {channel.note_ar ? <span className="block text-[11px] font-bold text-c-ink-muted">{channel.note_ar}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-3 grid gap-2">
              <label className="block">
                <span className="mb-1 block text-[12px] font-bold text-c-ink-soft">رقم عملية التحويل</span>
                <input
                  value={reference}
                  onChange={(event) => { setReference(event.target.value); setNotice(null) }}
                  dir="ltr"
                  inputMode="numeric"
                  placeholder="123456789"
                  className="min-h-11 w-full rounded-xl border border-white/15 bg-c-bg/60 px-3 text-[13px] font-bold text-c-ink placeholder:text-c-ink-faint"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[12px] font-bold text-c-ink-soft">صورة التحويل</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={pickProof}
                  className="w-full rounded-xl border border-white/15 bg-c-bg/60 px-3 py-2.5 text-[12px] font-bold text-c-ink-soft file:ml-2 file:rounded-lg file:border-0 file:bg-c-accent file:px-3 file:py-1.5 file:text-[12px] file:font-extrabold file:text-c-bg"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[12px] font-bold text-c-ink-soft">ملاحظة (اختياري)</span>
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  placeholder="مثلاً: التحويل باسم أخويا"
                  className="w-full rounded-xl border border-white/15 bg-c-bg/60 px-3 py-2 text-[12px] font-bold text-c-ink placeholder:text-c-ink-faint"
                />
              </label>
              {confirmSwitch && quote ? (
                <div className="rounded-xl border border-c-accent/50 bg-c-accent/[0.08] px-3 py-2.5">
                  <p className="text-[12px] font-extrabold leading-6 text-c-ink">
                    متأكد؟ هتنتقل من {quote.current_plan_name_ar} لـ{quote.plan_name_ar} وتدفع <span dir="ltr">{egp(quote.payable_egp)}</span>،
                    والباقة الجديدة تبدأ {day(quote.period_start)} وتنتهي {day(quote.period_end)}.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void submit()}
                      disabled={busy}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-c-accent px-4 text-[12px] font-extrabold text-c-bg disabled:opacity-40"
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      {busy ? 'بيبعت...' : 'أكد الانتقال'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmSwitch(false)}
                      disabled={busy}
                      className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 px-4 text-[12px] font-extrabold text-c-ink-soft disabled:opacity-40"
                    >
                      رجوع
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => { if (switching) setConfirmSwitch(true); else void submit() }}
                  disabled={busy || !chosen || !reference.trim()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-c-accent px-4 text-[13px] font-extrabold text-c-bg disabled:opacity-40"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {busy ? 'بيبعت...' : switching ? 'راجع الانتقال' : chosen ? `ابعت طلب ${chosen.name_ar}` : 'اختار باقة'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* What happened before, so nothing is a surprise. */}
        {(data?.requests ?? []).length > 0 && (
          <div className={`${PANEL} mb-3`}>
            <p className="text-[13px] font-extrabold text-c-ink">طلباتك</p>
            <ul className="mt-2 divide-y divide-white/10">
              {(data?.requests ?? []).map((request) => (
                <li key={request.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2">
                  <span className="text-[12px] font-bold text-c-ink">
                    {request.plan_name_ar} · <span dir="ltr">{egp(request.amount_egp)}</span>
                  </span>
                  <span className="text-[11px] font-bold text-c-ink-muted">
                    {REQUEST_WORD[request.status] ?? 'طلب'}
                    {request.kind ? ` · ${PLAN_ACTION_LABEL[request.kind]}` : ''}
                    {request.requested_at ? ` · ${day(request.requested_at)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {(data?.events ?? []).length > 0 && (
          <div className={PANEL}>
            <p className="text-[13px] font-extrabold text-c-ink">سجل الاشتراك</p>
            <ul className="mt-2 divide-y divide-white/10">
              {(data?.events ?? []).map((event, index) => (
                <li key={`${event.changed_at}-${index}`} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2">
                  <span className="text-[12px] font-bold text-c-ink">
                    {STATUS_WORD[event.status]}
                    {event.plan_name_ar ? ` · ${event.plan_name_ar}` : ''}
                  </span>
                  <span className="text-[11px] font-bold text-c-ink-muted">
                    {day(event.changed_at)}{event.due_on ? ` · لحد ${day(event.due_on)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} flex min-h-screen items-center justify-center text-center`}>
      <p className="max-w-sm text-[13px] font-bold leading-relaxed text-c-ink-muted">{children}</p>
    </div>
  )
}
