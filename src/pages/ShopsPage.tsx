import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, LogOut, Store } from 'lucide-react'
import { getBaristaSession, signOutBarista } from '../lib/baristaAuth'
import { acceptStaffInvite, amIPlatformAdmin, declineStaffInvite, friendlyStaffError, myShops, myStaffInvites, type MyShop, type StaffInvite } from '../lib/staff'
import { shopPath } from '../lib/shopPath'
import { backend } from '../backend'
import { BRAND } from '../branding'

const ROLE_AR: Record<string, string> = { owner: 'صاحب المحل', admin: 'مدير', barista: 'باريستا' }

/** /shops: the shops this login belongs to. The owner switcher. */
export default function ShopsPage() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [shops, setShops] = useState<MyShop[]>([])
  const [error, setError] = useState<string | null>(null)
  const [invites, setInvites] = useState<StaffInvite[]>([])

  useEffect(() => {
    let cancelled = false
    async function load() {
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
      try {
        const [list, isAdmin] = await Promise.all([myShops(), amIPlatformAdmin()])
        if (cancelled) return
        // The platform admin works from the dashboard, so this list is for shop logins only.
        if (isAdmin) {
          navigate('/platform', { replace: true })
          return
        }
        setShops(list)
        setInvites(await myStaffInvites().catch(() => []))
      } catch (err) {
        if (!cancelled) setError(friendlyStaffError(err, 'تعذر تحميل محلاتك'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [navigate])

  async function answerInvite(invite: StaffInvite, accept: boolean) {
    try {
      if (accept) await acceptStaffInvite(invite.id)
      else await declineStaffInvite(invite.id)
      setInvites(await myStaffInvites().catch(() => []))
      if (accept) setShops(await myShops().catch(() => shops))
    } catch (err) {
      setError(friendlyStaffError(err, 'الدعوة ما اتنفذتش. جرّب تاني.'))
    }
  }

  return (
    <div className="min-h-screen bg-c-ink px-4 py-8 text-c-bg-deep">
      <div className="mx-auto w-full max-w-2xl lg:max-w-4xl">
        {invites.length > 0 && (
          <section className="mb-4 rounded-2xl border border-c-accent/40 bg-c-accent/[0.08] px-4 py-3">
            <p className="text-[13px] font-extrabold text-c-accent-ink">عندك دعوة للانضمام</p>
            <ul className="mt-2 space-y-2">
              {invites.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-bold text-c-bg-deep">
                    {invite.shop_name || invite.shop_id} · {invite.role === 'owner' ? 'صاحب المحل' : invite.role === 'admin' ? 'مدير' : 'باريستا'}
                  </span>
                  <span className="flex gap-2">
                    <button type="button" onClick={() => void answerInvite(invite, true)} className="min-h-9 rounded-xl bg-c-accent px-3 text-[12px] font-extrabold text-c-bg">أقبل</button>
                    <button type="button" onClick={() => void answerInvite(invite, false)} className="min-h-9 rounded-xl border border-c-danger/40 px-3 text-[12px] font-extrabold text-c-danger-ink">أرفض</button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <header className="mb-6 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <img src={BRAND.logo} alt="fish-menu" className="brand-lockup h-9 w-auto shrink-0" />
            <div className="min-w-0">
              <h1 className="font-display text-2xl font-bold">محلاتي</h1>
              <p className="mt-1 text-sm text-c-ink-faint">اختار المحل اللي هتشتغل فيه</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOutBarista().then(() => navigate('/login', { replace: true }))}
            aria-label="تسجيل الخروج"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-c-ink-soft text-c-ink-faint"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {loading && <p className="text-sm text-c-ink-faint">جارٍ التحميل...</p>}
        {error && <p className="rounded-xl bg-c-ink px-4 py-3 text-sm text-c-danger">{error}</p>}

        {!loading && !error && shops.length === 0 && (
          <div className="rounded-2xl border border-c-ink-soft bg-white p-6 text-center">
            <Store className="mx-auto h-8 w-8 text-c-ink-faint" aria-hidden="true" />
            <p className="mt-3 font-bold">الحساب ده مش تابع لأي محل لسه</p>
            <p className="mt-1 text-sm text-c-ink-faint">كلّم صاحب المنصة يضيفك على المحل.</p>
          </div>
        )}

        <ul className="space-y-3">
          {shops.map((shop) => (
            <li key={shop.shop_id}>
              <Link
                to={shopPath(shop.shop_id, 'barista')}
                className="flex items-center justify-between gap-3 rounded-2xl border border-c-ink-soft bg-white px-4 py-4 active:scale-[0.99]"
              >
                <span className="min-w-0">
                  <span className="block truncate font-display text-lg font-bold">{shop.name_ar}</span>
                  <span className="mt-0.5 block text-xs text-c-ink-faint">
                    {shop.name_en ? `${shop.name_en} · ` : ''}{shop.shop_id}
                    {!shop.is_active && ' · متوقف'}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-c-ink px-3 py-1 text-xs font-bold text-c-bg-deep">{ROLE_AR[shop.role] ?? shop.role}</span>
                  <ChevronLeft className="h-4 w-4 text-c-ink-faint" aria-hidden="true" />
                </span>
              </Link>
            </li>
          ))}
        </ul>

      </div>
    </div>
  )
}
