/**
 * The order layer, as one router.
 *
 * Every operation takes a plain `db` object and plain arguments, so the whole flow can be
 * tested without Appwrite and deployed without rewriting a line. `db` is:
 *
 *   list(collection, queries)            -> rows
 *   create(collection, id, data)         -> row
 *   update(collection, id, data)         -> row
 *   remove(collection, id)               -> void
 *   get(collection, id)                  -> row | null
 *
 * The rules that matter, and why:
 * - An order never exists without a table. A guest with no QR cannot order, and the server
 *   refuses rather than trusting the page.
 * - A table's token is what opens a session; the number is never enough, so nobody can
 *   type "table 3" from home and order onto someone's bill.
 * - A closed session cannot take an order, and an order's status only moves forward.
 */

import { newOrderPayload, pushConfigured, sendToShop } from './push.js'

// The console's own vocabulary, not a parallel one: a table order ends at «مكتمل»
// (`completed`), which is the status every total in the app counts as money. The
// order layer used to end at `done`, a name nothing else in the app knew, so a
// finished order never counted as settled revenue anywhere.
const ORDER_STATUSES = ['new', 'preparing', 'ready', 'on_the_way', 'delivered', 'completed', 'cancelled']
const LEGACY_STATUS_ALIASES = { done: 'completed' }
const MANAGE_ROLES = ['owner', 'manager']

export class ApiError extends Error {
  constructor(code, message) {
    super(message || code)
    this.code = code
  }
}

function nowIso() {
  return new Date().toISOString()
}

function newId() {
  // Appwrite accepts a client-made id; 20 chars of entropy is plenty for a row id.
  return crypto.randomUUID().replace(/-/g, '').slice(0, 20)
}

function newToken() {
  return crypto.randomUUID()
}

/** A short code a person can say out loud, like the ones on the juice board. */
function displayCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 5; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)]
  return `CD-${code}`
}

function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

async function requireRole(db, shopId, userId, roles) {
  if (!userId) throw new ApiError('unauthorized', 'Sign in first.')
  const rows = await db.list('staff', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'equal', attribute: 'user_id', values: [userId] },
  ])
  const role = rows[0]?.role
  if (!role) throw new ApiError('forbidden', 'Not a member of this shop.')
  // A downgrade locks the accounts over the plan's staff line, and a locked account is
  // locked everywhere, not just on the page that lists people. The owner is never among
  // them: he is first in the order the lock is worked out from.
  if (role !== 'owner') {
    const locked = await lockedStaffIds(db, shopId)
    if (locked.includes(String(userId))) {
      throw new ApiError('staff-locked', 'الحساب ده متوقف لأن المحل فوق حد الموظفين في باقته. صاحب المحل يقدر يفضّي مكان.')
    }
  }
  if (roles && !roles.includes(role)) throw new ApiError('forbidden', `Needs one of: ${roles.join(', ')}.`)
  return role
}

async function sessionById(db, sessionId) {
  const session = await db.get('table_sessions', sessionId)
  if (!session) throw new ApiError('table-required', 'This order needs a table.')
  return session
}

/** The guest's order. Table session required, prices recomputed here, never trusted from the page. */
async function createOrder(db, { shop_id, table_session_id, items, notes }) {
  if (!shop_id) throw new ApiError('shop-required', 'No shop.')
  // A menu-only shop never sells, and hiding the button is not enough: the refusal lives
  // here, where no page, script or stale tab can talk its way past it.
  await assertOrdersEnabled(db, shop_id)
  const session = await sessionById(db, table_session_id)
  if (session.shop_id !== shop_id) throw new ApiError('table-required', 'That table belongs to another shop.')
  if (session.status !== 'open') throw new ApiError('table-closed', 'This table is closed.')

  const lines = Array.isArray(items) ? items.filter((line) => num(line.quantity) > 0) : []
  if (!lines.length) throw new ApiError('empty-order', 'No dishes in the order.')

  // Prices come from the shop's own price table, not from the page: the guest's browser
  // never decides what a kilo costs. The newest row for the dish is today's price, and a
  // half-kilo uses the half price the shop set for that day.
  // The guest's cart carries ids and sizes, not names: the name on the order is the
  // shop's own, read here, so the board and the customer's own page never show a dish
  // with no name on it.
  const shopItems = await db.list('items', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'limit', values: [1000] },
  ])
  const nameById = new Map(shopItems.map((item) => [String(item.$id), String(item.name_ar ?? '')]))
  // A stopped category is off the menu, and the order layer refuses it too: hiding a row
  // in the page is not the same as refusing to sell it.
  const categoryRows = await db.list('categories', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'limit', values: [500] },
  ])
  const stoppedCategories = new Set(categoryRows.filter((row) => row.active === false).map((row) => String(row.$id)))
  const categoryOf = new Map(shopItems.map((item) => [String(item.$id), String(item.category_id ?? '')]))

  const priceCache = new Map()
  async function priceFor(line) {
    const key = String(line.product_id ?? '')
    if (priceCache.has(key)) return priceCache.get(key)
    // Same row the menu showed: the newest one dated on or before the shop's day.
    const row = await latestPrice(db, shop_id, key)
    priceCache.set(key, row)
    return row
  }

  // Every price is read here, from the shop's own tables, in piasters. The browser
  // sends what the guest chose (a weight, a cooking method, add-on ids with counts);
  // it never sends a number that becomes money. Rounding happens once, per line.
  const addonRows = await db.list('addons', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'limit', values: [500] },
  ])
  const addonById = new Map(addonRows.map((row) => [String(row.$id), row]))
  // The shop's add-on rules: a blocked size never carries add-ons, and a product can drop
  // an add-on for one of its sizes. The page hides them; this refuses them.
  const addonSettings = addonSettingsOf(await addonSettingsRow(db, shop_id))
  const blockedSizes = new Set(addonSettings.blocked_sizes.map((size) => String(size)))
  const productRuleRows = await productAddonRows(db, shop_id)
  const productRuleByKey = new Map(productRuleRows.map((row) => [`${String(row.product_id)}__${String(row.addon_id)}`, row]))
  const unitById = new Map(shopItems.map((item) => [String(item.$id), String(item.unit ?? '')]))
  const piasters = (value) => Math.round(num(value) * 100)
  const quarter = (value) => Math.round(num(value) * 4) / 4

  const priced = []
  for (const line of lines) {
    const productId = String(line.product_id ?? '')
    const quantity = Math.max(1, Math.floor(num(line.quantity)))
    if (stoppedCategories.has(categoryOf.get(productId) ?? '')) {
      throw new ApiError('category-stopped', 'الصنف ده تابع لفئة موقوفة دلوقتي، مش متاح للطلب.')
    }
    const priceRow = await priceFor(line)
    if (!priceRow) throw new ApiError('no-price', 'This dish has no price today.')
    const kiloPrice = piasters(priceRow.price)
    const isKilo = String(unitById.get(productId) ?? '').includes('كيلو')
    // The shop does not sell less than a kilo: the page opens the line at 1.00 and this
    // refuses anything smaller, so the kitchen is never handed 250 grams.
    if (isKilo && quarter(line.weight_kg) < 1) {
      throw new ApiError('weight-too-small', 'أقل وزن للكيلو هو كيلو واحد. زوّد الوزن لكيلو أو أكتر.')
    }
    // A weight the guest typed: fractions are the point, so it is rounded to the
    // nearest quarter rather than refused, and it can never be zero or negative.
    const weight = isKilo ? Math.max(1, quarter(line.weight_kg)) : null
    const base = isKilo ? Math.round(kiloPrice * weight) : kiloPrice

    const chosen = Array.isArray(line.addons) ? line.addons : []
    const addons = []
    let addonsEach = 0
    for (const pick of chosen) {
      const row = addonById.get(String(pick.id ?? pick.addon_id ?? ''))
      if (!row || row.active === false) continue
      const lineSize = String(line.size ?? '')
      if (blockedSizes.has(lineSize)) {
        throw new ApiError('addons-blocked-size', `الإضافات مش متاحة على مقاس ${lineSize} في المحل ده.`)
      }
      const rule = productRuleByKey.get(`${productId}__${String(row.$id)}`)
      if (rule) {
        const allowedSizes = Array.isArray(rule.allowed_sizes) ? rule.allowed_sizes.map(String) : null
        if (rule.allowed === false || (allowedSizes && !allowedSizes.includes(lineSize))) {
          throw new ApiError('addon-not-allowed', `الإضافة «${String(row.name_ar ?? '')}» مش متاحة على مقاس ${lineSize} للصنف ده.`)
        }
      }
      const count = Math.max(1, Math.floor(num(pick.quantity ?? pick.qty ?? 1)))
      const unit = piasters(row.price)
      addons.push({ id: String(row.$id), name: String(row.name_ar ?? ''), name_en: row.name_en ?? null, price: unit / 100, quantity: count })
      addonsEach += unit * count
    }
    const lineTotal = (base + addonsEach) * quantity
    priced.push({
      product_id: productId,
      product_name_snapshot: String(nameById.get(productId) ?? line.product_name ?? ''),
      size: String(line.size ?? ''),
      quantity,
      unit_price: kiloPrice / 100,
      subtotal: lineTotal / 100,
      notes: line.notes ? String(line.notes).slice(0, 2000) : null,
      addons,
      addons_total: (addonsEach * quantity) / 100,
      weight_kg: weight,
      cooking: line.cooking ? String(line.cooking).slice(0, 64) : null,
    })
  }

  const total = Math.round(priced.reduce((sum, line) => sum + line.subtotal * 100, 0)) / 100
  const id = newId()
  const createdAt = nowIso()

  const order = await db.create('orders', id, {
    shop_id,
    display_code: displayCode(),
    status: 'new',
    public_token: newToken(),
    table_session_id: session.$id ?? session.id,
    table_number: session.table_number,
    channel: 'dine-in',
    notes: notes ? String(notes).slice(0, 2000) : null,
    total_amount: total,
    created_at: createdAt,
    updated_at: createdAt,
  })

  for (const line of priced) {
    await db.create('order_items', newId(), { order_id: id, ...line })
  }

  // The staff phones hear about it after the order is safely stored, never before, and
  // never at the cost of the order: the guest's request has already succeeded here.
  // Awaited so the attempt and its counts land in this execution's own log, and wrapped
  // so a push failure can never fail an order that is already stored.
  try {
    await sendToShop(db, shop_id, newOrderPayload({ ...order, shop_id }))
  } catch {
    // The order stands; the alert is the part that failed.
  }

  return { order: { ...order, items: priced } }
}

async function orderByToken(db, { token }) {
  if (!token) throw new ApiError('token-required', 'No order token.')
  const rows = await db.list('orders', [{ method: 'equal', attribute: 'public_token', values: [String(token)] }])
  const order = rows[0]
  if (!order) throw new ApiError('not-found', 'No such order.')
  const items = await db.list('order_items', [{ method: 'equal', attribute: 'order_id', values: [order.$id ?? order.id] }])
  return {
    order: {
      ...order,
      id: order.$id ?? order.id,
      items: items.map((item) => ({ ...item, id: item.$id ?? item.id })),
    },
  }
}

/** What the board reads: the shop's live orders, newest first, each with its dishes. */
async function listOrdersShop(db, { shop_id, limit, user_id }) {
  await assertOrdersEnabled(db, String(shop_id ?? ''))
  if (!shop_id) throw new ApiError('shop-required', 'No shop.')
  // The board is staff-only. Without this a guest could read every order of a shop.
  await requireRole(db, shop_id, user_id, null)
  const orders = await db.list('orders', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [Math.min(Math.max(Number(limit) || 60, 1), 200)] },
  ])
  const withItems = []
  for (const order of orders) {
    const items = await db.list('order_items', [
      { method: 'equal', attribute: 'order_id', values: [order.$id ?? order.id] },
    ])
    withItems.push({
      ...order,
      id: order.$id ?? order.id,
      items: items.map((item) => ({ ...item, id: item.$id ?? item.id })),
    })
  }
  return { orders: withItems }
}

/** The cashier's decision on an online order, before the kitchen sees it.
 *  Approve sends it into the kitchen at its first step; cancel closes it with the
 *  reason the shop gave. Only while the order is still waiting, and only for the
 *  shop's owner or manager. */
async function reviewOrder(db, { p_order_id, p_approve, p_reason, order_id, approve, reason, user_id }) {
  const id = String(p_order_id ?? order_id ?? '')
  const order = id ? await db.get('orders', id) : null
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  await requireRole(db, order.shop_id, user_id, MANAGE_ROLES)
  const current = LEGACY_STATUS_ALIASES[order.status] ?? String(order.status)
  if (current !== 'new') throw new ApiError('already-reviewed', 'الطلب ده خرج من الانتظار خلاص.')
  const decision = p_approve ?? approve
  if (decision === false) {
    const updated = await db.update('orders', id, {
      status: 'cancelled',
      cancel_reason: (p_reason ?? reason) ? String(p_reason ?? reason).slice(0, 300) : null,
      updated_at: nowIso(),
    })
    return { order: updated }
  }
  const updated = await db.update('orders', id, { status: 'preparing', updated_at: nowIso() })
  return { order: updated }
}

/** Removes one order and its lines. Platform owner only: a shop cannot erase its own
 *  history from the board. */
async function adminDeleteOrder(db, { p_order_id, order_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const id = String(p_order_id ?? order_id ?? '')
  const order = id ? await db.get('orders', id) : null
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  const items = await db.list('order_items', [{ method: 'equal', attribute: 'order_id', values: [id] }, { method: 'limit', values: [200] }])
  for (const row of items) await db.remove('order_items', String(row.$id ?? row.id))
  await db.remove('orders', id)
  return id
}

/** Deletes exactly the completed orders the caller names, and nothing else.
 *
 *  Every id is checked again here - this shop, finished, older than the window - so a
 *  forged id for a live order deletes nothing. The shop's owner or manager, or the
 *  platform owner. */
async function deleteCompletedOrdersById(db, { p_shop_id, p_ids, p_months, user_id }) {
  const shopId = String(p_shop_id ?? '')
  if (!shopId) throw new ApiError('shop-required', 'مفيش محل.')
  const platformAdmin = await amIPlatformAdmin(db, { user_id })
  if (!platformAdmin?.platformAdmin) await requireRole(db, shopId, user_id, MANAGE_ROLES)
  const months = Math.max(0, Math.floor(num(p_months ?? 3)))
  const cutoff = new Date(Date.now() - months * 30 * 86400000).toISOString()
  const ids = Array.isArray(p_ids) ? p_ids.map((value) => String(value)).slice(0, 500) : []
  let removed = 0
  for (const id of ids) {
    const order = await db.get('orders', id)
    if (!order) continue
    if (String(order.shop_id) !== shopId) continue
    const status = LEGACY_STATUS_ALIASES[order.status] ?? String(order.status)
    if (!['completed', 'delivered', 'cancelled'].includes(status)) continue
    if (String(order.created_at ?? '') >= cutoff) continue
    const items = await db.list('order_items', [{ method: 'equal', attribute: 'order_id', values: [id] }, { method: 'limit', values: [200] }])
    for (const row of items) await db.remove('order_items', String(row.$id ?? row.id))
    await db.remove('orders', id)
    removed += 1
  }
  return removed
}

/** Status only ever moves forward: new → preparing → ready → done. */
async function advanceOrderStatus(db, { order_id, status, user_id, shop_id }) {
  // A caller still asking for the old name is served the same end state.
  const wanted = LEGACY_STATUS_ALIASES[status] ?? status
  if (!ORDER_STATUSES.includes(wanted)) throw new ApiError('bad-status', 'Unknown status.')
  const order = await db.get('orders', order_id)
  if (!order) throw new ApiError('not-found', 'No such order.')
  await requireRole(db, order.shop_id ?? shop_id, user_id, null)
  const current = ORDER_STATUSES.indexOf(LEGACY_STATUS_ALIASES[order.status] ?? order.status)
  const next = ORDER_STATUSES.indexOf(wanted)
  status = wanted
  if (next < current) throw new ApiError('status-backwards', 'An order cannot go back.')
  const updated = await db.update('orders', order_id, { status, updated_at: nowIso() })
  return { order: updated }
}

async function tableByToken(db, token) {
  if (!token) throw new ApiError('token-required', 'No table code.')
  const rows = await db.list('shop_tables', [{ method: 'equal', attribute: 'access_token', values: [String(token)] }])
  const table = rows[0]
  if (!table) throw new ApiError('table-unknown', 'This code is not a table of this shop.')
  return table
}

/** A scanned QR opens the table, or hands back the session already open on it.
 *  Only the scan may open one: the caller has to say so. A page reading an old
 *  confirmation must never put a table back on the owner's board. */
async function openTableSessionByToken(db, { token, open: mayOpen }) {
  const table = await tableByToken(db, token)
  // A visit exists to carry orders. On a plan without orders a scan opens nothing: the
  // guest keeps reading the menu, and the owner's board stays free of visits that can
  // never become an order.
  await assertOrdersEnabled(db, table.shop_id)
  // A table over the plan's line is locked: it takes no visit until the shop is back
  // inside its plan or the owner frees a slot.
  const lock = await planLock(db, table.shop_id)
  if (lock.lockedTables.includes(num(table.table_number))) {
    throw new ApiError('table-locked', 'الطاولة دي متوقفة لأن المحل فوق حد الطاولات في باقته.')
  }
  const openRows = await db.list('table_sessions', [
    { method: 'equal', attribute: 'shop_id', values: [table.shop_id] },
    { method: 'equal', attribute: 'table_number', values: [table.table_number] },
    { method: 'equal', attribute: 'status', values: ['open'] },
  ])
  if (openRows[0]) return { session: openRows[0], session_id: openRows[0].$id, table_number: table.table_number, shop_id: table.shop_id, resumed: true }
  if (mayOpen !== true && mayOpen !== 'true') {
    throw new ApiError('table-closed', `Table is closed:${table.table_number}`)
  }
  const session = await db.create('table_sessions', newId(), {
    shop_id: table.shop_id,
    table_number: table.table_number,
    status: 'open',
    opened_at: nowIso(),
  })
  return { session, session_id: session.$id, table_number: table.table_number, shop_id: table.shop_id, resumed: false }
}

async function tableSessionStatus(db, { session_id }) {
  const session = await db.get('table_sessions', session_id)
  if (!session) return { status: 'unknown' }
  return { status: session.status, table_number: session.table_number }
}

async function listTables(db, { shop_id, user_id, open_only }) {
  await requireRole(db, shop_id, user_id, null)
  const tables = await db.list('shop_tables', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderAsc', attribute: 'table_number' },
    { method: 'limit', values: [500] },
  ])
  const open = await db.list('table_sessions', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'status', values: ['open'] },
  ])
  const byNumber = new Map(open.map((session) => [session.table_number, session]))
  const lockedTables = (await planLock(db, shop_id)).lockedTables
  // The board wants a little more than "is it open": when the visit started, and what
  // is on the bill so far. Both are read per open session, which is a handful of rows.
  const tablesOut = []
  for (const table of tables) {
    const session = byNumber.get(table.table_number)
    // The board asks for the tables people are sitting at; the tables screen asks for all.
    if (open_only && !session) continue
    const sessionId = session ? (session.$id ?? session.id) : null
    let ordersCount = 0
    let ordersTotal = 0
    if (sessionId) {
      const rows = await db.list('orders', [
        { method: 'equal', attribute: 'table_session_id', values: [sessionId] },
      ])
      ordersCount = rows.length
      ordersTotal = rows.reduce((sum, row) => sum + num(row.total_amount), 0)
    }
    tablesOut.push({
      table_number: table.table_number,
      session_id: sessionId,
      opened_at: session?.opened_at ?? null,
      orders_count: ordersCount,
      orders_total: ordersTotal,
      open: Boolean(sessionId),
      locked: lockedTables.includes(num(table.table_number)),
    })
  }
  return { tables: tablesOut }
}

async function tableTokens(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const tables = await db.list('shop_tables', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderAsc', attribute: 'table_number' },
    { method: 'limit', values: [500] },
  ])
  return { tokens: tables.map((table) => ({ table_number: table.table_number, access_token: table.access_token })) }
}

/**
 * The owner sets how many tables the shop has. Growing adds tables with their own tokens.
 * Shrinking removes the highest numbers, but never a table someone is sitting at.
 */
async function setTableCount(db, { shop_id, count, confirm_delete, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const target = Math.max(0, Math.floor(num(count)))
  // The platform's ceiling: a shop grows its room under it, never past it.
  const ceiling = (await tableCeiling(db, shop_id)).ceiling
  if (target > ceiling) throw new ApiError('table_limit', 'table_limit:' + ceiling)
  const tables = await db.list('shop_tables', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderAsc', attribute: 'table_number' },
    { method: 'limit', values: [500] },
  ])
  const open = await db.list('table_sessions', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'status', values: ['open'] },
  ])
  const openNumbers = new Set(open.map((session) => num(session.table_number)))

  // The tables this save would remove: what the owner was shown, minus any with guests.
  const doomed = tables.filter((table) => num(table.table_number) > target && !openNumbers.has(num(table.table_number)))
  const confirmed = (Array.isArray(confirm_delete) ? confirm_delete : []).map((n) => num(n))
  if (doomed.length && !confirmed.length) {
    throw new ApiError('table_delete_unconfirmed', `table_delete_unconfirmed:${doomed.length}`)
  }
  for (const table of tables) {
    if (num(table.table_number) <= target) continue
    if (openNumbers.has(num(table.table_number))) continue
    await db.remove('shop_tables', table.$id ?? table.id)
  }
  const highest = tables.reduce((max, table) => Math.max(max, num(table.table_number)), 0)
  for (let number = Math.max(highest + 1, 1); number <= target; number += 1) {
    if (tables.some((table) => num(table.table_number) === number)) continue
    await db.create('shop_tables', newId(), { shop_id, table_number: number, access_token: newToken() })
  }
  return { count: target, removed: doomed.length }
}

async function closeTableSession(db, { session_id, shop_id, table_number, user_id }) {
  // The console closes a table by its number; the guest's page knows the session id.
  let id = session_id
  if (!id && shop_id && table_number != null) {
    const open = await db.list('table_sessions', [
      { method: 'equal', attribute: 'shop_id', values: [shop_id] },
      { method: 'equal', attribute: 'table_number', values: [Number(table_number)] },
      { method: 'equal', attribute: 'status', values: ['open'] },
    ])
    if (!open[0]) throw new ApiError('table-required', 'That table is not open.')
    id = open[0].$id ?? open[0].id
  }
  const session = await sessionById(db, id)
  await requireRole(db, session.shop_id, user_id, null)
  const updated = await db.update('table_sessions', id, { status: 'closed', closed_at: nowIso() })
  return { session: updated }
}

async function staffOpenTable(db, { shop_id, table_number, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  // The owner opening a table from the console is opening it for orders, so a plan
  // without orders opens nothing here either.
  await assertOrdersEnabled(db, String(shop_id ?? ''))
  const lock = await planLock(db, shop_id)
  if (lock.lockedTables.includes(Number(table_number))) {
    throw new ApiError('table-locked', 'الطاولة دي متوقفة لأن المحل فوق حد الطاولات في باقته.')
  }
  const open = await db.list('table_sessions', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'table_number', values: [Number(table_number)] },
    { method: 'equal', attribute: 'status', values: ['open'] },
  ])
  if (open[0]) return { session: open[0], resumed: true }
  const session = await db.create('table_sessions', newId(), {
    shop_id,
    table_number: Number(table_number),
    status: 'open',
    opened_at: nowIso(),
  })
  return { session, resumed: false }
}

async function isShopStaff(db, { shop_id, user_id }) {
  if (!user_id) return { role: null }
  const rows = await db.list('staff', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'user_id', values: [user_id] },
  ])
  return { role: rows[0]?.role ?? null }
}


/** The shops this login belongs to, with its role in each. Every console page asks this
 *  first, so it is answered from the staff table the order layer already keeps. */
async function myShops(db, { user_id }) {
  if (!user_id) throw new ApiError('unauthorized', 'Sign in first.')
  const rows = await db.list('staff', [{ method: 'equal', attribute: 'user_id', values: [user_id] }])
  const shops = []
  for (const row of rows) {
    const shop = await db.get('shops', row.shop_id)
    shops.push({
      shop_id: row.shop_id,
      name_ar: shop?.name_ar ?? row.shop_id,
      name_en: shop?.name_en ?? null,
      role: row.role,
    })
  }
  return { shops }
}

/** Platform administration is a separate platform-level table this shop does not use. */
/** The platform owner is the account carrying the platform-admin label. Read from the
 *  account itself, so the answer cannot drift from who actually holds it. */
async function amIPlatformAdmin(db, { user_id }) {
  if (!user_id) return { platformAdmin: false }
  const user = await db.userById(user_id)
  const labels = Array.isArray(user?.labels) ? user.labels : []
  return { platformAdmin: labels.includes('platformadmin') || labels.includes('platform-admin') }
}


/** Who works at this shop, with the email the owner knows them by. Owner and manager only. */
async function staffList(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const rows = await db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }])
  const lock = await planLock(db, shop_id)
  const members = []
  for (const row of rows) {
    const user = await db.userById(row.user_id)
    members.push({
      user_id: row.user_id,
      email: user?.email ?? null,
      role: row.role,
      member_since: row.created_at,
      locked: lock.lockedStaff.includes(String(row.user_id)),
    })
  }
  // The oldest accounts are the ones that stay, so they come first and the mark lands on
  // the rows the owner has to deal with.
  members.sort((a, b) => staffRank(a) - staffRank(b) || String(a.member_since ?? '').localeCompare(String(b.member_since ?? '')))
  return { staff: members, max_staff: lock.limits.max_staff }
}

/** Adds someone who already has an account on the platform; it never makes a login. */
async function staffAdd(db, { shop_id, email, role, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  if (!email) throw new ApiError('email-required', 'اكتب بريد الشخص.')
  if (!['owner', 'admin', 'barista'].includes(role)) throw new ApiError('bad-role', 'الدور مش معروف.')
  const found = await db.usersByEmail(String(email).trim())
  const user = found[0]
  if (!user) throw new ApiError('user-not-found', 'مفيش حساب بالبريد ده. لازم يعمل حساب الأول.')
  const existing = await db.list('staff', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'user_id', values: [user.$id] },
  ])
  if (existing[0]) throw new ApiError('already-staff', 'الشخص ده عضو في المحل بالفعل.')
  const pending = await db.list('staff_invites', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'email', values: [String(user.email ?? email).trim()] },
    { method: 'equal', attribute: 'status', values: ['pending'] },
    { method: 'limit', values: [1] },
  ])
  if (pending[0]) throw new ApiError('already-invited', 'فيه دعوة مستنية منه بالفعل.')
  const entitlements = await shopEntitlements(db, shop_id)
  if (entitlements.max_staff > 0) {
    const [current, waiting] = await Promise.all([
      db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }, { method: 'limit', values: [200] }]),
      db.list('staff_invites', [
        { method: 'equal', attribute: 'shop_id', values: [shop_id] },
        { method: 'equal', attribute: 'status', values: ['pending'] },
        { method: 'limit', values: [200] },
      ]),
    ])
    if (current.length + waiting.length >= entitlements.max_staff) {
      throw new ApiError('staff_limit', `staff_limit:${entitlements.max_staff}`)
    }
  }
  await db.create('staff_invites', newId(), {
    shop_id: String(shop_id),
    email: String(user.email ?? email).trim(),
    role: String(role),
    token: newId(),
    status: 'pending',
    invited_by: String(user_id),
    created_at: nowIso(),
    accepted_at: null,
    user_id: String(user.$id),
  })
  return { invited: user.$id, email: String(user.email ?? email), role, status: 'pending' }
}

async function staffInvites(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const rows = await db.list('staff_invites', [
    { method: 'equal', attribute: 'shop_id', values: [String(shop_id)] },
    { method: 'equal', attribute: 'status', values: ['pending'] },
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [100] },
  ])
  return rows.map((row) => ({
    id: String(row.$id ?? row.id), email: String(row.email ?? ''), role: String(row.role ?? ''),
    created_at: String(row.created_at ?? ''),
  }))
}

async function staffCancelInvite(db, { shop_id, invite_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('staff_invites', String(invite_id ?? ''))
  if (!row || String(row.shop_id) !== String(shop_id) || String(row.status) !== 'pending') {
    throw new ApiError('not-found', 'الدعوة مش موجودة.')
  }
  await db.update('staff_invites', String(row.$id ?? row.id), { status: 'canceled' })
  return { canceled: String(invite_id) }
}

async function myStaffInvites(db, { user_id }) {
  if (!user_id) throw new ApiError('unauthorized', 'سجّل دخول الأول.')
  const me = await db.userById(user_id)
  const email = String(me?.email ?? '').trim().toLowerCase()
  if (!email) return { invites: [] }
  const rows = await db.list('staff_invites', [
    { method: 'equal', attribute: 'status', values: ['pending'] },
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [50] },
  ])
  const mine = rows.filter((row) => String(row.email ?? '').trim().toLowerCase() === email)
  const shops = await db.list('shops', [{ method: 'limit', values: [500] }])
  const nameOf = new Map(shops.map((shop) => [String(shop.$id ?? shop.id), String(shop.name_ar ?? '')]))
  return {
    invites: mine.map((row) => ({
      id: String(row.$id ?? row.id), shop_id: String(row.shop_id ?? ''),
      shop_name: nameOf.get(String(row.shop_id ?? '')) ?? '', role: String(row.role ?? ''),
      created_at: String(row.created_at ?? ''),
    })),
  }
}

async function staffAcceptInvite(db, { invite_id, user_id }) {
  if (!user_id) throw new ApiError('unauthorized', 'سجّل دخول الأول.')
  const row = await db.get('staff_invites', String(invite_id ?? ''))
  if (!row || String(row.status) !== 'pending') throw new ApiError('not-found', 'الدعوة مش موجودة أو اتقفلت.')
  const me = await db.userById(user_id)
  const email = String(me?.email ?? '').trim().toLowerCase()
  if (!email || email !== String(row.email ?? '').trim().toLowerCase()) {
    throw new ApiError('forbidden', 'الدعوة دي مش على حسابك.')
  }
  const shopId = String(row.shop_id)
  const entitlements = await shopEntitlements(db, shopId)
  if (entitlements.max_staff > 0) {
    const current = await db.list('staff', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'limit', values: [200] },
    ])
    if (current.length >= entitlements.max_staff) throw new ApiError('staff_limit', `staff_limit:${entitlements.max_staff}`)
  }
  const already = await db.list('staff', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'equal', attribute: 'user_id', values: [user_id] },
  ])
  if (!already[0]) {
    await db.create('staff', `staff_${shopId}_${user_id}`.slice(0, 36), {
      shop_id: shopId, user_id, role: String(row.role ?? 'barista'), created_at: nowIso(),
    })
  }
  await db.update('staff_invites', String(row.$id ?? row.id), { status: 'accepted', accepted_at: nowIso(), user_id })
  return { accepted: String(invite_id), shop_id: shopId, role: String(row.role ?? '') }
}

async function staffDeclineInvite(db, { invite_id, user_id }) {
  if (!user_id) throw new ApiError('unauthorized', 'سجّل دخول الأول.')
  const row = await db.get('staff_invites', String(invite_id ?? ''))
  if (!row || String(row.status) !== 'pending') throw new ApiError('not-found', 'الدعوة مش موجودة أو اتقفلت.')
  const me = await db.userById(user_id)
  if (String(me?.email ?? '').trim().toLowerCase() !== String(row.email ?? '').trim().toLowerCase()) {
    throw new ApiError('forbidden', 'الدعوة دي مش على حسابك.')
  }
  await db.update('staff_invites', String(row.$id ?? row.id), { status: 'declined', accepted_at: nowIso() })
  return { declined: String(invite_id) }
}

async function staffSetRole(db, { shop_id, target_user_id, user_id, role }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  if (!['owner', 'admin', 'barista'].includes(role)) throw new ApiError('bad-role', 'Unknown role.')
  const rows = await db.list('staff', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'user_id', values: [target_user_id] },
  ])
  if (!rows[0]) throw new ApiError('not-staff', 'Not a member of this shop.')
  if (String(rows[0].role) === 'owner' && String(role) !== 'owner') {
    const owners = await db.list('staff', [
      { method: 'equal', attribute: 'shop_id', values: [shop_id] },
      { method: 'equal', attribute: 'role', values: ['owner'] },
    ])
    if (owners.length <= 1) throw new ApiError('last-owner', 'ده صاحب المحل الوحيد. عيّن صاحب تاني الأول قبل ما تغيّر دوره.')
  }
  await db.update('staff', rows[0].$id ?? rows[0].id, { role })
  return { updated: target_user_id, role }
}

async function staffRemove(db, { shop_id, target_user_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  if (target_user_id === user_id) throw new ApiError('self-remove', 'You cannot remove yourself.')
  const rows = await db.list('staff', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'user_id', values: [target_user_id] },
  ])
  if (!rows[0]) throw new ApiError('not-staff', 'Not a member of this shop.')
  // A shop with no owner can never be recovered from inside the console, so the last
  // owner stays until another owner exists.
  if (rows[0].role === 'owner') {
    const owners = await db.list('staff', [
      { method: 'equal', attribute: 'shop_id', values: [shop_id] },
      { method: 'equal', attribute: 'role', values: ['owner'] },
    ])
    if (owners.length <= 1) throw new ApiError('last-owner', 'This is the shop\'s only owner.')
  }
  await db.remove('staff', rows[0].$id ?? rows[0].id)
  return { removed: target_user_id }
}

/** Every order of one trading day, newest first, with its dishes. The overview and the
 *  day report both read this, so the numbers come from the same rows the board shows. */
async function listOrdersForDay(db, { shop_id, from, to, user_id }) {
  await assertOrdersEnabled(db, String(shop_id ?? ''))
  await requireRole(db, shop_id, user_id, null)
  const orders = await db.list('orders', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'greaterThanEqual', attribute: 'created_at', values: [from] },
    { method: 'lessThan', attribute: 'created_at', values: [to] },
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [200] },
  ])
  const out = []
  for (const order of orders) {
    const items = await db.list('order_items', [{ method: 'equal', attribute: 'order_id', values: [order.$id ?? order.id] }])
    out.push({
      ...order,
      id: order.$id ?? order.id,
      items: items.map((item) => ({ ...item, id: item.$id ?? item.id })),
    })
  }
  return { orders: out }
}


/** One row per device: the endpoint is the key, so a rotated endpoint is a new row. */
async function savePushSubscription(db, { endpoint, p256dh, auth, shop_id, user_agent, user_id }) {
  if (!user_id) throw new ApiError('sign-in-required', 'Sign in first.')
  await requireRole(db, shop_id, user_id, null)
  if (!endpoint || !p256dh || !auth) throw new ApiError('subscription-incomplete', 'The device sent no keys.')
  const rowId = String(endpoint).slice(-36).replace(/[^A-Za-z0-9._-]/g, '_')
  const data = {
    endpoint: String(endpoint),
    p256dh: String(p256dh),
    auth: String(auth),
    shop_id,
    user_id,
    user_agent: user_agent ? String(user_agent).slice(0, 120) : null,
    last_seen: nowIso(),
    dead_at: null,
  }
  const updated = await db.update('push_subscriptions', rowId, data)
  if (!updated) await db.create('push_subscriptions', rowId, data)
  return { saved: true, id: rowId }
}

async function findPushSubscription(db, { endpoint, user_id }) {
  if (!user_id) throw new ApiError('sign-in-required', 'Sign in first.')
  const rows = await db.list('push_subscriptions', [{ method: 'equal', attribute: 'endpoint', values: [String(endpoint)] }])
  const row = rows[0]
  if (!row) return { subscription: null }
  return { subscription: { id: row.$id ?? row.id, endpoint: row.endpoint, dead_at: row.dead_at ?? null } }
}

async function touchPushSubscription(db, { id, endpoint, user_id }) {
  if (!user_id) throw new ApiError('sign-in-required', 'Sign in first.')
  if (id) {
    await db.update('push_subscriptions', String(id), { last_seen: nowIso() })
    return { touched: true }
  }
  const rows = await db.list('push_subscriptions', [{ method: 'equal', attribute: 'endpoint', values: [String(endpoint)] }])
  const row = rows[0]
  if (row) await db.update('push_subscriptions', row.$id ?? row.id, { last_seen: nowIso() })
  return { touched: Boolean(row) }
}

async function removePushSubscription(db, { endpoint, user_id }) {
  if (!user_id) throw new ApiError('sign-in-required', 'Sign in first.')
  const rows = await db.list('push_subscriptions', [
    { method: 'equal', attribute: 'endpoint', values: [String(endpoint)] },
    { method: 'equal', attribute: 'user_id', values: [user_id] },
  ])
  for (const row of rows) await db.remove('push_subscriptions', row.$id ?? row.id)
  return { removed: rows.length }
}

/** Proves the whole path on one phone: the same sender the order uses, one device set. */
async function pushSelfTest(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  return await sendToShop(db, shop_id, {
    title: 'تنبيه تجريبي',
    body: 'الإشعارات شغالة على الجهاز ده',
    url: `/s/${shop_id}/barista`,
    tag: 'push-self-test',
  })
}

async function pushStatus(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  const rows = await db.list('push_subscriptions', [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }])
  return { configured: pushConfigured(), devices: rows.filter((row) => !row.dead_at).length }
}


/** The archive: the shop's whole history, paged, with the filters the screen offers.
 *  `settled` is the screen's own word for the finished set, not a stored status. */
async function listOrdersArchive(db, { shop_id, from, to, status, channel, search, limit, offset, user_id }) {
  await assertOrdersEnabled(db, String(shop_id ?? ''))
  await requireRole(db, shop_id, user_id, null)
  const filters = [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }]
  if (from) filters.push({ method: 'greaterThanEqual', attribute: 'created_at', values: [String(from)] })
  if (to) filters.push({ method: 'lessThan', attribute: 'created_at', values: [String(to)] })
  if (status === 'settled') filters.push({ method: 'equal', attribute: 'status', values: ['completed'] })
  else if (status) filters.push({ method: 'equal', attribute: 'status', values: [String(status)] })
  if (channel) filters.push({ method: 'equal', attribute: 'channel', values: [String(channel)] })

  const size = Math.min(200, Math.max(1, Math.floor(num(limit) || 50)))
  const skip = Math.max(0, Math.floor(num(offset) || 0))
  const total = await db.count('orders', filters)
  let rows = await db.list('orders', [
    ...filters,
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [size] },
    { method: 'offset', values: [skip] },
  ])
  const needle = search ? String(search).trim().toLowerCase() : ''
  if (needle) {
    rows = rows.filter((row) => String(row.display_code ?? '').toLowerCase().includes(needle)
      || String(row.customer_phone ?? '').includes(needle))
  }
  return {
    total,
    rows: rows.map((row) => ({
      id: row.$id ?? row.id,
      display_code: row.display_code ?? '',
      created_at: row.created_at,
      channel: row.channel ?? null,
      table_number: row.table_number ?? null,
      customer_name: row.customer_name ?? null,
      customer_phone: row.customer_phone ?? null,
      total_amount: num(row.total_amount),
      status: row.status,
      handled_by: null,
    })),
  }
}


/** The menu screen's own catalogue: one row per product and size, with today's price.
 *  Same shape the console already parses, assembled from items, categories and the
 *  newest price row of each item. */
async function getMenuCatalogAdmin(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  const lock = await planLock(db, shop_id)
  const [items, categories, prices] = await Promise.all([
    db.list('items', [
      { method: 'equal', attribute: 'shop_id', values: [shop_id] },
      { method: 'orderAsc', attribute: 'sort' },
      { method: 'limit', values: [500] },
    ]),
    db.list('categories', [
      { method: 'equal', attribute: 'shop_id', values: [shop_id] },
      { method: 'limit', values: [200] },
    ]),
    db.list('prices', [
      { method: 'equal', attribute: 'shop_id', values: [shop_id] },
      { method: 'orderDesc', attribute: 'date' },
      { method: 'limit', values: [2000] },
    ]),
  ])

  // The console shows the same price the menu shows: the newest row dated on or before
  // the shop's own day, so a row written early for tomorrow does not appear today.
  const today = tradingDate()
  const latest = new Map()
  for (const price of prices) {
    const key = String(price.item_id ?? '')
    if (!key || String(price.date ?? '') > today) continue
    if (!latest.has(key)) latest.set(key, price)
  }

  const rows = []
  items.forEach((item, index) => {
    const id = String(item.$id ?? item.id)
    const price = latest.get(id)
    const category = categories.find((row) => String(row.$id ?? row.id) === String(item.category_id))
    const unit = String(item.unit ?? 'كيلو')
    const halfLabel = unit === 'طبق' ? null : 'نصف كيلو'
    const base = {
      product_id: id,
      product_name: String(item.name_ar ?? ''),
      product_name_en: item.name_en ?? null,
      ingredients: item.notes_ar ?? null,
      ingredients_en: null,
      category_id: String(item.category_id ?? ''),
      category_name: String(category?.name_ar ?? ''),
      category_name_en: category?.name_en ?? null,
      subcategory_id: null,
      subcategory_name: null,
      subcategory_name_en: null,
      product_sort_order: num(item.sort ?? index),
      image_url: item.image_url ?? null,
      is_active: price ? price.available !== false : false,
      product_is_active: item.active !== false,
      seasonal_price: false,
      en_reviewed: false,
      locked: lock.lockedProducts.includes(id),
    }
    rows.push({ ...base, size: unit, unit_price: price ? num(price.price) : 0, size_sort_order: 0 })
    if (halfLabel && price && price.half_price != null) {
      rows.push({ ...base, size: halfLabel, unit_price: num(price.half_price), size_sort_order: 1 })
    }
  })
  return rows
}


/* ---- the menu's write side -------------------------------------------------
   The console edits this shop's own tables: items, prices and categories. Every
   operation checks that the caller manages the shop before it writes, and every
   price it writes is dated today, so the shop's history is never rewritten. */

function tradingDate(instant = new Date()) {
  // Cairo is the shop's trading zone; en-CA gives YYYY-MM-DD directly. The menu, the
  // printed sheet, the price editor and this function all use this one day.
  return instant.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
}

function priceRowId(itemId, date) {
  return `${String(itemId).replace(/[^A-Za-z0-9._-]/g, '_')}_${String(date).replace(/-/g, '')}`
}

function isHalfSize(size) {
  return /نص|half/i.test(String(size))
}

/** The price that applies on a trading date: the newest row dated on or before it.
 *  A row dated later (tomorrow's price, written early) never applies. */
async function latestPrice(db, shopId, itemId, date = tradingDate()) {
  const rows = await db.list('prices', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'equal', attribute: 'item_id', values: [String(itemId)] },
    { method: 'lessThanEqual', attribute: 'date', values: [date] },
    { method: 'orderDesc', attribute: 'date' },
    { method: 'limit', values: [1] },
  ])
  return rows[0] ?? null
}

/** One catalogue row in the shape the console parses. */
async function catalogRow(db, shopId, item, size) {
  const price = await latestPrice(db, shopId, item.$id ?? item.id)
  const categories = await db.list('categories', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }])
  const category = categories.find((row) => String(row.$id ?? row.id) === String(item.category_id))
  const unit = String(item.unit ?? 'كيلو')
  const half = isHalfSize(size)
  return {
    product_id: String(item.$id ?? item.id),
    product_name: String(item.name_ar ?? ''),
    product_name_en: item.name_en ?? null,
    ingredients: item.notes_ar ?? null,
    ingredients_en: null,
    category_id: String(item.category_id ?? ''),
    category_name: String(category?.name_ar ?? ''),
    category_name_en: category?.name_en ?? null,
    subcategory_id: null,
    subcategory_name: null,
    subcategory_name_en: null,
    product_sort_order: num(item.sort),
    // the dish's own photo, when the owner added one from the console; null keeps the
    // card's branded tile
    image_url: item.image_url ?? null,
    size: half ? 'نصف كيلو' : unit,
    unit_price: price ? num(half ? price.half_price ?? num(price.price) / 2 : price.price) : 0,
    size_sort_order: half ? 1 : 0,
    is_active: price ? price.available !== false : false,
    product_is_active: item.active !== false,
    seasonal_price: item.seasonal_price === true,
    en_reviewed: false,
  }
}

async function updateCatalogPrice(db, { product_id, size, unit_price, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const price = num(unit_price)
  if (!(price > 0)) throw new ApiError('bad-price', 'Enter a price above zero.')
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const date = tradingDate()
  const id = priceRowId(product_id, date)
  const half = isHalfSize(size)
  const existing = await priceRowFor(db, shop_id, product_id, date)
  if (existing) {
    await db.update('prices', existing.$id, half ? { half_price: price, available: true } : { price, available: true })
  } else {
    await db.create('prices', id, {
      shop_id,
      item_id: String(product_id),
      date,
      price,
      half_price: half ? price : null,
      available: true,
    })
  }
  return await catalogRow(db, shop_id, item, size)
}

/** A shop's price row can be seeded as `pr_<item>` or written as `<item>_<date>`.
 *  Always update the row that already covers that item and date; creating a second
 *  one would leave the menu reading whichever row Appwrite happened to return. */
async function priceRowFor(db, shopId, itemId, date, cache = null) {
  const rows = cache ?? await db.list('prices', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'equal', attribute: 'date', values: [date] },
    { method: 'limit', values: [2000] },
  ])
  return rows.find((row) => String(row.item_id) === String(itemId)) ?? null
}

/** The shop's own identity: the name, phones and addresses a customer sees, and the
 *  cover photo on the menu. Only an owner or manager of this shop can read or write it. */
/** Platform-owner reads. The label on the account is the whole authority check. */
async function requirePlatformAdmin(db, userId) {
  if (!userId) throw new ApiError('unauthorized', 'Sign in first.')
  const user = await db.userById(userId)
  const labels = Array.isArray(user?.labels) ? user.labels : []
  if (!labels.includes('platformadmin') && !labels.includes('platform-admin')) {
    throw new ApiError('forbidden', 'Platform owner only.')
  }
  return user
}

function cairoDayStart(offsetDays = 0) {
  // The trading day is the shop's, not the server's: 6am to 6am in Cairo.
  const now = new Date()
  const cairo = new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Cairo' }))
  cairo.setHours(6, 0, 0, 0)
  cairo.setDate(cairo.getDate() + offsetDays)
  // The value above is Cairo wall clock read as UTC; shift it back to a real instant.
  const offset = now.getTime() - new Date(now.toLocaleString('en-US', { timeZone: 'Africa/Cairo' })).getTime()
  return new Date(cairo.getTime() + offset).toISOString()
}

/* ---- subscriptions ---------------------------------------------------------
   The platform owner's board: where every shop stands, what is waiting on a decision,
   what was decided, and the plans with their prices. Nothing here is estimated: a shop
   with no subscription row is shown as having none, not as active. */

function isoNow() { return new Date().toISOString() }
function dayOnly(value) { return value ? String(value).slice(0, 10) : null }

/** The platform's own numbers: shops, staff, catalogue size and what the orders did.
 *  Counted from the tables themselves, so a figure is never estimated. */
/** May this shop take an order today? Its plan says so, and a shop with no plan at all
 *  keeps selling: a missing row is not a downgrade. Read on every request, never cached,
 *  so moving a shop to another plan takes effect on the next click with no deploy. */
async function shopOrdersEnabled(db, shopId) {
  const id = String(shopId ?? '')
  if (!id) return false
  const sub = await db.get('shop_subscriptions', id)
  const code = sub?.plan_code ? String(sub.plan_code) : ''
  if (!code) return true
  const plan = await db.get('subscription_plans', code)
  if (!plan) return true
  return planEntitlements(plan).orders
}

/** The numbers and switches a shop's plan allows right now. */
async function planLimits(db, shopId) {
  const sub = await db.get('shop_subscriptions', String(shopId ?? ''))
  const plan = sub?.plan_code ? await db.get('subscription_plans', String(sub.plan_code)) : null
  if (!plan) return { orders: true, overview: true, max_tables: 0, max_staff: 0, max_products: 0 }
  return planEntitlements(plan)
}

function staffRank(row) {
  // The owner is never the one locked out of his own shop.
  const role = String(row?.role ?? '')
  return role === 'owner' ? 0 : role === 'admin' ? 1 : 2
}

function byCreatedThenSort(a, b) {
  const left = String(a?.created_at ?? a?.$createdAt ?? '')
  const right = String(b?.created_at ?? b?.$createdAt ?? '')
  if (left !== right) return left.localeCompare(right)
  return num(a?.sort) - num(b?.sort)
}

/**
 * What a plan's limits lock, worked out from the rows themselves rather than stored on
 * them: the first N by their own order stay live and everything after is locked. That is
 * what makes a downgrade bite at once, and what makes freeing a slot unlock the next row
 * without a second write. Nothing is deleted: a downgrade is not a data loss.
 */
async function planLock(db, shopId) {
  const limits = await planLimits(db, shopId)
  const id = String(shopId ?? '')
  const [tableRows, staffRows, itemRows] = await Promise.all([
    db.list('shop_tables', [{ method: 'equal', attribute: 'shop_id', values: [id] }, { method: 'limit', values: [500] }]),
    db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [id] }, { method: 'limit', values: [500] }]),
    db.list('items', [{ method: 'equal', attribute: 'shop_id', values: [id] }, { method: 'limit', values: [2000] }]),
  ])
  const tables = [...tableRows].sort((a, b) => num(a.table_number) - num(b.table_number))
  const lockedTables = limits.max_tables > 0 ? tables.slice(limits.max_tables).map((row) => num(row.table_number)) : []
  const staff = [...staffRows].sort((a, b) => staffRank(a) - staffRank(b) || byCreatedThenSort(a, b))
  const lockedStaff = limits.max_staff > 0 ? staff.slice(limits.max_staff).map((row) => String(row.user_id)) : []
  const items = [...itemRows].sort(byCreatedThenSort)
  const lockedProducts = limits.max_products > 0 ? items.slice(limits.max_products).map((row) => String(row.$id ?? row.id)) : []
  return { limits, lockedTables, lockedStaff, lockedProducts }
}

/** Only the staff half, for the check that runs on every staff operation. */
async function lockedStaffIds(db, shopId) {
  const limits = await planLimits(db, shopId)
  if (!(limits.max_staff > 0)) return []
  const rows = await db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [String(shopId ?? '')] }, { method: 'limit', values: [500] }])
  const ordered = [...rows].sort((a, b) => staffRank(a) - staffRank(b) || byCreatedThenSort(a, b))
  return ordered.slice(limits.max_staff).map((row) => String(row.user_id))
}

/* ---- what a plan is worth ---------------------------------------------------
   A plan is not a price with a switch next to it: it carries the features and the
   numbers the shop gets, as data on the plan row, so the platform owner changes a
   plan from the console and every route follows on the next request. A plan with no
   entitlements column keeps the behaviour the platform already had, which is why
   nothing broke when this arrived. */

const ENTITLEMENT_DEFAULTS = {
  // menu-only: a window with a small room, one person behind it, and 70 dishes
  menu: { orders: false, overview: false, max_tables: 5, max_staff: 1, max_products: 70 },
  // a paid order plan: what those plans already did, unchanged and uncapped
  paid: { orders: true, overview: true, max_tables: 0, max_staff: 0, max_products: 0 },
}

function planEntitlements(plan) {
  const code = String(plan?.code ?? '')
  const base = code === 'menu' ? ENTITLEMENT_DEFAULTS.menu : ENTITLEMENT_DEFAULTS.paid
  let stored = null
  if (plan?.entitlements) {
    try { stored = JSON.parse(String(plan.entitlements)) } catch { stored = null }
  }
  const merged = { ...base, ...(stored && typeof stored === 'object' ? stored : {}) }
  merged.orders = plan?.orders_enabled !== false && merged.orders !== false
  // The overview counts orders. A plan that sells none has nothing to put on it, so the
  // switch cannot be on without them: the rule lives here, not in the console's checkbox.
  merged.overview = merged.overview !== false && merged.orders
  merged.max_tables = Math.max(0, Math.round(num(merged.max_tables ?? 0)))
  merged.max_staff = Math.max(0, Math.round(num(merged.max_staff ?? 0)))
  merged.max_products = Math.max(0, Math.round(num(merged.max_products ?? 0)))
  return merged
}

/** What this shop is entitled to today. A shop with no plan row keeps everything:
 *  a missing subscription is not a downgrade. */
/** How long a paid plan keeps working after its due day. The plan carries the number;
 *  a row without one gets a day, which is the rule the owner set. What happens after the
 *  grace is a decision he has not made yet, so nothing here changes it. */
function graceWindow(sub, plan) {
  const grace = Math.max(0, Math.round(num(plan?.grace_days ?? sub?.grace_days ?? 1)))
  const dueOn = dayOnly(sub?.due_on)
  if (!dueOn) return { grace_days: grace, due_on: null, grace_ends_on: null, in_grace: false, past_grace: false }
  const ends = new Date(`${dueOn}T00:00:00Z`)
  ends.setUTCDate(ends.getUTCDate() + grace)
  const endsOn = ends.toISOString().slice(0, 10)
  const today = tradingDate()
  return {
    grace_days: grace, due_on: dueOn, grace_ends_on: endsOn,
    in_grace: today > dueOn && today <= endsOn,
    past_grace: today > endsOn,
  }
}

/** Where a shop stands with its plan today.
 *
 *  active  - paid and running, or no subscription row at all (a missing row is not a
 *            downgrade: the platform never punishes a shop for not being billed yet).
 *  grace   - expired or suspended, still inside the grace the plan carries.
 *  past_due - the grace is over: the shop is not shown to customers any more.
 *
 *  The grace starts on the later of the due day and the day the status changed, so a
 *  suspension gets its own window instead of inheriting an old due date. */
async function shopServingState(db, shopId) {
  const id = String(shopId ?? '')
  const sub = id ? await db.get('shop_subscriptions', id) : null
  if (!sub) return { state: 'active', sub: null, plan: null, grace: null }
  const plan = sub.plan_code ? await db.get('subscription_plans', String(sub.plan_code)) : null
  const status = String(sub.status ?? 'active')
  if (status !== 'expired' && status !== 'suspended') return { state: 'active', sub, plan, grace: graceWindow(sub, plan) }
  const grace = graceWindow(sub, plan)
  const starts = [dayOnly(sub.due_on), dayOnly(sub.changed_at)].filter(Boolean).sort()
  const start = starts.length ? starts[starts.length - 1] : null
  if (!start) return { state: 'past_due', sub, plan, grace }
  const ends = new Date(`${start}T00:00:00Z`)
  ends.setUTCDate(ends.getUTCDate() + grace.grace_days)
  const endsOn = ends.toISOString().slice(0, 10)
  const today = tradingDate()
  const state = today > endsOn ? 'past_due' : 'grace'
  return { state, sub, plan, grace: { ...grace, grace_starts_on: start, grace_ends_on: endsOn } }
}

const SHOP_UNAVAILABLE_MESSAGE = 'المحل مش متاح دلوقتي. صاحبه محتاج يجدّد الاشتراك عشان المنيو ترجع.'

/** The customer-facing gate: past the grace, nothing of the shop is served. */
async function assertShopServing(db, shopId) {
  const state = await shopServingState(db, shopId)
  if (state.state === 'past_due') throw new ApiError('shop-unavailable', SHOP_UNAVAILABLE_MESSAGE)
  return state
}

async function shopEntitlements(db, shopId) {
  const sub = await db.get('shop_subscriptions', String(shopId ?? ''))
  const code = sub?.plan_code ? String(sub.plan_code) : ''
  if (!code) return { ...ENTITLEMENT_DEFAULTS.paid, plan_code: null, plan_name_ar: null, ...graceWindow(sub, null) }
  const plan = await db.get('subscription_plans', code)
  if (!plan) return { ...ENTITLEMENT_DEFAULTS.paid, plan_code: code, plan_name_ar: null, ...graceWindow(sub, null) }
  return { ...planEntitlements(plan), plan_code: code, plan_name_ar: String(plan.name_ar ?? ''), ...graceWindow(sub, plan) }
}

async function shopEntitlementsView(db, { shop_id, p_shop_id, user_id }) {
  const id = String(shop_id ?? p_shop_id ?? '')
  await requireRole(db, id, user_id, null)
  const entitlements = await shopEntitlements(db, id)
  const [staff, tables, products] = await Promise.all([
    db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [id] }, { method: 'limit', values: [200] }]),
    db.list('shop_tables', [{ method: 'equal', attribute: 'shop_id', values: [id] }, { method: 'limit', values: [500] }]),
    db.list('items', [{ method: 'equal', attribute: 'shop_id', values: [id] }, { method: 'limit', values: [2000] }]),
  ])
  return {
    ...entitlements,
    used_staff: staff.length,
    used_tables: tables.length,
    used_products: products.length,
  }
}

const OVERVIEW_OFF_MESSAGE = 'باقتك الحالية مفيهاش النظرة العامة على أرقام المحل. لو محتاجها، اترقّى لباقة فيها النظرة العامة.'

const ORDERS_OFF_MESSAGE = 'المحل ده منيو للعرض بس، والطلبات مش متاحة فيه دلوقتي.'

async function assertOrdersEnabled(db, shopId) {
  if (await shopOrdersEnabled(db, shopId)) return
  throw new ApiError('orders-off', ORDERS_OFF_MESSAGE)
}

/* ---- plans and payments ----------------------------------------------------
   The plans the platform sells and the payments waiting on a decision. A confirmation
   moves the shop to active and starts the period on the day it was paid. */

async function platformPlans(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const rows = await db.list('subscription_plans', [{ method: 'orderAsc', attribute: 'sort_order' }, { method: 'limit', values: [100] }])
  return rows.map((row) => ({
    code: String(row.code ?? ''), name_ar: String(row.name_ar ?? ''), name_en: row.name_en ?? null,
    months: num(row.months), price_egp: num(row.price_egp), list_price_egp: row.list_price_egp ?? null,
    offer_note_ar: row.offer_note_ar ?? null,
    features_ar: Array.isArray(row.features_ar) ? row.features_ar : null,
    is_active: row.is_active !== false, sort_order: num(row.sort_order ?? 0),
    // A menu-only plan sells nothing: the menu is a window, and the server refuses orders.
    orders_enabled: row.orders_enabled !== false,
    entitlements: planEntitlements(row),
    grace_days: Math.max(0, Math.round(num(row.grace_days ?? 1))),
  }))
}

async function saveSubscriptionPlan(db, { code, name_ar, months, price_egp, list_price_egp, offer_note_ar, features_ar, is_active, sort_order, orders_enabled, entitlements, grace_days, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const key = String(code ?? '').trim()
  if (!key) throw new ApiError('plan-code-required', 'الباقة محتاجة كود.')
  const data = {
    code: key,
    name_ar: String(name_ar ?? '').trim(),
    months: Math.max(1, Math.floor(num(months ?? 1))),
    price_egp: Math.round(num(price_egp) * 100) / 100,
    list_price_egp: list_price_egp == null ? null : Math.round(num(list_price_egp) * 100) / 100,
    offer_note_ar: offer_note_ar ? String(offer_note_ar) : null,
    features_ar: Array.isArray(features_ar) ? features_ar.map(String) : null,
    is_active: is_active === undefined ? true : Boolean(is_active),
    sort_order: Math.floor(num(sort_order ?? 0)),
    orders_enabled: orders_enabled === undefined ? true : orders_enabled !== false,
    grace_days: grace_days === undefined || grace_days === null ? 1 : Math.max(0, Math.round(num(grace_days))),
    entitlements: entitlements && typeof entitlements === 'object'
      ? JSON.stringify({
        orders: entitlements.orders !== false,
        // The overview needs orders to count, so it is stored off when orders are off.
        overview: entitlements.overview !== false && entitlements.orders !== false,
        max_tables: Math.max(0, Math.round(num(entitlements.max_tables ?? 0))),
        max_staff: Math.max(0, Math.round(num(entitlements.max_staff ?? 0))),
        max_products: Math.max(0, Math.round(num(entitlements.max_products ?? 0))),
      })
      : null,
  }
  const existing = await db.get('subscription_plans', key)
  // A field the caller did not send is not a request to clear it: an older screen, a
  // partial save or a retry must never turn a plan's orders on or wipe its numbers.
  if (existing) {
    if (orders_enabled === undefined) data.orders_enabled = existing.orders_enabled !== false
    if (entitlements === undefined || entitlements === null) data.entitlements = existing.entitlements ?? null
    if (grace_days === undefined || grace_days === null) data.grace_days = existing.grace_days ?? 1
  }
  if (existing) await db.update('subscription_plans', key, data)
  else await db.create('subscription_plans', key, data)
  return platformPlans(db, { user_id })
}

async function platformPendingPayments(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const [payments, shops, plans] = await Promise.all([
    db.list('subscription_payments', [{ method: 'orderAsc', attribute: 'requested_at' }, { method: 'limit', values: [500] }]),
    db.list('shops', [{ method: 'limit', values: [500] }]),
    db.list('subscription_plans', [{ method: 'limit', values: [100] }]),
  ])
  const planByCode = new Map(plans.map((row) => [String(row.code), row]))
  return payments.filter((row) => String(row.status) === 'pending').map((row) => {
    const shop = shops.find((s) => String(s.$id ?? s.id) === String(row.shop_id))
    const plan = planByCode.get(String(row.plan_code ?? ''))
    return {
      payment_id: num(row.payment_id), shop_id: String(row.shop_id), shop_name: String(shop?.name_ar ?? ''),
      plan_code: row.plan_code ?? null, plan_name_ar: plan?.name_ar ?? null, amount_egp: row.amount_egp ?? null,
      months: row.months ?? null, kind: row.kind ?? null, method: row.method ?? null, reference: row.reference ?? null,
      note: row.note ?? null, proof_path: row.proof_path ?? null, requested_by_email: row.requested_by_email ?? null,
      previous_plan_code: row.previous_plan_code ?? null, carried_days: num(row.carried_days ?? 0),
      period_start: dayOnly(row.period_start), period_end: dayOnly(row.period_end),
      requested_at: String(row.requested_at ?? ''),
    }
  })
}

/** A confirmed payment: the shop is active, the period starts on the paid day. */
async function platformConfirmPayment(db, { payment_id, paid_on, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const rows = await db.list('subscription_payments', [{ method: 'equal', attribute: 'payment_id', values: [num(payment_id)] }, { method: 'limit', values: [1] }])
  const payment = rows[0]
  if (!payment) throw new ApiError('payment-not-found', 'الدفعة مش موجودة.')
  const shopId = String(payment.shop_id)
  const paidOn = String(paid_on ?? tradingDate()).slice(0, 10)
  const months = Math.max(1, Math.floor(num(payment.months ?? 1)))
  const sub = await db.get('shop_subscriptions', shopId)
  // The shop saw a period when it asked; the confirmation keeps that promise unless the
  // platform moved the paid day, and an early renewal still adds to the days left.
  const promised = dayOnly(payment.period_start)
  const window = promised && promised >= paidOn
    ? { start: promised, end: renewalWindow({ due_on: promised }, paidOn, months).end, carried: Math.max(0, Math.round((Date.parse(`${promised}T00:00:00Z`) - Date.parse(`${paidOn}T00:00:00Z`)) / 86400000)) }
    : renewalWindow(sub, paidOn, months)
  const periodStart = window.start
  const periodEnd = window.end
  await db.update('subscription_payments', String(payment.$id ?? payment.id), { status: 'confirmed', decided_at: new Date().toISOString(), paid_on: paidOn, period_start: periodStart, period_end: periodEnd, carried_days: window.carried })
  const data = { shop_id: shopId, status: 'active', due_on: periodEnd, plan_code: payment.plan_code ?? null, last_paid_on: periodStart, last_amount_egp: num(payment.amount_egp), changed_at: new Date().toISOString(), grace_days: num(sub?.grace_days ?? 0), note: sub?.note ?? null }
  if (sub) await db.update('shop_subscriptions', shopId, data)
  else await db.create('shop_subscriptions', shopId, data)
  await db.create('subscription_events', newId(), {
    shop_id: shopId, status: 'active', previous_status: sub?.status ?? null, reason: 'payment',
    note: null, changed_at: new Date().toISOString(), plan_code: payment.plan_code ?? null,
    amount_egp: num(payment.amount_egp), due_on: periodEnd, kind: payment.kind ?? null,
  })
  const plan = payment.plan_code ? await db.get('subscription_plans', String(payment.plan_code)) : null
  return {
    shop_id: shopId,
    status: 'active',
    due_on: periodEnd,
    period_start: periodStart,
    period_end: periodEnd,
    amount_egp: num(payment.amount_egp),
    plan_name_ar: String(plan?.name_ar ?? ''),
    kind: payment.kind ?? null,
    carried_days: window.carried,
  }
}

async function platformMarkShopPaid(db, { shop_id, plan_code, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shop = await db.get('shops', String(shop_id))
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  const plan = plan_code ? await db.get('subscription_plans', String(plan_code)) : null
  const months = Math.max(1, Math.floor(num(plan?.months ?? 1)))
  const today = tradingDate()
  const end = new Date(`${today}T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + months)
  const dueOn = end.toISOString().slice(0, 10)
  const sub = await db.get('shop_subscriptions', String(shop_id))
  const data = { shop_id: String(shop_id), status: 'active', due_on: dueOn, plan_code: plan_code ?? sub?.plan_code ?? null, last_paid_on: today, last_amount_egp: plan ? num(plan.price_egp) : num(sub?.last_amount_egp ?? 0), changed_at: new Date().toISOString(), grace_days: num(sub?.grace_days ?? 0), note: sub?.note ?? null }
  if (sub) await db.update('shop_subscriptions', String(shop_id), data)
  else await db.create('shop_subscriptions', String(shop_id), data)
  await db.create('subscription_events', newId(), { shop_id: String(shop_id), status: 'active', previous_status: sub?.status ?? null, reason: 'manual', note: null, changed_at: new Date().toISOString(), plan_code: data.plan_code, amount_egp: data.last_amount_egp, due_on: dueOn, kind: 'renewal' })
  // A new plan can be a smaller one. Whatever no longer fits is locked now, and the shop
  // hears about it in the console and on the phone.
  await announcePlanLock(db, String(shop_id)).catch(() => undefined)
  return { shop_id: String(shop_id), status: 'active', due_on: dueOn }
}

/* ---- what the shop is told -------------------------------------------------
   A downgrade locks rows the owner never asked to lose, so it says so: one row in
   shop_notices the console shows, and the same words on the phone if a device is there. */

function lockedNoticeBody(lock) {
  const parts = []
  if (lock.lockedTables.length) parts.push(`${lock.lockedTables.length} طاولة`)
  if (lock.lockedStaff.length) parts.push(`${lock.lockedStaff.length} حساب`)
  if (lock.lockedProducts.length) parts.push(`${lock.lockedProducts.length} منتج`)
  if (!parts.length) return null
  return `باقتك الجديدة أقل من اللي عندك، فاتقفل ${parts.join(' و')} لحد ما ترجع جوه حدود الباقة أو تفضّي مكان. `
    + 'مفيش حاجة اتشالت: كل اللي اتقفل لسه موجود، وتقدر تفتحه لما تفضّي مكان أو ترقّي الباقة.'
}

async function announcePlanLock(db, shopId) {
  const lock = await planLock(db, shopId)
  const body = lockedNoticeBody(lock)
  if (!body) return null
  const createdAt = new Date().toISOString()
  const id = newId()
  await db.create('shop_notices', id, { shop_id: String(shopId), kind: 'plan-lock', body_ar: body, created_at: createdAt, read_at: null })
  await sendToShop(db, String(shopId), {
    title: 'حد باقتك اتغيّر',
    body,
    url: `/s/${shopId}/admin/dashboard`,
    tag: 'plan-lock',
  }).catch(() => undefined)
  return { id, body }
}

async function shopNotices(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  const rows = await db.list('shop_notices', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [20] },
  ])
  return {
    notices: rows.map((row) => ({
      id: String(row.$id ?? row.id),
      kind: String(row.kind ?? ''),
      body_ar: String(row.body_ar ?? ''),
      created_at: row.created_at ?? null,
      read_at: row.read_at ?? null,
    })),
  }
}

async function shopNoticeRead(db, { notice_id, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('shop_notices', String(notice_id))
  if (!row || String(row.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'الإشعار مش موجود.')
  await db.update('shop_notices', String(notice_id), { read_at: new Date().toISOString() })
  return { ok: true }
}

async function platformRejectPayment(db, { payment_id, note, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const rows = await db.list('subscription_payments', [{ method: 'equal', attribute: 'payment_id', values: [num(payment_id)] }, { method: 'limit', values: [1] }])
  const payment = rows[0]
  if (!payment) throw new ApiError('payment-not-found', 'الدفعة مش موجودة.')
  await db.update('subscription_payments', String(payment.$id ?? payment.id), { status: 'rejected', decided_at: new Date().toISOString(), note: note ? String(note) : null })
  return { payment_id: num(payment_id), status: 'rejected' }
}

/* ---- payment channels and the shop's own side ----------------------------- */

function channelRow(row) {
  return {
    method: String(row.method ?? ''), label_ar: row.label_ar ?? null, account: String(row.account ?? ''),
    holder: row.holder ?? null, note_ar: row.note_ar ?? null, is_active: row.is_active !== false,
  }
}

async function platformPaymentChannels(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const rows = await db.list('payment_channels', [{ method: 'limit', values: [100] }])
  return rows.map(channelRow)
}

async function savePaymentChannel(db, { method, label_ar, account, holder, note_ar, is_active, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const key = String(method ?? '').trim()
  if (!key) throw new ApiError('method-required', 'قناة الدفع محتاجة اسم طريقة.')
  const data = { method: key, label_ar: label_ar ? String(label_ar) : null, account: String(account ?? ''), holder: holder ? String(holder) : null, note_ar: note_ar ? String(note_ar) : null, is_active: is_active !== false }
  const existing = await db.get('payment_channels', key)
  if (existing) await db.update('payment_channels', key, data)
  else await db.create('payment_channels', key, data)
  return platformPaymentChannels(db, { user_id })
}

/** Removes a plan. A plan with shops on it is refused: deleting it would silently drop
 *  those shops to "no plan", and a menu-only shop would start selling again without anyone
 *  deciding that. The refusal names how many shops are in the way. */
async function platformDeleteSubscriptionPlan(db, { p_code, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const code = String(p_code ?? '').trim()
  if (!code) throw new ApiError('plan-code-required', 'مفيش باقة محددة.')
  const plan = await db.get('subscription_plans', code)
  if (!plan) throw new ApiError('not-found', 'الباقة مش موجودة.')
  const onIt = await db.list('shop_subscriptions', [
    { method: 'equal', attribute: 'plan_code', values: [code] },
    { method: 'limit', values: [200] },
  ])
  if (onIt.length) {
    throw new ApiError('plan-in-use', `الباقة دي عليها ${onIt.length} محل. حوّلهم لباقة تانية الأول، وبعدها اشيلها.`)
  }
  await db.remove('subscription_plans', code)
  return platformPlans(db, { user_id })
}

/** Removes a way to pay. Shops stop seeing it immediately; their past payments keep the
 *  method name they were filed with. */
async function platformDeletePaymentChannel(db, { p_method, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const key = String(p_method ?? '').trim()
  if (!key) throw new ApiError('method-required', 'مفيش طريقة دفع محددة.')
  const row = await db.get('payment_channels', key)
  if (row) await db.remove('payment_channels', key)
  return platformPaymentChannels(db, { user_id })
}

/** What a shop sees about its own subscription and how to pay. */
/** The address the request is filed under, so the platform owner knows who asked. */
async function userEmail(db, userId) {
  if (!userId) return null
  try {
    const user = await db.userById(userId)
    return user?.email ?? null
  } catch {
    return null
  }
}

/** Where a renewal really starts: an early renewal adds to the days still on the plan,
 *  which is what the published terms promise. Same rule for the shop's preview and the
 *  platform's confirmation, so the two can never disagree. */
function renewalWindow(sub, today, months) {
  const dueOn = dayOnly(sub?.due_on)
  const start = dueOn && dueOn > today ? dueOn : today
  const carried = Math.max(0, Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000))
  const end = new Date(`${start}T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + months)
  return { start, end: end.toISOString().slice(0, 10), carried }
}

/** What a payment is for, from the shop's own state. */
function planKind(sub, plan) {
  if (!sub?.plan_code) return 'new'
  if (String(plan.code) === String(sub.plan_code)) return 'renewal'
  return num(plan.price_egp) >= num(sub.last_amount_egp ?? 0) ? 'upgrade' : 'downgrade'
}

/** What moving to another plan costs on this day.
 *
 *  The unused part of the plan the shop is on is money already paid, so it comes off the
 *  price of the new plan instead of being lost. The new period starts the day of the move
 *  and runs for the new plan's own months. If the unused part is worth more than the new
 *  plan (a move down), nothing is charged now and the surplus is given as extra days on
 *  the new plan: the shop keeps what it paid for, and the platform never owes cash back.
 *  A plain renewal is not a switch: it keeps the old rule, where the new period starts
 *  after the current one ends.
 */
function planSwitchQuote(sub, currentPlan, nextPlan, today) {
  const DAY = 86400000
  const price = num(nextPlan?.price_egp)
  const months = Math.max(1, Math.floor(num(nextPlan?.months ?? 1)))
  const dueOn = dayOnly(sub?.due_on)
  const paidOn = dayOnly(sub?.last_paid_on)
  let periodDays = 0
  let daysLeft = 0
  let credit = 0
  if (sub?.plan_code && currentPlan && dueOn && paidOn) {
    const start = Date.parse(`${paidOn}T00:00:00Z`)
    const end = Date.parse(`${dueOn}T00:00:00Z`)
    const now = Date.parse(`${today}T00:00:00Z`)
    periodDays = Math.max(1, Math.round((end - start) / DAY))
    daysLeft = Math.max(0, Math.round((end - now) / DAY))
    const paid = num(sub.last_amount_egp ?? currentPlan.price_egp)
    credit = Math.round((paid * Math.min(daysLeft, periodDays)) / periodDays)
  }
  const payable = Math.max(0, Math.round(price - credit))
  const surplus = Math.max(0, credit - Math.round(price))
  const dailyRate = months > 0 ? price / (months * 30.4375) : 0
  const extraDays = surplus > 0 && dailyRate > 0 ? Math.floor(surplus / dailyRate) : 0
  const end = new Date(`${today}T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + months)
  if (extraDays > 0) end.setUTCDate(end.getUTCDate() + extraDays)
  return {
    price, months, credit, payable, surplus, extraDays,
    period_days: periodDays, days_left: daysLeft,
    period_start: today, period_end: end.toISOString().slice(0, 10),
  }
}

/** The same numbers the request would be filed with, without filing anything. */
async function shopPlanQuote(db, { shop_id, p_shop_id, plan_code, p_plan_code, user_id }) {
  shop_id = String(shop_id ?? p_shop_id ?? '')
  plan_code = String(plan_code ?? p_plan_code ?? '')
  await requireRole(db, shop_id, user_id, null)
  const next = await db.get('subscription_plans', String(plan_code ?? ''))
  if (!next) throw new ApiError('plan-not-found', 'الباقة مش موجودة.')
  const sub = await db.get('shop_subscriptions', String(shop_id))
  const current = sub?.plan_code ? await db.get('subscription_plans', String(sub.plan_code)) : null
  const today = tradingDate()
  const switching = Boolean(sub?.plan_code) && String(next.code) !== String(sub.plan_code)
  const kind = planKind(sub, next)
  if (!switching) {
    const months = Math.max(1, Math.floor(num(next.months ?? 1)))
    const window = renewalWindow(sub, today, months)
    return {
      kind, switching: false, plan_code: String(next.code), plan_name_ar: String(next.name_ar ?? ''),
      price_egp: num(next.price_egp), months, credit_egp: 0, payable_egp: num(next.price_egp),
      period_start: window.start, period_end: window.end, days_left: window.carried, extra_days: 0,
      current_plan_code: sub?.plan_code ?? null, current_plan_name_ar: current ? String(current.name_ar ?? '') : null,
    }
  }
  const q = planSwitchQuote(sub, current, next, today)
  return {
    kind, switching: true, plan_code: String(next.code), plan_name_ar: String(next.name_ar ?? ''),
    price_egp: q.price, months: q.months, credit_egp: q.credit, payable_egp: q.payable,
    period_start: q.period_start, period_end: q.period_end, days_left: q.days_left,
    extra_days: q.extraDays, current_plan_code: sub?.plan_code ?? null,
    current_plan_name_ar: current ? String(current.name_ar ?? '') : null,
  }
}

async function shopBilling(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  const sub = await db.get('shop_subscriptions', String(shop_id))
  return {
    shop_id: String(shop_id),
    status: String(sub?.status ?? 'active'),
    due_on: dayOnly(sub?.due_on),
    grace_days: num(sub?.grace_days ?? 0),
    plan_code: sub?.plan_code ?? null,
    note: sub?.note ?? null,
    last_paid_on: dayOnly(sub?.last_paid_on),
    last_amount_egp: sub?.last_amount_egp ?? null,
    changed_at: sub?.changed_at ?? null,
  }
}

/** The renewal window the platform owner set, with the default the app shipped with. */
async function subscriptionSettings(db) {
  const row = await db.get('subscription_settings', 'global')
  return {
    renewal_window_days: Math.max(0, Math.floor(num(row?.renewal_window_days ?? 14))),
    updated_at: row?.updated_at ?? null,
    updated_by_email: row?.updated_by_email ?? null,
  }
}

async function platformSubscriptionSettings(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  return subscriptionSettings(db)
}

async function platformSaveSubscriptionSettings(db, { p_renewal_window_days, user_id }) {
  const user = await requirePlatformAdmin(db, user_id)
  const days = Math.max(0, Math.min(120, Math.floor(num(p_renewal_window_days))))
  const data = { renewal_window_days: days, updated_at: new Date().toISOString(), updated_by_email: user?.email ?? null }
  const existing = await db.get('subscription_settings', 'global')
  if (existing) await db.update('subscription_settings', 'global', data)
  else await db.create('subscription_settings', 'global', data)
  return { renewal_window_days: days, updated_at: data.updated_at, updated_by_email: data.updated_by_email }
}

/** Every shop with the state of its subscription, for the platform's shop list. */
async function platformShopSubscriptionState(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const [shops, subs] = await Promise.all([
    db.list('shops', [{ method: 'limit', values: [500] }]),
    db.list('shop_subscriptions', [{ method: 'limit', values: [500] }]),
  ])
  const byShop = new Map(subs.map((row) => [String(row.shop_id), row]))
  return shops.map((shop) => {
    const sub = byShop.get(String(shop.$id ?? shop.id))
    return {
      shop_id: String(shop.$id ?? shop.id),
      shop_name: String(shop.name_ar ?? ''),
      status: String(sub?.status ?? 'active'),
      due_on: dayOnly(sub?.due_on),
      grace_days: num(sub?.grace_days ?? 0),
      plan_code: sub?.plan_code ?? null,
      note: sub?.note ?? null,
      changed_at: sub?.changed_at ?? null,
    }
  })
}

/** Turning a shop's subscription on, off or onto grace, by hand. Always leaves a log line. */
async function platformSetShopSubscription(db, { p_shop_id, p_status, p_note, user_id }) {
  const user = await requirePlatformAdmin(db, user_id)
  const shopId = String(p_shop_id ?? '')
  const shop = shopId ? await db.get('shops', shopId) : null
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  const wanted = String(p_status ?? '')
  if (!['active', 'expired', 'suspended'].includes(wanted)) throw new ApiError('bad-status', 'حالة الاشتراك مش معروفة.')
  const sub = await db.get('shop_subscriptions', shopId)
  const previous = sub ? String(sub.status ?? 'active') : null
  const changedAt = new Date().toISOString()
  const data = {
    shop_id: shopId, status: wanted, due_on: dayOnly(sub?.due_on), plan_code: sub?.plan_code ?? null,
    note: p_note ? String(p_note).slice(0, 500) : (sub?.note ?? null), last_paid_on: dayOnly(sub?.last_paid_on),
    last_amount_egp: sub?.last_amount_egp ?? null, changed_at: changedAt, grace_days: num(sub?.grace_days ?? 0),
  }
  if (sub) await db.update('shop_subscriptions', shopId, data)
  else await db.create('shop_subscriptions', shopId, data)
  await db.create('subscription_events', newId(), {
    shop_id: shopId, status: wanted, previous_status: previous, reason: 'manual',
    note: p_note ? String(p_note).slice(0, 500) : null, changed_at: changedAt,
    plan_code: data.plan_code, amount_egp: data.last_amount_egp, due_on: data.due_on,
    changed_by_email: user?.email ?? null, kind: null,
  })
  return { shop_id: shopId, status: wanted, previous_status: previous, changed_at: changedAt }
}

/** Every change of one shop's subscription, newest first. */
async function platformShopSubscriptionHistory(db, { p_shop_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const rows = await db.list('subscription_events', [
    { method: 'equal', attribute: 'shop_id', values: [String(p_shop_id ?? '')] },
    { method: 'orderDesc', attribute: 'changed_at' },
    { method: 'limit', values: [100] },
  ])
  const plans = await db.list('subscription_plans', [{ method: 'limit', values: [100] }])
  const planByCode = new Map(plans.map((row) => [String(row.code), String(row.name_ar ?? '')]))
  return rows.map((row) => ({
    status: String(row.status ?? 'active'),
    previous_status: row.previous_status ?? null,
    note: row.note ?? null,
    changed_by_email: row.changed_by_email ?? null,
    changed_at: String(row.changed_at ?? ''),
    reason: row.reason ?? null,
    kind: row.kind ?? null,
    due_on: dayOnly(row.due_on),
    plan_code: row.plan_code ?? null,
    plan_name_ar: row.plan_code ? (planByCode.get(String(row.plan_code)) ?? null) : null,
    amount_egp: row.amount_egp ?? null,
    payment_id: row.payment_id ?? null,
  }))
}

/** The platform owner edits a shop's own row. Only the fields sent are touched. */
async function platformUpdateShop(db, { p_shop_id, p_patch, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shopId = String(p_shop_id ?? '')
  const shop = shopId ? await db.get('shops', shopId) : null
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  const patch = p_patch && typeof p_patch === 'object' ? p_patch : {}
  const allowed = ['name_ar', 'name_en', 'phone', 'phone_alt', 'whatsapp', 'address_ar', 'address_en', 'active', 'currency', 'slug', 'latitude', 'longitude', 'timezone']
  const data = {}
  for (const key of allowed) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (key === 'active') data.active = value !== false
    else if (key === 'latitude' || key === 'longitude') data[key] = value === null || value === '' ? null : num(value)
    else data[key] = value === null || value === '' ? null : String(value).slice(0, 300)
  }
  if (!Object.keys(data).length) throw new ApiError('no-change', 'مفيش تغيير في بيانات المحل.')
  await db.update('shops', shopId, data)
  return platformShopDetails(db, { p_shop_id: shopId, user_id })
}

/** The shop owner's own page: the state, the plans, where to pay, his request and his log. */
async function shopBillingOverview(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  const [billing, plans, channels, payments, events, settings, shop] = await Promise.all([
    shopBilling(db, { shop_id, user_id }),
    db.list('subscription_plans', [{ method: 'equal', attribute: 'is_active', values: [true] }, { method: 'orderAsc', attribute: 'sort_order' }, { method: 'limit', values: [50] }]),
    db.list('payment_channels', [{ method: 'limit', values: [50] }]),
    db.list('subscription_payments', [{ method: 'equal', attribute: 'shop_id', values: [String(shop_id)] }, { method: 'orderDesc', attribute: 'requested_at' }, { method: 'limit', values: [50] }]),
    db.list('subscription_events', [{ method: 'equal', attribute: 'shop_id', values: [String(shop_id)] }, { method: 'orderDesc', attribute: 'changed_at' }, { method: 'limit', values: [50] }]),
    subscriptionSettings(db),
    db.get('shops', String(shop_id)),
  ])
  const planByCode = new Map(plans.map((row) => [String(row.code), row]))
  const today = tradingDate()
  const dueOn = billing.due_on
  const daysLeft = dueOn ? Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) : null
  const opensOn = dueOn ? new Date(Date.parse(`${dueOn}T00:00:00Z`) - settings.renewal_window_days * 86400000).toISOString().slice(0, 10) : null
  const currentPlan = billing.plan_code ? planByCode.get(String(billing.plan_code)) ?? null : null
  // A shop is never shown a plan cheaper than the one it is on: the list is its own plan
  // (to renew) plus everything above it. A shop on the top plan sees only its own plan.
  const currentPrice = currentPlan ? num(currentPlan.price_egp) : null
  const offeredPlans = currentPlan
    ? plans.filter((row) => String(row.code) === String(currentPlan.code) || num(row.price_egp) > currentPrice)
    : plans
  const open = payments.find((row) => String(row.status) === 'pending') ?? null
  const planRow = (row) => ({
    code: String(row.code ?? ''), name_ar: String(row.name_ar ?? ''), name_en: row.name_en ?? null,
    months: num(row.months), price_egp: num(row.price_egp), list_price_egp: row.list_price_egp ?? null,
    offer_note_ar: row.offer_note_ar ?? null, features_ar: Array.isArray(row.features_ar) ? row.features_ar : null,
    is_active: row.is_active !== false, sort_order: num(row.sort_order ?? 0),
    orders_enabled: row.orders_enabled !== false,
  })
  return {
    shop_id: String(shop_id),
    shop_name: String(shop?.name_ar ?? ''),
    status: billing.status,
    due_on: dueOn,
    days_left: daysLeft,
    grace_days: billing.grace_days,
    current_plan_code: billing.plan_code,
    renewal_window_days: settings.renewal_window_days,
    renewal_opens_on: opensOn,
    renewal_open: !opensOn || today >= opensOn || billing.status !== 'active',
    plan: currentPlan ? {
      code: String(currentPlan.code), name_ar: String(currentPlan.name_ar ?? ''),
      amount_egp: num(billing.last_amount_egp ?? currentPlan.price_egp),
      months: num(currentPlan.months), period_start: billing.last_paid_on, period_end: dueOn,
    } : null,
    currency: 'EGP',
    pending: open ? {
      id: num(open.payment_id), plan_code: open.plan_code ?? null,
      plan_name_ar: String(planByCode.get(String(open.plan_code ?? ''))?.name_ar ?? ''),
      amount_egp: num(open.amount_egp), months: num(open.months), method: open.method ?? null,
      reference: open.reference ?? null, note: open.note ?? null, status: String(open.status ?? 'pending'),
      proof_path: open.proof_path ?? null, requested_at: String(open.requested_at ?? ''),
    } : null,
    plans: offeredPlans.map(planRow),
    channels: channels.filter((row) => row.is_active !== false).map(channelRow),
    requests: payments.map((row) => ({
      id: num(row.payment_id), plan_code: row.plan_code ?? null,
      plan_name_ar: String(planByCode.get(String(row.plan_code ?? ''))?.name_ar ?? ''),
      amount_egp: num(row.amount_egp), months: num(row.months), status: String(row.status ?? ''),
      kind: row.kind ?? null, carried_days: num(row.carried_days ?? 0), period_start: dayOnly(row.period_start),
      method: row.method ?? null, reference: row.reference ?? null, note: row.note ?? null,
      proof_path: row.proof_path ?? null, requested_at: String(row.requested_at ?? ''),
      decided_at: row.decided_at ?? null, paid_on: dayOnly(row.paid_on), period_end: dayOnly(row.period_end),
    })),
    events: events.map((row) => ({
      status: String(row.status ?? 'active'), previous_status: row.previous_status ?? null, note: row.note ?? null,
      changed_by_email: row.changed_by_email ?? null, changed_at: String(row.changed_at ?? ''),
      reason: row.reason ?? null, kind: row.kind ?? null, due_on: dayOnly(row.due_on),
      plan_code: row.plan_code ?? null,
      plan_name_ar: row.plan_code ? String(planByCode.get(String(row.plan_code))?.name_ar ?? '') : null,
      amount_egp: row.amount_egp ?? null, payment_id: row.payment_id ?? null,
    })),
  }
}

async function shopRequestSubscription(db, { shop_id, p_shop_id, plan_code, p_plan_code, method, reference, note, proof_path, user_id }) {
  // The page sends the RPC-style names (p_shop_id, p_plan_code); older callers send the
  // plain ones. Reading both is what keeps this operation reachable from the real screen.
  shop_id = String(shop_id ?? p_shop_id ?? '')
  plan_code = String(plan_code ?? p_plan_code ?? '')
  await requireRole(db, shop_id, user_id, null)
  const plan = await db.get('subscription_plans', String(plan_code ?? ''))
  if (!plan) throw new ApiError('plan-not-found', 'الباقة مش موجودة.')
  const existing = await db.list('subscription_payments', [
    { method: 'equal', attribute: 'shop_id', values: [String(shop_id)] },
    { method: 'equal', attribute: 'status', values: ['pending'] },
  ])
  if (existing.length) throw new ApiError('request-pending', 'فيه طلب مستني قرار المنصة بالفعل.')
  const sub = await db.get('shop_subscriptions', String(shop_id))
  const today = tradingDate()
  const months = Math.max(1, Math.floor(num(plan.months ?? 1)))
  const kind = planKind(sub, plan)
  // A move between plans credits the unused part of the current one; a renewal or a first
  // plan keeps the old rule and starts after the current period.
  const switching = Boolean(sub?.plan_code) && String(plan.code) !== String(sub.plan_code)
  const currentPlan = switching ? await db.get('subscription_plans', String(sub.plan_code)) : null
  const switchQuote = switching ? planSwitchQuote(sub, currentPlan, plan, today) : null
  const window = switchQuote
    ? { start: switchQuote.period_start, end: switchQuote.period_end, carried: 0 }
    : renewalWindow(sub, today, months)
  const amount = switchQuote ? switchQuote.payable : num(plan.price_egp)
  const proof = proof_path ? String(proof_path).slice(0, 500) : null
  const all = await db.list('subscription_payments', [{ method: 'orderDesc', attribute: 'payment_id' }, { method: 'limit', values: [1] }])
  const nextId = num(all[0]?.payment_id ?? 0) + 1
  const email = await userEmail(db, user_id)
  await db.create('subscription_payments', newId(), {
    payment_id: nextId, shop_id: String(shop_id), status: 'pending',
    amount_egp: amount, plan_code: String(plan_code), months,
    kind, method: method ? String(method) : null, reference: reference ? String(reference) : null,
    note: note ? String(note) : null, proof_path: proof, requested_by_email: email,
    previous_plan_code: sub?.plan_code ?? null,
    period_start: window.start, period_end: window.end, carried_days: window.carried,
    requested_at: new Date().toISOString(),
  })
  return {
    payment_id: nextId, status: 'pending', plan_code: String(plan_code), amount_egp: amount,
    months, kind, carried_days: window.carried, period_start: window.start, period_end: window.end,
    proof_path: proof,
    credit_egp: switchQuote ? switchQuote.credit : 0,
    plan_price_egp: num(plan.price_egp),
    extra_days: switchQuote ? switchQuote.extraDays : 0,
    current_plan_code: sub?.plan_code ?? null,
  }
}

/* ---- delivery: the shop's own settings, and what the board and the guest see ---- */

const DELIVERY_DEFAULT_HOURS = () => {
  const hours = {}
  for (let day = 0; day < 7; day += 1) hours[String(day)] = { open: false, from: '10:00', to: '23:00' }
  return hours
}

function parseObject(text, fallback) {
  if (!text || typeof text !== 'string') return fallback
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : fallback
  } catch {
    return fallback
  }
}

/** One shape for the shop's console and the guest's page, built from the row. */
function deliverySettingsOf(row) {
  return {
    enabled: row?.enabled === true,
    name: String(row?.name ?? ''),
    minimum: num(row?.minimum ?? 0),
    hours: parseObject(row?.hours, DELIVERY_DEFAULT_HOURS()),
    areas: Array.isArray(parseObject(row?.areas, [])) ? parseObject(row?.areas, []) : [],
    payment_cash: row?.payment_cash !== false,
    payment_vodafone: row?.payment_vodafone === true,
    vodafone_number: String(row?.vodafone_number ?? ''),
    estimate: String(row?.estimate ?? ''),
    latitude: row?.latitude == null ? null : num(row.latitude),
    longitude: row?.longitude == null ? null : num(row.longitude),
  }
}

/** The console saves only what changed; the row keeps everything else exactly as it is. */
async function patchDeliverySettings(db, { p_shop_id, p_patch, user_id }) {
  const shopId = String(p_shop_id ?? '')
  if (!shopId) throw new ApiError('shop-required', 'مفيش محل.')
  await requireRole(db, shopId, user_id, MANAGE_ROLES)
  const patch = p_patch && typeof p_patch === 'object' ? p_patch : {}
  const current = deliverySettingsOf(await db.get('delivery_settings', shopId))
  const next = { ...current }
  if ('enabled' in patch) next.enabled = patch.enabled === true
  if ('name' in patch) next.name = String(patch.name ?? '').trim().slice(0, 120)
  if ('minimum' in patch) {
    const minimum = num(patch.minimum)
    if (!Number.isFinite(minimum) || minimum < 0) throw new ApiError('bad-minimum', 'الحد الأدنى للتوصيل لازم يكون رقم صفر أو أكتر.')
    next.minimum = minimum
  }
  if ('estimate' in patch) next.estimate = String(patch.estimate ?? '').trim().slice(0, 120)
  if ('payment_cash' in patch) next.payment_cash = patch.payment_cash !== false
  if ('payment_vodafone' in patch) next.payment_vodafone = patch.payment_vodafone === true
  if ('vodafone_number' in patch) {
    const number = String(patch.vodafone_number ?? '').replace(/[^0-9+]/g, '').slice(0, 20)
    if (next.payment_vodafone && !number) throw new ApiError('bad-phone', 'اكتب رقم المحفظة اللي التحويل عليه.')
    next.vodafone_number = number
  }
  if ('hours' in patch) {
    const hours = patch.hours && typeof patch.hours === 'object' ? patch.hours : {}
    const clean = {}
    for (let day = 0; day < 7; day += 1) {
      const row = hours[String(day)] ?? hours[day] ?? {}
      const from = String(row.from ?? '10:00').slice(0, 5)
      const to = String(row.to ?? '23:00').slice(0, 5)
      if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) throw new ApiError('bad-hours', 'مواعيد التوصيل لازم تكون بالشكل 10:00.')
      clean[String(day)] = { open: row.open === true, from, to }
    }
    next.hours = clean
  }
  if ('areas' in patch) {
    const rows = Array.isArray(patch.areas) ? patch.areas : []
    const clean = []
    for (const area of rows.slice(0, 60)) {
      const name = String(area?.name ?? '').trim().slice(0, 120)
      if (!name) continue
      const fee = num(area?.fee)
      if (!Number.isFinite(fee) || fee < 0) throw new ApiError('bad-fee', 'أجرة التوصيل لازم تكون رقم صفر أو أكتر.')
      clean.push({
        id: String(area?.id ?? name).slice(0, 60),
        name,
        fee,
        radius_km: area?.radius_km == null || area?.radius_km === '' ? null : num(area.radius_km),
        active: area?.active !== false,
      })
    }
    next.areas = clean
  }
  if ('latitude' in patch) next.latitude = patch.latitude == null || patch.latitude === '' ? null : num(patch.latitude)
  if ('longitude' in patch) next.longitude = patch.longitude == null || patch.longitude === '' ? null : num(patch.longitude)

  const data = {
    shop_id: shopId, enabled: next.enabled, name: next.name, minimum: next.minimum,
    hours: JSON.stringify(next.hours), areas: JSON.stringify(next.areas),
    payment_cash: next.payment_cash, payment_vodafone: next.payment_vodafone,
    vodafone_number: next.vodafone_number, estimate: next.estimate,
    latitude: next.latitude, longitude: next.longitude,
  }
  const existing = await db.get('delivery_settings', shopId)
  if (existing) await db.update('delivery_settings', shopId, data)
  else await db.create('delivery_settings', shopId, data)
  return deliverySettingsOf(data)
}

/** What the guest's menu may know: no inactive areas, nothing the shop keeps private. */
async function publicDeliverySettings(db, { p_shop_id }) {
  const shopId = String(p_shop_id ?? '')
  const row = shopId ? await db.get('delivery_settings', shopId) : null
  if (!row || row.enabled !== true) return { enabled: false }
  const captcha = await captchaStateOf(db)
  const settings = deliverySettingsOf(row)
  const now = new Date()
  const cairo = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const pick = (type) => cairo.find((part) => part.type === type)?.value ?? ''
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const day = Math.max(0, dayNames.indexOf(pick('weekday')))
  const window = settings.hours[String(day)] ?? { open: false, from: '10:00', to: '23:00' }
  const time = `${pick('hour')}:${pick('minute')}`
  const openNow = window.open === true && time >= window.from && time <= window.to
  return {
    enabled: true,
    name: settings.name,
    minimum: settings.minimum,
    areas: settings.areas.filter((area) => area.active !== false).map((area) => ({ id: area.id, name: area.name, fee: area.fee, radius_km: area.radius_km ?? null })),
    hours: settings.hours,
    payment_cash: settings.payment_cash,
    payment_vodafone: settings.payment_vodafone,
    vodafone_number: settings.vodafone_number,
    estimate: settings.estimate,
    latitude: settings.latitude,
    longitude: settings.longitude,
    today: { day, window, open_now: openNow },
    // Present only when the platform stored both keys: an empty value means no check.
    turnstile_site_key: captcha?.site_key ?? '',
  }
}

function deliveryRowOf(row) {
  return {
    id: String(row.order_id ?? ''),
    channel: 'delivery',
    customer_name: row.customer_name ?? null,
    customer_phone: row.customer_phone ?? null,
    customer_address: row.customer_address ?? null,
    delivery_area: row.delivery_area ?? null,
    delivery_fee: row.delivery_fee == null ? null : num(row.delivery_fee),
    delivery_distance_km: row.delivery_distance_km == null ? null : num(row.delivery_distance_km),
    payment_method: row.payment_method ?? null,
    delivery_confirmed: row.delivery_confirmed === true,
    customer_location: parseObject(row.location, null),
    requested_for: row.requested_for ?? null,
  }
}

/** The delivery details of the orders on the board, for the staff of each order's shop. */
async function listOrderDeliveryInfo(db, { p_order_ids, user_id }) {
  const ids = Array.isArray(p_order_ids) ? p_order_ids.map((id) => String(id)).slice(0, 200) : []
  if (!ids.length) return []
  const rows = []
  const allowed = new Map()
  for (const id of ids) {
    const order = await db.get('orders', id)
    if (!order) continue
    const shopId = String(order.shop_id ?? '')
    if (!allowed.has(shopId)) {
      try {
        await requireRole(db, shopId, user_id, null)
        allowed.set(shopId, true)
      } catch {
        allowed.set(shopId, false)
      }
    }
    if (!allowed.get(shopId)) continue
    const delivery = await db.get('order_delivery', id)
    if (delivery) rows.push(deliveryRowOf(delivery))
  }
  return rows
}

/** The guest's own page: where the order is, and whether the shop has confirmed it. */
async function publicDeliveryTracking(db, { p_token }) {
  const token = String(p_token ?? '')
  if (!token) throw new ApiError('token-required', 'مفيش كود طلب.')
  const orders = await db.list('orders', [{ method: 'equal', attribute: 'public_token', values: [token] }, { method: 'limit', values: [1] }])
  const order = orders[0]
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  const delivery = await db.get('order_delivery', String(order.$id ?? order.id))
  if (!delivery) return null
  return {
    ...deliveryRowOf(delivery),
    id: String(order.$id ?? order.id),
    display_code: String(order.display_code ?? ''),
    status: String(order.status ?? ''),
  }
}

/** Staff mark a delivery order confirmed after calling the guest. Until then the order
 *  cannot move to the kitchen, and the database refuses the move itself. */
async function staffConfirmDeliveryOrder(db, { p_order_id, user_id }) {
  const id = String(p_order_id ?? '')
  const order = id ? await db.get('orders', id) : null
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  await requireRole(db, order.shop_id, user_id, null)
  const existing = await db.get('order_delivery', id)
  if (!existing) throw new ApiError('not-delivery', 'الطلب ده مش طلب توصيل.')
  await db.update('order_delivery', id, { delivery_confirmed: true })
  return { order_id: id, delivery_confirmed: true }
}

/* ---- receipts: written and read through the function, never through a public bucket ---- */

const RECEIPT_BUCKET = 'photos'
const RECEIPT_PREFIX = 'proofs/'
const RECEIPT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }

/** Who may look at a shop's receipts: the shop's own owner or manager, or the platform owner. */
async function maySeeReceipts(db, shopId, userId) {
  const admin = await amIPlatformAdmin(db, { user_id: userId })
  if (admin?.platformAdmin) return
  await requireRole(db, shopId, userId, MANAGE_ROLES)
}

function receiptShopKey(shopId) {
  return String(shopId ?? '').replace(/[^A-Za-z0-9]/g, '')
}

function receiptShopFromPath(path) {
  const text = String(path ?? '')
  if (!text.startsWith(RECEIPT_PREFIX)) return null
  const shopId = text.slice(RECEIPT_PREFIX.length).split('/')[0]
  return shopId || null
}

/** The shop saves its transfer receipt. The bytes never touch a public folder: the file
 *  is written by the function after the role check, and read back the same way. */
async function shopSaveReceipt(db, { p_shop_id, p_data_base64, p_mime, p_filename, user_id }) {
  const shopId = String(p_shop_id ?? '')
  const shop = shopId ? await db.get('shops', shopId) : null
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  await maySeeReceipts(db, shopId, user_id)
  const data = String(p_data_base64 ?? '')
  if (!data) throw new ApiError('no-file', 'مفيش صورة مرفقة.')
  // 6 MB of picture is more than any transfer receipt needs, and keeps the answer small.
  if (data.length > 8_000_000) throw new ApiError('too-big', 'الصورة كبيرة. صوّرها بجودة أقل وجرّب تاني.')
  const mime = String(p_mime ?? '').toLowerCase()
  const extension = RECEIPT_TYPES[mime]
  if (!extension) throw new ApiError('bad-type', 'الملف لازم يكون صورة أو PDF.')
  // The id carries the shop it belongs to. A receipt is then bound to its shop by the
  // file itself, not by the path a caller sends in.
  const fileId = `receipt-${receiptShopKey(shopId)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  await db.saveFile(RECEIPT_BUCKET, fileId, data, mime, `${fileId}.${extension}`)
  return { path: `${RECEIPT_PREFIX}${shopId}/${fileId}.${extension}`, mime }
}

/** The picture itself, as a data URL the page can open, only for the people allowed above. */
async function shopReadReceipt(db, { p_path, user_id }) {
  const path = String(p_path ?? '')
  const shopId = receiptShopFromPath(path)
  if (!shopId) throw new ApiError('not-found', 'الإيصال مش موجود.')
  const name = path.slice(RECEIPT_PREFIX.length + shopId.length + 1)
  const fileId = name.replace(/\.[a-z0-9]+$/i, '')
  // The path is written by the caller, so it proves nothing on its own. The file must be
  // this shop's: either its id was minted with the shop inside it, or a payment row of this
  // same shop points at this exact path. Otherwise a member of one shop could read another
  // shop's receipt by putting his own shop's name in front of their file id.
  const boundToShop = fileId.startsWith(`receipt-${receiptShopKey(shopId)}-`)
  if (!boundToShop) {
    const rows = await db.list('subscription_payments', [
      { method: 'equal', attribute: 'proof_path', values: [path] },
      { method: 'limit', values: [1] },
    ])
    const owner = rows[0]
    if (!owner || String(owner.shop_id) !== String(shopId)) {
      throw new ApiError('not-found', 'الإيصال مش موجود.')
    }
  }
  await maySeeReceipts(db, shopId, user_id)
  const extension = (name.split('.').pop() ?? '').toLowerCase()
  const mime = Object.entries(RECEIPT_TYPES).find(([, ext]) => ext === extension)?.[0] ?? 'image/jpeg'
  const base64 = await db.readFile(RECEIPT_BUCKET, fileId)
  return { data_url: `data:${mime};base64,${base64}`, mime }
}

async function shopCancelSubscriptionRequest(db, { payment_id, user_id }) {
  const rows = await db.list('subscription_payments', [{ method: 'equal', attribute: 'payment_id', values: [num(payment_id)] }, { method: 'limit', values: [1] }])
  const payment = rows[0]
  if (!payment) throw new ApiError('payment-not-found', 'الطلب مش موجود.')
  await requireRole(db, String(payment.shop_id), user_id, null)
  if (String(payment.status) !== 'pending') throw new ApiError('not-pending', 'الطلب ده اتقرر خلاص.')
  await db.update('subscription_payments', String(payment.$id ?? payment.id), { status: 'canceled', decided_at: new Date().toISOString() })
  return { payment_id: num(payment_id), status: 'canceled' }
}

async function platformStats(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const [shops, staff, items, categories, addons, orders] = await Promise.all([
    db.list('shops', [{ method: 'limit', values: [500] }]),
    db.list('staff', [{ method: 'limit', values: [2000] }]),
    db.list('items', [{ method: 'limit', values: [5000] }]),
    db.list('categories', [{ method: 'limit', values: [2000] }]),
    db.list('addons', [{ method: 'limit', values: [2000] }]),
    db.list('orders', [{ method: 'orderDesc', attribute: 'created_at' }, { method: 'limit', values: [5000] }]),
  ])
  const today = tradingDate()
  const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) : '')
  const sum = (rows) => rows.reduce((total, row) => total + num(row.total_amount), 0)
  const inWindow = (days) => {
    const from = new Date(Date.now() - days * 86400000).toISOString()
    return orders.filter((row) => String(row.created_at ?? '') >= from)
  }
  const todayOrders = orders.filter((row) => dayOf(row.created_at) === today)
  const d7 = inWindow(7)
  const d30 = inWindow(30)
  const active = shops.filter((shop) => shop.active !== false).length
  const new30 = shops.filter((shop) => String(shop.$createdAt ?? '') >= new Date(Date.now() - 30 * 86400000).toISOString()).length
  return {
    full: true,
    generated_at: new Date().toISOString(),
    shops: shops.length,
    shops_active: active,
    shops_new_30d: new30,
    staff: staff.length,
    catalog_rows: items.length,
    categories: categories.length,
    addons: addons.length,
    orders_today: todayOrders.length,
    revenue_today: sum(todayOrders),
    orders_7d: d7.length,
    revenue_7d: sum(d7),
    orders_30d: d30.length,
    revenue_30d: sum(d30),
    orders_all: orders.length,
    revenue_all: sum(orders),
    avg_order_30d: d30.length ? Math.round((sum(d30) / d30.length) * 100) / 100 : 0,
    last_order_at: orders.length ? String(orders[0].created_at ?? '') : null,
    status_today: {
      new: todayOrders.filter((row) => String(row.status) === 'new').length,
      preparing: todayOrders.filter((row) => String(row.status) === 'preparing').length,
      ready: todayOrders.filter((row) => String(row.status) === 'ready').length,
      completed: todayOrders.filter((row) => String(row.status) === 'completed').length,
    },
    // The last fourteen days, oldest first: a day with no orders is a zero, not a gap.
    daily: Array.from({ length: 14 }, (_, index) => {
      const day = new Date(Date.now() - (13 - index) * 86400000)
      const key = day.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
      const rows = orders.filter((row) => dayOf(row.created_at) === key)
      return { day: key, orders: rows.length, revenue: sum(rows) }
    }),
    top_shop_30d: (() => {
      const counts = new Map()
      for (const row of d30) counts.set(String(row.shop_id), (counts.get(String(row.shop_id)) ?? 0) + 1)
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
      if (!best) return null
      const shop = shops.find((row) => String(row.$id ?? row.id) === best[0])
      return { shop_id: best[0], name_ar: String(shop?.name_ar ?? ''), orders: best[1] }
    })(),
  }
}

async function platformSubscriptionsBoard(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const [shops, subs, payments, plans, events] = await Promise.all([
    db.list('shops', [{ method: 'limit', values: [500] }]),
    db.list('shop_subscriptions', [{ method: 'limit', values: [500] }]),
    db.list('subscription_payments', [{ method: 'orderDesc', attribute: 'requested_at' }, { method: 'limit', values: [500] }]),
    db.list('subscription_plans', [{ method: 'orderAsc', attribute: 'sort_order' }, { method: 'limit', values: [100] }]),
    db.list('subscription_events', [{ method: 'orderDesc', attribute: 'changed_at' }, { method: 'limit', values: [500] }]),
  ])
  const subByShop = new Map(subs.map((row) => [String(row.shop_id), row]))
  const planByCode = new Map(plans.map((row) => [String(row.code), row]))
  const today = tradingDate()

  const boardShops = shops.map((shop) => {
    const id = String(shop.$id ?? shop.id)
    const sub = subByShop.get(id)
    const pending = payments.find((row) => String(row.shop_id) === id && String(row.status) === 'pending')
    const plan = sub ? planByCode.get(String(sub.plan_code ?? '')) : null
    const shopEvents = events.filter((row) => String(row.shop_id) === id).slice(0, 12).map((row) => ({
      status: String(row.status ?? ''),
      previous_status: row.previous_status ?? null,
      reason: row.reason ?? null,
      note: row.note ?? null,
      changed_at: String(row.changed_at ?? ''),
      changed_by_email: row.changed_by_email ?? null,
      due_on: dayOnly(row.due_on),
      plan_code: row.plan_code ?? null,
      amount_egp: row.amount_egp ?? null,
      kind: row.kind ?? null,
    }))
    return {
      id,
      name_ar: String(shop.name_ar ?? ''),
      logo_url: shop.logo_url ?? null,
      // A shop with no row has no subscription recorded, and the page says exactly that.
      status: sub ? String(sub.status ?? 'active') : 'active',
      due_on: dayOnly(sub?.due_on),
      grace_days: num(sub?.grace_days ?? 0),
      changed_at: sub?.changed_at ?? null,
      note: sub?.note ?? null,
      plan_code: sub?.plan_code ?? null,
      plan_name_ar: plan?.name_ar ?? null,
      last_paid_on: dayOnly(sub?.last_paid_on),
      last_amount_egp: sub?.last_amount_egp ?? null,
      pending_payment_id: pending ? num(pending.payment_id) : null,
      pending_amount_egp: pending?.amount_egp ?? null,
      pending_plan_name_ar: pending ? (planByCode.get(String(pending.plan_code ?? ''))?.name_ar ?? null) : null,
      pending_requested_at: pending?.requested_at ?? null,
      events: shopEvents,
    }
  })

  const requests = payments.filter((row) => String(row.status) === 'pending').map((row) => {
    const shop = shops.find((s) => String(s.$id ?? s.id) === String(row.shop_id))
    const plan = planByCode.get(String(row.plan_code ?? ''))
    return {
      payment_id: num(row.payment_id), shop_id: String(row.shop_id), shop_name: String(shop?.name_ar ?? ''),
      plan_code: row.plan_code ?? null, plan_name_ar: plan?.name_ar ?? null, amount_egp: row.amount_egp ?? null,
      months: row.months ?? null, kind: row.kind ?? null, method: row.method ?? null, reference: row.reference ?? null,
      note: row.note ?? null, proof_path: row.proof_path ?? null, requested_at: String(row.requested_at ?? ''), requested_by_email: row.requested_by_email ?? null,
      period_start: dayOnly(row.period_start), period_end: dayOnly(row.period_end), carried_days: num(row.carried_days ?? 0),
    }
  })

  const decided = payments.filter((row) => String(row.status) !== 'pending').map((row) => {
    const shop = shops.find((s) => String(s.$id ?? s.id) === String(row.shop_id))
    const plan = planByCode.get(String(row.plan_code ?? ''))
    return {
      payment_id: num(row.payment_id), shop_id: String(row.shop_id), shop_name: String(shop?.name_ar ?? ''),
      plan_name_ar: plan?.name_ar ?? null, amount_egp: row.amount_egp ?? null, status: String(row.status),
      kind: row.kind ?? null, paid_on: dayOnly(row.paid_on), decided_at: row.decided_at ?? null,
      requested_at: String(row.requested_at ?? ''),
    }
  })

  const planRows = plans.map((row) => ({
    code: String(row.code ?? ''), name_ar: String(row.name_ar ?? ''), name_en: row.name_en ?? null,
    months: num(row.months), price_egp: num(row.price_egp), list_price_egp: row.list_price_egp ?? null,
    offer_note_ar: row.offer_note_ar ?? null,
    features_ar: Array.isArray(row.features_ar) ? row.features_ar : null,
    is_active: row.is_active !== false, sort_order: num(row.sort_order ?? 0),
    orders_enabled: row.orders_enabled !== false,
  }))

  const dueSoon = boardShops.filter((shop) => shop.due_on && shop.due_on >= today && daysBetween(today, shop.due_on) <= 14).length
  const late = boardShops.filter((shop) => shop.due_on && shop.due_on < today).length
  return {
    generated_at: isoNow(),
    renewal_window_days: 14,
    totals: {
      shops: boardShops.length,
      active: boardShops.filter((shop) => shop.status === 'active').length,
      expired: boardShops.filter((shop) => shop.status === 'expired').length,
      suspended: boardShops.filter((shop) => shop.status === 'suspended').length,
      due_soon: dueSoon,
      late,
      no_due: boardShops.filter((shop) => !shop.due_on).length,
      requests_pending: requests.length,
      needs_owner: requests.length,
    },
    shops: boardShops,
    requests,
    decided,
    plans: planRows,
  }
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
}

async function platformOverview(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shops = await db.list('shops', [{ method: 'limit', values: [200] }])
  const rows = []
  for (const shop of shops) {
    const shopId = String(shop.$id ?? shop.id)
    const [staff, items, todayOrders] = await Promise.all([
      db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }, { method: 'limit', values: [200] }]),
      db.count('items', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }]),
      db.list('orders', [
        { method: 'equal', attribute: 'shop_id', values: [shopId] },
        { method: 'greaterThanEqual', attribute: 'created_at', values: [cairoDayStart()] },
        { method: 'orderDesc', attribute: 'created_at' },
        { method: 'limit', values: [500] },
      ]),
    ])
    const emails = []
    for (const member of staff) {
      if (member.role !== 'owner') continue
      const user = await db.userById(member.user_id)
      if (user?.email) emails.push(user.email)
    }
    const revenue = todayOrders
      .filter((order) => order.status === 'completed')
      .reduce((sum, order) => sum + num(order.total_amount), 0)
    rows.push({
      shop_id: shopId,
      name_ar: String(shop.name_ar ?? ''),
      name_en: shop.name_en ?? '',
      owner_emails: emails.length ? emails.join(' · ') : null,
      staff_count: staff.length,
      catalog_count: items,
      orders_today: todayOrders.filter((order) => order.status !== 'cancelled').length,
      revenue_today: revenue,
      last_order_at: todayOrders[0]?.created_at ?? null,
    })
  }
  return rows
}

/** The platform board: the shop's own counts, read from the tables, in the shape the
 *  home page draws. Subscriptions are not on this platform yet, so the board says so
 *  instead of inventing a subscription state for a shop. */
async function platformBoard(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shops = await db.list('shops', [{ method: 'limit', values: [200] }])
  const todayStart = cairoDayStart()
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString()
  const dayKey = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
  const days = []
  for (let i = 6; i >= 0; i -= 1) days.push(dayKey(new Date(Date.now() - i * 86400000).toISOString()))

  const totals = {
    shops: shops.length, shops_active: 0, shops_new_30d: 0, shops_using_today: 0, shops_using_7d: 0,
    subs_active: 0, subs_expired: 0, subs_suspended: 0, subs_pending: 0, subs_due_soon: 0,
    tables: 0, open_tables: 0, table_capacity: 0, staff: 0, menu_rows: 0, categories: 0,
    push_devices: 0, alerts_unseen: 0, alerts_7d: 0, subscriptions_available: false,
  }
  const rows = []
  for (const shop of shops) {
    const shopId = String(shop.$id ?? shop.id)
    const eq = (attribute, value) => [{ method: 'equal', attribute, values: [value] }]
    const [staff, items, activeItems, categories, tables, sessions, push, orders] = await Promise.all([
      db.list('staff', [...eq('shop_id', shopId), { method: 'limit', values: [200] }]),
      db.count('items', eq('shop_id', shopId)),
      db.count('items', [...eq('shop_id', shopId), { method: 'equal', attribute: 'active', values: [true] }]),
      db.count('categories', eq('shop_id', shopId)),
      db.count('shop_tables', eq('shop_id', shopId)),
      db.list('table_sessions', [...eq('shop_id', shopId), { method: 'equal', attribute: 'status', values: ['open'] }, { method: 'limit', values: [200] }]),
      db.count('push_subscriptions', eq('shop_id', shopId)),
      db.list('orders', [...eq('shop_id', shopId), { method: 'greaterThanEqual', attribute: 'created_at', values: [monthAgo] }, { method: 'orderDesc', attribute: 'created_at' }, { method: 'limit', values: [1000] }]),
    ])
    const live = orders.filter((order) => order.status !== 'cancelled')
    const today = live.filter((order) => String(order.created_at ?? '') >= todayStart)
    const week = live.filter((order) => String(order.created_at ?? '') >= weekAgo)
    const activeDays7 = new Set(week.map((order) => dayKey(order.created_at))).size
    const activeDays30 = new Set(live.map((order) => dayKey(order.created_at))).size
    const daily = days.map((day) => ({ day, orders: live.filter((order) => dayKey(order.created_at) === day).length }))
    let ownerEmail = null
    for (const member of staff) {
      if (member.role !== 'owner') continue
      const user = await db.userById(member.user_id)
      if (user?.email) { ownerEmail = user.email; break }
    }
    rows.push({
      id: shopId,
      name_ar: String(shop.name_ar ?? ''),
      name_en: shop.name_en ?? '',
      logo_url: shop.logo_url ?? null,
      is_active: shop.active !== false,
      created_at: String(shop.$createdAt ?? ''),
      updated_at: String(shop.$updatedAt ?? ''),
      subscription_status: null,
      subscription_due_on: null,
      grace_days: 0,
      table_limit: tables,
      owner_email: ownerEmail,
      staff: staff.length,
      menu_rows: items,
      menu_active_rows: activeItems,
      categories,
      addons: 0,
      tables,
      open_tables: sessions.length,
      push_devices: push,
      orders_today: today.length,
      orders_7d: week.length,
      orders_30d: live.length,
      orders_total: live.length,
      last_order_at: live[0]?.created_at ?? null,
      active_days_7d: activeDays7,
      active_days_30d: activeDays30,
      daily,
      plan_code: null,
      plan_name_ar: null,
      pending_payment_id: null,
      pending_amount_egp: null,
      has_address: Boolean(shop.address_ar),
      has_phone: Boolean(shop.phone),
      has_location: shop.latitude != null && shop.longitude != null,
      delivery_enabled: false,
      has_logo: Boolean(shop.logo_url),
      has_cover: Boolean(shop.cover_url),
    })
    if (shop.active !== false) totals.shops_active += 1
    if (String(shop.$createdAt ?? '') >= monthAgo) totals.shops_new_30d += 1
    if (today.length) totals.shops_using_today += 1
    if (week.length) totals.shops_using_7d += 1
    totals.tables += tables
    totals.open_tables += sessions.length
    totals.staff += staff.length
    totals.menu_rows += items
    totals.categories += categories
    totals.push_devices += push
  }
  totals.table_capacity = totals.tables
  return { generated_at: new Date().toISOString(), totals, shops: rows }
}

async function platformShopDetails(db, { p_shop_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shop = await db.get('shops', String(p_shop_id ?? ''))
  if (!shop) throw new ApiError('not-found', 'No such shop.')
  return {
    id: String(shop.$id ?? shop.id),
    name_ar: String(shop.name_ar ?? ''),
    name_en: shop.name_en ?? null,
    description: shop.notes_ar ?? null,
    description_en: null,
    address: shop.address_ar ?? null,
    address_en: shop.address_en ?? null,
    phone: shop.phone ?? null,
    whatsapp: shop.whatsapp ?? null,
    map_url: null,
    timezone: String(shop.timezone ?? 'Africa/Cairo'),
    currency: String(shop.currency ?? 'EGP'),
    currency_label: String(shop.currency ?? 'جنيه'),
    latitude: shop.latitude ?? null,
    longitude: shop.longitude ?? null,
  }
}

async function platformShopLive(db, { p_shop_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shopId = String(p_shop_id ?? '')
  const shop = await db.get('shops', shopId)
  if (!shop) throw new ApiError('not-found', 'No such shop.')
  const [orders, sessions, staff, items, categories, push] = await Promise.all([
    db.list('orders', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'greaterThanEqual', attribute: 'created_at', values: [cairoDayStart(-1)] },
      { method: 'orderDesc', attribute: 'created_at' },
      { method: 'limit', values: [500] },
    ]),
    db.list('table_sessions', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'equal', attribute: 'status', values: ['open'] },
      { method: 'limit', values: [200] },
    ]),
    db.list('staff', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }, { method: 'limit', values: [200] }]),
    db.count('items', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }]),
    db.count('categories', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }]),
    db.count('push_subscriptions', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }]).catch(() => 0),
  ])
  const today = orders.filter((order) => String(order.created_at) >= cairoDayStart())
  const inFlight = today.filter((order) => ['new', 'preparing', 'ready'].includes(String(order.status)))
  const minutesSince = (iso) => (iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60000) : null)
  const staffRows = []
  for (const member of staff) {
    const user = await db.userById(member.user_id)
    staffRows.push({ email: user?.email ?? String(member.user_id), role: String(member.role), last_seen: null, last_action_at: null, actions_7d: 0 })
  }
  return {
    shop_id: shopId,
    generated_at: new Date().toISOString(),
    shop: { is_active: shop.active !== false, delivery_enabled: false, delivery_areas: 0, delivery_minimum: null },
    orders: {
      in_flight: inFlight.length,
      new: inFlight.filter((o) => o.status === 'new').length,
      preparing: inFlight.filter((o) => o.status === 'preparing').length,
      ready: inFlight.filter((o) => o.status === 'ready').length,
      oldest_new_minutes: minutesSince(inFlight.find((o) => o.status === 'new')?.created_at),
      oldest_in_flight_minutes: minutesSince(inFlight[inFlight.length - 1]?.created_at),
      last_order_at: orders[0]?.created_at ?? null,
      today: today.filter((o) => o.status !== 'cancelled').length,
      last_24h: orders.length,
      settled_7d: orders.filter((o) => o.status === 'completed').length,
    },
    tables: {
      total: (await db.count('shop_tables', [{ method: 'equal', attribute: 'shop_id', values: [shopId] }])),
      open: sessions.length,
      oldest_open_hours: sessions.length
        ? Math.round(Math.max(...sessions.map((row) => (Date.now() - new Date(row.opened_at).getTime()) / 3600000)) * 10) / 10
        : null,
      open_numbers: sessions.map((row) => Number(row.table_number)).sort((a, b) => a - b),
    },
    staff: staffRows,
    push: { active: push, dead: 0, last_seen: null },
    menu: { products: items, categories },
    captcha_configured: false,
    payment_channels: 0,
    alerts_open: 0,
  }
}

async function platformShopStats(db, { p_shop_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shopId = String(p_shop_id ?? '')
  const orders = await db.list('orders', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [2000] },
  ])
  const now = Date.now()
  const since30 = now - 30 * 24 * 60 * 60 * 1000
  // The panel is read in the shop's own clock (Cairo), so days and hours are counted there,
  // not in UTC: an order at 00:30 Cairo must not land on the previous day's bar.
  const cairo = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  })
  const cairoDay = (at) => {
    const parts = cairo.formatToParts(new Date(at))
    const get = (type) => parts.find((part) => part.type === type)?.value ?? ''
    return `${get('year')}-${get('month')}-${get('day')}`
  }
  const cairoHour = (at) => {
    const parts = cairo.formatToParts(new Date(at))
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
    return Number.isFinite(hour) ? hour % 24 : 0
  }
  const byStatus = {}
  const byDay = new Map()
  const byHour = new Array(24).fill(0)
  const products = new Map()
  let revenueTotal = 0
  let revenue30 = 0
  let orders30 = 0
  let firstOrderAt = null
  let lastOrderAt = null
  for (const order of orders) {
    const status = String(order.status)
    byStatus[status] = (byStatus[status] ?? 0) + 1
    const createdAt = String(order.created_at ?? '')
    const at = Date.parse(createdAt)
    const settled = status === 'completed'
    const amount = settled ? num(order.total_amount) : 0
    if (settled) revenueTotal += amount
    if (Number.isFinite(at)) {
      if (firstOrderAt === null || at < Date.parse(firstOrderAt)) firstOrderAt = createdAt
      if (lastOrderAt === null || at > Date.parse(lastOrderAt)) lastOrderAt = createdAt
      if (at >= since30) {
        orders30 += 1
        if (settled) revenue30 += amount
      }
      const day = cairoDay(at)
      const row = byDay.get(day) ?? { day, orders: 0, revenue: 0 }
      row.orders += 1
      if (settled) row.revenue += amount
      byDay.set(day, row)
      byHour[cairoHour(at)] += 1
    }
  }
  return {
    shop_id: shopId,
    orders_total: orders.length,
    revenue_total: revenueTotal,
    orders_30d: orders30,
    revenue_30d: revenue30,
    avg_order_30d: orders30 > 0 ? Math.round((revenue30 / orders30) * 100) / 100 : 0,
    first_order_at: firstOrderAt,
    last_order_at: lastOrderAt,
    by_status: byStatus,
    by_day: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-14),
    by_hour: byHour.map((count, hour) => ({ hour, orders: count })),
    top_products: [...products.values()],
  }
}

async function getShopIdentity(db, { p_shop_id, shop_id, user_id }) {
  const targetShop = String(p_shop_id ?? shop_id ?? '')
  if (!targetShop) throw new ApiError('shop-required', 'No shop.')
  await requireRole(db, targetShop, user_id, MANAGE_ROLES)
  const shop = await db.get('shops', targetShop)
  if (!shop) throw new ApiError('not-found', 'No such shop.')
  return { shop: shapeShopIdentity(shop) }
}

function shapeShopIdentity(shop) {
  let branches = []
  try {
    const parsed = typeof shop.branches === 'string' ? JSON.parse(shop.branches || '[]') : shop.branches
    if (Array.isArray(parsed)) {
      branches = parsed
        .map((row) => ({ name: String(row?.name ?? '').trim(), address: String(row?.address ?? '').trim() }))
        .filter((row) => row.name || row.address)
    }
  } catch { branches = [] }
  return {
    slug: String(shop.slug ?? ''),
    name_ar: String(shop.name_ar ?? ''),
    name_en: shop.name_en ?? null,
    phone: String(shop.phone ?? ''),
    phone_alt: shop.phone_alt ?? null,
    whatsapp: shop.whatsapp ?? null,
    address_ar: String(shop.address_ar ?? ''),
    address_en: shop.address_en ?? null,
    branches,
    cover_url: shop.cover_url ?? null,
    brand_color: shop.brand_color ?? null,
  }
}

async function updateShopIdentity(db, { p_shop_id, p_patch, patch: patchArg, shop_id, user_id }) {
  const targetShop = String(p_shop_id ?? shop_id ?? '')
  if (!targetShop) throw new ApiError('shop-required', 'No shop.')
  await requireRole(db, targetShop, user_id, MANAGE_ROLES)
  const patch = (p_patch ?? patchArg) && typeof (p_patch ?? patchArg) === 'object' ? (p_patch ?? patchArg) : {}
  const clean = {}

  const text = (value, max) => String(value ?? '').trim().slice(0, max)
  const optional = (value, max) => {
    const out = text(value, max)
    return out ? out : null
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'name_ar')) {
    const name = text(patch.name_ar, 80)
    if (!name) throw new ApiError('name-required', 'The shop needs a name.')
    clean.name_ar = name
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'name_en')) clean.name_en = optional(patch.name_en, 80)
  if (Object.prototype.hasOwnProperty.call(patch, 'phone')) {
    const phone = text(patch.phone, 20)
    if (!/^[0-9+\s-]{6,20}$/.test(phone)) throw new ApiError('bad-phone', 'Enter a phone number.')
    clean.phone = phone
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'phone_alt')) {
    const alt = optional(patch.phone_alt, 20)
    if (alt && !/^[0-9+\s-]{6,20}$/.test(alt)) throw new ApiError('bad-phone', 'Enter a phone number.')
    clean.phone_alt = alt
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'whatsapp')) {
    // wa.me only takes digits with the country code, so the number is stored that way.
    const digits = String(patch.whatsapp ?? '').replace(/[^0-9]/g, '').slice(0, 15)
    clean.whatsapp = digits || null
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'address_ar')) clean.address_ar = text(patch.address_ar, 120)
  if (Object.prototype.hasOwnProperty.call(patch, 'address_en')) clean.address_en = optional(patch.address_en, 120)
  if (Object.prototype.hasOwnProperty.call(patch, 'branches')) {
    const rows = Array.isArray(patch.branches) ? patch.branches.slice(0, 8) : []
    const branches = rows
      .map((row) => ({ name: text(row?.name, 60), address: text(row?.address, 80) }))
      .filter((row) => row.name || row.address)
    clean.branches = JSON.stringify(branches)
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'cover_url')) {
    const url = optional(patch.cover_url, 500)
    if (url && !/^https:\/\//i.test(url)) throw new ApiError('bad-url', 'The cover has to be a link that starts with https.')
    clean.cover_url = url
  }

  if (!Object.keys(clean).length) throw new ApiError('nothing-to-save', 'Nothing changed.')
  const shop = await db.update('shops', targetShop, clean)
  return { shop: shapeShopIdentity(shop) }
}


async function createProductAuto(db, { product_name, category_id, category_name, ingredients, sizes, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const name = String(product_name ?? '').trim()
  if (!name) throw new ApiError('name-required', 'No product name.')
  // The products line is the plan's, and it is checked here: a page that hides the button
  // is a hint, not a rule. A shop at its line removes a dish or moves up a plan.
  const limits = await planLimits(db, shop_id)
  if (limits.max_products > 0) {
    const existing = await db.list('items', [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }, { method: 'limit', values: [2000] }])
    if (existing.length >= limits.max_products) {
      throw new ApiError('product_limit', `product_limit:${limits.max_products}`)
    }
  }
  const list = Array.isArray(sizes) && sizes.length ? sizes : [{ size: 'كيلو', price: 0 }]
  const items = await db.list('items', [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }])
  const nextSort = items.reduce((max, row) => Math.max(max, num(row.sort)), 0) + 1
  const id = `${shop_id}_itm_${Date.now().toString(36)}`
  const unit = String(list[0]?.size ?? 'كيلو')
  const item = await db.create('items', id, {
    shop_id,
    category_id: String(category_id ?? ''),
    name_ar: name,
    name_en: null,
    unit,
    notes_ar: ingredients ? String(ingredients) : null,
    sort: nextSort,
    active: true,
  })
  const date = tradingDate()
  const rows = []
  for (const line of list) {
    const half = isHalfSize(line.size)
    const price = num(line.price)
    const priceId = priceRowId(id, date)
    const existing = await db.get('prices', priceId)
    if (existing) {
      await db.update('prices', priceId, half ? { half_price: price, available: true } : { price, available: true })
    } else {
      await db.create('prices', priceId, {
        shop_id,
        item_id: id,
        date,
        price: half ? price : price,
        half_price: half ? price : null,
        available: true,
      })
    }
    rows.push(await catalogRow(db, shop_id, item, line.size))
  }
  return rows
}

async function updateProduct(db, { product_id, product_name, category_id, ingredients, image_url, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const patch = {}
  if (product_name) patch.name_ar = String(product_name)
  if (category_id) patch.category_id = String(category_id)
  if (ingredients !== undefined) patch.notes_ar = ingredients ? String(ingredients) : null
  // an empty string clears the photo, so removing it puts the branded tile back
  if (image_url !== undefined) patch.image_url = image_url ? String(image_url) : null
  const updated = await db.update('items', String(product_id), patch)
  return [await catalogRow(db, shop_id, updated, updated.unit)]
}

async function deleteProduct(db, { product_id, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const prices = await db.list('prices', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'item_id', values: [String(product_id)] },
  ])
  for (const row of prices) await db.remove('prices', row.$id ?? row.id)
  await db.remove('items', String(product_id))
  return { deleted: String(product_id), prices: prices.length }
}

/** The add-ons a shop sells: rice, salad, whatever the owner puts on the list with
 *  its own price. The guest reads them with the menu, and the kitchen prices them from
 *  here, never from the page. */
function addonRow(row) {
  return {
    id: String(row.$id ?? row.id),
    name: String(row.name_ar ?? ''),
    name_en: row.name_en ?? null,
    price: num(row.price),
    sort_order: num(row.sort),
    is_active: row.active !== false,
  }
}

async function menuAddons(db, { shop_id }) {
  const rows = await db.list('addons', [
    { method: 'equal', attribute: 'shop_id', values: [String(shop_id ?? '')] },
    { method: 'limit', values: [500] },
  ])
  return rows
    .filter((row) => row.active !== false)
    .sort((a, b) => num(a.sort) - num(b.sort))
    .map(addonRow)
}

async function adminListAddons(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const rows = await db.list('addons', [
    { method: 'equal', attribute: 'shop_id', values: [String(shop_id)] },
    { method: 'limit', values: [500] },
  ])
  return rows.sort((a, b) => num(a.sort) - num(b.sort)).map(addonRow)
}

/* ---- add-on rules ----------------------------------------------------------
   Two settings the console edits: the sizes that never carry add-ons in this shop,
   and the add-ons a single product still offers at each size. They live in their own
   small tables so a rule change never rewrites the add-on list itself. */

const ADDON_SETTINGS = 'addon_settings'
const PRODUCT_ADDONS = 'product_addons'

function addonSettingsOf(row) {
  return {
    blocked_sizes: Array.isArray(row?.blocked_sizes) ? row.blocked_sizes.map(String) : [],
    products_off: Array.isArray(row?.products_off) ? row.products_off.map(String) : [],
  }
}

async function addonSettingsRow(db, shopId) {
  return await db.get(ADDON_SETTINGS, String(shopId))
}

async function writeAddonSettings(db, shopId, patch) {
  const existing = await addonSettingsRow(db, shopId)
  const data = { shop_id: String(shopId), ...addonSettingsOf(existing), ...patch }
  if (existing) await db.update(ADDON_SETTINGS, String(shopId), data)
  else await db.create(ADDON_SETTINGS, String(shopId), data)
  return addonSettingsOf(data)
}

async function getAddonSettingsAdmin(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  return addonSettingsOf(await addonSettingsRow(db, shop_id))
}

async function setAddonBlockedSizes(db, { sizes, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const clean = (Array.isArray(sizes) ? sizes : []).map((size) => String(size).trim()).filter(Boolean)
  const saved = await writeAddonSettings(db, shop_id, { blocked_sizes: clean })
  return saved.blocked_sizes
}

async function setProductAddonsOff(db, { product_id, off, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const current = addonSettingsOf(await addonSettingsRow(db, shop_id))
  const next = off
    ? Array.from(new Set([...current.products_off, String(product_id)]))
    : current.products_off.filter((id) => id !== String(product_id))
  await writeAddonSettings(db, shop_id, { products_off: next })
  return Boolean(off)
}

async function productAddonRows(db, shopId) {
  return await db.list(PRODUCT_ADDONS, [
    { method: 'equal', attribute: 'shop_id', values: [String(shopId)] },
    { method: 'limit', values: [2000] },
  ])
}

function productAddonRow(row) {
  return {
    product_id: String(row.product_id ?? ''),
    addon_id: String(row.addon_id ?? ''),
    allowed: row.allowed !== false,
    allowed_sizes: Array.isArray(row.allowed_sizes) ? row.allowed_sizes.map(String) : null,
  }
}

async function getProductAddonsAdmin(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  return (await productAddonRows(db, shop_id)).map(productAddonRow)
}

/** One save for a product: `{ addonId: [sizes that still offer it] }`. An empty list
 *  switches that add-on off for the product, which is what the console means by off. */
async function saveProductAddons(db, { product_id, allowed, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const wanted = allowed && typeof allowed === 'object' ? allowed : {}
  const existing = (await productAddonRows(db, shop_id)).filter((row) => String(row.product_id) === String(product_id))
  const byAddon = new Map(existing.map((row) => [String(row.addon_id), row]))
  let written = 0
  for (const [addonId, sizes] of Object.entries(wanted)) {
    const list = (Array.isArray(sizes) ? sizes : []).map(String)
    const rowId = `${String(shop_id)}_${String(product_id)}_${String(addonId)}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 36)
    const data = { shop_id: String(shop_id), product_id: String(product_id), addon_id: String(addonId), allowed: list.length > 0, allowed_sizes: list }
    const current = byAddon.get(String(addonId))
    if (current) await db.update(PRODUCT_ADDONS, String(current.$id ?? current.id), data)
    else await db.create(PRODUCT_ADDONS, rowId, data)
    written += 1
  }
  return written
}

async function setAddonEnglish(db, { id, name_en, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('addons', String(id))
  if (!row || String(row.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such add-on.')
  await db.update('addons', String(id), { name_en: name_en ? String(name_en).trim() : null })
  return adminListAddons(db, { shop_id, user_id })
}

/** The menu's read: the two shop rules and the per-product rows, by slug. Public. */
async function menuAddonRules(db, { slug, admin, user_id }) {
  const shopId = String(slug ?? '')
  if (admin) await requireRole(db, shopId, user_id, MANAGE_ROLES)
  const settings = addonSettingsOf(await addonSettingsRow(db, shopId))
  const rows = await productAddonRows(db, shopId)
  return { blocked_sizes: settings.blocked_sizes, products_off: settings.products_off, rules: rows.map(productAddonRow) }
}

/** What saving this count would delete, without saving: the tables that go and the
 *  ones kept because someone is sitting at them. */
async function tableCountPreview(db, { count, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const target = Math.max(0, Math.floor(num(count)))
  const tables = await db.list('shop_tables', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderAsc', attribute: 'table_number' },
    { method: 'limit', values: [500] },
  ])
  const open = await db.list('table_sessions', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'status', values: ['open'] },
  ])
  const openNumbers = new Set(open.map((session) => num(session.table_number)))
  const to_delete = tables.filter((t) => num(t.table_number) > target && !openNumbers.has(num(t.table_number))).map((t) => num(t.table_number))
  const kept_open = tables.filter((t) => num(t.table_number) > target && openNumbers.has(num(t.table_number))).map((t) => num(t.table_number))
  return { current: tables.length, count: target, to_delete, kept_open }
}

async function createAddon(db, { shop_id, name, name_en, price, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const label = String(name ?? '').trim()
  if (!label) throw new ApiError('name-required', 'An add-on needs a name.')
  const amount = num(price)
  if (!(amount > 0)) throw new ApiError('price-required', 'An add-on needs a price.')
  const rows = await db.list('addons', [
    { method: 'equal', attribute: 'shop_id', values: [String(shop_id)] },
    { method: 'limit', values: [500] },
  ])
  const sort = rows.reduce((max, row) => Math.max(max, num(row.sort)), 0) + 1
  const created = await db.create('addons', newId(), {
    shop_id: String(shop_id),
    name_ar: label,
    name_en: name_en ? String(name_en).trim() : null,
    price: Math.round(amount * 100) / 100,
    active: true,
    sort,
  })
  return String(created.$id ?? created.id)
}

async function updateAddon(db, { shop_id, id, name, name_en, price, is_active, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('addons', String(id))
  if (!row || String(row.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such add-on.')
  const patch = {}
  if (name !== undefined && String(name).trim()) patch.name_ar = String(name).trim()
  if (name_en !== undefined) patch.name_en = name_en ? String(name_en).trim() : null
  if (price !== undefined) {
    const amount = num(price)
    if (!(amount > 0)) throw new ApiError('price-required', 'An add-on needs a price.')
    patch.price = Math.round(amount * 100) / 100
  }
  if (is_active !== undefined) patch.active = Boolean(is_active)
  await db.update('addons', String(id), patch)
  return { saved: true, id: String(id) }
}

async function deleteAddon(db, { shop_id, id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('addons', String(id))
  if (!row || String(row.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such add-on.')
  await db.remove('addons', String(id))
  return 1
}

async function setProductActive(db, { product_id, is_active, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const updated = await db.update('items', String(product_id), { active: Boolean(is_active) })
  return [await catalogRow(db, shop_id, updated, updated.unit)]
}

async function setProductPosition(db, { product_id, position, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const siblings = await db.list('items', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'category_id', values: [String(item.category_id)] },
    { method: 'orderAsc', attribute: 'sort' },
  ])
  const ordered = siblings.filter((row) => String(row.$id ?? row.id) !== String(product_id))
  const wanted = position == null ? ordered.length : Math.max(0, Math.min(ordered.length, Math.floor(num(position)) - 1))
  ordered.splice(wanted, 0, item)
  for (let index = 0; index < ordered.length; index += 1) {
    await db.update('items', String(ordered[index].$id ?? ordered[index].id), { sort: index + 1 })
  }
  return [await catalogRow(db, shop_id, item, item.unit)]
}

async function setProductEnglish(db, { product_id, name_en, ingredients_en, en_reviewed, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const item = await db.get('items', String(product_id))
  if (!item || String(item.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such product.')
  const updated = await db.update('items', String(product_id), { name_en: name_en ? String(name_en) : null })
  return [await catalogRow(db, shop_id, updated, updated.unit)]
}

async function listCategoriesAdmin(db, { shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, null)
  const rows = await db.list('categories', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderAsc', attribute: 'sort' },
  ])
  return rows.map((row) => ({
    id: String(row.$id ?? row.id),
    name: String(row.name_ar ?? ''),
    name_en: row.name_en ?? null,
    image_url: null,
    sort_order: num(row.sort),
    is_active: row.active !== false,
  }))
}

async function upsertCategory(db, { id, name, name_en, sort_order, is_active, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const title = String(name ?? '').trim()
  if (!title) throw new ApiError('name-required', 'No category name.')
  const rows = await db.list('categories', [{ method: 'equal', attribute: 'shop_id', values: [shop_id] }])
  const data = {
    shop_id,
    name_ar: title,
    name_en: name_en ? String(name_en) : null,
    sort: sort_order == null ? rows.length + 1 : Math.floor(num(sort_order)),
    active: is_active === undefined || is_active === null ? true : Boolean(is_active),
  }
  const rowId = id ? String(id) : `${shop_id}_cat_${Date.now().toString(36)}`
  const existing = await db.get('categories', rowId)
  if (existing) await db.update('categories', rowId, data)
  else await db.create('categories', rowId, data)
  return await listCategoriesAdmin(db, { shop_id, user_id })
}

/** Stopping or restoring a category is one field. It never runs the category form's
 *  checks: a shop's own ids and its missing English name are not a reason to refuse it. */
async function setCategoryActive(db, { id, is_active, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('categories', String(id))
  if (!row || String(row.shop_id) !== String(shop_id)) throw new ApiError('not-found', 'No such category.')
  await db.update('categories', String(id), { active: is_active === true })
  return await listCategoriesAdmin(db, { shop_id, user_id })
}

async function deleteCategory(db, { id, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const items = await db.list('items', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'equal', attribute: 'category_id', values: [String(id)] },
  ])
  if (items.length) throw new ApiError('category-not-empty', 'This category still has products.')
  await db.remove('categories', String(id))
  return await listCategoriesAdmin(db, { shop_id, user_id })
}

async function moveCategory(db, { id, direction, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  const rows = await db.list('categories', [
    { method: 'equal', attribute: 'shop_id', values: [shop_id] },
    { method: 'orderAsc', attribute: 'sort' },
  ])
  const index = rows.findIndex((row) => String(row.$id ?? row.id) === String(id))
  const target = index + (num(direction) < 0 ? -1 : 1)
  if (index >= 0 && target >= 0 && target < rows.length) {
    const a = rows[index]
    const b = rows[target]
    await db.update('categories', String(a.$id ?? a.id), { sort: num(b.sort) })
    await db.update('categories', String(b.$id ?? b.id), { sort: num(a.sort) })
  }
  return await listCategoriesAdmin(db, { shop_id, user_id })
}

async function setCategoryEnglish(db, { id, name_en, shop_id, user_id }) {
  await requireRole(db, shop_id, user_id, MANAGE_ROLES)
  await db.update('categories', String(id), { name_en: name_en ? String(name_en) : null })
  return await listCategoriesAdmin(db, { shop_id, user_id })
}

/* ---- the shop's look: colour, logo, cover, sub-colours and the QR poster layout ---- */

const HEX = /^#[0-9a-fA-F]{6}$/

function parseJson(text) {
  if (!text || typeof text !== 'string') return null
  try { return JSON.parse(text) } catch { return null }
}

function themeState(shop) {
  const overrides = parseJson(shop.theme_overrides)
  return {
    shop_id: String(shop.$id ?? shop.id),
    brand_color: HEX.test(String(shop.brand_color ?? '')) ? String(shop.brand_color).toLowerCase() : null,
    logo_url: shop.logo_url ?? null,
    cover_url: shop.cover_url ?? null,
    theme_overrides: overrides && typeof overrides === 'object' && !Array.isArray(overrides) && Object.keys(overrides).length ? overrides : null,
  }
}

async function platformShopThemeState(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shops = await db.list('shops', [{ method: 'limit', values: [200] }])
  return shops.map(themeState)
}

async function platformSetShopTheme(db, params) {
  await requirePlatformAdmin(db, params.user_id)
  const shopId = String(params.p_shop_id ?? '')
  const shop = shopId ? await db.get('shops', shopId) : null
  if (!shop) throw new ApiError('not-found', 'No such shop.')
  const color = params.p_brand_color == null || params.p_brand_color === '' ? null : String(params.p_brand_color).trim()
  if (color && !HEX.test(color)) throw new ApiError('bad-color', 'The colour has to look like #1e5f9e.')
  const url = (value, label) => {
    const out = value == null || value === '' ? null : String(value).trim().slice(0, 500)
    if (out && !/^https:\/\//i.test(out)) throw new ApiError('bad-url', `The ${label} has to be a link that starts with https.`)
    return out
  }
  let overrides = null
  if (params.p_theme_overrides && typeof params.p_theme_overrides === 'object' && !Array.isArray(params.p_theme_overrides)) {
    const clean = {}
    for (const [key, value] of Object.entries(params.p_theme_overrides).slice(0, 60)) {
      if (!/^[a-z0-9-]{1,32}$/.test(key)) throw new ApiError('bad-color', 'Unknown colour slot.')
      if (typeof value !== 'string' || !HEX.test(value)) throw new ApiError('bad-color', 'Each colour has to look like #1e5f9e.')
      clean[key] = value.toLowerCase()
    }
    overrides = Object.keys(clean).length ? clean : null
  }
  const saved = await db.update('shops', shopId, {
    brand_color: color ? color.toLowerCase() : null,
    logo_url: url(params.p_logo_url, 'logo'),
    cover_url: url(params.p_cover_url, 'cover'),
    theme_overrides: overrides ? JSON.stringify(overrides) : null,
  })
  return themeState(saved)
}

async function platformShopPosterLayout(db, { p_shop_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shop = await db.get('shops', String(p_shop_id ?? ''))
  if (!shop) throw new ApiError('not-found', 'No such shop.')
  return parseJson(shop.poster_layout)
}

async function platformSaveShopPosterLayout(db, { p_shop_id, p_layout, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shop = await db.get('shops', String(p_shop_id ?? ''))
  if (!shop) throw new ApiError('not-found', 'No such shop.')
  const text = p_layout && typeof p_layout === 'object' ? JSON.stringify(p_layout) : null
  if (text && text.length > 3900) throw new ApiError('too-big', 'The layout is too large.')
  await db.update('shops', String(p_shop_id), { poster_layout: text })
  return null
}



/* =====================================================================
 * Drivers: one link per order, no login, one order and nothing else.
 *
 * The owner mints a link for a delivery order and sends it to the driver. The row
 * holds the SHA-256 of the token, never the token, so a link that is lost is replaced
 * rather than read back. Opening the link is the only credential the driver needs:
 * it resolves to that one order and cannot reach any other.
 * ===================================================================== */

const DRIVER_LINK_HOURS = 24
const DRIVER_OPENS_PER_HOUR = 60
const DRIVER_LIVE_STATUSES = ['new', 'preparing', 'ready', 'on_the_way']

async function tokenHash(token) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token ?? '')))
  return Array.from(new Uint8Array(bytes)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function driverLinkActive(row, at = Date.now()) {
  if (!row || row.revoked_at) return false
  const ends = Date.parse(String(row.expires_at ?? ''))
  return Number.isFinite(ends) ? ends > at : false
}

async function createDriverLink(db, { p_order_id, user_id }) {
  const orderId = String(p_order_id ?? '')
  const order = orderId ? await db.get('orders', orderId) : null
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  await requireRole(db, order.shop_id, user_id, MANAGE_ROLES)
  const status = LEGACY_STATUS_ALIASES[order.status] ?? String(order.status ?? '')
  if (!DRIVER_LIVE_STATUSES.includes(status)) {
    throw new ApiError('order-finished', 'الطلب ده خلص، مش محتاج لينك سواق.')
  }
  const existing = await db.get('driver_links', orderId)
  const now = new Date()
  if (driverLinkActive(existing, now.getTime())) {
    await db.update('driver_links', orderId, { revoked_at: now.toISOString() })
  }
  const token = newToken()
  const data = {
    order_id: orderId,
    shop_id: String(order.shop_id ?? ''),
    token_hash: await tokenHash(token),
    created_at: now.toISOString(),
    created_by: String(user_id ?? ''),
    expires_at: new Date(now.getTime() + DRIVER_LINK_HOURS * 3600 * 1000).toISOString(),
    first_opened_at: null,
    last_opened_at: null,
    opens: 0,
    opens_window_start: null,
    revoked_at: null,
    started_at: null,
    delivered_at: null,
  }
  if (existing) await db.update('driver_links', orderId, data)
  else await db.create('driver_links', orderId, data)
  return { token, expires_at: data.expires_at }
}

async function driverLinkState(db, { p_order_id, user_id }) {
  const orderId = String(p_order_id ?? '')
  const order = orderId ? await db.get('orders', orderId) : null
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  await requireRole(db, order.shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('driver_links', orderId)
  if (!row) return { active: false, first_opened_at: null }
  return {
    active: driverLinkActive(row),
    created_at: row.created_at ?? null,
    expires_at: row.expires_at ?? null,
    first_opened_at: row.first_opened_at ?? null,
  }
}

async function revokeDriverLink(db, { p_order_id, user_id }) {
  const orderId = String(p_order_id ?? '')
  const order = orderId ? await db.get('orders', orderId) : null
  if (!order) throw new ApiError('not-found', 'الطلب مش موجود.')
  await requireRole(db, order.shop_id, user_id, MANAGE_ROLES)
  const row = await db.get('driver_links', orderId)
  if (!driverLinkActive(row)) return 0
  await db.update('driver_links', orderId, { revoked_at: nowIso() })
  return 1
}

async function driverLinkRow(db, token) {
  const clean = String(token ?? '').trim()
  if (!clean) return null
  const rows = await db.list('driver_links', [
    { method: 'equal', attribute: 'token_hash', values: [await tokenHash(clean)] },
    { method: 'limit', values: [1] },
  ])
  return rows[0] ?? null
}

/** Counts this open, and answers whether the link has been hammered in the last hour. */
async function countDriverOpen(db, row) {
  const now = Date.now()
  const started = row.opens_window_start ? Date.parse(String(row.opens_window_start)) : 0
  const fresh = !started || now - started > 3600 * 1000
  const opens = fresh ? 1 : num(row.opens) + 1
  const data = {
    opens,
    opens_window_start: fresh ? new Date(now).toISOString() : String(row.opens_window_start),
    last_opened_at: new Date(now).toISOString(),
  }
  if (!row.first_opened_at) data.first_opened_at = new Date(now).toISOString()
  await db.update('driver_links', String(row.$id ?? row.id), data)
  return opens > DRIVER_OPENS_PER_HOUR
}

/** The one order a driver may see, in the shape the driver page reads. */
async function driverOrderPayload(db, order) {
  const orderId = String(order.$id ?? order.id)
  const items = await db.list('order_items', [
    { method: 'equal', attribute: 'order_id', values: [orderId] },
    { method: 'limit', values: [200] },
  ])
  const delivery = await db.get('order_delivery', orderId)
  const shop = await db.get('shops', String(order.shop_id ?? ''))
  return {
    display_code: String(order.display_code ?? ''),
    status: LEGACY_STATUS_ALIASES[order.status] ?? String(order.status ?? ''),
    shop_name: String(shop?.name_ar ?? ''),
    shop_logo: shop?.logo_url ?? null,
    shop_phone: shop?.phone ?? null,
    customer_name: order.customer_name ?? delivery?.customer_name ?? null,
    customer_phone: order.customer_phone ?? delivery?.customer_phone ?? null,
    customer_address: order.customer_address ?? delivery?.customer_address ?? null,
    delivery_area: delivery?.delivery_area ?? null,
    delivery_fee: delivery?.delivery_fee == null ? null : num(delivery.delivery_fee),
    total_amount: num(order.total_amount),
    payment_method: delivery?.payment_method ?? order.payment_method ?? null,
    location: parseObject(delivery?.location, null),
    requested_for: delivery?.requested_for ?? null,
    expires_at: null,
    items: items.map((item) => ({
      name: String(item.product_name_snapshot ?? ''),
      size: item.size ?? null,
      quantity: num(item.quantity),
      unit_price: num(item.unit_price),
      subtotal: num(item.subtotal),
      notes: item.notes ?? null,
      addons: parseObject(item.addons, []),
    })),
  }
}

async function driverLinkView(db, { p_token }) {
  const row = await driverLinkRow(db, p_token)
  if (!driverLinkActive(row)) return { ok: false, reason: 'invalid' }
  if (await countDriverOpen(db, row)) return { ok: false, reason: 'throttled' }
  const order = await db.get('orders', String(row.order_id))
  if (!order) return { ok: false, reason: 'invalid' }
  const payload = await driverOrderPayload(db, order)
  payload.expires_at = row.expires_at ?? null
  return { ok: true, order: payload }
}

async function driverLinkStart(db, { p_token }) {
  const row = await driverLinkRow(db, p_token)
  if (!driverLinkActive(row)) return { ok: false, reason: 'invalid' }
  const order = await db.get('orders', String(row.order_id))
  if (!order) return { ok: false, reason: 'invalid' }
  const status = LEGACY_STATUS_ALIASES[order.status] ?? String(order.status ?? '')
  if (status === 'on_the_way' || status === 'delivered') return { ok: true, status }
  if (status !== 'ready') return { ok: false, reason: 'not_ready', status }
  await db.update('orders', String(order.$id ?? order.id), { status: 'on_the_way', updated_at: nowIso() })
  await db.update('driver_links', String(row.$id ?? row.id), { started_at: nowIso() })
  return { ok: true, status: 'on_the_way' }
}

async function driverLinkDelivered(db, { p_token }) {
  const row = await driverLinkRow(db, p_token)
  if (!driverLinkActive(row)) return { ok: false, reason: 'invalid' }
  const order = await db.get('orders', String(row.order_id))
  if (!order) return { ok: false, reason: 'invalid' }
  const status = LEGACY_STATUS_ALIASES[order.status] ?? String(order.status ?? '')
  if (status === 'delivered') {
    return { ok: true, status, delivered_at: row.delivered_at ?? nowIso() }
  }
  if (status !== 'on_the_way') return { ok: false, reason: 'not_on_the_way', status }
  const at = nowIso()
  await db.update('orders', String(order.$id ?? order.id), { status: 'delivered', updated_at: at })
  await db.update('driver_links', String(row.$id ?? row.id), { delivered_at: at })
  return { ok: true, status: 'delivered', delivered_at: at }
}

/* =====================================================================
 * Platform settings: one row per key, written only by the function.
 *
 * The ceiling on a shop's tables, the ceiling on delivery orders per hour and the
 * captcha keys live here. A shop never reads this table directly; every reader goes
 * through an operation that has already checked who is asking.
 * ===================================================================== */

/** Appwrite row ids take letters, digits, dot, hyphen and underscore, so a readable
 *  key like `table_limit:<shop>` is stored under a safe id and keeps its name in `key`. */
function settingId(key) {
  return String(key).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 36)
}

async function settingRow(db, key) {
  return await db.get('platform_settings', settingId(key))
}

async function settingNumber(db, key, fallback) {
  const row = await settingRow(db, key)
  if (!row) return fallback
  const value = Number(row.value)
  return Number.isFinite(value) ? value : fallback
}

async function saveSetting(db, key, value, userId) {
  const data = { value: String(value ?? ''), updated_at: nowIso(), updated_by: String(userId ?? '') }
  const existing = await settingRow(db, key)
  if (existing) await db.update('platform_settings', settingId(key), data)
  else await db.create('platform_settings', settingId(key), { key: String(key), ...data })
  return data
}

/** Ten tables unless the platform says otherwise, and never below what a shop already
 *  has: a ceiling that arrived after the shop built its room must not lock it out. */
const TABLE_LIMIT_DEFAULT = 10

async function tableCeiling(db, shopId) {
  const set = await settingNumber(db, `table_limit:${shopId}`, null)
  const tables = await db.list('shop_tables', [
    { method: 'equal', attribute: 'shop_id', values: [String(shopId)] },
    { method: 'limit', values: [500] },
  ])
  const count = tables.length
  const platformLimit = set == null ? null : Math.round(set)
  const entitlements = await shopEntitlements(db, shopId)
  const planLimit = entitlements.max_tables > 0 ? entitlements.max_tables : null
  const limits = [platformLimit, planLimit].filter((value) => value != null)
  const ceiling = limits.length
    ? Math.min(...limits, Math.max(...limits, count))
    : Math.max(TABLE_LIMIT_DEFAULT, count)
  return {
    limit: platformLimit, plan_limit: planLimit, ceiling,
    isDefault: set == null && planLimit == null, count,
    plan_code: entitlements.plan_code ?? null,
  }
}

/** The shop's own view: the number it may not pass, as one number. Staff only. */
async function adminTableLimit(db, { p_shop_id, user_id }) {
  const shopId = String(p_shop_id ?? '')
  await requireRole(db, shopId, user_id, null)
  const state = await tableCeiling(db, shopId)
  return state.ceiling
}

/** The platform's view of one shop: what it set, the line in force, and what the shop uses. */
async function platformTableLimit(db, { p_shop_id, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shopId = String(p_shop_id ?? '')
  if (!shopId) throw new ApiError('shop-required', 'مفيش محل.')
  return await tableCeiling(db, shopId)
}

async function platformSetTableLimit(db, { p_shop_id, p_limit, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const shopId = String(p_shop_id ?? '')
  if (!shopId) throw new ApiError('shop-required', 'مفيش محل.')
  const limit = Math.round(num(p_limit))
  if (!Number.isFinite(limit) || limit < 0 || limit > 200) {
    throw new ApiError('bad-limit', 'الحد لازم يكون رقم من 0 لـ 200 طاولة.')
  }
  await saveSetting(db, `table_limit:${shopId}`, limit, user_id)
  const state = await tableCeiling(db, shopId)
  return { limit: state.limit ?? limit, count: state.count }
}

const DELIVERY_CAP_DEFAULT = 20

async function deliveryCapState(db) {
  const perHour = Math.max(0, Math.round(await settingNumber(db, 'delivery_cap_per_hour', DELIVERY_CAP_DEFAULT)))
  const since = new Date(Date.now() - 3600 * 1000).toISOString()
  const recent = await db.list('orders', [
    { method: 'equal', attribute: 'channel', values: ['delivery'] },
    { method: 'greaterThanEqual', attribute: 'created_at', values: [since] },
    { method: 'limit', values: [500] },
  ])
  const perShop = {}
  for (const order of recent) {
    const shopId = String(order.shop_id ?? '')
    if (!shopId) continue
    perShop[shopId] = (perShop[shopId] ?? 0) + 1
  }
  return { per_hour: perHour, last_hour: recent.length, per_shop: perShop }
}

async function platformDeliveryCap(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  return await deliveryCapState(db)
}

async function platformSetDeliveryCap(db, { p_per_hour, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const value = Math.round(num(p_per_hour))
  if (!Number.isFinite(value) || value < 0 || value > 500) {
    throw new ApiError('bad-cap', 'الحد لازم يكون رقم من 0 لـ 500. صفر معناه مفتوح.')
  }
  await saveSetting(db, 'delivery_cap_per_hour', value, user_id)
  return await deliveryCapState(db)
}

/* =====================================================================
 * Security: what the platform owner is told about sign-ins, and the two switches
 * that belong to it. An alert is written by the page that made the attempt, because
 * the auth provider keeps no per-attempt history this database can read.
 * ===================================================================== */

function alertRow(row) {
  return {
    id: String(row.$id ?? row.id ?? ''),
    kind: String(row.kind ?? ''),
    severity: ['info', 'warning', 'critical'].includes(String(row.severity)) ? String(row.severity) : 'info',
    shop_id: row.shop_id ?? null,
    title: String(row.title ?? ''),
    detail: String(row.detail ?? ''),
    email: row.email ?? null,
    user_agent: row.user_agent ?? null,
    created_at: String(row.created_at ?? ''),
    seen: row.seen === true,
  }
}

async function writeAlert(db, data) {
  const id = newId()
  const row = {
    kind: String(data.kind ?? ''),
    severity: ['info', 'warning', 'critical'].includes(String(data.severity)) ? String(data.severity) : 'info',
    shop_id: data.shop_id ? String(data.shop_id) : null,
    title: String(data.title ?? ''),
    detail: String(data.detail ?? '').slice(0, 600),
    email: data.email ? String(data.email).slice(0, 200) : null,
    user_agent: data.user_agent ? String(data.user_agent).slice(0, 400) : null,
    created_at: nowIso(),
    seen: false,
  }
  await db.create('security_alerts', id, row)
  return alertRow({ $id: id, ...row })
}

/** A sign-in that succeeded. The account is the caller, never a name the page sends. */
async function logSignIn(db, { p_user_agent, user_id }) {
  if (!user_id) return { logged: false }
  let email = null
  try {
    const user = await db.userById(user_id)
    email = user?.email ? String(user.email) : null
  } catch {
    email = null
  }
  await writeAlert(db, {
    kind: 'sign_in',
    severity: 'info',
    title: 'دخول جديد',
    detail: email ? `دخول لحساب ${email}` : 'دخول لحساب',
    email,
    user_agent: p_user_agent ?? null,
  })
  return { logged: true }
}

/** A sign-in that was refused. Only the address is kept, never the password. */
async function logSignInFailed(db, { p_email, p_user_agent }) {
  const email = String(p_email ?? '').trim().slice(0, 200)
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { logged: false }
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const [recent, hour] = await Promise.all([
    db.list('security_alerts', [
      { method: 'equal', attribute: 'kind', values: ['sign_in_failed'] },
      { method: 'equal', attribute: 'email', values: [email] },
      { method: 'greaterThanEqual', attribute: 'created_at', values: [since] },
      { method: 'limit', values: [1] },
    ]),
    db.list('security_alerts', [
      { method: 'equal', attribute: 'kind', values: ['sign_in_failed'] },
      { method: 'greaterThanEqual', attribute: 'created_at', values: [hourAgo] },
      { method: 'limit', values: [200] },
    ]),
  ])
  if (recent.length) return { logged: false, reason: 'recent' }
  if (hour.length >= 50) return { logged: false, reason: 'cap' }
  await writeAlert(db, {
    kind: 'sign_in_failed',
    severity: 'warning',
    title: 'محاولة دخول فاشلة',
    detail: `محاولة دخول بكلمة سر غلط على ${email}`,
    email,
    user_agent: p_user_agent ?? null,
  })
  return { logged: true }
}

async function platformSecurityAlerts(db, { p_limit, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const limit = Math.min(Math.max(Math.round(num(p_limit) || 30), 1), 100)
  const rows = await db.list('security_alerts', [
    { method: 'orderDesc', attribute: 'created_at' },
    { method: 'limit', values: [limit] },
  ])
  const unseen = await db.count('security_alerts', [{ method: 'equal', attribute: 'seen', values: [false] }])
  return { alerts: rows.map(alertRow), unseen }
}

async function platformMarkAlertsSeen(db, { p_ids, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const ids = Array.isArray(p_ids) ? p_ids.map((id) => String(id)).slice(0, 200) : []
  const targets = ids.length
    ? ids
    : (await db.list('security_alerts', [
        { method: 'equal', attribute: 'seen', values: [false] },
        { method: 'limit', values: [200] },
      ])).map((row) => String(row.$id ?? row.id))
  let marked = 0
  for (const id of targets) {
    try {
      await db.update('security_alerts', id, { seen: true })
      marked += 1
    } catch {
      // an id that no longer exists is not a failure of the ones that do
    }
  }
  return marked
}

async function captchaStateOf(db) {
  const siteKey = String((await settingRow(db, 'captcha_site_key'))?.value ?? '')
  const secret = String((await settingRow(db, 'captcha_secret'))?.value ?? '')
  const row = await settingRow(db, 'captcha_site_key')
  return {
    enabled: Boolean(siteKey && secret),
    site_key: siteKey,
    has_secret: Boolean(secret),
    updated_at: row?.updated_at ?? null,
  }
}

async function platformCaptchaState(db, { user_id }) {
  await requirePlatformAdmin(db, user_id)
  return await captchaStateOf(db)
}

/** The secret is written, never read back. Empty keys switch the check off. */
async function platformSetCaptcha(db, { p_site_key, p_secret, user_id }) {
  await requirePlatformAdmin(db, user_id)
  const siteKey = String(p_site_key ?? '').trim().slice(0, 200)
  const secret = String(p_secret ?? '').trim().slice(0, 400)
  if (!siteKey && !secret) {
    await saveSetting(db, 'captcha_site_key', '', user_id)
    await saveSetting(db, 'captcha_secret', '', user_id)
    return await captchaStateOf(db)
  }
  if (!siteKey || !secret) {
    throw new ApiError('captcha-incomplete', 'المفاتيح ناقصة: اكتب الـsite key والـsecret key مع بعض.')
  }
  await saveSetting(db, 'captcha_site_key', siteKey, user_id)
  await saveSetting(db, 'captcha_secret', secret, user_id)
  return await captchaStateOf(db)
}

/* =====================================================================
 * The visitor's menu, read once on the server.
 *
 * The menu page used to ask for the shop, the catalogue, the categories, the add-ons
 * and the size labels in five separate reads from the browser. One operation answers
 * all five, and the same shop row answers the single reads the older screens still use.
 * ===================================================================== */

const MENU_SIZE_LABELS = [
  { label_ar: 'كيلو', label_en: 'kg' },
  { label_ar: 'نصف كيلو', label_en: 'half kg' },
  { label_ar: 'طبق', label_en: 'plate' },
]

/** A shop by its slug, and by its row id too: the console passes the id it already has. */
async function shopBySlugRow(db, slug) {
  const clean = String(slug ?? '').trim()
  if (!clean) return null
  try {
    const byId = await db.get('shops', clean)
    if (byId) return byId
  } catch {
    // not a row id: fall through to the slug column
  }
  const rows = await db.list('shops', [
    { method: 'equal', attribute: 'slug', values: [clean] },
    { method: 'limit', values: [1] },
  ])
  return rows[0] ?? null
}

function shopPublicRow(shop, slug) {
  return {
    id: String(shop.$id ?? shop.id ?? ''),
    slug: String(shop.slug ?? slug ?? ''),
    name_ar: String(shop.name_ar ?? ''),
    name_en: shop.name_en ?? null,
    description: null,
    description_en: null,
    phone: shop.phone ?? null,
    phone_alt: shop.phone_alt ?? null,
    whatsapp: shop.whatsapp ?? null,
    address: shop.address_ar ?? null,
    branches: shop.branches ?? null,
    address_en: shop.address_en ?? null,
    map_url: null,
    latitude: shop.latitude == null ? null : num(shop.latitude),
    longitude: shop.longitude == null ? null : num(shop.longitude),
    timezone: String(shop.timezone ?? 'Africa/Cairo'),
    currency: String(shop.currency ?? 'EGP'),
    currency_label: 'جنيه',
    brand_color: shop.brand_color ?? null,
    logo_url: shop.logo_url ?? null,
    cover_url: shop.cover_url ?? null,
    theme_overrides: parseObject(shop.theme_overrides, null),
  }
}

/** Everything the menu page needs, in one answer, built from the shop's own rows. */
async function menuParts(db, shop, { includeLocked = false } = {}) {
  const shopId = String(shop.$id ?? shop.id ?? '')
  const [categoryRows, itemRows, priceRows, addonRows] = await Promise.all([
    db.list('categories', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'orderAsc', attribute: 'sort' },
      { method: 'limit', values: [200] },
    ]),
    db.list('items', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'orderAsc', attribute: 'sort' },
      { method: 'limit', values: [500] },
    ]),
    db.list('prices', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'orderDesc', attribute: 'date' },
      { method: 'limit', values: [2000] },
    ]),
    db.list('addons', [
      { method: 'equal', attribute: 'shop_id', values: [shopId] },
      { method: 'orderAsc', attribute: 'sort' },
      { method: 'limit', values: [500] },
    ]).catch(() => []),
  ])

  // Today is the shop's day, not the server's: the newest row dated on or before it.
  const today = tradingDate()
  const latest = new Map()
  for (const row of priceRows) {
    const itemId = String(row.item_id)
    const date = String(row.date ?? '')
    if (date > today) continue
    const seen = latest.get(itemId)
    if (!seen || String(seen.date) < date) latest.set(itemId, row)
  }

  const categories = categoryRows.map((row, index) => ({
    id: String(row.$id ?? row.id),
    name: String(row.name_ar ?? ''),
    name_en: row.name_en ?? null,
    image_url: row.image_url ?? null,
    sort_order: num(row.sort ?? index),
    is_active: row.active !== false,
  }))

  // A product over the plan's products line is off the customer's menu but stays in the
  // shop's own list, marked, so the owner can see what a downgrade took out of the window.
  const lockedProducts = new Set(includeLocked ? [] : (await planLock(db, shopId)).lockedProducts)
  const catalog = []
  itemRows.filter((row) => !lockedProducts.has(String(row.$id ?? row.id))).forEach((row, itemIndex) => {
    const itemId = String(row.$id ?? row.id)
    const price = latest.get(itemId)
    const category = categories.find((entry) => entry.id === String(row.category_id ?? ''))
    const unit = String(row.unit ?? 'كيلو')
    const halfLabel = unit === 'طبق' ? null : 'نصف كيلو'
    const base = {
      product_id: itemId,
      product_name: String(row.name_ar ?? ''),
      product_name_en: row.name_en ?? null,
      ingredients: row.notes_ar ?? null,
      ingredients_en: null,
      category_id: String(row.category_id ?? ''),
      category_name: category?.name ?? '',
      category_name_en: category?.name_en ?? null,
      subcategory_id: null,
      subcategory_name: null,
      product_sort_order: num(row.sort ?? itemIndex),
      image_url: row.image_url ?? null,
      is_active: row.active !== false,
      product_is_active: row.active !== false,
      seasonal_price: row.seasonal_price === true,
      en_reviewed: false,
    }
    catalog.push({
      ...base,
      size: unit,
      unit_price: price ? num(price.price) : 0,
      size_sort_order: 0,
      unavailable: !price || price.available === false,
    })
    if (halfLabel && price && price.half_price != null) {
      catalog.push({
        ...base,
        size: halfLabel,
        unit_price: num(price.half_price),
        size_sort_order: 1,
        unavailable: price.available === false,
      })
    }
  })

  const addons = addonRows
    .filter((row) => row.active !== false)
    .map((row) => ({
      id: String(row.$id ?? row.id),
      name: String(row.name_ar ?? ''),
      name_en: row.name_en ?? null,
      price: num(row.price),
      sort_order: num(row.sort),
    }))

  return { categories, catalog, addons }
}

async function getMenuBundle(db, { p_slug }) {
  const shop = await shopBySlugRow(db, p_slug)
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  await assertShopServing(db, shop.$id ?? shop.id)
  const parts = await menuParts(db, shop)
  const shopRow = shopPublicRow(shop, p_slug)
  shopRow.orders_enabled = await shopOrdersEnabled(db, shop.$id ?? shop.id)
  return {
    shop: shopRow,
    catalog: parts.catalog,
    categories: parts.categories,
    addons: parts.addons,
    size_labels: MENU_SIZE_LABELS,
  }
}

async function getShopBySlug(db, { p_slug }) {
  const shop = await shopBySlugRow(db, p_slug)
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  await assertShopServing(db, shop.$id ?? shop.id)
  return shopPublicRow(shop, p_slug)
}

async function getMenuCatalogV2(db, { p_shop_id, p_slug }) {
  const shop = p_shop_id ? await shopBySlugRow(db, p_shop_id) : await shopBySlugRow(db, p_slug)
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  await assertShopServing(db, shop.$id ?? shop.id)
  const parts = await menuParts(db, shop)
  return parts.catalog
}

/** The public category list: the active ones only, in the shop's own order. */
async function getMenuCategories(db, { p_shop_id, p_slug }) {
  const shop = p_shop_id ? await shopBySlugRow(db, p_shop_id) : await shopBySlugRow(db, p_slug)
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  await assertShopServing(db, shop.$id ?? shop.id)
  const parts = await menuParts(db, shop)
  return parts.categories.filter((category) => category.is_active)
}

/** What a visitor's page may know about a shop: whether it is open, and why not.
 *  No amount, no note, no billing date: those belong to the shop and the platform. */
async function getShopStateBySlug(db, { p_slug }) {
  const shop = await shopBySlugRow(db, p_slug)
  if (!shop) throw new ApiError('not-found', 'المحل مش موجود.')
  const shopId = String(shop.$id ?? shop.id ?? '')
  const serving = await shopServingState(db, shopId)
  const raw = String(serving.sub?.status ?? 'active')
  const status = ['active', 'expired', 'suspended'].includes(raw) ? raw : 'expired'
  // The grace still shows the shop; past it the shop is not served at all.
  const available = shop.active !== false && serving.state !== 'past_due'
  return {
    shop_id: shopId,
    subscription_status: status,
    state: serving.state,
    available,
    grace_ends_on: serving.grace?.grace_ends_on ?? null,
    is_active: shop.active !== false && status === 'active',
    orders_enabled: available ? await shopOrdersEnabled(db, shopId) : false,
  }
}

/* ---- the day's prices, written on the server ---- */

/** The owner saves the day's prices. Every line is checked here: a price is money, so
 *  the browser sends what it typed and the server decides what is stored. */
async function saveDailyPrices(db, { p_shop_id, p_date, p_rows, user_id }) {
  const shopId = String(p_shop_id ?? '')
  if (!shopId) throw new ApiError('shop-required', 'مفيش محل.')
  await requireRole(db, shopId, user_id, MANAGE_ROLES)
  const date = String(p_date ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError('bad-date', 'التاريخ مش مظبوط.')
  const rows = Array.isArray(p_rows) ? p_rows : []
  if (!rows.length) throw new ApiError('empty-prices', 'مفيش أسعار في الطلب.')
  if (rows.length > 500) throw new ApiError('too-many-prices', 'الأسعار أكتر من اللازم في مرة واحدة.')

  const existing = await db.list('prices', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'equal', attribute: 'date', values: [date] },
    { method: 'limit', values: [2000] },
  ])
  const byItem = new Map(existing.map((row) => [String(row.item_id), String(row.$id ?? row.id)]))
  let saved = 0
  for (const row of rows) {
    const itemId = String(row?.item_id ?? '').trim()
    if (!itemId) continue
    const price = Math.round(num(row?.price) * 100) / 100
    if (!(price > 0)) throw new ApiError('bad-price', 'كل صنف لازم يكون ليه سعر أكبر من صفر.')
    const half = row?.half_price == null || row.half_price === '' ? null : Math.round(num(row.half_price) * 100) / 100
    const data = {
      shop_id: shopId,
      item_id: itemId,
      date,
      price,
      half_price: half,
      available: row?.available !== false,
    }
    const rowId = byItem.get(itemId)
    if (rowId) await db.update('prices', rowId, data)
    else {
      const created = await db.create('prices', priceRowId(itemId, date), data)
      byItem.set(itemId, String(created?.$id ?? priceRowId(itemId, date)))
    }
    saved += 1
  }
  return { saved, date }
}

/** The badge the owner puts on a dish whose price moves with the season. */
async function setProductSeasonalPrice(db, { p_product_id, p_seasonal_price, p_shop_id, user_id }) {
  const shopId = String(p_shop_id ?? '')
  await requireRole(db, shopId, user_id, MANAGE_ROLES)
  const productId = String(p_product_id ?? '')
  const item = productId ? await db.get('items', productId) : null
  if (!item || String(item.shop_id ?? '') !== shopId) throw new ApiError('not-found', 'الصنف مش موجود في المحل ده.')
  await db.update('items', productId, { seasonal_price: p_seasonal_price === true })
  return { product_id: productId, seasonal_price: p_seasonal_price === true }
}

const HANDLERS = {
  create_order: createOrder,
  get_order_by_token: orderByToken,
  list_orders_shop: listOrdersShop,
  advance_order_status: advanceOrderStatus,
  review_order: reviewOrder,
  admin_delete_order: adminDeleteOrder,
  delete_completed_orders_by_id: deleteCompletedOrdersById,
  open_table_session_by_token: openTableSessionByToken,
  table_session_status: tableSessionStatus,
  admin_list_tables: listTables,
  list_open_tables: (db, params) => listTables(db, { ...params, open_only: true }),
  admin_table_tokens: tableTokens,
  admin_set_table_count: setTableCount,
  close_table_session: closeTableSession,
  staff_open_table: staffOpenTable,
  is_shop_staff: isShopStaff,
  my_shops: myShops,
  staff_list: staffList,
  staff_add: staffAdd,
  staff_invites: staffInvites,
  staff_cancel_invite: staffCancelInvite,
  my_staff_invites: myStaffInvites,
  staff_accept_invite: staffAcceptInvite,
  staff_decline_invite: staffDeclineInvite,
  staff_set_role: staffSetRole,
  staff_remove: staffRemove,
  list_orders_for_day_shop: listOrdersForDay,
  am_i_platform_admin: amIPlatformAdmin,
  platform_board: platformBoard,
  get_menu_addons: menuAddons,
  get_menu_addons_admin: adminListAddons,
  get_addon_settings_admin: getAddonSettingsAdmin,
  admin_set_addon_blocked_sizes: setAddonBlockedSizes,
  admin_set_product_addons_off: setProductAddonsOff,
  get_product_addons_admin: getProductAddonsAdmin,
  admin_set_product_addons: saveProductAddons,
  admin_set_addon_english: setAddonEnglish,
  get_menu_addon_rules: menuAddonRules,
  get_menu_addon_rules_admin: menuAddonRules,
  admin_table_count_preview: tableCountPreview,
  admin_create_menu_addon: createAddon,
  admin_update_menu_addon: updateAddon,
  admin_delete_menu_addon: deleteAddon,
  save_push_subscription: savePushSubscription,
  find_push_subscription: findPushSubscription,
  touch_push_subscription: touchPushSubscription,
  remove_push_subscription: removePushSubscription,
  push_self_test: pushSelfTest,
  push_status: pushStatus,
  list_orders_archive: listOrdersArchive,
  get_menu_catalog_admin_v2: getMenuCatalogAdmin,
  update_catalog_price: updateCatalogPrice,
  platform_overview: platformOverview,
  platform_subscriptions_board: platformSubscriptionsBoard,
  platform_stats: platformStats,
  platform_subscription_plans: platformPlans,
  platform_save_subscription_plan: saveSubscriptionPlan,
  platform_delete_subscription_plan: platformDeleteSubscriptionPlan,
  platform_delete_payment_channel: platformDeletePaymentChannel,
  platform_pending_payments: platformPendingPayments,
  platform_confirm_payment: platformConfirmPayment,
  platform_mark_shop_paid: platformMarkShopPaid,
  platform_reject_payment: platformRejectPayment,
  shop_notices: shopNotices,
  shop_notice_read: shopNoticeRead,
  platform_payment_channels: platformPaymentChannels,
  platform_save_payment_channel: savePaymentChannel,
  get_shop_billing: shopBilling,
  shop_billing_overview: shopBillingOverview,
  platform_subscription_settings: platformSubscriptionSettings,
  platform_save_subscription_settings: platformSaveSubscriptionSettings,
  platform_shop_subscription_state: platformShopSubscriptionState,
  platform_set_shop_subscription: platformSetShopSubscription,
  platform_shop_subscription_history: platformShopSubscriptionHistory,
  platform_update_shop: platformUpdateShop,
  shop_request_subscription: shopRequestSubscription,
  shop_plan_quote: shopPlanQuote,
  shop_entitlements: shopEntitlementsView,
  shop_cancel_subscription_request: shopCancelSubscriptionRequest,
  admin_patch_delivery_settings: patchDeliverySettings,
  public_delivery_settings: publicDeliverySettings,
  list_order_delivery_info: listOrderDeliveryInfo,
  public_delivery_tracking: publicDeliveryTracking,
  staff_confirm_delivery_order: staffConfirmDeliveryOrder,
  shop_save_receipt: shopSaveReceipt,
  shop_read_receipt: shopReadReceipt,
  platform_shop_details: platformShopDetails,
  platform_shop_live: platformShopLive,
  platform_shop_stats: platformShopStats,
  platform_shop_theme_state: platformShopThemeState,
  platform_set_shop_theme: platformSetShopTheme,
  platform_shop_poster_layout: platformShopPosterLayout,
  platform_save_shop_poster_layout: platformSaveShopPosterLayout,
  get_shop_identity: getShopIdentity,
  admin_update_shop: updateShopIdentity,
  admin_create_product_auto: createProductAuto,
  admin_update_product: updateProduct,
  admin_delete_product: deleteProduct,
  admin_set_product_active: setProductActive,
  admin_set_product_position: setProductPosition,
  admin_set_product_english: setProductEnglish,
  get_menu_categories_admin: listCategoriesAdmin,
  admin_upsert_menu_category: upsertCategory,
  admin_delete_menu_category: deleteCategory,
  admin_set_category_active: setCategoryActive,
  admin_move_menu_category: moveCategory,
  admin_set_category_english: setCategoryEnglish,
  create_driver_link: createDriverLink,
  driver_link_state: driverLinkState,
  revoke_driver_link: revokeDriverLink,
  driver_link_view: driverLinkView,
  driver_link_start: driverLinkStart,
  driver_link_delivered: driverLinkDelivered,
  platform_delivery_cap: platformDeliveryCap,
  platform_set_delivery_cap: platformSetDeliveryCap,
  platform_table_limit: platformTableLimit,
  platform_set_table_limit: platformSetTableLimit,
  admin_table_limit: adminTableLimit,
  log_sign_in: logSignIn,
  log_sign_in_failed: logSignInFailed,
  platform_captcha_state: platformCaptchaState,
  platform_set_captcha: platformSetCaptcha,
  platform_security_alerts: platformSecurityAlerts,
  platform_mark_alerts_seen: platformMarkAlertsSeen,
  get_menu_catalog_v2: getMenuCatalogV2,
  get_menu_categories: getMenuCategories,
  get_menu_bundle: getMenuBundle,
  get_shop_by_slug: getShopBySlug,
  get_shop_state_by_slug: getShopStateBySlug,
  save_daily_prices: saveDailyPrices,
  admin_set_product_seasonal_price: setProductSeasonalPrice,
}

export async function run(db, fn, params = {}, callerId = null) {
  const handler = HANDLERS[fn]
  if (!handler) throw new ApiError('not-implemented', `${fn} is not part of the order layer.`)
  return handler(db, { ...params, user_id: callerId })
}

export const OPERATIONS = Object.keys(HANDLERS)

// Exported so a test can prove the trading day flips at Cairo midnight, not UTC's.
export { tradingDate }
