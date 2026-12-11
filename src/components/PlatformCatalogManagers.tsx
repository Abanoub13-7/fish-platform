import { useCallback, useEffect, useState } from 'react'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  deletePaymentChannel,
  deleteSubscriptionPlan,
  paymentChannels,
  savePaymentChannel,
  saveSubscriptionPlan,
  subscriptionPlans,
  type PaymentChannel,
  type SubscriptionPlan,
} from '../lib/platform'
import { PANEL, count } from './console'

/**
 * The two lists the platform owner runs the money with: the plans he sells and the numbers
 * a shop transfers to. Both are edited here, in place, and both say what the shop sees.
 *
 * Deleting a plan is refused while shops are on it, and the confirmation says so before the
 * attempt: dropping a menu-only shop to "no plan" would quietly switch its ordering back on.
 */

const FIELD = 'min-h-10 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 text-[13px] text-white placeholder:text-white/35 focus:border-c-accent focus:outline-none'
const LABEL = 'mb-1 block text-[11px] font-bold text-c-ink-muted'
const SMALL = 'inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-[12px] font-bold text-white/80 active:scale-95'

function money(value: number) {
  return `${new Intl.NumberFormat('ar-EG').format(Math.round(value))} جنيه`
}

function period(months: number) {
  return months === 1 ? 'شهر' : months === 12 ? 'سنة' : `${count(months)} شهر`
}

export function PlansManager({ onChanged }: { onChanged?: () => void }) {
  const [plans, setPlans] = useState<SubscriptionPlan[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [confirming, setConfirming] = useState<SubscriptionPlan | null>(null)

  const load = useCallback(async () => {
    try {
      setPlans(await subscriptionPlans())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الباقات')
      setPlans([])
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function save() {
    if (!editing) return
    if (!editing.code.trim() || !editing.name.trim()) {
      setError('الباقة محتاجة كود واسم.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await saveSubscriptionPlan({
        code: editing.code.trim(),
        name_ar: editing.name.trim(),
        months: Math.max(1, Number(editing.months) || 1),
        price_egp: Math.max(0, Number(editing.price) || 0),
        list_price_egp: editing.listPrice.trim() ? Math.max(0, Number(editing.listPrice) || 0) : null,
        offer_note_ar: editing.note.trim() || null,
        is_active: editing.offered,
        orders_enabled: editing.orders,
        entitlements: {
          orders: editing.orders,
          overview: editing.orders && editing.overview,
          max_tables: Math.max(0, Number(editing.maxTables) || 0),
          max_staff: Math.max(0, Number(editing.maxStaff) || 0),
          max_products: Math.max(0, Number(editing.maxProducts) || 0),
        },
        grace_days: Math.max(0, Number(editing.graceDays) || 0),
        sort_order: Number(editing.order) || 0,
        features_ar: editing.features.split('\n').map((line) => line.trim()).filter(Boolean),
      })
      setEditing(null)
      setNotice('اتحفظت الباقة')
      await load()
      onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الباقة')
    } finally {
      setBusy(false)
    }
  }

  async function remove(plan: SubscriptionPlan) {
    setBusy(true)
    setError(null)
    try {
      await deleteSubscriptionPlan(plan.code)
      setConfirming(null)
      setNotice('اتشالت الباقة')
      await load()
      onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر شيل الباقة')
      setConfirming(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-bold text-c-ink-soft">
          {plans === null ? 'بنحمّل الباقات...' : plans.length ? `${count(plans.length)} باقة` : 'مفيش باقات'}
        </p>
        <button type="button" onClick={() => { setEditing(blank()); setNotice(null); setError(null) }} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg active:scale-95">
          <Plus className="h-4 w-4" aria-hidden="true" />
          أضف باقة
        </button>
      </div>

      {notice && <p className="rounded-xl border border-[#5cc98a]/30 bg-[#5cc98a]/10 px-3 py-2 text-[12px] font-bold text-c-ink-muted">{notice}</p>}
      {error && <p className="rounded-xl border border-c-danger/30 bg-c-danger/10 px-3 py-2 text-[12px] font-bold text-c-danger-ink">{error}</p>}

      {plans !== null && plans.length === 0 && !editing && (
        <div className={`${PANEL} !rounded-[18px] text-center`}>
          <p className="text-[13px] font-extrabold text-white">مفيش باقات لسه</p>
          <p className="mt-1 text-[12px] leading-6 text-c-ink-muted">
            من غير باقة، المحل بيشوف صفحة اشتراك فاضية ومش بيعرف يطلب تجديد. أضف أول باقة وحدد سعرها وهل فيها طلبات.
          </p>
          <button type="button" onClick={() => setEditing(blank())} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg">
            <Plus className="h-4 w-4" aria-hidden="true" />
            أضف أول باقة
          </button>
        </div>
      )}

      {plans?.map((plan) => {
        const perMonth = plan.months > 0 ? plan.price_egp / plan.months : plan.price_egp
        return (
          <div key={plan.code} className={`${PANEL} !rounded-[18px]`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-extrabold text-white">{plan.name_ar}</p>
                <p className="mt-0.5 text-[11px] text-c-ink-muted">كل {period(plan.months)} · {money(plan.price_egp)}</p>
                <p className="text-[11px] text-c-ink-muted">
                  الشهر بيطلع {money(perMonth)} · السنة {money(perMonth * 12)}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${plan.orders_enabled === false ? 'bg-c-accent-soft/15 text-c-accent-soft' : 'bg-[#5cc98a]/15 text-c-ink-muted'}`}>
                  {plan.orders_enabled === false ? 'منيو بس' : 'فيها طلبات'}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${plan.is_active === false ? 'bg-white/10 text-white/50' : 'bg-[#4c8dff]/15 text-c-ink-soft'}`}>
                  {plan.is_active === false ? 'موقوفة' : 'معروضة'}
                </span>
              </div>
            </div>
            <p className="mt-1 text-[11px] font-bold text-c-ink-muted">
              {plan.entitlements?.overview === false ? 'مفيش نظرة عامة' : 'فيها نظرة عامة'}
              {' · '}طاولات: {plan.entitlements?.max_tables ? count(plan.entitlements.max_tables) : 'من غير حد'}
              {' · '}موظفين: {plan.entitlements?.max_staff ? count(plan.entitlements.max_staff) : 'من غير حد'}
            </p>
            {(plan.features_ar ?? []).length > 0 && (
              <p className="mt-1.5 text-[11px] leading-5 text-c-ink-muted">{(plan.features_ar ?? []).join(' · ')}</p>
            )}

            {confirming?.code === plan.code ? (
              <div className="mt-2 rounded-xl border border-c-danger/30 bg-c-danger/10 px-3 py-2">
                <p className="text-[12px] font-bold text-c-danger-ink">
                  هتشيل «{plan.name_ar}». لو فيه محلات عليها، السيرفر هيرفض الشيل ويقولك عددهم — عشان محل «منيو بس» مايتحولش لباقة فيها طلبات من غير قرارك.
                </p>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void remove(plan)} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-danger px-3 text-[12px] font-extrabold text-c-bg">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    اشيلها
                  </button>
                  <button type="button" onClick={() => setConfirming(null)} className={SMALL}>رجوع</button>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => { setEditing(toDraft(plan)); setNotice(null); setError(null) }} className={SMALL}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  تعديل
                </button>
                <button type="button" onClick={() => setConfirming(plan)} className={SMALL}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  شيل
                </button>
              </div>
            )}
          </div>
        )
      })}

      {editing && (
        <div className={`${PANEL} !rounded-[18px]`}>
          <p className="text-[13px] font-extrabold text-white">{editing.original ? 'تعديل باقة' : 'باقة جديدة'}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className={LABEL}>الاسم اللي المحل يشوفه</span>
              <input className={FIELD} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="مثال: منيو وطلبات" />
            </label>
            <label className="block">
              <span className={LABEL}>الكود (حروف إنجليزي بدون مسافات)</span>
              <input className={FIELD} dir="ltr" value={editing.code} disabled={Boolean(editing.original)} onChange={(e) => setEditing({ ...editing, code: e.target.value })} placeholder="menu_orders" />
            </label>
            <label className="block">
              <span className={LABEL}>المدة بالشهور</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.months} onChange={(e) => setEditing({ ...editing, months: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>السعر للفترة (جنيه)</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>سعر قبل الخصم (اختياري)</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.listPrice} onChange={(e) => setEditing({ ...editing, listPrice: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>سطر العرض (اختياري)</span>
              <input className={FIELD} value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} placeholder="مثال: أول شهر مخفّض" />
            </label>
          </div>
          <label className="mt-2 block">
            <span className={LABEL}>المزايا (كل ميزة في سطر)</span>
            <textarea className={`${FIELD} min-h-[72px] py-2`} value={editing.features} onChange={(e) => setEditing({ ...editing, features: e.target.value })} />
          </label>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => setEditing({ ...editing, orders: !editing.orders })} className={`min-h-10 rounded-xl border px-3 text-right text-[12px] font-bold ${editing.orders ? 'border-[#5cc98a]/40 bg-[#5cc98a]/10 text-c-ink-muted' : 'border-c-accent-soft/40 bg-c-accent-soft/10 text-c-accent-soft'}`}>
              {editing.orders ? 'الباقة فيها طلبات (السلة والطلب شغالين)' : 'منيو بس (مفيش سلة ولا طلبات)'}
            </button>
            <button
              type="button"
              disabled={!editing.orders}
              onClick={() => setEditing({ ...editing, overview: !editing.overview })}
              className={`min-h-10 rounded-xl border px-3 text-right text-[12px] font-bold disabled:opacity-50 ${editing.overview && editing.orders ? 'border-[#5cc98a]/40 bg-[#5cc98a]/10 text-c-ink-muted' : 'border-c-accent-soft/40 bg-c-accent-soft/10 text-c-accent-soft'}`}
            >
              {!editing.orders
                ? 'النظرة العامة بتحتاج طلبات، فمقفولة مع باقة منيو'
                : editing.overview
                  ? 'فيها النظرة العامة على أرقام المحل'
                  : 'مفيش نظرة عامة (أرقام المحل مقفولة)'}
            </button>
            <label className="block">
              <span className={LABEL}>أقصى عدد طاولات (0 = من غير حد من الباقة)</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.maxTables} onChange={(e) => setEditing({ ...editing, maxTables: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>أيام السماح بعد آخر يوم (الافتراضي يوم)</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.graceDays} onChange={(e) => setEditing({ ...editing, graceDays: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>أقصى عدد حسابات موظفين مع صاحب المحل (0 = من غير حد)</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.maxStaff} onChange={(e) => setEditing({ ...editing, maxStaff: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>أقصى عدد منتجات على المنيو (0 = من غير حد)</span>
              <input className={FIELD} dir="ltr" inputMode="numeric" value={editing.maxProducts} onChange={(e) => setEditing({ ...editing, maxProducts: e.target.value })} />
            </label>
            <button type="button" onClick={() => setEditing({ ...editing, offered: !editing.offered })} className={`min-h-10 rounded-xl border px-3 text-right text-[12px] font-bold ${editing.offered ? 'border-[#4c8dff]/40 bg-[#4c8dff]/10 text-c-ink-soft' : 'border-white/15 bg-white/[0.04] text-white/60'}`}>
              {editing.offered ? 'معروضة للمحلات' : 'موقوفة (مش بتظهر للمحلات)'}
            </button>
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-c-accent px-4 text-[13px] font-extrabold text-c-bg active:scale-95">
              <Check className="h-4 w-4" aria-hidden="true" />
              حفظ
            </button>
            <button type="button" onClick={() => setEditing(null)} className={SMALL}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function ChannelsManager() {
  const [channels, setChannels] = useState<PaymentChannel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<ChannelDraft | null>(null)
  const [confirming, setConfirming] = useState<PaymentChannel | null>(null)

  const load = useCallback(async () => {
    try {
      setChannels(await paymentChannels())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل طرق الدفع')
      setChannels([])
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function save() {
    if (!editing) return
    if (!editing.method.trim() || !editing.account.trim()) {
      setError('اكتب اسم الطريقة والرقم أو الحساب.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await savePaymentChannel({
        method: editing.method.trim(),
        label_ar: editing.label.trim() || null,
        account: editing.account.trim(),
        holder: editing.holder.trim() || null,
        note_ar: editing.note.trim() || null,
        is_active: editing.offered,
      })
      setEditing(null)
      setNotice('اتحفظت طريقة الدفع')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ طريقة الدفع')
    } finally {
      setBusy(false)
    }
  }

  async function remove(channel: PaymentChannel) {
    setBusy(true)
    setError(null)
    try {
      await deletePaymentChannel(channel.method)
      setConfirming(null)
      setNotice('اتشالت طريقة الدفع')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر شيل طريقة الدفع')
      setConfirming(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-bold text-c-ink-soft">
          {channels === null ? 'بنحمّل الطرق...' : channels.length ? `${count(channels.length)} طريقة` : 'مفيش طرق دفع'}
        </p>
        <button type="button" onClick={() => { setEditing(blankChannel()); setNotice(null); setError(null) }} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg active:scale-95">
          <Plus className="h-4 w-4" aria-hidden="true" />
          أضف طريقة
        </button>
      </div>

      {notice && <p className="rounded-xl border border-[#5cc98a]/30 bg-[#5cc98a]/10 px-3 py-2 text-[12px] font-bold text-c-ink-muted">{notice}</p>}
      {error && <p className="rounded-xl border border-c-danger/30 bg-c-danger/10 px-3 py-2 text-[12px] font-bold text-c-danger-ink">{error}</p>}

      {channels !== null && channels.length === 0 && !editing && (
        <div className={`${PANEL} !rounded-[18px] text-center`}>
          <p className="text-[13px] font-extrabold text-white">مفيش طرق دفع متسجلة</p>
          <p className="mt-1 text-[12px] leading-6 text-c-ink-muted">
            المحل مش هيشوف أي رقم يحوّل عليه، ومش هيقدر يبعت إيصال. أضف طريقة واحدة على الأقل (فودافون كاش، حساب بنكي، إنستاباي).
          </p>
          <button type="button" onClick={() => setEditing(blankChannel())} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg">
            <Plus className="h-4 w-4" aria-hidden="true" />
            أضف أول طريقة
          </button>
        </div>
      )}

      {channels?.map((channel) => (
        <div key={channel.method} className={`${PANEL} !rounded-[18px]`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[14px] font-extrabold text-white">{channel.label_ar || channel.method}</p>
              <p className="mt-0.5 text-[12px] text-c-ink-soft" dir="ltr">{channel.account}</p>
              {channel.holder && <p className="text-[11px] text-c-ink-muted">{channel.holder}</p>}
              {channel.note_ar && <p className="text-[11px] text-c-ink-muted">{channel.note_ar}</p>}
            </div>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${channel.is_active === false ? 'bg-white/10 text-white/50' : 'bg-[#4c8dff]/15 text-c-ink-soft'}`}>
              {channel.is_active === false ? 'موقوفة' : 'شغالة'}
            </span>
          </div>

          {confirming?.method === channel.method ? (
            <div className="mt-2 rounded-xl border border-c-danger/30 bg-c-danger/10 px-3 py-2">
              <p className="text-[12px] font-bold text-c-danger-ink">هتشيل «{channel.label_ar || channel.method}». المحل مش هيشوف الرقم ده تاني، والدفعات القديمة بتفضل زي ما هي.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={busy} onClick={() => void remove(channel)} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-danger px-3 text-[12px] font-extrabold text-c-bg">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  اشيلها
                </button>
                <button type="button" onClick={() => setConfirming(null)} className={SMALL}>رجوع</button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => { setEditing(toChannelDraft(channel)); setNotice(null); setError(null) }} className={SMALL}>
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                تعديل
              </button>
              <button type="button" onClick={() => setConfirming(channel)} className={SMALL}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                شيل
              </button>
            </div>
          )}
        </div>
      ))}

      {editing && (
        <div className={`${PANEL} !rounded-[18px]`}>
          <p className="text-[13px] font-extrabold text-white">{editing.original ? 'تعديل طريقة دفع' : 'طريقة دفع جديدة'}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className={LABEL}>الطريقة (كود إنجليزي)</span>
              <input className={FIELD} dir="ltr" value={editing.method} disabled={Boolean(editing.original)} onChange={(e) => setEditing({ ...editing, method: e.target.value })} placeholder="vodafone_cash" />
            </label>
            <label className="block">
              <span className={LABEL}>الاسم اللي المحل يشوفه</span>
              <input className={FIELD} value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} placeholder="فودافون كاش" />
            </label>
            <label className="block">
              <span className={LABEL}>الرقم أو الحساب</span>
              <input className={FIELD} dir="ltr" value={editing.account} onChange={(e) => setEditing({ ...editing, account: e.target.value })} placeholder="01001234567" />
            </label>
            <label className="block">
              <span className={LABEL}>صاحب الحساب (اختياري)</span>
              <input className={FIELD} value={editing.holder} onChange={(e) => setEditing({ ...editing, holder: e.target.value })} />
            </label>
          </div>
          <label className="mt-2 block">
            <span className={LABEL}>ملاحظة للمحل (اختياري)</span>
            <input className={FIELD} value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} placeholder="مثال: اكتب رقم المحل في خانة الملاحظات" />
          </label>
          <button type="button" onClick={() => setEditing({ ...editing, offered: !editing.offered })} className={`mt-2 min-h-10 w-full rounded-xl border px-3 text-right text-[12px] font-bold ${editing.offered ? 'border-[#4c8dff]/40 bg-[#4c8dff]/10 text-c-ink-soft' : 'border-white/15 bg-white/[0.04] text-white/60'}`}>
            {editing.offered ? 'شغالة (المحل بيشوفها)' : 'موقوفة (مش بتظهر للمحل)'}
          </button>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-c-accent px-4 text-[13px] font-extrabold text-c-bg active:scale-95">
              <Check className="h-4 w-4" aria-hidden="true" />
              حفظ
            </button>
            <button type="button" onClick={() => setEditing(null)} className={SMALL}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

interface Draft {
  original: boolean
  code: string
  name: string
  months: string
  price: string
  listPrice: string
  note: string
  features: string
  orders: boolean
  overview: boolean
  maxTables: string
  maxStaff: string
  maxProducts: string
  graceDays: string
  offered: boolean
  order: string
}

function blank(): Draft {
  return { original: false, code: '', name: '', months: '1', price: '', listPrice: '', note: '', features: '', orders: true, overview: true, maxTables: '0', maxStaff: '0', maxProducts: '0', graceDays: '1', offered: true, order: '0' }
}

function toDraft(plan: SubscriptionPlan): Draft {
  return {
    original: true,
    code: plan.code,
    name: plan.name_ar,
    months: String(plan.months),
    price: String(plan.price_egp),
    listPrice: plan.list_price_egp == null ? '' : String(plan.list_price_egp),
    note: plan.offer_note_ar ?? '',
    features: (plan.features_ar ?? []).join('\n'),
    orders: plan.orders_enabled !== false,
    overview: plan.entitlements?.overview !== false,
    maxTables: String(plan.entitlements?.max_tables ?? 0),
    maxStaff: String(plan.entitlements?.max_staff ?? 0),
    maxProducts: String(plan.entitlements?.max_products ?? 0),
    graceDays: String(plan.grace_days ?? 1),
    offered: plan.is_active !== false,
    order: String(plan.sort_order ?? 0),
  }
}

interface ChannelDraft {
  original: boolean
  method: string
  label: string
  account: string
  holder: string
  note: string
  offered: boolean
}

function blankChannel(): ChannelDraft {
  return { original: false, method: '', label: '', account: '', holder: '', note: '', offered: true }
}

function toChannelDraft(channel: PaymentChannel): ChannelDraft {
  return {
    original: true,
    method: channel.method,
    label: channel.label_ar ?? '',
    account: channel.account ?? '',
    holder: channel.holder ?? '',
    note: channel.note_ar ?? '',
    offered: channel.is_active !== false,
  }
}
