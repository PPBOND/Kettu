// A step's agent and model as the agent menu shows them, read from what the agent offers the step.

import { useMemo } from 'react'
import type { AgentOptions } from '@shared/agent-host'
import type { AgentId, ConfigOption } from '@shared/thread'
import { optionsOn, preparedFor, useAgentOptionsStore } from '@renderer/stores/agent-options'

export {
  pinOf as pickOf,
  pinValues as valuesOf,
} from '@renderer/features/marketplace/workflow-model'

/**
 * What an agent offers a step on a host: its cached options, or else the options of the session
 * New session prepared for it, which the agent menu lists too, so a model chosen there is kept.
 */
function stepOptions(
  agentId: AgentId,
  entry: AgentOptions | undefined,
  live: ConfigOption[] | undefined,
): AgentOptions | undefined {
  if (entry) return entry
  return live ? { agentId, config: live, levels: {}, remembered: {}, observedAt: 0 } : undefined
}

/** `stepOptions` as the store holds them now, for event handlers. */
export function stepOptionsNow(hostId: string | null, agentId: AgentId): AgentOptions | undefined {
  const s = useAgentOptionsStore.getState()
  return stepOptions(
    agentId,
    optionsOn(s, hostId)[agentId],
    preparedFor(s, hostId, agentId)?.summary?.prepared?.config,
  )
}

/** `stepOptions` for a component, kept current as the cache and the prepared session change. */
export function useStepOptions(
  hostId: string | null,
  agentId: AgentId | null,
): AgentOptions | undefined {
  const entry = useAgentOptionsStore((s) => (agentId ? optionsOn(s, hostId)[agentId] : undefined))
  const live = useAgentOptionsStore((s) =>
    agentId ? preparedFor(s, hostId, agentId)?.summary?.prepared?.config : undefined,
  )
  return useMemo(
    () => (agentId ? stepOptions(agentId, entry, live) : undefined),
    [agentId, entry, live],
  )
}

export function modelOption(options: AgentOptions | undefined): ConfigOption | undefined {
  return options?.config.find((o) => o.category === 'model' && o.type === 'select')
}
