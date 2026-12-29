// The harnesses that run on a model provider or not at all, and which providers they take.

import { harnessOf, type AgentId, type HarnessId } from './agents'
import { isLoopbackUrl } from './providers'

/** Harnesses with no account or models of their own, which run on a model provider or not at all. */
export const PROVIDER_ONLY_HARNESSES: ReadonlySet<HarnessId> = new Set<HarnessId>(['magpie'])

export function runsOnlyOnProviders(agent: AgentId | HarnessId): boolean {
  return PROVIDER_ONLY_HARNESSES.has(harnessOf(agent))
}

/**
 * Whether Magpie takes an endpoint at this address. It adds each protocol's path to the gateway's
 * origin itself, so any other path would be lost, and sends its key over plain HTTP only to this
 * computer.
 */
export function magpieTakesGateway(url: string): boolean {
  try {
    const { protocol, pathname, search, hash, username, password } = new URL(url.trim())
    return (
      (protocol === 'https:' || (protocol === 'http:' && isLoopbackUrl(url))) &&
      /^\/(?:v1\/?)?$/.test(pathname) &&
      [search, hash, username, password].every((part) => part === '')
    )
  } catch {
    return false
  }
}
