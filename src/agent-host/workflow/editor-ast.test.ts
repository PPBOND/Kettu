import { expect, it } from 'vitest'
import { connectWorkflowSteps, defaultWorkflowYaml, patchWorkflowStep } from '@shared/workflow-ast'
import { addParallelSibling } from '@shared/workflow-ast-sibling'
import { layoutFlow } from '../../renderer/src/features/tasks/flow-layout'
import { parseWorkflow } from './format'

const labels = {
  branch: 'Independent check',
  join: 'Summarize',
  joinPrompt: 'Summarize both reports.',
}

it('saves independent starts without adding an initial dispatcher', () => {
  const added = addParallelSibling(defaultWorkflowYaml(), 'plan', labels)
  const { workflow, problems } = parseWorkflow(added.yaml)
  expect(problems).toEqual([])
  expect(workflow?.start).toEqual(['plan', added.stepId])
  expect(workflow?.steps.slice(0, 2).map((step) => step.outcomes[0]?.to)).toEqual([
    ['implement'],
    ['implement'],
  ])
  expect(connectWorkflowSteps(added.yaml, 'plan', added.stepId).changed).toBe(false)
})

it('joins independent starts before an existing route splits again', () => {
  const raw = patchWorkflowStep(defaultWorkflowYaml(), 'plan', {
    outcomes: [{ name: 'Continue', end: null, limit: null, to: ['implement', 'review'] }],
  })
  const added = addParallelSibling(raw, 'plan', labels)
  const { workflow, problems } = parseWorkflow(added.yaml)
  expect(problems).toEqual([])
  expect(workflow?.start).toEqual(['plan', added.stepId])
  expect(workflow?.steps.slice(0, 3).map((step) => step.outcomes[0]?.to)).toEqual([
    ['join-1'],
    ['join-1'],
    ['implement', 'review'],
  ])
})

it('draws branches beside one another and joins their results downstream', () => {
  const added = addParallelSibling(defaultWorkflowYaml(), 'implement', labels)
  const { workflow, problems } = parseWorkflow(added.yaml)
  expect(problems).toEqual([])
  expect(workflow!.steps[0]?.outcomes[0]?.to).toEqual(['implement', added.stepId])
  const canvas = layoutFlow(workflow!, {
    nodeW: 240,
    nodeH: 128,
    endSize: 24,
    colGap: 24,
    rowGap: 48,
    laneStart: 24,
    laneGap: 16,
    labelRoom: 0,
    slot: 8,
    inset: 16,
    bend: 10,
    pad: 12,
  })
  const implementation = canvas.nodes.find((node) => node.id === 'implement')!
  const sibling = canvas.nodes.find((node) => node.id === added.stepId)!
  const review = canvas.nodes.find((node) => node.id === 'review')!
  expect(sibling.row).toBe(implementation.row)
  expect(sibling.x).toBeGreaterThan(implementation.x)
  expect(review.row).toBeGreaterThan(sibling.row)
  expect(canvas.edges.filter((edge) => edge.to === 'review').map((edge) => edge.join)).toEqual([
    true,
    true,
  ])
})
