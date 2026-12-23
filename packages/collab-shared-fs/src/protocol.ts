import { isAbsolute, posix, win32 } from 'node:path'

/** Maximum payload accepted by one shared filesystem RPC. */
export const MAX_CHUNK_BYTES = 512 * 1024

export type SharedFsMode = 'read-only' | 'read-write'

export interface SharedFsShare {
  readonly id: string
  readonly alias: string
  readonly rootPath: string
  readonly mode: SharedFsMode
}

export interface SharedFsShareInfo {
  readonly id: string
  readonly alias: string
  readonly mode: SharedFsMode
  readonly rootPath?: string
}

export type SharedFsEntryType = 'file' | 'directory' | 'symlink' | 'other'

export interface SharedFsEntry {
  readonly path: string
  readonly name: string
  readonly type: SharedFsEntryType
  readonly size: number
  readonly mtimeMs: number
  readonly mode?: number
}

export interface SharedFsStat extends SharedFsEntry {
  readonly isReadOnly: boolean
}

export interface SharedFsListRequest {
  readonly op: 'list'
  readonly path: string
}

export interface SharedFsStatRequest {
  readonly op: 'stat'
  readonly path: string
}

export interface SharedFsReadRequest {
  readonly op: 'read'
  readonly path: string
  readonly offset?: number
  readonly length?: number
}

export interface SharedFsWriteRequest {
  readonly op: 'write'
  readonly path: string
  readonly offset?: number
  readonly data: string
  readonly truncate?: boolean
}

export interface SharedFsMkdirRequest {
  readonly op: 'mkdir'
  readonly path: string
  readonly recursive?: boolean
}

export interface SharedFsUnlinkRequest {
  readonly op: 'unlink'
  readonly path: string
  readonly recursive?: boolean
}

export interface SharedFsRenameRequest {
  readonly op: 'rename'
  readonly path: string
  readonly destination: string
}

export interface SharedFsRequest {
  readonly op: 'list_drives' | 'list' | 'stat' | 'read' | 'write' | 'mkdir' | 'unlink' | 'rename'
  readonly path?: string
  readonly destination?: string
  readonly offset?: number
  readonly length?: number
  readonly data?: string
  readonly truncate?: boolean
  readonly recursive?: boolean
}

export interface SharedFsReadResponse {
  readonly path: string
  readonly offset: number
  readonly length: number
  readonly size: number
  readonly eof: boolean
  readonly data: string
}

export interface SharedFsWriteResponse {
  readonly path: string
  readonly offset: number
  readonly length: number
  readonly size: number
}

export interface SharedFsRpcErrorBody {
  readonly error: string
  readonly code?: string
}

/** Normalize a share alias while refusing path syntax that is ambiguous cross-platform. */
export function normalizeAlias(value: string): string {
  const alias = value.trim().normalize('NFC')
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(alias)) {
    throw new Error('Shared filesystem alias must start with a letter and contain only letters, digits, _ or -')
  }
  return alias
}

/** Return an alias and POSIX relative path from `alias:/path` or `alias:path`. */
export function parseVirtualPath(value: string, requirePath = false): { alias: string; relativePath: string } {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) throw new Error('Shared filesystem path is required')
  const match = /^([^:/\\]+):(?:\/(.*))?$/u.exec(value)
  if (match === null) throw new Error('Shared filesystem paths must use alias:/relative/path')
  const alias = normalizeAlias(match[1] ?? '')
  const raw = (match[2] ?? '').normalize('NFC').replaceAll('\\', '/')
  if (raw.startsWith('/') || isAbsolute(raw) || win32.isAbsolute(raw)) throw new Error('Absolute shared filesystem paths are not allowed')
  const normalized = posix.normalize(raw || '.')
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../') || normalized.includes('\0')) {
    throw new Error('Shared filesystem path escapes its share')
  }
  if (requirePath && normalized === '.') throw new Error('A file path is required')
  const segments = normalized === '.' ? [] : normalized.split('/')
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..' || /[<>:"|?*]/u.test(segment)) {
      throw new Error('Shared filesystem path contains an invalid segment')
    }
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu.test(segment)) {
      throw new Error('Windows device names are not valid shared filesystem segments')
    }
  }
  return { alias, relativePath: normalized }
}

export function formatVirtualPath(alias: string, relativePath: string): string {
  const normalizedAlias = normalizeAlias(alias)
  const normalizedPath = parseVirtualPath(`${normalizedAlias}:/${relativePath}`).relativePath
  return `${normalizedAlias}:/${normalizedPath === '.' ? '' : normalizedPath}`
}

export function validateChunk(offset: number | undefined, length: number | undefined): { offset: number; length: number } {
  const normalizedOffset = offset ?? 0
  const normalizedLength = length ?? MAX_CHUNK_BYTES
  if (!Number.isSafeInteger(normalizedOffset) || normalizedOffset < 0) throw new Error('Chunk offset must be a non-negative integer')
  if (!Number.isSafeInteger(normalizedLength) || normalizedLength < 0 || normalizedLength > MAX_CHUNK_BYTES) {
    throw new Error(`Chunk length must be between 0 and ${MAX_CHUNK_BYTES} bytes`)
  }
  return { offset: normalizedOffset, length: normalizedLength }
}

export function validateChunkData(value: string): Buffer {
  if (typeof value !== 'string' || value.length === 0) return Buffer.alloc(0)
  const data = Buffer.from(value, 'base64')
  if (data.length > MAX_CHUNK_BYTES) throw new Error(`Chunk data must be at most ${MAX_CHUNK_BYTES} bytes`)
  return data
}
