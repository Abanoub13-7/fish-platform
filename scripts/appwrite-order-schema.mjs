#!/usr/bin/env node
/**
 * Creates the order layer on Appwrite: six tables in the `fish` database, with their
 * columns and indexes.
 *
 * The menu layer (shops, categories, items, prices, media) already exists. This adds the
 * part the platform never had: orders, the items inside them, the shop's tables, the
 * sessions a QR opens, who is staff, and the push subscriptions that let a phone ring.
 *
 * The project uses Appwrite's TablesDB API, so this talks to /tablesdb, not /databases.
 * Columns, not attributes; columns, not attributes, in the index body too. A double is
 * created through /columns/float, and TablesDB has no json column, so an item's addons
 * are stored as JSON text in a string column and parsed by the function.
 *
 *   APPWRITE_API_KEY=... node scripts/appwrite-order-schema.mjs            # create what is missing
 *   APPWRITE_API_KEY=... node scripts/appwrite-order-schema.mjs --dry-run  # say what it would do
 *
 * It is idempotent: a table, column or index that already exists is left alone, so running
 * it twice is safe and re-running it after a partial failure finishes the job. Rows are
 * never touched, and no table is ever deleted.
 */
import process from 'node:process'

const ENDPOINT = (process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '')
const PROJECT = process.env.APPWRITE_PROJECT_ID || '6b19f0910019fa72027c'
const DATABASE = process.env.APPWRITE_DATABASE_ID || 'fish'
const KEY = process.env.APPWRITE_API_KEY
const DRY = process.argv.includes('--dry-run')

if (!KEY && !DRY) {
  console.error('APPWRITE_API_KEY is not set. Nothing was created.')
  process.exit(1)
}

const headers = {
  'content-type': 'application/json',
  'x-appwrite-project': PROJECT,
  'x-appwrite-response-format': '1.8.0',
  ...(KEY ? { 'x-appwrite-key': KEY } : {}),
}

async function api(method, path, body) {
  if (DRY && method !== 'GET') {
    console.log(`  would ${method} ${path}`)
    return { dry: true }
  }
  const res = await fetch(`${ENDPOINT}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  if (!res.ok) {
    const message = json?.message || text || res.statusText
    if (res.status === 409 || json?.code === 409) return { exists: true }
    throw new Error(`${method} ${path} → ${res.status}: ${message}`)
  }
  return json ?? {}
}

const str = (key, size, required = false, array = false) => ({ type: 'string', key, size, required, array })
const int = (key, required = false) => ({ type: 'integer', key, required })
const dbl = (key, required = false) => ({ type: 'float', key, required })
const bool = (key, required = false) => ({ type: 'boolean', key, required })
const date = (key, required = false) => ({ type: 'datetime', key, required })

/**
 * The six tables. Dine-in only, one shop per row: no delivery or driver columns.
 */
const TABLES = [
  {
    id: 'orders',
    name: 'Orders',
    columns: [
      str('shop_id', 128, true),
      str('display_code', 32, true),
      str('status', 32, true),
      str('public_token', 64, true),
      str('table_session_id', 64),
      int('table_number'),
      str('channel', 32),
      str('customer_name', 256),
      str('customer_phone', 64),
      str('notes', 2000),
      dbl('total_amount', true),
      date('created_at', true),
      date('updated_at'),
    ],
    indexes: [
      { key: 'idx_orders_shop_created', type: 'key', columns: ['shop_id', 'created_at'], orders: ['ASC', 'DESC'] },
      { key: 'idx_orders_public_token', type: 'unique', columns: ['public_token'] },
      { key: 'idx_orders_display_code', type: 'key', columns: ['display_code'] },
      { key: 'idx_orders_status', type: 'key', columns: ['shop_id', 'status'] },
    ],
  },
  {
    id: 'order_items',
    name: 'Order items',
    columns: [
      str('order_id', 64, true),
      str('product_id', 128, true),
      str('product_name_snapshot', 256, true),
      str('size', 64),
      int('quantity', true),
      dbl('unit_price', true),
      dbl('subtotal', true),
      str('notes', 2000),
      str('addons', 4000),
      dbl('addons_total'),
    ],
    indexes: [{ key: 'idx_items_order', type: 'key', columns: ['order_id'] }],
  },
  {
    id: 'shop_tables',
    name: 'Shop tables',
    columns: [str('shop_id', 128, true), int('table_number', true), str('access_token', 64, true)],
    indexes: [
      { key: 'idx_tables_shop_number', type: 'unique', columns: ['shop_id', 'table_number'] },
      { key: 'idx_tables_token', type: 'unique', columns: ['access_token'] },
    ],
  },
  {
    id: 'table_sessions',
    name: 'Table sessions',
    columns: [
      str('shop_id', 128, true),
      int('table_number', true),
      str('status', 32, true),
      date('opened_at', true),
      date('closed_at'),
    ],
    indexes: [{ key: 'idx_sessions_shop_status', type: 'key', columns: ['shop_id', 'status'] }],
  },
  {
    id: 'staff',
    name: 'Shop staff',
    columns: [
      str('shop_id', 128, true),
      str('user_id', 64, true),
      str('role', 32, true),
      date('created_at', true),
    ],
    indexes: [
      { key: 'idx_staff_shop_user', type: 'unique', columns: ['shop_id', 'user_id'] },
      { key: 'idx_staff_user', type: 'key', columns: ['user_id'] },
    ],
  },
  {
    id: 'push_subscriptions',
    name: 'Push subscriptions',
    columns: [
      str('endpoint', 1024, true),
      str('p256dh', 256, true),
      str('auth', 128, true),
      str('shop_id', 128, true),
      str('user_id', 64, true),
      str('user_agent', 512),
      date('last_seen'),
      date('dead_at'),
    ],
    indexes: [
      { key: 'idx_push_shop', type: 'key', columns: ['shop_id'] },
      // endpoint is 1024 chars, past the 767-byte index limit, so it is not indexed.
      { key: 'idx_push_user', type: 'key', columns: ['shop_id', 'user_id'] },
    ],
  },
  {
    id: 'driver_links',
    name: 'Driver links',
    columns: [
      str('order_id', 64, true),
      str('shop_id', 128, true),
      str('token_hash', 64, true),
      str('created_by', 64),
      date('created_at', true),
      date('expires_at', true),
      date('first_opened_at'),
      date('last_opened_at'),
      int('opens'),
      date('opens_window_start'),
      date('revoked_at'),
      date('started_at'),
      date('delivered_at'),
    ],
    indexes: [
      { key: 'idx_driver_hash', type: 'unique', columns: ['token_hash'] },
      { key: 'idx_driver_shop', type: 'key', columns: ['shop_id'] },
    ],
  },
  {
    id: 'platform_settings',
    name: 'Platform settings',
    columns: [
      str('key', 64, true),
      str('value', 4000),
      str('updated_by', 64),
      date('updated_at'),
    ],
    indexes: [{ key: 'idx_settings_key', type: 'unique', columns: ['key'] }],
  },
  {
    id: 'security_alerts',
    name: 'Security alerts',
    columns: [
      str('kind', 40, true),
      str('severity', 16),
      str('shop_id', 128),
      str('title', 200),
      str('detail', 1000),
      str('email', 200),
      str('user_agent', 512),
      date('created_at', true),
      bool('seen'),
    ],
    indexes: [
      { key: 'idx_alerts_created', type: 'key', columns: ['created_at'], orders: ['DESC'] },
      { key: 'idx_alerts_seen', type: 'key', columns: ['seen'] },
    ],
  },
]

async function existingTables() {
  if (DRY) return new Set()
  const res = await api('GET', `/tablesdb/${DATABASE}/tables?limit=100`)
  return new Set((res.tables || []).map((t) => t.$id))
}

async function waitForColumns(tableId, keys) {
  if (DRY) return
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const res = await api('GET', `/tablesdb/${DATABASE}/tables/${tableId}/columns?limit=200`)
    const byKey = new Map((res.columns || []).map((c) => [c.key, c]))
    const pending = keys.filter((k) => byKey.get(k)?.status === 'processing')
    const failed = keys.filter((k) => byKey.get(k)?.status === 'failed')
    if (failed.length) throw new Error(`${tableId}: columns failed to build: ${failed.join(', ')}`)
    if (!pending.length) return
    await new Promise((r) => setTimeout(r, 700))
  }
  throw new Error(`${tableId}: columns still building after 60s`)
}

async function main() {
  console.log(`Appwrite ${ENDPOINT} · project ${PROJECT} · database ${DATABASE} · TablesDB${DRY ? ' · DRY RUN' : ''}`)
  const have = await existingTables()

  for (const table of TABLES) {
    console.log(`\n${table.id}`)
    if (!have.has(table.id)) {
      // No public permissions at all: orders and tokens are read and written only through
      // the function, which holds the API key. A guest never touches these rows directly.
      await api('POST', `/tablesdb/${DATABASE}/tables`, {
        tableId: table.id,
        name: table.name,
        permissions: [],
        rowSecurity: false,
        enabled: true,
      })
      console.log('  created table')
    } else {
      console.log('  table already there')
    }

    for (const column of table.columns) {
      const { type, ...rest } = column
      const body = type === 'string'
        ? { key: rest.key, size: rest.size, required: rest.required, array: rest.array, default: null }
        : { key: rest.key, required: rest.required, default: null }
      const created = await api('POST', `/tablesdb/${DATABASE}/tables/${table.id}/columns/${type}`, body)
      if (created?.exists) console.log(`  = ${column.key}`)
      else console.log(`  + ${column.key}`)
    }
    await waitForColumns(table.id, table.columns.map((c) => c.key))

    for (const index of table.indexes) {
      const created = await api('POST', `/tablesdb/${DATABASE}/tables/${table.id}/indexes`, {
        key: index.key,
        type: index.type,
        columns: index.columns,
        orders: index.orders,
      })
      console.log(created?.exists ? `  = index ${index.key}` : `  + index ${index.key}`)
    }
  }

  // Columns added to tables that already existed. Idempotent like everything above.
  const extra = [
    { table: 'items', column: bool('seasonal_price') },
    // A plan can be menu-only: the flag the order function reads on every request.
    { table: 'subscription_plans', column: bool('orders_enabled') },
  ]
  for (const step of extra) {
    console.log(`\n${step.table}.${step.column.key}`)
    const { type, ...rest } = step.column
    const body = type === 'string'
      ? { key: rest.key, size: rest.size, required: rest.required, array: rest.array, default: null }
      : { key: rest.key, required: rest.required, default: null }
    const created = await api('POST', `/tablesdb/${DATABASE}/tables/${step.table}/columns/${type}`, body)
    console.log(created?.exists ? `  = ${step.column.key}` : `  + ${step.column.key}`)
    await waitForColumns(step.table, [step.column.key])
  }

  console.log('\nSchema is in place.')
}

main().catch((error) => {
  console.error('\nStopped:', error.message)
  console.error('Nothing was deleted. Running it again picks up where it stopped.')
  process.exit(1)
})
