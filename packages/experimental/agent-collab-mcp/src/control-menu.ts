import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { spawnSync } from 'node:child_process'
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
  const address = entries.find(({ name, entry }) => !entry.internal && entry.family === 'IPv4'
    && /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/.test(entry.address)
    && !/(?:vmware|vmnet|virtualbox|vbox|hyper-v|vEthernet|wsl|docker|container|loopback|tap|tun)/i.test(name))?.entry.address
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
    '$dialog.Description = "选择 B 端工作目录"',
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

/** Persist settings selected in the B-side menu while preserving unknown fields. */
export function saveHostMenuConfig(path: string, state: HostMenuState): void {
  const config = readRoomConfig(path)
  config.DSH_COLLAB_ROOM_CODE = state.configuredRoomCode
  config.DSH_COLLAB_ROOM_CWD = state.cwd
  config.DSH_COLLAB_PERMISSION_MODE = state.permissionMode
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
}

/** Keyboard menu used before startup and by the running B-side console. */
export class HostControlMenu {
  private state: HostMenuState
  private selected = 0
  private active = false
  private paused = false
  private handling = false
  private readonly onKeypress = (input: string, key: Key): void => { void this.handleKeypress(input, key) }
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
    if (!process.stdin.isTTY || process.stdin.listenerCount('keypress') > 0) return
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.on('keypress', this.onKeypress)
  }

  private detachInput(): void {
    process.stdin.off('keypress', this.onKeypress)
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
  }

  private rows(): readonly { id: 'roomCode' | 'url' | 'cwd' | 'permission' | 'port' | 'apply' | 'exit'; label: string; value: string; enabled: boolean }[] {
    return [
      { id: 'roomCode', label: '房间码', value: this.state.configuredRoomCode || `${this.state.roomCode}（本次启动随机）`, enabled: true },
      { id: 'url', label: 'MCP URL', value: this.state.roomUrl, enabled: false },
      { id: 'cwd', label: '工作目录', value: this.state.cwd, enabled: !this.state.workspaceLocked },
      { id: 'permission', label: '权限模式', value: this.state.permissionMode, enabled: true },
      { id: 'port', label: '端口', value: String(this.state.port), enabled: false },
      { id: 'apply', label: this.options.running ? '保存设置并重启房主' : '启动房间', value: '', enabled: true },
      { id: 'exit', label: this.options.running ? '停止房主' : '退出', value: '', enabled: true },
    ]
  }

  private render(): void {
    if (!this.active || this.paused) return
    const rows = this.rows()
    const lines = [
      '\u001b[2J\u001b[H',
      '┌──────────────────────────────────────────────────────────────┐',
      '│              DeepSeek Harness 局域网房主控制台               │',
      '└──────────────────────────────────────────────────────────────┘',
      this.options.running ? '状态：房间已运行。工作目录已锁定。' : '状态：启动前设置。选择“启动房间”后开始监听。',
      '',
    ]
    rows.forEach((row, index) => {
      const marker = index === this.selected ? '❯' : ' '
      const lock = row.enabled ? ' ' : '🔒'
      lines.push(`${marker} ${lock} ${row.label.padEnd(14, ' ')} ${row.value}`)
    })
    lines.push('', '↑↓ 选择    Enter 编辑或执行    ←→/Tab 切换权限    Esc/Q 退出')
    if (this.options.running) lines.push('修改房间码或权限后，选择“保存设置并重启房主”使其生效。')
    process.stderr.write(lines.join('\n') + '\n')
  }

  private async handleKeypress(input: string, key: Key): Promise<void> {
    if (this.handling || !this.active || this.paused) return
    if (key.ctrl && key.name === 'c' || key.name === 'escape' || input?.toLowerCase() === 'q') {
      this.handling = true
      await this.options.onExit?.()
      this.complete(undefined)
      return
    }
    const rows = this.rows()
    if (key.name === 'up' || key.name === 'down') {
      const direction = key.name === 'up' ? -1 : 1
      this.selected = (this.selected + direction + rows.length) % rows.length
      this.render()
      return
    }
    const current = rows[this.selected]
    if (current?.id === 'permission' && (key.name === 'left' || key.name === 'right' || key.name === 'tab')) {
      this.state = { ...this.state, permissionMode: cyclePermission(this.state.permissionMode, key.name === 'left' ? -1 : 1) }
      this.render()
      return
    }
    if (key.name !== 'return' && key.name !== 'enter') return
    if (!current?.enabled) return
    this.handling = true
    try {
      switch (current.id) {
        case 'roomCode':
          await this.editRoomCode()
          break
        case 'cwd':
          await this.editFolder()
          break
        case 'permission':
          this.state = { ...this.state, permissionMode: cyclePermission(this.state.permissionMode, 1) }
          break
        case 'apply':
          await this.options.onApply?.(this.state)
          if (this.options.onApply === undefined) this.complete(this.state)
          return
        case 'exit':
          await this.options.onExit?.()
          this.complete(undefined)
          return
        default:
          break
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
      const value = await new Promise<string>((resolve) => {
        terminal.question('输入房间码，留空则每次启动随机生成：', resolve)
      }).then(value => value.trim())
      const configured = value
      const roomCode = configured || String(Math.floor(100000 + Math.random() * 900000))
      this.state = { ...this.state, configuredRoomCode: configured, roomCode }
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

  private complete(state: HostMenuState | undefined): void {
    if (!this.active) return
    this.active = false
    this.detachInput()
    process.stderr.write('\u001b[2J\u001b[H')
    this.finish?.(state)
    this.finish = undefined
  }
}
