import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { confirmCurrentPassword, friendlyStaffError, setMyPassword } from '../lib/staff'
import { needsSecondStep, verifySecondStep } from '../lib/security'
import { backend } from '../backend'

/**
 * /account/password: change the signed-in account's own password.
 *
 * The current password is asked for and checked before anything changes, so a phone
 * left open on the counter is not enough to take the account over. An account with
 * two-step verification on also has to enter the code, because a fresh password
 * sign-in is only the first step of the way in.
 */
export default function ChangePasswordPage() {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [stage, setStage] = useState<'form' | 'code'>('form')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function finish() {
    await setMyPassword(password)
    setDone(true)
    setStage('form')
    setCurrent('')
    setPassword('')
    setConfirm('')
    setCode('')
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!current) {
      setError('اكتب كلمة المرور الحالية')
      return
    }
    if (password.length < 10) {
      setError('كلمة المرور لازم تكون 10 حروف على الأقل')
      return
    }
    if (password !== confirm) {
      setError('الكلمتين مش زي بعض')
      return
    }
    if (password === current) {
      setError('كلمة المرور الجديدة لازم تختلف عن القديمة')
      return
    }
    setBusy(true)
    try {
      await confirmCurrentPassword(current)
      if (await needsSecondStep()) {
        setStage('code')
        setCode('')
        return
      }
      await finish()
    } catch (err) {
      setError(friendlyStaffError(err, 'تعذر تغيير كلمة المرور'))
    } finally {
      setBusy(false)
    }
  }

  async function handleCode(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await verifySecondStep(code)
      await finish()
    } catch (err) {
      setError(friendlyStaffError(err, 'الكود مش مظبوط، جرّب الكود اللي في التطبيق دلوقتي'))
    } finally {
      setBusy(false)
    }
  }

  const field = 'w-full rounded-lg border border-[#e3e6ee] px-3 py-2.5 text-[16px] md:text-sm outline-none focus:border-[#001a3d]'

  return (
    <div className="min-h-screen bg-[#fbfaf6] px-4 py-8 text-[#0b1b33]">
      <form onSubmit={stage === 'code' ? handleCode : handleSubmit} className="mx-auto w-full max-w-sm">
        <h1 className="font-display text-2xl font-bold">كلمة المرور</h1>
        <p className="mt-1 text-sm text-[#5b6b80]">
          {stage === 'code' ? 'خطوة أخيرة: الكود من تطبيق المصادقة.' : 'غيّر كلمة المرور اللي جاتلك من مسؤول الحساب.'}
        </p>

        {done && <p className="mt-4 rounded-xl bg-[#eef3fa] px-4 py-3 text-sm text-[#001a3d]">اتغيّرت. استخدم كلمة المرور الجديدة في الدخول الجاي، وأي جهاز تاني عليه الحساب اتقفل.</p>}
        {!backend.configured && <p className="mt-4 rounded-xl bg-[#fdecec] px-4 py-3 text-sm text-[#9b2c2c]">قاعدة البيانات مش متوصّلة حاليًا</p>}

        {stage === 'code' ? (
          <label className="mt-5 block">
            <span className="mb-1 block text-xs text-[#5b6b80]">كود التحقق (6 أرقام)</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              autoFocus
              dir="ltr"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
              className={`${field} text-center text-[22px] font-bold tracking-[0.3em]`}
            />
          </label>
        ) : (
          <>
            <label className="mt-5 block">
              <span className="mb-1 block text-xs text-[#5b6b80]">كلمة المرور الحالية</span>
              <input type="password" required dir="ltr" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={field} />
            </label>
            <label className="mt-3 block">
              <span className="mb-1 block text-xs text-[#5b6b80]">كلمة المرور الجديدة (10 حروف على الأقل)</span>
              <input type="password" required dir="ltr" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
            </label>
            <label className="mt-3 block">
              <span className="mb-1 block text-xs text-[#5b6b80]">تأكيد كلمة المرور</span>
              <input type="password" required dir="ltr" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={field} />
            </label>
          </>
        )}

        {error && <p className="mt-3 rounded-xl bg-[#fdecec] px-4 py-3 text-sm text-[#9b2c2c]">{error}</p>}

        <button type="submit" disabled={busy || !backend.configured} className="mt-5 w-full rounded-full bg-[#001a3d] py-3 font-bold text-white disabled:opacity-40">
          {busy ? 'جارٍ التغيير...' : stage === 'code' ? 'تأكيد وتغيير' : 'تغيير كلمة المرور'}
        </button>

        <Link to="/shops" className="mt-4 block text-center text-sm font-bold text-[#66758a]">رجوع لمحلاتي</Link>
      </form>
    </div>
  )
}
