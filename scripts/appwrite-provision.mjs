#!/usr/bin/env node
/**
 * Brings a fresh Appwrite project up to a working order layer, in one pass.
 *
 * It assumes the project exists and that the key can write collections, functions and users.
 * Order of work matters: the collections must exist before the menu is copied into them, and
 * the function must exist before the app can call it.
 *
 *   1. the six order collections (delegates to appwrite-order-schema.mjs)
 *   2. the four menu collections, created empty, then filled from the current project
 *   3. the fish-api function, deployed and activated
 *   4. the owner's user account and their owner row, so his own screens recognise him
 *
 * Usage (everything can also come from the environment):
 *   APPWRITE_PROJECT_ID=newproject APPWRITE_API_KEY=... node scripts/appwrite-provision.mjs --dry-run
 *
 * Nothing is deleted. Every step is idempotent: an existing collection, function or row is
 * left alone, so a run that stops halfway can simply be run again.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

const ENDPOINT = (process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '')
const PROJECT = process.env.APPWRITE_PROJECT_ID
const DATABASE = process.env.APPWRITE_DATABASE_ID || 'fish'
const KEY = process.env.APPWRITE_API_KEY
const DRY = process.argv.includes('--dry-run')
const OWNER_EMAIL = process.env.OWNER_EMAIL || 'beboeshak70@gmail.com'
const OWNER_PASSWORD_FILE = process.env.OWNER_PASSWORD_FILE || ''
const SHOP_ID = process.env.SHOP_ID || 'elkharboutly'
const ROOT = path.resolve(import.meta.dirname, '..')

if (!DRY && (!PROJECT || !KEY)) {
  console.error('APPWRITE_PROJECT_ID and APPWRITE_API_KEY are both required. Nothing was changed.')
  process.exit(1)
}

const headers = () => ({
  'x-appwrite-project': PROJECT,
  ...(KEY ? { 'x-appwrite-key': KEY } : {}),
})

async function api(method, endpointPath, body) {
  if (DRY && method !== 'GET') {
    console.log(`    would ${method} ${endpointPath}`)
    return { dry: true }
  }
  const isForm = body instanceof FormData
  const res = await fetch(`${ENDPOINT}${endpointPath}`, {
    method,
    headers: isForm ? headers() : { ...headers(), 'content-type': 'application/json' },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  if (!res.ok && res.status !== 409) {
    throw new Error(`${method} ${endpointPath} → ${res.status} ${json?.message ?? text.slice(0, 200)}`)
  }
  return { ...(json ?? {}), __status: res.status }
}

/** The menu collections, created empty so the copy script has somewhere to write. */
const MENU_COLLECTIONS = [
  {
    id: 'shops',
    name: 'Shops',
    attributes: [
      ['string', 'slug', 128, true], ['string', 'name_ar', 256, true], ['string', 'name_en', 256],
      ['string', 'phone', 64], ['string', 'whatsapp', 64], ['string', 'address_ar', 512], ['string', 'address_en', 512],
      ['string', 'currency', 16], ['string', 'brand_color', 32], ['string', 'logo_url', 1024], ['string', 'cover_url', 1024],
      ['float', 'latitude'], ['float', 'longitude'], ['string', 'timezone', 64], ['boolean', 'active'],
      ['string', 'phone_alt', 64], ['string', 'branches', 4000],
    ],
    indexes: [{ key: 'idx_shops_slug', type: 'unique', attributes: ['slug'] }],
  },
  {
    id: 'categories',
    name: 'Menu categories',
    attributes: [
      ['string', 'shop_id', 128, true], ['string', 'name_ar', 256, true], ['string', 'name_en', 256],
      ['integer', 'sort'], ['boolean', 'active'],
    ],
    indexes: [{ key: 'idx_categories_shop', type: 'key', attributes: ['shop_id', 'sort'] }],
  },
  {
    id: 'items',
    name: 'Menu items',
    attributes: [
      ['string', 'shop_id', 128, true], ['string', 'category_id', 128, true], ['string', 'name_ar', 256, true],
      ['string', 'name_en', 256], ['string', 'unit', 32], ['string', 'notes_ar', 512],
      ['integer', 'sort'], ['boolean', 'active'],
    ],
    indexes: [
      { key: 'idx_items_shop_cat', type: 'key', attributes: ['shop_id', 'category_id', 'sort'] },
    ],
  },
  {
    id: 'prices',
    name: 'Daily prices',
    attributes: [
      ['string', 'shop_id', 128, true], ['string', 'item_id', 128, true], ['string', 'date', 32, true],
      ['float', 'price'], ['float', 'half_price'], ['boolean', 'available'],
    ],
    indexes: [{ key: 'idx_prices_shop_date', type: 'key', attributes: ['shop_id', 'date'] }],
  },
]

async function createCollection({ id, name, attributes, indexes }) {
  const created = await api('POST', `/databases/${DATABASE}/collections`, {
    collectionId: id, name, permissions: [], documentSecurity: false, enabled: true,
  })
  console.log(`  ${created.__status === 409 ? '=' : '+'} collection ${id}`)
  for (const attribute of attributes) {
    const [type, key, size, required] = attribute
    const body = type === 'string'
      ? { key, size, required: Boolean(required), default: null }
      : { key, required: Boolean(required), default: null }
    await api('POST', `/databases/${DATABASE}/collections/${id}/attributes/${type}`, body)
  }
  // Attributes build asynchronously; wait for them before the indexes and the copy.
  if (!DRY) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const res = await api('GET', `/databases/${DATABASE}/collections/${id}/attributes?limit=200`)
      const pending = (res.attributes ?? []).filter((a) => a.status === 'processing')
      if (!pending.length) break
      await new Promise((r) => setTimeout(r, 700))
    }
  }
  for (const index of indexes) {
    const res = await api('POST', `/databases/${DATABASE}/collections/${id}/indexes`, {
      key: index.key, type: index.type, attributes: index.attributes, orders: index.orders,
    })
    console.log(`    ${res.__status === 409 ? '=' : '+'} index ${index.key}`)
  }
}

function tarball() {
  const out = path.join(os.tmpdir(), `fish-api-${Date.now()}.tar.gz`)
  execFileSync('tar', ['-czf', out, '-C', path.join(ROOT, 'functions/fish-api'), 'src', 'package.json'])
  return out
}

async function deployFunction() {
  const created = await api('POST', '/functions', {
    functionId: 'fish-api',
    name: 'fish-api',
    runtime: 'node-18.0',
    entrypoint: 'src/main.js',
    execute: ['users'],
    events: [],
    schedule: '',
    timeout: 30,
    enabled: true,
    logging: true,
  })
  console.log(`  ${created.__status === 409 ? '=' : '+'} function fish-api`)
  if (DRY) {
    console.log('    would upload a deployment from functions/fish-api')
    return
  }
  const archive = tarball()
  const form = new FormData()
  form.append('entrypoint', 'src/main.js')
  form.append('activate', 'true')
  form.append('code', new Blob([fs.readFileSync(archive)]), 'code.tar.gz')
  const deployment = await api('POST', '/functions/fish-api/deployments', form)
  fs.unlinkSync(archive)
  const deploymentId = deployment.$id
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const res = await api('GET', `/functions/fish-api/deployments/${deploymentId}`)
    if (res.status === 'ready') {
      console.log(`  + deployment ready (${deploymentId})`)
      return
    }
    if (res.status === 'failed') throw new Error('deployment failed; check the Appwrite console logs')
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error('deployment did not become ready in three minutes')
}

async function ownerAccount() {
  if (DRY) {
    console.log(`  + would create or find ${OWNER_EMAIL}, then give them the owner role on ${SHOP_ID}`)
    return
  }
  const list = await api('GET', `/users?queries[]=${encodeURIComponent(JSON.stringify({ method: 'equal', attribute: 'email', values: [OWNER_EMAIL] }))}`)
  let userId = (list.users ?? [])[0]?.$id
  if (userId) {
    console.log(`  = user ${OWNER_EMAIL} exists (${userId})`)
  } else if (DRY) {
    console.log(`  + would create user ${OWNER_EMAIL} with the password in ${OWNER_PASSWORD_FILE || '(a generated file)'}`)
    return
  } else {
    if (!OWNER_PASSWORD_FILE || !fs.existsSync(OWNER_PASSWORD_FILE)) {
      throw new Error('OWNER_PASSWORD_FILE is required to create the owner account; it is read, never printed')
    }
    const password = fs.readFileSync(OWNER_PASSWORD_FILE, 'utf8').trim()
    const created = await api('POST', '/users', { userId: 'unique()', email: OWNER_EMAIL, password, name: 'Abanoub' })
    userId = created.$id
    console.log(`  + user ${OWNER_EMAIL} created (${userId})`)
  }
  if (DRY) {
    console.log(`  + would give ${OWNER_EMAIL} the owner role on ${SHOP_ID}`)
    return
  }
  const staff = await api('POST', `/databases/${DATABASE}/collections/staff/documents`, {
    documentId: 'unique()',
    data: { shop_id: SHOP_ID, user_id: userId, role: 'owner', created_at: new Date().toISOString() },
  })
  console.log(`  ${staff.__status === 409 ? '=' : '+'} owner row for ${OWNER_EMAIL} on ${SHOP_ID}`)
}

async function main() {
  console.log(`Appwrite ${ENDPOINT} · project ${PROJECT ?? '(dry run)'} · database ${DATABASE}${DRY ? ' · DRY RUN' : ''}`)

  console.log('\n1. menu collections')
  for (const collection of MENU_COLLECTIONS) await createCollection(collection)

  console.log('\n2. order collections')
  execFileSync('node', [path.join(ROOT, 'scripts/appwrite-order-schema.mjs'), ...(DRY ? ['--dry-run'] : [])], {
    stdio: 'inherit',
    env: { ...process.env },
  })

  console.log('\n3. order function')
  await deployFunction()

  console.log('\n4. owner account')
  await ownerAccount()

  console.log('\nProvisioned. Next: copy the menu, then point the app at this project.')
}

main().catch((error) => {
  console.error('\nStopped:', error.message)
  console.error('Nothing was deleted. Running it again picks up where it stopped.')
  process.exit(1)
})
