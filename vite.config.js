import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import { resolveGoogleMapsLink } from './functions/api/_googleMapsLink.js'
import { seoPlugin } from './seo.config.js'

// Local twin of functions/api/resolve-link.js: Pages Functions don't run under `vite` or `vite preview`.
function resolveLinkDevPlugin() {
  // Returns nothing on purpose: a function returned from configureServer runs as a post hook.
  const mount = (server) => {
    server.middlewares.use('/api/resolve-link', async (req, res) => {
      const target = new URL(req.url, 'http://localhost').searchParams.get('url')
      res.setHeader('Content-Type', 'application/json')
      if (!target) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'Parametro url mancante' }))
        return
      }
      try {
        res.end(JSON.stringify({ url: await resolveGoogleMapsLink(target) }))
      } catch (error) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message }))
      }
    })
  }
  return { name: 'resolve-link-dev', configureServer: mount, configurePreviewServer: mount }
}

// The map chunk is imported lazily, but it is needed on every visit: let the browser fetch it, and
// the UI fonts, in parallel with the entry script instead of after it.
function preloadCriticalPlugin() {
  return {
    name: 'preload-critical',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const tags = []
        const link = (attrs) => tags.push({ tag: 'link', attrs, injectTo: 'head' })
        for (const file of Object.values(bundle ?? {})) {
          if (file.type === 'asset' && /\/barlow-[\w-]+\.woff2$/.test(file.fileName)) {
            link({
              rel: 'preload',
              href: `/${file.fileName}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            })
          }
          const lazy = ['/src/map/stationMap.js', '/src/components/deferred.js']
          if (file.type === 'chunk' && lazy.some((path) => file.facadeModuleId?.endsWith(path))) {
            // Low priority: on a slow link the entry script and fonts must win the bandwidth, so the
            // panel paints first; the map still downloads in parallel instead of after it.
            link({ rel: 'modulepreload', href: `/${file.fileName}`, fetchpriority: 'low' })
            for (const css of file.viteMetadata?.importedCss ?? []) {
              link({ rel: 'preload', href: `/${css}`, as: 'style', fetchpriority: 'low' })
            }
          }
        }
        return tags
      },
    },
  }
}

const mimitProxy = {
  '/ospzApi': {
    target: 'https://carburanti.mise.gov.it',
    changeOrigin: true,
    secure: true,
  },
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    // Composition API only: drops the Options API runtime from the bundle.
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  plugins: [
    vue(),
    resolveLinkDevPlugin(),
    preloadCriticalPlugin(),
    seoPlugin(),
    ...(process.env.NODE_ENV === 'development' ? [vueDevTools()] : []),
  ],
  server: {
    host: true,
    port: 5174,
    strictPort: true,
    allowedHosts: true,
    proxy: mimitProxy,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    cssTarget: ['chrome111', 'safari16.4', 'firefox121'],
    assetsInlineLimit: 0,
    // MapLibre is one ~1 MB module, already split out and loaded after the first paint.
    chunkSizeWarningLimit: 1100,
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
    proxy: mimitProxy,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
