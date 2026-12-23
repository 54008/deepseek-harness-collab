import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { createInterface, emitKeypressEvents, type Key } from 'node:readline'

/** Permission modes accepted by the Windows LAN room. */
export type HostMenuPermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access'

/** Mutable settings shown by the B-side console menu. */
export interface HostMenuState {
  readonly roomCode: string
  readonly configuredRoomCode: string
  readonly roomUrl: string
  readonly cwd: string
  readonly permissionMode: HostMenuPermissionMode
  readonly port: number
  readonly workspaceLocked: boolean
  readonly networkMode?: 'lan' | 'wan'
  readonly relayUrl?: string
  readonly relayRoomId?: string
  readonly relaySecret?: string
  readonly sharedFsUrl?: string
  readonly sharedFsToken?: string
}

/** Callbacks for applying or cancelling a menu selection. */
export interface HostMenuOptions {
  readonly running: boolean
  readonly onApply?: (state: HostMenuState) => Promise<void> | void
  readonly onExit?: () => Promise<void> | void
}

const permissions: readonly HostMenuPermissionMode[] = ['read-only', 'workspace-write', 'danger-full-access']

function privateAddress(): string {
  const entries = Object.entries(networkInterfaces()).flatMap(([name, values]) => (values ?? []).map(entry => ({ name, entry })))
  const address = entries.find(({ name, entry }) => entry.family === 'IPv4' && !entry.internal
    && /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/.test(entry.address)
    && !/(?:vmware|vmnet|virtualbox|vbox|hyper-v|vEthernet|wsl|docker|container|loopback|tap|tun)/iu.test(name))?.entry.address
  return address ?? '127.0.0.1'
}

/** Return a display URL for a room bound to all local interfaces. */
export function hostRoomUrl(port: number, host = '0.0.0.0'): string {
  return `http://${host === '0.0.0.0' ? privateAddress() : host}:${port}/mcp`
}

function cyclePermission(current: HostMenuPermissionMode, direction: number): HostMenuPermissionMode {
  const index = permissions.indexOf(current)
  return permissions[(index + direction + permissions.length) % permissions.length] ?? 'workspace-write'
}

function chooseFolder(initial: string): string | undefined {
  if (process.platform !== 'win32') return undefined
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dialog.Description = "Select the B workspace"',
    '$dialog.ShowNewFolderButton = $true',
    `$dialog.SelectedPath = ${JSON.stringify(initial)}`,
    'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::WriteLine($dialog.SelectedPath) }',
  ].join('; ')
  const result = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-Command', script], {
    encoding: 'utf8',
    windowsHide: false,
  })
  if (result.status !== 0 || typeof result.stdout !== 'string') return undefined
  const selected = result.stdout.trim()
  if (selected === '') return undefined
  try { return realpathSync(selected) } catch { return undefined }
}

function readRoomConfig(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/u, ''))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** Persist settings selected by the B-side menu while preserving unknown fields. */
export function saveHostMenuConfig(path: string, state: HostMenuState): void {
  const config = readRoomConfig(path)
  config.DSH_COLLAB_ROOM_CODE = state.configuredRoomCode
  config.DSH_COLLAB_ROOM_CWD = state.cwd
  config.DSH_COLLAB_PERMISSION_MODE = state.permissionMode
  config.DSH_COLLAB_NETWORK_MODE = state.networkMode ?? 'lan'
  config.DSH_COLLAB_RELAY_URL = state.relayUrl ?? ''
  config.DSH_COLLAB_RELAY_ROOM_ID = state.relayRoomId ?? ''
  config.DSH_COLLAB_RELAY_SECRET = state.relaySecret ?? ''
  config.DSH_COLLAB_SHARED_FS_URL = state.sharedFsUrl ?? ''
  config.DSH_COLLAB_SHARED_FS_TOKEN = state.sharedFsToken ?? ''
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
}

type MenuRowId = 'roomCode' | 'url' | 'cwd' | 'permission' | 'network' | 'relayUrl' | 'relayRoom' | 'relaySecret' | 'sharedFsUrl' | 'sharedFsToken' | 'port' | 'apply' | 'exit'
interface MenuRow { readonly id: MenuRowId; readonly label: string; readonly value: string; readonly enabled: boolean }

/** Keyboard menu used before startup and by the running B-side console. */
export class HostControlMenu {
  private state: HostMenuState
  private selected = 0
  private active = false
  private paused = false
  private handling = false
  private attached = false
  private readonly onKeypress = (input: string, key: Key): void => {
    void this.handleKeypress(input, key).catch((error) => {
      process.stderr.write(`Menu error: ${error instanceof Error ? error.message : String(error)}\n`)
      this.render()
    })
  }
  private finish: ((state: HostMenuState | undefined) => void) | undefined

  constructor(initial: HostMenuState, private readonly options: HostMenuOptions) {
    this.state = { ...initial }
  }

  /** Run the menu until the user starts, applies settings, or exits. */
  async run(): Promise<HostMenuState | undefined> {
    if (!process.stdin.isTTY || !process.stderr.isTTY) return this.state
    this.active = true
    emitKeypressEvents(process.stdin)
    this.attachInput()
    this.render()
    return new Promise((resolve) => { this.finish = resolve })
  }

  /** Pause raw keyboard handling while the room owner answers a prompt. */
  pause(): void {
    if (!this.active || this.paused) return
    this.paused = true
    this.detachInput()
  }

  /** Stop the menu when the host profile is disposing. */
  close(): void {
    this.complete(undefined)
  }

  /** Resume the menu after a room-owner prompt ends. */
  resume(): void {
    if (!this.active || !this.paused) return
    this.paused = false
    this.attachInput()
    this.render()
  }

  private attachInput(): void {
    if (!process.stdin.isTTY || this.attached) return
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.on('keypress', this.onKeypress)
    this.attached = true
  }

  private detachInput(): void {
    if (!this.attached) return
    process.stdin.off('keypress', this.onKeypress)
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
    this.attached = false
  }

  private rows(): readonly MenuRow[] {
    return [
      { id: 'roomCode', label: '\u623f\u95f4\u7801', value: this.state.configuredRoomCode || `${this.state.roomCode} (\u672c\u6b21\u542f\u52a8\u968f\u673a)`, enabled: true },
      { id: 'url', label: 'MCP URL', value: this.state.roomUrl, enabled: false },
      { id: 'cwd', label: '\u5de5\u4f5c\u76ee\u5f55', value: this.state.cwd, enabled: !this.state.workspaceLocked },
      { id: 'permission', label: '\u6743\u9650\u6a21\u5f0f', value: this.state.permissionMode, enabled: true },
      { id: 'network', label: '\u7f51\u7edc\u6a21\u5f0f', value: this.state.networkMode ?? 'lan', enabled: true },
      { id: 'relayUrl', label: '\u4e2d\u8f6c WebSocket', value: this.state.relayUrl || '(WAN \u65f6\u586b\u5199)', enabled: (this.state.networkMode ?? 'lan') === 'wan' },
      { id: 'relayRoom', label: '\u4e2d\u8f6c\u623f\u95f4 ID', value: this.state.relayRoomId || '(WAN \u65f6\u586b\u5199)', enabled: (this.state.networkMode ?? 'lan') === 'wan' },
      { id: 'relaySecret', label: '\u4e2d\u8f6c\u5bc6\u94a5', value: this.state.relaySecret ? '********' : '(WAN \u65f6\u586b\u5199)', enabled: (this.state.networkMode ?? 'lan') === 'wan' },
      { id: 'sharedFsUrl', label: 'A \u5171\u4eab\u6587\u4ef6 URL', value: this.state.sharedFsUrl || '(\u53ef\u9009)', enabled: true },
      { id: 'sharedFsToken', label: 'A \u5171\u4eab\u6587\u4ef6\u5bc6\u94a5', value: this.state.sharedFsToken ? '********' : '(\u53ef\u9009)', enabled: true },
      { id: 'port', label: '\u7aef\u53e3', value: String(this.state.port), enabled: false },
      { id: 'apply', label: this.options.running ? '\u4fdd\u5b58\u8bbe\u7f6e\u5e76\u91cd\u542f\u623f\u4e3b' : '\u542f\u52a8\u623f\u95f4', value: '', enabled: true },
      { id: 'exit', label: this.options.running ? '\u505c\u6b62\u623f\u4e3b' : '\u9000\u51fa', value: '', enabled: true },
    ]
  }

  private render(): void {
    if (!this.active || this.paused) return
    const lines = [
      '\u001b[2J\u001b[H',
      '+------------------------------------------------------------+',
      '| DeepSeek Harness LAN room                                 |',
      '+------------------------------------------------------------+',
      this.options.running ? '| \u72b6\u6001\uff1a\u623f\u95f4\u5df2\u8fd0\u884c\uff0c\u5de5\u4f5c\u76ee\u5f55\u5df2\u9501\u5b9a                     |' : '| \u72b6\u6001\uff1a\u542f\u52a8\u524d\u8bbe\u7f6e\uff0c\u9009\u62e9\u542f\u52a8\u623f\u95f4\u540e\u5f00\u59cb\u76d1\u542c             |',
      '',
    ]
    this.rows().forEach((row, index) => {
      const marker = index === this.selected ? '>' : ' '
      const lock = row.enabled ? ' ' : '[locked]'
      lines.push(`${marker} ${lock.padEnd(8, ' ')} ${row.label.padEnd(16, ' ')} ${row.value}`)
    })
    lines.push('', 'Up/Down \u9009\u62e9  Enter \u7f16\u8f91/\u6267\u884c  Left/Right/Tab \u5207\u6362\u6743\u9650  Esc/Q \u9000\u51fa')
    if (this.options.running) lines.push('\u66f4\u6539\u623f\u95f4\u7801\u6216\u6743\u9650\u540e\uff0c\u9009\u62e9\u4fdd\u5b58\u5e76\u91cd\u542f\u4f7f\u8bbe\u7f6e\u751f\u6548')
    process.stderr.write(lines.join('\n') + '\n')
  }

  private async handleKeypress(input: string, key: Key | undefined): Promise<void> {
    if (this.handling || !this.active || this.paused) return
    const name = key?.name
    if ((key?.ctrl && name === 'c') || name === 'escape' || input.toLowerCase() === 'q') {
      this.handling = true
      await this.options.onExit?.()
      this.complete(undefined)
      return
    }
    const rows = this.rows()
    if (name === 'up' || name === 'down') {
      this.selected = (this.selected + (name === 'up' ? -1 : 1) + rows.length) % rows.length
      this.render()
      return
    }
    const current = rows[this.selected]
    if (current?.id === 'permission' && (name === 'left' || name === 'right' || name === 'tab')) {
      this.state = { ...this.state, permissionMode: cyclePermission(this.state.permissionMode, name === 'left' ? -1 : 1) }
      this.render()
      return
    }
    if (name !== 'return' && name !== 'enter') return
    if (!current?.enabled) return
    this.handling = true
    try {
      switch (current.id) {
        case 'roomCode': await this.editRoomCode(); break
        case 'cwd': await this.editFolder(); break
        case 'permission': this.state = { ...this.state, permissionMode: cyclePermission(this.state.permissionMode, 1) }; break
        case 'network': this.state = { ...this.state, networkMode: this.state.networkMode === 'wan' ? 'lan' : 'wan' }; break
        case 'relayUrl': await this.editText('中转 WebSocket 地址', 'relayUrl'); break
        case 'relayRoom': await this.editText('中转房间 ID', 'relayRoomId'); break
        case 'relaySecret': await this.editText('中转密钥（至少 32 个字符）', 'relaySecret'); break
        case 'sharedFsUrl': await this.editText('A 共享文件 URL', 'sharedFsUrl'); break
        case 'sharedFsToken': await this.editText('A 共享文件密钥', 'sharedFsToken'); break
        case 'apply':
          await this.options.onApply?.(this.state)
          if (this.options.onApply === undefined) this.complete(this.state)
          return
        case 'exit':
          await this.options.onExit?.()
          this.complete(undefined)
          return
        default: break
      }
    } finally {
      this.handling = false
      this.render()
    }
  }

  private async editRoomCode(): Promise<void> {
    this.pause()
    const terminal = createInterface({ input: process.stdin, output: process.stderr })
    try {
      const value = await new Promise<string>(resolve => terminal.question('\u8f93\u5165\u623f\u95f4\u7801\uff0c\u7559\u7a7a\u5219\u6bcf\u6b21\u542f\u52a8\u968f\u673a\u751f\u6210\uff1a', resolve))
      const configuredRoomCode = value.trim()
      const roomCode = configuredRoomCode || String(Math.floor(100000 + Math.random() * 900000))
      this.state = { ...this.state, configuredRoomCode, roomCode }
    } finally {
      terminal.close()
      this.resume()
    }
  }

  private async editFolder(): Promise<void> {
    this.pause()
    try {
      const selected = chooseFolder(this.state.cwd)
      if (selected !== undefined) this.state = { ...this.state, cwd: selected }
    } finally {
      this.resume()
    }
  }

  private async editText(prompt: string, key: 'relayUrl' | 'relayRoomId' | 'relaySecret' | 'sharedFsUrl' | 'sharedFsToken'): Promise<void> {
    this.pause()
    const terminal = createInterface({ input: process.stdin, output: process.stderr })
    try {
      const current = this.state[key] ?? ''
      const value = await new Promise<string>(resolve => terminal.question(`${prompt}（当前 ${current || '空'}）：`, resolve))
      this.state = { ...this.state, [key]: value.trim() }
    } finally {
      terminal.close()
      this.resume()
    }
  }

  private complete(state: HostMenuState | undefined): void {
    if (!this.active) return
    this.active = false
    this.detachInput()
    process.stderr.write('\u001b[2J\u001b[H')
    this.finish?.(state)
    this.finish = undefined
  }
}
