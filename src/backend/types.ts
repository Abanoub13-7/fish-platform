/**
 * The contract every screen uses to reach the backend.
 *
 * Nothing outside src/backend knows which service answers. The app was built on
 * Supabase; this project runs on Appwrite, so the calls are expressed in terms of
 * what the product needs (read the menu, place an order, save a push subscription)
 * rather than in terms of one vendor's client.
 *
 * Shapes are kept close to the old ones on purpose: call sites read
 * `const { data, error } = await backend.call('name', params)`, which is the same
 * shape they already handled, so moving from one backend to the other stays a
 * change of adapter rather than a rewrite of the pages.
 */

export interface User {
  id: string
  email: string | null
  /** Role labels, the way the pages already read them (platform admin, shop staff). */
  app_metadata?: { role?: string; [key: string]: unknown }
}

export interface Session {
  access_token: string
  refresh_token: string
  /** Epoch seconds. */
  expires_at?: number
  user: User
}

export interface BackendError {
  message: string
  code?: string
}

export interface Result<T> {
  data: T | null
  error: BackendError | null
}

/** One row per device per shop, keyed by the push endpoint. */
export interface PushSubscriptionRow {
  id: string
  endpoint: string
  deadAt: string | null
}

export interface PushInput {
  endpoint: string
  p256dh: string
  auth: string
  shopId: string
  userId: string
  userAgent: string
}

export interface MfaFactor {
  id: string
  friendlyName: string | null
  status: 'unverified' | 'verified'
  createdAt: string
}

export interface MfaChallenge {
  id: string
}

/** The second-factor surface the account security page uses. */
export interface MfaApi {
  level(): Promise<Result<{ currentLevel: string | null; nextLevel: string | null }>>
  list(): Promise<Result<MfaFactor[]>>
  enroll(friendlyName: string): Promise<Result<{ factorId: string; qrCode: string; secret: string }>>
  challenge(factorId: string): Promise<Result<MfaChallenge>>
  verify(input: { factorId: string; challengeId: string; code: string }): Promise<Result<null>>
  challengeAndVerify(input: { factorId: string; code: string }): Promise<Result<null>>
  unenroll(factorId: string): Promise<Result<null>>
}

export interface AuthApi {
  getSession(): Promise<{ data: { session: Session | null }; error: BackendError | null }>
  getUser(): Promise<{ data: { user: User | null } }>
  /** A short-lived signed token for the signed-in account, for the page's own server routes; null when signed out. */
  accessToken(): Promise<string | null>
  /** Adopts tokens a sign-in function returned. */
  setSession(tokens: { access_token: string; refresh_token: string }): Promise<Result<Session>>
  refreshSession(): Promise<Result<Session>>
  /** Throws AuthError so the page can say "wrong password" or "wait N seconds". */
  signIn(email: string, password: string): Promise<Session>
  /** Proves the password in use before anything is changed. */
  signInWithPassword(input: { email: string; password: string }): Promise<Result<null>>
  /** Changes the signed-in account's own password. */
  updatePassword(password: string): Promise<Result<null>>
  /** Sends a one-time code to the owner's email; returns the user id the code belongs to. */
  sendEmailCode(email: string): Promise<Result<{ userId: string }>>
  /** Exchanges the code from the email for a session on this device. */
  verifyEmailCode(input: { userId: string; secret: string }): Promise<Result<null>>
  /** Ends every other session on this account, keeping this device signed in. */
  signOutOthers(): Promise<void>
  signOut(): Promise<void>
  onAuthStateChange(callback: (session: Session | null) => void): { unsubscribe(): void }
  mfa: MfaApi
}

export interface StorageApi {
  upload(input: { bucket: string; path: string; file: File | Blob; contentType?: string }): Promise<Result<{ path: string }>>
  publicUrl(bucket: string, path: string): Promise<Result<string>>
  remove(bucket: string, paths: string[]): Promise<Result<null>>
  signedUrl(bucket: string, path: string, seconds: number): Promise<Result<string>>
}

export interface RealtimeApi {
  /** Fires whenever an order changes; returns the unsubscribe. */
  onOrdersChange(shopId: string | null, onChange: () => void): () => void
}

export interface PushApi {
  save(input: PushInput): Promise<Result<null>>
  find(endpoint: string): Promise<Result<PushSubscriptionRow | null>>
  touch(id: string): Promise<void>
  remove(endpoint: string, userId: string): Promise<Result<null>>
  /** How many devices this shop has registered, and whether the sender can send. */
  status(shopId: string): Promise<Result<{ configured: boolean; devices: number }>>
  /** One test notification through the same sender an order uses. */
  selfTest(shopId: string): Promise<Result<{ configured: boolean; devices: number; sent: number; dead: number; failed: number }>>
}

export interface Backend {
  /** False when no backend is configured: the UI then says so instead of throwing. */
  readonly configured: boolean
  readonly name: 'fixtures' | 'appwrite'
  /** Reads and writes the pages call by name. See docs/appwrite-schema.md. */
  call<T = unknown>(fn: string, params?: Record<string, unknown>): Promise<Result<T>>
  /** Operations that must run server-side (sign-in, shop creation, delivery orders). */
  invoke<T = unknown>(fn: string, body?: Record<string, unknown>): Promise<Result<T>>
  auth: AuthApi
  storage: StorageApi
  realtime: RealtimeApi
  push: PushApi
}

/** A sign-in the page is expected to explain, not crash on. */
export class AuthError extends Error {
  code: 'bad-credentials' | 'locked' | 'not-connected' | 'unreachable' | 'session-not-stored'
  retryAfter?: number
  attemptsLeft?: number

  constructor(
    message: string,
    code: AuthError['code'],
    extra?: { retryAfter?: number; attemptsLeft?: number },
  ) {
    super(message)
    this.code = code
    this.retryAfter = extra?.retryAfter
    this.attemptsLeft = extra?.attemptsLeft
  }
}
