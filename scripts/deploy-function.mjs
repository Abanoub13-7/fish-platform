#!/usr/bin/env node
/**
 * Deploys the fish-api function: one tarball of functions/fish-api, uploaded and
 * activated, then polled until Appwrite says it is ready.
 *
 *   APPWRITE_API_KEY=... node scripts/deploy-function.mjs
 *
 * Nothing else is touched: no table, no row, no variable. Re-running it is the way to
 * put a later commit of the same function live.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const ENDPOINT = (process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '')
const PROJECT = process.env.APPWRITE_PROJECT_ID || '6b19f0910019fa72027c'
const KEY = process.env.APPWRITE_API_KEY
const FUNCTION = process.env.APPWRITE_FUNCTION_ID || 'fish-api'

if (!KEY) {
  console.error('APPWRITE_API_KEY is not set. Nothing was deployed.')
  process.exit(1)
}

const headers = { 'x-appwrite-project': PROJECT, 'x-appwrite-key': KEY, 'x-appwrite-response-format': '1.8.0' }

async function api(method, endpoint, body) {
  const res = await fetch(`${ENDPOINT}${endpoint}`, { method, headers, body })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  if (!res.ok) throw new Error(`${method} ${endpoint} → ${res.status}: ${json?.message || text}`)
  return json
}

const archive = path.join(os.tmpdir(), `fish-api-${Date.now()}.tar.gz`)
execFileSync('tar', ['-czf', archive, '-C', path.join(ROOT, 'functions/fish-api'), 'src', 'package.json'])

const form = new FormData()
form.append('entrypoint', 'src/main.js')
form.append('activate', 'true')
form.append('code', new Blob([fs.readFileSync(archive)]), 'code.tar.gz')

console.log(`deploying ${FUNCTION} …`)
const deployment = await api('POST', `/functions/${FUNCTION}/deployments`, form)
fs.unlinkSync(archive)

for (let attempt = 0; attempt < 90; attempt += 1) {
  const res = await api('GET', `/functions/${FUNCTION}/deployments/${deployment.$id}`)
  if (res.status === 'ready') {
    console.log(`ready: ${res.$id}`)
    process.exit(0)
  }
  if (res.status === 'failed') {
    console.error(`failed: ${res.$id}`)
    process.exit(1)
  }
  await new Promise((resolve) => setTimeout(resolve, 2000))
}

console.error('the deployment did not become ready in three minutes')
process.exit(1)
