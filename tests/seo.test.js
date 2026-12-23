import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ORIGIN, PAGES, notFound, retitle, sitemap } from '../seo.config.js'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const read = (source, pattern) => pattern.exec(source)?.[1]

describe('seo pages', () => {
  it('index.html carries the head of the first page', () => {
    const [home] = PAGES
    expect(read(html, /<title>([^<]*)/)).toBe(home.title)
    expect(read(html, /name="description"\s+content="([^"]*)/)).toBe(home.description)
    expect(read(html, /property="og:title"\s+content="([^"]*)/)).toBe(home.title)
    expect(read(html, /property="og:description"\s+content="([^"]*)/)).toBe(home.description)
    expect(read(html, /rel="canonical"\s+href="([^"]*)/)).toBe(`${ORIGIN}/`)
  })

  it('points a copy of the app at another page', () => {
    const page = PAGES[1]
    const copy = retitle(html, page)
    expect(read(copy, /<title>([^<]*)/)).toBe(page.title)
    expect(read(copy, /rel="canonical"\s+href="([^"]*)/)).toBe(ORIGIN + page.path)
    expect(read(copy, /property="og:url"\s+content="([^"]*)/)).toBe(ORIGIN + page.path)
    expect(read(copy, /property="og:title"\s+content="([^"]*)/)).toBe(page.title)
    expect(copy).not.toContain(PAGES[0].description)
  })

  it('fails the build when a tag it rewrites is missing', () => {
    expect(() => retitle('<title>Eroga</title>', PAGES[1])).toThrow(/canonical/)
  })

  it('keeps the 404 copy out of the index', () => {
    expect(read(notFound(html), /name="robots"\s+content="([^"]*)/)).toBe('noindex')
  })

  it('lists every page in the sitemap', () => {
    const xml = sitemap()
    for (const page of PAGES) expect(xml).toContain(`<loc>${ORIGIN}${page.path}</loc>`)
  })
})
