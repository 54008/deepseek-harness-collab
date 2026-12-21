/** Build the Windows single-file executable that hosts a private LAN collaboration room. */
import { spawn } from 'node:child_process'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { cp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { materializeStagedLinks } from './build-exe-for-python-sdk-staging.ts'
import { pnpmInvocation } from './executable-packaging.ts'

const root = resolve(import.meta.dirname, '..')
const stage = join(root, '.dsh-build', 'lan-host-stage')
const outputDirectory = join(root, 'dist-exe')
const outputExecutable = join(outputDirectory, 'dsh-collab-host.exe')
const target = 'node24-win-x64'

interface PackageManifest {
  readonly name?: string
  readonly dependencies?: Record<string, string>
  readonly optionalDependencies?: Record<string, string>
  readonly peerDependencies?: Record<string, string>
  readonly peerDependenciesMeta?: Record<string, { optional?: boolean }>
  [key: string]: unknown
}

interface BuildOptions {
  readonly skipBuild: boolean
  readonly compression: 'Brotli' | 'GZip' | 'None'
}

function packagePath(parent: string, name: string): string {
  return join(parent, 'node_modules', ...name.split('/'))
}

function workspacePackageIndex(): Map<string, string> {
  const paths = globSync([
    'apps/*/package.json',
    'packages/*/*/package.json',
    'vendor/*/package.json',
    'vendor/im/*/package.json',
  ], { cwd: root })
  const result = new Map<string, string>()
  for (const path of paths) {
    const directory = join(root, dirname(path))
    const manifest = JSON.parse(requireFile(path)) as PackageManifest
    if (typeof manifest.name === 'string') result.set(manifest.name, directory)
  }
  return result
}

function requireFile(path: string): string {
  // The index is synchronous so the package map is available before async staging starts.
  return readFileSync(join(root, path), 'utf8')
}

async function run(command: string, args: readonly string[]): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd: root, stdio: 'inherit', env: process.env })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0 && signal === null) resolvePromise()
      else reject(new Error(`lan-host-exe: ${command} failed with ${String(code ?? signal)}`))
    })
  })
}

async function pnpm(...args: string[]): Promise<void> {
  const [command, argv] = pnpmInvocation(args)
  await run(command, argv)
}

function dependencyNames(manifest: PackageManifest): readonly string[] {
  return [...new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ])]
}

function optionalPeer(manifest: PackageManifest, name: string): boolean {
  return manifest.peerDependenciesMeta?.[name]?.optional === true
}

function optionalDependency(manifest: PackageManifest, name: string): boolean {
  return Object.hasOwn(manifest.optionalDependencies ?? {}, name)
}

function isNodeModulesPackageManifest(path: string): boolean {
  const parts = path.split(/[\\/]+/)
  const nodeModulesIndex = parts.lastIndexOf('node_modules')
  if (nodeModulesIndex < 0) return false
  const packageParts = parts.slice(nodeModulesIndex + 1, -1)
  return packageParts.length === 1 || (packageParts.length === 2 && packageParts[0]?.startsWith('@') === true)
}

async function copyPackage(source: string, destination: string): Promise<void> {
  await rm(destination, { recursive: true, force: true })
  await mkdir(dirname(destination), { recursive: true })
  await cp(source, destination, {
    recursive: true,
    dereference: true,
    filter: (path) => {
      const local = relative(source, path)
      return local !== 'node_modules' && !local.startsWith(`node_modules${sep}`) && local !== '.git' && !local.startsWith(`.git${sep}`)
    },
  })
}

async function installedPackagePath(name: string): Promise<string | undefined> {
  const direct = join(root, 'node_modules', ...name.split('/'), 'package.json')
  if (existsSync(direct)) return realpath(join(root, 'node_modules', ...name.split('/')))
  const candidates = globSync(`node_modules/.pnpm/**/node_modules/${name}/package.json`, { cwd: root })
  for (const candidate of candidates) {
    const directory = join(root, dirname(candidate))
    if (existsSync(join(directory, 'package.json'))) return realpath(directory)
  }
  return undefined
}

/** Add workspace peer packages that pnpm deploy intentionally leaves outside a production closure. */
async function completeWorkspaceDependencyClosure(): Promise<void> {
  const workspace = workspacePackageIndex()
  const visited = new Set<string>()
  for (;;) {
    const manifests = [join(stage, 'package.json'), ...globSync('node_modules/**/package.json', { cwd: stage })
      .filter(isNodeModulesPackageManifest)
      .map(path => join(stage, path))]
    let copied = false
    for (const manifestPath of manifests) {
      if (visited.has(manifestPath)) continue
      visited.add(manifestPath)
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as PackageManifest
      for (const name of dependencyNames(manifest)) {
        const destination = packagePath(stage, name)
        if (existsSync(join(destination, 'package.json'))) continue
        if (optionalPeer(manifest, name) || optionalDependency(manifest, name)) continue
        const source = workspace.get(name) ?? await installedPackagePath(name)
        if (source === undefined) {
          throw new Error(`lan-host-exe: cannot stage dependency ${name} required by ${manifestPath}`)
        }
        await copyPackage(source, destination)
        copied = true
      }
    }
    if (!copied) return
  }
}

function bootstrapSource(): string {
  return `import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCli } from './lib/bin.js'

const packaged = process.pkg !== undefined
  || process.env.DSH_COLLAB_HOST_PACKAGED === '1'
  || process.execPath.toLowerCase().endsWith('dsh-collab-host.exe')
if (packaged) process.env.DSH_COLLAB_HOST_PACKAGED = '1'
if (packaged && !('pkg' in process)) process.pkg = {}
const executableDirectory = packaged ? dirname(process.execPath) : dirname(fileURLToPath(import.meta.url))
if (packaged) process.env.DSH_COLLAB_HOST_EXECUTABLE = join(executableDirectory, 'dsh-collab-host.exe')
if (packaged) process.env.DSH_COLLAB_HOST_DAEMON = process.env.DSH_COLLAB_HOST_EXECUTABLE
const configPath = join(executableDirectory, 'dsh-collab-host.config.json')
const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {}
const value = (name, fallback) => process.env[name] ?? config[name] ?? fallback
const cwd = resolve(String(value('DSH_COLLAB_ROOM_CWD', executableDirectory)))
process.env.DSH_COLLAB_ROOM_CWD = cwd
process.env.DSH_COLLAB_ROOM_BIND = String(value('DSH_COLLAB_ROOM_BIND', '0.0.0.0'))
process.env.DSH_COLLAB_ROOM_PORT = String(value('DSH_COLLAB_ROOM_PORT', 39875))
process.env.DSH_COLLAB_PERMISSION_MODE = String(value('DSH_COLLAB_PERMISSION_MODE', 'workspace-write'))
const roomCode = value('DSH_COLLAB_ROOM_CODE', '')
if (roomCode !== '') process.env.DSH_COLLAB_ROOM_CODE = String(roomCode)
process.chdir(cwd)

const patch = packaged ? join(executableDirectory, 'cordis.lan-host.patch.yml') : join(dirname(fileURLToPath(import.meta.url)), 'cordis.lan-host.patch.yml')
const originalArgv = process.argv.slice(1)
const cliArgv = process.argv.slice(2)
const executionWorker = packaged
  && originalArgv.includes('--dsh-exec-host-worker')
const executionDaemon = packaged
  && process.env.DSH_SUBPROCESS_RUNNER === undefined
  && originalArgv.includes('serve')
  && originalArgv.includes('--stdio')
const sandboxRunnerIndex = packaged
  ? originalArgv.findIndex(value =>
      value.includes('dsh-sandbox-windows-acl') && value.endsWith('runner.js'))
  : -1
if (executionWorker) {
  await import('@deepseek-ai/dsh-exec-host/daemon.js')
} else if (sandboxRunnerIndex >= 0) {
  // The Windows ACL sandbox launches this executable with the staged runner
  // path as an argument. The path lives inside the SEA snapshot, so dispatch
  // directly to the native package entry instead of asking Node to load it as
  // a script from the .exe file name.
  process.argv = [
    process.argv[0],
    'dsh-sandbox-windows-acl-runner',
    ...originalArgv.slice(sandboxRunnerIndex + 1),
  ]
  await import('@deepseek-ai/dsh-sandbox-windows-acl/runner')
} else if (executionDaemon) {
  const modeIndex = originalArgv.indexOf('serve')
  process.argv = [process.argv[0], 'dsh-exec-host-daemon', ...originalArgv.slice(modeIndex)]
  await import('@deepseek-ai/dsh-exec-host/daemon.js')
} else {
process.argv = [process.argv[0], ...(cliArgv.length === 0 ? ['--profile', 'collab-mcp', '--patch', patch] : cliArgv)]
process.stderr.write('[dsh-collab-host] Starting the LAN collaboration room.\\n')
const runnerSelection = process.env.DSH_SUBPROCESS_RUNNER
if (runnerSelection !== undefined) {
  // Node consumes the -- separator when the EXE is relaunched as its own
  // subprocess. Restore the runner entry shape expected by Harness.
  const separatorIndex = originalArgv.indexOf('--')
  const runnerArgv = separatorIndex >= 0 ? originalArgv.slice(separatorIndex + 1) : originalArgv
  process.argv = [process.argv[0], 'lan-host-runner', '--', ...runnerArgv]
  const { runSelectedSubprocessRunner } = await import('@deepseek-ai/dsh-subprocess-local/runner')
  await runSelectedSubprocessRunner(runnerSelection)
} else {
  await runCli()
}
}
`
}

async function stageRuntime(): Promise<void> {
  await rm(stage, { recursive: true, force: true })
  await mkdir(stage, { recursive: true })
  await pnpm('--filter', '@deepseek-ai/dsh', 'deploy', '--legacy', '--prod', '--config.allow-unused-patches=true', '--config.node-linker=hoisted', '--config.auto-install-peers=false', '--config.link-workspace-packages=true', '--config.hoist-workspace-packages=false', stage)
  await completeWorkspaceDependencyClosure()
  await materializeStagedLinks(stage)
  for (const path of globSync('node_modules/@deepseek-ai/dsh-subprocess-local/lib/runner-launch-*.js', { cwd: stage })) {
    const file = join(stage, path)
    const source = await readFile(file, 'utf8')
    const updated = source.replace(
      'if ("pkg" in process) return [process.execPath];',
      'if (process.execPath.toLowerCase().endsWith("dsh-collab-host.exe")) return [process.execPath];\n\tif (process.env.DSH_COLLAB_HOST_EXECUTABLE !== undefined) return [process.env.DSH_COLLAB_HOST_EXECUTABLE];\n\tif (process.env.DSH_COLLAB_HOST_PACKAGED === "1" || "pkg" in process) return [process.execPath];',
    ).replace(
      '\t\tSYSTEMD_LOG_TARGET: "null",\n',
      '\t\tSYSTEMD_LOG_TARGET: "null",\n\t\t...process.env.DSH_COLLAB_HOST_EXECUTABLE === undefined ? {} : { DSH_COLLAB_HOST_EXECUTABLE: process.env.DSH_COLLAB_HOST_EXECUTABLE },\n',
    )
    if (updated !== source) await writeFile(file, updated)
  }
  const daemonFile = join(stage, 'node_modules', '@deepseek-ai', 'dsh-exec-host', 'lib', 'daemon.js')
  const daemonSource = await readFile(daemonFile, 'utf8')
  const daemonUpdated = daemonSource
    .replace(
      'new Worker(new URL(import.meta.url), {',
      'new Worker(fileURLToPath(import.meta.url), {',
    )
    .replace(
      'new Worker(process.execPath, { argv: ["--dsh-exec-host-worker"],',
      'new Worker(fileURLToPath(import.meta.url), {',
    )
    .replace(
      'new Worker(`await import(${JSON.stringify(import.meta.url)});`, { eval: true, type: "module",',
      'new Worker(fileURLToPath(import.meta.url), {',
    )
  if (daemonUpdated !== daemonSource) await writeFile(daemonFile, daemonUpdated)
  const patch = join(stage, 'node_modules', '@deepseek-ai', 'dsh-agent-collab-mcp', 'cordis.lan-host.patch.yml')
  await cp(patch, join(stage, 'cordis.lan-host.patch.yml'))
  await writeFile(join(stage, 'lan-host-bootstrap.mjs'), bootstrapSource())
  const manifestPath = join(stage, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as PackageManifest
  await writeFile(manifestPath, `${JSON.stringify({
    ...manifest,
    bin: 'lan-host-bootstrap.mjs',
    pkg: {
      assets: [
        'lib/**/*',
        'node_modules/**/*.js',
        'node_modules/**/*.cjs',
        'node_modules/**/*.mjs',
        'node_modules/**/package.json',
        'node_modules/**/*.json',
        'node_modules/**/*.node',
        'node_modules/**/*.dll',
        'node_modules/**/*.wasm',
        'node_modules/**/*.yml',
        'node_modules/**/*.yaml',
        'cordis.lan-host.patch.yml',
      ],
      ignore: ['**/src/**', '**/*.map', '**/*.d.ts', '**/*.d.mts', '**/*.d.cts'],
    },
  }, null, 2)}\n`)
}

async function build(options: BuildOptions): Promise<void> {
  if (!options.skipBuild) await pnpm('run', 'build:lib:host')
  await stageRuntime()
  await mkdir(outputDirectory, { recursive: true })
  await run(process.execPath, [resolve(root, 'node_modules/@yao-pkg/pkg/lib-es5/bin.js'), stage, '--sea', '--compress', options.compression, '--targets', target, '--output', outputExecutable, '--no-bytecode', '--public'])
  await cp(join(stage, 'cordis.lan-host.patch.yml'), join(outputDirectory, 'cordis.lan-host.patch.yml'))
  await writeFile(join(outputDirectory, 'dsh-collab-host.config.json'), `${JSON.stringify({
    DSH_COLLAB_ROOM_CODE: '',
    DSH_COLLAB_ROOM_BIND: '0.0.0.0',
    DSH_COLLAB_ROOM_PORT: 39875,
    DSH_COLLAB_ROOM_CWD: '',
    DSH_COLLAB_PERMISSION_MODE: 'workspace-write',
  }, null, 2)}\n`)
  await writeFile(join(outputDirectory, 'README.txt'), [
    'DSH LAN Collaboration Host',
    '',
    'B side',
    '1. Keep all files in this folder together.',
    '2. Optional: edit dsh-collab-host.config.json. Set DSH_COLLAB_ROOM_CWD to the project directory that B should expose. Set DSH_COLLAB_ROOM_CODE to a fixed 4-32 character room code, or leave it empty for a new code on every launch.',
    '3. Double-click dsh-collab-host.exe and copy the printed URL and room code.',
    '4. Allow TCP 39875 on the Private network when Windows Firewall asks.',
    '',
    'A side',
    'In the DeepSeek Harness repository, set these variables in the same PowerShell window before starting the A process.',
    '$env:DSH_COLLAB_ROOM_URL = \'http://<B-PC-IP>:39875/mcp\'',
    '$env:DSH_COLLAB_ROOM_CODE = \'<room-code>\'',
    'pnpm dsh --profile web --patch packages/experimental/agent-collab-mcp/cordis.lan-client.patch.yml',
    '',
    'Use --profile tui instead of web for the terminal client. Restart the A process after changing the variables.',
    '',
    'The HTTP endpoint uses MCP Streamable HTTP and Bearer room-code authentication.',
  ].join('\n') + '\n')
  console.log(`LAN host executable: ${outputExecutable}`)
}

const { values } = parseArgs({ args: process.argv.slice(2), options: {
  'skip-build': { type: 'boolean', default: false },
  compress: { type: 'string', default: 'Brotli' },
} })
const compression = values.compress === 'Brotli' || values.compress === 'GZip' || values.compress === 'None'
  ? values.compress
  : undefined
if (compression === undefined) throw new Error('lan-host-exe: --compress must be Brotli, GZip, or None')
await build({ skipBuild: values['skip-build'] === true, compression })
