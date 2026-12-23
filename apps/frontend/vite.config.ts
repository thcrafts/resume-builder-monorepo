import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import {
  buildProxyOptions,
  createQuietProxyLogger,
  resolveNestProxyTarget,
} from './vite/proxy'

const sharedRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../packages/shared/src',
)

export default defineConfig(async ({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const port = env.VITE_BACKEND_PORT || '3001'
  const targetRef = { value: await resolveNestProxyTarget(port) }

  console.log(`[vite] proxying /api and /socket.io -> ${targetRef.value}`)

  const refreshTimer = setInterval(() => {
    void resolveNestProxyTarget(port).then((next) => {
      if (next !== targetRef.value) {
        targetRef.value = next
        console.log(`[vite] proxy target refreshed -> ${next}`)
      }
    })
  }, 15_000)
  refreshTimer.unref?.()

  // https (self-signed) unless VITE_HTTPS=0: browsers only let a secure page
  // overwrite a saved file or write into a chosen folder, and other computers
  // on the network only get a secure page over https.
  const https = env.VITE_HTTPS !== '0'
  console.log(
    https
      ? '[vite] https on (self-signed certificate; VITE_HTTPS=0 turns it off)'
      : '[vite] https off: other computers save "Name (1).pdf" instead of replacing',
  )

  const apiProxy = buildProxyOptions(targetRef)
  const socketProxy = buildProxyOptions(targetRef)
  socketProxy.ws = true

  return {
    customLogger: createQuietProxyLogger(),
    plugins: [react(), tailwindcss(), ...(https ? [basicSsl()] : [])],
    resolve: {
      extensionAlias: {
        '.js': ['.ts', '.js'],
      },
      alias: {
        '@resume-builder/shared': path.resolve(sharedRoot, 'index.ts'),
        '@': path.resolve(path.dirname(fileURLToPath(import.meta.url)), './src'),
      },
    },
    server: {
      // IPv4 on every interface: WSL forwards only IPv4 listeners to the
      // Windows localhost (a bare --host listens on IPv6 [::] only), and the
      // LAN keeps working.
      host: '0.0.0.0',
      fs: {
        allow: [
          path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
        ],
      },
      proxy: {
        '/api': apiProxy,
        '/socket.io': socketProxy,
      },
    },
  }
})
