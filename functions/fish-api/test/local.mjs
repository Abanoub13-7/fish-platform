/**
 * Proves the order layer against a fake store, with no Appwrite and no key.
 * Run: node functions/fish-api/test/local.mjs
 */
import assert from 'node:assert/strict'
import { run, OPERATIONS } from '../src/api.js'

function fakeDb() {
  const tables = new Map()
  let seq = 0
  const matches = (row, query) => {
    if (query.method === 'equal') return query.values.includes(row[query.attribute])
    return true
  }
  return {
    _tables: tables,
    async list(collection, queries = []) {
      const rows = [...(tables.get(collection)?.values() ?? [])]
      const filtered = rows.filter((row) => queries.every((q) => matches(row, q)))
      const desc = queries.find((q) => q.method === 'orderDesc')
      if (desc) filtered.sort((a, b) => String(b[desc.attribute]).localeCompare(String(a[desc.attribute])))
      const asc = queries.find((q) => q.method === 'orderAsc')
      if (asc) filtered.sort((a, b) => Number(a[asc.attribute]) - Number(b[asc.attribute]))
      const limit = queries.find((q) => q.method === 'limit')
      return limit ? filtered.slice(0, limit.values[0]) : filtered
    },
    async get(collection, id) {
      return tables.get(collection)?.get(id) ?? null
    },
    async create(collection, id, data) {
      if (!tables.has(collection)) tables.set(collection, new Map())
      const row = { $id: id, ...data }
      tables.get(collection).set(id, row)
      seq += 1
      return row
    },
    async update(collection, id, data) {
      const row = tables.get(collection).get(id)
      if (!row) throw new Error('missing ' + id)
      const next = { ...row, ...data }
      tables.get(collection).set(id, next)
      return next
    },
    async remove(collection, id) {
      tables.get(collection).delete(id)
    },
  }
}

const db = fakeDb()
const SHOP = 'elkharboutly'
const OWNER = 'user-owner'
const GUEST = null

await db.create('staff', 'staff-1', { shop_id: SHOP, user_id: OWNER, role: 'owner', created_at: new Date().toISOString() })

// 1. The owner sets three tables; each gets its own token.
const set = await run(db, 'admin_set_table_count', { shop_id: SHOP, count: 3 }, OWNER)
assert.equal(set.tables.length, 3, 'three tables exist')
const tokens = await run(db, 'admin_table_tokens', { shop_id: SHOP }, OWNER)
assert.equal(tokens.tokens.length, 3, 'each table has a token')
assert.equal(new Set(tokens.tokens.map((t) => t.access_token)).size, 3, 'tokens are distinct')

// 2. A guest scanning table 2's code gets a session for table 2, and the same one again.
const token2 = tokens.tokens.find((t) => t.table_number === 2).access_token
const opened = await run(db, 'open_table_session_by_token', { token: token2 }, GUEST)
assert.equal(opened.table_number, 2)
assert.equal(opened.session.status, 'open')
const again = await run(db, 'open_table_session_by_token', { token: token2 }, GUEST)
assert.equal(again.session.$id, opened.session.$id, 'a second scan resumes the same session')
assert.equal(again.resumed, true)

// 3. No table, no order.
await assert.rejects(
  () => run(db, 'create_order', { shop_id: SHOP, items: [{ product_id: 'p1', quantity: 1, unit_price: 100 }] }, GUEST),
  (err) => err.code === 'table-required',
)

// 4. A real order: total computed on the server, dishes stored against it, code and token made.
const created = await run(db, 'create_order', {
  shop_id: SHOP,
  table_session_id: opened.session.$id,
  notes: 'من غير شطة',
  items: [
    { product_id: 'p1', product_name: 'بوري صغير', size: 'كيلو', quantity: 2, unit_price: 240, notes: 'الوزن: كيلو · التسوية: مقلي · التنظيف: مفتاح' },
    { product_id: 'p2', product_name: 'أرز', size: 'طبق', quantity: 1, unit_price: 40, addons: [{ name: 'ليمون', price: 5 }] },
  ],
}, GUEST)
assert.equal(created.order.total_amount, 525, '2x240 + 40 + 5')
assert.equal(created.order.table_number, 2)
assert.match(created.order.display_code, /^CD-[A-Z2-9]{5}$/)
assert.equal(created.order.status, 'new')
assert.equal(created.order.items.length, 2)

// 5. The guest's receipt reads back by its public token.
const byToken = await run(db, 'get_order_by_token', { token: created.order.public_token }, GUEST)
assert.equal(byToken.order.display_code, created.order.display_code)
assert.equal(byToken.order.items.length, 2)

// 6. The board sees it, newest first, with the dishes.
const board = await run(db, 'list_orders_shop', { shop_id: SHOP }, OWNER)
assert.equal(board.orders.length, 1)
assert.equal(board.orders[0].items.length, 2)

// 6b. A guest cannot read the shop's board at all.
await assert.rejects(
  () => run(db, 'list_orders_shop', { shop_id: SHOP }, GUEST),
  (err) => err.code === 'unauthorized',
)

// 7. Status moves forward, and only a member may move it.
await assert.rejects(
  () => run(db, 'advance_order_status', { order_id: created.order.$id, status: 'preparing' }, GUEST),
  (err) => err.code === 'unauthorized',
)
const moved = await run(db, 'advance_order_status', { order_id: created.order.$id, status: 'preparing' }, OWNER)
assert.equal(moved.order.status, 'preparing')
await assert.rejects(
  () => run(db, 'advance_order_status', { order_id: created.order.$id, status: 'new' }, OWNER),
  (err) => err.code === 'status-backwards',
)

// 8. A closed table takes no more orders.
await run(db, 'close_table_session', { session_id: opened.session.$id }, OWNER)
await assert.rejects(
  () => run(db, 'create_order', { shop_id: SHOP, table_session_id: opened.session.$id, items: [{ product_id: 'p1', quantity: 1, unit_price: 10 }] }, GUEST),
  (err) => err.code === 'table-closed',
)

// 9. Shrinking the count keeps an open table, and refuses to delete one that is open.
const opened3 = await run(db, 'staff_open_table', { shop_id: SHOP, table_number: 3 }, OWNER)
await assert.rejects(
  () => run(db, 'admin_set_table_count', { shop_id: SHOP, count: 1 }, OWNER),
  (err) => err.code === 'table-open',
)
assert.ok(opened3.session.$id)

// 10. An unknown code is refused, and only owners and managers may read tokens.
await assert.rejects(
  () => run(db, 'open_table_session_by_token', { token: 'not-a-real-token' }, GUEST),
  (err) => err.code === 'table-unknown',
)
await assert.rejects(
  () => run(db, 'admin_table_tokens', { shop_id: SHOP }, GUEST),
  (err) => err.code === 'unauthorized',
)

console.log(`order layer ok: ${OPERATIONS.length} operations, ${Object.keys(Object.fromEntries(db._tables)).length} collections touched`)
console.log('  create_order · get_order_by_token · list_orders_shop · advance_order_status')
console.log('  open_table_session_by_token · table_session_status · admin_list_tables · admin_table_tokens')
console.log('  admin_set_table_count · close_table_session · staff_open_table · is_shop_staff')
