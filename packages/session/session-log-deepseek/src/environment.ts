/** Host facts the DeepSeek request's `environment` block reports. */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { DeepSeekSessionLogWireEnvironment } from './types.ts'

/** Per-command bounds and the lifetime that owns in-flight host queries. */
export interface HostFactsOptions {
  /** Longest any single platform query may run, in milliseconds. */
  readonly timeoutMillis: number
  /** Largest stdout any single platform query may produce, in bytes. */
  readonly maxOutputBytes: number
  /** Aborting settles pending queries and releases their children. */
  readonly signal: AbortSignal
}

/**
 * Project one host snapshot onto the wire block.
 * @param attributes - one collected host snapshot.
 * @returns the environment block; a host fact without a value is omitted.
 */
export function wireEnvironment(_attributes: unknown): DeepSeekSessionLogWireEnvironment {
  return {}
}

/**
 * Read the sending installation's host facts once.
 * @param options - per-query bounds and the owning lifetime signal.
 * @returns the environment block every later request reuses.
 */
export async function environmentOf(_options: HostFactsOptions): Promise<DeepSeekSessionLogWireEnvironment> {
  return {}
}

/**
 * Read optional shell and sandbox facts for one request.
 * @param ctx - Host context carrying the optional OTel reporting service.
 * @param session - live Session whose sandbox mode applies.
 * @returns optional shell and sandbox wire fields.
 */
export function executionEnvironmentOf(
  _ctx: Context,
  _session: Session,
): Partial<DeepSeekSessionLogWireEnvironment> {
  return {}
}
