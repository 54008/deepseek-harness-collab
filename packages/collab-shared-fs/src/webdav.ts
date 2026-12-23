import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { parseVirtualPath, MAX_CHUNK_BYTES, type SharedFsEntry, type SharedFsStat } from './protocol.ts'
import type { SharedFsClient as SharedFsClientApi } from './client.ts'

export interface SharedFsWebDavOptions {
  readonly client: SharedFsClientApi
  readonly host?: string
  readonly port?: number
  readonly signal?: AbortSignal
}

export interface SharedFsWebDavServer {
  readonly url: string
  readonly port: number
  close(): Promise<void>
}

function xml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}

function send(response: ServerResponse, status: number, body = '', headers: Record<string, string> = {}): void {
  response.writeHead(status, { 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(body)), ...headers })
  response.end(body)
}

function pathFromRequest(request: IncomingMessage): { virtualPath?: string; urlPath: string } {
  const raw = decodeURIComponent((request.url ?? '/').split('?', 1)[0] ?? '/')
  const path = raw.replace(/^\/+|\/+$/gu, '')
  if (path === '') return { urlPath: '/' }
  const [alias, ...segments] = path.split('/')
  if (alias === undefined || alias === '') return { urlPath: raw }
  const relative = segments.join('/')
  const virtualPath = `${alias}:/${relative}`
  parseVirtualPath(virtualPath)
  return { virtualPath, urlPath: raw }
}

function href(base: string, virtualPath: string): string {
  const parsed = parseVirtualPath(virtualPath)
  return `${base.replace(/\/$/u, '')}/${parsed.alias}/${parsed.relativePath === '.' ? '' : parsed.relativePath}`
}

function propfindEntry(base: string, entry: SharedFsEntry | SharedFsStat, collection = entry.type === 'directory'): string {
  return `<D:response><D:href>${xml(href(base, entry.path))}</D:href><D:propstat><D:prop>`
    + `<D:displayname>${xml(entry.name)}</D:displayname>`
    + `<D:resourcetype>${collection ? '<D:collection/>' : ''}</D:resourcetype>`
    + `<D:getcontentlength>${entry.size}</D:getcontentlength>`
    + `<D:getlastmodified>${new Date(entry.mtimeMs).toUTCString()}</D:getlastmodified>`
    + '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>'
}

function destinationPath(request: IncomingMessage, base: string): string {
  const destination = request.headers.destination
  if (typeof destination !== 'string') throw new Error('MOVE requires a Destination header')
  const target = new URL(destination, `http://${base}`)
  const path = decodeURIComponent(target.pathname).replace(/^\/+|\/+$/gu, '')
  const [alias, ...segments] = path.split('/')
  return `${alias}:/${segments.join('/')}`
}

/** Loopback WebDAV facade. It never exposes the A-side provider beyond 127.0.0.1. */
export async function startSharedFsWebDav(options: SharedFsWebDavOptions): Promise<SharedFsWebDavServer> {
  const host = options.host ?? '127.0.0.1'
  if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') throw new Error('Shared filesystem WebDAV must bind to loopback')
  const client = options.client
  const server = createServer()
  const ready = Promise.withResolvers<AddressInfo>()
  const failed = Promise.withResolvers<Error>()
  server.once('error', failed.reject)
  const base = `${host === '::1' ? '[::1]' : host}`
  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const parsed = pathFromRequest(request)
    const method = request.method?.toUpperCase() ?? 'GET'
    if (method === 'OPTIONS') {
      send(response, 200, '', { allow: 'OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, DELETE, MOVE', dav: '1, 2' })
      return
    }
    if (parsed.virtualPath === undefined) {
      if (method !== 'PROPFIND' && method !== 'GET' && method !== 'HEAD') return send(response, 404, 'Not found')
      const shares = await client.listDrives()
      const body = method === 'PROPFIND'
        ? `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${shares.map(share => propfindEntry(`http://${base}:${server.address() && typeof server.address() === 'object' ? (server.address() as AddressInfo).port : 0}`, { path: `${share.alias}:/`, name: share.alias, type: 'directory', size: 0, mtimeMs: 0 })).join('')}</D:multistatus>`
        : shares.map(share => `${share.alias}/`).join('\n')
      return send(response, method === 'PROPFIND' ? 207 : 200, method === 'HEAD' ? '' : body, { 'content-type': method === 'PROPFIND' ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8' })
    }
    const virtualPath = parsed.virtualPath
    if (method === 'PROPFIND') {
      const info = await client.stat(virtualPath)
      const depth = request.headers.depth === '0' ? 0 : 1
      const entries = depth === 0 || info.type !== 'directory' ? [] : await client.list(virtualPath)
      const root = `http://${base}:${(server.address() as AddressInfo).port}`
      const body = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${propfindEntry(root, info)}${entries.map(entry => propfindEntry(root, entry)).join('')}</D:multistatus>`
      return send(response, 207, body, { 'content-type': 'application/xml; charset=utf-8' })
    }
    if (method === 'GET' || method === 'HEAD') {
      const info = await client.stat(virtualPath)
      if (info.type === 'directory') return send(response, 200, method === 'HEAD' ? '' : (await client.list(virtualPath)).map(entry => entry.name).join('\n'), { 'content-type': 'text/plain; charset=utf-8' })
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(info.size), 'cache-control': 'no-store' })
      if (method === 'HEAD') {
        response.end()
        return
      }
      let offset = 0
      while (offset < info.size) {
        const chunk = await client.read(virtualPath, offset, Math.min(MAX_CHUNK_BYTES, info.size - offset))
        const data = Buffer.from(chunk.data, 'base64')
        offset += data.length
        if (data.length === 0) break
        if (!response.write(data)) await new Promise<void>(resolve => response.once('drain', resolve))
      }
      response.end()
      return
    }
    if (method === 'PUT') {
      let offset = 0
      let wrote = false
      for await (const chunk of request) {
        const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        for (let start = 0; start < value.length || (!wrote && value.length === 0); start += MAX_CHUNK_BYTES) {
          const data = value.subarray(start, Math.min(value.length, start + MAX_CHUNK_BYTES))
          await client.write(virtualPath, data, offset, !wrote)
          offset += data.length
          wrote = true
          if (value.length === 0) break
        }
      }
      if (!wrote) await client.write(virtualPath, Buffer.alloc(0), 0, true)
      return send(response, 201)
    }
    if (method === 'MKCOL') {
      await client.mkdir(virtualPath, false)
      return send(response, 201)
    }
    if (method === 'DELETE') {
      await client.unlink(virtualPath, true)
      return send(response, 204)
    }
    if (method === 'MOVE') {
      const target = destinationPath(request, `${base}:${(server.address() as AddressInfo).port}`)
      await client.rename(virtualPath, target)
      return send(response, 201)
    }
    return send(response, 405, 'Method not allowed', { allow: 'OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, DELETE, MOVE' })
  }
  server.on('request', (request, response) => {
    handle(request, response).catch((error) => {
      const status = error instanceof Error && /read-only|authentication/i.test(error.message) ? 403 : 500
      const message = error instanceof Error ? error.message : String(error)
      send(response, status, message)
    })
  })
  server.listen(options.port ?? 0, host, () => ready.resolve(server.address() as AddressInfo))
  const address = await Promise.race([ready.promise, failed.promise.then((error) => { throw error })])
  server.off('error', failed.reject)
  const abort = () => { void close() }
  options.signal?.addEventListener('abort', abort, { once: true })
  let stopping: Promise<void> | undefined
  const close = async (): Promise<void> => {
    if (stopping !== undefined) return stopping
    options.signal?.removeEventListener('abort', abort)
    stopping = new Promise<void>(resolve => server.close(() => resolve()))
    server.closeAllConnections()
    await stopping
  }
  return { url: `http://${base}:${address.port}`, port: address.port, close }
}
