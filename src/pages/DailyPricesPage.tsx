import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Loader2, LogOut, RefreshCw } from 'lucide-react'
import { backend } from '../backend'
import { useShop } from '../context/ShopContext'
import { tradingDate } from '../lib/tradingDate'

/**
 * Today's prices, for the owner, on a phone, in a shop.
 *
 * One screen holds every dish the shop sells: no paging, no search, no per-dish save.
 * He changes the numbers he needs and taps one button once, and every changed dish is
 * written for today's date. Yesterday's prices stay where they are, so the menu history
 * is never rewritten.
 */

interface CatalogRow {
  product_id: string
  product_name: string
  product_name_en: string | null
  size: string
  unit_price: number
  category_id: string
  category_name: string
  product_sort_order: number
  size_sort_order: number
  is_active: boolean
}

interface Bundle {
  shop: { slug: string; name_ar: string; currency_label?: string | null }
  catalog: CatalogRow[]
  categories: { id: string; name: string; sort_order: number }[]
}

interface Draft {
  kilo: string
  half: string
  available: boolean
  hasHalf: boolean
}

const todayIso = () => tradingDate()

export default function DailyPricesPage() {
  const shop = useShop()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeStep, setCodeStep] = useState<'email' | 'code'>('email')
  const [codeUserId, setCodeUserId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [authError, setAuthError] = useState<string | null>(null)
  const [bundle, setBundle] = useState<Bundle | null>(null)
  const [draft, setDraft] = useState<Record<string, Draft>>({})
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const date = todayIso()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const { data, error: loadError } = await backend.call<Bundle>('get_menu_bundle', { p_slug: shop.id })
    if (loadError || !data) {
      setError(loadError?.message ?? 'تعذر تحميل الأسعار')
      setLoading(false)
      return
    }
    const nextDraft: Record<string, Draft> = {}
    for (const row of data.catalog) {
      const current = nextDraft[row.product_id]
      if (!current) {
        nextDraft[row.product_id] = {
          kilo: row.size_sort_order === 0 ? String(row.unit_price) : '',
          half: row.size_sort_order === 1 ? String(row.unit_price) : '',
          available: true,
          hasHalf: false,
        }
      } else if (row.size_sort_order === 1) {
        current.half = String(row.unit_price)
      }
      if (row.size_sort_order === 1) nextDraft[row.product_id].hasHalf = true
    }
    setBundle(data)
    setDraft(nextDraft)
    setDirty(new Set())
    setLoading(false)
  }, [shop.id])

  useEffect(() => {
    let mounted = true
    void (async () => {
      const { data } = await backend.auth.getSession()
      if (!mounted) return
      const signed = Boolean(data?.session)
      setSignedIn(signed)
      if (signed) await load()
      else setLoading(false)
    })()
    return () => { mounted = false }
  }, [load])

  async function sendCode(event?: React.FormEvent) {
    event?.preventDefault()
    setAuthError(null)
    setSending(true)
    const { data, error: sendError } = await backend.auth.sendEmailCode(email.trim())
    setSending(false)
    if (sendError || !data) {
      setAuthError(sendError?.message ?? 'تعذر إرسال الكود')
      return
    }
    setCodeUserId(data.userId)
    setCodeStep('code')
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault()
    if (!codeUserId) return
    setAuthError(null)
    setSending(true)
    const { error: verifyError } = await backend.auth.verifyEmailCode({ userId: codeUserId, secret: code.trim() })
    setSending(false)
    if (verifyError) {
      setAuthError('الكود مش صح أو انتهت صلاحيته')
      return
    }
    setSignedIn(true)
    setCode('')
    await load()
  }

  async function signOut() {
    await backend.auth.signOut()
    setSignedIn(false)
    setBundle(null)
    setDraft({})
  }

  const groups = useMemo(() => {
    if (!bundle) return []
    const byCategory = new Map<string, { name: string; sort: number; rows: CatalogRow[] }>()
    for (const row of bundle.catalog) {
      const entry = byCategory.get(row.category_id) ?? {
        name: row.category_name,
        sort: bundle.categories.find((c) => c.id === row.category_id)?.sort_order ?? 0,
        rows: [],
      }
      if (!entry.rows.some((r) => r.product_id === row.product_id)) entry.rows.push(row)
      byCategory.set(row.category_id, entry)
    }
    return [...byCategory.values()].sort((a, b) => a.sort - b.sort)
  }, [bundle])

  function change(productId: string, field: 'kilo' | 'half', value: string) {
    setDraft((prev) => ({ ...prev, [productId]: { ...prev[productId], [field]: value } }))
    setDirty((prev) => new Set(prev).add(productId))
    setSavedAt(null)
  }

  async function saveAll() {
    if (!bundle || dirty.size === 0) return
    setSaving(true)
    setError(null)
    const rows = [...dirty].map((productId) => {
      const entry = draft[productId]
      return {
        item_id: productId,
        price: Number(entry.kilo || 0),
        // the shop sells by the kilo only: there is no half-kilo price to write
        half_price: null,
        available: entry.available,
      }
    })
    const { error: saveError } = await backend.call('save_daily_prices', {
      p_shop_id: shop.id,
      p_date: date,
      p_rows: rows,
    })
    setSaving(false)
    if (saveError) {
      setError(saveError.message)
      return
    }
    setDirty(new Set())
    setSavedAt(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))
  }

  if (signedIn === false) {
    return (
      <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-5 py-10">
        <h1 className="mb-1 font-display text-2xl font-bold text-c-bg-deep">دخول صاحب المطعم</h1>
        <p className="mb-6 text-sm text-c-ink-faint">اكتب بريدك، وهنبعتلك كود تدخل بيه وتعدّل أسعار النهارده.</p>
        {codeStep === 'email' ? (
          <form onSubmit={sendCode} className="space-y-3">
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="بريدك الإلكتروني"
              className="w-full rounded-2xl border border-c-ink-soft bg-white px-4 py-3 text-base text-c-bg-deep outline-none focus:border-c-bg-deep"
            />
            {authError ? <p className="text-sm text-red-600">{authError}</p> : null}
            <button type="submit" disabled={sending} className="w-full rounded-2xl bg-c-bg-deep px-4 py-3 text-base font-bold !text-white disabled:opacity-60">
              {sending ? 'بيتبعت...' : 'ابعتلي كود'}
            </button>
            <p className="text-center text-xs text-c-ink-faint">هنبعت كود من 6 أرقام على بريدك، مفيش كلمة سر.</p>
          </form>
        ) : (
          <form onSubmit={verifyCode} className="space-y-3">
            <p className="text-sm text-c-ink-faint">بعتنالك كود على {email}</p>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="الكود"
              className="w-full rounded-2xl border border-c-ink-soft bg-white px-4 py-3 text-center text-2xl font-bold tracking-[0.3em] text-c-bg-deep outline-none focus:border-c-bg-deep"
            />
            {authError ? <p className="text-sm text-red-600">{authError}</p> : null}
            <button type="submit" disabled={sending || code.length < 6} className="w-full rounded-2xl bg-c-bg-deep px-4 py-3 text-base font-bold !text-white disabled:opacity-60">
              {sending ? 'بيتأكد...' : 'دخول'}
            </button>
            <button type="button" onClick={() => void sendCode()} className="w-full py-2 text-sm text-c-ink-faint">ابعت كود تاني</button>
          </form>
        )}
      </main>
    )
  }

  if (loading) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-c-bg-deep" aria-hidden="true" />
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-c-ink"><div className="mx-auto w-full max-w-md px-4 pb-28 pt-5">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-c-bg-deep">أسعار النهارده</h1>
          <p className="mt-1 text-xs text-c-ink-faint">{shop.name_ar} · {date}</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => void load()} aria-label="تحديث" className="rounded-xl border border-c-ink-soft bg-white p-2 text-c-ink-faint">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
          <button onClick={() => void signOut()} aria-label="خروج" className="rounded-xl border border-c-ink-soft bg-white p-2 text-c-ink-faint">
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {error ? <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      {groups.map((group) => (
        <section key={group.name} className="mb-5">
          <h2 className="mb-2 text-[13px] font-bold text-c-ink-faint">{group.name}</h2>
          <div className="space-y-2">
            {group.rows.map((row) => {
              const entry = draft[row.product_id]
              if (!entry) return null
              return (
                <div key={row.product_id} className="rounded-2xl border border-c-ink-soft bg-white p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[14px] font-bold text-c-bg-deep">{row.product_name}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex-1">
                      <span className="mb-1 block text-[11px] text-c-ink-faint">{row.size}</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        value={entry.kilo}
                        onChange={(e) => change(row.product_id, 'kilo', e.target.value)}
                        className="w-full rounded-xl border border-c-ink-soft bg-white px-3 py-2 text-lg font-bold tabular-nums text-c-bg-deep outline-none focus:border-c-bg-deep"
                      />
                    </label>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}

      <div className="fixed inset-x-0 bottom-0 border-t border-c-ink-soft bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-md items-center gap-3">
          <button
            onClick={() => void saveAll()}
            disabled={saving || dirty.size === 0}
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-c-bg-deep px-4 py-3 text-base font-bold !text-white disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
            حفظ أسعار النهارده
          </button>
          {savedAt ? <span className="text-xs text-c-ink-faint">اتحفظ {savedAt}</span> : null}
        </div>
      </div>
    </div></main>
  )
}
