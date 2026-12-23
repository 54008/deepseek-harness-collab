import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { realpath, lstat, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import type { AddressInfo } from 'node:net'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  formatVirtualPath,
  parseVirtualPath,
  validateChunk,
  validateChunkData,
  type SharedFsEntry,
  type SharedFsRequest,
  type SharedFsShare,
  type SharedFsShareInfo,
  type SharedFsStat,
  type SharedFsReadResponse,
  type SharedFsWriteResponse,
} from './protocol.ts'

// Kept as a local alias so callers can use one response type when switching operations.
type SharedFsResponse = SharedFsEntry[] | SharedFsStat | SharedFsReadResponse | SharedFsWriteResponse | SharedFsShareInfo[] | { ok: true }

export interface SharedFsProviderOptions {
  readonly shares: readonly SharedFsShare[]
  readonly host?: string
  readonly port?: number
  readonly token?: string
  readonly signal?: AbortSignal
}

export interface SharedFsEndpoint {
  readonly url: string
  readonly token: string
  readonly port: number
}

export interface SharedFsProvider extends SharedFsEndpoint {
  close(): Promise<void>
}

interface ResolvedPath {
  readonly share: SharedFsShare
  readonly virtualPath: string
  readonly absolutePath: string
}

class SharedFsHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'SharedFsHttpError'
  }
}

function json(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(body)),
  })
  response.end(body)
}

function inside(root: string, candidate: string): boolean {
  const value = relative(root, candidate)
  return value === '' || (!isAbsolute(value) && value !== '..' && !value.startsWith(`..${sep}`))
}

function validateShares(input: readonly SharedFsShare[]): SharedFsShare[] {
  const result: SharedFsShare[] = []
  const ids = new Set<string>()
  const aliases = new Set<string>()
  for (const share of input) {
    if (!share || typeof share !== 'object') throw new Error('Invalid shared filesystem share')
    const id = String(share.id ?? '').trim()
    const alias = String(share.alias ?? '').trim()
    const rootPath = String(share.rootPath ?? '').trim()
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(id)) throw new Error('Shared filesystem share id is invalid')
    const normalizedAlias = parseVirtualPath(`${alias}:`).alias
    if (ids.has(id) || aliases.has(normalizedAlias.toLowerCase())) throw new Error(`Duplicate shared filesystem share ${alias}`)
    if (share.mode !== 'read-only' && share.mode !== 'read-write') throw new Error(`Invalid mode for shared filesystem share ${alias}`)
    if (rootPath === '' || !isAbsolute(rootPath)) throw new Error(`Shared filesystem root must be absolute for ${alias}`)
    ids.add(id)
    aliases.add(normalizedAlias.toLowerCase())
    result.push({ id, alias: normalizedAlias, rootPath: resolve(rootPath), mode: share.mode })
  }
  if (result.length === 0) throw new Error('At least one shared filesystem share is required')
  return result
}

async function realRoot(rootPath: string): Promise<string> {
  const result = await realpath(rootPath)
  const info = await lstat(result)
  if (!info.isDirectory()) throw new Error(`Shared filesystem root is not a directory: ${rootPath}`)
  return result
}

async function nearestExisting(path: string): Promise<string> {
  let current = path
  for (;;) {
    try {
      await lstat(current)
      return current
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

async function entryFor(path: string, virtualPath: string, readOnly: boolean): Promise<SharedFsStat> {
  const info = await lstat(path)
  const type = info.isFile() ? 'file' : info.isDirectory() ? 'directory' : info.isSymbolicLink() ? 'symlink' : 'other'
  return {
    path: virtualPath,
    name: basename(path),
    type,
    size: info.size,
    mtimeMs: info.mtimeMs,
    mode: info.mode,
    isReadOnly: readOnly,
  }
}

function sourceToken(request: IncomingMessage): Buffer | undefined {
  const value = request.headers.authorization
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return undefined
  return Buffer.from(value.slice('Bearer '.length))
}

/** Select a physical private IPv4 address for an endpoint bound to every interface. */
function privateAddress(): string {
  const candidates: { address: string; virtual: boolean }[] = []
  for (const [interfaceName, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue
      if (!/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/u.test(entry.address)) continue
      candidates.push({
        address: entry.address,
        virtual: /(?:vmware|vmnet|virtualbox|vbox|hyper-v|vEthernet|wsl|docker|container|loopback|tap|tun)/iu.test(interfaceName),
      })
    }
  }
  const rank = (address: string): number => address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : 2
  candidates.sort((left, right) => Number(left.virtual) - Number(right.virtual) || rank(left.address) - rank(right.address))
  return candidates[0]?.address ?? '127.0.0.1'
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += value.length
    if (bytes > 2 * 1024 * 1024) throw new SharedFsHttpError(413, 'E2BIG', 'Shared filesystem request is too large')
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function errorStatus(error: unknown): number {
  if (error instanceof SharedFsHttpError) return error.status
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'ENOENT') return 404
  if (code === 'EEXIST' || code === 'ENOTEMPTY') return 409
  if (code === 'EACCES' || code === 'EPERM') return 403
  if (error instanceof SyntaxError) return 400
  return 500
}

/** A-side provider. Every operation is checked against the configured realpath boundary. */
export class SharedFsProviderImpl implements SharedFsProvider {
  readonly token: string
  url: string
  port: number
  private readonly server: ReturnType<typeof createServer>
  private readonly shares: SharedFsShare[]
  private readonly roots = new Map<string, string>()
  private stopping: Promise<void> | undefined

  private constructor(server: ReturnType<typeof createServer>, endpoint: SharedFsEndpoint, shares: SharedFsShare[]) {
    this.server = server
    this.token = endpoint.token
    this.url = endpoint.url
    this.port = endpoint.port
    this.shares = shares
  }

  static async start(options: SharedFsProviderOptions): Promise<SharedFsProviderImpl> {
    const shares = validateShares(options.shares)
    const roots = new Map<string, string>()
    for (const share of shares) roots.set(share.alias.toLowerCase(), await realRoot(share.rootPath))
    const token = options.token?.trim() || randomBytes(32).toString('hex')
    if (token.length < 32) throw new Error('Shared filesystem token must contain at least 32 characters')
    const server = createServer()
    const endpointReady = Promise.withResolvers<AddressInfo>()
    const failure = Promise.withResolvers<Error>()
    server.once('error', failure.reject)
    const provider = new SharedFsProviderImpl(server, { url: '', token, port: 0 }, shares)
    for (const [alias, root] of roots) provider.roots.set(alias, root)
    server.on('request', (request, response) => {
      provider.handle(request, response).catch((error) => {
        if (!response.headersSent) {
          const body = {
            error: error instanceof Error ? error.message : String(error),
            code: (error as { code?: string }).code,
          }
          json(response, errorStatus(error), body)
        } else {
          response.destroy()
        }
      })
    })
    const host = options.host ?? '0.0.0.0'
    server.listen(options.port ?? 0, host, () => endpointReady.resolve(server.address() as AddressInfo))
    const address = await Promise.race([endpointReady.promise, failure.promise.then((error) => { throw error })])
    server.off('error', failure.reject)
    const displayHost = host === '0.0.0.0' ? privateAddress() : host
    provider.url = `http://${displayHost}:${address.port}/rpc`
    ;(provider as { port: number }).port = address.port
    const abort = () => { void provider.close() }
    options.signal?.addEventListener('abort', abort, { once: true })
    return provider
  }

  private async resolvePath(value: string, requirePath: boolean, allowMissing: boolean): Promise<ResolvedPath> {
    const parsed = parseVirtualPath(value, requirePath)
    const share = this.shares.find(item => item.alias.toLowerCase() === parsed.alias.toLowerCase())
    if (share === undefined) throw new SharedFsHttpError(404, 'ENOENT', `Unknown shared filesystem alias ${parsed.alias}`)
    const root = this.roots.get(share.alias.toLowerCase())
    if (root === undefined) throw new Error(`Missing realpath for share ${share.alias}`)
    const candidate = parsed.relativePath === '.' ? root : resolve(root, ...parsed.relativePath.split('/'))
    try {
      const resolved = await realpath(candidate)
      if (!inside(root, resolved)) throw new SharedFsHttpError(403, 'EACCES', 'Shared filesystem path escapes its share')
      return { share, virtualPath: formatVirtualPath(share.alias, parsed.relativePath), absolutePath: resolved }
    } catch (error) {
      if (!allowMissing || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = await nearestExisting(dirname(candidate))
      const resolvedParent = await realpath(parent)
      if (!inside(root, resolvedParent)) throw new SharedFsHttpError(403, 'EACCES', 'Shared filesystem path escapes its share')
      return { share, virtualPath: formatVirtualPath(share.alias, parsed.relativePath), absolutePath: candidate }
    }
  }

  private async requireWrite(path: ResolvedPath): Promise<void> {
    if (path.share.mode === 'read-only') throw new SharedFsHttpError(403, 'EACCES', `Share ${path.share.alias} is read-only`)
  }

  private async operation(request: SharedFsRequest): Promise<SharedFsResponse> {
    switch (request.op) {
      case 'list_drives':
        return this.shares.map(share => ({ id: share.id, alias: share.alias, mode: share.mode }))
      case 'list': {
        const target = await this.resolvePath(request.path ?? '', false, false)
        const info = await lstat(target.absolutePath)
        if (!info.isDirectory()) throw new SharedFsHttpError(400, 'ENOTDIR', 'Shared filesystem list target is not a directory')
        const entries = await readdir(target.absolutePath, { withFileTypes: true })
        return Promise.all(entries.map(async (item) => {
          const childPath = join(target.absolutePath, item.name)
          const childVirtual = formatVirtualPath(target.share.alias, target.virtualPath.slice(target.share.alias.length + 2) === ''
            ? item.name : `${target.virtualPath.slice(target.share.alias.length + 2)}/${item.name}`)
          return entryFor(childPath, childVirtual, target.share.mode === 'read-only')
        }))
      }
      case 'stat': {
        const target = await this.resolvePath(request.path ?? '', true, false)
        return entryFor(target.absolutePath, target.virtualPath, target.share.mode === 'read-only')
      }
      case 'read': {
        const target = await this.resolvePath(request.path ?? '', true, false)
        const info = await stat(target.absolutePath)
        if (!info.isFile()) throw new SharedFsHttpError(400, 'EISDIR', 'Shared filesystem read target is not a file')
        const { offset, length } = validateChunk(request.offset, request.length)
        const handle = await open(target.absolutePath, 'r')
        try {
          const buffer = Buffer.allocUnsafe(length)
          const result = await handle.read(buffer, 0, length, offset)
          const data = buffer.subarray(0, result.bytesRead)
          return { path: target.virtualPath, offset, length: result.bytesRead, size: info.size, eof: offset + result.bytesRead >= info.size, data: data.toString('base64') }
        } finally { await handle.close() }
      }
      case 'write': {
        const target = await this.resolvePath(request.path ?? '', true, true)
        await this.requireWrite(target)
        const data = validateChunkData(request.data ?? '')
        const offset = request.offset ?? 0
        if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Chunk offset must be a non-negative integer')
        const parent = await realpath(dirname(target.absolutePath))
        const root = this.roots.get(target.share.alias.toLowerCase())!
        if (!inside(root, parent)) throw new SharedFsHttpError(403, 'EACCES', 'Shared filesystem path escapes its share')
        let writableFlag: 'w' | 'r+'
        try {
          await lstat(target.absolutePath)
          writableFlag = request.truncate && offset === 0 ? 'w' : 'r+'
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          writableFlag = 'w'
        }
        const handle = await open(target.absolutePath, writableFlag)
        try {
          await handle.write(data, 0, data.length, offset)
          if (request.truncate && offset === 0) await handle.truncate(data.length)
          const info = await handle.stat()
          return { path: target.virtualPath, offset, length: data.length, size: info.size }
        } finally { await handle.close() }
      }
      case 'mkdir': {
        const target = await this.resolvePath(request.path ?? '', true, true)
        await this.requireWrite(target)
        await mkdir(target.absolutePath, { recursive: request.recursive !== false })
        return { ok: true }
      }
      case 'unlink': {
        const target = await this.resolvePath(request.path ?? '', true, false)
        await this.requireWrite(target)
        await rm(target.absolutePath, { recursive: request.recursive === true, force: false })
        return { ok: true }
      }
      case 'rename': {
        const source = await this.resolvePath(request.path ?? '', true, false)
        const destination = await this.resolvePath(request.destination ?? '', true, true)
        await this.requireWrite(source)
        await this.requireWrite(destination)
        if (source.share.id !== destination.share.id) throw new SharedFsHttpError(400, 'EXDEV', 'Cross-share rename is not allowed')
        const parent = await realpath(dirname(destination.absolutePath))
        const root = this.roots.get(destination.share.alias.toLowerCase())!
        if (!inside(root, parent)) throw new SharedFsHttpError(403, 'EACCES', 'Shared filesystem path escapes its share')
        await rename(source.absolutePath, destination.absolutePath)
        return { ok: true }
      }
      default:
        throw new SharedFsHttpError(400, 'EINVAL', `Unknown shared filesystem operation ${String(request.op)}`)
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.url?.split('?', 1)[0] === '/healthz' && request.method === 'GET') return json(response, 200, { ok: true })
    if (request.url?.split('?', 1)[0] !== '/rpc' || request.method !== 'POST') return json(response, 404, { error: 'Not found' })
    const actual = sourceToken(request)
    const expected = Buffer.from(this.token)
    if (actual === undefined || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return json(response, 401, { error: 'Shared filesystem authentication failed', code: 'UNAUTHORIZED' })
    }
    const raw = await readBody(request)
    const body = JSON.parse(raw || '{}') as SharedFsRequest
    const result = await this.operation(body)
    json(response, 200, result)
  }

  async close(): Promise<void> {
    if (this.stopping !== undefined) return this.stopping
    this.stopping = new Promise<void>(resolve => this.server.close(() => resolve()))
    this.server.closeAllConnections()
    await this.stopping
  }
}

export async function startSharedFsProvider(options: SharedFsProviderOptions): Promise<SharedFsProvider> {
  return SharedFsProviderImpl.start(options)
}
