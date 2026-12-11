/**
 * Appwrite entry for the order layer.
 *
 * One function serves every operation, chosen by `fn` in the body. That keeps the deploy to
 * a single artifact and matches the shape the app already calls: the client sends
 * { fn, params } and gets { data } or { error } back, exactly like the RPCs it replaced.
 *
 * The caller's identity arrives in x-appwrite-user-id when the request carries a session,
 * and the function's own key arrives in x-appwrite-key. Nothing here trusts a shop id the
 * caller merely claims: every staff-only operation checks membership in the staff table.
 */
import { run, ApiError } from './api.js'

const DATABASE = process.env.APPWRITE_DATABASE_ID || 'fish'

function restDb({ endpoint, project, key, storageKey }) {
  const headers = {
    'content-type': 'application/json',
    'x-appwrite-project': project,
    'x-appwrite-key': key,
  }

  async function call(method, path, body) {
    const res = await fetch(`${endpoint}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { json = null }
    if (res.status === 404) return null
    if (!res.ok) throw new Error(json?.message || `Appwrite ${res.status}`)
    return json
  }

  // TablesDB, not the older collections API: /tablesdb/{database}/tables/{table}/rows.
  // Queries still name an `attribute`, which is what the live API accepts.
  const base = `/tablesdb/${DATABASE}/tables`

  // TablesDB has no json column, so an item's addons travel as JSON text in a string
  // column and are turned back into an array on the way out.
  const ADDON_TABLE = 'order_items'

  function encode(table, data) {
    if (table === ADDON_TABLE && Array.isArray(data?.addons)) {
      return { ...data, addons: JSON.stringify(data.addons) }
    }
    return data
  }

  function decode(table, row) {
    if (!row || table !== ADDON_TABLE) return row
    if (typeof row.addons !== 'string' || !row.addons) return { ...row, addons: [] }
    try {
      return { ...row, addons: JSON.parse(row.addons) }
    } catch {
      return { ...row, addons: [] }
    }
  }

  /** Users are not rows: they live behind /users, which the same key can read. */
  async function userById(id) {
    return await call('GET', `/users/${id}`)
  }

  async function usersByEmail(email) {
    const query = encodeURIComponent(JSON.stringify({ method: 'equal', attribute: 'email', values: [String(email).toLowerCase()] }))
    const json = await call('GET', `/users?queries[]=${query}`)
    return json?.users ?? []
  }

  /**
   * Storage, for the one thing that must not go through a public bucket: a shop's
   * transfer receipt. The function's own key writes the file and reads it back after
   * the operation has already checked who is asking, so the bucket never has to grant
   * a session user a read it cannot audit.
   */
  async function saveFile(bucket, fileId, base64, contentType, fileName) {
    const bytes = Buffer.from(String(base64), 'base64')
    const form = new FormData()
    form.append('fileId', fileId)
    // The bucket filters by extension, and it reads the extension from this name.
    form.append('file', new Blob([bytes], { type: contentType || 'application/octet-stream' }), fileName || fileId)
    form.append('permissions[]', 'read("label:platformadmin")')
    const res = await fetch(`${endpoint}/storage/buckets/${bucket}/files`, {
      method: 'POST',
      headers: { 'x-appwrite-project': project, 'x-appwrite-key': storageKey || key },
      body: form,
    })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { json = null }
    if (!res.ok) throw new Error(json?.message || `Appwrite storage ${res.status}`)
    return json
  }

  async function readFile(bucket, fileId) {
    const res = await fetch(`${endpoint}/storage/buckets/${bucket}/files/${encodeURIComponent(fileId)}/download`, {
      headers: { 'x-appwrite-project': project, 'x-appwrite-key': storageKey || key },
    })
    if (!res.ok) throw new Error(`Appwrite storage ${res.status}`)
    const buffer = Buffer.from(await res.arrayBuffer())
    return buffer.toString('base64')
  }

  return {
    userById,
    usersByEmail,
    saveFile,
    readFile,
    async list(table, queries = []) {
      const search = new URLSearchParams()
      for (const query of queries) search.append('queries[]', JSON.stringify(query))
      const json = await call('GET', `${base}/${table}/rows?${search.toString()}`)
      return (json?.rows ?? []).map((row) => decode(table, row))
    },
    async get(table, id) {
      return decode(table, await call('GET', `${base}/${table}/rows/${id}`))
    },
    /** How many rows match, without paying for the rows themselves. */
    async count(table, queries = []) {
      const search = new URLSearchParams()
      for (const query of queries) search.append('queries[]', JSON.stringify(query))
      const json = await call('GET', `${base}/${table}/rows?${search.toString()}`)
      return Number(json?.total ?? 0)
    },
    async create(table, id, data) {
      const json = await call('POST', `${base}/${table}/rows`, { rowId: id, data: encode(table, data) })
      return decode(table, json)
    },
    async update(table, id, data) {
      return decode(table, await call('PATCH', `${base}/${table}/rows/${id}`, { data: encode(table, data) }))
    },
    async remove(table, id) {
      await call('DELETE', `${base}/${table}/rows/${id}`)
    },
  }
}

export default async ({ req, res, log, error }) => {
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1'
  const project = process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID
  const key = req.headers['x-appwrite-key']
  const callerId = req.headers['x-appwrite-user-id'] || null

  let body = {}
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
  } catch {
    return res.json({ error: { code: 'bad-json', message: 'Body is not JSON.' } }, 400)
  }

  const fn = body.fn || body.operation
  if (!fn) return res.json({ error: { code: 'no-operation', message: 'Send fn.' } }, 400)

  try {
    const data = await run(
    // Storage needs its own key: a function's own key carries the database scopes and
    // nothing for the bucket, and a receipt is the one file this platform must write.
    restDb({ endpoint, project, key, storageKey: process.env.APPWRITE_STORAGE_KEY || '' }),
    fn,
    body.params ?? body,
    callerId,
  )
    return res.json({ data })
  } catch (err) {
    if (err instanceof ApiError) {
      log(`refused ${fn}: ${err.code}`)
      return res.json({ error: { code: err.code, message: err.message } }, 400)
    }
    error(`failed ${fn}: ${err.message}`)
    return res.json({ error: { code: 'server', message: err.message } }, 500)
  }
}
