// Questions about a workflow's flowchart that the engine asks while a task moves.

import {
  isBackArrow,
  MAX_WORKFLOW_ROUNDS,
  stepIndex,
  type Workflow,
  type WorkflowOutcome,
  type WorkflowStep,
} from '@shared/workflow'
import { HostError, invalidParams, notFound } from '../errors'
import { t } from '../i18n'
import type { TaskRecord } from './model'

export function stepOf(workflow: Workflow, stepId: string): WorkflowStep | undefined {
  return workflow.steps.find((step) => step.id === stepId)
}

/** The step's outcome by name, matched without case, as agents may write it either way. */
export function outcomeOf(step: WorkflowStep, name: string): WorkflowOutcome | undefined {
  const key = name.trim().toLowerCase()
  return step.outcomes.find((outcome) => outcome.name.toLowerCase() === key)
}

/**
 * The steps `from` leads to through forward arrows alone, without itself. Forward arrows go to
 * later steps only, so this never loops; an arrow back starts a step over rather than leading on.
 */
export function forwardReach(workflow: Workflow, from: string): Set<string> {
  const seen = new Set<string>()
  const queue = [from]
  while (queue.length > 0) {
    const id = queue.shift()!
    const at = stepIndex(workflow, id)
    for (const outcome of stepOf(workflow, id)?.outcomes ?? []) {
      for (const to of outcome.to) {
        if (stepIndex(workflow, to) > at && !seen.has(to)) {
          seen.add(to)
          queue.push(to)
        }
      }
    }
  }
  return seen
}

/** The key an arrow's trips are counted under; a review sent back has its own. */
export function arrowKey(stepId: string, outcome: string | null): string {
  return outcome === null ? `${stepId}#review` : `${stepId}/${outcome}`
}

/** Older tasks store only the additional trips granted by Retry. */
export function sendBackLimit(task: TaskRecord, key: string, outcome: WorkflowOutcome): number {
  return (
    (task.sendBackLimits?.[key] ?? outcome.limit ?? task.workflow.sendBackLimit) +
    (task.extra[key] ?? 0)
  )
}

export function sendBackEdit(task: TaskRecord, stepId: string, name: string) {
  const round = task.rounds.findLast((r) => r.stepId === stepId)
  const matches = round?.outcome === name
  const resume = matches && round.state === 'stuck' && round.stuck?.reason === 'send_back_limit'
  // A report already waiting for review or picks has reserved its next trip.
  const reserved = resume || (matches && (round.state === 'picking' || round.state === 'reviewing'))
  const taken = task.arrows[arrowKey(stepId, name)] ?? 0
  return { min: Math.max(1, taken + (reserved ? 1 : 0)), resume }
}

/**
 * Sets how many trips an arrow back may take in this task. True when the step waits only for more
 * of them, so it goes on.
 */
export function setSendBackLimit(
  task: TaskRecord,
  stepId: string,
  name: string,
  limit: number,
): boolean {
  if (task.status !== 'running' || task.ending) throw new HostError('conflict', t('tasks.ended'))
  if (task.circuitBreaker?.tripped) throw new HostError('conflict', t('tasks.pausedByBreaker'))
  const step = stepOf(task.workflow, stepId)
  if (!step) throw notFound(t('tasks.noStep'))
  const outcome = step.outcomes.find((item) => item.name === name)
  if (!outcome || step.by !== 'agent' || !isBackArrow(task.workflow, stepId, outcome)) {
    throw invalidParams(t('tasks.noOutcome', { step: step.name, outcome: name }))
  }
  const { min, resume } = sendBackEdit(task, stepId, name)
  if (!Number.isInteger(limit) || limit < min || limit > MAX_WORKFLOW_ROUNDS) {
    throw invalidParams(t('tasks.arrowLimitRange', { min, max: MAX_WORKFLOW_ROUNDS }))
  }
  const key = arrowKey(stepId, name)
  task.sendBackLimits = { ...task.sendBackLimits, [key]: limit }
  delete task.extra[key]
  return resume
}

/**
 * Whether two workflows have the same steps and arrows: who does each step, what it hands in, who
 * reviews it and where each outcome goes. Names, prompts and descriptions may differ.
 */
export function sameFlow(a: Workflow, b: Workflow): boolean {
  const shape = (workflow: Workflow) =>
    JSON.stringify(
      workflow.steps.map((step) => [
        step.id,
        step.by,
        step.handIn,
        step.youReview,
        Boolean(step.interactive),
        step.reviewOf,
        step.outcomes.map((o) => [o.name, o.to, o.end, o.limit]),
      ]),
    )
  return a.sendBackLimit === b.sendBackLimit && shape(a) === shape(b)
}
