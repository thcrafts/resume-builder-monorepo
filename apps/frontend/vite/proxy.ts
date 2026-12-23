/*
 * The dev server's proxy to the Nest backend: which address reaches it (a
 * LAN IP when something else owns 127.0.0.1:3001), proxy options that keep
 * working when the backend restarts, and a logger without the noise of
 * aborted requests.
 */
import net from 'node:net'
import os from 'node:os'
import { createLogger, type Logger, type ProxyOptions } from 'vite'

const PROXY_DISCONNECT_CODES = new Set([
  'ECONNABORTED', 'ECONNRESET', 'EPIPE', 'ERR_STREAM_WRITE_AFTER_END',
])

function isProxyDisconnect(error?: { message?: string; code?: string } | null): boolean {
  return PROXY_DISCONNECT_CODES.has(error?.code ?? '') ||
    /^(socket hang up|This socket has been ended by the other party)$/i.test(error?.message ?? '')
}

/**
 * Cursor often steals 127.0.0.1:3001, so loopback never reaches Nest.
 * Prefer a LAN IPv4 that actually accepts TCP on the Nest port.
 */
function lanIpv4Candidates(): string[] {
  const preferred: string[] = []
  const fallback: string[] = []

  for (const nets of Object.values(os.networkInterfaces())) {
    for (const netInfo of nets ?? []) {
      const family = String(netInfo.family)
      if ((family !== 'IPv4' && family !== '4') || netInfo.internal) continue
      if (
        netInfo.address.startsWith('192.168.') ||
        netInfo.address.startsWith('10.')
      ) {
        preferred.push(netInfo.address)
      } else {
        fallback.push(netInfo.address)
      }
    }
  }

  return [...preferred, ...fallback]
}

function canConnect(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (ok: boolean) => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

export async function resolveNestProxyTarget(port: string): Promise<string> {
  const fromEnv = process.env.VITE_PROXY_TARGET || process.env.NEST_PROXY_TARGET
  if (fromEnv) return fromEnv

  const portNum = Number(port) || 3001
  for (const host of lanIpv4Candidates()) {
    if (await canConnect(host, portNum)) {
      return `http://${host}:${port}`
    }
  }

  const lan = lanIpv4Candidates()[0]
  if (lan) return `http://${lan}:${port}`
  // Last resort only — Cursor often owns this and returns 404.
  return `http://127.0.0.1:${port}`
}

/** Drop Vite's noisy proxy stacks when the browser aborts mid-response. */
export function createQuietProxyLogger(): Logger {
  const logger = createLogger()
  const originalError = logger.error.bind(logger)

  logger.error = (msg, options) => {
    if (
      /(?:http proxy error|ws proxy (?:socket )?error):/.test(msg) &&
      options?.error && isProxyDisconnect(options.error)
    ) {
      return
    }
    originalError(msg, options)
  }

  return logger
}

export function buildProxyOptions(targetRef: { value: string }): ProxyOptions {
  return {
    // Use a live getter — never hardcode 127.0.0.1 (Cursor steals it → 404).
    get target() {
      return targetRef.value
    },
    changeOrigin: true,
    // Append the browser's address to X-Forwarded-For: the backend needs it to
    // tell this PC's browser (may save into the local resume folder) from others.
    xfwd: true,
    secure: false,
    timeout: 120_000,
    proxyTimeout: 120_000,
    configure: (proxy) => {
      proxy.on('error', (err, _req, res) => {
        if (isProxyDisconnect(err) || ('code' in err && err.code === 'ECONNREFUSED')) {
          const response = res as {
            writeHead?: (code: number, headers: Record<string, string>) => void
            end?: (body: string) => void
            headersSent?: boolean
            writableEnded?: boolean
            destroyed?: boolean
          }
          if (
            response?.writeHead &&
            !response.headersSent &&
            !response.writableEnded &&
            !response.destroyed
          ) {
            response.writeHead?.(502, { 'Content-Type': 'application/json' })
            response.end?.(
              JSON.stringify({
                message:
                  'Backend unavailable — Nest may still be starting. Retry shortly.',
              }),
            )
          }
        }
        // Vite logs upstream errors that are not routine socket disconnects.
      })

      proxy.on('proxyReq', (proxyReq, _req, res) => {
        res.on('close', () => {
          if (!res.writableEnded) {
            proxyReq.destroy()
          }
        })
      })

      proxy.on('proxyReqWs', (proxyReq, _req, socket) => {
        socket.on('close', () => {
          proxyReq.destroy()
        })
        socket.on('error', () => {
          proxyReq.destroy()
        })
      })
    },
  }
}
