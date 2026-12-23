// Same-origin proxy to the MIMIT price service, which sends no CORS headers. Only the two calls the
// app makes are forwarded, and identical requests are answered from the edge cache for a few
// minutes: map cells sit on a fixed grid, so neighbours looking at the same town share them.

const UPSTREAM = 'https://carburanti.mise.gov.it/ospzApi'
const TTL_SECONDS = 300
const TIMEOUT_MS = 25_000
const MAX_BODY_BYTES = 64 * 1024
// Data for the app, not pages: search engines that find a URL here should not list it.
const NOINDEX = { 'X-Robots-Tag': 'noindex' }

function json(status, body, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...NOINDEX, ...headers },
  })
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function resolve(method, path) {
  if (method === 'POST' && path === 'search/zone') return `${UPSTREAM}/search/zone`
  const detail = /^registry\/servicearea\/(\d{1,10})$/.exec(path)
  if (method === 'GET' && detail) return `${UPSTREAM}/registry/servicearea/${detail[1]}`
  return null
}

export async function onRequest({ request, params, waitUntil }) {
  const method = request.method.toUpperCase()
  const path = [].concat(params.path ?? []).join('/')
  const upstreamUrl = resolve(method, path)
  if (!upstreamUrl) return json(404, { error: 'Not found' })

  let body
  if (method === 'POST') {
    body = await request.text()
    if (body.length > MAX_BODY_BYTES) return json(413, { error: 'Richiesta troppo grande' })
    try {
      JSON.parse(body)
    } catch {
      return json(400, { error: 'JSON non valido' })
    }
  }

  const cache = caches.default
  const cacheKey = new Request(
    method === 'POST'
      ? new URL(`/ospzApi/__cache/zone/${await sha256(body)}`, request.url).toString()
      : request.url,
  )
  const cached = await cache.match(cacheKey)
  if (cached) return cached

  let upstream
  try {
    upstream = await fetch(upstreamUrl, {
      method,
      body,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError'
    return json(timedOut ? 504 : 502, { error: 'Servizio prezzi non raggiungibile' })
  }

  if (!upstream.ok) {
    const headers = {}
    const retryAfter = upstream.headers.get('Retry-After')
    if (retryAfter) headers['Retry-After'] = retryAfter
    const status = upstream.status === 429 ? 429 : upstream.status === 404 ? 404 : 502
    return json(status, { error: 'Servizio prezzi non disponibile' }, headers)
  }

  const response = new Response(await upstream.arrayBuffer(), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...NOINDEX,
      // The edge keeps it TTL_SECONDS; browsers may reuse a station detail for two minutes.
      'Cache-Control': `public, max-age=${method === 'GET' ? 120 : TTL_SECONDS}`,
    },
  })
  const stored = response.clone()
  stored.headers.set('Cache-Control', `public, max-age=${TTL_SECONDS}`)
  waitUntil(cache.put(cacheKey, stored))
  return response
}
