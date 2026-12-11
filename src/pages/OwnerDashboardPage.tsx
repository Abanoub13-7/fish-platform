import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Printer, Tags } from 'lucide-react'
import { backend } from '../backend'
import { useShop, useShopPath } from '../context/ShopContext'

/**
 * The owner's console: one screen that answers "what am I selling today, and what is set?"
 *
 * It reads the same bundle the customer menu reads, so it can never show a different menu
 * from the one the shop is actually selling.
 */

interface CatalogRow {
  product_id: string
  product_name: string
  size_sort_order: number
  unit_price: number
  category_name: string
  unavailable?: boolean
}

interface Bundle {
  shop: { name_ar: string; currency_label?: string | null }
  catalog: CatalogRow[]
  categories: { id: string; name: string }[]
}

export default function OwnerDashboardPage() {
  const shop = useShop()
  const p = useShopPath()
  const [bundle, setBundle] = useState<Bundle | null>(null)
  const [lastSaved, setLastSaved] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    void (async () => {
      const { data, error: loadError } = await backend.call<Bundle>('get_menu_bundle', { p_slug: shop.id })
      if (!mounted) return
      if (loadError) setError(loadError.message)
      setBundle(data)
      const saved = await backend.call<{ updatedAt: string; date: string } | null>('get_last_price_save', { p_shop_id: shop.id })
      if (mounted && saved.data) {
        setLastSaved(new Date(saved.data.updatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }))
      }
      setLoading(false)
    })()
    return () => { mounted = false }
  }, [shop.id])

  const stats = useMemo(() => {
    if (!bundle) return null
    const dishes = new Set(bundle.catalog.map((row) => row.product_id))
    const priced = new Set(bundle.catalog.filter((row) => row.unit_price > 0).map((row) => row.product_id))
    const cheapest = bundle.catalog.reduce<number | null>((min, row) => {
      if (row.unit_price <= 0) return min
      return min === null || row.unit_price < min ? row.unit_price : min
    }, null)
    return { dishes: dishes.size, priced: priced.size, categories: bundle.categories.length, cheapest }
  }, [bundle])

  if (loading) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-c-bg-deep" aria-hidden="true" />
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-c-ink"><div className="mx-auto w-full max-w-md px-4 pb-16 pt-5">
      <h1 className="font-display text-xl font-bold text-c-bg-deep">{shop.name_ar}</h1>
      <p className="mt-1 text-xs text-c-ink-faint">
        النهارده <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })}</span>
      </p>
      {error ? <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      {stats ? (
        <section className="mt-4 grid grid-cols-3 gap-2">
          <div className="rounded-2xl border border-c-ink-soft bg-white p-3 text-center">
            <p className="text-2xl font-extrabold tabular-nums text-c-bg-deep">{stats.dishes}</p>
            <p className="mt-1 text-[11px] text-c-ink-faint">طبق</p>
          </div>
          <div className="rounded-2xl border border-c-ink-soft bg-white p-3 text-center">
            <p className="text-2xl font-extrabold tabular-nums text-c-bg-deep">{stats.priced}</p>
            <p className="mt-1 text-[11px] text-c-ink-faint">بسعر النهارده</p>
          </div>
          <div className="rounded-2xl border border-c-ink-soft bg-white p-3 text-center">
            <p className="text-2xl font-extrabold tabular-nums text-c-bg-deep">{stats.categories}</p>
            <p className="mt-1 text-[11px] text-c-ink-faint">قسم</p>
          </div>
        </section>
      ) : null}

      <div className="mt-4 space-y-2">
        <Link
          to={p('admin/prices')}
          className="flex items-center justify-between rounded-2xl bg-c-bg-deep px-4 py-4 !text-white"
        >
          <span className="flex items-center gap-2 text-base font-bold">
            <Tags className="h-5 w-5" aria-hidden="true" />
            أسعار النهارده
          </span>
          <span className="text-xs !text-white/80">عدّل الكل مرة واحدة</span>
        </Link>
        <Link
          to={p('admin/print')}
          className="flex items-center justify-between rounded-2xl border border-c-ink-soft bg-white px-4 py-4 text-c-bg-deep"
        >
          <span className="flex items-center gap-2 text-base font-bold">
            <Printer className="h-5 w-5" aria-hidden="true" />
            منيو للطباعة
          </span>
          <span className="text-xs text-c-ink-faint">A4 جاهز للطبع</span>
        </Link>
        <Link
          to={p('')}
          className="flex items-center justify-between rounded-2xl border border-c-ink-soft bg-white px-4 py-4 text-c-bg-deep"
        >
          <span className="text-base font-bold">شوف المنيو</span>
          <span className="text-xs text-c-ink-faint">افتح</span>
        </Link>
      </div>

      <section className="mt-4 rounded-2xl border border-c-ink-soft bg-white p-4">
        <p className="text-[13px] font-bold text-c-bg-deep">آخر تحديث للأسعار</p>
        <p className="mt-1 text-sm text-c-ink-faint">
          {lastSaved ? `اتحفظت الساعة ${lastSaved}` : 'لسه مفيش أسعار محفوظة النهارده'}
        </p>
      </section>

      {stats && stats.priced < stats.dishes ? (
        <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
          فيه {stats.dishes - stats.priced} طبق من غير سعر النهارده، ومش ظاهر في المنيو.
        </p>
      ) : null}
    </div></main>
  )
}
