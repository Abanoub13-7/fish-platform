import { useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, ChevronDown, Plus, RefreshCw, SearchX, ShieldAlert, Trash2, ImagePlus, Loader2 } from 'lucide-react'
import StaffNav from '../components/StaffNav'
import OrderNotificationCenter from '../components/OrderNotificationCenter'
import AdminCatalogToolbar from '../components/AdminCatalogToolbar'
import OfflineBanner from '../components/OfflineBanner'
import AdminAddonManager from '../components/AdminAddonManager'
import CategoryManager from '../components/CategoryManager'
import { PRODUCT_IMAGE_MAX_SIDE, PRODUCT_IMAGE_QUALITY, resizeToWebp } from '../lib/imageResize'
import { deleteShopAsset, uploadProductImage } from '../lib/platform'
import { getActiveShopId } from '../lib/shop'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, PageHeader } from '../components/console'
import { menu } from '../data/menu'
import {
  addCatalogSize,
  CatalogError,
  createCatalogProduct,
  deleteCatalogProduct,
  getAdminCatalog,
  saveProductEnglish,
  getAdminMenuCategories,
  groupCatalogProducts,
  setProductActive,
  setProductSeasonalPrice,
  setProductPosition,
  setSizeActive,
  updateCatalogPrice,
  updateCatalogProduct,
  type CatalogProduct,
  type CatalogRow,
  type MenuCategory,
} from '../lib/catalog'
import { canonicalSize, getAddonSettingsAdmin, getAdminMenuAddons, getAdminProductAddons, saveProductAddons, setProductAddonsOff, type AdminMenuAddon, type ProductAddonRule } from '../lib/addons'
import { translateMenuName } from '../lib/menuTranslate'
import { ALL, buildCategoryOptions, buildSearchIndex, matchesCategory, NO_SUBCATEGORY, searchProducts } from '../lib/catalogFilter'
import { getBaristaSession, isAdminSession, onBaristaAuthChange } from '../lib/baristaAuth'
import { loadAdminSnapshot, saveAdminSnapshot } from '../lib/adminCache'
import { applyQueuedOps, looksOffline, useAdminQueue, type AdminOp } from '../lib/adminQueue'
import { backend } from '../backend'
import { useShop, useShopPath } from '../context/ShopContext'
import { shopEntitlements } from '../lib/platform'
import { shopAccess, type ShopRole } from '../lib/staff'

type SizeDraft = { id: number; size: string; price: string }
/** What the menu screen saves so it can open on a phone with no connection. */
type MenuCache = {
  rows: CatalogRow[]
  categories: MenuCategory[]
  addons: AdminMenuAddon[]
  addonRules: ProductAddonRule[]
  productsAddonsOff: string[]
  blockedSizes: string[]
  role: ShopRole | null
  canManage: boolean
}
type CategoryChoice = { id: string; name: string; subcategories: { id: string; name: string }[]; products: { id: string; name: string }[] }

const fallbackCategories: CategoryChoice[] = menu.map((category) => ({ id: category.id, name: category.name, subcategories: category.subcategories ?? [], products: [] }))

function friendlyCatalogError(error: unknown, fallback: string) {
  if (!(error instanceof CatalogError)) return fallback
  const message = error.message.toLowerCase()
  if (message.includes('already exists') || message.includes('duplicate')) return 'معرف المنتج أو المقاس موجود بالفعل'
  if (message.includes('not found')) return 'المنتج أو المقاس غير موجود في الكتالوج'
  if (message.includes('admin role')) return 'هذا الإجراء متاح لحسابات الإدارة فقط'
  if (message.includes('price')) return 'أدخل سعرًا موجبًا وبحد أقصى منزلتين عشريتين'
  return error.userMessage || fallback
}

export default function AdminMenuPage() {
  const p = useShopPath()
  const shop = useShop()
  // The plan's products line, read from the server: the page states it, and the rule
  // itself lives in the function, not in this form.
  const [productLimit, setProductLimit] = useState(0)
  useEffect(() => {
    let cancelled = false
    shopEntitlements(shop.id)
      .then((plan) => { if (!cancelled) setProductLimit(Number(plan.max_products ?? 0)) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [shop.id])
  const [role, setRole] = useState<ShopRole | null>(null)
  const [rows, setRows] = useState<CatalogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [ready, setReady] = useState(false)
  const [admin, setAdmin] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [managedCategories, setManagedCategories] = useState<MenuCategory[]>([])
  const [addons, setAddons] = useState<AdminMenuAddon[]>([])
  const [addonRules, setAddonRules] = useState<ProductAddonRule[]>([])
  const [productsAddonsOff, setProductsAddonsOff] = useState<string[]>([])
  const [blockedSizes, setBlockedSizes] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [categoryId, setCategoryId] = useState(ALL)
  const [subcategoryId, setSubcategoryId] = useState(ALL)
  const [activeSection, setActiveSection] = useState<'categories' | 'products' | 'addons'>('products')
  const [userId, setUserId] = useState<string | null>(null)
  // True while the screen is showing the copy the phone saved instead of a live read.
  const [offline, setOffline] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const navigate = useNavigate()
  // The owner's unsent changes: kept on the phone, laid over the saved catalog, and
  // sent by themselves the moment the network is back.
  const queue = useAdminQueue(shop.id, userId)
  // The newest values, read from inside refreshCatalog without making it depend on
  // every one of them (it is also called from a ref by the auth effect).
  const latest = useRef({ userId: null as string | null, role: null as ShopRole | null, categories: [] as MenuCategory[], addons: [] as AdminMenuAddon[], rules: [] as ProductAddonRule[], off: [] as string[], blocked: [] as string[] })
  latest.current = { userId, role, categories: managedCategories, addons, rules: addonRules, off: productsAddonsOff, blocked: blockedSizes }

  async function refreshCatalog(forUserId?: string) {
    setRefreshing(true)
    try {
      // Category metadata (order, names, active flag) is optional, read-only, and
      // must never block the product list if that RPC is unavailable.
      const [catalogRows, categoryRows, addonRows, addonRuleRows, addonSettings] = await Promise.all([
        getAdminCatalog(),
        getAdminMenuCategories().catch(() => null),
        getAdminMenuAddons().catch(() => null),
        getAdminProductAddons().catch(() => null),
        getAddonSettingsAdmin().catch(() => null),
      ])
      setRows(catalogRows)
      if (categoryRows) setManagedCategories(categoryRows)
      if (addonRows) setAddons(addonRows)
      if (addonRuleRows) setAddonRules(addonRuleRows)
      if (addonSettings) { setProductsAddonsOff(addonSettings.productsOff); setBlockedSizes(addonSettings.blockedSizes) }
      setError(null)
      setOffline(false)
      setSavedAt(Date.now())
      const id = forUserId ?? latest.current.userId
      if (id) {
        saveAdminSnapshot<MenuCache>('menu', shop.id, id, {
          rows: catalogRows,
          categories: categoryRows ?? latest.current.categories,
          addons: addonRows ?? latest.current.addons,
          addonRules: addonRuleRows ?? latest.current.rules,
          productsAddonsOff: addonSettings ? addonSettings.productsOff : latest.current.off,
          blockedSizes: addonSettings ? addonSettings.blockedSizes : latest.current.blocked,
          role: latest.current.role,
          canManage: true,
        })
      }
    } catch (loadError) {
      // No connection is not an error on this screen: the catalog he last saw is on
      // the phone, so it opens on that copy and says so.
      const id = forUserId ?? latest.current.userId
      const copy = id ? loadAdminSnapshot<MenuCache>('menu', shop.id, id) : null
      if (copy) {
        setRows(copy.data.rows)
        setManagedCategories(copy.data.categories)
        setAddons(copy.data.addons)
        setAddonRules(copy.data.addonRules)
        setProductsAddonsOff(copy.data.productsAddonsOff)
        setBlockedSizes(copy.data.blockedSizes)
        setOffline(true)
        setSavedAt(copy.at)
        setError(null)
      } else {
        setError(friendlyCatalogError(loadError, 'تعذر تحميل الكتالوج'))
      }
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  const refreshCatalogRef = useRef(refreshCatalog)
  refreshCatalogRef.current = refreshCatalog

  useEffect(() => {
    let mounted = true
    let loadedOnce = false

    // The one place that decides whether this page opens. It is re-run on every
    // auth event and every time the tab comes back, so a token refresh (or a phone
    // waking the tab up) can never leave a platform admin on the "admins only"
    // screen: the answer always comes from the database, not from one stale flag.
    async function evaluate() {
      const session = await getBaristaSession()
      if (!mounted) return
      if (!session) {
        setAdmin(false)
        navigate(p('barista/login'), { replace: true, state: { from: p('admin/menu') } })
        return
      }
      // The role comes from the database, and with no connection from the copy this
      // phone saved the last time it asked. A saved answer only decides what the
      // screen shows; every write is still refused by the database on its own.
      const access = await shopAccess(shop.id).catch(() => null)
      if (!mounted) return
      // With no connection shopAccess answers «no role» instead of failing, so the
      // saved copy is consulted whenever the live answer does not grant the console.
      const copy = access?.canManage ? null : loadAdminSnapshot<MenuCache>('menu', shop.id, session.user.id)
      const roleNow = access?.role ?? copy?.data.role ?? null
      const canManage = Boolean(access?.canManage) || Boolean(copy?.data.canManage)
      const allowed = isAdminSession(session) || canManage
      setRole(roleNow)
      setUserId(session.user.id)
      setAdmin(allowed)
      setReady(true)
      if (!allowed) {
        setLoading(false)
        return
      }
      if (!loadedOnce) {
        loadedOnce = true
        void refreshCatalogRef.current(session.user.id)
      }
    }

    void evaluate()
    const unsubscribe = onBaristaAuthChange(() => { void evaluate() })
    function onVisible() {
      if (document.visibilityState === 'visible') void evaluate()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      mounted = false
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [navigate, p, shop.id])

  // What he sees is the saved catalog with every change still waiting on the phone
  // laid over it, so a price he typed offline is still the price on screen.
  const shownRows = useMemo(() => applyQueuedOps(rows, queue.entries), [rows, queue.entries])
  const queuedIds = useMemo(() => new Set(queue.entries
    .filter((entry) => entry.state === 'pending' && 'productId' in entry.op)
    .map((entry) => ('productId' in entry.op ? entry.op.productId : ''))), [queue.entries])
  const allProducts = useMemo(() => groupCatalogProducts(shownRows), [shownRows])
  const productCategories = useMemo<CategoryChoice[]>(() => {
    const source = managedCategories.length > 0 ? managedCategories : fallbackCategories
    return source.map((category) => ({
      id: category.id,
      name: category.name,
      subcategories: menu.find((item) => item.id === category.id)?.subcategories ?? [],
      // Where a new product can sit is decided by the products already in the category.
      products: allProducts
        .filter((product) => product.category_id === category.id)
        .map((product) => ({ id: product.product_id, name: product.product_name })),
    }))
  }, [allProducts, managedCategories])
  // A stopped add-on is not offered to anyone, so it does not belong in the per-product list either.
  const activeAddons = useMemo(() => addons.filter((addon) => addon.is_active), [addons])
  // The real cup sizes in his catalog, cheapest first: the shop-wide switch can never invent a size.
  const shopSizes = useMemo(() => {
    const totals = new Map<string, { sum: number; count: number }>()
    for (const row of shownRows) {
      const size = canonicalSize(row.size)
      if (!size) continue
      const current = totals.get(size) ?? { sum: 0, count: 0 }
      totals.set(size, { sum: current.sum + Number(row.unit_price ?? 0), count: current.count + 1 })
    }
    return [...totals.entries()].sort((a, b) => a[1].sum / a[1].count - b[1].sum / b[1].count).map(([size]) => size)
  }, [shownRows])
  const searchIndex = useMemo(() => buildSearchIndex(allProducts), [allProducts])
  const categoryOptions = useMemo(() => buildCategoryOptions(allProducts, managedCategories), [allProducts, managedCategories])
  // Filtering is done in memory on the already-loaded catalog: no request per keystroke.
  const deferredQuery = useDeferredValue(query)
  const searched = useMemo(() => searchProducts(searchIndex, deferredQuery), [searchIndex, deferredQuery])
  // A category/subcategory that no longer exists (e.g. after a refresh) falls back to "all".
  const activeCategory = categoryOptions.some((option) => option.id === categoryId) ? categoryId : ALL
  const activeSubcategory = (() => {
    const option = categoryOptions.find((item) => item.id === activeCategory)
    if (!option || subcategoryId === ALL) return ALL
    if (subcategoryId === NO_SUBCATEGORY) return option.hasUnsubcategorized ? NO_SUBCATEGORY : ALL
    return option.subcategories.some((sub) => sub.id === subcategoryId) ? subcategoryId : ALL
  })()
  const visibleProducts = useMemo(() => searched.filter((product) => matchesCategory(product, activeCategory, activeSubcategory)), [searched, activeCategory, activeSubcategory])
  const searchCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const product of searched) counts[product.category_id] = (counts[product.category_id] ?? 0) + 1
    return counts
  }, [searched])
  const subcategoryCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const product of searched) {
      if (product.category_id !== activeCategory) continue
      const key = product.subcategory_id ?? NO_SUBCATEGORY
      counts[key] = (counts[key] ?? 0) + 1
    }
    return counts
  }, [searched, activeCategory])

  // A queue left from a previous visit is sent as soon as this screen opens online.
  useEffect(() => {
    if (!userId || queue.entries.length === 0) return
    if (navigator.onLine === false) return
    void queue.sync().then((result) => { if (result && result.sent > 0) void refreshCatalogRef.current() })
  }, [queue.entries.length, queue.sync, userId])

  if (!backend.configured) return <Message>إدارة المنيو غير متاحة، لم يتم ربط قاعدة البيانات</Message>
  if (!ready || loading) return <Message>جارِ تحميل إعدادات المنيو...</Message>
  if (!admin) {
    return <Message><ShieldAlert className="mx-auto mb-3 h-8 w-8 text-c-accent-soft" aria-hidden="true" /><p>هذا القسم مخصص لحسابات الإدارة فقط</p><Link to={p('admin/dashboard')} className="mt-4 inline-flex rounded-full bg-c-accent px-4 py-2 font-bold text-c-bg">العودة للوحة التحكم</Link></Message>
  }

  const products = allProducts
  const lockedProducts = products.filter((product) => product.locked).length
  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <ConsoleGlow />
      <StaffNav admin role={role} />
      <main className="relative z-10 mx-auto max-w-7xl">
        <nav aria-label="أقسام إعدادات المنيو" className="mb-5 grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-white/[0.045] p-2">
          <button type="button" onClick={() => setActiveSection('categories')} aria-current={activeSection === 'categories' ? 'page' : undefined} className={`flex min-h-11 items-center justify-center rounded-xl px-1.5 py-2 text-[11px] font-bold leading-tight transition sm:text-sm ${activeSection === 'categories' ? 'bg-c-accent text-c-bg' : 'text-white/60 hover:bg-white/5'}`}>إدارة الفئات</button>
          <button type="button" onClick={() => setActiveSection('products')} aria-current={activeSection === 'products' ? 'page' : undefined} className={`flex min-h-11 items-center justify-center rounded-xl px-1.5 py-2 text-[11px] font-bold leading-tight transition sm:text-sm ${activeSection === 'products' ? 'bg-c-accent text-c-bg' : 'text-white/60 hover:bg-white/5'}`}>إدارة المنتجات</button>
          <button type="button" onClick={() => setActiveSection('addons')} aria-current={activeSection === 'addons' ? 'page' : undefined} className={`flex min-h-11 items-center justify-center rounded-xl px-1.5 py-2 text-[11px] font-bold leading-tight transition sm:text-sm ${activeSection === 'addons' ? 'bg-c-accent text-c-bg' : 'text-white/60 hover:bg-white/5'}`}>إضافات المنتجات</button>
        </nav>
        <PageHeader
          title="إعدادات المنيو"
          subtitle="إدارة الفئات والمنتجات والإضافات من مكان واحد."
          action={activeSection === 'products' ? <div className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-2 sm:flex sm:w-auto"><button type="button" onClick={() => void refreshCatalog()} disabled={refreshing} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-2.5 text-[12px] font-bold text-white/80 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" /> تحديث</button><NewProductForm categories={productCategories} onCreated={async (productId) => { await refreshCatalog(); setNotice(`تمت إضافة المنتج بنجاح — المعرف ${productId}`) }} /></div> : undefined}
        />
        <OrderNotificationCenter />
        {(offline || queue.entries.length > 0) && (
          <OfflineBanner
            offline={offline}
            savedAt={savedAt}
            pending={queue.pending}
            failed={queue.failed}
            syncing={queue.syncing}
            keptLabel="تعديلات"
            onSync={() => { void queue.sync().then((result) => { if (result && result.sent > 0) void refreshCatalog() }) }}
            onDropFailed={queue.drop}
          />
        )}
        {notice && <Notice onDismiss={() => setNotice(null)}>{notice}</Notice>}
        {error && <Alert>{error}</Alert>}
        {activeSection === 'categories' && <CategoryManager categories={managedCategories} onRefresh={refreshCatalog} onNotice={setNotice} />}
        {activeSection === 'addons' && <AdminAddonManager onNotice={setNotice} sizes={shopSizes} />}
        {activeSection === 'products' && <>
          <div className="mb-2">
            <h2 className="font-bold text-white">المنتجات</h2>
            <p className="text-[11px] text-white/45">
              {productLimit > 0 ? `${products.length} من ${productLimit} منتج في باقتك` : `${products.length} منتج في الكتالوج`}
            </p>
          </div>
          {productLimit > 0 && products.length >= productLimit && (
            <div className="mb-2 rounded-2xl border border-c-accent/40 bg-c-accent/[0.08] px-3 py-2.5">
              <p className="text-[12px] font-extrabold text-c-accent-ink">
                وصلت لحد المنتجات في باقتك ({productLimit} منتج).
              </p>
              <p className="mt-1 text-[12px] leading-6 text-c-ink-soft">
                عشان تضيف منتج جديد، شيل منتج من الكتالوج أو ترقّي لباقة من غير حد للمنتجات.
              </p>
              <Link
                to={p('admin/subscription')}
                className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg"
              >
                شوف الباقات
              </Link>
            </div>
          )}
          {lockedProducts > 0 && (
            <p className="mb-2 rounded-2xl border border-clay-500/40 bg-clay-500/10 px-3 py-2 text-[12px] font-bold leading-6 text-c-accent-soft">
              {lockedProducts} منتج متوقف لأنهم زيادة عن حد باقتك: مش ظاهرين للعملاء، ولسه موجودين عندك.
            </p>
          )}
          {products.length > 0 && <AdminCatalogToolbar query={query} onQueryChange={setQuery} categories={categoryOptions} categoryId={activeCategory} subcategoryId={activeSubcategory} onCategoryChange={(id) => { setCategoryId(id); setSubcategoryId(ALL) }} onSubcategoryChange={setSubcategoryId} searchCounts={searchCounts} searchTotal={searched.length} subcategoryCounts={subcategoryCounts} shown={visibleProducts.length} total={products.length} />}
          {products.length === 0 && <p className="rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-12 text-center text-sm text-white/50">لا توجد منتجات في الكتالوج</p>}
          {products.length > 0 && visibleProducts.length === 0 && <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-12 text-center text-sm text-white/50"><SearchX className="mx-auto mb-3 h-8 w-8 text-c-accent-soft" aria-hidden="true" /><p className="font-bold text-white/80">لا توجد منتجات مطابقة</p><p className="mt-1">جرّب كلمة أخرى{activeCategory !== ALL ? ' أو اعرض كل المنتجات' : ''}.</p><div className="mt-4 flex flex-wrap justify-center gap-2">{query.trim() && <button type="button" onClick={() => setQuery('')} className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/70">مسح البحث</button>}{activeCategory !== ALL && <button type="button" onClick={() => { setCategoryId(ALL); setSubcategoryId(ALL) }} className="rounded-full bg-c-accent px-4 py-2 text-xs font-bold text-c-bg">عرض كل المنتجات</button>}</div></div>}
          <ProductColumns
            products={visibleProducts.map((product) => (
              <ProductManager
                key={product.product_id}
                product={product}
                addons={activeAddons}
                rules={addonRules}
                addonsOff={productsAddonsOff.includes(product.product_id)}
                blockedSizes={blockedSizes}
                queued={queuedIds.has(product.product_id)}
                onRefresh={refreshCatalog}
                onNotice={setNotice}
                onQueue={queue.add}
              />
            ))}
          />
        </>}
      </main>
    </div>
  )
}

/** How many columns the products sit in: the same steps the grid used. */
function useColumnCount(): number {
  const read = () => {
    if (typeof window === 'undefined') return 1
    if (window.matchMedia('(min-width: 1280px)').matches) return 3
    return window.matchMedia('(min-width: 640px)').matches ? 2 : 1
  }
  const [count, setCount] = useState(read)
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1280px)')
    const mid = window.matchMedia('(min-width: 640px)')
    const update = () => setCount(read())
    update()
    wide.addEventListener('change', update)
    mid.addEventListener('change', update)
    return () => {
      wide.removeEventListener('change', update)
      mid.removeEventListener('change', update)
    }
  }, [])
  return count
}

/**
 * The products in independent columns.
 *
 * A CSS grid row is as tall as its tallest card, so opening one product's editor
 * stretched the card beside it into a tall empty box - which is the gap he saw. Here
 * each column flows on its own: only the column holding the open product grows, and
 * its neighbour keeps its own height. Products are dealt one per column in turn, so
 * the order on screen is still the order in the catalog.
 */
function ProductColumns({ products }: { products: ReactNode[] }) {
  const count = useColumnCount()
  const columns = useMemo(() => {
    const out: ReactNode[][] = Array.from({ length: count }, () => [])
    products.forEach((product, index) => out[index % count].push(product))
    return out
  }, [products, count])
  return (
    <div className="flex min-w-0 items-start gap-3 sm:gap-4">
      {columns.map((column, index) => (
        <div key={index} className="flex min-w-0 flex-1 flex-col gap-3 sm:gap-4">{column}</div>
      ))}
    </div>
  )
}

function ProductManager({ product, addons, rules, addonsOff, blockedSizes, queued, onRefresh, onNotice, onQueue }: { product: CatalogProduct; addons: AdminMenuAddon[]; rules: ProductAddonRule[]; addonsOff: boolean; blockedSizes: string[]; queued: boolean; onRefresh: () => Promise<void>; onNotice: (message: string) => void; onQueue: (ops: AdminOp[]) => void }) {
  const [name, setName] = useState(product.product_name)
  const [ingredients, setIngredients] = useState(product.sizes[0]?.ingredients ?? '')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [nameEn, setNameEn] = useState(product.product_name_en ?? '')
  const [ingredientsEn, setIngredientsEn] = useState(product.ingredients_en ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // the dish's own photo: what is stored, what is happening to it, and what the last
  // upload saved in the owner's own terms
  const [photo, setPhoto] = useState<string | null>(product.image_url ?? null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoNote, setPhotoNote] = useState<string | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const photoInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => { setPhoto(product.image_url ?? null) }, [product.product_id, product.image_url])

  /** Bytes in the words an owner uses: «3.4 ميجا» and «180 كيلو». */
  function readableSize(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ميجا`
    return `${Math.max(1, Math.round(bytes / 1024))} كيلو`
  }

  /** Picks a photo, shrinks it on the phone, uploads it, and points the product at it. */
  async function takePhoto(file: File | null | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) { setPhotoError('الملف ده مش صورة. اختار صورة من الكاميرا أو المعرض.'); return }
    setPhotoError(null)
    setPhotoNote(null)
    setPhotoBusy(true)
    const before = file.size
    try {
      const resized = await resizeToWebp(file, PRODUCT_IMAGE_MAX_SIDE, PRODUCT_IMAGE_QUALITY)
      const url = await uploadProductImage(getActiveShopId(), resized.file)
      await updateCatalogProduct({
        productId: product.product_id,
        productName: product.product_name,
        categoryId: product.category_id,
        categoryName: product.category_name,
        imageUrl: url,
      })
      const previous = photo
      setPhoto(url)
      if (previous && previous !== url) void deleteShopAsset(previous)
      setPhotoNote(`الصورة اتصغرت من ${readableSize(before)} لـ ${readableSize(resized.file.size)} واتحفظت (${resized.width}×${resized.height})`)
      await onRefresh()
      onNotice('صورة المنتج اتحفظت')
    } catch (photoFailure) {
      const message = photoFailure instanceof Error ? photoFailure.message : ''
      setPhotoError(
        /network|fetch|offline|load failed/i.test(message)
          ? 'النت قطع والصورة ما اتحفظتش. جرّب تاني لما الشبكة ترجع.'
          : 'الصورة ما اتحفظتش. جرّب صورة تانية، ولو المشكلة فضلت قول لنا.',
      )
    } finally {
      setPhotoBusy(false)
    }
  }

  /** Removes the photo: the file goes, the product stops pointing at it, the tile returns. */
  async function clearPhoto() {
    if (!photo) return
    setPhotoBusy(true)
    setPhotoError(null)
    setPhotoNote(null)
    try {
      await updateCatalogProduct({
        productId: product.product_id,
        productName: product.product_name,
        categoryId: product.category_id,
        categoryName: product.category_name,
        imageUrl: '',
      })
      void deleteShopAsset(photo)
      setPhoto(null)
      setPhotoNote('الصورة اتشالت والمنتج رجع للمربع بتاعه')
      await onRefresh()
      onNotice('صورة المنتج اتشالت')
    } catch {
      setPhotoError('الصورة ما اتشالتش. جرّب تاني.')
    } finally {
      setPhotoBusy(false)
    }
  }

  // Canonical sizes only: ص is L, ك is J, and «السعر» means the product has no size at all.
  const productSizes = useMemo(() => {
    const seen: string[] = []
    for (const row of product.sizes) {
      const size = canonicalSize(row.size)
      if (size && !seen.includes(size)) seen.push(size)
    }
    return seen
  }, [product.sizes])
  /** Add-on id -> whether it is offered here, and on which canonical sizes. */
  const [allowed, setAllowed] = useState<Record<string, { on: boolean; sizes: string[] }>>({})
  /** The product switch: off for every size, and it wins over the checklist and the shop rule. */
  const [noAddons, setNoAddons] = useState(addonsOff)

  useEffect(() => { setNoAddons(addonsOff) }, [addonsOff])

  // The sizes this product offers by default: everything the shop rule did not block.
  const openSizes = useMemo(() => productSizes.filter((size) => !blockedSizes.includes(size)), [productSizes, blockedSizes])

  useEffect(() => {
    const next: Record<string, { on: boolean; sizes: string[] }> = {}
    for (const addon of addons) {
      const rule = rules.find((item) => item.productId === product.product_id && item.addonId === addon.id)
      if (!rule) next[addon.id] = { on: true, sizes: openSizes }
      else if (!rule.allowed) next[addon.id] = { on: false, sizes: [] }
      else next[addon.id] = { on: true, sizes: rule.allowedSizes ?? productSizes }
    }
    setAllowed(next)
  }, [addons, rules, product.product_id, productSizes, openSizes])

  function addonsChanged() {
    return addons.some((addon) => {
      const rule = rules.find((item) => item.productId === product.product_id && item.addonId === addon.id)
      const current = allowed[addon.id] ?? { on: true, sizes: openSizes }
      const storedOn = !rule ? true : rule.allowed
      const storedSizes = !rule ? openSizes : rule.allowed ? (rule.allowedSizes ?? productSizes) : []
      if (current.on !== storedOn) return true
      if (!current.on) return false
      return current.sizes.length !== storedSizes.length || current.sizes.some((size) => !storedSizes.includes(size))
    })
  }

  /** What the save sends: only the add-ons he changed. An empty list switches one off. */
  function addonPayload() {
    const payload: Record<string, string[]> = {}
    // Every size this product has is stopped by the shop rule, so there is nothing to decide.
    // A single-price product has no sizes at all, and its add-ons still switch on and off.
    if (productSizes.length > 0 && openSizes.length === 0) return payload
    for (const addon of addons) {
      const choice = allowed[addon.id] ?? { on: true, sizes: openSizes }
      if (!choice.on || (productSizes.length > 0 && choice.sizes.length === 0)) { payload[addon.id] = []; continue }
      if (productSizes.length > 0 && choice.sizes.length < openSizes.length) payload[addon.id] = choice.sizes
    }
    return payload
  }

  useEffect(() => {
    setName(product.product_name)
    setIngredients(product.sizes[0]?.ingredients ?? '')
    const next: Record<string, string> = {}
    for (const row of product.sizes) next[row.size] = String(row.unit_price)
    setPrices(next)
    setNameEn(product.product_name_en ?? '')
    setIngredientsEn(product.ingredients_en ?? '')
  }, [product.product_name, product.product_name_en, product.ingredients_en, product.sizes])

  /** One save for the whole editor: the name, the ingredients and every size price together. */
  async function saveAll() {
    if (!name.trim()) { setError('اكتب اسم المنتج'); return }
    const changed = product.sizes.filter((row) => {
      const typed = Number(prices[row.size])
      return Number.isFinite(typed) && typed > 0 && Math.round(typed * 100) === typed * 100 && typed !== row.unit_price
    })
    const bad = product.sizes.some((row) => {
      const typed = Number(prices[row.size])
      return !Number.isFinite(typed) || typed <= 0 || Math.round(typed * 100) !== typed * 100
    })
    if (bad) { setError('تحقق من الأسعار، ويجب أن يكون السعر موجبًا'); return }
    // What this save is, written down once so the same thing is either sent now or
    // kept on the phone. Every entry is a «set this to that», so sending it twice
    // lands the same value.
    const ops: AdminOp[] = [{ kind: 'product', productId: product.product_id, productName: name.trim(), categoryId: product.category_id, categoryName: product.category_name, ingredients: ingredients.trim(), subcategoryId: product.subcategory_id ?? undefined, subcategoryName: product.subcategory_name ?? undefined }]
    for (const row of changed) ops.push({ kind: 'price', productId: product.product_id, size: row.size, price: Number(prices[row.size]) })
    ops.push({ kind: 'english', productId: product.product_id, nameEn, ingredientsEn })
    // While the product switch is on the checklist rows are left exactly as they were,
    // so switching it back off restores them instead of resetting everything to checked.
    if (noAddons !== addonsOff) ops.push({ kind: 'addonsOff', productId: product.product_id, on: noAddons })
    else if (!noAddons && addonsChanged()) ops.push({ kind: 'addons', productId: product.product_id, payload: addonPayload() })

    const savedMessage = changed.length > 0 ? 'تم حفظ التغييرات والأسعار' : 'تم حفظ التغييرات'
    setSaving(true)
    try {
      if (navigator.onLine === false) {
        onQueue(ops)
        onNotice(`${savedMessage} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        setError(null)
        return
      }
      await updateCatalogProduct({ productId: product.product_id, productName: name.trim(), categoryId: product.category_id, categoryName: product.category_name, ingredients: ingredients.trim(), subcategoryId: product.subcategory_id ?? undefined, subcategoryName: product.subcategory_name ?? undefined })
      for (const row of changed) await updateCatalogPrice(product.product_id, row.size, Number(prices[row.size]))
      await saveProductEnglish({ productId: product.product_id, nameEn, ingredientsEn, reviewed: true })
      if (noAddons !== addonsOff) await setProductAddonsOff(product.product_id, noAddons)
      else if (!noAddons && addonsChanged()) await saveProductAddons(product.product_id, addonPayload())
      await onRefresh()
      onNotice(savedMessage)
      setError(null)
    } catch (saveError) {
      // A connection that died mid-save is not a lost save: the same list goes to the
      // queue and is sent again from the top when the network is back.
      if (looksOffline(saveError)) {
        onQueue(ops)
        onNotice(`${savedMessage} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        setError(null)
      } else {
        setError(friendlyCatalogError(saveError, 'تعذر حفظ التغييرات'))
      }
    } finally {
      setSaving(false)
    }
  }

  async function toggleSeasonalPrice(next: boolean) {
    const message = next ? 'تم تفعيل تنبيه السعر الموسمي' : 'تم إلغاء تنبيه السعر الموسمي'
    setSaving(true)
    try {
      if (navigator.onLine === false) {
        onQueue([{ kind: 'seasonal', productId: product.product_id, on: next }])
        onNotice(`${message} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        setError(null)
        return
      }
      await setProductSeasonalPrice(product.product_id, next)
      await onRefresh()
      onNotice(message)
      setError(null)
    } catch (seasonalError) {
      if (looksOffline(seasonalError)) {
        onQueue([{ kind: 'seasonal', productId: product.product_id, on: next }])
        onNotice(`${message} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        setError(null)
      } else {
        setError(friendlyCatalogError(seasonalError, 'تعذر تحديث حالة السعر الموسمي'))
      }
    } finally {
      setSaving(false)
    }
  }

  async function toggleProduct() {
    const next = !product.product_is_active
    const message = next ? 'تم تفعيل المنتج' : 'تم تعطيل المنتج'
    setSaving(true)
    try {
      if (navigator.onLine === false) {
        onQueue([{ kind: 'active', productId: product.product_id, on: next }])
        onNotice(`${message} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        setError(null)
        return
      }
      await setProductActive(product.product_id, next); await onRefresh(); onNotice(message); setError(null)
    } catch (toggleError) {
      if (looksOffline(toggleError)) {
        onQueue([{ kind: 'active', productId: product.product_id, on: next }])
        onNotice(`${message} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        setError(null)
      } else setError(friendlyCatalogError(toggleError, 'تعذر تغيير حالة المنتج'))
    }
    finally { setSaving(false) }
  }

  async function removeProduct() {
    if (navigator.onLine === false) { setError('حذف المنتج محتاج اتصال — جرّب لما الشبكة ترجع'); return }
    setSaving(true)
    try {
      await deleteCatalogProduct(product.product_id)
      await onRefresh()
      onNotice('تم حذف المنتج')
      setError(null)
    } catch (deleteError) {
      setError(friendlyCatalogError(deleteError, 'تعذر حذف المنتج'))
    } finally {
      setSaving(false)
    }
  }

  const priceSummary = product.sizes
    .filter((row) => row.is_active)
    .sort((a, b) => a.unit_price - b.unit_price)
    .map((row) => row.unit_price)
    .join(' / ')

  return (
    <article className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.045]">
      <div className="flex min-h-9 items-center gap-1 px-2.5 pr-12">
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-right">
          <ChevronDown className={`h-4 w-4 shrink-0 text-white/40 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          {/* Three products can share a name (سردين in three sections), so the row says
              which section this one belongs to; the price alone cannot tell them apart. */}
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-bold leading-5">{product.product_name}</span>
            <span className="block truncate text-[10px] leading-4 text-white/45">{product.category_name}{product.subcategory_name ? ` · ${product.subcategory_name}` : ''}</span>
          </span>
          {product.seasonal_price && <span className="shrink-0 rounded-full bg-c-accent-soft/15 px-1.5 text-[10px] font-bold text-c-accent-ink">موسمي</span>}
          {!product.product_is_active && <span className="shrink-0 rounded-full bg-c-accent-soft/15 px-1.5 text-[10px] font-bold text-c-accent-soft">متوقف</span>}
          {addonsOff && <span className="shrink-0 rounded-full bg-white/10 px-1.5 text-[10px] font-bold text-white/50">بدون إضافات</span>}
          {queued && <span className="shrink-0 rounded-full bg-c-accent-soft/20 px-1.5 text-[10px] font-bold text-c-accent-ink">هيتزامن</span>}
          {priceSummary && <span className="mr-auto shrink-0 pl-1 text-[11px] font-bold text-c-accent-ink" dir="ltr">{priceSummary}</span>}
        </button>
        {!product.product_is_active && <button type="button" onClick={() => setConfirming(true)} disabled={saving} aria-label={`حذف ${product.product_name}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-c-accent-soft/30 text-c-accent-soft disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>}
      </div>
      {confirming && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-c-accent-soft/30 bg-c-accent-soft/10 px-2.5 py-2">
          <p className="text-[11px] font-bold text-c-accent-soft">حذف «{product.product_name}» نهائيًا؟</p>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => void removeProduct()} disabled={saving} className="rounded-lg bg-c-accent-soft px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50">حذف نهائي</button>
            <button type="button" onClick={() => setConfirming(false)} disabled={saving} className="rounded-lg border border-white/15 bg-white/[0.045] px-2.5 py-1 text-[11px] font-bold text-white/70">إلغاء</button>
          </div>
        </div>
      )}
      {open && (
        <div className="border-t border-white/10 bg-white/[0.06] px-2.5 pr-12 pb-2">
          <section className="border-b border-white/10 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold text-white/40">الأسعار</p>
              <div className="flex items-center gap-1.5">
                <label className="flex cursor-pointer items-center gap-1 text-[10px] font-bold text-white/70"><input type="checkbox" checked={product.seasonal_price} onChange={(event) => void toggleSeasonalPrice(event.target.checked)} disabled={saving} className="h-4 w-4 accent-[#b98236]" />موسمي</label>
                <button type="button" onClick={() => void toggleProduct()} disabled={saving} className={`h-7 rounded-md border px-1.5 text-[10px] font-bold disabled:opacity-50 ${product.product_is_active ? 'border-c-accent-soft/30 text-c-accent-soft' : 'border-white/10 text-c-accent-ink'}`}>{product.product_is_active ? 'إيقاف المنتج' : 'تفعيل المنتج'}</button>
              </div>
            </div>
            <div className="mt-1 divide-y divide-c-ink overflow-hidden rounded-lg border border-white/10 bg-white/[0.045]">
              {product.sizes.map((row) => <SizeRow key={row.size} row={row} value={prices[row.size] ?? ''} onChange={(value) => setPrices((current) => ({ ...current, [row.size]: value }))} disabled={saving} onRefresh={onRefresh} onNotice={onNotice} onError={setError} onQueue={onQueue} />)}
            </div>
          </section>
          <section className="space-y-1 border-b border-white/10 py-1.5">
            <p className="text-[10px] font-bold text-white/40">بيانات المنتج</p>
            <label className="flex items-center gap-1.5"><span className="w-14 shrink-0 text-[10px] font-bold text-white/40">الاسم</span><input value={name} onChange={(event) => setName(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 px-2 py-1 text-[16px] md:text-[13px] font-bold outline-none focus:border-c-accent" /></label>
            <label className="flex items-center gap-1.5"><span className="w-14 shrink-0 text-[10px] font-bold text-white/40">المكونات</span><input value={ingredients} onChange={(event) => setIngredients(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 px-2 py-1 text-[16px] md:text-[12px] outline-none focus:border-c-accent" /></label>
            <label className="flex items-center gap-1.5"><span className="w-14 shrink-0 text-[10px] font-bold text-white/40">EN</span><input value={nameEn} onChange={(event) => setNameEn(event.target.value)} dir="ltr" className="min-w-0 flex-1 rounded-md border border-white/15 px-2 py-1 text-[16px] md:text-[12px] outline-none focus:border-c-accent" /></label>
            <label className="flex items-center gap-1.5"><span className="w-14 shrink-0 text-[10px] font-bold text-white/40">EN مقادير</span><input value={ingredientsEn} onChange={(event) => setIngredientsEn(event.target.value)} dir="ltr" className="min-w-0 flex-1 rounded-md border border-white/15 px-2 py-1 text-[16px] md:text-[12px] outline-none focus:border-c-accent" /></label>
          </section>
          <section className="border-b border-white/10 py-1.5">
            <p className="text-[10px] font-bold text-white/40">صورة المنتج</p>
            {/* The whole panel is the picker: on a phone a tap anywhere on it opens the camera
                or the gallery, and on a desktop the same area takes a dropped file. */}
            <label
              onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                void takePhoto(event.dataTransfer.files?.[0])
              }}
              className={'mt-1 flex cursor-pointer items-center gap-2.5 rounded-xl border-2 border-dashed px-2.5 py-2 transition-colors ' + (dragging ? 'border-c-accent bg-c-accent/10' : 'border-white/20 bg-white/[0.03]')}
            >
              {/* what the photo looks like on the menu: the same 64 px square the card uses */}
              <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-[14px] bg-white/10">
                {photo ? (
                  <img src={photo} alt="" className="h-full w-full object-cover" />
                ) : (
                  <ImagePlus className="h-5 w-5 text-white/40" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                {photo ? (
                  <>
                    <p className="text-[11px] font-bold text-white">الصورة محفوظة على المنتج</p>
                    <p className="text-[10px] leading-4 text-white/50">هي اللي بتظهر في المنيو مكان المربع الأزرق.</p>
                  </>
                ) : (
                  <>
                    <p className="text-[11px] font-bold text-white">ضيف صورة للمنتج</p>
                    <p className="text-[10px] leading-4 text-white/50">اضغط هنا تختار من الكاميرا أو المعرض، أو اسحب الصورة على المكان ده. بتتصغر لوحدها قبل الرفع.</p>
                  </>
                )}
                <span className={'mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-lg bg-c-accent px-2.5 text-[11px] font-bold text-white ' + (photoBusy ? 'opacity-50' : '')}>
                  {photoBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />}
                  {photoBusy ? 'بيرفع الصورة...' : photo ? 'استبدل الصورة' : 'اختار صورة'}
                </span>
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/*"
                  aria-label="صورة المنتج"
                  disabled={photoBusy}
                  className="sr-only"
                  onChange={(event) => { void takePhoto(event.target.files?.[0]); event.target.value = '' }}
                />
              </div>
            </label>
            {photo && (
              <button
                type="button"
                onClick={() => void clearPhoto()}
                disabled={photoBusy}
                className="mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-lg border border-c-accent-soft/40 px-2.5 text-[11px] font-bold text-c-accent-soft disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                شيل الصورة
              </button>
            )}
            {photoNote && <p className="mt-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white">{photoNote}</p>}
            {photoError && <p className="mt-1 rounded-lg bg-c-danger px-2 py-1 text-[10px] font-bold text-white">{photoError}</p>}
          </section>
          <section className="border-b border-white/10 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold text-white/40">الإضافات</p>
              <label className="flex cursor-pointer items-center gap-1 text-[11px] font-bold text-white"><input type="checkbox" checked={noAddons} disabled={saving} onChange={(event) => setNoAddons(event.target.checked)} className="h-4 w-4 accent-[#c5683e]" />منتج بدون إضافات</label>
            </div>
            {noAddons
              ? <p className="mt-1 text-[10px] leading-4 text-white/50">الإضافات متوقفة على المنتج ده في كل المقاسات. شيل العلامة عشان ترجع زي ما كانت.</p>
              : <AddonChecklist addons={addons} productSizes={productSizes} lockedSizes={blockedSizes} allowed={allowed} onChange={setAllowed} disabled={saving} />}
          </section>
          <AddSizeForm product={product} disabled={saving} onRefresh={onRefresh} onNotice={onNotice} onError={setError} />
          {error && <p className="mt-1.5 rounded-lg bg-c-accent-soft/15 px-2 py-1 text-[10px] font-bold text-c-accent-soft">{error}</p>}
          <button type="button" onClick={() => void saveAll()} disabled={saving} className="mt-1.5 min-h-9 w-full rounded-lg bg-c-accent px-3 text-[13px] font-bold text-white disabled:opacity-50">{saving ? 'جارِ الحفظ...' : 'حفظ التغييرات'}</button>
        </div>
      )}
    </article>
  )
}

/** Every add-on is offered on every size until he narrows it; the product switch above can stop them all. */
function AddonChecklist({ addons, productSizes, lockedSizes, allowed, onChange, disabled }: { addons: AdminMenuAddon[]; productSizes: string[]; lockedSizes: string[]; allowed: Record<string, { on: boolean; sizes: string[] }>; onChange: (next: Record<string, { on: boolean; sizes: string[] }>) => void; disabled: boolean }) {
  /** Which add-on has its size chips open. Closed by default so the list stays short. */
  const [openId, setOpenId] = useState<string | null>(null)
  if (addons.length === 0) return <p className="mt-1 text-[10px] text-white/50">مفيش إضافات في المنيو لسه، ضيفها من تبويب «إضافات المنتجات».</p>
  const openSizes = productSizes.filter((size) => !lockedSizes.includes(size))
  const choiceOf = (id: string) => allowed[id] ?? { on: true, sizes: openSizes }
  const setChoice = (id: string, choice: { on: boolean; sizes: string[] }) => onChange({ ...allowed, [id]: choice })
  const toggleSize = (id: string, size: string) => {
    const choice = choiceOf(id)
    setChoice(id, { on: true, sizes: choice.sizes.includes(size) ? choice.sizes.filter((item) => item !== size) : [...choice.sizes, size] })
  }
  const offForAll = (size: string) => addons.every((addon) => !choiceOf(addon.id).sizes.includes(size))
  const toggleSizeForAll = (size: string) => {
    const next: Record<string, { on: boolean; sizes: string[] }> = { ...allowed }
    const restore = offForAll(size)
    for (const addon of addons) {
      const choice = choiceOf(addon.id)
      next[addon.id] = { on: true, sizes: restore ? [...new Set([...choice.sizes, size])] : choice.sizes.filter((item) => item !== size) }
    }
    onChange(next)
  }
  return (
    <div className="mt-1">
      <div className="divide-y divide-c-ink overflow-hidden rounded-lg border border-white/10 bg-white/[0.045]">
        {addons.map((addon) => {
          const choice = choiceOf(addon.id)
          const canNarrow = choice.on && openSizes.length > 1
          const narrowed = canNarrow && choice.sizes.length < openSizes.length
          const expanded = openId === addon.id
          return (
            <div key={addon.id} className="px-2">
              <div className="flex min-h-8 items-center gap-1">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={choice.on} disabled={disabled} onChange={(event) => setChoice(addon.id, { on: event.target.checked, sizes: event.target.checked ? openSizes : [] })} className="h-3.5 w-3.5 shrink-0 accent-c-bg-deep" />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">{addon.name}</span>
                  {narrowed && <span className="shrink-0 rounded bg-white/5 px-1 text-[10px] font-bold text-c-accent-ink">{choice.sizes.join(' ')}</span>}
                  <span className="shrink-0 text-[10px] font-bold text-c-accent-ink">{addon.price}</span>
                </label>
                {canNarrow && (
                  <button type="button" onClick={() => setOpenId(expanded ? null : addon.id)} aria-expanded={expanded} aria-label={`مقاسات ${addon.name}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/40">
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </button>
                )}
              </div>
              {canNarrow && expanded && (
                <div className="flex flex-wrap gap-1 pb-1.5 pr-5">
                  {productSizes.map((size) => {
                    const locked = lockedSizes.includes(size)
                    const sizeOn = choice.sizes.includes(size) && !locked
                    return (
                      <button key={size} type="button" disabled={disabled || locked} onClick={() => toggleSize(addon.id, size)} aria-pressed={sizeOn} aria-label={locked ? `${size} متوقف للإضافات من إعدادات المضافة` : `${addon.name} على مقاس ${size}`} className={'h-7 rounded-full border px-1.5 text-[10px] font-bold disabled:opacity-50 ' + (locked ? 'border-c-accent-soft/30 bg-c-accent-soft/10 text-c-accent-soft line-through' : sizeOn ? 'border-c-accent bg-c-accent/10 text-c-accent-ink' : 'border-white/15 bg-white/[0.045] text-white/40 line-through')}>{size}</button>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {openSizes.length > 1 && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <span className="text-[10px] font-bold text-white/40">بدون إضافات على:</span>
          {openSizes.map((size) => {
            const off = offForAll(size)
            return (
              <button key={size} type="button" disabled={disabled} onClick={() => toggleSizeForAll(size)} aria-pressed={off} className={'h-7 rounded-full border px-1.5 text-[10px] font-bold disabled:opacity-50 ' + (off ? 'border-c-accent-soft bg-c-accent-soft/15 text-c-accent-soft' : 'border-white/15 bg-white/[0.045] text-white/70')}>{size}</button>
            )
          })}
        </div>
      )}
      <p className="mt-1 text-[10px] leading-3.5 text-white/40">{productSizes.length > 1 ? 'شيل العلامة عشان الإضافة تختفي من المنتج، وافتح المقاسات عشان تحددها لمقاس معين.' : 'شيل العلامة عشان الإضافة تختفي من المنتج.'}</p>
      {lockedSizes.length > 0 && <p className="mt-0.5 text-[10px] leading-3.5 text-c-accent-soft">{lockedSizes.join(' و ')} متوقفة للإضافات من إعدادات «إضافات المنتجات».</p>}
      {productSizes.length === 0 && <p className="mt-0.5 text-[10px] leading-3.5 text-white/40">سعر واحد من غير مقاسات، فالإضافات بتتاح على طول.</p>}
    </div>
  )
}

function SizeRow({ row, value, onChange, disabled, onRefresh, onNotice, onError, onQueue }: { row: CatalogRow; value: string; onChange: (value: string) => void; disabled: boolean; onRefresh: () => Promise<void>; onNotice: (message: string) => void; onError: (message: string | null) => void; onQueue: (ops: AdminOp[]) => void }) {
  const [saving, setSaving] = useState(false)
  async function toggleSize() {
    const next = !row.is_active
    const message = next ? 'تم تفعيل المقاس' : 'تم تعطيل المقاس'
    setSaving(true)
    try {
      if (navigator.onLine === false) {
        onQueue([{ kind: 'sizeActive', productId: row.product_id, size: row.size, on: next }])
        onNotice(`${message} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        onError(null)
        return
      }
      await setSizeActive(row.product_id, row.size, next); await onRefresh(); onNotice(message); onError(null)
    } catch (toggleError) {
      if (looksOffline(toggleError)) {
        onQueue([{ kind: 'sizeActive', productId: row.product_id, size: row.size, on: next }])
        onNotice(`${message} على التليفون — هيتزامن لوحده أول ما الشبكة ترجع`)
        onError(null)
      } else onError(friendlyCatalogError(toggleError, 'تعذر تغيير حالة المقاس'))
    }
    finally { setSaving(false) }
  }
  return (
    <div className={`flex items-center gap-1.5 px-2 py-1 ${row.is_active ? '' : 'opacity-60'}`}>
      <span className="w-8 shrink-0 text-center text-[11px] font-bold">{row.size}</span>
      <input type="number" min="0.01" step="0.01" value={value} onChange={(event) => onChange(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 px-2 py-0.5 text-center text-[16px] md:text-[13px] font-bold outline-none focus:border-c-accent" aria-label={`سعر ${row.product_name} حجم ${row.size}`} />
      <button type="button" onClick={() => void toggleSize()} disabled={disabled || saving} aria-label={row.is_active ? `تعطيل المقاس ${row.size}` : `تفعيل المقاس ${row.size}`} className={`h-7 shrink-0 rounded-md border px-1.5 text-[10px] font-bold disabled:opacity-50 ${row.is_active ? 'border-c-accent-soft/30 text-c-accent-soft' : 'border-white/10 text-c-accent-ink'}`}>{row.is_active ? 'إيقاف' : 'تشغيل'}</button>
    </div>
  )
}

function AddSizeForm({ product, disabled, onRefresh, onNotice, onError }: { product: CatalogProduct; disabled: boolean; onRefresh: () => Promise<void>; onNotice: (message: string) => void; onError: (message: string | null) => void }) {
  const [size, setSize] = useState('')
  const [price, setPrice] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (navigator.onLine === false) { onError('إضافة مقاس جديد محتاجة اتصال — جرّب لما الشبكة ترجع'); return }
    const value = Number(price)
    if (!size.trim()) { onError('اكتب اسم المقاس'); return }
    if (product.sizes.some((row) => row.size === size.trim())) { onError('هذا المقاس موجود بالفعل'); return }
    if (!Number.isFinite(value) || value <= 0 || Math.round(value * 100) !== value * 100) { onError('أدخل سعرًا موجبًا وبحد أقصى منزلتين عشريتين'); return }
    setSaving(true)
    try { await addCatalogSize(product.product_id, size.trim(), value); setSize(''); setPrice(''); await onRefresh(); onNotice('تمت إضافة المقاس'); onError(null) }
    catch (addError) { onError(friendlyCatalogError(addError, 'تعذر إضافة المقاس')) }
    finally { setSaving(false) }
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="flex items-center gap-1.5 py-1.5">
      <span className="w-14 shrink-0 text-[10px] font-bold text-white/40">مقاس جديد</span>
      <input value={size} onChange={(event) => setSize(event.target.value)} placeholder="المقاس" aria-label="اسم المقاس الجديد" className="min-w-0 flex-1 rounded-md border border-white/15 px-2 py-1 text-[16px] md:text-[12px]" />
      <input value={price} onChange={(event) => setPrice(event.target.value)} placeholder="السعر" inputMode="decimal" aria-label="سعر المقاس الجديد" className="w-16 shrink-0 rounded-md border border-white/15 px-2 py-1 text-[16px] md:text-[12px]" />
      <button type="submit" disabled={disabled || saving} className="flex h-7 shrink-0 items-center gap-0.5 rounded-md bg-c-accent-soft px-2 text-[11px] font-bold text-white disabled:opacity-50"><Plus className="h-3.5 w-3.5" aria-hidden="true" />إضافة</button>
    </form>
  )
}

function NewProductForm({ categories, onCreated }: { categories: CategoryChoice[]; onCreated: (productId: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [ingredients, setIngredients] = useState('')
  const [nameEn, setNameEn] = useState('')
  const [ingredientsEn, setIngredientsEn] = useState('')
  const enTouchedRef = useRef(false)
  const [seasonalPrice, setSeasonalPrice] = useState(false)
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  const [subcategoryId, setSubcategoryId] = useState('')
  // 'end' is where a new product always used to go; the rest is his choice.
  const [place, setPlace] = useState('end')
  const [sizes, setSizes] = useState<SizeDraft[]>([{ id: 1, size: '', price: '' }])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const category = categories.find((item) => item.id === categoryId)
  const subcategories = category?.subcategories ?? []
  const canSubmit = Boolean(name.trim() && category && sizes.every((item) => item.size.trim() && Number(item.price) > 0))
  useEffect(() => {
    if (categories.length > 0 && !categories.some((item) => item.id === categoryId)) {
      setCategoryId(categories[0].id)
      setSubcategoryId('')
    }
  }, [categories, categoryId])
  function close() { if (saving) return; setOpen(false); setError(null) }
  function addSize() { setSizes((current) => [...current, { id: Date.now(), size: '', price: '' }]) }
  function updateSize(idToUpdate: number, field: 'size' | 'price', value: string) { setSizes((current) => current.map((item) => item.id === idToUpdate ? { ...item, [field]: value } : item)) }
  function removeSize(idToRemove: number) { setSizes((current) => current.length === 1 ? current : current.filter((item) => item.id !== idToRemove)) }
  /** The English draft he reads and corrects before anything is saved. */
  function fillEnglish(value: string) {
    if (enTouchedRef.current) return
    setNameEn(translateMenuName(value).en)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const normalizedSizes = sizes.map((item) => ({ size: item.size.trim(), price: Number(item.price) }))
    if (!name.trim() || !category) { setError('أكمل اسم المنتج واختيار الفئة'); return }
    if (normalizedSizes.some((item) => !item.size || !Number.isFinite(item.price) || item.price <= 0 || Math.round(item.price * 100) !== item.price * 100)) { setError('تحقق من المقاسات والأسعار، ويجب أن يكون السعر موجبًا'); return }
    if (new Set(normalizedSizes.map((item) => item.size)).size !== normalizedSizes.length) { setError('لا يمكن تكرار المقاس داخل المنتج'); return }
    if (navigator.onLine === false) { setError('إضافة منتج جديد محتاجة اتصال — التعديلات على المنتجات الموجودة بتتحفظ عادي بدون نت'); return }
    setSaving(true)
    try {
      const createdRows = await createCatalogProduct({ productName: name.trim(), categoryId: category.id, categoryName: category.name, ingredients: ingredients.trim(), subcategoryId: subcategoryId || undefined, subcategoryName: subcategories.find((item) => item.id === subcategoryId)?.name, sizes: normalizedSizes })
      const generatedId = createdRows[0]?.product_id
      if (!generatedId) throw new Error('لم يتم إرجاع معرف المنتج من قاعدة البيانات')
      if (place !== 'end') {
        const ids = category.products.map((product) => product.id)
        const wanted = place === 'start' ? 1 : ids.indexOf(place.slice(6)) + 2
        await setProductPosition(generatedId, wanted).catch(() => undefined)
      }
      if (seasonalPrice) await setProductSeasonalPrice(generatedId, true)
      if (nameEn.trim()) await saveProductEnglish({ productId: generatedId, nameEn, ingredientsEn, reviewed: true })
      setName(''); setIngredients(''); setNameEn(''); setIngredientsEn(''); enTouchedRef.current = false; setSeasonalPrice(false); setSizes([{ id: 1, size: '', price: '' }]); setOpen(false); setError(null); await onCreated(generatedId)
    }
    catch (createError) { setError(friendlyCatalogError(createError, 'تعذر إضافة المنتج')) }
    finally { setSaving(false) }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-c-accent-soft px-3 text-[12px] font-bold text-c-bg"><Plus className="h-3.5 w-3.5" aria-hidden="true" /> منتج جديد</button>
  return (
    <div className="w-full basis-full rounded-2xl border border-white/15 bg-white/[0.045] p-4 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div><h2 className="font-bold">إضافة منتج جديد</h2><p className="mt-1 text-xs text-white/50">اكتب الاسم والمقاسات، والتعديل يظهر في المنيو فورًا.</p></div>
        <button type="button" onClick={close} disabled={saving} className="text-sm font-bold text-white/60">إلغاء</button>
      </div>
      <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2">
        <label className="text-[16px] md:text-xs font-bold text-white/60">اسم المنتج<input required value={name} onChange={(event) => { const value = event.target.value; setName(value); fillEnglish(value) }} className="mt-1 w-full rounded-xl border border-white/15 px-3 py-2 text-[16px] md:text-sm" /></label>
        <label className="text-[16px] md:text-xs font-bold text-white/60">الاسم بالإنجليزي<span className="mr-1 text-[10px] font-normal text-c-accent-ink">(يُملأ تلقائيًا، عدّله لو غلط)</span><input value={nameEn} onChange={(event) => { enTouchedRef.current = true; setNameEn(event.target.value) }} dir="ltr" className="mt-1 w-full rounded-xl border border-white/15 px-3 py-2 text-[16px] md:text-sm" /></label>
        <label className="text-[16px] md:text-xs font-bold text-white/60">الفئة<select value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setSubcategoryId('') }} className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.045] px-3 py-2 text-[16px] md:text-sm">{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {subcategories.length > 0 && <label className="text-[16px] md:text-xs font-bold text-white/60">التصنيف الفرعي<select value={subcategoryId} onChange={(event) => setSubcategoryId(event.target.value)} className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.045] px-3 py-2 text-[16px] md:text-sm"><option value="">بدون تصنيف فرعي</option>{subcategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <label className="text-[16px] md:text-xs font-bold text-white/60">مكانه في الفئة<select value={place} onChange={(event) => setPlace(event.target.value)} className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.045] px-3 py-2 text-[16px] md:text-sm"><option value="end">آخر الفئة</option><option value="start">أول الفئة</option>{category?.products.map((product) => <option key={product.id} value={`after:${product.id}`}>بعد: {product.name}</option>)}</select></label>
        <label className="text-[16px] md:text-xs font-bold text-white/60">المكونات<input value={ingredients} onChange={(event) => setIngredients(event.target.value)} className="mt-1 w-full rounded-xl border border-white/15 px-3 py-2 text-[16px] md:text-sm" /></label>
        <label className="text-[16px] md:text-xs font-bold text-white/60">المكونات بالإنجليزي<input value={ingredientsEn} onChange={(event) => setIngredientsEn(event.target.value)} dir="ltr" className="mt-1 w-full rounded-xl border border-white/15 px-3 py-2 text-[16px] md:text-sm" /></label>
        {name.trim() && translateMenuName(name).missing.length > 0 && <p className="text-[10px] text-c-accent-ink sm:col-span-2">كلمات لم تُترجم: {translateMenuName(name).missing.join('، ')} — اكتب الترجمة الصح في حقل الإنجليزي.</p>}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-c-accent-soft/25 bg-c-accent-soft/15 px-3 py-3 text-[16px] md:text-xs text-white/70 sm:col-span-2"><input type="checkbox" checked={seasonalPrice} onChange={(event) => setSeasonalPrice(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[#b98236]" /><span><span className="block font-bold">السعر يتغير حسب الموسم</span><span className="mt-1 block text-[11px] text-c-accent-ink">سيظهر للعميل تنبيه صغير بجوار اسم المنتج</span></span></label>
        <div className="sm:col-span-2"><div className="mb-2 flex items-center justify-between"><p className="text-[16px] md:text-xs font-bold text-white/60">المقاسات والأسعار</p><button type="button" onClick={addSize} className="text-xs font-bold text-c-accent-ink">+ إضافة مقاس</button></div><div className="space-y-2">{sizes.map((item) => <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2"><input required value={item.size} onChange={(event) => updateSize(item.id, 'size', event.target.value)} placeholder="المقاس" className="min-w-0 rounded-xl border border-white/15 px-3 py-2 text-[16px] md:text-sm" /><input required type="number" min="0.01" step="0.01" value={item.price} onChange={(event) => updateSize(item.id, 'price', event.target.value)} placeholder="السعر" className="min-w-0 rounded-xl border border-white/15 px-3 py-2 text-[16px] md:text-sm" />{sizes.length > 1 ? <button type="button" onClick={() => removeSize(item.id)} aria-label="حذف المقاس" className="flex h-10 w-10 items-center justify-center rounded-xl border border-c-accent-soft/30 text-c-accent-soft"><Trash2 className="h-4 w-4" aria-hidden="true" /></button> : <span />}</div>)}</div></div>
        {error && <p className="rounded-xl bg-c-accent-soft/15 px-3 py-2 text-xs font-bold text-c-accent-soft sm:col-span-2">{error}</p>}
        <button type="submit" disabled={!canSubmit || saving} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-c-accent px-5 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2">{saving ? 'جارِ الإضافة...' : <><Check className="h-4 w-4" aria-hidden="true" /> حفظ المنتج</>}</button>
      </form>
    </div>
  )
}

function Alert({ children }: { children: ReactNode }) { return <div className="mb-4 rounded-xl border border-c-accent-soft/30 bg-c-accent-soft/10 px-4 py-3 text-sm font-bold text-c-accent-ink">{children}</div> }
function Notice({ children, onDismiss }: { children: ReactNode; onDismiss: () => void }) { return <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-c-accent/25 bg-c-accent/10 px-4 py-3 text-sm font-bold text-c-accent-ink"><span>{children}</span><button type="button" onClick={onDismiss} aria-label="إغلاق الرسالة">×</button></div> }
function Message({ children }: { children: ReactNode }) { return <div dir="rtl" className="flex min-h-screen flex-col items-center justify-center bg-c-bg px-6 text-center text-white/60">{children}</div> }
