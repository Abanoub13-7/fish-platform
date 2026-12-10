#!/usr/bin/env node
/**
 * Copies the menu (shops, categories, items, prices) from the current Appwrite project into
 * another one. Written for the day the platform moves to a project the owner created and
 * owns himself: the data is small, it is public menu data, and copying it is a few minutes
 * instead of a migration project.
 *
 * The source is read with no key, because the menu is public by design and guests read it.
 * The target is written with the owner's own API key:
 *
 *   TARGET_APPWRITE_PROJECT_ID=newproject \
 *   TARGET_APPWRITE_API_KEY=... \
 *   node scripts/appwrite-seed-menu.mjs --dry-run
 *
 * Document ids are preserved, so a second run finds what it already copied and skips it.
 * Nothing in the source is ever modified or deleted.
 */
import process from 'node:process'

const SOURCE_ENDPOINT = (process.env.SOURCE_APPWRITE_ENDPOINT || process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '')
const SOURCE_PROJECT = process.env.SOURCE_APPWRITE_PROJECT_ID || process.env.APPWRITE_PROJECT_ID || '6b19f0910019fa72027c'
const SOURCE_DATABASE = process.env.SOURCE_APPWRITE_DATABASE_ID || process.env.APPWRITE_DATABASE_ID || 'fish'

const TARGET_ENDPOINT = (process.env.TARGET_APPWRITE_ENDPOINT || SOURCE_ENDPOINT).replace(/\/$/, '')
const TARGET_PROJECT = process.env.TARGET_APPWRITE_PROJECT_ID
const TARGET_DATABASE = process.env.TARGET_APPWRITE_DATABASE_ID || 'fish'
const TARGET_KEY = process.env.TARGET_APPWRITE_API_KEY
const DRY = process.argv.includes('--dry-run')
const PAGE = 25 // the project caps a page at 25 documents

if (!TARGET_PROJECT && !DRY) {
  console.error('TARGET_APPWRITE_PROJECT_ID is not set. Nothing was written.')
  process.exit(1)
}
if (!TARGET_KEY && !DRY) {
  console.error('TARGET_APPWRITE_API_KEY is not set. Nothing was written.')
  process.exit(1)
}

async function api(endpoint, project, key, method, path, body) {
  const headers = { 'content-type': 'application/json', 'x-appwrite-project': project, ...(key ? { 'x-appwrite-key': key } : {}) }
  const res = await fetch(`${endpoint}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { ok: res.ok, status: res.status, json, text }
}

async function readAll(endpoint, project, database, collection) {
  const rows = []
  const seen = new Set()
  for (let offset = 0; offset < 5000; offset += PAGE) {
    // Paging is a query, not a bare parameter: this project ignores ?offset= and ?cursorAfter=
    // and answers with the first page every time, which is how a copy script "finds" the same
    // twenty-five rows thousands of times. The queries array is what actually moves.
    const query = encodeURIComponent(JSON.stringify({ method: 'offset', values: [offset] }))
    const res = await api(endpoint, project, null, 'GET', `/databases/${database}/collections/${collection}/documents?limit=${PAGE}&queries[]=${query}`)
    if (!res.ok) {
      if (res.status === 404) return rows // the source has no such collection: nothing to copy
      throw new Error(`read ${collection}: ${res.status} ${res.text.slice(0, 160)}`)
    }
    const docs = res.json?.documents ?? []
    let fresh = 0
    for (const doc of docs) {
      if (seen.has(doc.$id)) continue
      seen.add(doc.$id)
      rows.push(doc)
      fresh += 1
    }
    if (!docs.length || fresh === 0) break
    if (typeof res.json?.total === 'number' && rows.length >= res.json.total) break
  }
  return rows
}

function payloadOf(doc) {
  const data = {}
  for (const [key, value] of Object.entries(doc)) {
    if (key.startsWith('$')) continue
    data[key] = value
  }
  return data
}

const COLLECTIONS = ['shops', 'categories', 'items', 'prices']

async function main() {
  console.log(`from ${SOURCE_PROJECT}/${SOURCE_DATABASE} → ${TARGET_PROJECT ?? '(dry run)'}/${TARGET_DATABASE}${DRY ? ' · DRY RUN' : ''}`)

  // The target's existing rows, so a second run does not try to create what is already there.
  const existing = new Map()
  if (!DRY) {
    for (const collection of COLLECTIONS) {
      const res = await api(TARGET_ENDPOINT, TARGET_PROJECT, TARGET_KEY, 'GET', `/databases/${TARGET_DATABASE}/collections/${collection}/documents?limit=1`)
      existing.set(collection, res.ok)
    }
  }

  for (const collection of COLLECTIONS) {
    const rows = await readAll(SOURCE_ENDPOINT, SOURCE_PROJECT, SOURCE_DATABASE, collection)
    console.log(`\n${collection}: ${rows.length} rows in the source`)
    if (!rows.length) continue
    if (DRY) {
      console.log(`  would copy ${rows.length} rows, ids preserved`)
      continue
    }
    if (!existing.get(collection)) {
      console.log('  target collection missing: create the schema first (appwrite-order-schema.mjs for the order layer, and the menu collections for this one)')
      continue
    }
    let created = 0
    let skipped = 0
    for (const doc of rows) {
      const res = await api(TARGET_ENDPOINT, TARGET_PROJECT, TARGET_KEY, 'POST', `/databases/${TARGET_DATABASE}/collections/${collection}/documents`, {
        documentId: doc.$id,
        data: payloadOf(doc),
      })
      if (res.ok) created += 1
      else if (res.status === 409) skipped += 1
      else console.log(`  ! ${doc.$id}: ${res.status} ${res.text.slice(0, 120)}`)
    }
    console.log(`  copied ${created}, already there ${skipped}`)
  }

  console.log('\nDone. Nothing in the source was touched.')
}

main().catch((error) => {
  console.error('\nStopped:', error.message)
  process.exit(1)
})
