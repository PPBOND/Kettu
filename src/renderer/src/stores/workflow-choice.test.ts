import { expect, it } from 'vitest'
import type { StepPick, WorkflowPlacement } from '@shared/workflow'
import {
  chooseWorkflow,
  setDraftPlacement,
  setDraftStepPin,
  taskStarted,
  useWorkflowChoice,
} from '@renderer/features/session/new-session/workflow-choice'

it('keeps launch overrides separate when two projects use the same workflow', () => {
  const a = 'C:/work/a'
  const b = 'C:/work/b'
  const placement: WorkflowPlacement = { mode: 'single', host: 'geek', project: 'D:/work/target' }
  const pick: StepPick = { agentId: 'codex', model: 'gpt', effort: 'high' }

  chooseWorkflow(a, 'build')
  setDraftPlacement(a, placement)
  setDraftStepPin(a, 'build', pick)
  chooseWorkflow(b, 'build')

  expect(useWorkflowChoice.getState().placement).toEqual({ [a]: placement })
  expect(useWorkflowChoice.getState().stepPins).toEqual({ [a]: { build: pick } })

  setDraftPlacement(b, { mode: 'distributed' })
  setDraftStepPin(b, 'build', pick)
  taskStarted(a)

  expect(useWorkflowChoice.getState().placement).toEqual({ [b]: { mode: 'distributed' } })
  expect(useWorkflowChoice.getState().stepPins).toEqual({ [b]: { build: pick } })
})
