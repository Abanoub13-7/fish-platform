import { useEffect, useState } from 'react'
import { Loader2, Printer } from 'lucide-react'
import { backend } from '../backend'
import { useShop } from '../context/ShopContext'
import { buildMenuSheetHtml, sheetInputFrom } from '../lib/menuSheet'

/**
 * The printable menu sheet: one A4 landscape page, built from the same bundle the customer
 * menu reads. Shown here scaled down so it can be judged on a phone, and printed at full
 * size from the same HTML. `?raw=1` prints the sheet as the whole document, which is how a
 * headless browser saves it as a real PDF.
 */

interface Bundle {
  shop: Record<string, unknown>
  catalog: Parameters<typeof sheetInputFrom>[0]['catalog']
  categories: { id: string; name: string; name_en: string | null; sort_order: number }[]
}

export default function PrintMenuPage() {
  const shop = useShop()
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const raw = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('raw') === '1'

  useEffect(() => {
    let mounted = true
    void (async () => {
      const { data, error: loadError } = await backend.call<Bundle>('get_menu_bundle', { p_slug: shop.id })
      if (!mounted) return
      if (loadError || !data) {
        setError(loadError?.message ?? 'تعذر تحضير المنيو')
        setLoading(false)
        return
      }
      try {
        const input = sheetInputFrom(data, `${window.location.origin}/s/${shop.id}`)
        const sheet = await buildMenuSheetHtml(input)
        if (mounted) setHtml(sheet)
      } catch (err) {
        if (mounted) setError(err instanceof Error ? err.message : 'تعذر تحضير المنيو')
      } finally {
        if (mounted) setLoading(false)
      }
    })()
    return () => { mounted = false }
  }, [shop.id])

  // The sheet HTML is also exposed on the window so a headless browser can take it and
  // save it as a PDF without the app's own DOM around it.
  useEffect(() => {
    if (html) (window as unknown as { __sheetHtml?: string }).__sheetHtml = html
  }, [html])

  useEffect(() => {
    if (!html) return
    if (raw) {
      document.open()
      document.write(html)
      document.close()
    }
  }, [html, raw])

  if (raw) return null

  if (loading) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-brand" aria-hidden="true" />
      </main>
    )
  }

  if (error) {
    return <main className="px-5 py-10 text-sm text-red-700">{error}</main>
  }

  return (
    <main className="mx-auto w-full max-w-md px-4 pb-24 pt-5">
      <header className="mb-3">
        <h1 className="font-display text-xl font-bold text-ink">منيو للطباعة</h1>
        <p className="mt-1 text-xs text-ink/55">صفحة A4 عرضي · {shop.name_ar}</p>
      </header>

      <div className="overflow-hidden rounded-2xl border border-ink/12 bg-[#e9eee9]">
        <iframe
          title="معاينة المنيو"
          srcDoc={html ? html.replace('</head>', '<style>body{zoom:.3}</style></head>') : ''}
          className="h-[460px] w-full border-0"
        />
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-ink/10 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto max-w-md">
          <button
            onClick={() => {
              if (!html) return
              const frame = document.createElement('iframe')
              frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1123px;height:794px;border:0'
              document.body.appendChild(frame)
              const doc = frame.contentDocument
              if (!doc) return
              doc.open(); doc.write(html); doc.close()
              window.setTimeout(() => {
                frame.contentWindow?.focus()
                frame.contentWindow?.print()
                window.setTimeout(() => frame.remove(), 120000)
              }, 600)
            }}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 py-3 text-base font-bold text-white"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            طباعة أو حفظ PDF
          </button>
        </div>
      </div>
    </main>
  )
}
