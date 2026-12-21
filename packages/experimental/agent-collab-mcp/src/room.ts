/** Private LAN room transport for the native collaboration MCP server. @module */
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import type { AddressInfo } from 'node:net'
import type { Context } from '@deepseek-ai/cordis'
import type { PermissionMode } from './index.ts'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import type { CollabMcpServer } from './server.ts'

export interface CollabLanRoomOptions {
  readonly permissionMode: PermissionMode
  readonly host: string
  readonly port: number
  readonly roomCode?: string | undefined
  readonly signal: AbortSignal
  readonly createAdapter: () => Promise<CollabMcpServer>
}

export interface CollabLanRoom {
  readonly roomCode: string
  readonly port: number
  close(): Promise<void>
}

interface RoomSession {
  id: string
  readonly adapter: CollabMcpServer
  readonly transport: NodeStreamableHTTPServerTransport
  closing: boolean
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

/** Start a stateful Streamable HTTP MCP room on a LAN interface. */
export async function startCollabLanRoom(ctx: Context, options: CollabLanRoomOptions): Promise<CollabLanRoom> {
  const roomCode = options.roomCode ?? generatedRoomCode()
  const sessions = new Map<string, RoomSession>()
  let closed = false

  const disposeSession = async (session: RoomSession): Promise<void> => {
    if (session.closing) return
    session.closing = true
    sessions.delete(session.id)
    await session.adapter.dispose().catch(() => undefined)
  }

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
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
    if (path !== '/mcp') {
      replyError(response, 404, 'Unknown collaboration room path')
      return
    }
    if (!authorized(request, roomCode)) {
      response.writeHead(401, { 'www-authenticate': 'Bearer' })
      response.end()
      return
    }

    const requestedId = request.headers['mcp-session-id']
    const sessionId = typeof requestedId === 'string' ? requestedId : undefined
    const existing = sessionId === undefined ? undefined : sessions.get(sessionId)
    if (existing !== undefined) {
      await existing.transport.handleRequest(request, response)
      return
    }
    if (request.method !== 'POST') {
      replyError(response, 400, 'MCP session is not initialized')
      return
    }

    const adapter = await options.createAdapter()
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: randomUUID })
    const session: RoomSession = { id: '', adapter, transport, closing: false }
    transport.onclose = () => { if (session.id !== '') void disposeSession(session) }
    try {
      await adapter.server.connect(transport)
      await transport.handleRequest(request, response)
      const id = transport.sessionId
      if (id === undefined) {
        await adapter.dispose()
        return
      }
      session.id = id
      sessions.set(id, session)
    } catch (error) {
      await adapter.dispose().catch(() => undefined)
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
  process.stderr.write(`[agent-collab-mcp] LAN collaboration room ready\nURL: ${url}\nRoom code: ${roomCode}\nDiscovery: ${discoveryUrl}\n`)
  ctx.logger.info('LAN collaboration room ready at %s with room code %s', url, roomCode)
  ctx.logger.info('LAN room discovery endpoint is %s', discoveryUrl)

  const abort = (): void => { void close() }
  options.signal.addEventListener('abort', abort, { once: true })
  async function close(): Promise<void> {
    if (closed) return
    closed = true
    options.signal.removeEventListener('abort', abort)
    await Promise.all([...sessions.values()].map(disposeSession))
    await new Promise<void>((resolve, reject) => {
      server.close(error => error === undefined ? resolve() : reject(error))
    }).catch(() => undefined)
  }
  return { roomCode, port, close }
}
