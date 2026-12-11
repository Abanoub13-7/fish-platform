/**
 * GET /api/menu-pdf?shop=<id>  ->  the shop's A3 menu as a PDF.
 *
 * Platform owner only, and checked here rather than only in the page: the caller's own Appwrite
 * token is read for the account it belongs to, and the request stops unless that account carries
 * the platformadmin label. The menu itself is public data (it is the same menu the visitor sees), so the
 * gate is about who may print it, not about what it contains.
 */

import type { MenuSource } from '../src/lib/menuPdfServer'

export const config = { maxDuration: 60 }

/**
 * The headless browser unpacks the system libraries it needs (libnss3 and friends) for the
 * Lambda generation it recognises from this variable, and it only knows Node 20 and 22. This
 * deployment runs a newer Node on the same Amazon Linux 2023 image, so it is told so
 * explicitly, before the browser module is loaded; otherwise it unpacks the wrong set and
 * the launch fails on a missing libnss3.so.
 */
if (process.env.VERCEL || process.env.AWS_EXECUTION_ENV) {
  process.env.AWS_EXECUTION_ENV = 'AWS_Lambda_nodejs22.x'
}

/**
 * The menu renderer is imported when a sheet is actually asked for, not when the function
 * boots: it pulls in a headless browser, and a boot-time import of it is what turns any
 * problem with that dependency into an empty FUNCTION_INVOCATION_FAILED instead of a
 * message. Loaded this way, a failure is caught and reported.
 */
type Renderer = typeof import('../src/lib/menuPdfServer')

async function renderer(): Promise<Renderer> {
  // @ts-ignore generated bundle (scripts/bundle-renderer.mjs), no type declarations
  return (await import('./_menu-renderer.mjs')) as Renderer
}

/**
 * The PDF a preview was taken from, kept for a few minutes so the download hands back that
 * exact file. A cold start or an expired entry simply prints it again from the same rows.
 */
const printed = new Map<string, { pdf: Uint8Array; at: number }>()
const PRINTED_TTL = 15 * 60 * 1000
const PRINTED_MAX = 12

function remember(pdf: Uint8Array): string {
  const key = Math.random().toString(36).slice(2) + Date.now().toString(36)
  const now = Date.now()
  for (const [oldKey, entry] of printed) {
    if (now - entry.at > PRINTED_TTL || printed.size >= PRINTED_MAX) printed.delete(oldKey)
  }
  printed.set(key, { pdf, at: now })
  return key
}

function fail(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

const ENDPOINT = (process.env.VITE_APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '')
const PROJECT = process.env.VITE_APPWRITE_PROJECT_ID || '6b19f0910019fa72027c'
const DATABASE = process.env.VITE_APPWRITE_DATABASE_ID || 'fish'

async function appwrite(path: string, token: string) {
  const response = await fetch(`${ENDPOINT}${path}`, {
    headers: { 'x-appwrite-project': PROJECT, 'x-appwrite-jwt': token },
  })
  if (!response.ok) throw new Error(`${path.split('?')[0]}: ${response.status}`)
  return response.json()
}

async function rows(table: string, shopId: string, token: string, order: { method: string; attribute: string }, limit: number) {
  const queries = [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: order.method, attribute: order.attribute },
    { method: 'limit', values: [limit] },
  ]
  const search = queries.map((query) => `queries[]=${encodeURIComponent(JSON.stringify(query))}`).join('&')
  const json = await appwrite(`/tablesdb/${DATABASE}/tables/${table}/rows?${search}`, token)
  return (json.rows ?? []) as Record<string, unknown>[]
}

function overrides(value: unknown): Record<string, string> | null {
  if (typeof value !== 'string' || !value) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The shop's own trading day: Cairo time, and a new day at 6am, exactly like the
 *  console and the order layer count it. The PDF and the menu must agree on which
 *  price row is today's, or the sheet quotes yesterday's fish. */
function tradingDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`
  if (Number(pick('hour')) >= 6) return date
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
}

/** The same shop, categories, dishes, prices and add-ons the customer menu reads, as the sheet's input. */
async function menuSource(shopId: string, token: string): Promise<MenuSource> {
  const shop = (await appwrite(`/tablesdb/${DATABASE}/tables/shops/rows/${encodeURIComponent(shopId)}`, token)) as Record<string, unknown>
  const [categoryRows, itemRows, priceRows, addonRows] = await Promise.all([
    rows('categories', shopId, token, { method: 'orderAsc', attribute: 'sort' }, 200),
    rows('items', shopId, token, { method: 'orderAsc', attribute: 'sort' }, 500),
    rows('prices', shopId, token, { method: 'orderDesc', attribute: 'date' }, 2000),
    rows('addons', shopId, token, { method: 'orderAsc', attribute: 'sort' }, 500).catch(() => []),
  ])
  const today = tradingDay()
  const latest = new Map<string, Record<string, unknown>>()
  for (const row of priceRows) {
    const date = String(row.date)
    if (date > today) continue
    const seen = latest.get(String(row.item_id))
    if (!seen || String(seen.date) < date) latest.set(String(row.item_id), row)
  }
  const categories = categoryRowsToList(categoryRows)
  const catalog = itemRows.flatMap((row, index) => {
    const price = latest.get(String(row.$id))
    const category = categories.find((entry) => entry.id === String(row.category_id))
    const unit = String(row.unit ?? 'كيلو')
    const base = {
      product_id: String(row.$id),
      product_name: String(row.name_ar ?? ''),
      product_name_en: (row.name_en as string | null) ?? null,
      ingredients: (row.notes_ar as string | null) ?? null,
      ingredients_en: null,
      category_id: String(row.category_id),
      category_name: category?.name ?? '',
      category_name_en: category?.name_en ?? null,
      subcategory_id: null,
      subcategory_name: null,
      product_sort_order: Number(row.sort ?? index),
      is_active: row.active !== false,
      product_is_active: row.active !== false,
      seasonal_price: false,
      unavailable: !price || price.available === false,
    }
    const list: Record<string, unknown>[] = [
      { ...base, size: unit, unit_price: price ? Number(price.price) : 0, size_sort_order: 0 },
    ]
    if (unit !== 'طبق' && price && price.half_price != null) {
      list.push({ ...base, size: 'نصف كيلو', unit_price: Number(price.half_price), size_sort_order: 1 })
    }
    return list
  })
  return {
    shop: {
      id: shopId,
      slug: String(shop.slug ?? shopId),
      name_ar: String(shop.name_ar ?? ''),
      name_en: (shop.name_en as string | null) ?? null,
      phone: (shop.phone as string | null) ?? null,
      address: (shop.address_ar as string | null) ?? null,
      currency_label: 'جنيه',
      brand_color: (shop.brand_color as string | null) ?? null,
      logo_url: (shop.logo_url as string | null) ?? null,
      cover_url: (shop.cover_url as string | null) ?? null,
      theme_overrides: overrides(shop.theme_overrides),
    },
    catalog,
    categories,
    addons: addonRows
      .filter((row) => row.active !== false)
      .map((row) => ({
        id: String(row.$id),
        name: String(row.name_ar ?? ''),
        name_en: (row.name_en as string | null) ?? null,
        price: Number(row.price ?? 0),
        sort_order: Number(row.sort ?? 0),
      })),
  }
}

function categoryRowsToList(list: Record<string, unknown>[]) {
  return list.map((row, index) => ({
    id: String(row.$id),
    name: String(row.name_ar ?? ''),
    name_en: (row.name_en as string | null) ?? null,
    image_url: null,
    sort_order: Number(row.sort ?? index),
    is_active: row.active !== false,
  }))
}

function pdfResponse(pdf: Uint8Array, shopId: string): Response {
  // Sent as a stream: a response held in memory is cut at 4.5 MB by the platform, and a menu
  // with full-resolution photos is larger than that. Streamed, the size is not limited.
  const CHUNK = 64 * 1024
  let offset = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= pdf.byteLength) {
        controller.close()
        return
      }
      controller.enqueue(pdf.subarray(offset, offset + CHUNK))
      offset += CHUNK
    },
  })
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${shopId}-menu-A3.pdf"`,
      'cache-control': 'no-store',
    },
  })
}

async function handle(request: Request): Promise<Response> {
  try {
    return await route(request)
  } catch (error) {
    // Anything unexpected still answers with a reason, so a failure in production is a
    // readable message rather than an empty server error.
    const reason = error instanceof Error ? error.message : 'unknown'
    // The browser pack could not be fetched: the shop can try again in a minute, so this is
    // a 503 with its own word, not a crash.
    if (reason.includes('browser-unavailable')) return fail(503, 'browser-unavailable')
    return fail(500, `crash: ${reason}`)
  }
}

/**
 * Web-standard handler. A bare `export default function (request)` is read by the Node
 * runtime as the old (req, res) form, the returned Response is never written out and the
 * request just hangs until the platform times it out; `{ fetch }` is the form that takes a
 * Request and returns a Response.
 */
export default { fetch: handle }

async function route(request: Request): Promise<Response> {
  if (request.method !== 'GET') return fail(405, 'method-not-allowed')

  const url = new URL(request.url)

  const shopId = (url.searchParams.get('shop') || '').trim()
  if (!shopId) return fail(400, 'shop-required')

  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return fail(401, 'sign-in-required')

  try {
    const account = (await appwrite('/account', token)) as { labels?: string[] }
    const labels = Array.isArray(account.labels) ? account.labels : []
    if (!labels.includes('platformadmin') && !labels.includes('platform-admin')) return fail(403, 'not-allowed')
  } catch {
    return fail(401, 'sign-in-required')
  }

  let source: MenuSource
  try {
    source = await menuSource(shopId, token)
  } catch {
    return fail(404, 'shop-not-found')
  }

  const mode = url.searchParams.get('mode') || ''
  const key = url.searchParams.get('key') || ''

  try {
    if (key) {
      const kept = printed.get(key)
      if (kept) return pdfResponse(kept.pdf, shopId)
    }
    const { menuInputFrom, buildMenuPdf } = await renderer()
    const input = await menuInputFrom(source, shopId, url.origin)
    if (!input.sections.length) return fail(422, 'no-menu')
    const { pdf, pages, previews } = await buildMenuPdf(input, mode === 'preview')
    if (mode === 'preview') {
      const fresh = remember(pdf)
      return new Response(
        JSON.stringify({ pages: previews ?? [], key: fresh, filename: `${shopId}-menu-A3.pdf`, count: pages }),
        {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        },
      )
    }
    return pdfResponse(pdf, shopId)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown'
    return fail(500, `render-failed: ${message}`)
  }
}
