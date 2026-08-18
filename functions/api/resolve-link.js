import { resolveGoogleMapsLink } from './_googleMapsLink.js'

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() })
}

export async function onRequestGet({ request }) {
  const target = new URL(request.url).searchParams.get('url')
  if (!target) {
    return Response.json(
      { error: 'Parametro url mancante' },
      { status: 400, headers: corsHeaders() },
    )
  }

  try {
    const url = await resolveGoogleMapsLink(target)
    return Response.json({ url }, { headers: corsHeaders() })
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400, headers: corsHeaders() })
  }
}
