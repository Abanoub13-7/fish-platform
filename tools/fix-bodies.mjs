/** Targeted rewiring for the three files that needed hand-written bodies. */
import { readFileSync, writeFileSync } from 'node:fs'

function replaceFunction(file, startLine, replacement) {
  const lines = readFileSync(file, 'utf8').split('\n')
  const start = lines.findIndex((line) => line.trimStart().startsWith(startLine))
  if (start === -1) throw new Error(`start not found in ${file}: ${startLine}`)
  let end = -1
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i] === '}') { end = i; break }
  }
  if (end === -1) throw new Error(`end not found in ${file}: ${startLine}`)
  lines.splice(start, end - start + 1, ...replacement.split('\n'))
  writeFileSync(file, lines.join('\n'))
  console.log('replaced function', file, startLine)
}

function replaceText(file, from, to) {
  const text = readFileSync(file, 'utf8')
  if (!text.includes(from)) throw new Error(`text not found in ${file}: ${from.slice(0, 60)}`)
  writeFileSync(file, text.replace(from, to))
  console.log('replaced text', file, from.slice(0, 40).replace(/\n/g, ' '))
}

// ---------------- baristaAuth
const BARISTA = 'src/lib/baristaAuth.ts'
replaceText(BARISTA, `import type { Session } from '@supabase/supabase-js'`, `import { AuthError, type Session } from '../backend'`)
replaceText(BARISTA, `'Supabase is not configured'`, `'backend is not configured'`)
replaceFunction(BARISTA, 'export async function signInBarista', `export async function signInBarista(email: string, password: string): Promise<Session> {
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
replaceText(BARISTA, `export async function signOutBarista(): Promise<void> {
  const client = requireClient()
  await client.auth.signOut()`, `export async function signOutBarista(): Promise<void> {
  await backend.auth.signOut()`)
replaceFunction(BARISTA, 'function storedSession', `function storedSession(): Session | null {
  // The session lives in the backend's own cookie, not in a token this app holds, so
  // there is nothing to read back here. A refresh that fails is retried by the caller
  // and then treated as signed out, which the pages already handle.
  return null
}`)
replaceText(BARISTA, `  const { data } = backend.auth.onAuthStateChange((_event, session) => callback(session))
  return () => data.subscription.unsubscribe()`, `  const { unsubscribe } = backend.auth.onAuthStateChange((session) => callback(session))
  return unsubscribe`)

// ---------------- security
const SEC = 'src/lib/security.ts'
replaceFunction(SEC, 'export async function mfaStatus', `export async function mfaStatus(): Promise<MfaStatus> {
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
replaceFunction(SEC, 'export async function verifySecondStep', `export async function verifySecondStep(code: string): Promise<void> {
  const { factorId } = await mfaStatus()
  if (!factorId) throw new Error('no-factor')
  const { error } = await backend.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\\s+/g, '') })
  if (error) throw new Error(error.message)
}`)
replaceFunction(SEC, 'export async function startTotpEnrollment', `export async function startTotpEnrollment(): Promise<TotpEnrollment> {
  const { data, error } = await backend.auth.mfa.enroll('second factor')
  if (error || !data) throw new Error(error?.message ?? 'enroll-failed')
  return { factorId: data.factorId, qr: data.qrCode, secret: data.secret }
}`)
replaceFunction(SEC, 'export async function confirmTotpEnrollment', `export async function confirmTotpEnrollment(factorId: string, code: string): Promise<void> {
  const challenge = await backend.auth.mfa.challenge(factorId)
  if (challenge.error || !challenge.data) throw new Error(challenge.error?.message ?? 'no-challenge')
  const { error } = await backend.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: code.replace(/\\s+/g, ''),
  })
  if (error) throw new Error(error.message)
}`)
replaceFunction(SEC, 'export async function disableTotp', `export async function disableTotp(factorId: string): Promise<void> {
  const { error } = await backend.auth.mfa.unenroll(factorId)
  if (error) throw new Error(error.message)
}`)

// ---------------- platform
const PLAT = 'src/lib/platform.ts'
replaceFunction(PLAT, 'export function subscribeToOrders', `export function subscribeToOrders(onChange: () => void): () => void {
  // The adapter decides how it hears about an order change; a backend with no realtime
  // returns a no-op and the dashboard keeps its own polling.
  return backend.realtime.onOrdersChange(null, onChange)
}`)
replaceText(PLAT, `export async function shopSubscriptionBySlug(slug: string): Promise<ShopSubscriptionSnapshot | null> {
  const sb = supabase
  if (!sb) return null`, `export async function shopSubscriptionBySlug(slug: string): Promise<ShopSubscriptionSnapshot | null> {
  if (!backend.configured) return null`)
replaceFunction(PLAT, 'export async function uploadShopAsset', `export async function uploadShopAsset(shopId: string, kind: 'logo' | 'cover', file: File): Promise<string> {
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
replaceFunction(PLAT, 'export async function uploadCategoryImage', `export async function uploadCategoryImage(shopId: string, file: File, suffix = ''): Promise<string> {
  const extension = (file.name.split('.').pop() || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp'
  const path = \`\${shopId}/category-\${Date.now()}\${suffix}.\${extension}\`
  const saved = await backend.storage.upload({ bucket: ASSET_BUCKET, path, file, contentType: file.type || undefined })
  if (saved.error) throw new Error(saved.error.message)
  const url = await backend.storage.publicUrl(ASSET_BUCKET, saved.data?.path ?? path)
  if (url.error || !url.data) throw new Error(url.error?.message ?? 'no-url')
  return url.data
}`)
replaceFunction(PLAT, 'export async function uploadSubscriptionProof', `export async function uploadSubscriptionProof(shopId: string, file: File): Promise<string> {
  const extension = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
  const path = \`\${shopId}/transfer-\${Date.now()}.\${extension}\`
  const saved = await backend.storage.upload({ bucket: PROOF_BUCKET, path, file, contentType: file.type || undefined })
  if (saved.error) throw new Error(saved.error.message)
  return saved.data?.path ?? path
}`)
replaceFunction(PLAT, 'export async function subscriptionProofUrl', `export async function subscriptionProofUrl(path: string | null | undefined, seconds = 600): Promise<string | null> {
  if (!path) return null
  const { data, error } = await backend.storage.signedUrl(PROOF_BUCKET, path, seconds)
  if (error) throw new Error(error.message)
  return data
}`)
replaceText(PLAT, `    await client().storage.from(ASSET_BUCKET).remove([path])`, `    await backend.storage.remove(ASSET_BUCKET, [path])`)
