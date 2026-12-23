/** A LAN call owns an Agent turn, including the native authorization and audit events. */
import { createInterface } from 'node:readline/promises'
import { spawn } from 'node:child_process'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-user-approval'
import type { AskUserQuestionAnswer } from '@deepseek-ai/dsh-user-questions'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { HostControlMenu, saveHostMenuConfig, type HostMenuState } from './control-menu.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** A tool request from a room participant carries no direct-human authority. */
    'collab-mcp': { kind: 'collab-mcp' }
  }
}

/** Only the person at B can approve a wider sandbox or grant desktop access. */
export class RoomConsole {
  private busy = false
  private menu: HostControlMenu | undefined

  /**
   * Ask the room owner while no other prompt owns the terminal.
   * @param message - Question with choices and decision scope.
   * @param signal - Cancellation of this interaction.
   * @returns The trimmed reply or undefined if no interactive terminal is available.
   */
  async prompt(message: string, signal: AbortSignal): Promise<string | undefined> {
    if (!process.stdin.isTTY || this.busy) return undefined
    signal.throwIfAborted()
    this.busy = true
    this.menu?.pause()
    const terminal = createInterface({ input: process.stdin, output: process.stderr })
    try {
      return (await terminal.question(message, { signal })).trim()
    } finally {
      terminal.close()
      this.busy = false
      this.menu?.resume()
    }
  }

  /** Start the post-startup B-side settings menu. The workspace remains locked. */
  startControlMenu(state: HostMenuState, configPath: string, beforeRestart?: () => Promise<void>): void {
    if (!process.stdin.isTTY || !process.stderr.isTTY || this.menu !== undefined) return
    this.menu = new HostControlMenu(state, {
      running: true,
      onApply: async (next) => {
        saveHostMenuConfig(configPath, next)
        const packaged = 'pkg' in process || process.execPath.toLowerCase().endsWith('dsh-collab-host.exe')
        if (!packaged) {
          process.stderr.write('\n设置已保存。请重启房主使设置生效。\n')
          return
        }
        // The bootstrap reads environment variables before it reads the JSON
        // file. Pass the values selected in this menu to the child so an old
        // value from the current process cannot mask the saved configuration.
        const env = {
          ...process.env,
          DSH_COLLAB_ROOM_CODE: next.configuredRoomCode,
          DSH_COLLAB_PERMISSION_MODE: next.permissionMode,
          DSH_COLLAB_ROOM_CWD: next.cwd,
          DSH_COLLAB_NETWORK_MODE: next.networkMode ?? 'lan',
          DSH_COLLAB_RELAY_URL: next.relayUrl ?? '',
          DSH_COLLAB_RELAY_ROOM_ID: next.relayRoomId ?? '',
          DSH_COLLAB_RELAY_SECRET: next.relaySecret ?? '',
          DSH_COLLAB_SHARED_FS_URL: next.sharedFsUrl ?? '',
          DSH_COLLAB_SHARED_FS_TOKEN: next.sharedFsToken ?? '',
        }
        await beforeRestart?.()
        spawn(process.execPath, process.argv.slice(1), {
          cwd: process.cwd(),
          env,
          stdio: 'inherit',
          windowsHide: false,
        })
        process.exit(0)
      },
      onExit: () => { process.exit(0) },
    })
    void this.menu.run().catch((error) => {
      process.stderr.write(`B 端控制菜单启动失败：${error instanceof Error ? error.message : String(error)}\n`)
    })
  }

  /** Stop the settings menu with the room lifecycle. */
  stopControlMenu(): void {
    this.menu?.close()
    this.menu = undefined
  }

  /**
   * Register the interactive answerers for one session.
   * @param agent - Owner whose scope disposes both listeners.
   * @param lifetime - Connection lifetime.
   * @param current - The active request displayed before any escalation.
   */
  attach(agent: Agent, lifetime: AbortSignal, current: () => string | undefined): void {
    agent.ctx.on('approval/request', async (request, next) => {
      const subject = current()
      if (request.agent !== agent || !subject) return next()
      const signal = request.signal ? AbortSignal.any([request.signal, lifetime]) : lifetime
      const reply = await this.prompt(
        '\nB 端收到一次临时提权请求\n' + subject + '\n' + JSON.stringify(request.reason) + '\n仅本次允许请输入 YES，其余拒绝 > ', signal,
      )
      if (reply === undefined) return next()
      return reply === 'YES' ? 'allowed-once' : 'rejected'
    })
    agent.ctx.on('user-questions/request', async (request, next) => {
      if (request.agent !== agent || !process.stdin.isTTY) return next()
      const signal = request.signal ? AbortSignal.any([request.signal, lifetime]) : lifetime
      const answers: AskUserQuestionAnswer['answers'] = []
      for (const question of request.questions) {
        const options = question.options ?? []
        const lines = options.map((option, i) => String(i + 1) + '. ' + JSON.stringify(option))
        const message = [JSON.stringify(question.question), JSON.stringify(question.detail), ...lines,
          question.intent ? '输入选项编号 > ' : '请输入答案或选项编号，多选用逗号分隔 > '].join('\n')
        const reply = await this.prompt(message, signal)
        if (!reply) throw new Error('B did not answer the question')
        const indices = reply.split(',').map(value => Number(value.trim()) - 1)
        const selected = indices.map(i => options[i]?.label)
        if ((question.multiSelect || indices.length === 1) && selected.every(value => value !== undefined)) {
          answers.push({ id: question.id, selected })
        } else if (!question.intent) {
          answers.push({ id: question.id, selected: [], custom: reply })
        } else {
          throw new Error('A decision requires a listed choice on B')
        }
      }
      return { answers }
    })
  }
}

/**
 * Give the native plugins a live Agent, with an open turn and the real caller identity.
 * Consume only the matching request at the pre-step boundary, before any model call.
 * @param agent - This connection's session owner.
 * @param room - Shared B-side terminal for decisions.
 * @param name - Requested tool.
 * @param subject - Serialized request presented to the operator.
 * @param signal - Transport cancellation and connection lifetime.
 * @param execute - Native dispatch for this request.
 * @returns The native result projected onto MCP after the Agent settles.
 */
export async function runRoomTurn(
  agent: Agent, _room: RoomConsole, name: string, _subject: string, signal: AbortSignal,
  execute: (active: AbortSignal) => Promise<CallToolResult>,
): Promise<CallToolResult> {
  await agent.whenIdle()
  signal.throwIfAborted()
  const trigger = createUserMessage({ source: { kind: 'collab-mcp' }, content: [{ type: 'text', text: name }] })
  let result: CallToolResult | undefined
  let fault: unknown
  const stopError = agent.ctx.on('agent/error', (event) => { fault = event.error })
  const stopStep = agent.ctx.on('agent/pre-step', async (step, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !step.messages.some(message => message.id === trigger.id)) return decision
    // A thrown pre-step returns the request to the inbox, where a later call could replay it.
    try {
      const active = AbortSignal.any([signal, step.signal])
      active.throwIfAborted()
      result = await execute(active)
    } catch (error) {
      fault = error
    }
    return { kind: 'enter', messages: [] }
  }, { prepend: true })
  try {
    agent.followup(trigger)
    await agent.whenIdle()
    signal.throwIfAborted()
    if (fault !== undefined) throw fault
    if (!result) throw new Error('Harness did not admit this tool call')
    return result
  } finally {
    stopStep()
    stopError()
  }
}
