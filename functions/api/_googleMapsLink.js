// Shared by the Cloudflare Pages function and the Vite dev middleware.
// Only Google hosts are contacted, and only redirects are followed: the page
// body is never read, so this cannot be used as an open proxy.

const SHORTENER_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'g.co'])
const GOOGLE_HOST_RE = /^([a-z0-9-]+\.)*google(\.[a-z]{2,3})+$/

export function isAllowedHost(hostname) {
  const host = String(hostname).toLowerCase()
  return SHORTENER_HOSTS.has(host) || GOOGLE_HOST_RE.test(host)
}

export async function resolveGoogleMapsLink(rawUrl, fetchImpl = fetch) {
  let current
  try {
    current = new URL(rawUrl)
  } catch {
    throw new Error('Link non valido')
  }

  if (current.protocol !== 'https:' && current.protocol !== 'http:') {
    throw new Error('Protocollo non supportato')
  }
  if (!isAllowedHost(current.hostname)) {
    throw new Error('Sono ammessi solo link Google Maps')
  }

  for (let hop = 0; hop < 5; hop++) {
    // Interstiziale consenso UE: il link reale è nel parametro `continue`, e
    // rifetcharlo riporterebbe di nuovo al consenso: lo restituiamo com'è.
    if (current.hostname.startsWith('consent.')) {
      const continueUrl = current.searchParams.get('continue')
      if (!continueUrl) throw new Error('Google ha risposto con la pagina di consenso')
      const next = new URL(continueUrl, current)
      if (!isAllowedHost(next.hostname)) throw new Error('Il link reindirizza fuori da Google Maps')
      return next.toString()
    }

    const response = await fetchImpl(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        // Google serves the short-link redirect only to browser-like clients.
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36',
        'Accept-Language': 'it-IT,it;q=0.9',
      },
    })

    const location = response.headers.get('location')
    if (!location) break

    const next = new URL(location, current)
    if (!isAllowedHost(next.hostname)) {
      throw new Error('Il link reindirizza fuori da Google Maps')
    }
    current = next
  }

  return current.toString()
}
