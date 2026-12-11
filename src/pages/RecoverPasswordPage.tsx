import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BRAND } from '../branding'

/**
 * /account/recover: the page the password-recovery email lands on.
 *
 * Appwrite sends a link carrying a user id and a one-time secret. This screen takes those
 * two values, asks the person for a new password twice, and posts it. Nothing here needs a
 * session, and the password is never shown to anyone: the person types it themselves.
 */
const ENDPOINT = (import.meta.env.VITE_APPWRITE_ENDPOINT as string | undefined) ?? ''
const PROJECT_ID = (import.meta.env.VITE_APPWRITE_PROJECT_ID as string | undefined) ?? ''

export default function RecoverPasswordPage() {
  const [params] = useSearchParams()
  const userId = params.get('userId') ?? ''
  const secret = params.get('secret') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const linkIsComplete = Boolean(userId && secret)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (password.length < 8) {
      setError('كلمة المرور ٨ حروف على الأقل')
      return
    }
    if (password !== confirm) {
      setError('الكلمتين مش زي بعض')
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`${ENDPOINT}/account/recovery`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-appwrite-project': PROJECT_ID },
        body: JSON.stringify({ userId, secret, password }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.message ?? 'الرابط منتهي أو مستعمل')
      }
      setDone(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page min-h-screen flex items-center justify-center px-6">
      <div className="w-full max-w-xs">
        <img src={BRAND.logoWebp} alt="fish-menu" className="brand-lockup mx-auto mb-5 h-auto w-[136px]" />
        {done ? (
          <>
            <h1 className="font-display text-xl font-bold mb-2 text-center">تمام</h1>
            <p className="login-sub text-[12px] mb-6 text-center">كلمة المرور اتغيرت. ادخل بيها دلوقتي.</p>
            <Link to="/login" className="block w-full rounded-full bg-c-bg-deep py-3 text-center font-bold text-white">
              دخول
            </Link>
          </>
        ) : linkIsComplete ? (
          <form onSubmit={handleSubmit}>
            <h1 className="font-display text-xl font-bold mb-1 text-center">كلمة مرور جديدة</h1>
            <p className="login-sub text-[12px] mb-6 text-center">اكتبها مرتين، وهي مش هتظهر لأي حد.</p>
            <label className="block mb-4">
              <span className="login-sub block text-[12px] mb-1">كلمة المرور الجديدة</span>
              <input
                type="password"
                required
                dir="ltr"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-c-ink-soft bg-white px-3 py-2.5 text-[16px] outline-none focus:border-c-bg-deep"
              />
            </label>
            <label className="block mb-4">
              <span className="login-sub block text-[12px] mb-1">تاني مرة</span>
              <input
                type="password"
                required
                dir="ltr"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full rounded-lg border border-c-ink-soft bg-white px-3 py-2.5 text-[16px] outline-none focus:border-c-bg-deep"
              />
            </label>
            {error && <p className="mb-3 text-[12.5px] text-c-danger text-center">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-full bg-c-bg-deep py-3 font-bold text-white disabled:opacity-40"
            >
              {busy ? 'جارِ الحفظ...' : 'احفظ'}
            </button>
          </form>
        ) : (
          <>
            <h1 className="font-display text-xl font-bold mb-2 text-center">الرابط ناقص</h1>
            <p className="login-sub text-[12px] mb-6 text-center">
              افتح الرابط اللي في الإيميل زي ما هو، أو اطلب واحد جديد من مسؤول المنصة.
            </p>
            <Link to="/login" className="login-sub block text-center text-[12px] font-bold">رجوع للدخول</Link>
          </>
        )}
      </div>
    </div>
  )
}
