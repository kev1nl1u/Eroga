const UPSTREAM_BASE_URL = 'https://carburanti.mise.gov.it/ospzApi'

function buildUpstreamUrl(requestUrl, params = {}) {
  const pathSegments = Array.isArray(params.path)
    ? params.path
    : typeof params.path === 'string' && params.path.length > 0
      ? [params.path]
      : []

  const safePath = pathSegments.map((segment) => encodeURIComponent(segment)).join('/')
  const upstream = new URL(`${UPSTREAM_BASE_URL}/${safePath}`.replace(/\/$/, ''))
  const incoming = new URL(requestUrl)
  upstream.search = incoming.search
  return upstream
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(),
  })
}

export async function onRequest(context) {
  const { request, params } = context
  const upstreamUrl = buildUpstreamUrl(request.url, params)

  const method = request.method.toUpperCase()
  const headers = new Headers()

  const contentType = request.headers.get('content-type')
  if (contentType) {
    headers.set('content-type', contentType)
  }

  const accept = request.headers.get('accept')
  if (accept) {
    headers.set('accept', accept)
  }

  const init = {
    method,
    headers,
    body: ['GET', 'HEAD'].includes(method) ? undefined : request.body,
  }

  const upstreamResponse = await fetch(upstreamUrl, init)
  const responseHeaders = new Headers(upstreamResponse.headers)

  // Allow browser calls from the app host even if upstream does not expose CORS headers.
  for (const [key, value] of Object.entries(corsHeaders())) {
    responseHeaders.set(key, value)
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  })
}
