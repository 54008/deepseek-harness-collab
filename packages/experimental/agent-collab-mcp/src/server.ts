/** One MCP connection projected onto one model-free DSH Agent for remote native tools. @module */
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-loop'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-attachment-local'
import type {} from '@deepseek-ai/dsh-exec-host-policy'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { projectToolSchema, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { Server, specTypeSchemas, type CallToolResult, type Tool } from '@modelcontextprotocol/server'
import type { PermissionMode } from './index.ts'
import { projectToolResult } from './projection.ts'

export interface CollabMcpServerOptions {
  readonly permissionMode: PermissionMode
  readonly signal: AbortSignal
}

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

function listedDefinitions(ctx: Context, agent: Agent): readonly ToolDefinition[] {
  // Host-aware native registrations include bound file/shell tools and the
  // independent or explicit host-policy/job tools. A definition without a
  // host mode is local-only and must remain in the caller's A process.
  return ctx.tools.getAll(agent).filter(definition => definition.host !== undefined)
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
 * Create the MCP server for one stdio connection. The Agent has no model adapter and owns only a DSH Session,
 * native tool scope, execution-host selection, cancellation, and teardown. Its allowed-host list contains SSH hosts
 * only, so the local machine can never be selected by native tools.
 */
export async function createCollabMcpServer(ctx: Context, options: CollabMcpServerOptions): Promise<CollabMcpServer> {
  const manifest = createRequire(import.meta.url)('../package.json') as { version: string }
  const hosts = await discoverRemoteHosts(ctx, options.signal)
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>(`collab-mcp-${randomUUID()}`),
    // This is Session metadata only. No native tool is allowed to target the local machine.
    meta: { cwd: process.cwd() },
  })
  const { agent } = handle
  try {
    setSandboxMode(agent.session, options.permissionMode)
    ctx.execHostPolicy.setAllowedHosts(agent.session, hosts)
    await ctx.execHostPolicy.setCurrentHost(agent, hosts[0]!, options.signal)
  } catch (error) {
    await handle.dispose().catch(() => undefined)
    throw error
  }

  const server = new Server({ name: 'dsh-agent-collab', version: manifest.version }, {
    capabilities: { tools: { listChanged: false } },
    instructions: 'This MCP server exposes DeepSeek Harness native tools on SSH execution hosts only. '
      + 'The local machine is deliberately absent from the allowed-host policy because the calling Agent already '
      + 'controls its own local Harness tools. With multiple SSH hosts, use list_host and change_host before calls. '
      + 'Use read/write/edit/apply_patch for files, glob/grep for discovery, and bash for POSIX commands. '
      + 'The PowerShell tool is not exposed because it does not support execution-host routing.',
  })

  let callNumber = 0
  let queue: Promise<unknown> = Promise.resolve()
  const serialize = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  server.setRequestHandler('tools/list', () => ({
    tools: listedDefinitions(ctx, agent).map(projectNativeTool),
  }))
  server.setRequestHandler('tools/call', (request, extra) => {
    const { name, arguments: rawArgs = {} } = request.params
    const definition = ctx.tools.get(name, agent)
    if (definition === undefined || definition.host === undefined) {
      return failure(`unknown tool ${JSON.stringify(name)}`)
    }
    if (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
      return failure('tool arguments must be an object')
    }
    const args = rawArgs as Record<string, unknown>
    const signal = AbortSignal.any([options.signal, extra.mcpReq.signal])
    return serialize(() => agent.runMaintenance(maintenance => executeNativeTool(
      ctx, agent, name, args, AbortSignal.any([signal, maintenance]), ++callNumber,
    )))
  })

  return {
    server,
    agent,
    async dispose() {
      try {
        await server.close()
      } finally {
        await queue
        await handle.dispose()
      }
    },
  }
}
