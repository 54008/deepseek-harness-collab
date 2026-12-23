/** Native DeepSeek Harness collaboration tools served over MCP stdio or a LAN room. @module */
import { realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { exitOnStdinEnd, internals, parseCmdline } from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-exec-host'
import type {} from '@deepseek-ai/dsh-exec-host-policy'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { Command } from 'commander'
import { RoomConsole } from './room-turn.ts'
import { startCollabLanRoom, type CollabLanRoom } from './room.ts'
import { createCollabMcpServer } from './server.ts'
import type { CollabMcpServer } from './server.ts'
import { startRelayHost, type RelayHostBridge } from './relay.ts'
import {
  createSharedFsClient,
  startSharedFsProvider,
  startSharedFsWebDav,
  type SharedFsProvider,
  type SharedFsShare,
  type SharedFsWebDavServer,
} from '@deepseek-ai/dsh-collab-shared-fs'

export const name = 'collab-host'
export const inject = [
  'execHosts', 'execHostPolicy', 'agents', 'tools', 'attachments', 'systemPrompt',
  'cmdlineArgs', 'appReady', 'appExit', 'profileContext',
]

/** Initial sandbox policy applied to a connected Agent. */
export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access'
/** Transport and host ownership selected by the startup profile. */
export type CollabTransportMode = 'stdio' | 'lan-host' | 'wan-host'

/** Validated settings for the collaboration frontend. */
export interface Config {
  /** Default policy sent to native file and shell tools. */
  permissionMode: PermissionMode
  /** `stdio` serves one MCP client. `lan-host` creates a private LAN MCP room. */
  mode: CollabTransportMode
  /** Workspace on the computer hosting the LAN room. */
  roomCwd?: string
  /** LAN bind address used by `lan-host`. */
  httpHost: string
  /** LAN TCP port used by `lan-host`. */
  httpPort: number
  /** Shared room code. Omission generates a six digit code at startup. */
  roomCode?: string
  /** WAN relay WebSocket endpoint, room id, and high entropy secret. */
  relayUrl?: string
  relayRoomId?: string
  relaySecret?: string
  /** A-side provider settings or B-side provider endpoint for shared files. */
  sharedFsRoot?: string
  sharedFsShares?: string
  sharedFsBind: string
  sharedFsPort: number
  sharedFsToken?: string
  sharedFsUrl?: string
  sharedFsMountPort: number
}

export const Config: Schema<Partial<Config>, Config> = Schema.object({
  permissionMode: Schema.union([
    Schema.const('read-only'),
    Schema.const('workspace-write'),
    Schema.const('danger-full-access'),
  ]).default('workspace-write'),
  mode: Schema.union([Schema.const('stdio'), Schema.const('lan-host'), Schema.const('wan-host')]).default('stdio'),
  roomCwd: Schema.string(),
  httpHost: Schema.string().default('0.0.0.0'),
  httpPort: Schema.natural().min(0).max(65535).default(39875),
  roomCode: Schema.string().min(4),
  relayUrl: Schema.string().default(''),
  relayRoomId: Schema.string().default(''),
  relaySecret: Schema.union([Schema.string().min(32), Schema.const('')]).default(''),
  sharedFsRoot: Schema.string(),
  sharedFsShares: Schema.string(),
  sharedFsBind: Schema.string().default('0.0.0.0'),
  sharedFsPort: Schema.natural().min(0).max(65535).default(39876),
  sharedFsToken: Schema.string().default(''),
  sharedFsUrl: Schema.string().default(''),
  sharedFsMountPort: Schema.natural().min(0).max(65535).default(0),
})

function sharedFsShares(config: Config): readonly SharedFsShare[] {
  const value = config.sharedFsShares?.trim()
  const root = config.sharedFsRoot?.trim()
  if (!value && !root) return []
  const parsed: unknown = value ? JSON.parse(value) : [{ id: 'default', alias: 'shared', rootPath: root, mode: 'read-write' }]
  if (!Array.isArray(parsed)) throw new Error('DSH_COLLAB_SHARED_FS_SHARES must be a JSON array')
  return parsed.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) throw new Error(`Shared filesystem share ${index + 1} is invalid`)
    const item = entry as Record<string, unknown>
    return {
      id: String(item.id ?? `share-${index + 1}`),
      alias: String(item.alias ?? item.id ?? `share-${index + 1}`),
      rootPath: String(item.rootPath ?? ''),
      mode: item.mode === 'read-only' ? 'read-only' : 'read-write',
    } as SharedFsShare
  })
}

/** Start the selected stdio frontend or LAN room host. */
export function apply(ctx: Context, config: Config): void {
  const ready = ctx.get('appReady')
  const exit = ctx.get('appExit')
  const profile = ctx.get('profileContext')
  if (ready === undefined || exit === undefined || profile === undefined) {
    throw new Error('Agent collaboration MCP requires the dsh profile launcher')
  }
  const commandName = `dsh --profile ${profile.name}`
  const program = new Command(commandName)
    .description('Serve DeepSeek Harness native collaboration tools over stdio or a private LAN room.')
    .addHelpText('after', `
Examples:
  ${commandName}                                  serve one stdio MCP client
  DSH_COLLAB_SSH_HOSTS=build,test ${commandName}   allow selected SSH aliases
  DSH_COLLAB_PERMISSION_MODE=danger-full-access ${commandName}  allow unconfined remote commands
  DSH_COLLAB_ROOM_CODE=123456 ${commandName} --patch cordis.lan-host.patch.yml  create a LAN room
`)
  let accepted: true | undefined
  program.action(() => { accepted = true })
  parseCmdline(ctx, program)
  if (accepted === undefined) return
  if (config.mode === 'stdio') exitOnStdinEnd(ctx, 'collab-host: stdin')

  ctx.effect(() => {
    const lifetime = new AbortController()
    let adapter: Promise<CollabMcpServer> | undefined
    let opening: Promise<void> | undefined
    let sharedFsOpening: Promise<void> | undefined
    let room: Promise<CollabLanRoom> | undefined
    let roomConsole: RoomConsole | undefined
    let relay: RelayHostBridge | undefined
    let sharedFsProvider: SharedFsProvider | undefined
    let sharedFsWebDav: SharedFsWebDavServer | undefined
    const configuredSharedFs = sharedFsShares(config)
    const stopReady = ready.onReady(() => {
      if (config.mode === 'stdio' && configuredSharedFs.length > 0) {
        const providerOptions = {
          shares: configuredSharedFs,
          host: config.sharedFsBind,
          port: config.sharedFsPort,
          signal: lifetime.signal,
          ...config.sharedFsToken === undefined ? {} : { token: config.sharedFsToken },
        }
        sharedFsOpening = startSharedFsProvider(providerOptions).then((provider) => {
          sharedFsProvider = provider
          process.stderr.write(`[collab-host] shared filesystem provider ready / 共享文件服务已启动\nURL: ${provider.url}\nToken: ${provider.token}\n`)
        })
      }
      if (config.mode === 'lan-host' || config.mode === 'wan-host') {
        const roomCwd = realpathSync(resolve(config.roomCwd || '.'))
        if (!statSync(roomCwd).isDirectory()) throw new Error('DSH_COLLAB_ROOM_CWD must be a directory')
        const currentConsole = new RoomConsole()
        roomConsole = currentConsole
        const wan = config.mode === 'wan-host'
        if (wan && (config.relayUrl === undefined || config.relayRoomId === undefined || config.relaySecret === undefined)) {
          throw new Error('WAN collaboration requires relayUrl, relayRoomId, and a 32 character relaySecret')
        }
        const sharedFs = config.sharedFsUrl && config.sharedFsToken
          ? createSharedFsClient({ url: config.sharedFsUrl, token: config.sharedFsToken, signal: lifetime.signal })
          : undefined
        if (sharedFs !== undefined) {
          void startSharedFsWebDav({ client: sharedFs, port: config.sharedFsMountPort, signal: lifetime.signal }).then((server) => {
            sharedFsWebDav = server
            process.stderr.write(`[collab-host] shared filesystem WebDAV bridge / 共享文件 WebDAV 回环地址: ${server.url}\n`)
          }).catch(error => ctx.logger.warn('Cannot start shared filesystem WebDAV bridge: %s', error))
        }
        room = startCollabLanRoom(ctx, {
          permissionMode: config.permissionMode,
          cwd: roomCwd,
          host: wan ? '127.0.0.1' : config.httpHost,
          port: config.httpPort,
          roomCode: config.roomCode,
          signal: lifetime.signal,
          createAdapter: signal => createCollabMcpServer(ctx, {
            permissionMode: config.permissionMode, signal, room: { cwd: roomCwd, console: currentConsole },
            ...sharedFs === undefined ? {} : { sharedFs },
          }),
        })
        opening = room.then((created) => {
          if (wan) {
            relay = startRelayHost({
              relayUrl: config.relayUrl!, roomId: config.relayRoomId!, roomSecret: config.relaySecret!,
              localMcpUrl: created.url, signal: lifetime.signal,
            })
          }
          const configPath = process.env.DSH_COLLAB_CONFIG_FILE
          if (configPath !== undefined) {
            currentConsole.startControlMenu({
              roomCode: created.roomCode,
              configuredRoomCode: process.env.DSH_COLLAB_ROOM_CODE ?? '',
              roomUrl: created.url,
              cwd: roomCwd,
              permissionMode: config.permissionMode,
              port: created.port,
              workspaceLocked: true,
              networkMode: config.mode === 'wan-host' ? 'wan' : 'lan',
              ...config.relayUrl === undefined ? {} : { relayUrl: config.relayUrl },
              ...config.relayRoomId === undefined ? {} : { relayRoomId: config.relayRoomId },
              ...config.relaySecret === undefined ? {} : { relaySecret: config.relaySecret },
              ...config.sharedFsUrl === undefined ? {} : { sharedFsUrl: config.sharedFsUrl },
              ...config.sharedFsToken === undefined ? {} : { sharedFsToken: config.sharedFsToken },
            }, configPath, async () => {
              await room?.then(created => created.close())
            })
          }
        })
      } else {
        adapter = createCollabMcpServer(ctx, { permissionMode: config.permissionMode, signal: lifetime.signal })
        opening = adapter.then(created => created.server.connect(new StdioServerTransport()))
      }
      void opening.catch((error: unknown) => {
        if (lifetime.signal.aborted) return
        internals.stderr.write(`dsh: collaboration MCP startup failed: ${error instanceof Error ? error.message : String(error)}\n`)
        exit(1)
      })
    })
    return async () => {
      stopReady()
      lifetime.abort()
      await opening?.catch(() => undefined)
      await sharedFsOpening?.catch(() => undefined)
      roomConsole?.stopControlMenu()
      await sharedFsWebDav?.close()
      await sharedFsProvider?.close()
      await relay?.close()
      await room?.then(created => created.close()).catch(() => undefined)
      const created = await adapter?.catch(() => undefined)
      await created?.dispose()
    }
  }, 'collab-host: server')
}
