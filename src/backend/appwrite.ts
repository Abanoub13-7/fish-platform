/**
 * The Appwrite adapter.
 *
 * Appwrite Cloud, project "Fish Platform" (Frankfurt). The public project id is
 * safe in client code; the API key is not, and never appears here: anything that
 * needs it runs server-side in api/ instead.
 *
 * Configuration (Vite env, see .env.example):
 *   VITE_APPWRITE_ENDPOINT   https://fra.cloud.appwrite.io/v1
 *   VITE_APPWRITE_PROJECT_ID 6b19f0910019fa72027c
 *   VITE_APPWRITE_DATABASE_ID  main   (the free plan has one database)
 *
 * The table layout each `call()` maps to is written down in docs/appwrite-schema.md.
 * Until those tables exist, the adapter is wired but the reads answer with
 * `not-implemented-yet`; the app then runs on the fixtures backend.
 */
import { Account, Client, Functions, ID, Query, Storage, TablesDB } from 'appwrite'
import type { Backend, MfaApi, PushInput, PushSubscriptionRow, Result, Session, User } from './types'
import { AuthError } from './types'
import { tradingDate } from '../lib/tradingDate'

/**
 * The API answers on this site's own domain: `/v1/*` reaches `api/v1-proxy`, which forwards
 * to Appwrite and rewrites the session cookie so it belongs to this site. That is what lets
 * an owner stay signed in on a browser that blocks third-party cookies.
 *
 * `VITE_APPWRITE_ENDPOINT` still wins when it names another endpoint on purpose (a local
 * database); the cloud URL is ignored because it is the third-party origin this exists to
 * avoid, and naming it would put the old problem back without anyone noticing.
 */
const CONFIGURED_ENDPOINT = (import.meta.env.VITE_APPWRITE_ENDPOINT as string | undefined) ?? ''
const ENDPOINT =
  CONFIGURED_ENDPOINT && !/cloud\.appwrite\.io/.test(CONFIGURED_ENDPOINT)
    ? CONFIGURED_ENDPOINT
    : typeof window !== 'undefined'
      ? `${window.location.origin}/v1`
      : CONFIGURED_ENDPOINT
const PROJECT_ID = (import.meta.env.VITE_APPWRITE_PROJECT_ID as string | undefined) ?? ''
const DATABASE_ID = (import.meta.env.VITE_APPWRITE_DATABASE_ID as string | undefined) ?? 'fish'

/** Tables the adapter reads. One table per noun, matching docs/appwrite-schema.md. */
/** Every operation the order function answers, so call() can route them to it. */
const ORDER_LAYER = new Set([
  'create_order',
  'get_order_by_token',
  'list_orders_shop',
  'advance_order_status',
  'staff_confirm_delivery_order',
  'public_delivery_tracking',
  'list_order_delivery_info',
  'public_delivery_settings',
  'admin_patch_delivery_settings',
  'delete_completed_orders_by_id',
  'admin_delete_order',
  'review_order',
  'open_table_session_by_token',
  'table_session_status',
  'admin_list_tables',
  'list_open_tables',
  'admin_table_tokens',
  'admin_set_table_count',
  'close_table_session',
  'staff_open_table',
  'is_shop_staff',
  'my_shops',
  'am_i_platform_admin',
  'staff_list',
  'shop_notices',
  'shop_notice_read',
  'staff_add',
  'staff_set_role',
  'staff_remove',
  'list_orders_for_day_shop',
  'list_orders_archive',
  'get_menu_catalog_admin_v2',
  'update_catalog_price',
  'admin_create_product_auto',
  'admin_update_product',
  'admin_delete_product',
  'admin_set_product_active',
  'admin_set_product_position',
  'admin_set_product_english',
  'get_menu_categories_admin',
  'get_menu_addons',
  'get_menu_addons_admin',
  'admin_create_menu_addon',
  'admin_update_menu_addon',
  'admin_delete_menu_addon',
  'platform_board',
  'platform_overview',
  'platform_subscriptions_board',
  'platform_stats',
  'platform_reject_payment',
  'platform_update_shop',
  'platform_shop_subscription_history',
  'platform_set_shop_subscription',
  'platform_shop_subscription_state',
  'platform_save_subscription_settings',
  'platform_subscription_settings',
  'shop_cancel_subscription_request',
  'shop_read_receipt',
  'shop_save_receipt',
  'shop_request_subscription',
  'shop_plan_quote',
  'shop_entitlements',
  'my_staff_invites',
  'staff_accept_invite',
  'staff_decline_invite',
  'staff_invites',
  'staff_cancel_invite',
  'shop_billing_overview',
  'get_shop_billing',
  'platform_save_payment_channel',
  'platform_payment_channels',
  'platform_mark_shop_paid',
  'platform_confirm_payment',
  'platform_pending_payments',
  'platform_save_subscription_plan',
  'platform_subscription_plans',
  'platform_shop_details',
  'platform_shop_live',
  'platform_shop_stats',
  'platform_shop_theme_state',
  'platform_set_shop_theme',
  'platform_shop_poster_layout',
  'platform_save_shop_poster_layout',
  'get_shop_identity',
  'admin_update_shop',
  'admin_upsert_menu_category',
  'admin_delete_menu_category',
  'admin_set_category_active',
  'get_addon_settings_admin',
  'admin_set_addon_blocked_sizes',
  'admin_set_product_addons_off',
  'get_product_addons_admin',
  'admin_set_product_addons',
  'admin_set_addon_english',
  'get_menu_addon_rules',
  'get_menu_addon_rules_admin',
  'admin_table_count_preview',
  'admin_move_menu_category',
  'admin_set_category_english',
  'get_shop_by_slug',
  'get_menu_bundle',
  'get_menu_catalog_v2',
  'get_menu_categories',
  'get_shop_state_by_slug',
  'save_daily_prices',
  'admin_set_product_seasonal_price',
  'create_driver_link',
  'driver_link_state',
  'revoke_driver_link',
  'driver_link_view',
  'driver_link_start',
  'driver_link_delivered',
  'platform_delivery_cap',
  'platform_set_delivery_cap',
  'platform_table_limit',
  'platform_set_table_limit',
  'admin_table_limit',
  'log_sign_in',
  'log_sign_in_failed',
  'platform_captcha_state',
  'platform_set_captcha',
  'platform_security_alerts',
  'platform_mark_alerts_seen',
  'platform_delete_subscription_plan',
  'platform_delete_payment_channel',
])

const TABLES = {
  shops: 'shops',
  categories: 'categories',
  items: 'items',
  prices: 'prices',
  media: 'media',
  addons: 'addons',
  pushSubscriptions: 'push_subscriptions',
} as const

function ok<T>(data: T): Result<T> {
  return { data, error: null }
}

function fail<T>(message: string, code = 'backend-error'): Result<T> {
  return { data: null, error: { message, code } }
}

/** Appwrite errors carry a code and a message; the pages only ever show a sentence. */
function describe(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  return String(error)
}

const mfa: MfaApi = {
  // Appwrite's second-factor flow is a different shape from the one this page was
  // written against (enroll → challenge → verify, with the authenticator secret
  // returned once). Left explicit rather than guessed: the page shows "غير متاح"
  // instead of half-working. See docs/appwrite-schema.md.
  level: async () => fail('mfa-not-implemented-yet'),
  list: async () => fail('mfa-not-implemented-yet'),
  enroll: async () => fail('mfa-not-implemented-yet'),
  challenge: async () => fail('mfa-not-implemented-yet'),
  verify: async () => fail('mfa-not-implemented-yet'),
  challengeAndVerify: async () => fail('mfa-not-implemented-yet'),
  unenroll: async () => fail('mfa-not-implemented-yet'),
}


/**
 * The pages were written against the database's RPCs, which name their arguments
 * `p_something`; fish-api takes plain names. This is the one place the two meet, so
 * neither side has to know about the other. Same for the shape that comes back: the
 * function answers `{ order }` or `{ orders }`, the pages want the order or the array.
 */
function orderParams(fn: string, params: Record<string, unknown>): Record<string, unknown> {
  const p = params as Record<string, any>
  switch (fn) {
    case 'create_order':
      return { shop_id: p.p_shop_id, table_session_id: p.p_table_session, items: p.p_items }
    case 'get_order_by_token':
      return { token: p.p_token }
    case 'list_orders_shop':
      return { shop_id: p.p_shop_id, limit: p.p_limit }
    case 'advance_order_status':
      return { order_id: p.p_order_id, status: p.p_new_status }
    case 'admin_patch_delivery_settings':
      return { p_shop_id: p.p_shop_id, p_patch: p.p_patch }
    case 'public_delivery_settings':
      return { p_shop_id: p.p_shop_id }
    case 'list_order_delivery_info':
      return { p_order_ids: p.p_order_ids }
    case 'public_delivery_tracking':
      return { p_token: p.p_token }
    case 'staff_confirm_delivery_order':
      return { p_order_id: p.p_order_id }
    case 'review_order':
      return { p_order_id: p.p_order_id, p_approve: p.p_approve, p_reason: p.p_reason }
    case 'admin_delete_order':
      return { p_order_id: p.p_order_id }
    case 'delete_completed_orders_by_id':
      return { p_shop_id: p.p_shop_id, p_ids: p.p_ids, p_months: p.p_months }
    case 'open_table_session_by_token':
      return { token: p.p_token, open: p.p_open === true }
    case 'table_session_status':
      return { session_id: p.p_session_id }
    case 'admin_list_tables':
    case 'list_open_tables':
    case 'admin_table_tokens':
      return { shop_id: p.p_shop_id }
    case 'admin_set_table_count':
      return { shop_id: p.p_shop_id, count: p.p_count, confirm_delete: p.p_confirm_delete }
    case 'close_table_session':
      return { shop_id: p.p_shop_id, table_number: p.p_table_number, session_id: p.p_session_id }
    case 'platform_shop_details':
    case 'platform_shop_live':
    case 'platform_shop_stats':
      return { p_shop_id: p.p_shop_id }
    case 'get_menu_addons':
    case 'get_menu_addons_admin':
      return { shop_id: p.p_shop_id }
    case 'admin_create_menu_addon':
      return { shop_id: p.p_shop_id, name: p.p_name, name_en: p.p_name_en, price: p.p_price, sort_order: p.p_sort_order, id: p.p_id }
    case 'admin_update_menu_addon':
      return { shop_id: p.p_shop_id, id: p.p_id, name: p.p_name, price: p.p_price, is_active: p.p_is_active }
    case 'admin_delete_menu_addon':
      return { shop_id: p.p_shop_id, id: p.p_id }
    case 'platform_board':
    case 'platform_overview':
    case 'platform_subscriptions_board':
    case 'platform_stats':
    case 'platform_subscription_plans':
    case 'platform_pending_payments':
      return {}
    case 'platform_save_subscription_plan':
      // Every field the form edits has to travel, or the server falls back to its own
      // default: that is how a save once turned orders on and dropped the plan's numbers.
      return {
        code: p.p_code, name_ar: p.p_name_ar, months: p.p_months, price_egp: p.p_price_egp,
        list_price_egp: p.p_list_price_egp, offer_note_ar: p.p_offer_note_ar,
        features_ar: p.p_features_ar, is_active: p.p_is_active, sort_order: p.p_sort_order,
        orders_enabled: p.p_orders_enabled, entitlements: p.p_entitlements, grace_days: p.p_grace_days,
      }
    case 'platform_confirm_payment':
      return { payment_id: p.p_payment_id, paid_on: p.p_paid_on }
    case 'platform_mark_shop_paid':
      return { shop_id: p.p_shop_id, plan_code: p.p_plan_code }
    case 'platform_reject_payment':
      return { payment_id: p.p_payment_id, note: p.p_note }
    case 'platform_payment_channels':
      return {}
    case 'platform_save_payment_channel':
      return { method: p.p_method, label_ar: p.p_label_ar, account: p.p_account, holder: p.p_holder, note_ar: p.p_note_ar, is_active: p.p_is_active }
    case 'get_shop_billing':
    case 'shop_billing_overview':
      return { shop_id: p.p_shop_id }
    case 'shop_plan_quote':
      return { shop_id: p.p_shop_id, plan_code: p.p_plan_code }
    case 'shop_notices':
      return { shop_id: p.p_shop_id }
    case 'shop_notice_read':
      return { notice_id: p.p_notice_id, shop_id: p.p_shop_id }
    case 'shop_entitlements':
      return { shop_id: p.p_shop_id }
    case 'my_staff_invites':
      return {}
    case 'staff_accept_invite':
    case 'staff_decline_invite':
      return { invite_id: p.p_invite_id }
    case 'staff_invites':
      return { shop_id: p.p_shop_id }
    case 'staff_cancel_invite':
      return { shop_id: p.p_shop_id, invite_id: p.p_invite_id }
    case 'shop_request_subscription':
      return { shop_id: p.p_shop_id, plan_code: p.p_plan_code, method: p.p_method, reference: p.p_reference, note: p.p_note, proof_path: p.p_proof_path }
    case 'shop_cancel_subscription_request':
      return { payment_id: p.p_payment_id }
    case 'shop_save_receipt':
      return { p_shop_id: p.p_shop_id, p_data_base64: p.p_data_base64, p_mime: p.p_mime, p_filename: p.p_filename }
    case 'shop_read_receipt':
      return { p_path: p.p_path }
    case 'platform_subscription_settings':
      return {}
    case 'platform_save_subscription_settings':
      return { p_renewal_window_days: p.p_renewal_window_days }
    case 'platform_shop_subscription_state':
      return {}
    case 'platform_set_shop_subscription':
      return { p_shop_id: p.p_shop_id, p_status: p.p_status, p_note: p.p_note }
    case 'platform_shop_subscription_history':
      return { p_shop_id: p.p_shop_id }
    case 'platform_update_shop':
      return { p_shop_id: p.p_shop_id, p_patch: p.p_patch }
    case 'get_shop_identity':
      return { shop_id: p.p_shop_id }
    case 'admin_update_shop':
      return { shop_id: p.p_shop_id, patch: p.p_patch }
    case 'staff_list':
      return { shop_id: p.p_shop_id }
    case 'staff_add':
      return { shop_id: p.p_shop_id, email: p.p_email, role: p.p_role }
    case 'staff_set_role':
      return { shop_id: p.p_shop_id, target_user_id: p.p_user_id, role: p.p_role }
    case 'staff_remove':
      return { shop_id: p.p_shop_id, target_user_id: p.p_user_id }
    case 'list_orders_for_day_shop':
      return { shop_id: p.p_shop_id, from: p.p_from, to: p.p_to }
    case 'update_catalog_price':
      return { shop_id: p.p_shop_id, product_id: p.p_product_id, size: p.p_size, unit_price: p.p_unit_price }
    case 'admin_create_product_auto':
      return {
        shop_id: p.p_shop_id,
        product_name: p.p_product_name,
        category_id: p.p_category_id,
        category_name: p.p_category_name,
        ingredients: p.p_ingredients,
        sizes: p.p_sizes,
        subcategory_id: p.p_subcategory_id,
        subcategory_name: p.p_subcategory_name,
      }
    case 'admin_update_product':
      return {
        shop_id: p.p_shop_id,
        product_id: p.p_product_id,
        product_name: p.p_product_name,
        category_id: p.p_category_id,
        ingredients: p.p_ingredients,
        image_url: p.p_image_url,
      }
    case 'admin_delete_product':
      return { shop_id: p.p_shop_id, product_id: p.p_product_id }
    case 'admin_set_product_active':
      return { shop_id: p.p_shop_id, product_id: p.p_product_id, is_active: p.p_is_active }
    case 'admin_set_product_position':
      return { shop_id: p.p_shop_id, product_id: p.p_product_id, position: p.p_position }
    case 'admin_set_product_english':
      return {
        shop_id: p.p_shop_id,
        product_id: p.p_product_id,
        name_en: p.p_name_en,
        ingredients_en: p.p_ingredients_en,
        en_reviewed: p.p_en_reviewed,
      }
    case 'get_menu_categories_admin':
      return { shop_id: p.p_shop_id }
    case 'admin_upsert_menu_category':
      return {
        shop_id: p.p_shop_id,
        id: p.p_id,
        name: p.p_name,
        name_en: p.p_name_en,
        sort_order: p.p_sort_order,
        is_active: p.p_is_active,
        image_url: p.p_image_url,
      }
    case 'admin_delete_menu_category':
      return { shop_id: p.p_shop_id, id: p.p_id }
    case 'admin_set_category_active':
      return { shop_id: p.p_shop_id, id: p.p_id, is_active: p.p_is_active }
    case 'get_addon_settings_admin':
    case 'get_product_addons_admin':
      return { shop_id: p.p_shop_id }
    case 'admin_set_addon_blocked_sizes':
      return { shop_id: p.p_shop_id, sizes: p.p_sizes }
    case 'admin_set_product_addons_off':
      return { shop_id: p.p_shop_id, product_id: p.p_product_id, off: p.p_off === true }
    case 'admin_set_product_addons':
      return { shop_id: p.p_shop_id, product_id: p.p_product_id, allowed: p.p_allowed }
    case 'admin_set_addon_english':
      return { shop_id: p.p_shop_id, id: p.p_id, name_en: p.p_name_en }
    case 'get_menu_addon_rules':
      return { slug: p.p_slug }
    case 'get_menu_addon_rules_admin':
      return { slug: p.p_shop_id, admin: true }
    case 'admin_table_count_preview':
      return { shop_id: p.p_shop_id, count: p.p_count }
    case 'admin_move_menu_category':
      return { shop_id: p.p_shop_id, id: p.p_id, direction: p.p_direction }
    case 'admin_set_category_english':
      return { shop_id: p.p_shop_id, id: p.p_id, name_en: p.p_name_en }
    case 'get_menu_catalog_admin_v2':
      return { shop_id: p.p_shop_id }
    case 'list_orders_archive':
      return {
        shop_id: p.p_shop_id,
        from: p.p_from,
        to: p.p_to,
        status: p.p_status,
        channel: p.p_channel,
        search: p.p_search,
        limit: p.p_limit,
        offset: p.p_offset,
      }
    case 'staff_open_table':
      return { shop_id: p.p_shop_id, table_number: p.p_table_number }
    default:
      return params
  }
}

function orderResult(fn: string, data: any): unknown {
  if (!data) return data
  switch (fn) {
    case 'create_order':
    case 'get_order_by_token':
      return data.order ?? data
    case 'list_orders_shop':
      return data.orders ?? data
    case 'admin_list_tables':
    case 'list_open_tables':
      return data.tables ?? data
    case 'admin_table_tokens':
      return data.tokens ?? data
    case 'my_shops':
      return data.shops ?? data
    case 'staff_list':
      // The list travels with the plan's staff line, so the page can state it and mark
      // the rows over it instead of guessing from a count it cannot see.
      return data
    case 'list_orders_for_day_shop':
      return data.orders ?? data
    case 'am_i_platform_admin':
      return data.platformAdmin ?? false
    default:
      return data
  }
}

function parseOverrides(value: unknown): Record<string, string> | null {
  if (typeof value !== 'string' || !value) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : null
  } catch {
    return null
  }
}

export function createAppwriteBackend(): Backend {
  const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID)
  const account = new Account(client)
  const tables = new TablesDB(client)
  const storage = new Storage(client)
  const functions = new Functions(client)

  /** Listeners for our own sign-in and sign-out, which is what the pages need. */
  const listeners = new Set<(session: Session | null) => void>()
  function emit(session: Session | null) {
    for (const listener of listeners) listener(session)
  }

  async function currentUser(): Promise<User | null> {
    try {
      const me = await account.get()
      return { id: me.$id, email: me.email || null }
    } catch {
      return null
    }
  }

  /**
   * Appwrite keeps the session in the browser (cookie), not as tokens the app
   * holds, so a session object here is a description of the signed-in account
   * rather than a credential. Tokens are left empty on purpose.
   */
  async function sessionFromAccount(): Promise<Session | null> {
    const user = await currentUser()
    if (!user) return null
    return { access_token: '', refresh_token: '', user }
  }

  /**
   * One shop, its categories, its dishes and today's prices, assembled into the same
   * shape the fixtures backend returns, so no page knows which one it is talking to.
   *
   * Prices are keyed by dish + date: the newest row for a dish on or before today is
   * the price the customer sees. A dish with no price row at all still appears, marked
   * unavailable rather than showing a stale number.
   */
  async function loadMenu(slug: string) {
    const shopRow = await tables.getRow({ databaseId: DATABASE_ID, tableId: TABLES.shops, rowId: slug })
    const shopId = String((shopRow as unknown as { $id: string }).$id)
    const [categoryRows, itemRows, priceRows, addonRows] = await Promise.all([
      tables.listRows({ databaseId: DATABASE_ID, tableId: TABLES.categories, queries: [Query.equal('shop_id', shopId), Query.orderAsc('sort'), Query.limit(200)] }),
      tables.listRows({ databaseId: DATABASE_ID, tableId: TABLES.items, queries: [Query.equal('shop_id', shopId), Query.orderAsc('sort'), Query.limit(500)] }),
      tables.listRows({ databaseId: DATABASE_ID, tableId: TABLES.prices, queries: [Query.equal('shop_id', shopId), Query.orderDesc('date'), Query.limit(2000)] }),
      // The add-ons the shop sells, with the price the owner set for each one.
      tables.listRows({ databaseId: DATABASE_ID, tableId: TABLES.addons, queries: [Query.equal('shop_id', shopId), Query.orderAsc('sort'), Query.limit(500)] }).catch(() => ({ rows: [] })),
    ])
    const shop = shopRow as unknown as Record<string, unknown>
    // The shop's own day, not the server's: Cairo midnight is 22:00 UTC.
    const today = tradingDate()
    const latest = new Map<string, Record<string, unknown>>()
    for (const row of priceRows.rows as unknown as Record<string, unknown>[]) {
      const itemId = String(row.item_id)
      const date = String(row.date)
      if (date > today) continue
      const seen = latest.get(itemId)
      if (!seen || String(seen.date) < date) latest.set(itemId, row)
    }
    const categories = (categoryRows.rows as unknown as Record<string, unknown>[]).map((row, index) => ({
      id: String(row.$id),
      name: String(row.name_ar ?? ''),
      name_en: (row.name_en as string | null) ?? null,
      image_url: null,
      sort_order: Number(row.sort ?? index),
      is_active: row.active !== false,
    }))
    const catalog = (itemRows.rows as unknown as Record<string, unknown>[]).flatMap((row, itemIndex) => {
      const itemId = String(row.$id)
      const price = latest.get(itemId)
      const category = categories.find((c) => c.id === String(row.category_id))
      const unit = String(row.unit ?? 'كيلو')
      const halfLabel = unit === 'طبق' ? null : 'نصف كيلو'
      const base = {
        product_id: itemId,
        product_name: String(row.name_ar ?? ''),
        product_name_en: (row.name_en as string | null) ?? null,
        ingredients: (row.notes_ar as string | null) ?? null,
        ingredients_en: null,
        category_id: String(row.category_id),
        category_name: category?.name ?? '',
        category_name_en: category?.name_en ?? null,
        subcategory_id: null,
        subcategory_name: null,
        product_sort_order: Number(row.sort ?? itemIndex),
        // the dish's own photo, when the owner added one from the console
        image_url: (row.image_url as string | null) ?? null,
        is_active: row.active !== false,
        product_is_active: row.active !== false,
        // a dated row is today's price, so the card does not carry a "seasonal" badge on every dish
        seasonal_price: false,
        unavailable: !price || price.available === false,
      }
      const rows = [{
        ...base,
        size: unit,
        unit_price: price ? Number(price.price) : 0,
        size_sort_order: 0,
      }]
      if (halfLabel && price && price.half_price != null) {
        rows.push({ ...base, size: halfLabel, unit_price: Number(price.half_price), size_sort_order: 1 })
      }
      return rows
    })
    return {
      shop: {
        id: shopId,
        slug: String(shop.slug ?? slug),
        name_ar: String(shop.name_ar ?? ''),
        name_en: (shop.name_en as string | null) ?? null,
        description: null,
        description_en: null,
        phone: (shop.phone as string | null) ?? null,
        phone_alt: (shop.phone_alt as string | null) ?? null,
        whatsapp: (shop.whatsapp as string | null) ?? null,
        address: (shop.address_ar as string | null) ?? null,
        branches: (shop.branches as string | null) ?? null,
        address_en: (shop.address_en as string | null) ?? null,
        map_url: null,
        latitude: (shop.latitude as number | null) ?? null,
        longitude: (shop.longitude as number | null) ?? null,
        timezone: String(shop.timezone ?? 'Africa/Cairo'),
        currency: String(shop.currency ?? 'EGP'),
        currency_label: 'جنيه',
        brand_color: (shop.brand_color as string | null) ?? null,
        logo_url: (shop.logo_url as string | null) ?? null,
        cover_url: (shop.cover_url as string | null) ?? null,
        theme_overrides: parseOverrides(shop.theme_overrides),
      },
      catalog,
      categories,
      addons: (addonRows.rows as unknown as Record<string, unknown>[])
        .filter((row) => row.active !== false)
        .map((row) => ({
          id: String(row.$id),
          name: String(row.name_ar ?? ''),
          name_en: (row.name_en as string | null) ?? null,
          price: Number(row.price ?? 0),
          sort_order: Number(row.sort ?? 0),
        })),
      size_labels: [
        { label_ar: 'كيلو', label_en: 'kg' },
        { label_ar: 'نصف كيلو', label_en: 'half kg' },
        { label_ar: 'طبق', label_en: 'plate' },
      ],
    }
  }

  /**
   * One push operation on the order function. The function's own key owns the
   * subscriptions table, so a browser never needs write access to it, and the shop a
   * device registers for is checked against the staff table server-side.
   */
  async function pushOp<T>(_ignored: null, body: Record<string, unknown>): Promise<Result<T>> {
    try {
      const execution = await functions.createExecution({
        functionId: 'fish-api',
        body: JSON.stringify(body),
        async: false,
      })
      const parsed = execution.responseBody ? JSON.parse(execution.responseBody) : null
      if (execution.responseStatusCode >= 400 || parsed?.error) {
        return fail(parsed?.error?.message ?? `function-${execution.responseStatusCode}`, parsed?.error?.code)
      }
      return ok((parsed?.data ?? null) as T)
    } catch (error) {
      return fail(describe(error))
    }
  }

  /** One operation on the fish-api function: the server owns the rule, the browser asks. */
  async function runOp<T>(fn: string, params: Record<string, unknown>): Promise<Result<T>> {
    try {
      const execution = await functions.createExecution({
        functionId: 'fish-api',
        body: JSON.stringify({ fn, params: orderParams(fn, params) }),
        async: false,
      })
      const parsed = execution.responseBody ? JSON.parse(execution.responseBody) : null
      if (execution.responseStatusCode >= 400 || parsed?.error) {
        return fail(parsed?.error?.message ?? `function-${execution.responseStatusCode}`, parsed?.error?.code)
      }
      return ok(orderResult(fn, parsed?.data) as T)
    } catch (error) {
      return fail(describe(error))
    }
  }

  return {
    configured: Boolean(ENDPOINT && PROJECT_ID),
    name: 'appwrite',

    async call<T>(fn: string, params: Record<string, unknown> = {}): Promise<Result<T>> {
      try {
        switch (fn) {
          case 'get_shop_by_slug':
          case 'get_menu_bundle': {
            // One read on the server answers the whole menu. The direct table read stays
            // underneath it, so a visitor's menu still opens if the function is missing.
            const viaFunction = await runOp<unknown>(fn, params)
            if (!viaFunction.error && viaFunction.data) return ok(viaFunction.data as T)
            const slug = String(params.p_slug ?? '')
            const bundle = await loadMenu(slug)
            return ok((fn === 'get_menu_bundle' ? bundle : bundle.shop) as unknown as T)
          }
          case 'get_last_price_save': {
            const shopId = String(params.p_shop_id ?? '')
            const rows = await tables.listRows({
              databaseId: DATABASE_ID,
              tableId: TABLES.prices,
              queries: [Query.equal('shop_id', shopId), Query.orderDesc('$updatedAt'), Query.limit(1)],
            })
            const first = (rows.rows as unknown as { $updatedAt: string; date: string }[])[0]
            return ok((first ? { updatedAt: first.$updatedAt, date: first.date } : null) as unknown as T)
          }
          default: {
            // The order layer is one function with a router inside it, so these names are
            // not separate functions in Appwrite: they are operations of fish-api.
            if (ORDER_LAYER.has(fn)) return await runOp<T>(fn, params)
            return fail(`${fn}-not-implemented-yet`, 'not-implemented')
          }
        }
      } catch (error) {
        return fail(describe(error))
      }
    },

    async invoke<T>(fn: string, body: Record<string, unknown> = {}): Promise<Result<T>> {
      try {
        const execution = await functions.createExecution({
          functionId: fn,
          body: JSON.stringify(body),
          async: false,
        })
        const parsed = execution.responseBody ? JSON.parse(execution.responseBody) : null
        if (execution.responseStatusCode >= 400) {
          return fail(parsed?.error ?? `function-${execution.responseStatusCode}`, parsed?.code)
        }
        return ok(parsed as T)
      } catch (error) {
        return fail(describe(error))
      }
    },

    auth: {
      getSession: async () => ({ data: { session: await sessionFromAccount() }, error: null }),
      getUser: async () => ({ data: { user: await currentUser() } }),
      accessToken: async () => {
        try {
          return (await account.createJWT()).jwt
        } catch {
          return null
        }
      },
      setSession: async () => {
        // Nothing to adopt: the browser session already is the session.
        const session = await sessionFromAccount()
        return session ? ok(session) : fail('no-session', 'no-session')
      },
      refreshSession: async () => {
        const session = await sessionFromAccount()
        return session ? ok(session) : fail('no-session', 'no-session')
      },
      signIn: async (email: string, password: string) => {
        try {
          await account.createEmailPasswordSession({ email, password })
        } catch (error) {
          throw new AuthError(describe(error), 'bad-credentials')
        }
        // Past this line the password was accepted. A follow-up read that cannot see the
        // session is a storage problem in this browser, never a wrong password, so it
        // gets its own code and its own sentence instead of the credentials one.
        const session = await sessionFromAccount()
        if (!session) throw new AuthError('session-not-stored', 'session-not-stored')
        emit(session)
        return session
      },
      signInWithPassword: async ({ email, password }) => {
        try {
          await account.createEmailPasswordSession({ email, password })
          return ok(null)
        } catch (error) {
          return fail(describe(error), 'bad-credentials')
        }
      },
      updatePassword: async (password: string) => {
        try {
          await account.updatePassword({ password })
          return ok(null)
        } catch (error) {
          return fail(describe(error))
        }
      },
      sendEmailCode: async (email: string) => {
        try {
          // A code is emailed to this address. An address with no account gets one created
          // on the first code, which is what makes this the owner's only sign-in step.
          const token = await account.createEmailToken({ userId: ID.unique(), email })
          return ok({ userId: token.userId })
        } catch (error) {
          return fail(describe(error), 'code-send-failed')
        }
      },
      verifyEmailCode: async ({ userId, secret }: { userId: string; secret: string }) => {
        try {
          await account.createSession({ tokenId: userId, secret })
          return ok(null)
        } catch (error) {
          return fail(describe(error), 'code-invalid')
        }
      },
      signOutOthers: async () => {
        try {
          // Keeps the current session, drops the rest.
          await account.deleteSessions()
        } catch {
          // The password change already succeeded; this is not worth failing the page.
        }
      },
      signOut: async () => {
        try {
          await account.deleteSession({ sessionId: 'current' })
        } catch {
          // Already signed out is not an error worth showing.
        }
        emit(null)
      },
      onAuthStateChange: (callback) => {
        listeners.add(callback)
        return { unsubscribe: () => listeners.delete(callback) }
      },
      mfa,
    },

    storage: {
      async upload({ bucket, path, file }) {
        try {
          // Appwrite takes the file id from the caller; the path doubles as the id,
          // with slashes replaced so one flat namespace stays readable.
          const clean = path.replace(/[^A-Za-z0-9._-]/g, '_')
          // Appwrite ids stop at 36 characters and cannot start with a symbol; the time at the
          // end is what keeps the name unique, so the front is what gets cut.
          const fileId = clean.length > 36 ? `f${clean.slice(-35)}` : clean
          const created = await storage.createFile({ bucketId: bucket, fileId, file: file as File })
          return ok({ path: created.$id })
        } catch (error) {
          return fail(describe(error))
        }
      },
      async publicUrl(bucket, path) {
        try {
          // the plain view link, without the SDK's empty extra parameters
          return ok(`${ENDPOINT}/storage/buckets/${bucket}/files/${encodeURIComponent(path)}/view?project=${PROJECT_ID}`)
        } catch (error) {
          return fail(describe(error))
        }
      },
      async remove(bucket, paths) {
        try {
          await Promise.all(paths.map((path) => storage.deleteFile({ bucketId: bucket, fileId: path })))
          return ok(null)
        } catch (error) {
          return fail(describe(error))
        }
      },
      async signedUrl() {
        return fail('signed-url-not-implemented-yet', 'not-implemented')
      },
    },

    realtime: {
      // Appwrite Realtime is a websocket channel; the console already falls back to
      // polling when it is absent, and polling is what this returns.
      onOrdersChange: () => () => {},
    },

    push: {
      // Subscriptions live in this project's own `push_subscriptions` table and are written
      // by the order function, never by the browser: the table grants nothing to a page, so
      // a device has to be a signed-in member of the shop for its row to be accepted.
      async save(input: PushInput) {
        return await pushOp(null, {
          fn: 'save_push_subscription',
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          shop_id: input.shopId,
          user_agent: input.userAgent,
        })
      },
      async find(endpoint: string) {
        const result = await pushOp<{ subscription: { id: string; endpoint: string; dead_at: string | null } | null }>(null, {
          fn: 'find_push_subscription',
          endpoint,
        })
        if (result.error) return result as unknown as Result<PushSubscriptionRow | null>
        const row = result.data?.subscription
        if (!row) return ok<PushSubscriptionRow | null>(null)
        return ok<PushSubscriptionRow | null>({ id: row.id, endpoint: row.endpoint, deadAt: row.dead_at ?? null })
      },
      async touch(id: string) {
        await pushOp(null, { fn: 'touch_push_subscription', id })
      },
      async remove(endpoint: string, _userId: string) {
        return await pushOp(null, { fn: 'remove_push_subscription', endpoint })
      },
      /** How many devices this shop has registered: the number the console shows next
       *  to the test button, so the owner knows whether a test would reach anything. */
      async status(shopId: string) {
        return await pushOp<{ configured: boolean; devices: number }>(null, { fn: 'push_status', shop_id: shopId })
      },
      /** Sends one notification to this shop's devices, through the same sender an
       *  order uses, so a test proves the path and not a second one. */
      async selfTest(shopId: string) {
        return await pushOp<{ configured: boolean; devices: number; sent: number; dead: number; failed: number }>(
          null,
          { fn: 'push_self_test', shop_id: shopId },
        )
      },
    },
  }
}
