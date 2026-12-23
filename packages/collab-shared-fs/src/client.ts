import {
  MAX_CHUNK_BYTES,
  validateChunk,
  validateChunkData,
  type SharedFsEntry,
  type SharedFsReadResponse,
  type SharedFsRequest,
  type SharedFsShareInfo,
  type SharedFsStat,
  type SharedFsWriteResponse,
} from './protocol.ts'

export interface SharedFsClientOptions {
  readonly url: string
  readonly token: string
  readonly signal?: AbortSignal
}

export interface SharedFsClient {
  listDrives(): Promise<readonly SharedFsShareInfo[]>
  list(path: string): Promise<readonly SharedFsEntry[]>
  stat(path: string): Promise<SharedFsStat>
  read(path: string, offset?: number, length?: number): Promise<SharedFsReadResponse>
  write(path: string, data: string | Uint8Array, offset?: number, truncate?: boolean): Promise<SharedFsWriteResponse>
  mkdir(path: string, recursive?: boolean): Promise<void>
  unlink(path: string, recursive?: boolean): Promise<void>
  rename(path: string, destination: string): Promise<void>
}

function endpointUrl(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Shared filesystem URL must use HTTP or HTTPS')
  if (!url.pathname.endsWith('/rpc')) url.pathname = `${url.pathname.replace(/\/$/u, '')}/rpc`
  return url.href
}

function errorMessage(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'error' in value) return String((value as { error: unknown }).error)
  return String(value)
}

/** HTTP client used by B-side MCP tools and the local WebDAV adapter. */
export class SharedFsHttpClient implements SharedFsClient {
  private readonly url: string
  private readonly token: string
  private readonly signal: AbortSignal | undefined

  constructor(options: SharedFsClientOptions) {
    this.url = endpointUrl(options.url)
    this.token = options.token
    if (this.token.length < 32) throw new Error('Shared filesystem token must contain at least 32 characters')
    this.signal = options.signal
  }

  private async call<T>(request: SharedFsRequest): Promise<T> {
    this.signal?.throwIfAborted()
    const init: RequestInit = {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(request),
    }
    if (this.signal !== undefined) init.signal = this.signal
    const response = await fetch(this.url, init)
    const raw = await response.text()
    let value: unknown
    try { value = JSON.parse(raw) } catch { value = raw }
    if (!response.ok) throw new Error(`Shared filesystem request failed (${response.status}): ${errorMessage(value)}`)
    return value as T
  }

  listDrives(): Promise<readonly SharedFsShareInfo[]> {
    return this.call<SharedFsShareInfo[]>({ op: 'list_drives' })
  }

  list(path: string): Promise<readonly SharedFsEntry[]> {
    return this.call<SharedFsEntry[]>({ op: 'list', path })
  }

  stat(path: string): Promise<SharedFsStat> {
    return this.call<SharedFsStat>({ op: 'stat', path })
  }

  read(path: string, offset = 0, length = MAX_CHUNK_BYTES): Promise<SharedFsReadResponse> {
    const chunk = validateChunk(offset, length)
    return this.call<SharedFsReadResponse>({ op: 'read', path, offset: chunk.offset, length: chunk.length })
  }

  write(path: string, data: string | Uint8Array, offset = 0, truncate = false): Promise<SharedFsWriteResponse> {
    const value = typeof data === 'string' ? validateChunkData(data) : Buffer.from(data)
    if (value.length > MAX_CHUNK_BYTES) throw new Error(`Chunk data must be at most ${MAX_CHUNK_BYTES} bytes`)
    return this.call<SharedFsWriteResponse>({ op: 'write', path, offset, data: value.toString('base64'), truncate })
  }

  async mkdir(path: string, recursive = true): Promise<void> {
    await this.call({ op: 'mkdir', path, recursive })
  }

  async unlink(path: string, recursive = false): Promise<void> {
    await this.call({ op: 'unlink', path, recursive })
  }

  async rename(path: string, destination: string): Promise<void> {
    await this.call({ op: 'rename', path, destination })
  }
}

export function createSharedFsClient(options: SharedFsClientOptions): SharedFsClient {
  return new SharedFsHttpClient(options)
}
