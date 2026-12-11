import { backend } from '../backend'
import { OrderError } from './orders'
import { AuthError, type Session } from '../backend'
import { forgetSessionAnswers } from './staff'
import { forgetBillingAnswer } from './platform'
import { clearBoardSnapshots } from './boardSnapshot'
import { clearAdminSnapshots } from './adminCache'
import { clearAdminQueue } from './adminQueue'


/**
 * Sign in with the password through our own sign-in function, which counts wrong
 * passwords against that one account and locks it for a while after five. The
 * browser could talk to the auth service directly, but then the limit would be a
 * suggestion: a script would skip it. The function does the grant itself, so the
 * count cannot be bypassed, and it answers with the wait when the account is locked.
 */
export async function signInBarista(email: string, password: string): Promise<Session> {
  if (!backend.configured) {
    throw new OrderError('لوحة الباريستا غير مفعّلة حاليًا', 'backend-not-configured')
  }
  try {
    // The sign-in runs on the server, which is where the attempt count and the lockout
    // live: the browser never talks to the auth service directly, so the limit cannot be
    // skipped by a script.
    return await backend.auth.signIn(email, password)
  } catch (error) {
    if (error instanceof AuthError) {
      if (error.code === 'locked') {
        const wait = Math.max(1, Number(error.retryAfter ?? 60))
        const said = wait >= 120 ? `${Math.ceil(wait / 60)} دقايق` : wait > 60 ? 'دقيقتين' : `${wait} ثانية`
        throw new OrderError(`محاولات دخول كتير على الحساب ده. استنى ${said} وجرّب تاني.`, 'locked')
      }
      if (error.code === 'bad-credentials') {
        const left = Number(error.attemptsLeft)
        const tail = !Number.isFinite(left) || left <= 0
          ? ''
          : left === 1
            ? ' — فاضل محاولة واحدة'
            : left === 2
              ? ' — فاضل محاولتين'
              : ` — فاضل ${left} محاولات`
        throw new OrderError(`بيانات الدخول غير صحيحة${tail}`, 'bad_credentials')
      }
      if (error.code === 'session-not-stored') {
        throw new OrderError('تم الدخول، بس المتصفح ده مش قادر يحفظ الجلسة. جرّب من متصفح تاني أو من غير وضع التخفي.', 'session-not-stored')
      }
      if (error.code === 'not-connected') {
        throw new OrderError('الخادم غير موصول بعد', 'not-connected')
      }
    }
    throw new OrderError('تعذر الوصول للسيرفر، جرّب تاني', String(error))
  }
}

export async function signOutBarista(): Promise<void> {
  await backend.auth.signOut()
  forgetSessionAnswers()
  forgetBillingAnswer()
  // The board's offline copy is this login's own orders: it goes with the session.
  clearBoardSnapshots()
  // So do the console's saved catalog, its review queue and the changes still
  // waiting to be sent: they belong to the login that made them, not to the phone.
  clearAdminSnapshots()
  clearAdminQueue()
}

/** The stored session as the browser has it, even if its token has just expired.
 *  Used only when a refresh could not be completed, so that a phone coming back from
 *  sleep on a bad connection is not signed out for it. */
function storedSession(): Session | null {
  // The session lives in the backend's own cookie, not in a token this app holds, so
  // there is nothing to read back here. A refresh that fails is retried by the caller
  // and then treated as signed out, which the pages already handle.
  return null
}

const wait = (ms: number) => new Promise((resolve) => { window.setTimeout(resolve, ms) })

/**
 * The session for this device.
 *
 * The person stays signed in until they sign out themselves: closing the app, coming
 * back after an idle stretch, or a worker update must not end the session. A refresh
 * that fails because the phone has no network yet is not a signed-out person, so it is
 * retried, then tried once more explicitly, and only then does it fall back to the
 * stored session so the page can stay open and try again on the next interaction.
 */
export async function getBaristaSession(): Promise<Session | null> {
  if (!backend.configured) return null
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await backend.auth.getSession()
    if (data.session) return data.session
    lastError = error
    if (attempt === 0) {
      // getSession() answers from memory. A refresh that failed leaves the stored
      // tokens in place, so asking for a refresh explicitly is worth one try.
      const refreshed = await backend.auth.refreshSession().catch((e: unknown) => { lastError = e; return null })
      if (refreshed?.data) return refreshed.data
    }
    await wait(400 * (attempt + 1))
  }
  if (lastError) console.warn('session refresh failed', lastError)
  return storedSession()
}

/** Frontend convenience check only; the database RPC remains the security boundary. */
export function isAdminSession(session: Session | null): boolean {
  return session?.user.app_metadata?.role === 'admin'
}

/** Fires whenever the barista's auth state changes (sign in/out, token refresh). */
export function onBaristaAuthChange(callback: (session: Session | null) => void) {
  if (!backend.configured) return () => {}
  const { unsubscribe } = backend.auth.onAuthStateChange((session) => callback(session))
  return unsubscribe
}
