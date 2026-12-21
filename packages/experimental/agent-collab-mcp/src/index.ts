/** SSH-only native DeepSeek Harness tools served over MCP stdio. @module */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { exitOnStdinEnd, internals, parseCmdline } from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-exec-host'
import type {} from '@deepseek-ai/dsh-exec-host-policy'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { Command } from 'commander'
import { createCollabMcpServer } from './server.ts'
import type { CollabMcpServer } from './server.ts'

export const name = 'agent-collab-mcp'
export const inject = [
  'execHosts', 'execHostPolicy', 'agents', 'tools', 'attachments',
  'cmdlineArgs', 'appReady', 'appExit', 'profileContext',
]

export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access'

export interface Config {
  /** Default policy sent to remote native file and shell tools. */
  permissionMode: PermissionMode
}

export const Config: Schema<Partial<Config>, Config> = Schema.object({
  permissionMode: Schema.union([
    Schema.const('read-only'),
    Schema.const('workspace-write'),
    Schema.const('danger-full-access'),
  ]).default('workspace-write'),
})

/** Start the MCP stdio frontend selected by the standalone profile. */
export function apply(ctx: Context, config: Config): void {
  const ready = ctx.get('appReady')
  const exit = ctx.get('appExit')
  const profile = ctx.get('profileContext')
  if (ready === undefined || exit === undefined || profile === undefined) {
    throw new Error('Agent collaboration MCP requires the dsh profile launcher')
  }
  const commandName = `dsh --profile ${profile.name}`
  const program = new Command(commandName)
    .description('Serve DeepSeek Harness native tools for SSH execution hosts over stdio.')
    .addHelpText('after', `
Examples:
  ${commandName}                                  serve one MCP client until it closes stdin
  DSH_COLLAB_SSH_HOSTS=build,test ${commandName}   allow only selected SSH aliases
  DSH_COLLAB_PERMISSION_MODE=danger-full-access ${commandName}  allow unconfined remote commands
`)
  let accepted: true | undefined
  program.action(() => { accepted = true })
  parseCmdline(ctx, program)
  if (accepted === undefined) return
  exitOnStdinEnd(ctx, 'agent-collab-mcp: stdin')

  ctx.effect(() => {
    const lifetime = new AbortController()
    let adapter: Promise<CollabMcpServer> | undefined
    let opening: Promise<void> | undefined
    const stopReady = ready.onReady(() => {
      adapter = createCollabMcpServer(ctx, { permissionMode: config.permissionMode, signal: lifetime.signal })
      opening = adapter.then(created => created.server.connect(new StdioServerTransport()))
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
      const created = await adapter?.catch(() => undefined)
      await created?.dispose()
    }
  }, 'agent-collab-mcp: server')
}
