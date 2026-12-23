// Indexable pages. The build turns this list into the sitemap and gives every page after the first its
// own copy of the app's HTML, with its own title, description and URL.

export const ORIGIN = 'https://eroga.lkev.in'

/** In sitemap order. The first is index.html as written; `vite` serves the app for every path. */
export const PAGES = [
  {
    path: '/',
    file: 'index.html',
    title: 'Prezzi benzina e diesel oggi, vicino a te · Eroga',
    description:
      'I distributori più economici intorno a te o lungo il tuo percorso: benzina, gasolio, GPL e metano, con i prezzi ufficiali comunicati al Ministero.',
  },
  {
    path: '/percorso',
    file: 'percorso.html',
    title: 'Distributori più economici sul percorso · Eroga',
    description:
      'Inserisci partenza e destinazione: Eroga trova i distributori più economici entro la deviazione che scegli e ti dice a che chilometro li incontri.',
  },
]

const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function swap(html, pattern, value) {
  if (!pattern.test(html)) throw new Error(`Manca ${pattern.source} in index.html`)
  return html.replace(pattern, (_match, head) => head + escapeHtml(value))
}

/** A copy of the app's HTML pointed at another page's URL, title and description. */
export function retitle(html, { path, title, description }) {
  const url = ORIGIN + path
  return [
    [/(<title>)[^<]*/, title],
    [/(<link\s+rel="canonical"\s+href=")[^"]*/, url],
    [/(<meta\s+name="description"\s+content=")[^"]*/, description],
    [/(<meta\s+property="og:url"\s+content=")[^"]*/, url],
    [/(<meta\s+property="og:title"\s+content=")[^"]*/, title],
    [/(<meta\s+property="og:description"\s+content=")[^"]*/, description],
  ].reduce((out, [pattern, value]) => swap(out, pattern, value), html)
}

/**
 * Pages serves 404.html with a 404 status for any unknown path. It is the app itself, kept out of
 * the index: a mistyped link still opens the map, and the app rewrites the address to /.
 */
export const notFound = (html) => swap(html, /(<meta\s+name="robots"\s+content=")[^"]*/, 'noindex')

export function sitemap(pages = PAGES) {
  const urls = pages.map((page) => `  <url><loc>${ORIGIN}${page.path}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`
}

export function seoPlugin() {
  return {
    name: 'seo',
    apply: 'build',
    // After vite:build-html, which emits index.html in this same hook.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const source = bundle['index.html']?.source
      if (!source) this.error('index.html non è nel bundle')
      const html = typeof source === 'string' ? source : new TextDecoder().decode(source)
      for (const page of PAGES.slice(1)) {
        this.emitFile({ type: 'asset', fileName: page.file, source: retitle(html, page) })
      }
      this.emitFile({ type: 'asset', fileName: '404.html', source: notFound(html) })
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() })
    },
  }
}
