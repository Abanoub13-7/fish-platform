import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { RefreshCw, Trash2, UserPlus } from 'lucide-react'
import { getBaristaSession } from '../lib/baristaAuth'
import OfflineBanner from '../components/OfflineBanner'
import { loadAdminSnapshot, useAdminCopy } from '../lib/adminCache'
import { cancelStaffInvite, friendlyStaffError, shopAccess, shopStaffInvites, staffAdd, staffList, staffRemove, staffSetRole, type ShopRole, type StaffMember } from '../lib/staff'
import { useShop } from '../context/ShopContext'
import StaffNav from '../components/StaffNav'
import { CONSOLE_PAGE, ConsoleGlow, ConsoleStyle, PageHeader } from '../components/console'
import ConsoleSectionNav from '../components/ConsoleSectionNav'
import { backend } from '../backend'

const ROLE_AR: Record<ShopRole, string> = { owner: 'صاحب المحل', admin: 'مدير', barista: 'باريستا' }

/** /s/<slug>/admin/staff: the people of one shop. Owners change, admins look. */
/** What the staff screen saves: the team and the access it opened under. */
type StaffCopy = { members: StaffMember[]; role: ShopRole | null; canManage: boolean }

export default function StaffPage() {
  const shop = useShop()
  const navigate = useNavigate()
  const [checking, setChecking] = useState(true)
  const [role, setRole] = useState<ShopRole | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [members, setMembers] = useState<StaffMember[]>([])
  // The plan's staff line, as the server states it: 0 means the plan sets no cap.
  const [maxStaff, setMaxStaff] = useState(0)
  const [invites, setInvites] = useState<{ id: string; email: string; role: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [newRole, setNewRole] = useState<ShopRole>('barista')
  const [busy, setBusy] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  // The team this phone last read, so the page opens on it with no connection.
  const copy = useAdminCopy<StaffCopy>('staff', shop.id, userId)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = await staffList(shop.id)
      setMembers(list.staff)
      setMaxStaff(list.maxStaff)
      setError(null)
      copy.save({ members: list.staff, role, canManage: true })
      setInvites(await shopStaffInvites(shop.id).catch(() => []))
    } catch (err) {
      // The last team this phone saw, with the time it was read.
      const saved = copy.restore()
      if (saved) {
        setMembers(saved.members)
        setError(null)
      } else {
        setError(friendlyStaffError(err, 'تعذر تحميل الموظفين'))
      }
    } finally {
      setLoading(false)
    }
  }, [copy.restore, copy.save, role, shop.id])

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
      const saved = access?.canManage ? null : loadAdminSnapshot<StaffCopy>('staff', shop.id, session.user.id)
      const mayManage = Boolean(access?.canManage) || Boolean(saved?.data.canManage)
      // A platform admin manages every shop, so it gets the owner view of this page.
      const effective: ShopRole | null = access?.role ?? saved?.data.role ?? (access?.platformAdmin ? 'owner' : null)
      setUserId(session.user.id)
      setRole(effective)
      setChecking(false)
      setCanManage(mayManage)
      if (mayManage) await refresh()
      else setLoading(false)
    }
    void evaluate()
    function onVisible() {
      if (document.visibilityState === 'visible') void evaluate()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible) }
  }, [navigate, refresh, shop.id])

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await staffAdd(shop.id, email.trim(), newRole)
      setEmail('')
      setNotice('اتبعتتله دعوة. الدور مش شغال غير لما يقبلها من حسابه.')
      await refresh()
      setInvites(await shopStaffInvites(shop.id).catch(() => []))
    } catch (err) {
      setError(friendlyStaffError(err, 'تعذر إضافة الشخص'))
    } finally {
      setBusy(false)
    }
  }

  async function handleRole(member: StaffMember, next: ShopRole) {
    setError(null)
    setNotice(null)
    try {
      await staffSetRole(shop.id, member.user_id, next)
      await refresh()
    } catch (err) {
      setError(friendlyStaffError(err, 'تعذر تغيير الدور'))
    }
  }

  async function handleRemove(member: StaffMember) {
    setError(null)
    setNotice(null)
    try {
      await staffRemove(shop.id, member.user_id)
      await refresh()
    } catch (err) {
      setError(friendlyStaffError(err, 'تعذر مسح الشخص'))
    }
  }

  if (checking) return <div className="min-h-[60vh] bg-c-bg px-4 py-10 text-sm text-[rgba(238,246,234,0.6)]">جارٍ التحميل...</div>

  if (!canManage) {
    return (
      <div className="min-h-[60vh] bg-c-bg px-4 py-10 text-center text-c-ink">
        <p className="font-display text-xl font-bold">الصفحة دي لصاحب المحل أو المدير</p>
        <Link to={`/s/${shop.id}/barista`} className="mt-4 inline-block rounded-full bg-c-accent px-4 py-2 text-sm font-bold text-white">رجوع للطلبات</Link>
      </div>
    )
  }

  const canChange = role === 'owner'

  return (
    <div dir="rtl" className={`${CONSOLE_PAGE} pf-console`}>
      <ConsoleStyle />
      <ConsoleGlow />
      <StaffNav admin role={role} />
      <div className="relative z-10 mx-auto w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl pt-4">
        {copy.offline && (
          <OfflineBanner
            offline
            savedAt={copy.savedAt}
            pending={0}
            failed={[]}
            syncing={false}
            keptLabel="موظفين"
            onSync={() => { void refresh() }}
            onDropFailed={() => undefined}
          />
        )}
      <PageHeader
        title="الموظفين"
        subtitle={shop.name_ar}
        action={
          <button type="button" onClick={() => void refresh()} aria-label="تحديث" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 text-white/70">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        }
      />
      <ConsoleSectionNav current="staff" />

      {maxStaff > 0 && (
        <p className="mb-3 rounded-xl border border-white/10 bg-white/[0.045] px-4 py-3 text-[12px] font-bold leading-6 text-[rgba(238,246,234,0.7)]">
          باقتك بتسمح بـ{maxStaff} {maxStaff === 1 ? 'حساب واحد' : 'حسابات'}، وعندك {members.length}.
          {members.length > maxStaff
            ? ' الزيادة متوقفة لحد ما تفضّي مكان أو ترقّي الباقة: مفيش حساب هيتشال من غير موافقتك.'
            : ''}
        </p>
      )}

      <p className="mb-3 rounded-xl border border-white/10 bg-white/[0.045] px-4 py-3 text-xs leading-6 text-[rgba(238,246,234,0.7)]">
        صاحب المحل والمدير بيقروا كل حاجة ويعدّلوا المنيو والأسعار والموظفين. الباريستا بيشوف الطلبات ويحرّكها بس.
        صاحب المحل الوحيد في المحل مينفعش يتشال — ضيف صاحب محل تاني الأول.
      </p>

      {error && <p className="mb-3 rounded-xl bg-c-ink px-4 py-3 text-sm text-c-danger">{error}</p>}
      {notice && <p className="mb-3 rounded-xl bg-[rgba(255,255,255,0.06)] px-4 py-3 text-sm text-c-accent">{notice}</p>}

      <ul className="grid gap-2 lg:grid-cols-2">
        {invites.length > 0 && (
          <li className="rounded-2xl border border-dashed border-c-accent/40 bg-c-accent/[0.06] px-4 py-3">
            <p className="text-[12px] font-extrabold text-c-accent-ink">دعوات مستنية رد</p>
            <ul className="mt-1.5 space-y-1">
              {invites.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-c-ink-soft">
                  <span dir="ltr" className="font-bold">{invite.email}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-c-ink-muted">{invite.role === 'owner' ? 'صاحب المحل' : invite.role === 'admin' ? 'مدير' : 'باريستا'}</span>
                    <button
                      type="button"
                      onClick={async () => { await cancelStaffInvite(shop.id, invite.id).catch(() => undefined); setInvites(await shopStaffInvites(shop.id).catch(() => [])) }}
                      className="rounded-lg border border-c-danger/40 px-2 py-0.5 text-[11px] font-extrabold text-c-danger-ink"
                    >
                      الغ الدعوة
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </li>
        )}
        {members.map((member) => (
          <li key={member.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-c-ink-soft bg-white/[0.045] px-4 py-3">
            <div className="min-w-0">
              <p dir="ltr" className="truncate text-sm font-bold">{member.email ?? member.user_id}</p>
              {member.locked && (
                <p className="mt-0.5 inline-flex rounded-full border border-clay-500/50 bg-clay-500/15 px-2 py-0.5 text-[11px] font-extrabold text-c-accent-soft">
                  متوقف: زيادة عن باقتك
                </p>
              )}
              {!canChange && <p className="mt-0.5 text-xs text-[rgba(238,246,234,0.6)]">{ROLE_AR[member.role] ?? member.role}</p>}
            </div>
            {canChange ? (
              <div className="flex items-center gap-2">
                <select
                  value={member.role}
                  onChange={(e) => void handleRole(member, e.target.value as ShopRole)}
                  className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-white/[0.045] px-2 py-2 text-[16px] md:text-xs"
                  aria-label={`دور ${member.email ?? member.user_id}`}
                >
                  <option value="owner">صاحب المحل</option>
                  <option value="admin">مدير</option>
                  <option value="barista">باريستا</option>
                </select>
                <button type="button" onClick={() => void handleRemove(member)} aria-label="مسح من المحل" className="flex h-9 w-9 items-center justify-center rounded-full border border-c-ink-soft text-c-danger">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <span className="rounded-full bg-c-ink px-3 py-1 text-xs font-bold text-[rgba(238,246,234,0.6)]">{ROLE_AR[member.role] ?? member.role}</span>
            )}
          </li>
        ))}
        {!loading && members.length === 0 && <li className="rounded-2xl border border-c-ink-soft bg-white/[0.045] px-4 py-6 text-center text-sm text-[rgba(238,246,234,0.6)]">مفيش موظفين لسه.</li>}
      </ul>

      {canChange && (
        <form onSubmit={handleAdd} className="mt-6 rounded-2xl border border-c-ink-soft bg-white/[0.045] p-4">
          <p className="flex items-center gap-2 font-bold"><UserPlus className="h-4 w-4" aria-hidden="true" /> إضافة شخص</p>
          <p className="mt-1 text-xs text-[rgba(238,246,234,0.6)]">الحساب لازم يكون موجود على المنصة الأول (بإيميل مؤكد).</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              required
              type="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="person@example.com"
              className="min-w-0 flex-1 rounded-lg border border-[rgba(255,255,255,0.15)] px-3 py-2.5 text-[16px] md:text-sm outline-none focus:border-c-accent"
            />
            <select value={newRole} onChange={(e) => setNewRole(e.target.value as ShopRole)} className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-white/[0.045] px-3 py-2.5 text-[16px] md:text-sm" aria-label="الدور">
              <option value="barista">باريستا</option>
              <option value="admin">مدير</option>
              <option value="owner">صاحب المحل</option>
            </select>
            <button type="submit" disabled={busy} className="rounded-full bg-c-accent px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">
              {busy ? '...' : 'إضافة'}
            </button>
          </div>
        </form>
      )}

      </div>
    </div>
  )
}
