/**
 * One-shot rewire: the app used to import a Supabase client directly. This script
 * replaces the vendor-shaped calls with the backend contract in src/backend.
 * It is kept out of the build (tools/ is not compiled) as a record of the mapping.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const edits = []
function ed(file, from, to) { edits.push({ file, from, to }) }
function block(file, startMarker, endMarker, replacement) { edits.push({ file, startMarker, endMarker, replacement }) }

// --- types: a role label the pages already read
ed('src/backend/types.ts',
`export interface User {
  id: string
  email: string | null
}`,
`export interface User {
  id: string
  email: string | null
  /** Role labels, the way the pages already read them (platform admin, shop staff). */
  app_metadata?: { role?: string; [key: string]: unknown }
}`)

// --- baristaAuth
ed('src/lib/baristaAuth.ts', `import type { Session } from '@supabase/supabase-js'`, `import { AuthError, type Session } from '../backend'`)
block('src/lib/baristaAuth.ts',
  'export async function signInBarista(email: string, password: string): Promise<Session> {',
  `  return data.session
}`,
`export async function signInBarista(email: string, password: string): Promise<Session> {
  if (!backend.configured) {
    throw new OrderError('لوحة الباريستا غير مفعّلة حاليًا', 'backend-not-configured')
  }
  try {
    // The sign-in itself runs on the server, which is where the attempt count and the
    // lockout live: the browser never talks to the auth service directly, so the limit
    // cannot be skipped by a script.
    return await backend.auth.signIn(email, password)
  } catch (error) {
    if (error instanceof AuthError) {
      if (error.code === 'locked') {
        const wait = Math.max(1, Number(error.retryAfter ?? 60))
        const said = wait >= 120 ? \`\${Math.ceil(wait / 60)} دقايق\` : wait > 60 ? 'دقيقتين' : \`\${wait} ثانية\`
        throw new OrderError(\`محاولات دخول كتير على الحساب ده. استنى \${said} وجرّب تاني.\`, 'locked')
      }
      if (error.code === 'bad-credentials') {
        const left = Number(error.attemptsLeft)
        const tail = !Number.isFinite(left) || left <= 0
          ? ''
          : left === 1
            ? ' — فاضل محاولة واحدة'
            : left === 2
              ? ' — فاضل محاولتين'
              : \` — فاضل \${left} محاولات\`
        throw new OrderError(\`بيانات الدخول غير صحيحة\${tail}\`, 'bad_credentials')
      }
      if (error.code === 'not-connected') {
        throw new OrderError('الخادم غير موصول بعد', 'not-connected')
      }
    }
    throw new OrderError('تعذر الوصول للسيرفر، جرّب تاني', String(error))
  }
}`)
block('src/lib/baristaAuth.ts',
  'function requireClient() {',
  `  return supabase
}`,
`function requireClient() {
  if (!backend.configured) {
    throw new OrderError('لوحة الباريستا غير مفعّلة حاليًا', 'backend-not-configured')
  }
  return backend
}`)
ed('src/lib/baristaAuth.ts',
`export async function signOutBarista(): Promise<void> {
  const client = requireClient()
  await client.auth.signOut()`,
`export async function signOutBarista(): Promise<void> {
  await backend.auth.signOut()`)
block('src/lib/baristaAuth.ts',
`function storedSession(): Session | null {`,
`}`,
`function storedSession(): Session | null {
  // The session lives in the backend's own cookie, not in a token this app holds, so
  // there is nothing to read back here. A refresh that fails is retried by the caller
  // and then treated as signed out, which the pages already handle.
  return null
}`)
ed('src/lib/baristaAuth.ts',
`  const { data } = backend.auth.onAuthStateChange((_event, session) => callback(session))
  return () => data.subscription.unsubscribe()`,
`  const { unsubscribe } = backend.auth.onAuthStateChange((session) => callback(session))
  return unsubscribe`)

// --- security: MFA through the contract
ed('src/lib/security.ts',
`function client() {
  if (!backend.configured) throw new Error('no-supabase')
  return supabase
}`,
`function client() {
  if (!backend.configured) throw new Error('backend-not-configured')
  return backend
}`)
block('src/lib/security.ts',
`export async function mfaStatus(): Promise<MfaStatus> {`,
`}`,
`export async function mfaStatus(): Promise<MfaStatus> {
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
}`)
block('src/lib/security.ts',
`export async function verifySecondStep(code: string): Promise<void> {`,
`}`,
`export async function verifySecondStep(code: string): Promise<void> {
  const { factorId } = await mfaStatus()
  if (!factorId) throw new Error('no-factor')
  const { error } = await backend.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\\s+/g, '') })
  if (error) throw new Error(error.message)
}`)
block('src/lib/security.ts',
`export async function startTotpEnrollment(): Promise<TotpEnrollment> {`,
`}`,
`export async function startTotpEnrollment(): Promise<TotpEnrollment> {
  const { data, error } = await backend.auth.mfa.enroll('second factor')
  if (error || !data) throw new Error(error?.message ?? 'enroll-failed')
  return { factorId: data.factorId, qr: data.qrCode, secret: data.secret }
}`)
block('src/lib/security.ts',
`export async function confirmTotpEnrollment(factorId: string, code: string): Promise<void> {`,
`}`,
`export async function confirmTotpEnrollment(factorId: string, code: string): Promise<void> {
  const challenge = await backend.auth.mfa.challenge(factorId)
  if (challenge.error || !challenge.data) throw new Error(challenge.error?.message ?? 'no-challenge')
  const { error } = await backend.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: code.replace(/\\s+/g, ''),
  })
  if (error) throw new Error(error.message)
}`)
block('src/lib/security.ts',
`export async function disableTotp(factorId: string): Promise<void> {`,
`}`,
`export async function disableTotp(factorId: string): Promise<void> {
  const { error } = await backend.auth.mfa.unenroll(factorId)
  if (error) throw new Error(error.message)
}`)

// --- platform: realtime + storage through the contract
block('src/lib/platform.ts',
`export function subscribeToOrders(onChange: () => void): () => void {`,
`}`,
`export function subscribeToOrders(onChange: () => void): () => void {
  // The adapter decides how it hears about an order change; a backend with no realtime
  // returns a no-op and the dashboard keeps its own polling.
  return backend.realtime.onOrdersChange(null, onChange)
}`)
ed('src/lib/platform.ts',
`export async function shopSubscriptionBySlug(slug: string): Promise<ShopSubscriptionSnapshot | null> {
  const sb = supabase
  if (!sb) return null`,
`export async function shopSubscriptionBySlug(slug: string): Promise<ShopSubscriptionSnapshot | null> {
  if (!backend.configured) return null`)
block('src/lib/platform.ts',
`export async function uploadShopAsset(shopId: string, kind: 'logo' | 'cover', file: File): Promise<string> {`,
`}`,
`export async function uploadShopAsset(shopId: string, kind: 'logo' | 'cover', file: File): Promise<string> {
  // Keep what he picked: a compressed picture is what the page loads, but the original
  // stays in the shop's folder and can always be gone back to.
  try {
    const rawExtension = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
    await backend.storage.upload({
      bucket: ASSET_BUCKET,
      path: \`\${shopId}/\${kind}-orig-\${Date.now()}.\${rawExtension}\`,
      file,
      contentType: file.type || undefined,
    })
  } catch {
    // A full or slow upload of the original must not stop the small copy from landing.
  }

  let upload = file
  try {
    const maxSide = kind === 'logo' ? LOGO_IMAGE_MAX_SIDE : COVER_IMAGE_MAX_SIDE
    upload = (await resizeToWebp(file, maxSide, kind === 'logo' ? 0.9 : 0.82)).file
  } catch {
    upload = file
  }

  const extension = (upload.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
  const path = \`\${shopId}/\${kind}-\${Date.now()}.\${extension}\`
  const saved = await backend.storage.upload({ bucket: ASSET_BUCKET, path, file: upload, contentType: upload.type || undefined })
  if (saved.error) throw new Error(saved.error.message)
  const url = await backend.storage.publicUrl(ASSET_BUCKET, saved.data?.path ?? path)
  if (url.error || !url.data) throw new Error(url.error?.message ?? 'no-url')
  return url.data
}`)
block('src/lib/platform.ts',
`export async function uploadCategoryImage(shopId: string, file: File, suffix = ''): Promise<string> {`,
`}`,
`export async function uploadCategoryImage(shopId: string, file: File, suffix = ''): Promise<string> {
  const extension = (file.name.split('.').pop() || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp'
  const path = \`\${shopId}/category-\${Date.now()}\${suffix}.\${extension}\`
  const saved = await backend.storage.upload({ bucket: ASSET_BUCKET, path, file, contentType: file.type || undefined })
  if (saved.error) throw new Error(saved.error.message)
  const url = await backend.storage.publicUrl(ASSET_BUCKET, saved.path ?? path)
  if (url.error || !url.data) throw new Error(url.error?.message ?? 'no-url')
  return url.data
}`)
ed('src/lib/platform.ts',
`    await client().storage.from(ASSET_BUCKET).remove([path])`,
`    await backend.storage.remove(ASSET_BUCKET, [path])`)
block('src/lib/platform.ts',
`export async function uploadSubscriptionProof(shopId: string, file: File): Promise<string> {`,
`}`,
`export async function uploadSubscriptionProof(shopId: string, file: File): Promise<string> {
  const extension = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
  const path = \`\${shopId}/transfer-\${Date.now()}.\${extension}\`
  const saved = await backend.storage.upload({ bucket: PROOF_BUCKET, path, file, contentType: file.type || undefined })
  if (saved.error) throw new Error(saved.error.message)
  return saved.data?.path ?? path
}`)
block('src/lib/platform.ts',
`export async function subscriptionProofUrl(path: string | null | undefined, seconds = 600): Promise<string | null> {`,
`}`,
`export async function subscriptionProofUrl(path: string | null | undefined, seconds = 600): Promise<string | null> {
  if (!path) return null
  const { data, error } = await backend.storage.signedUrl(PROOF_BUCKET, path, seconds)
  if (error) throw new Error(error.message)
  return data
}`)

// --- delivery / staff / main: the client is the backend
ed('src/lib/delivery.ts',
`function requireClient() {
  if (!backend.configured) {
    throw new DeliveryError('التوصيل غير مفعّل على هذا الجهاز حاليًا', 'Supabase is not configured')
  }
  return supabase
}`,
`function requireClient() {
  if (!backend.configured) {
    throw new DeliveryError('التوصيل غير مفعّل على هذا الجهاز حاليًا', 'backend is not configured')
  }
  return backend
}`)
ed('src/lib/delivery.ts', `  const client = supabase`, `  const client = backend`)
ed('src/lib/delivery.ts', `  const client = supabase`, `  const client = backend`)
ed('src/lib/staff.ts',
`function client() {
  if (!backend.configured) {
    throw new OrderError('قاعدة البيانات مش متوصّلة حاليًا', 'Supabase is not configured')
  }
  return supabase
}`,
`function client() {
  if (!backend.configured) {
    throw new OrderError('قاعدة البيانات مش متوصّلة حاليًا', 'backend is not configured')
  }
  return backend
}`)
ed('src/main.tsx', `const authClient = supabase`, `const authClient = backend.configured ? backend : null`)

// --- the plain "return the client" helpers
for (const file of [
  'src/lib/tables.ts', 'src/lib/driverLink.ts', 'src/lib/orders.ts', 'src/lib/dailyReport.ts',
  'src/lib/catalog.ts', 'src/lib/platformSubscriptions.ts', 'src/lib/platformBoard.ts',
  'src/lib/addons.ts', 'src/lib/shopRecord.ts', 'src/lib/menuBundle.ts',
]) {
  ed(file, `  return supabase`, `  return backend`)
}

let failures = 0
const byFile = new Map()
for (const e of edits) {
  if (!byFile.has(e.file)) byFile.set(e.file, [])
  byFile.get(e.file).push(e)
}
for (const [file, list] of byFile) {
  let text = readFileSync(file, 'utf8')
  for (const e of list) {
    if (e.startMarker) {
      const start = text.indexOf(e.startMarker)
      if (start === -1) { console.log('MISS block start', file, e.startMarker.slice(0, 50)); failures++; continue }
      const end = text.indexOf(e.endMarker, start + e.startMarker.length)
      if (end === -1) { console.log('MISS block end', file, e.endMarker.slice(0, 30)); failures++; continue }
      text = text.slice(0, start) + e.replacement + text.slice(end + e.endMarker.length)
    } else {
      if (!text.includes(e.from)) { console.log('MISS', file, e.from.slice(0, 60).replace(/\n/g, '\\n')); failures++; continue }
      text = text.replace(e.from, e.to)
    }
  }
  writeFileSync(file, text)
}
console.log('misses:', failures)
