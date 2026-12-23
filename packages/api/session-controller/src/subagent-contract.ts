/**
 * Small wire contracts retained for reading historical child sessions.
 *
 * The collaboration product does not mount the Subagent runtime. These types
 * keep the Session Controller able to decode old addresses and projection
 * rows without bringing the deleted runtime package back into the product.
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { PromptContentPart } from '@deepseek-ai/dsh-attachment/types'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'

export type SubagentPromptRequestId = Branded<'session-request-id'>

export type SubagentAddress = {
  readonly parentSessionId: SessionId
  readonly childSessionId: SessionId
  readonly mode: 'one-shot' | 'continuable' | 'unknown'
}

export interface SubagentPromptRequest {
  readonly requestId: SubagentPromptRequestId
  readonly childSessionId: SessionId
  readonly delivery: 'queue' | 'steer'
  readonly content: readonly PromptContentPart[]
  readonly clientTimeZone?: string
}

export interface SubagentPromptReceipt {
  readonly messageId: string
}

export interface SubagentInterruptReceipt {
  readonly accepted: true
}

export type SubagentCatalogEntry = {
  readonly id: SessionId
  readonly createdAt: number
  readonly mode: 'one-shot' | 'external' | 'continuable' | 'unknown'
  readonly label?: string
  readonly name?: string
}

export type SubagentIdentityProjection = {
  readonly mode: 'one-shot' | 'continuable'
  readonly label?: string
  readonly seq: SessionSeq
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    subagentCatalog: SubagentCatalogEntry[]
    subagent: SubagentIdentityProjection | null
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'subagent/not-found': { readonly parentSessionId: SessionId; readonly childSessionId: SessionId }
    'subagent/catalog-diagnostic': {
      readonly parentSessionId: SessionId
      readonly childSessionId: SessionId
      readonly reason: 'corrupt' | 'unsupported' | 'unavailable'
    }
    'subagent/unauthorized': { readonly childSessionId: SessionId }
    'subagent/attachment-invalid': { readonly reason: string }
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'agent-message': { kind: 'agent-message'; form: 'relay'; senderSessionId: SessionId }
  }
}
