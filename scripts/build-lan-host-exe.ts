/** Build the Windows single-file executable that hosts a private LAN collaboration room. */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { cp, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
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

async function stageRuntime(): Promise<void> {
  await rm(stage, { recursive: true, force: true })
  await mkdir(stage, { recursive: true })
  await pnpm('--filter', '@deepseek-ai/dsh', 'deploy', '--legacy', '--prod', '--config.allow-unused-patches=true', '--config.node-linker=hoisted', '--config.auto-install-peers=false', '--config.link-workspace-packages=true', '--config.hoist-workspace-packages=false', stage)
  await completeWorkspaceDependencyClosure()
  await materializeStagedLinks(stage)
  // LibreOffice launches a native engine and reads its resource tree from real paths.
  const office = join(stage, 'node_modules', '@deepseek-ai', 'dsh-office-kit', 'lib', 'index.js')
  const source = await readFile(office, 'utf8')
  const marker = 'import.meta.resolve("@deepseek-ai/libreoffice-kit")'
  if (!source.includes(marker)) throw new Error('lan-host-exe: Office engine resolver changed')
  const sidecar = 'process.getBuiltinModule("node:url").pathToFileURL(join(dirname(process.execPath), "office", "node_modules", "@deepseek-ai", "libreoffice-kit", "lib", "index.js")).href'
  // `pnpm deploy` can hard-link workspace files into the stage. Rename a
  // temporary copy into place so this host-only resolver does not mutate the
  // workspace build output or the package-manager store.
  const patchedOffice = `${office}.lan-host-runtime.js`
  await writeFile(patchedOffice, source.replace(marker, sidecar))
  await rename(patchedOffice, office)
  const patch = join(stage, 'node_modules', '@deepseek-ai', 'dsh-agent-collab-mcp', 'cordis.lan-host.patch.yml')
  // Some plugins publish their main entry during the Client build.
  for (const name of ['typert-registry', 'api-gateway', 'client-connection', 'client-file-upload']) {
    if (!existsSync(join(stage, 'node_modules', '@deepseek-ai', 'dsh-' + name, 'lib', 'index.js'))) {
      throw new Error('lan-host-exe: missing built ' + name + ' entry. Run pnpm run build:lib before --skip-build.')
    }
  }
  await cp(patch, join(stage, 'cordis.lan-host.patch.yml'))
  await cp(join(root, 'scripts', 'lan-host-bootstrap.mjs'), join(stage, 'lan-host-bootstrap.mjs'))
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
        'node_modules/@deepseek-ai/dsh-skill-office/assets/**/*',
        'node_modules/**/*.yml',
        'node_modules/**/*.yaml',
        'cordis.lan-host.patch.yml',
      ],
      ignore: ['**/libreoffice-kit-win32-x64/program/**', '**/src/**', '**/*.map', '**/*.d.ts', '**/*.d.mts', '**/*.d.cts'],
    },
  }, null, 2)}\n`)
}

/** Keep native engine resources and ESM workers on disk alongside their installed dependencies. */
async function copyOfficeRuntime(): Promise<void> {
  const runtime = join(outputDirectory, 'office')
  const packages = new Set(['@deepseek-ai/libreoffice-kit', '@deepseek-ai/libreoffice-kit-win32-x64', 'koffi', '@koromix/koffi-win32-x64'])
  for (const name of packages) {
    const source = packagePath(stage, name)
    const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')) as PackageManifest
    for (const dependency of Object.keys(manifest.dependencies ?? {})) packages.add(dependency)
    await copyPackage(source, packagePath(runtime, name))
  }
}

/** Bundle the same-version upstream Windows helper, when installed or supplied by the packager. */
async function copyComputerUseRuntime(): Promise<void> {
  const source = process.env.DSH_COLLAB_CUA_DIRECTORY ?? join(root, 'packages/computer-use/cua-windows/native/bin/win-x64')
  if (!existsSync(source)) {
    if (process.env.DSH_COLLAB_CUA_DIRECTORY) throw new Error('lan-host-exe: DSH_COLLAB_CUA_DIRECTORY is missing')
    console.warn('lan-host-exe: optional CUA helper absent. Set DSH_COLLAB_CUA_DIRECTORY to bundle it.')
    return
  }
  const metadata = JSON.parse(await readFile(join(source, 'cua-helper.json'), 'utf8')) as {
    version: string
    architecture: string
    sha256: string
  }
  const version = (JSON.parse(requireFile('packages/computer-use/cua-windows/package.json')) as PackageManifest).version
  const checksum = createHash('sha256').update(await readFile(join(source, 'dsh-cua-windows.exe'))).digest('hex')
  if (metadata.version !== version || metadata.architecture !== 'x64' || checksum !== metadata.sha256) {
    throw new Error('lan-host-exe: Windows CUA helper version, architecture or checksum mismatch')
  }
  await cp(source, join(outputDirectory, 'cua'), { recursive: true })
}

async function build(options: BuildOptions): Promise<void> {
  if (!options.skipBuild) await pnpm('run', 'build:lib')
  await stageRuntime()
  await mkdir(outputDirectory, { recursive: true })
  await run(process.execPath, [resolve(root, 'node_modules/@yao-pkg/pkg/lib-es5/bin.js'), stage, '--sea', '--compress', options.compression, '--targets', target, '--output', outputExecutable, '--no-bytecode', '--public'])
  // These binaries must be real files outside the SEA snapshot.
  await cp(join(stage, 'node_modules', '@vscode', 'ripgrep-win32-x64', 'bin', 'rg.exe'), join(outputDirectory, 'dsh-collab-host-rg.exe'))
  await copyOfficeRuntime()
  await copyComputerUseRuntime()
  await cp(join(root, 'LICENSE'), join(outputDirectory, 'LICENSE.txt'))
  await cp(join(stage, 'node_modules/@vscode/ripgrep-win32-x64/LICENSE'), join(outputDirectory, 'LICENSE-ripgrep.txt'))
  await cp(join(stage, 'node_modules/@deepseek-ai/dsh-agent-collab-mcp/cordis.lan-client.patch.yml'), join(outputDirectory, 'cordis.lan-client.patch.yml'))
  await cp(join(stage, 'cordis.lan-host.patch.yml'), join(outputDirectory, 'cordis.lan-host.patch.yml'))
  await writeFile(join(outputDirectory, 'dsh-collab-host.config.json'), `${JSON.stringify({
    DSH_COLLAB_ROOM_CODE: '',
    DSH_COLLAB_ROOM_BIND: '0.0.0.0',
    DSH_COLLAB_ROOM_PORT: 39875,
    DSH_COLLAB_ROOM_CWD: '',
    DSH_COLLAB_CUA: '0',
    DSH_COLLAB_PERMISSION_MODE: 'workspace-write',
  }, null, 2)}\n`)
  const manual = await readFile(join(root, 'scripts', 'lan-host-zh.txt'), 'utf8')
  await writeFile(join(outputDirectory, 'README.txt'), '\uFEFF' + manual)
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
