// Where a Codex agent keeps its ChatGPT sign-in, for what Kettu asks the service with it.

import os from 'node:os'
import type { AgentId } from '@shared/thread'
import { CODEX_RESETS_VERSION, verifyCodexAccess, type CodexPlace } from '../vendor-usage/codex'
import { versionAtLeast } from '../versions'
import type { UsageLimitsHost } from './limits'
import type { Slot } from './slot'

export type CodexPlaceHost = Pick<UsageLimitsHost, 'deps' | 'network'> & {
  configFolder(agentId: AgentId): string | null
}

/** Where Codex keeps its ChatGPT sign-in; null for another agent or an unchecked version. */
export function codexPlace(host: CodexPlaceHost, slot: Slot): CodexPlace | null {
  if (slot.def.id !== 'codex' || slot.account?.kind !== 'account') return null
  const version = slot.init?.version ?? slot.h.binaryVersion
  const folder = host.configFolder(slot.id)
  if (!folder || !version || !versionAtLeast(version, CODEX_RESETS_VERSION)) return null
  if (!/^[\w.+-]+$/.test(version)) return null
  return {
    env: host.deps.env.agentEnv(slot.id),
    fetch: host.network().fetchFor(slot.id),
    home: os.homedir(),
    platform: host.deps.platform,
    now: Date.now(),
    folder,
    version,
  }
}

/**
 * Whether the sign-in Codex keeps still works for the account it named before, asked of the
 * service: after a renewal that failed, app-server names no account though the token is good.
 */
export async function codexAccessWorks(
  host: CodexPlaceHost,
  slot: Slot,
  workspace: string,
  user: string,
): Promise<boolean> {
  const place = codexPlace(host, slot)
  if (!place || slot.credentialExpired || slot.intentionalStop) return false
  const epoch = slot.accountEpoch
  const works = await verifyCodexAccess(place, workspace, user)
  return works && epoch === slot.accountEpoch && !slot.credentialExpired
}
