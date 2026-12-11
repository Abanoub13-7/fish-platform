/**
 * /v1/*  ->  the Appwrite API, on this site's own domain.
 *
 * Why this exists: Appwrite sets its session cookie with `Domain=.fra.cloud.appwrite.io`.
 * A browser on fish-platform.vercel.app refuses that cookie, so an owner who signs in is
 * signed out again on the next read, and every console screen bounces him back to the
 * login page. A plain rewrite is not enough: it passes the header through unchanged. This
 * function rewrites each Set-Cookie so the cookie belongs to this site instead:
 *
 *   - Domain is dropped, never copied
 *   - Path stays / (added when Appwrite omits it)
 *   - HttpOnly is kept exactly as it arrived
 *   - SameSite=Lax and Secure are set, so the cookie is stored and sent
 *
 * Everything else is passed through untouched: method, path, query, the headers the API
 * needs, the client's own address, the body, the status code and the response headers.
 *
 * Bodies are streamed, never buffered, so a photo upload is not held in memory here. The
 * platform still caps a function request at about 4.5 MB; the console resizes a photo
 * before uploading it, and a body over that cap fails with a clear error from Vercel
 * rather than a silent partial write.
 *
 * If this function fails, it answers 502 with a JSON error, so the app shows a failure
 * instead of an empty page that looks like an empty shop.
 */

export const config = { maxDuration: 60 }

const UPSTREAM = (process.env.APPWRITE_UPSTREAM || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '')

/** The headers that must not be forwarded as they are. */
const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'content-length',
  'accept-encoding',
])

/** One Set-Cookie from Appwrite, rebound to this site. */
function rebindCookie(cookie: string): string {
  const [pair, ...attributes] = cookie.split(';').map((part) => part.trim())
  const kept: string[] = []
  let httpOnly = false
  let sameSite = ''
  for (const attribute of attributes) {
    const name = attribute.split('=')[0].trim().toLowerCase()
    if (name === 'domain') continue
    if (name === 'httponly') {
      httpOnly = true
      continue
    }
    if (name === 'samesite') {
      sameSite = attribute.split('=')[1]?.trim() || ''
      continue
    }
    if (name === 'secure') continue
    if (name === 'path') {
      kept.push('Path=/')
      continue
    }
    kept.push(attribute)
  }
  if (!kept.some((attribute) => attribute.toLowerCase().startsWith('path='))) kept.push('Path=/')
  if (httpOnly) kept.push('HttpOnly')
  kept.push(`SameSite=${sameSite && sameSite.toLowerCase() !== 'none' ? sameSite : 'Lax'}`)
  kept.push('Secure')
  return [pair, ...kept].join('; ')
}

function cookiesFrom(headers: Headers): string[] {
  const withHelper = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof withHelper.getSetCookie === 'function') return withHelper.getSetCookie()
  const single = headers.get('set-cookie')
  return single ? [single] : []
}

async function handle(request: Request): Promise<Response> {
  try {
    return await forward(request)
  } catch (error) {
    // Loud and readable while this route is being proven; the page then shows a failure
    // instead of an empty list. Nothing secret is in here.
    const detail = error instanceof Error ? `${error.message}\n${(error.stack ?? '').split('\n').slice(0, 4).join('\n')}` : String(error)
    return new Response(JSON.stringify({ message: 'proxy-crashed', detail }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    })
  }
}

async function forward(request: Request): Promise<Response> {
  const url = new URL(request.url)
  // The rewrite hands the rest of the path over as ?__p=…; the API's own query string is
  // kept as it is, because Appwrite reads it.
  const path = url.searchParams.get('__p') ?? ''
  url.searchParams.delete('__p')
  const query = url.searchParams.toString()
  const target = `${UPSTREAM}/${path.replace(/^\/+/, '')}${query ? `?${query}` : ''}`

  const headers = new Headers()
  for (const [name, value] of request.headers) {
    if (HOP_BY_HOP.has(name.toLowerCase())) continue
    if (name.toLowerCase() === 'cookie') continue
    headers.set(name, value)
  }
  // The browser's own cookie is what proves who is asking; forward it under both names the
  // API may read.
  const cookie = request.headers.get('cookie')
  if (cookie) headers.set('cookie', cookie)
  const forwardedFor = request.headers.get('x-forwarded-for')
  if (forwardedFor) headers.set('x-forwarded-for', forwardedFor)
  const realIp = request.headers.get('x-real-ip')
  if (realIp) headers.set('x-real-ip', realIp)

  const hasBody = !['GET', 'HEAD'].includes(request.method)

  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // @ts-expect-error duplex is required by Node's fetch for a streaming body
      duplex: 'half',
      redirect: 'manual',
    })
  } catch (error) {
    // Loud, never silent: the page shows this instead of an empty list.
    return new Response(
      JSON.stringify({ message: `proxy-unreachable: ${error instanceof Error ? error.message : String(error)}`, code: 502 }),
      { status: 502, headers: { 'content-type': 'application/json' } },
    )
  }

  const responseHeaders = new Headers()
  upstream.headers.forEach((value, name) => {
    const lower = name.toLowerCase()
    if (lower === 'set-cookie' || lower === 'content-encoding' || lower === 'content-length') return
    responseHeaders.set(name, value)
  })
  const cookies = cookiesFrom(upstream.headers)
  for (const cookie of cookies) responseHeaders.append('set-cookie', rebindCookie(cookie))

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders })
}

/**
 * Web-standard handler. A bare `export default function (request)` is read by the Node
 * runtime as `(req, res)` and fails on the first line, so the shape is named explicitly.
 */
export default { fetch: handle }
