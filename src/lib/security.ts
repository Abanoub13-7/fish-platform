import { backend } from '../backend'

/**
 * The platform's own security surface: the digest of what happened, the delivery
 * ceiling, the captcha keys, and two-step verification on an account.
 *
 * Everything here is either platform-owner only or the signed-in account's own
 * business; the database decides which, so a wrong caller gets a refusal rather
 * than an empty page that looks like good news.
 */


export interface SecurityAlert {
  id: string
  kind: string
  severity: 'info' | 'warning' | 'critical'
  shop_id: string | null
  title: string
  detail: string
  /** Which account it was about, when the alert is about one (a sign-in). */
  email: string | null
  /** The browser string as it arrived, so the panel can name the device and hide the rest. */
  user_agent: string | null
  created_at: string
  seen: boolean
}

export interface SecurityDigest {
  alerts: SecurityAlert[]
  unseen: number
}

export async function securityDigest(limit = 30): Promise<SecurityDigest> {
  const { data, error } = await backend.call('platform_security_alerts', { p_limit: limit })
  if (error) throw error
  const digest = (data ?? {}) as Partial<SecurityDigest>
  return { alerts: digest.alerts ?? [], unseen: digest.unseen ?? 0 }
}

export async function markAlertsSeen(ids?: string[]): Promise<number> {
  const { data, error } = await backend.call('platform_mark_alerts_seen', { p_ids: ids ?? null })
  if (error) throw error
  return Number(data ?? 0)
}

export interface DeliveryCap {
  per_hour: number
  last_hour: number
  per_shop: Record<string, number>
}

export async function deliveryCap(): Promise<DeliveryCap> {
  const { data, error } = await backend.call('platform_delivery_cap')
  if (error) throw error
  const cap = (data ?? {}) as Partial<DeliveryCap>
  return { per_hour: Number(cap.per_hour ?? 20), last_hour: Number(cap.last_hour ?? 0), per_shop: cap.per_shop ?? {} }
}

export async function setDeliveryCap(perHour: number): Promise<DeliveryCap> {
  const { data, error } = await backend.call('platform_set_delivery_cap', { p_per_hour: perHour })
  if (error) throw error
  const cap = (data ?? {}) as Partial<DeliveryCap>
  return { per_hour: Number(cap.per_hour ?? perHour), last_hour: Number(cap.last_hour ?? 0), per_shop: cap.per_shop ?? {} }
}

export interface CaptchaState {
  enabled: boolean
  site_key: string
  has_secret: boolean
  updated_at: string | null
}

export async function captchaState(): Promise<CaptchaState> {
  const { data, error } = await backend.call('platform_captcha_state')
  if (error) throw error
  const state = (data ?? {}) as Partial<CaptchaState>
  return {
    enabled: Boolean(state.enabled),
    site_key: state.site_key ?? '',
    has_secret: Boolean(state.has_secret),
    updated_at: state.updated_at ?? null,
  }
}

/** The secret is written, never read back. Send '' to switch the captcha off. */
export async function setCaptcha(siteKey: string, secret: string): Promise<CaptchaState> {
  const { data, error } = await backend.call('platform_set_captcha', { p_site_key: siteKey, p_secret: secret })
  if (error) throw error
  const state = (data ?? {}) as Partial<CaptchaState>
  return {
    enabled: Boolean(state.enabled),
    site_key: state.site_key ?? '',
    has_secret: Boolean(state.has_secret),
    updated_at: state.updated_at ?? null,
  }
}

/**
 * The auth provider keeps no per-attempt history in this database, so the page that
 * makes the attempt is the only place an attempt can be recorded. Best effort: a
 * script that talks to the provider directly stays invisible, and nothing here is
 * allowed to break a sign-in.
 */
/** The device the attempt came from, short enough to store and to read in a list. */
function deviceString(): string {
  try {
    return String(navigator.userAgent || '').slice(0, 400)
  } catch {
    return ''
  }
}

export async function logSignIn(): Promise<void> {
  if (!backend.configured) return
  try {
    await backend.call('log_sign_in', { p_user_agent: deviceString() })
  } catch {
    // never in the way of a login
  }
}

export async function logSignInFailed(email: string): Promise<void> {
  if (!backend.configured || !email) return
  try {
    await backend.call('log_sign_in_failed', { p_email: email, p_user_agent: deviceString() })
  } catch {
    // same
  }
}

export interface MfaStatus {
  /** 'aal1' until the second step is done, 'aal2' after. */
  currentLevel: string | null
  nextLevel: string | null
  factorId: string | null
  factorName: string | null
}

export async function mfaStatus(): Promise<MfaStatus> {
  const [{ data: level }, { data: factors }] = await Promise.all([
    backend.auth.mfa.level(),
    backend.auth.mfa.list(),
  ])
  const totp = (factors ?? []).find((factor) => factor.status === 'verified')
  return {
    currentLevel: level?.currentLevel ?? null,
    nextLevel: level?.nextLevel ?? null,
    factorId: totp?.id ?? null,
    factorName: totp?.friendlyName ?? null,
  }
}

/** True when the account has a second step and this session has not done it yet. */
export async function needsSecondStep(): Promise<boolean> {
  const status = await mfaStatus()
  return status.currentLevel === 'aal1' && status.nextLevel === 'aal2'
}

export async function verifySecondStep(code: string): Promise<void> {
  const { factorId } = await mfaStatus()
  if (!factorId) throw new Error('no-factor')
  const { error } = await backend.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s+/g, '') })
  if (error) throw new Error(error.message)
}

export interface TotpEnrollment {
  factorId: string
  /** An SVG data URI the page can show as-is. */
  qr: string
  secret: string
}

export async function startTotpEnrollment(): Promise<TotpEnrollment> {
  const { data, error } = await backend.auth.mfa.enroll('second factor')
  if (error || !data) throw new Error(error?.message ?? 'enroll-failed')
  return { factorId: data.factorId, qr: data.qrCode, secret: data.secret }
}

export async function confirmTotpEnrollment(factorId: string, code: string): Promise<void> {
  const challenge = await backend.auth.mfa.challenge(factorId)
  if (challenge.error || !challenge.data) throw new Error(challenge.error?.message ?? 'no-challenge')
  const { error } = await backend.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: code.replace(/\s+/g, ''),
  })
  if (error) throw new Error(error.message)
}

export async function disableTotp(factorId: string): Promise<void> {
  const { error } = await backend.auth.mfa.unenroll(factorId)
  if (error) throw new Error(error.message)
}
