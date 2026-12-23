import WebSocket from 'ws'

export interface RelayHostOptions {
  readonly relayUrl: string
  readonly roomId: string
  readonly roomSecret: string
  readonly localMcpUrl: string
  readonly signal: AbortSignal
}

export interface RelayHostBridge {
  close(): Promise<void>
}

interface HttpRequestEnvelope {
  readonly type: 'http-request'
  readonly id: string
  readonly method: string
  readonly path: string
  readonly headers?: Record<string, string>
  readonly body?: string
}

interface HttpResponseEnvelope {
  readonly type: 'http-response'
  readonly id: string
  readonly status: number
  readonly headers: Record<string, string>
  readonly body: string
}

function websocketUrl(url: string): string {
  const parsed = new URL(url)
  if (parsed.protocol === 'http:') parsed.protocol = 'ws:'
  if (parsed.protocol === 'https:') parsed.protocol = 'wss:'
  if (!parsed.pathname.endsWith('/ws')) parsed.pathname = `${parsed.pathname.replace(/\/$/u, '')}/ws`
  return parsed.href
}

function localUrl(base: string, requestPath: string): string {
  return new URL(requestPath, base.endsWith('/') ? base : `${base}/`).href
}

/** Keep a B-side outbound WebSocket and proxy HTTP MCP requests to the local room. */
export function startRelayHost(options: RelayHostOptions): RelayHostBridge {
  let socket: WebSocket | undefined
  let stopped = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retryDelay = 500
  const pending = new Set<Promise<void>>()

  const connect = (): void => {
    if (stopped || options.signal.aborted) return
    const current = new WebSocket(websocketUrl(options.relayUrl))
    socket = current
    current.once('open', () => {
      retryDelay = 500
      current.send(JSON.stringify({ roomId: options.roomId, role: 'host', token: options.roomSecret }))
    })
    current.on('message', (value) => {
      let request: HttpRequestEnvelope
      try { request = JSON.parse(value.toString()) as HttpRequestEnvelope } catch { return }
      if (request.type !== 'http-request' || request.id === '') return
      const work = proxyRequest(current, request)
      pending.add(work)
      void work.finally(() => pending.delete(work))
    })
    current.once('close', () => {
      if (socket === current) socket = undefined
      if (!stopped && !options.signal.aborted) {
        retryTimer = setTimeout(connect, retryDelay)
        retryDelay = Math.min(retryDelay * 2, 30_000)
      }
    })
    current.once('error', () => current.close())
  }

  const proxyRequest = async (current: WebSocket, request: HttpRequestEnvelope): Promise<void> => {
    let response: Response
    try {
      const headers = new Headers(request.headers)
      headers.delete('host')
      const body = request.body === undefined ? undefined : Buffer.from(request.body, 'base64')
      const init: RequestInit = { method: request.method, headers, signal: options.signal }
      if (request.method !== 'GET' && request.method !== 'HEAD' && body !== undefined) init.body = body
      response = await fetch(localUrl(options.localMcpUrl, request.path), init)
    } catch (error) {
      response = new Response(String(error), { status: 502 })
    }
    const body = Buffer.from(await response.arrayBuffer()).toString('base64')
    const result: HttpResponseEnvelope = {
      type: 'http-response', id: request.id, status: response.status,
      headers: Object.fromEntries(response.headers.entries()), body,
    }
    if (current.readyState === WebSocket.OPEN) current.send(JSON.stringify(result))
  }

  const abort = (): void => { void bridge.close() }
  options.signal.addEventListener('abort', abort, { once: true })
  connect()
  const bridge: RelayHostBridge = {
    async close() {
      if (stopped) return
      stopped = true
      options.signal.removeEventListener('abort', abort)
      if (retryTimer !== undefined) clearTimeout(retryTimer)
      socket?.close()
      await Promise.allSettled([...pending])
    },
  }
  return bridge
}
