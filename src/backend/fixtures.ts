/**
 * The offline backend: demo rows, no network.
 *
 * It exists so the whole interface can be opened, clicked and judged before the
 * Appwrite project has tables. Everything that writes answers with a clear
 * `not-connected` error instead of pretending to save, so a page that needs the
 * real backend says so rather than looking like it worked.
 */
import type { Backend, MfaApi, Result } from './types'
import { AuthError } from './types'
import { demoMenuBundle, demoShop } from '../data/demo'

function ok<T>(data: T): Result<T> {
  return { data, error: null }
}

function notConnected<T>(what = 'backend'): Result<T> {
  return { data: null, error: { message: `${what}-not-connected`, code: 'not-connected' } }
}

const mfa: MfaApi = {
  level: async () => ok({ currentLevel: null, nextLevel: null }),
  list: async () => ok([]),
  enroll: async () => notConnected('mfa'),
  challenge: async () => notConnected('mfa'),
  verify: async () => notConnected('mfa'),
  challengeAndVerify: async () => notConnected('mfa'),
  unenroll: async () => notConnected('mfa'),
}

export function createFixturesBackend(): Backend {
  return {
    configured: true,
    name: 'fixtures',

    async call<T>(fn: string): Promise<Result<T>> {
      switch (fn) {
        // The one read the visitor menu needs, in one round trip.
        case 'get_menu_bundle':
          return ok(demoMenuBundle as unknown as T)
        case 'get_shop_by_slug':
          return ok(demoShop as unknown as T)
        case 'get_menu_addons':
        case 'get_menu_addon_rules':
        case 'get_menu_addon_rules_admin':
        case 'get_product_addons_admin':
          return ok([] as unknown as T)
        // Nothing is for sale through the fixtures backend: the delivery screen
        // shows its "not available" state, which is the truth here.
        case 'public_delivery_settings':
          return ok({ enabled: false } as unknown as T)
        case 'my_shops':
          return ok([] as unknown as T)
        case 'am_i_platform_admin':
          return ok(false as unknown as T)
        default:
          return notConnected(fn)
      }
    },

    async invoke<T>(fn: string): Promise<Result<T>> {
      return notConnected(fn)
    },

    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      accessToken: async () => null,
      getUser: async () => ({ data: { user: null } }),
      setSession: async () => notConnected('auth'),
      refreshSession: async () => notConnected('auth'),
      signIn: async () => {
        throw new AuthError('الخادم غير موصول بعد', 'not-connected')
      },
      signInWithPassword: async () => notConnected('auth'),
      updatePassword: async () => notConnected('auth'),
      sendEmailCode: async () => ({ data: null, error: { message: 'demo-backend-no-auth', code: 'not-implemented' } }),
    verifyEmailCode: async () => ({ data: null, error: { message: 'demo-backend-no-auth', code: 'not-implemented' } }),
    signOutOthers: async () => {},
      signOut: async () => {},
      onAuthStateChange: () => ({ unsubscribe() {} }),
      mfa,
    },

    storage: {
      upload: async () => notConnected('storage'),
      publicUrl: async () => notConnected('storage'),
      remove: async () => notConnected('storage'),
      signedUrl: async () => notConnected('storage'),
    },

    realtime: {
      // No server to listen to: the console polls, which is what it already does
      // when realtime is unavailable.
      onOrdersChange: () => () => {},
    },

    push: {
      save: async () => notConnected('push'),
      find: async () => ok(null),
      touch: async () => {},
      remove: async () => notConnected('push'),
      status: async () => notConnected('push'),
      selfTest: async () => notConnected('push'),
    },
  }
}
