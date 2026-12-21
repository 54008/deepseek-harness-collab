/** Smoke the actual Windows LAN host over Streamable HTTP with an isolated B workspace. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { watch } from 'node:fs'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

const source = process.argv.includes('--source')
const readOnly = process.argv.includes('--read-only')
const root = resolve(import.meta.dirname, '..')
const executable = resolve(process.argv.find(value => value.endsWith('dsh-collab-host.exe')) ?? join(root, 'dist-exe/dsh-collab-host.exe'))
const patch = 'packages/experimental/agent-collab-mcp/cordis.lan-host.patch.yml'
// Harness permits writes to OS temporary areas. Keep the negative control outside them.
await mkdir(join(root, '.dsh-build'), { recursive: true })
const base = await mkdtemp(join(root, '.dsh-build', 'dsh-lan-'))
const cwd = join(base, '项目 B')
const code = randomBytes(16).toString('hex')
const deadline = AbortSignal.timeout(120_000)
const env = {
  ...process.env, DSH_HOME: join(base, 'home'), DSH_COLLAB_ROOM_CWD: cwd,
  DSH_COLLAB_ROOM_BIND: '127.0.0.1', DSH_COLLAB_ROOM_PORT: '0', DSH_COLLAB_ROOM_CODE: code,
  DSH_COLLAB_PERMISSION_MODE: readOnly ? 'read-only' : 'workspace-write', DSH_TELEMETRY_DISABLED: '1',
}
for (const key of ['DEEPSEEK_API_KEY', 'DSH_COLLAB_CUA', 'DSH_COLLAB_LSP_SERVERS', 'DSH_PRIMARY_RUNTIME']) delete env[key]
if (process.argv.includes('--extras')) {
  env.DSH_COLLAB_CUA = '1'
  env.DSH_COLLAB_LSP_SERVERS = JSON.stringify({ fixture: { command: process.execPath, extensionToLanguage: { '.ts': 'typescript' } } })
  env.DEEPSEEK_API_KEY = 'local-fixture'
  env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:1'
}
let child
let closed
let url
const headers = {
  Authorization: 'Bearer ' + code, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
}
let sequence = 0
async function rpc(method, params, notification = false) {
  const id = notification ? undefined : ++sequence
  const response = await fetch(url, {
    method: 'POST', headers, signal: deadline,
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  const body = await response.text()
  assert.ok(response.ok, response.status + ' ' + body)
  if (method === 'initialize') {
    headers['Mcp-Session-Id'] = response.headers.get('mcp-session-id')
    assert.ok(headers['Mcp-Session-Id'])
  }
  if (notification) return
  const packet = body.startsWith('{') ? JSON.parse(body) : body.split(/\r?\n/).filter(line => line.startsWith('data:'))
    .map(line => JSON.parse(line.slice(5))).find(item => item.id === id)
  assert.ok(packet, body)
  assert.equal(packet.error, undefined, JSON.stringify(packet.error))
  return packet.result
}
// Exercise the real Harness MCP client as a second, independent A-side session.
async function verifyHarnessClient() {
  const fromClient = createRequire(join(root, 'packages/mcp/mcp-client/package.json'))
  const load = name => import(pathToFileURL(fromClient.resolve('@deepseek-ai/' + name)).href)
  const { Context } = await load('cordis')
  const ctx = new Context()
  try {
    for (const name of ['dsh-session-data-persisted', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-tools']) {
      await ctx.plugin((await load(name)).default)
    }
    await ctx.plugin(await load('dsh-tool-registry-native'))
    await ctx.plugin(await load('dsh-mcp-client'), {
      transport: 'streamable-http', serverName: 'collab', url, headers: { Authorization: 'Bearer ' + code },
      startupTimeoutMs: 30_000, toolCallTimeoutMs: 30_000, failOnStartupError: true,
    })
    assert.ok(ctx.tools.get('mcp__collab__pwsh'), 'Missing prefixed PowerShell on A')
    assert.equal(ctx.tools.get('pwsh'), undefined)
    const pathPart = basename(base)
    const batch = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: 'client-test-1', name: 'mcp__collab__pwsh',
        arguments: JSON.stringify({ command: '(Get-Location).Path', description: 'Check B workspace' }) }],
      signal: deadline,
    })
    const result = batch.results[0].result
    assert.equal(result.isError, false, JSON.stringify(result.content))
    assert.ok(result.content.some(block => block.type === 'text' && block.text.includes(readOnly ? pathPart : cwd)), JSON.stringify(result.content))
    console.log('Harness A -> mcp__collab__pwsh -> B OK')
    if (!readOnly) {
      const refreshed = Promise.withResolvers()
      const off = ctx.on('tools/change', () => {
        if (ctx.tools.get('mcp__collab__document_render')) refreshed.resolve()
      })
      try {
        const activation = await ctx.tools.execute({
          calls: [{ type: 'tool-call', id: 'client-test-2', name: 'mcp__collab__skill',
            arguments: JSON.stringify({ name: 'office' }) }],
          signal: deadline,
        })
        assert.equal(activation.results[0].result.isError, false)
        await Promise.race([refreshed.promise, once(AbortSignal.timeout(8000), 'abort').then(() => {
          throw new Error('Harness A did not receive the Office tool list update')
        })])
        console.log('Harness A received Office tools OK')
      } finally {
        off()
      }
    }
  } finally {
    await ctx.fiber.dispose()
  }
}

const call = async (name, args = {}, refused = false, pattern) => {
  const result = await rpc('tools/call', { name, arguments: args })
  const content = result.content.map(block => block.text ?? block.type).join('\n')
  assert.equal(result.isError === true, refused, name + ' ' + content)
  if (pattern) assert.match(content, pattern)
  console.log(name, refused ? 'refused' : 'OK')
  return content
}
try {
  await mkdir(cwd)
  for (const ext of ['docx', 'xlsx']) {
    const name = 'color-blocks.' + ext
    await writeFile(join(cwd, name), await readFile(join(root, 'scripts/fixtures/office-render', name)))
  }
  await writeFile(join(cwd, 'red.png'), await readFile(join(root, 'packages/llm/llm-deepseek/tests/fixtures/red.png')))
  await writeFile(join(cwd, 'sample.txt'), 'hello from B\n')
  child = spawn(source ? process.execPath : executable, source
    ? ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'collab-mcp', '--patch', patch] : [], {
    cwd: root, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  closed = once(child, 'close')
  const ready = Promise.withResolvers()
  child.stdout.resume()
  const lines = createInterface({ input: child.stderr })
  lines.on('line', line => {
    if (!line.includes(code)) console.error(line)
    const match = /MCP URL: (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(line)
    if (match) ready.resolve(match[1])
  })
  url = await Promise.race([ready.promise, closed.then(([status]) => { throw new Error('Host exited ' + status) }),
    once(deadline, 'abort').then(() => { throw deadline.reason })])
  assert.equal((await fetch(url, { signal: deadline })).status, 401)
  if (process.argv.includes('--client')) await verifyHarnessClient()
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'lan-smoke', version: '1' } })
  await rpc('notifications/initialized', {}, true)
  const tools = (await rpc('tools/list', {})).tools
  console.log(tools.length, tools.map(tool => tool.name).join(' '))
  const names = new Set(tools.map(tool => tool.name))
  assert.equal(names.size, tools.length)
  for (const name of ['pwsh', 'pwsh_persistent', 'read_image', 'job_list', 'web_fetch', 'subagent', 'subagent_fork',
    'wait_agent', 'send_message', 'interrupt_agent', 'schedule_create', 'schedule_edit', 'schedule_view', 'ask_user_question',
    'create_goal', 'update_goal', 'team_task_update', 'terminal_signal', 'session_trace', 'cordis_inspect', 'present']) {
    assert.ok(names.has(name), 'Missing native tool ' + name)
  }
  assert.ok(!names.has('bash') && !names.has('document_render'))
  const pwsh = (command, args = {}) => call('pwsh', { description: 'LAN harness smoke', command, ...args })
  if (process.argv.includes('--extras')) {
    for (const name of ['web_search', 'lsp', 'cua_run_code']) assert.ok(names.has(name), name)
    assert.match(await call('cua_get_api_reference'), /cua API reference/)
    assert.match(await call('cua_run_code', { code: 'inspect(7 * 9)', description: 'Arithmetic only' }), /63/)
    await call('cua_reset')
  }
  if (readOnly) {
    assert.match(await pwsh("Write-Output 'read only'"), /read only/)
    await call('write', { file_path: 'forbidden.txt', content: 'blocked' }, true)
    await rpc('tools/call', { name: 'pwsh', arguments: {
      description: 'Read-only boundary', command: "Set-Content -LiteralPath 'forbidden.txt' -Value 'blocked' -ErrorAction Stop",
    } })
    await assert.rejects(access(join(cwd, 'forbidden.txt')), { code: 'ENOENT' })
    console.log('Windows read-only checks passed.')
  } else {
    const hello = await pwsh("Write-Output '你好 B'; (Get-Location).Path; Set-Content -LiteralPath result.txt -Value 'ok'")
    assert.ok(hello.includes('你好 B') && hello.includes(cwd), hello)
    assert.equal((await readFile(join(cwd, 'result.txt'), 'utf8')).trim(), 'ok')
    assert.match(await call('read_image', { file_path: 'red.png' }), /image/)
    if (process.argv.includes('--compile')) {
      await call('write', { file_path: 'Program.cs',
        content: 'class Program { static void Main() { System.Console.WriteLine("compiled-on-B"); } }' })
      await pwsh(String.raw`& "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /out:demo.exe Program.cs`)
      await access(join(cwd, 'demo.exe'))
      assert.match(await pwsh(String.raw`.\demo.exe`), /compiled-on-B/)
      console.log('PowerShell compilation and run on B OK')
    }
    await call('change_host', { host: 'local' }, true)
    await call('pwsh', { command: 'Write-Output shouldNotRun' }, true)
    await call('pwsh', { command: 'Write-Output shouldNotRun', description: 'no approver',
      sandbox_permissions: 'danger-full-access', justification: 'check approval' }, true, /requires approval/)
    await call('write', { file_path: '../outside.txt', content: 'blocked' }, true)
    const denial = await rpc('tools/call', { name: 'pwsh', arguments: {
      description: 'Sandbox boundary', command: "Set-Content -LiteralPath '..\\outside.txt' -Value 'blocked' -ErrorAction Stop",
    } })
    assert.match(JSON.stringify(denial.content), /denied|unauthorized|拒绝|access|权限|sandbox/i)
    await assert.rejects(access(join(base, 'outside.txt')), { code: 'ENOENT' })
    await call('write', { file_path: 'sample2.txt', content: 'first\n' })
    assert.match(await call('read', { file_path: 'sample2.txt' }), /first/)
    await call('edit', { file_path: 'sample2.txt', old_string: 'first', new_string: 'second' })
    assert.equal((await readFile(join(cwd, 'sample2.txt'), 'utf8')).trim(), 'second')
    await call('apply_patch', { input: '*** Begin Patch\n*** Add File: patched.txt\n+patched\n*** End Patch' })
    assert.equal((await readFile(join(cwd, 'patched.txt'), 'utf8')).trim(), 'patched')
    assert.match(await call('glob', { pattern: '**/*.txt' }), /sample.txt/)
    assert.match(await call('grep', { pattern: 'hello' }), /hello from B/)
    const jobId = text => {
      const id = /pwsh-[0-9a-f]+/.exec(text)?.[0]
      assert.ok(id, text)
      return id
    }
    const background = jobId(await pwsh("Write-Output 'job output'", { run_in_background: true }))
    const promoted = await pwsh("Start-Sleep -Seconds 1; Write-Output 'time passed'", { timeoutMs: 80 })
    assert.match(promoted, /moved to background job/)
    assert.match(await call('job_output', { job_id: background, wait: true }), /job output/)
    assert.match(await call('job_output', { job_id: jobId(promoted), wait: true }), /time passed/)
    const stopped = jobId(await pwsh('Start-Sleep -Seconds 60', { run_in_background: true }))
    await call('job_kill', { job_id: stopped })
    assert.match(await call('job_output', { job_id: stopped, wait: true }), /killed|stopped|interrupted/i)
    // Wait for proof that PowerShell started before cancelling this specific MCP request.
    const watcher = watch(cwd)
    const started = Promise.withResolvers()
    watcher.on('change', (_event, file) => { if (file === 'started.txt') started.resolve() })
    watcher.on('error', started.reject)
    const requestId = ++sequence
    const cancel = new AbortController()
    const pending = fetch(url, {
      method: 'POST', headers, signal: AbortSignal.any([cancel.signal, deadline]),
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method: 'tools/call', params: {
        name: 'pwsh', arguments: { description: 'cancel test',
          command: "Set-Content -LiteralPath started.txt -Value yes; Start-Sleep -Seconds 45; Set-Content -LiteralPath late.txt -Value no" },
      } }),
    }).then(response => response.text())
    try {
      await Promise.race([started.promise, pending.then(body => { throw new Error(body) })])
      await rpc('notifications/cancelled', { requestId, reason: 'integration check' }, true)
    } finally {
      watcher.close()
      cancel.abort()
      await pending.catch(error => { if (error.name !== 'AbortError') throw error })
    }
    const jobs = await call('job_list')
    assert.doesNotMatch(jobs, /running|stopping/)
    await assert.rejects(access(join(cwd, 'late.txt')), { code: 'ENOENT' })
    assert.match(await pwsh("Write-Output 'still connected'"), /still connected/)
    assert.match(await call('skill', { name: 'office' }), /skill_content/)
    const after = (await rpc('tools/list', {})).tools
    for (const name of ['document_render', 'document_convert', 'document_recalculate']) assert.ok(after.some(t => t.name === name))
    assert.match(await call('document_convert', { input: 'color-blocks.docx', format: 'pdf' }), /Converted/)
    assert.match(await call('document_recalculate', { input: 'color-blocks.xlsx', format: 'xlsx' }), /Recalculated/)
    assert.match(await call('document_render', { input: 'color-blocks.docx', pages: [1], dpi: 48 }), /\nimage/)
    const terminal = await call('terminal_open', { type: 'shell' })
    const sessionId = /pty-\d+/.exec(terminal)?.[0]
    assert.ok(sessionId, terminal)
    await call('terminal_send', { sessionId, text: '$result = 642 + 1' })
    assert.match(await call('terminal_send', { sessionId, text: 'Write-Output $result' }), /643/)
    assert.match(await call('terminal_read', { sessionId }), /643/)
    await call('terminal_close', { sessionId })
    await call('pwsh_persistent', { command: '$counter = 16' })
    assert.match(await call('pwsh_persistent', { command: 'Write-Output ($counter + 3)' }), /19/)
    await call('todo_write', { todos: [{ content: 'smoke', status: 'pending' }] })
    const task = JSON.parse(await call('team_task_create', { subject: 'hello', description: 'world' }))
    assert.match(await call('team_task_get', { task_id: task.id }), /hello/)
    assert.match(await call('team_task_list'), /world/)
    for (const name of ['job_list', 'list_agents', 'schedule_list', 'get_goal', 'list_subagent_models']) await call(name)
    for (const name of ['list_workspace', 'list_session']) await call(name)
    await call('plugin_manager', { action: 'list_plugins' }, true, /approval/)
    await call('plugin_market', { action: 'list_indexes' })
    const start = new Date(Date.now() + 86_400_000).toISOString().replaceAll(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    for (const target of ['this_session', 'new_once', 'new']) {
      const scheduled = JSON.parse(await call('schedule_create', {
        title: 'Disposable test', prompt: 'Test task', target, rrule: 'DTSTART:' + start + '\nRRULE:FREQ=DAILY;COUNT=1',
      }))
      assert.ok(scheduled.id, JSON.stringify(scheduled))
      assert.match(await call('schedule_view', { id: scheduled.id }), /Disposable test/)
      await call('schedule_edit', { id: scheduled.id, action: 'delete' })
    }
    await call('create_goal', { objective: 'no human consent' }, true, /direct human/)
    console.log('Windows LAN integration checks passed.')
  }
} finally {
  try {
    if (headers['Mcp-Session-Id']) await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(5000) })
  } finally {
    if (child?.pid) {
      child.kill()
      await closed
    }
    await rm(base, { recursive: true, force: true, maxRetries: 4 })
  }
}
