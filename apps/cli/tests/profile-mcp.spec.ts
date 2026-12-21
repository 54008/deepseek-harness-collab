/** MCP resource and server-manager ownership across the resolved shipped profile templates. */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { composeEntries, loadProfile } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'

const installAnchor = fileURLToPath(new URL('../package.json', import.meta.url))
const resourcePackage = '@deepseek-ai/dsh-mcp-resources'
/** Profiles that serve MCP to an external harness: they run no model turn, so they mount no MCP consumer. */
const SERVER_PROFILES = new Set(['cua-mcp', 'collab-mcp'])

describe('shipped MCP resource composition', () => {
  it.each(Object.keys(PROFILE_TEMPLATES).filter(name => !SERVER_PROFILES.has(name)))('%s carries one shared resource consumer without a server', (name) => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-profile-mcp-'))
    try {
      const profile = loadProfile('dsh', name, installAnchor, home)
      const warnings: string[] = []
      const rows = composeEntries([
        ...profile.layers.map(layer => layer.patches),
        profile.patches,
      ], message => warnings.push(message))

      expect(rows.filter(row => row.name === resourcePackage)).toEqual([
        { id: 'mcp-resources', name: resourcePackage },
      ])
      expect(rows.filter(row => row.name === '@deepseek-ai/dsh-mcp-client')).toEqual([])
      expect(warnings).toEqual([])

      const owners = profile.layers.filter((layer) => {
        const manifest = JSON.parse(readFileSync(join(layer.packageDir, 'package.json'), 'utf8')) as {
          dependencies?: Record<string, string>
        }
        return manifest.dependencies?.[resourcePackage] !== undefined
      })
      expect(owners.map(owner => owner.packageName)).toEqual([
        name === 'sdk-minimal' ? '@deepseek-ai/dsh-sdk-minimal' : '@deepseek-ai/dsh-base',
      ])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it.each([...SERVER_PROFILES])('%s composes its server alone, without a resource consumer or a client', (name) => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-profile-mcp-'))
    try {
      const profile = loadProfile('dsh', name, installAnchor, home)
      const warnings: string[] = []
      const rows = composeEntries([
        ...profile.layers.map(layer => layer.patches),
        profile.patches,
      ], message => warnings.push(message))

      expect(profile.layers.map(layer => layer.packageName)).toEqual([
        name === 'cua-mcp' ? '@deepseek-ai/dsh-cua-mcp' : '@deepseek-ai/dsh-agent-collab-mcp',
      ])
      expect(profile.skippedBundles).toEqual([])
      const serverPackage = name === 'cua-mcp' ? '@deepseek-ai/dsh-cua-mcp' : '@deepseek-ai/dsh-agent-collab-mcp'
      expect(rows.filter(row => row.name === serverPackage).map(row => row.id)).toEqual([name])
      expect(rows.filter(row => row.name === resourcePackage || row.name === '@deepseek-ai/dsh-mcp-client')).toEqual([])
      const ids = rows.flatMap(row => typeof row.id === 'string' ? [row.id] : [])
      expect(ids).toHaveLength(new Set(ids).size)
      expect(warnings).toEqual([])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it.each(Object.keys(PROFILE_TEMPLATES))('%s mounts the server manager only with the Web and SDK applications', (name) => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-profile-mcp-'))
    try {
      const profile = loadProfile('dsh', name, installAnchor, home)
      const rows = composeEntries([...profile.layers.map(layer => layer.patches), profile.patches])
      // `sdk-preset` layers its bundle over the SDK application, which mounts the manager.
      const application = profile.layers.some(layer => layer.packageName === '@deepseek-ai/dsh-web-app'
        || layer.packageName === '@deepseek-ai/dsh-sdk-app')
      expect(application).toBe(name === 'web' || name === 'sdk' || name === 'sdk-preset')
      expect(rows.filter(row => row.name === '@deepseek-ai/dsh-mcp-manager')).toEqual(application
        ? [{ id: 'mcp-manager', name: '@deepseek-ai/dsh-mcp-manager', inject: ['credentials'] }]
        : [])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
