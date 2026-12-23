import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { HostControlMenu, hostRoomUrl, saveHostMenuConfig } from '@deepseek-ai/dsh-collab-host/control-menu'

const packaged = 'pkg' in process || process.execPath.toLowerCase().endsWith('dsh-collab-host.exe')
if (packaged && !('pkg' in process)) process.pkg = {}
const directory = packaged ? dirname(process.execPath) : dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const selection = process.env.DSH_SUBPROCESS_RUNNER
const acl = args.findIndex(value => value.includes('dsh-sandbox-windows-acl') && /[\\/]runner\.(?:js|ts)$/u.test(value))
if (selection !== undefined) {
  // The Windows Job runner owns the ACL runner. Honor IPC before looking at the target argv.
  const separator = args.indexOf('--')
  const target = separator < 0 ? args : args.slice(separator + 1)
  process.argv = [process.execPath, 'lan-host-runner', '--', ...target]
  const { runSelectedSubprocessRunner } = await import('@deepseek-ai/dsh-subprocess-local/runner')
  await runSelectedSubprocessRunner(selection)
} else if (packaged && acl >= 0) {
  process.argv = [process.execPath, 'dsh-sandbox-windows-acl-runner', ...args.slice(acl + 1)]
  await import('@deepseek-ai/dsh-sandbox-windows-acl/runner')
} else if (process.env.DSH_PTC_RUNTIME_NODE === '1') {
  delete process.env.DSH_PTC_RUNTIME_NODE
  await import('@deepseek-ai/dsh-ptc-runtime-node/process')
} else {
  const file = join(directory, 'dsh-collab-host.config.json')
  const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) : {}
  const value = (name, fallback) => process.env[name] ?? config[name] ?? fallback
  const configured = String(value('DSH_COLLAB_ROOM_CWD', '')).trim()
  let workspace = resolve(directory, configured || 'workspace')
  if (!configured) mkdirSync(workspace, { recursive: true })
  let cwd = realpathSync(workspace)
  const validateWorkspace = (selected) => {
    const within = relative(selected, realpathSync(directory))
    if (!isAbsolute(within) && within !== '..' && !within.startsWith('..' + sep)) {
      throw new Error('请把项目目录与程序分开。DSH_COLLAB_ROOM_CWD 不能包含 EXE。')
    }
  }
  validateWorkspace(cwd)
  const configuredRoomCode = String(value('DSH_COLLAB_ROOM_CODE', '')).trim()
  const permissionValue = String(value('DSH_COLLAB_PERMISSION_MODE', 'workspace-write'))
  const permissionMode = permissionValue === 'read-only' || permissionValue === 'danger-full-access'
    ? permissionValue : 'workspace-write'
  const port = Number(value('DSH_COLLAB_ROOM_PORT', 39875))
  const initialState = {
    roomCode: configuredRoomCode || String(randomInt(100000, 1000000)),
    configuredRoomCode,
    roomUrl: hostRoomUrl(port, String(value('DSH_COLLAB_ROOM_BIND', '0.0.0.0'))),
    cwd,
    permissionMode,
    port,
    workspaceLocked: false,
    networkMode: String(value('DSH_COLLAB_NETWORK_MODE', 'lan')) === 'wan' ? 'wan' : 'lan',
    relayUrl: String(value('DSH_COLLAB_RELAY_URL', '')),
    relayRoomId: String(value('DSH_COLLAB_RELAY_ROOM_ID', '')),
    relaySecret: String(value('DSH_COLLAB_RELAY_SECRET', '')),
    sharedFsUrl: String(value('DSH_COLLAB_SHARED_FS_URL', '')),
    sharedFsToken: String(value('DSH_COLLAB_SHARED_FS_TOKEN', '')),
    sharedFsMountPort: Number(value('DSH_COLLAB_SHARED_FS_MOUNT_PORT', 0)),
  }
  if (process.stdin.isTTY && process.stderr.isTTY && process.env.DSH_COLLAB_SKIP_MENU !== '1') {
    const selected = await new HostControlMenu(initialState, { running: false }).run()
    if (selected === undefined) {
      process.exit(0)
    }
    cwd = realpathSync(selected.cwd)
    validateWorkspace(cwd)
    saveHostMenuConfig(file, selected)
    workspace = cwd
  }
  process.env.DSH_HOME ??= join(homedir(), '.dsh-collab')
  process.env.DSH_COLLAB_CONFIG_FILE = file
  process.env.DSH_COLLAB_HOST_CONTROL = '1'
  process.env.DSH_COLLAB_ROOM_CWD = cwd
  process.env.DSH_COLLAB_ROOM_BIND = String(value('DSH_COLLAB_ROOM_BIND', '0.0.0.0'))
  process.env.DSH_COLLAB_ROOM_PORT = String(value('DSH_COLLAB_ROOM_PORT', 39875))
  process.env.DSH_COLLAB_PERMISSION_MODE = selectedPermission(initialState, file, permissionMode)
  process.env.DSH_COLLAB_ROOM_CODE = selectedRoomCode(initialState, file)
  const finalConfig = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) : {}
  // Environment variables remain valid overrides for packaged launches. The generated
  // config file contains empty placeholders, so using nullish coalescing here would
  // silently erase values supplied by the caller.
  const selectedConfigValue = (name, fallback) => process.env[name] ?? finalConfig[name] ?? fallback
  process.env.DSH_COLLAB_NETWORK_MODE = String(selectedConfigValue('DSH_COLLAB_NETWORK_MODE', 'lan'))
  process.env.DSH_COLLAB_RELAY_URL = String(selectedConfigValue('DSH_COLLAB_RELAY_URL', ''))
  process.env.DSH_COLLAB_RELAY_ROOM_ID = String(selectedConfigValue('DSH_COLLAB_RELAY_ROOM_ID', ''))
  process.env.DSH_COLLAB_RELAY_SECRET = String(selectedConfigValue('DSH_COLLAB_RELAY_SECRET', ''))
  process.env.DSH_COLLAB_SHARED_FS_URL = String(selectedConfigValue('DSH_COLLAB_SHARED_FS_URL', ''))
  process.env.DSH_COLLAB_SHARED_FS_TOKEN = String(selectedConfigValue('DSH_COLLAB_SHARED_FS_TOKEN', ''))
  process.env.DSH_COLLAB_SHARED_FS_MOUNT_PORT = String(selectedConfigValue('DSH_COLLAB_SHARED_FS_MOUNT_PORT', 0))
  process.env.DSH_COLLAB_CUA = String(value('DSH_COLLAB_CUA', '0'))
  if (process.env.DSH_COLLAB_CUA === '1') {
    const helper = process.env.DSH_COLLAB_CUA_HELPER ?? join(directory, 'cua', 'dsh-cua-windows.exe')
    if (!existsSync(helper)) throw new Error('缺少原生 CUA 组件，请检查 cua 目录或指定 DSH_COLLAB_CUA_HELPER。')
    process.env.DSH_COLLAB_CUA_HELPER = helper
  }
  process.chdir(cwd)
  const patch = join(directory, 'cordis.lan-host.patch.yml')
  if (!existsSync(patch) || !existsSync(join(directory, 'dsh-collab-host-rg.exe'))) {
    throw new Error('缺少房间配置或搜索程序。请完整解压 Windows 压缩包。')
  }
  process.argv = [process.execPath, '--profile', 'collab-mcp', '--patch', patch]
  const { runCli } = await import('@deepseek-ai/dsh/lib/bin.js')
  await runCli()
}

function selectedPermission(initialState, file, fallback) {
  if (!process.stdin.isTTY || process.env.DSH_COLLAB_SKIP_MENU === '1') return String(process.env.DSH_COLLAB_PERMISSION_MODE ?? fallback)
  const config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
  return String(config.DSH_COLLAB_PERMISSION_MODE ?? initialState.permissionMode)
}

function selectedRoomCode(initialState, file) {
  const configured = String(process.env.DSH_COLLAB_ROOM_CODE ?? '')
  if (!process.stdin.isTTY || process.env.DSH_COLLAB_SKIP_MENU === '1') return configured || initialState.roomCode
  const config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
  return String(config.DSH_COLLAB_ROOM_CODE ?? '') || initialState.roomCode
}
