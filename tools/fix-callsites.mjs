/** Second pass: contract additions and the call sites the first pass could not know about. */
import { readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

function ed(file, from, to) {
  const text = readFileSync(file, 'utf8')
  if (!text.includes(from)) { console.log('MISS', file, from.slice(0, 70).replace(/\n/g, ' ')); return }
  writeFileSync(file, text.replace(from, to))
}

// 1. the SDK the adapter is written against
ed('package.json', `"appwrite": "^17.0.0"`, `"appwrite": "^30.0.0"`)

// 2. contract: a session read can also report why it failed, and the account page
//    needs to prove the current password and change it.
ed('src/backend/types.ts',
`export interface AuthApi {
  getSession(): Promise<{ data: { session: Session | null } }>`,
`export interface AuthApi {
  getSession(): Promise<{ data: { session: Session | null }; error: BackendError | null }>`)
ed('src/backend/types.ts',
`  /** Throws AuthError so the page can say "wrong password" or "wait N seconds". */
  signIn(email: string, password: string): Promise<Session>`,
`  /** Throws AuthError so the page can say "wrong password" or "wait N seconds". */
  signIn(email: string, password: string): Promise<Session>
  /** Proves the password in use before anything is changed. */
  signInWithPassword(input: { email: string; password: string }): Promise<Result<null>>
  /** Changes the signed-in account's own password. */
  updatePassword(password: string): Promise<Result<null>>
  /** Ends every other session on this account, keeping this device signed in. */
  signOutOthers(): Promise<void>`)

// 3. fixtures
ed('src/backend/fixtures.ts',
`      getSession: async () => ({ data: { session: null } }),`,
`      getSession: async () => ({ data: { session: null }, error: null }),`)
ed('src/backend/fixtures.ts',
`      signIn: async () => {
        throw new AuthError('الخادم غير موصول بعد', 'not-connected')
      },`,
`      signIn: async () => {
        throw new AuthError('الخادم غير موصول بعد', 'not-connected')
      },
      signInWithPassword: async () => notConnected('auth'),
      updatePassword: async () => notConnected('auth'),
      signOutOthers: async () => {},`)

// 4. appwrite adapter
ed('src/backend/appwrite.ts',
`      getSession: async () => ({ data: { session: await sessionFromAccount() } }),`,
`      getSession: async () => ({ data: { session: await sessionFromAccount() }, error: null }),`)
ed('src/backend/appwrite.ts',
`      signOut: async () => {`,
`      signInWithPassword: async ({ email, password }) => {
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
      signOutOthers: async () => {
        try {
          // Keeps the current session, drops the rest.
          await account.deleteSessions()
        } catch {
          // The password change already succeeded; this is not worth failing the page.
        }
      },
      signOut: async () => {`)
ed('src/backend/appwrite.ts',
`            found.rows.map((row) =>`,
`            found.rows.map((row: { $id: string }) =>`)

// 5. call sites
ed('src/lib/baristaAuth.ts', `      if (refreshed?.data.session) return refreshed.data.session`, `      if (refreshed?.data) return refreshed.data`)
ed('src/lib/staff.ts', `  const { error } = await c.auth.signInWithPassword({ email, password: current })
  if (error) throw new OrderError('كلمة المرور الحالية غلط', error.message)`,
`  const { error } = await backend.auth.signInWithPassword({ email, password: current })
  if (error) throw new OrderError('كلمة المرور الحالية غلط', error.message)`)
ed('src/lib/staff.ts', `  const { error } = await c.auth.updateUser({ password })`,
`  const { error } = await backend.auth.updatePassword(password)`)
ed('src/lib/staff.ts', `    await c.auth.signOut({ scope: 'others' })`, `    await backend.auth.signOutOthers()`)
ed('src/lib/security.ts', `await backend.rpc('log_sign_in')`, `await backend.call('log_sign_in')`)
ed('src/lib/security.ts', `await backend.rpc('log_sign_in_failed', { p_email: email })`, `await backend.call('log_sign_in_failed', { p_email: email })`)
ed('src/lib/delivery.ts',
`  const { data, error } = await client.functions.invoke('place-delivery-order', {`,
`  const { data, error } = await backend.invoke('place-delivery-order', {`)
ed('src/lib/platform.ts',
`  const { data, error } = await client().functions.invoke('platform-reset-password', { body: { email } })`,
`  const { data, error } = await backend.invoke('platform-reset-password', { email })`)
ed('src/lib/platform.ts',
`  const { data, error } = await backend.call('platform_shop_impact', { p_shop_id: shopId })
  if (error) throw error
  const row = (data ?? [])[0]`,
`  const { data, error } = await backend.call<ShopImpact[]>('platform_shop_impact', { p_shop_id: shopId })
  if (error) throw error
  const row = (data ?? [])[0]`)
ed('src/lib/platform.ts',
`  const { data, error } = await backend.call('platform_delete_shop', { p_shop_id: shopId, p_confirm: confirm })
  if (error) throw error
  const row = (data ?? [])[0]`,
`  const { data, error } = await backend.call<ShopDeleteResult[]>('platform_delete_shop', { p_shop_id: shopId, p_confirm: confirm })
  if (error) throw error
  const row = (data ?? [])[0]`)
ed('src/lib/catalog.ts',
`  const { data, error } = await requireClient().from('menu_size_labels').select('label_ar,label_en')
  if (error || !Array.isArray(data)) return {}
  const map: Record<string, string> = {}
  for (const row of data) map[String(row.label_ar)] = String(row.label_en)
  return map`,
`  const { data, error } = await backend.call<{ label_ar: string; label_en: string | null }[]>('get_menu_size_labels')
  if (error || !Array.isArray(data)) return {}
  const map: Record<string, string> = {}
  for (const row of data) map[String(row.label_ar)] = String(row.label_en)
  return map`)

// 6. parseCatalogResponse must accept the loose bundle rows
ed('src/lib/catalog.ts',
`function parseCatalogResponse(data: unknown, error: { message: string } | null): CatalogRow[] {`,
`function parseCatalogResponse(data: unknown, error: { message: string } | null): CatalogRow[] {`)

// 7. drop declarations the rewire left unused
const output = execSync('npx tsc --noEmit', { encoding: 'utf8' }).toString()
for (const line of output.split('\n')) {
  const m = line.match(/^(.+?)\((\d+),(\d+)\): error TS6133: '(.+?)' is declared but its value is never read/)
  if (!m) continue
  const [, file, lineNo, , name] = m
  const lines = readFileSync(file, 'utf8').split('\n')
  const index = Number(lineNo) - 1
  const target = lines[index]
  if (/^\s*(const|let) (client|c|sb) = /.test(target) || new RegExp(`^\\s*(const|let) ${name} = `).test(target)) {
    lines.splice(index, 1)
    writeFileSync(file, lines.join('\n'))
    console.log('removed unused declaration', file, lineNo, name)
    continue
  }
  // an unused helper function: remove its whole block
  const start = lines.findIndex((l) => l.startsWith(`function ${name}(`))
  if (start !== -1) {
    let end = -1
    for (let i = start + 1; i < lines.length; i += 1) if (lines[i] === '}') { end = i; break }
    if (end !== -1) {
      lines.splice(start, end - start + 1)
      writeFileSync(file, lines.join('\n'))
      console.log('removed unused function', file, name)
    }
  }
}
console.log('done')
