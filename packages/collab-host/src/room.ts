/** Private LAN room transport for the native collaboration MCP server. @module */
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { hostname, networkInterfaces } from 'node:os'
import type { AddressInfo } from 'node:net'
import type { Context } from '@deepseek-ai/cordis'
import type { PermissionMode } from './index.ts'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import type { CollabMcpServer } from './server.ts'

/** Listener configuration and connection factory owned by the B profile. */
export interface CollabLanRoomOptions {
  readonly permissionMode: PermissionMode
  readonly cwd: string
  readonly host: string
  readonly port: number
  readonly roomCode?: string | undefined
  readonly signal: AbortSignal
  readonly createAdapter: (signal: AbortSignal) => Promise<CollabMcpServer>
  /** Idle sessions are reclaimed after this many milliseconds. */
  readonly idleTimeoutMs?: number
}

/** A listening room with the code and actual port selected at startup. */
export interface CollabLanRoom {
  readonly roomCode: string
  readonly port: number
  readonly url: string
  close(): Promise<void>
}

interface RoomSession {
  id: string
  readonly lifetime: AbortController
  readonly adapter: CollabMcpServer
  readonly transport: NodeStreamableHTTPServerTransport
  lastActivity: number
  closing?: Promise<void>
}

interface AuthFailureBucket {
  failures: number
  blockedUntil: number
}

function privateAddresses(): readonly string[] {
  const result: { address: string; virtual: boolean }[] = []
  for (const [interfaceName, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue
      if (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/.test(entry.address)) {
        result.push({
          address: entry.address,
          virtual: /(?:vmware|vmnet|virtualbox|vbox|hyper-v|vEthernet|wsl|docker|container|loopback|tap|tun)/i.test(interfaceName),
        })
      }
    }
  }
  const rank = (address: string): number => address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : 2
  return result.sort((left, right) => Number(left.virtual) - Number(right.virtual) || rank(left.address) - rank(right.address))
    .map(entry => entry.address)
}

function generatedRoomCode(): string {
  return String(randomInt(100000, 1000000))
}

function authorized(request: IncomingMessage, roomCode: string): boolean {
  const value = request.headers.authorization
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return false
  const actual = Buffer.from(value.slice('Bearer '.length))
  const expected = Buffer.from(roomCode)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function sourceAddress(request: IncomingMessage): string {
  return request.socket.remoteAddress?.replace(/^::ffff:/u, '') ?? 'unknown'
}

function replyJson(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) })
  response.end(body)
}

function replyError(response: ServerResponse, status: number, message: string): void {
  replyJson(response, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null })
}

function roomUrl(host: string, port: number): string {
  const address = privateAddresses()[0]
  const display = host === '0.0.0.0' ? (address ?? '127.0.0.1') : host
  return `http://${display}:${port}/mcp`
}

/**
 * Start a stateful Streamable HTTP MCP room on a LAN interface.
 * @param ctx - Profile logging context.
 * @param options - B-side port, workspace, authentication and session factory.
 * @returns The listening room and its asynchronous shutdown operation.
 */
export async function startCollabLanRoom(ctx: Context, options: CollabLanRoomOptions): Promise<CollabLanRoom> {
  const roomCode = options.roomCode ?? generatedRoomCode()
  const sessions = new Map<string, RoomSession>()
  const authFailures = new Map<string, AuthFailureBucket>()
  const idleTimeoutMs = options.idleTimeoutMs ?? 5 * 60 * 1000
  const idleSweep = setInterval(() => {
    const now = Date.now()
    for (const session of sessions.values()) {
      if (now - session.lastActivity > idleTimeoutMs) void disposeSession(session)
    }
  }, Math.min(idleTimeoutMs, 30_000))
  idleSweep.unref()
  let stopping: Promise<void> | undefined
  const disposing = new Set<Promise<void>>()

  const disposeSession = (session: RoomSession): Promise<void> => {
    if (session.closing !== undefined) return session.closing
    sessions.delete(session.id)
    session.lifetime.abort()
    const closing = Promise.resolve().then(() => session.adapter.dispose())
      .catch(error => ctx.logger.warn('Cannot close LAN session: %s', error))
      .finally(() => disposing.delete(closing))
    session.closing = closing
    disposing.add(closing)
    return closing
  }

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (stopping !== undefined) return replyError(response, 503, 'Room is closing')
    const path = request.url?.split('?', 1)[0] ?? '/'
    if (request.method === 'GET' && path === '/room') {
      replyJson(response, 200, {
        name: 'dsh-agent-collab-lan',
        protocol: 1,
        mcp: '/mcp',
        addresses: privateAddresses(),
        port: (server.address() as AddressInfo | null)?.port ?? options.port,
        codeRequired: true,
      })
      return
    }
    if (request.method === 'GET' && path === '/status') {
      if (!authorized(request, roomCode)) {
        response.writeHead(401, { 'www-authenticate': 'Bearer' })
        response.end()
        return
      }
      const tools = new Set<string>()
      for (const session of sessions.values()) {
        for (const tool of session.adapter.agent.ctx.tools.getAll(session.adapter.agent)) tools.add(tool.name)
      }
      replyJson(response, 200, {
        hostname: hostname(),
        platform: process.platform,
        arch: process.arch,
        cwd: options.cwd,
        permissionMode: options.permissionMode,
        tools: [...tools].sort(),
        idle: sessions.size === 0,
        activeSessions: sessions.size,
      })
      return
    }
    if (path !== '/mcp') {
      replyError(response, 404, 'Unknown collaboration room path')
      return
    }
    const source = sourceAddress(request)
    const bucket = authFailures.get(source)
    const now = Date.now()
    if (bucket !== undefined && bucket.blockedUntil > now) {
      response.writeHead(429, { 'retry-after': String(Math.ceil((bucket.blockedUntil - now) / 1000)) })
      response.end()
      return
    }
    if (!authorized(request, roomCode)) {
      const next = bucket ?? { failures: 0, blockedUntil: 0 }
      next.failures += 1
      if (next.failures >= 5) {
        next.failures = 0
        next.blockedUntil = now + 10 * 60 * 1000
      }
      authFailures.set(source, next)
      response.writeHead(next.blockedUntil > now ? 429 : 401, {
        'www-authenticate': 'Bearer',
        ...(next.blockedUntil > now ? { 'retry-after': '600' } : {}),
      })
      response.end()
      return
    }
    authFailures.delete(source)

    const requestedId = request.headers['mcp-session-id']
    const sessionId = typeof requestedId === 'string' ? requestedId : undefined
    const existing = sessionId === undefined ? undefined : sessions.get(sessionId)
    if (existing !== undefined) {
      existing.lastActivity = Date.now()
      await existing.transport.handleRequest(request, response)
      if (request.method === 'DELETE' && response.statusCode < 300) await disposeSession(existing)
      return
    }
    if (sessionId !== undefined) {
      replyError(response, 404, 'Unknown MCP session')
      return
    }
    if (request.method !== 'POST') {
      replyError(response, 400, 'MCP session is not initialized')
      return
    }

    const lifetime = new AbortController()
    const adapter = await options.createAdapter(AbortSignal.any([options.signal, lifetime.signal]))
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: randomUUID })
    const session: RoomSession = { id: '', lifetime, adapter, transport, lastActivity: Date.now() }
    transport.onclose = () => { void disposeSession(session) }
    try {
      options.signal.throwIfAborted()
      await adapter.server.connect(transport)
      await transport.handleRequest(request, response)
      const id = transport.sessionId
      if (id === undefined || options.signal.aborted || session.closing !== undefined) {
        await disposeSession(session)
        return
      }
      session.id = id
      session.lastActivity = Date.now()
      sessions.set(id, session)
    } catch (error) {
      await disposeSession(session)
      throw error
    }
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (!response.headersSent) replyError(response, 500, error instanceof Error ? error.message : String(error))
      else response.destroy()
    })
  })
  const listening = Promise.withResolvers<void>()
  const failed = Promise.withResolvers<Error>()
  server.once('error', failed.reject)
  server.listen(options.port, options.host, listening.resolve)
  await Promise.race([listening.promise, failed.promise.then((error) => { throw error })])
  server.off('error', failed.reject)
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : options.port
  const url = roomUrl(options.host, port)
  const discoveryUrl = `http://${options.host === '0.0.0.0' ? (privateAddresses()[0] ?? '127.0.0.1') : options.host}:${port}/room`
  // The launcher may route structured logs away from the interactive terminal.
  // Keep the values needed by the other computer on stderr so the host can copy them.
  process.stderr.write(`[collab-host] LAN collaboration room ready / 局域网房间已开启\nMCP URL: ${url}\nRoom code / 房间码: ${roomCode}\n工作目录: ${options.cwd}\n权限: ${options.permissionMode}\nDiscovery: ${discoveryUrl}\n`)
  ctx.logger.info('LAN collaboration room ready at %s', url)

  const abort = (): void => { void close() }
  options.signal.addEventListener('abort', abort, { once: true })
  function close(): Promise<void> {
    if (stopping !== undefined) return stopping
    options.signal.removeEventListener('abort', abort)
    stopping = (async () => {
      const stopped = new Promise<void>((resolve) => { server.close(() => resolve()) })
      await Promise.all([...sessions.values()].map(disposeSession))
      clearInterval(idleSweep)
      server.closeAllConnections()
      await stopped
      await Promise.all(disposing)
    })()
    return stopping
  }
  if (options.signal.aborted) await close()
  return { roomCode, port, url, close }
}
