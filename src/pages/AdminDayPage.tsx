import { useCallback, useEffect, useMemo, useState } from 'react'
import OrderItemDetail from '../components/OrderItemDetail'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Package } from 'lucide-react'
import StaffNav from '../components/StaffNav'
import { PlanNotIncluded, useShopPlan } from '../components/PlanNotIncluded'
import ConsoleSectionNav from '../components/ConsoleSectionNav'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, PageHeader } from '../components/console'
import { getBaristaSession } from '../lib/baristaAuth'
import OfflineBanner from '../components/OfflineBanner'
import { loadAdminSnapshot, useAdminCopy } from '../lib/adminCache'
import { shopAccess, type ShopRole } from '../lib/staff'
import { useShop, useShopPath } from '../context/ShopContext'
import { backend } from '../backend'
import {
  BUSINESS_DAY_START_HOUR,
  addDaysToDateString,
  isValidDateString,
  listOrdersForDay,
  todayInBusinessZone,
} from '../lib/dailyReport'
import { isOrderSettled } from '../lib/settlement'
import { formatMoney, formatOrderTime } from '../utils/format'
import type { OrderWithItems } from '../types/order'
import { ORDER_STATUS_LABELS_AR } from '../types/order'

/**
 * /s/<slug>/admin/day: a trading day, or a stretch of them, order by order, with the
 * stock list under it.
 *
 * Two questions, both asked at closing time: what did we sell, and how much of each
 * product went out. The second is a stock record, so the quantity is the number that
 * matters and the money sits under it. The period he picks drives all three sections -
 * the totals, the products and the orders - and a day is the same trading day the
 * dashboard counts, from the shop's start hour to the next one.
 */

const MAX_SPAN_DAYS = 31

function count(value: number): string {
  return new Intl.NumberFormat('ar-EG-u-nu-latn').format(value)
}

function money(value: number): string {
  return formatMoney(Number(value) || 0)
}

function dayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  )
}

function shortDayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  )
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  let cursor = from
  for (let guard = 0; guard <= MAX_SPAN_DAYS + 1 && cursor <= to; guard += 1) {
    out.push(cursor)
    cursor = addDaysToDateString(cursor, 1)
  }
  return out
}

type DayGroup = { date: string; orders: OrderWithItems[] }

/** What the day report saves: the days it read and the period it was asked for. */
type DayCopy = { groups: DayGroup[]; from: string; to: string; role: ShopRole | null; canManage: boolean }

export default function AdminDayPage() {
  const shop = useShop()
  const p = useShopPath()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [checking, setChecking] = useState(true)
  const [role, setRole] = useState<ShopRole | null>(null)
  const [admin, setAdmin] = useState(false)
  const [canManage, setCanManage] = useState(false)
  const [groups, setGroups] = useState<DayGroup[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const plan = useShopPlan()
  // Which control is open: the chips pick a preset, the inputs open on demand.
  const [picking, setPicking] = useState<'none' | 'day' | 'range'>('none')
  const [userId, setUserId] = useState<string | null>(null)
  // The days this phone last read, so the report opens on them with no connection.
  const copy = useAdminCopy<DayCopy>('day', shop.id, userId)

  const today = todayInBusinessZone()

  const load = useCallback(async (start: string, end: string) => {
    setLoading(true)
    try {
      const dates = daysBetween(start, end)
      const slices = await Promise.all(dates.map(async (date) => ({ date, orders: await listOrdersForDay(date) })))
      setGroups(slices)
      setError(null)
      copy.save({ groups: slices, from: start, to: end, role, canManage: true })
    } catch {
      // The report opens on the last days this phone read, and says when.
      const saved = copy.restore()
      if (saved) {
        setGroups(saved.groups)
        setError(null)
      } else {
        setError('تعذر تحميل الطلبات، جرّب تحديث الصفحة')
      }
    } finally {
      setLoading(false)
    }
  }, [copy.restore, copy.save, role])

  // The period lives in the address, so a refresh or a link back lands on the same days.
  useEffect(() => {
    const rawFrom = params.get('from')
    const rawTo = params.get('to')
    const start = rawFrom && isValidDateString(rawFrom) ? rawFrom : today
    const end = rawTo && isValidDateString(rawTo) ? rawTo : start
    const [lo, hi] = start <= end ? [start, end] : [end, start]
    const clipped = daysBetween(lo, hi).length > MAX_SPAN_DAYS ? addDaysToDateString(hi, -(MAX_SPAN_DAYS - 1)) : lo
    setFrom(clipped)
    setTo(hi)
  }, [params, today])

  useEffect(() => {
    if (!from || !to) return
    void load(from, to)
    // userId is here so the first read repeats once the login is known: the copy is
    // saved under that login, and the first pass can run before it arrives.
  }, [from, to, load, userId])

  useEffect(() => {
    let cancelled = false
    async function evaluate() {
      const session = await getBaristaSession()
      if (cancelled) return
      if (!session) {
        navigate(p('barista/login'), { replace: true })
        return
      }
      const access = await shopAccess(shop.id).catch(() => null)
      if (cancelled) return
      const saved = access?.canManage ? null : loadAdminSnapshot<DayCopy>('day', shop.id, session.user.id)
      setUserId(session.user.id)
      setRole(access?.role ?? saved?.data.role ?? null)
      setAdmin(Boolean(access?.platformAdmin))
      setCanManage(Boolean(access?.canManage) || Boolean(saved?.data.canManage))
      setChecking(false)
    }
    void evaluate()
    return () => { cancelled = true }
  }, [navigate, p, shop.id])

  function applyPeriod(start: string, end: string) {
    const [lo, hi] = start <= end ? [start, end] : [end, start]
    setParams({ from: lo, to: hi }, { replace: true })
  }

  const orders = useMemo(() => groups.flatMap((group) => group.orders.map((order) => ({ order, date: group.date }))), [groups])

  // A cancelled order never happened as a sale: its money and its units stay out of
  // «الإيراد» and out of the stock record, and it is listed on its own below.
  const cancelled = useMemo(() => orders.filter((row) => row.order.status === 'cancelled'), [orders])

  // Revenue counts finished orders only: a delivery order once the driver confirms
  // delivery, a dine-in order once it is completed. Units still count every order
  // that was not cancelled, because the stock left the fridge when it was made.
  const summary = useMemo(() => {
    const sold = orders.filter((row) => row.order.status !== 'cancelled')
    const settled = sold.filter((row) => isOrderSettled(row.order))
    // The money waits for the order to finish; the day itself does not. An owner who
    // opens this at 2pm with a table waiting must see that table's order here, or he
    // concludes the platform lost it. So the count, the units and the product list
    // take every order that was not cancelled, and only «الإيراد المكتمل» waits.
    const revenue = settled.reduce((sum, row) => sum + Number(row.order.total_amount || 0), 0)
    const completed = settled.length
    const units = sold.reduce(
      (sum, row) => sum + row.order.items.reduce((line, item) => line + Number(item.quantity || 0), 0),
      0,
    )
    return { orders: sold.length, revenue, completed, live: sold.length - completed, units, cancelled: cancelled.length, days: groups.length }
  }, [orders, groups.length, cancelled.length])

  // The stock record: one line per product and size, biggest quantity first.
  const products = useMemo(() => {
    const totals = new Map<string, { name: string; size: string; quantity: number; revenue: number; orders: number }>()
    orders.forEach(({ order }) => {
      const settled = isOrderSettled(order)
      if (order.status === 'cancelled') return
      order.items.forEach((item) => {
        const key = `${item.product_name_snapshot}::${item.size}`
        const current = totals.get(key) ?? { name: item.product_name_snapshot, size: item.size, quantity: 0, revenue: 0, orders: 0 }
        // The units left the fridge whether or not the order is finished; the money
        // on the line only counts once the order is settled.
        current.quantity += Number(item.quantity || 0)
        if (settled) current.revenue += Number(item.subtotal || 0)
        current.orders += 1
        totals.set(key, current)
      })
    })
    return [...totals.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'ar'))
  }, [orders])

  if (!backend.configured) {
    return <div className="flex min-h-screen items-center justify-center bg-white/[0.06] px-6 text-center text-c-ink-muted">الشاشة غير متاحة — لم يتم ربط قاعدة البيانات بعد</div>
  }
  if (checking) {
    return <div className="flex min-h-screen items-center justify-center bg-white/[0.06] px-6 text-center text-c-ink-muted">جارِ التحقق من الدخول...</div>
  }
  // The day's sales and its stock list are order records, so a plan without orders has
  // nothing to show here. Reaching this page by its address has to say so too, not print
  // «تعذر تحميل الطلبات» from a read the server rightly refused.
  if (plan && plan.orders === false) {
    return (
      <PlanNotIncluded
        title="الطلبات والمنتجات"
        subtitle="مبيعات اليوم"
        sentence="شاشة اليوم بتجمع طلبات النهارده والمنتجات اللي خرجت. باقتك الحالية منيو للعرض بس، فمفيش طلبات تتسجل أصلًا."
      />
    )
  }

  const manager = canManage
  const isToday = from === today && to === today
  const isYesterday = from === addDaysToDateString(today, -1) && to === addDaysToDateString(today, -1)
  const isWeek = from === addDaysToDateString(today, -6) && to === today
  const periodLabel = from === to ? dayLabel(from) : `${dayLabel(from)} لـ ${dayLabel(to)}`

  const chip = (active: boolean) =>
    `min-h-9 rounded-full px-3 text-[12px] font-extrabold ${active ? 'bg-c-accent text-c-bg' : 'bg-white/[0.05] text-c-ink-muted border border-white/10'}`

  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <ConsoleGlow />
      <StaffNav admin={admin} role={role} />
      <div className="relative z-10 mx-auto w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl pt-4">
        {/* The trading-day boundary is stated once, in the subtitle, and the chosen day
            is named once, in the period card below. */}
        {copy.offline && (
          <OfflineBanner
            offline
            savedAt={copy.savedAt}
            pending={0}
            failed={[]}
            syncing={false}
            keptLabel="طلبات"
            onSync={() => { void load(from, to) }}
            onDropFailed={() => undefined}
          />
        )}
        <PageHeader
          title="الطلبات والمنتجات"
          subtitle={`يوم المحل من ${count(BUSINESS_DAY_START_HOUR)} الصبح لـ ${count(BUSINESS_DAY_START_HOUR)} الصبح: الطلبات واحد واحد، والكميات اللي خرجت.`}
        />
        <ConsoleSectionNav current="day" />

        {!manager && (
          <p className="mt-5 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm font-bold text-c-ink-muted">الشاشة دي لصاحب المحل أو المدير.</p>
        )}

        {manager && (
          <>
            {/* The period: three presets he uses at closing, then any day or any stretch. */}
            <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.05] p-3">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                <button type="button" onClick={() => { setPicking('none'); applyPeriod(today, today) }} className={chip(isToday && picking === 'none')}>النهارده</button>
                <button type="button" onClick={() => { setPicking('none'); applyPeriod(addDaysToDateString(today, -1), addDaysToDateString(today, -1)) }} className={chip(isYesterday && picking === 'none')}>امبارح</button>
                <button type="button" onClick={() => { setPicking('none'); applyPeriod(addDaysToDateString(today, -6), today) }} className={chip(isWeek && picking === 'none')}>آخر 7 أيام</button>
                <button type="button" onClick={() => setPicking('day')} className={chip(picking === 'day')}>يوم معيّن</button>
                <button type="button" onClick={() => setPicking('range')} className={`${chip(picking === 'range')} col-span-2 sm:col-span-1`}>من يوم ليوم</button>
              </div>

              {picking === 'day' && (
                <label className="mt-3 flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 shrink-0 text-c-accent" aria-hidden="true" />
                  <input
                    type="date"
                    value={from === to ? from : today}
                    max={today}
                    onChange={(event) => {
                      const value = event.target.value
                      if (isValidDateString(value)) applyPeriod(value, value)
                    }}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.06] px-3 text-[16px] md:text-[13px] font-bold text-c-ink"
                  />
                </label>
              )}

              {picking === 'range' && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="block text-[11px] font-bold text-c-ink-muted">من</span>
                    <input
                      type="date"
                      value={from}
                      max={to || today}
                      onChange={(event) => {
                        const value = event.target.value
                        if (isValidDateString(value)) applyPeriod(value, to)
                      }}
                      className="mt-1 min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.06] px-2 text-[16px] md:text-[13px] font-bold text-c-ink"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[11px] font-bold text-c-ink-muted">لـ</span>
                    <input
                      type="date"
                      value={to}
                      min={from}
                      max={today}
                      onChange={(event) => {
                        const value = event.target.value
                        if (isValidDateString(value)) applyPeriod(from, value)
                      }}
                      className="mt-1 min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.06] px-2 text-[16px] md:text-[13px] font-bold text-c-ink"
                    />
                  </label>
                </div>
              )}

              <p className="mt-2 text-[11px] font-bold text-c-ink-muted">
                {from && to
                  ? from === to
                    ? `بتشوف يوم ${periodLabel}`
                    : `بتشوف ${count(summary.days)} أيام، من ${shortDayLabel(from)} لـ ${shortDayLabel(to)}`
                  : ''}
              </p>
            </div>

            {error && (
              <p className="mt-3 rounded-2xl border border-c-danger/35 bg-white/[0.05] px-4 py-3 text-sm font-bold text-c-danger-ink">{error}</p>
            )}

            {loading && (
              <p className="mt-8 text-center text-sm font-bold text-c-ink-muted">بنجهّز الطلبات...</p>
            )}

            {!loading && (
              <>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-center">
                    <p className="text-[10px] font-bold text-c-ink-muted">طلبات</p>
                    <p className="mt-1 font-display text-lg font-bold text-c-ink">{count(summary.orders)}</p>
                    <p className="text-[10px] font-bold text-c-ink-muted">
                      {count(summary.completed)} مكتمل{summary.live > 0 ? ` · ${count(summary.live)} شغّال` : ''}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-center">
                    <p className="text-[10px] font-bold text-c-ink-muted">وحدات</p>
                    <p className="mt-1 font-display text-lg font-bold text-c-ink">{count(summary.units)}</p>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-center">
                    <p className="text-[10px] font-bold text-c-ink-muted">إيراد مكتمل</p>
                    <p className="mt-1 font-display text-lg font-bold text-c-ink">{money(summary.revenue)}</p>
                  </div>
                </div>

                {cancelled.length > 0 && (
                  <details className="mt-3 rounded-2xl border border-c-accent-soft/25 bg-c-accent-soft/10 p-4">
                    <summary className="cursor-pointer text-sm font-extrabold text-c-accent-ink">
                      ملغي ({count(cancelled.length)}) — مش داخل في الإيراد
                    </summary>
                    <div className="mt-2 space-y-2">
                      {cancelled.map(({ order }) => (
                        <div key={order.id} className="rounded-xl bg-black/25 px-3 py-2">
                          <div className="flex items-center justify-between gap-2 text-[12px] font-bold text-c-ink">
                            <span dir="ltr">{order.display_code}</span>
                            <span>{formatOrderTime(order.created_at)} · {money(order.total_amount)}</span>
                          </div>
                          <p className="mt-1 text-[11px] font-bold text-c-accent-ink">{order.cancel_reason || 'من غير سبب مسجل'}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {/* The stock record: what the shop writes down at closing. */}
                <section className="mt-3 rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                  <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-c-ink">
                    <Package className="h-4 w-4 text-c-accent" aria-hidden="true" /> المنتجات المطلوبة
                  </h2>
                  <p className="mt-0.5 text-[11px] font-bold text-c-ink-muted">
                    كل منتج بالكمية اللي خرجت {from === to ? 'في اليوم ده' : 'في الفترة دي'}.
                  </p>
                  {products.length === 0 ? (
                    <p className="mt-3 text-[12px] font-bold text-c-ink-muted">مفيش طلبات في الفترة دي.</p>
                  ) : (
                    <>
                      <ul className="mt-3 divide-y divide-white/10">
                        {products.map((product) => (
                          <li key={`${product.name}-${product.size}`} className="flex items-center justify-between gap-2 py-2">
                            <span className="min-w-0">
                              <span className="block truncate text-[13px] font-bold text-c-ink">{product.name}</span>
                              <span className="block text-[11px] font-bold text-c-ink-muted">
                                {product.size} · {count(product.orders)} سطر · {money(product.revenue)}
                              </span>
                            </span>
                            <span className="shrink-0 rounded-xl bg-c-accent/12 px-3 py-1 font-display text-base font-bold text-c-accent">
                              {count(product.quantity)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 border-t border-white/10 pt-2 text-[12px] font-extrabold text-c-ink">
                        إجمالي الوحدات {count(summary.units)} · {count(products.length)} منتج
                      </p>
                    </>
                  )}
                </section>

                {/* The orders themselves, day by day, in the order they came in. */}
                <section className="mt-3">
                  <h2 className="px-1 text-sm font-extrabold text-c-ink">الطلبات</h2>
                  {summary.orders === 0 ? (
                    <p className="mt-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 text-[12px] font-bold text-c-ink-muted">مفيش طلبات في الفترة دي.</p>
                  ) : (
                    <div className="mt-2 space-y-3">
                      {groups.filter((group) => group.orders.length > 0).map((group) => (
                        <div key={group.date}>
                          {groups.length > 1 && (
                            <div className="mb-1.5 flex items-center justify-between px-1">
                              <span className="text-[11px] font-extrabold text-c-ink-muted">{dayLabel(group.date)}</span>
                              <span className="text-[11px] font-bold text-c-ink-muted">
                                {count(group.orders.filter((order) => isOrderSettled(order)).length)} طلب · {money(group.orders.filter((order) => isOrderSettled(order)).reduce((sum, order) => sum + Number(order.total_amount || 0), 0))} مؤكد
                              </span>
                            </div>
                          )}
                          <div className="space-y-2">
                            {group.orders.map((order) => (
                              <article key={order.id} className="rounded-2xl border border-white/10 bg-white/[0.05] p-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5">
                                    <span className="font-display text-[14px] font-bold text-c-ink">{formatOrderTime(order.created_at)}</span>
                                    <span className="text-[11px] font-bold text-c-ink-muted">
                                      {order.table_number != null ? `طاولة ${count(order.table_number)}` : order.channel === 'delivery' ? 'توصيل' : 'من المنيو'}
                                    </span>
                                  </span>
                                  <span className="flex items-center gap-1.5">
                                    <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-extrabold text-c-ink-muted" dir="ltr">{order.display_code}</span>
                                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${order.status === 'completed' ? 'bg-white/[0.06] text-c-ink-muted' : 'bg-c-accent/12 text-c-accent'}`}>
                                      {ORDER_STATUS_LABELS_AR[order.status]}
                                    </span>
                                  </span>
                                </div>
                                <ul className="mt-2 space-y-1">
                                  {order.items.map((item) => (
                                    <li key={item.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                                      <span className="min-w-0 truncate font-bold text-c-ink">
                                        {/* The same line the kitchen board prints: kilos, cooking, add-ons. */}
                                        <OrderItemDetail item={item} />
                                        {item.notes ? <span className="text-c-ink-muted"> · {item.notes}</span> : null}
                                      </span>
                                      <span className="shrink-0 font-extrabold text-c-ink-muted">× {count(item.quantity)} · {money(item.subtotal)}</span>
                                    </li>
                                  ))}
                                </ul>
                                <p className="mt-2 border-t border-white/10 pt-2 text-[12px] font-extrabold text-c-ink">الإجمالي {money(order.total_amount)}</p>
                              </article>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
