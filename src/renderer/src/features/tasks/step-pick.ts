import type { AgentOptions } from '@shared/agent-host'
import { modelHasNoLevels } from '@shared/effort'
import type { AgentId, ConfigOption } from '@shared/thread'
import { workflowSpeed, type StepPick } from '@shared/workflow'
import {
  optionsOn,
  preparedFor,
  useAgentOptionsStore,
  type OptionValues,
} from '@renderer/stores/agent-options'

/** The options a step's agent offers: its model, its effort levels by model and the rest. */
export type StepOptions = Pick<AgentOptions, 'config' | 'levels' | 'noLevels'>

/**
 * What an agent offers a step on a host: its cached options, or else the options of the session
 * New session prepared for it, which the agent menu lists too, so a model chosen there is kept.
 */
export function stepOptions(
  entry: AgentOptions | undefined,
  live: ConfigOption[] | undefined,
): StepOptions | undefined {
  if (entry) return entry
  return live ? { config: live, levels: {} } : undefined
}

/** `stepOptions` as the store holds them now, for event handlers. */
export function stepOptionsNow(hostId: string | null, agentId: AgentId): StepOptions | undefined {
  const s = useAgentOptionsStore.getState()
  return stepOptions(
    optionsOn(s, hostId)[agentId],
    preparedFor(s, hostId, agentId)?.summary?.prepared?.config,
  )
}

/** `stepOptions` for a component, kept current as the cache and the prepared session change. */
export function useStepOptions(hostId: string | null, agentId: AgentId | null) {
  const entry = useAgentOptionsStore((s) => (agentId ? optionsOn(s, hostId)[agentId] : undefined))
  const live = useAgentOptionsStore((s) =>
    agentId ? preparedFor(s, hostId, agentId)?.summary?.prepared?.config : undefined,
  )
  return stepOptions(entry, live)
}

export function modelOption(options: StepOptions | undefined): ConfigOption | undefined {
  return options?.config.find((o) => o.category === 'model' && o.type === 'select')
}

function levelOption(options: StepOptions | undefined, model: string | null) {
  if (modelHasNoLevels(options?.noLevels, model)) return undefined
  return (
    (model === null ? undefined : options?.levels[model]) ??
    options?.config.find((o) => o.category === 'thought_level' && o.type === 'select')
  )
}

/** The agent's options as a pick: its model and effort among `values`, or its own. */
export function pickOf(
  options: StepOptions | undefined,
  agentId: AgentId,
  values: OptionValues,
): StepPick {
  const model = modelOption(options)
  const chosen = model ? values[model.id] : undefined
  const modelValue =
    typeof chosen === 'string' ? chosen : typeof model?.value === 'string' ? model.value : null
  const level = levelOption(options, modelValue)
  const effort = level ? values[level.id] : undefined
  const speed = workflowSpeed(values)
  return {
    agentId,
    model: modelValue,
    effort:
      typeof effort === 'string' ? effort : typeof level?.value === 'string' ? level.value : null,
    ...(speed ? { speed } : {}),
  }
}

/** A pick as the option values the agent menu shows. */
export function valuesOf(options: StepOptions | undefined, pick: StepPick): OptionValues {
  const values: OptionValues = {}
  const model = modelOption(options)
  if (model && pick.model !== null) values[model.id] = pick.model
  const level = levelOption(options, pick.model)
  if (level && pick.effort !== null) values[level.id] = pick.effort
  if (pick.speed) values[pick.speed.id] = pick.speed.value
  return values
}
