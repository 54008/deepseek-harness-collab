/** Smoke the current Windows collaboration host over Streamable HTTP. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

const source = process.argv.includes('--source')
const readOnly = process.argv.includes('--read-only')
const root = resolve(import.meta.dirname, '..')
const executable = resolve(process.argv.find(value => value.endsWith('dsh-collab-host.exe')) ?? join(root, 'dist-exe/dsh-collab-host.exe'))
const patch = 'packages/collab-host/cordis.lan-host.patch.yml'
const base = await mkdtemp(join(root, '.dsh-build', 'dsh-lan-'))
const cwd = join(base, 'workspace-b')
const sharedRoot = join(base, 'shared-a')
const code = randomBytes(16).toString('hex')
const sharedToken = randomBytes(32).toString('hex')
const deadline = AbortSignal.timeout(120_000)
await mkdir(cwd, { recursive: true })
await mkdir(sharedRoot, { recursive: true })
await writeFile(join(sharedRoot, 'from-a.txt'), 'hello from A\n')

const sharedModule = await import(pathToFileURL(resolve(root, 'packages/collab-shared-fs/lib/index.js')).href)
const provider = await sharedModule.startSharedFsProvider({
  shares: [{ id: 'source', alias: 'source', rootPath: sharedRoot, mode: readOnly ? 'read-only' : 'read-write' }],
  host: '127.0.0.1', port: 0, token: sharedToken,
})
const env = {
  ...process.env,
  DSH_HOME: join(base, 'home'), DSH_COLLAB_ROOM_CWD: cwd,
  DSH_COLLAB_ROOM_BIND: '127.0.0.1', DSH_COLLAB_ROOM_PORT: '0', DSH_COLLAB_ROOM_CODE: code,
  DSH_COLLAB_PERMISSION_MODE: readOnly ? 'read-only' : 'workspace-write', DSH_TELEMETRY_DISABLED: '1',
  DSH_COLLAB_SHARED_FS_URL: provider.url, DSH_COLLAB_SHARED_FS_TOKEN: sharedToken,
}
for (const key of ['DEEPSEEK_API_KEY', 'DSH_COLLAB_CUA', 'DSH_COLLAB_LSP_SERVERS', 'DSH_PRIMARY_RUNTIME']) delete env[key]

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

const call = async (name, args = {}, refused = false) => {
  const result = await rpc('tools/call', { name, arguments: args })
  const content = result.content.map(block => block.text ?? block.type).join('\n')
  assert.equal(result.isError === true, refused, name + ' ' + content)
  console.log(name, refused ? 'refused' : 'OK')
  return content
}

try {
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
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'lan-smoke', version: '1' } })
  await rpc('notifications/initialized', {}, true)
  const tools = (await rpc('tools/list', {})).tools
  const names = new Set(tools.map(tool => tool.name))
  assert.equal(names.size, tools.length)
  for (const name of ['pwsh', 'pwsh_persistent', 'read', 'write', 'edit', 'apply_patch', 'read_image', 'job_list', 'job_output', 'job_kill']) {
    assert.ok(names.has(name), 'Missing native tool ' + name)
  }
  assert.ok(names.has('shared_fs_list_drives'), 'Missing shared filesystem tools')
  assert.ok(!names.has('bash'), 'Windows room must not expose POSIX bash')
  const drives = JSON.parse(await call('shared_fs_list_drives'))
  assert.equal(drives[0].alias, 'source')
  const sourceChunk = JSON.parse(await call('shared_fs_read', { path: 'source:/from-a.txt' }))
  assert.equal(Buffer.from(sourceChunk.data, 'base64').toString('utf8'), 'hello from A\n')
  if (readOnly) {
    await call('shared_fs_write', { path: 'source:/blocked.txt', data: Buffer.from('blocked').toString('base64'), truncate: true }, true)
    await assert.rejects(access(join(sharedRoot, 'blocked.txt')), { code: 'ENOENT' })
    await call('write', { file_path: 'blocked.txt', content: 'blocked' }, true)
  } else {
    await call('shared_fs_write', { path: 'source:/from-b.txt', data: Buffer.from('hello from B').toString('base64'), truncate: true })
    assert.equal((await readFile(join(sharedRoot, 'from-b.txt'), 'utf8')), 'hello from B')
    await call('shared_fs_mkdir', { path: 'source:/nested' })
    await call('shared_fs_rename', { path: 'source:/from-b.txt', destination: 'source:/nested/from-b.txt' })
    await call('shared_fs_unlink', { path: 'source:/nested/from-b.txt' })
    await call('shared_fs_read', { path: 'source:/../outside.txt' }, true)
    await call('pwsh', { description: 'LAN harness smoke', command: '(Get-Location).Path' })
    await call('write', { file_path: 'sample.txt', content: 'hello from B\n' })
    assert.equal((await readFile(join(cwd, 'sample.txt'), 'utf8')).trim(), 'hello from B')
    await call('edit', { file_path: 'sample.txt', old_string: 'hello', new_string: 'goodbye' })
    assert.equal((await readFile(join(cwd, 'sample.txt'), 'utf8')).trim(), 'goodbye from B')
    await call('apply_patch', { input: '*** Begin Patch\n*** Add File: patched.txt\n+patched\n*** End Patch' })
    assert.equal((await readFile(join(cwd, 'patched.txt'), 'utf8')).trim(), 'patched')
  }
  console.log('Windows LAN collaboration and shared filesystem checks passed.')
} finally {
  try {
    if (headers['Mcp-Session-Id']) await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(5000) })
  } finally {
    if (child?.pid) {
      child.kill()
      await closed
    }
    await provider.close()
    await rm(base, { recursive: true, force: true, maxRetries: 4 })
  }
}
