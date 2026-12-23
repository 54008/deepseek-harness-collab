import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { builtinCommandName, builtinCommandTokens, resolveCommand } from '../src/builtin.ts'
import type { CommandDefinitionId, CommandDescriptor } from '../src/types.ts'

const definitions = [
  ['compact', '@deepseek-ai/dsh-command-compact'],
  ['permission', '@deepseek-ai/dsh-permission-presets'],
  ['export', '@deepseek-ai/dsh-session-log-export'],
] as const

describe('builtin command resolution', () => {
  it.each(definitions)('follows the %s identity through canonical, Chinese and renamed input', (name, id) => {
    const descriptor: CommandDescriptor = {
      name: `renamed-${name}`, definitionId: brandString<CommandDefinitionId>(id), description: 'Renamed command',
    }
    expect(builtinCommandName(descriptor)).toBe(name)
    for (const token of [builtinCommandTokens.en[name], builtinCommandTokens.zh[name], descriptor.name]) {
      expect(resolveCommand(token, [descriptor])).toBe(descriptor)
    }
  })

  it('retains exact-name priority without assigning builtin identity to the replacement', () => {
    const builtin: CommandDescriptor = {
      name: 'compaction', definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-command-compact'), description: 'Compact',
    }
    const replacement: CommandDescriptor = {
      name: 'compact', definitionId: brandString<CommandDefinitionId>('example/compact'), description: 'Other command',
    }
    expect(resolveCommand('compact', [builtin, replacement])).toBe(replacement)
    expect(builtinCommandName(replacement)).toBeUndefined()
    expect(resolveCommand(builtinCommandTokens.zh.compact, [builtin, replacement])).toBe(builtin)
    expect(resolveCommand('missing', [builtin])).toBeUndefined()
    expect(resolveCommand('compact', [])).toBeUndefined()
  })
})
