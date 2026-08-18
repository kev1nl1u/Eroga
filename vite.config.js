import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import { resolveGoogleMapsLink } from './functions/api/_googleMapsLink.js'

// Dev-only twin of functions/api/resolve-link.js (Pages Functions don't run under `vite dev`).
function resolveLinkDevPlugin() {
  return {
    name: 'resolve-link-dev',
    configureServer(server) {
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
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    resolveLinkDevPlugin(),
    ...(process.env.NODE_ENV === 'development' ? [vueDevTools()] : []),
  ],
  server: {
    host: true,
    port: 5174,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/ospzApi': {
        target: 'https://carburanti.mise.gov.it',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
