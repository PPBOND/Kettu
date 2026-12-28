// The paired device a session belongs to when its owner keeps their projects from that device.

import { harnessOf, type AgentId, type HarnessId } from '@shared/agents'

export interface RemoteGuest {
  deviceId: string
  botId?: string
  botRevision?: number
  /** The device works in the owner's projects and only is not told of them. */
  hideListOnly?: true
  scratch?: true
  task?: string
}

/** A stored session's guest, as a field to spread; none when it does not hold. */
export function remoteGuestOf(value: unknown): { remoteGuest?: RemoteGuest } {
  if (typeof value !== 'object' || value === null) return {}
  const { deviceId, botId, botRevision, scratch, hideListOnly, task } = value as Record<
    string,
    unknown
  >
  if (typeof deviceId !== 'string' || !/^[0-9a-f]{32}$/.test(deviceId)) return {}
  return {
    remoteGuest: {
      deviceId,
      ...(typeof botId === 'string' ? { botId } : {}),
      ...(typeof botRevision === 'number' && Number.isSafeInteger(botRevision) && botRevision > 0
        ? { botRevision }
        : {}),
      ...(scratch === true ? { scratch } : {}),
      ...(hideListOnly === true ? { hideListOnly } : {}),
      ...(typeof task === 'string' ? { task } : {}),
    },
  }
}

/**
 * The only harness that may take over an isolated device's session, its own: others would refuse
 * to run it, since they cannot keep it to its workspace. Null for every other session.
 */
export function onlyHarnessFor(session: {
  agentId: AgentId
  remoteGuest?: RemoteGuest
}): HarnessId | null {
  const { remoteGuest } = session
  return remoteGuest && !remoteGuest.hideListOnly ? harnessOf(session.agentId) : null
}
