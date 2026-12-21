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

export const name = 'agent-collab-mcp'
export const inject = [
  'execHosts', 'execHostPolicy', 'agents', 'tools', 'attachments', 'systemPrompt',
  'cmdlineArgs', 'appReady', 'appExit', 'profileContext',
]

/** Initial sandbox policy applied to a connected Agent. */
export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access'
/** Transport and host ownership selected by the startup profile. */
export type CollabTransportMode = 'stdio' | 'lan-host'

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
}

export const Config: Schema<Partial<Config>, Config> = Schema.object({
  permissionMode: Schema.union([
    Schema.const('read-only'),
    Schema.const('workspace-write'),
    Schema.const('danger-full-access'),
  ]).default('workspace-write'),
  mode: Schema.union([Schema.const('stdio'), Schema.const('lan-host')]).default('stdio'),
  roomCwd: Schema.string(),
  httpHost: Schema.string().default('0.0.0.0'),
  httpPort: Schema.natural().min(0).max(65535).default(39875),
  roomCode: Schema.string().min(4),
})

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
  if (config.mode === 'stdio') exitOnStdinEnd(ctx, 'agent-collab-mcp: stdin')

  ctx.effect(() => {
    const lifetime = new AbortController()
    let adapter: Promise<CollabMcpServer> | undefined
    let opening: Promise<void> | undefined
    let room: Promise<CollabLanRoom> | undefined
    let roomConsole: RoomConsole | undefined
    const stopReady = ready.onReady(() => {
      if (config.mode === 'lan-host') {
        const roomCwd = realpathSync(resolve(config.roomCwd || '.'))
        if (!statSync(roomCwd).isDirectory()) throw new Error('DSH_COLLAB_ROOM_CWD must be a directory')
        const currentConsole = new RoomConsole()
        roomConsole = currentConsole
        room = startCollabLanRoom(ctx, {
          permissionMode: config.permissionMode,
          cwd: roomCwd,
          host: config.httpHost,
          port: config.httpPort,
          roomCode: config.roomCode,
          signal: lifetime.signal,
          createAdapter: signal => createCollabMcpServer(ctx, {
            permissionMode: config.permissionMode, signal, room: { cwd: roomCwd, console: currentConsole },
          }),
        })
        opening = room.then((created) => {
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
            }, configPath)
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
      roomConsole?.stopControlMenu()
      await room?.then(created => created.close()).catch(() => undefined)
      const created = await adapter?.catch(() => undefined)
      await created?.dispose()
    }
  }, 'agent-collab-mcp: server')
}
