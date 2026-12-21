/** One MCP connection projected onto one model-free DSH Agent for remote native tools. @module */
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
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

/** Permission and transport state for a single connection. */
export interface CollabMcpServerOptions {
  readonly permissionMode: PermissionMode
  readonly signal: AbortSignal
  /** Only supplied by the LAN server process running on B. */
  readonly room?: { cwd: string; console: RoomConsole }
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
  const defaults = ctx.get('agentDefaultModel')
  if (lan && defaults === undefined) throw new Error('The LAN profile requires agent-default-model')
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>(`collab-mcp-${randomUUID()}`),
    ...lan && defaults !== undefined ? { agentOptions: defaults.currentSelection() } : {},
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
    ],
  }))
  server.setRequestHandler('tools/call', (request, extra) => {
    const { name, arguments: rawArgs = {} } = request.params
    if (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
      return failure('tool arguments must be an object')
    }
    const args = rawArgs as Record<string, unknown>
    const signal = AbortSignal.any([options.signal, extra.mcpReq.signal])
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
        const result = await runRoomTurn(agent, options.room.console, name, current, signal, execute)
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
