/** One MCP connection projected onto one model-free DSH Agent for remote native tools. @module */
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-loop'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-attachment-local'
import { createCuaMcpTools } from '@deepseek-ai/dsh-cua-mcp'
import type {} from '@deepseek-ai/dsh-exec-host-policy'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { projectToolSchema, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { Server, specTypeSchemas, type CallToolResult, type Tool } from '@modelcontextprotocol/server'
import type { PermissionMode } from './index.ts'
import { runRoomTurn, type RoomConsole } from './room-turn.ts'
import { projectToolResult } from './projection.ts'
import type { SharedFsClient } from '@deepseek-ai/dsh-collab-shared-fs'

/** Permission and transport state for a single connection. */
export interface CollabMcpServerOptions {
  readonly permissionMode: PermissionMode
  readonly signal: AbortSignal
  /** Only supplied by the LAN server process running on B. */
  readonly room?: { cwd: string; console: RoomConsole }
  /** Optional A-side shared directory provider reached over HTTP. */
  readonly sharedFs?: SharedFsClient
}

/** One MCP server and the native Agent it owns until disposal. */
export interface CollabMcpServer {
  readonly server: Server
  readonly agent: Agent
  dispose(): Promise<void>
}

/** Project one live DSH registration without copying its schema or execution body. */
function projectNativeTool(definition: ToolDefinition): Tool {
  const { name, description, parameters } = projectToolSchema(definition, true)
  const result = specTypeSchemas.Tool['~standard'].validate({
    name,
    description,
    inputSchema: parameters,
  })
  if (result.issues !== undefined) {
    throw new Error(`The ${definition.name} registration is not an MCP tool: ${result.issues.map(issue => issue.message).join('; ')}`)
  }
  return result.value
}

function failure(error: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    isError: true,
  }
}

function sharedFsResult(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function sharedFsTools(): readonly Tool[] {
  const path = { type: 'string', description: 'alias:/relative/path' }
  return [
    { name: 'shared_fs_list_drives', description: 'List directories shared by A.', inputSchema: { type: 'object', properties: {} } },
    { name: 'shared_fs_list', description: 'List a shared directory.', inputSchema: { type: 'object', properties: { path }, required: ['path'], additionalProperties: false } },
    { name: 'shared_fs_stat', description: 'Read metadata for a shared path.', inputSchema: { type: 'object', properties: { path }, required: ['path'], additionalProperties: false } },
    { name: 'shared_fs_read', description: 'Read one base64 encoded chunk from a shared file. Chunk size is capped at 512 KiB.', inputSchema: { type: 'object', properties: { path, offset: { type: 'integer', minimum: 0 }, length: { type: 'integer', minimum: 0, maximum: 524288 } }, required: ['path'], additionalProperties: false } },
    { name: 'shared_fs_write', description: 'Write one base64 encoded chunk to a read-write shared file.', inputSchema: { type: 'object', properties: { path, offset: { type: 'integer', minimum: 0 }, data: { type: 'string' }, truncate: { type: 'boolean' } }, required: ['path', 'data'], additionalProperties: false } },
    { name: 'shared_fs_mkdir', description: 'Create a directory in a read-write share.', inputSchema: { type: 'object', properties: { path, recursive: { type: 'boolean' } }, required: ['path'], additionalProperties: false } },
    { name: 'shared_fs_unlink', description: 'Remove a file or directory in a read-write share.', inputSchema: { type: 'object', properties: { path, recursive: { type: 'boolean' } }, required: ['path'], additionalProperties: false } },
    { name: 'shared_fs_rename', description: 'Rename a path inside one read-write share.', inputSchema: { type: 'object', properties: { path, destination: { type: 'string', description: 'alias:/relative/path' } }, required: ['path', 'destination'], additionalProperties: false } },
  ]
}

async function executeSharedFs(client: SharedFsClient, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  switch (name) {
    case 'shared_fs_list_drives': return sharedFsResult(await client.listDrives())
    case 'shared_fs_list': return sharedFsResult(await client.list(String(args.path)))
    case 'shared_fs_stat': return sharedFsResult(await client.stat(String(args.path)))
    case 'shared_fs_read': return sharedFsResult(await client.read(String(args.path), Number(args.offset ?? 0), Number(args.length ?? 524288)))
    case 'shared_fs_write': return sharedFsResult(await client.write(String(args.path), String(args.data ?? ''), Number(args.offset ?? 0), args.truncate === true))
    case 'shared_fs_mkdir': await client.mkdir(String(args.path), args.recursive !== false); return sharedFsResult({ ok: true })
    case 'shared_fs_unlink': await client.unlink(String(args.path), args.recursive === true); return sharedFsResult({ ok: true })
    case 'shared_fs_rename': await client.rename(String(args.path), String(args.destination)); return sharedFsResult({ ok: true })
    default: return failure(`unknown shared filesystem tool ${JSON.stringify(name)}`)
  }
}

/** Discover and validate every SSH execution host before the MCP transport is opened. */
async function discoverRemoteHosts(ctx: Context, signal: AbortSignal): Promise<readonly { kind: 'exec-host'; id: string; cwd: string }[]> {
  const registrations = ctx.execHosts.list()
  if (registrations.length === 0) {
    throw new Error('No SSH execution hosts were discovered. Configure ~/.ssh/config or set DSH_COLLAB_SSH_HOSTS.')
  }
  const hosts = [] as { kind: 'exec-host'; id: string; cwd: string }[]
  for (const registration of registrations) {
    signal.throwIfAborted()
    const capabilities = await ctx.execHosts.capabilities(registration.handle, { signal })
    hosts.push({ kind: 'exec-host', id: String(registration.handle), cwd: capabilities.cwd })
  }
  return hosts
}

/** Execute one native registration and preserve DSH validation, routing, cancellation, and rendering. */
async function executeNativeTool(
  ctx: Context,
  agent: Agent,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  callNumber: number,
): Promise<CallToolResult> {
  const batch = await ctx.agents.withInitiator(agent, () => ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id: brandString<ToolCallId>(`collab-mcp-${callNumber}`),
      name,
      arguments: JSON.stringify(args),
    }],
    agent,
    signal,
  }))
  const outcome = batch.results[0]
  if (outcome === undefined) throw new Error(`The native tool registry settled without a ${name} result`)
  return projectToolResult(outcome.result, batch.additionalContexts, ctx.attachments, signal)
}

/**
 * Serve one LAN session on B or one SSH-only stdio connection on A.
 * @param ctx - Harness services mounted by the profile.
 * @param options - Permission mode, lifetime and optional LAN room.
 * @returns A transport-ready adapter owning the connection's Agent.
 */
export async function createCollabMcpServer(ctx: Context, options: CollabMcpServerOptions): Promise<CollabMcpServer> {
  const manifest = createRequire(import.meta.url)('../package.json') as { version: string }
  const lan = options.room !== undefined
  const hosts = lan ? undefined : await discoverRemoteHosts(ctx, options.signal)
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>(`collab-mcp-${randomUUID()}`),
    meta: { cwd: options.room?.cwd ?? process.cwd() },
  })
  const { agent } = handle
  try {
    setSandboxMode(agent.session, options.permissionMode)
    if (hosts === undefined) {
      // The local machine in this process is the room owner, B. A has only an HTTP client.
      ctx.execHostPolicy.setAllowedHosts(agent.session, [{ kind: 'local' }])
    } else {
      ctx.execHostPolicy.setAllowedHosts(agent.session, hosts)
      const first = hosts[0]
      if (first === undefined) throw new Error('The SSH host list is empty')
      await ctx.execHostPolicy.setCurrentHost(agent, first, options.signal)
    }
  } catch (error) {
    await handle.dispose().catch(() => undefined)
    throw error
  }

  const server = new Server({ name: 'dsh-agent-collab', version: manifest.version }, {
    capabilities: { tools: { listChanged: lan } },
    instructions: lan
      ? 'All tools run on the LAN room host (B). The calling computer (A) is never a target. '
        + 'Use the shell listed by the host. Load the office skill to activate the document tools.'
      : 'These tools run on SSH execution hosts only. Use list_host and change_host when multiple hosts are available. '
        + 'The native bash tool requires a POSIX target.',
  })

  const definitions = (): readonly ToolDefinition[] =>
    ctx.tools.getAll(agent).filter(definition => lan || definition.host !== undefined)
  const sharedTools = options.sharedFs === undefined ? [] : sharedFsTools()
  const cua = lan && ctx.tools.get('cua_run_code', agent) !== undefined ? createCuaMcpTools(ctx, agent) : undefined
  let runningCua = false
  let current: string | undefined
  options.room?.console.attach(agent, options.signal, () => current)
  let callNumber = 0
  let queue: Promise<unknown> = Promise.resolve()
  const serialize = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  server.setRequestHandler('tools/list', () => ({
    tools: [
      ...definitions().filter(tool => cua === undefined || tool.name !== 'cua_run_code').map(projectNativeTool),
      ...cua?.list() ?? [],
      ...sharedTools,
    ],
  }))
  server.setRequestHandler('tools/call', (request, extra) => {
    const { name, arguments: rawArgs = {} } = request.params
    if (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
      return failure('tool arguments must be an object')
    }
    const args = rawArgs as Record<string, unknown>
    const signal = AbortSignal.any([options.signal, extra.mcpReq.signal])
    if (options.sharedFs !== undefined && sharedTools.some(tool => tool.name === name)) {
      return serialize(async () => {
        try {
          signal.throwIfAborted()
          return await executeSharedFs(options.sharedFs!, name, args)
        } catch (error) {
          return failure(error)
        }
      })
    }
    // Only an active Computer Use program may be interrupted by the native reset.
    if (cua !== undefined && name === 'cua_reset' && runningCua) return cua.call(name, args, signal)
    return serialize(async () => {
      signal.throwIfAborted()
      if (cua?.list().some(tool => tool.name === name)) {
        runningCua = name === 'cua_run_code'
        try {
          return await cua.call(name, args, signal)
        } finally {
          runningCua = false
        }
      }
      const before = definitions()
      if (!before.some(definition => definition.name === name)) return failure(`unknown tool ${JSON.stringify(name)}`)
      const execute = (active: AbortSignal): Promise<CallToolResult> =>
        executeNativeTool(ctx, agent, name, args, active, ++callNumber)
      try {
        if (options.room === undefined) {
          return await agent.runMaintenance(maintenance => execute(AbortSignal.any([signal, maintenance])))
        }
        current = JSON.stringify({ name, args })
        let result: CallToolResult
        try {
          result = await runRoomTurn(agent, options.room.console, name, current, signal, execute)
        } catch (error) {
          // Ordinary B-side tool calls are model-free. Older room-turn wiring
          // asks the Agent loop for a provider before admitting the call, so
          // dispatch directly when no model route is configured.
          if (error instanceof Error && /has no provider\/model/u.test(error.message)) {
            result = await execute(signal)
          } else {
            throw error
          }
        }
        if (before.map(tool => tool.name).join() !== definitions().map(tool => tool.name).join()) {
          await server.sendToolListChanged().catch(error => ctx.logger.warn('Cannot notify MCP client: %s', error))
        }
        return result
      } catch (error) {
        return failure(error)
      } finally {
        current = undefined
      }
    })
  })

  return {
    server,
    agent,
    async dispose() {
      try {
        await server.close()
      } finally {
        await queue
        await cua?.idle()
        await handle.dispose()
      }
    },
  }
}
