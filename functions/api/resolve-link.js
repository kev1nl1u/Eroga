import { resolveGoogleMapsLink } from './_googleMapsLink.js'

const NOINDEX = { 'X-Robots-Tag': 'noindex' }

// Expands maps.app.goo.gl short links (the browser cannot: no CORS, and the redirect is opaque).
export async function onRequestGet({ request }) {
  const target = new URL(request.url).searchParams.get('url')
  if (!target) {
    return Response.json({ error: 'Parametro url mancante' }, { status: 400, headers: NOINDEX })
  }

  try {
    const url = await resolveGoogleMapsLink(target)
    return Response.json(
      { url },
      { headers: { 'Cache-Control': 'private, max-age=86400', ...NOINDEX } },
    )
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400, headers: NOINDEX })
  }
}
