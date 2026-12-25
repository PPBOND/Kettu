// What a task keeps of the choices it was started with, read from them alone: the models Auto may
// take, who does a step nobody was chosen for, what its agents may do and where its steps run.

import type { AgentId } from '@shared/agents'
import type { HostBridgeTarget } from '@shared/host-dispatch'
import {
  CODEX_COLLABORATION_OPTION_ID,
  explicitTaskPermission,
  modeOptionIdFor,
  type TaskPermissionPolicy,
  type WorkflowPermissionMode,
} from '@shared/permission-modes'
import {
  DEFAULT_WORKFLOW_STEP_AGENT,
  normalizeAutoModelPool,
  type AutoModelCandidate,
  type AutoPoolSource,
  type StepPick,
  type TaskCircuitBreaker,
  type TaskStart,
  type TaskStepModelPolicy,
  type Workflow,
  type WorkflowDefaultStepAgent,
  type WorkflowPlacement,
} from '@shared/workflow'
import { invalidParams } from '../errors'
import { t } from '../i18n'
import { SYNTHETIC_MODE_ID } from '../session-updates'
import { explicitRemoteProject, findRemoteTarget } from './remote'

type Options = Record<string, string | boolean>

const copied = (pool: readonly AutoModelCandidate[]): AutoModelCandidate[] =>
  pool.map((candidate) => ({ ...candidate }))

/** The models Auto may take, the run's own list before the one in Settings; null for any. */
export function autoPoolOf(
  params: Pick<TaskStart, 'stepModel'>,
  settings: AutoModelCandidate[] | null,
): { pool: AutoModelCandidate[] | null; source: AutoPoolSource | null } {
  const own = params.stepModel?.mode === 'auto' ? params.stepModel.pool : undefined
  if (own !== undefined) return { pool: normalizeAutoModelPool(own), source: 'override' }
  return settings ? { pool: copied(settings), source: 'settings' } : { pool: null, source: null }
}

/** Who does a step nobody was chosen for: as the run says, else as Settings do. */
export function defaultStepAgentOf(
  { stepModel }: Pick<TaskStart, 'stepModel'>,
  settings: WorkflowDefaultStepAgent = DEFAULT_WORKFLOW_STEP_AGENT,
): WorkflowDefaultStepAgent {
  if (stepModel?.mode === 'auto') return { mode: 'auto' }
  return stepModel?.mode === 'follow' ? { mode: 'session' } : settings
}

/** The limits on the whole task, the run's own before the workflow's; null without any. */
export function circuitBreakerOf(
  params: Pick<TaskStart, 'maxRounds' | 'maxDurationMinutes'>,
  workflow: Workflow,
): TaskCircuitBreaker | null {
  const own = params.maxDurationMinutes
  const maxRounds = params.maxRounds !== undefined ? params.maxRounds : (workflow.maxRounds ?? null)
  const maxDurationMinutes = own !== undefined ? own : (workflow.maxDurationMinutes ?? null)
  if (maxRounds === null && maxDurationMinutes === null) return null
  return { maxRounds, maxDurationMinutes, tripped: null, pausedMs: 0 }
}

/** Who does the steps, copied from the run or Settings, whose later edits never change the task. */
export function stepModelOf(
  params: Pick<TaskStart, 'stepModel'>,
  defaults: WorkflowDefaultStepAgent,
  origin: StepPick | null,
  { pool, source }: ReturnType<typeof autoPoolOf>,
): TaskStepModelPolicy | null {
  const auto = (): TaskStepModelPolicy => ({
    mode: 'auto',
    pool: pool && copied(pool),
    ...(source ? { poolSource: source } : {}),
  })
  const { stepModel } = params
  if (!stepModel) return defaults.mode === 'auto' && pool !== null ? auto() : null
  if (stepModel.mode === 'auto') return auto()
  if (stepModel.mode !== 'follow') return structuredClone(stepModel)
  return { mode: 'follow', ...(origin ? { pick: { ...origin } } : {}) }
}

/** The mode an agent's options carry, whether Codex is to plan, and the options without either. */
export function splitMode(
  agentId: AgentId,
  options: Options,
  codexPlans: boolean,
): { mode: string | undefined; planning: boolean; rest: Options } {
  const key = modeOptionIdFor(agentId) ?? (typeof options.mode === 'string' ? 'mode' : null)
  const mode = [key, SYNTHETIC_MODE_ID]
    .map((id) => (id === null ? undefined : options[id]))
    .find((value) => typeof value === 'string')
  const planning = codexPlans && options[CODEX_COLLABORATION_OPTION_ID] === 'plan'
  const dropped = new Set([
    SYNTHETIC_MODE_ID,
    key,
    ...(planning ? [CODEX_COLLABORATION_OPTION_ID] : []),
  ])
  const rest = Object.fromEntries(Object.entries(options).filter(([id]) => !dropped.has(id)))
  return { mode, planning, rest }
}

/**
 * What the agents may do: the run's own choice, then the mode the user saved on the library
 * workflow, then the tray's mode in the run's options. Undefined to go by the originating session.
 */
export function permissionOf(
  params: Pick<TaskStart, 'permissionMode' | 'agentId'>,
  saved: WorkflowPermissionMode | null,
  { mode, planning }: ReturnType<typeof splitMode>,
): TaskPermissionPolicy | null | undefined {
  const own = params.permissionMode
  const chosen = own !== undefined && own !== 'inherit' ? own : saved
  if (chosen) return explicitTaskPermission({ permissionMode: chosen })
  if (planning) return explicitTaskPermission({ permissionMode: 'ask' })
  return mode === undefined ? undefined : explicitTaskPermission({ agentId: params.agentId, mode })
}

/** Where the steps are to run, and the project the task starts from, which one computer may name. */
export function placementOf(
  params: Pick<TaskStart, 'placement' | 'projectPath'>,
  workflow: Workflow,
  isSelf: (host: string) => boolean,
) {
  const requested = params.placement ?? workflow.placement
  const single = requested?.mode === 'single' ? requested : null
  /** All steps run on one computer that is not this one. */
  const remote = single !== null && !isSelf(single.host)
  const projectPath = !remote && single?.project ? single.project.trim() : params.projectPath
  return { requested, single, remote, projectPath }
}

/** The placement a task keeps: its computer by id, with the project there. Throws without either. */
export function settledPlacement(
  { requested, single, remote }: ReturnType<typeof placementOf>,
  projectPath: string,
  targets: readonly HostBridgeTarget[],
): WorkflowPlacement | undefined {
  if (!single) return requested
  if (!remote) return { mode: 'single', host: 'local', project: projectPath }
  const { host } = single
  const target = findRemoteTarget(targets, host)
  if (!target?.hostId) throw invalidParams(t('tasks.placementHostUnknown', { host }))
  const project = single.project ? explicitRemoteProject(target.projects, single.project) : null
  if (!project) throw invalidParams(t('tasks.placementProjectRequired', { host }))
  return { mode: 'single', host: target.hostId, project }
}
