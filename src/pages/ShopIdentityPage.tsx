import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react'
import StaffNav from '../components/StaffNav'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, PageHeader } from '../components/console'
import { getBaristaSession } from '../lib/baristaAuth'
import { shopAccess, type ShopRole } from '../lib/staff'
import { getShopIdentity, saveShopIdentity, type ShopBranch, type ShopIdentity, type ShopIdentityPatch } from '../lib/shopIdentity'
import { useShop } from '../context/ShopContext'
import { backend } from '../backend'

/**
 * /s/<slug>/admin/shop: the shop's own identity.
 *
 * The name, the phones and the addresses are what a customer reads at the top and the
 * bottom of the menu, and until this page existed the owner had no way to correct any of
 * them. Every field here is written to the shop's own row and read back from the same
 * row, so the console and the menu can never disagree.
 */
export default function ShopIdentityPage() {
  const shop = useShop()
  const navigate = useNavigate()
  const [checking, setChecking] = useState(true)
  const [role, setRole] = useState<ShopRole | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [original, setOriginal] = useState<ShopIdentity | null>(null)
  const [form, setForm] = useState<ShopIdentity | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const identity = await getShopIdentity(shop.id)
      setOriginal(identity)
      setForm(identity)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات المحل')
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
      const access = await shopAccess(shop.id).catch(() => null)
      if (cancelled) return
      const mayManage = Boolean(access?.canManage) || Boolean(access?.platformAdmin)
      setRole(access?.role ?? (access?.platformAdmin ? 'owner' : null))
      setChecking(false)
      setCanManage(mayManage)
      if (mayManage) await refresh()
      else setLoading(false)
    }
    void evaluate()
    return () => { cancelled = true }
  }, [navigate, refresh, shop.id])

  function set<K extends keyof ShopIdentity>(key: K, value: ShopIdentity[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current))
    setNotice(null)
  }

  function setBranch(index: number, key: keyof ShopBranch, value: string) {
    setForm((current) => {
      if (!current) return current
      const branches = current.branches.map((row, i) => (i === index ? { ...row, [key]: value } : row))
      return { ...current, branches }
    })
    setNotice(null)
  }

  function addBranch() {
    setForm((current) => (current ? { ...current, branches: [...current.branches, { name: '', address: '' }] } : current))
    setNotice(null)
  }

  function removeBranch(index: number) {
    setForm((current) => (current ? { ...current, branches: current.branches.filter((_, i) => i !== index) } : current))
    setNotice(null)
  }

  /** Only what actually changed goes to the function, so a half-filled form cannot
   *  overwrite a field the owner never touched. */
  function changedPatch(): ShopIdentityPatch {
    if (!form || !original) return {}
    const patch: ShopIdentityPatch = {}
    const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()
    if (!same(form.name_ar, original.name_ar)) patch.name_ar = form.name_ar.trim()
    if (!same(form.name_en, original.name_en)) patch.name_en = form.name_en?.trim() || null
    if (!same(form.phone, original.phone)) patch.phone = form.phone.trim()
    if (!same(form.phone_alt, original.phone_alt)) patch.phone_alt = form.phone_alt?.trim() || null
    if (!same(form.whatsapp, original.whatsapp)) patch.whatsapp = form.whatsapp?.trim() || null
    if (!same(form.address_ar, original.address_ar)) patch.address_ar = form.address_ar.trim()
    if (!same(form.address_en, original.address_en)) patch.address_en = form.address_en?.trim() || null
    if (!same(form.cover_url, original.cover_url)) patch.cover_url = form.cover_url?.trim() || null
    const branchesChanged =
      form.branches.length !== original.branches.length ||
      form.branches.some((row, i) => !same(row.name, original.branches[i]?.name) || !same(row.address, original.branches[i]?.address))
    if (branchesChanged) patch.branches = form.branches.map((row) => ({ name: row.name.trim(), address: row.address.trim() }))
    return patch
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    const patch = changedPatch()
    if (!Object.keys(patch).length) {
      setNotice('مفيش حاجة اتغيرت')
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const saved = await saveShopIdentity(shop.id, patch)
      setOriginal(saved)
      setForm(saved)
      setNotice('اتحفظ، والمنيو بيقرأ البيانات دي على طول')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ بيانات المحل')
    } finally {
      setSaving(false)
    }
  }

  if (checking) return <div className="min-h-[60vh] bg-[#00132e] px-4 py-10 text-sm text-[rgba(238,246,234,0.6)]">جارٍ التحميل...</div>

  if (!canManage) {
    return (
      <div className="min-h-[60vh] bg-[#00132e] px-4 py-10 text-center text-[#eef3fb]">
        <p className="font-display text-xl font-bold">الصفحة دي لصاحب المحل أو المدير</p>
        <Link to={`/s/${shop.id}/barista`} className="mt-4 inline-block rounded-full bg-[#fc7c01] px-4 py-2 text-sm font-bold text-white">رجوع للطلبات</Link>
      </div>
    )
  }

  const field = 'w-full rounded-xl border border-[rgba(255,255,255,0.15)] bg-white/[0.045] px-3 py-2.5 text-[16px] text-[#eef3fb] outline-none focus:border-[#fc7c01] md:text-sm'
  const label = 'mb-1 block text-xs font-bold text-[rgba(238,246,234,0.7)]'

  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <ConsoleGlow />
      <StaffNav admin role={role} />
      <div className="relative z-10 mx-auto w-full max-w-3xl pt-4 lg:max-w-5xl">
        <PageHeader
          title="بيانات المحل"
          subtitle={shop.name_ar}
          action={
            <button type="button" onClick={() => void refresh()} aria-label="تحديث" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 text-white/70">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          }
        />

        {error && <p className="mb-3 rounded-xl bg-[#fdecec] px-4 py-3 text-sm text-[#9b2c2c]">{error}</p>}
        {notice && <p className="mb-3 rounded-xl bg-[rgba(255,255,255,0.06)] px-4 py-3 text-sm text-[#fc7c01]">{notice}</p>}

        {form && (
          <form onSubmit={(e) => void handleSave(e)} className="grid gap-4 pb-24">
            <section className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-4">
              <h2 className="text-sm font-extrabold text-[#eef3fb]">الاسم</h2>
              <div>
                <label className={label} htmlFor="name-ar">اسم المحل</label>
                <input id="name-ar" className={field} value={form.name_ar} onChange={(e) => set('name_ar', e.target.value)} required />
              </div>
              <div>
                <label className={label} htmlFor="name-en">الاسم بالإنجليزي (اختياري)</label>
                <input id="name-en" dir="ltr" className={field} value={form.name_en ?? ''} onChange={(e) => set('name_en', e.target.value)} />
              </div>
            </section>

            <section className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-4">
              <h2 className="text-sm font-extrabold text-[#eef3fb]">التليفون والواتساب</h2>
              <div>
                <label className={label} htmlFor="phone">التليفون</label>
                <input id="phone" dir="ltr" inputMode="tel" className={field} value={form.phone} onChange={(e) => set('phone', e.target.value)} required />
              </div>
              <div>
                <label className={label} htmlFor="phone-alt">تليفون تاني (اختياري)</label>
                <input id="phone-alt" dir="ltr" inputMode="tel" className={field} value={form.phone_alt ?? ''} onChange={(e) => set('phone_alt', e.target.value)} />
              </div>
              <div>
                <label className={label} htmlFor="whatsapp">واتساب (بكود الدولة، مثال 2010…)</label>
                <input id="whatsapp" dir="ltr" inputMode="tel" className={field} value={form.whatsapp ?? ''} onChange={(e) => set('whatsapp', e.target.value)} />
              </div>
            </section>

            <section className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-4">
              <h2 className="text-sm font-extrabold text-[#eef3fb]">العنوان</h2>
              <div>
                <label className={label} htmlFor="address-ar">العنوان اللي العميل يشوفه</label>
                <input id="address-ar" className={field} value={form.address_ar} onChange={(e) => set('address_ar', e.target.value)} />
              </div>
              <div>
                <label className={label} htmlFor="address-en">العنوان بالإنجليزي (اختياري)</label>
                <input id="address-en" dir="ltr" className={field} value={form.address_en ?? ''} onChange={(e) => set('address_en', e.target.value)} />
              </div>
            </section>

            <section className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[#eef3fb]">الفروع</h2>
                <button type="button" onClick={addBranch} className="inline-flex items-center gap-1 rounded-full border border-[#fc7c01]/40 px-3 py-1.5 text-xs font-bold text-[#fc7c01]">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  فرع
                </button>
              </div>
              {form.branches.length === 0 && <p className="text-xs text-[rgba(238,246,234,0.6)]">مفيش فروع مضافة. الفروع تظهر في آخر المنيو تحت «فروعنا».</p>}
              {form.branches.map((branch, index) => (
                <div key={index} className="grid gap-2 rounded-xl border border-white/[0.08] p-3 sm:grid-cols-[1fr_1.4fr_auto]">
                  <input aria-label={`اسم الفرع ${index + 1}`} placeholder="اسم الفرع" className={field} value={branch.name} onChange={(e) => setBranch(index, 'name', e.target.value)} />
                  <input aria-label={`عنوان الفرع ${index + 1}`} placeholder="العنوان" className={field} value={branch.address} onChange={(e) => setBranch(index, 'address', e.target.value)} />
                  <button type="button" onClick={() => removeBranch(index)} aria-label={`مسح الفرع ${index + 1}`} className="flex h-10 w-10 items-center justify-center justify-self-start rounded-full border border-[#f3d6d6] text-[#9b2c2c]">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </section>

            <section className="grid gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-4">
              <h2 className="text-sm font-extrabold text-[#eef3fb]">صورة الغلاف</h2>
              <div>
                <label className={label} htmlFor="cover">لينك الصورة (https)</label>
                <input id="cover" dir="ltr" className={field} value={form.cover_url ?? ''} onChange={(e) => set('cover_url', e.target.value)} placeholder="https://…" />
              </div>
              {form.cover_url && <img src={form.cover_url} alt="غلاف المحل" className="h-32 w-full rounded-xl object-cover" />}
            </section>

            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-[#00132e]/95 px-4 py-3 backdrop-blur">
              <button type="submit" disabled={saving} className="mx-auto flex w-full max-w-md items-center justify-center gap-2 rounded-2xl bg-[#fc7c01] px-4 py-3 text-base font-bold text-white disabled:opacity-60">
                <Save className="h-4 w-4" aria-hidden="true" />
                {saving ? 'بيحفظ…' : 'حفظ بيانات المحل'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
