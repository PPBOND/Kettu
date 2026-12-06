import { describe, expect, it } from 'vitest'
import { layoutFlow } from '../../renderer/src/features/tasks/flow-layout'
import { parseWorkflow } from './format'
import {
  appendEditorStep,
  defaultDraft,
  done,
  forwardEditorTargets,
  patchEditorStep,
  parseYamlToDraft,
  serializeDraftToYaml,
  workflowForCanvas,
} from '../../renderer/src/features/workflows/workflow-editor-model'

describe('the graph in the visual workflow editor', () => {
  it('adds a parallel start without inserting a dispatcher step', () => {
    const draft = defaultDraft()
    const sibling = { ...draft.steps[0]!, id: 'prep', name: 'Independent preparation' }
    const next = appendEditorStep(draft, sibling, 'plan')
    const { workflow, problems } = parseWorkflow(serializeDraftToYaml(next))
    expect(problems).toEqual([])
    expect(workflow?.start).toEqual(['plan', 'prep'])
    expect(workflow?.steps.slice(0, 2).map((step) => step.outcomes[0]?.to)).toEqual([
      ['implement'],
      ['implement'],
    ])
    const invalid = patchEditorStep(next, 'plan', {
      outcomes: [{ ...next.steps[0]!.outcomes[0]!, to: ['implement', 'prep'] }],
    })
    expect(parseWorkflow(serializeDraftToYaml(invalid)).problems).toContainEqual(
      expect.objectContaining({ at: 'steps[0].outcomes[0].to' }),
    )
  })

  it('offers as forward targets exactly the later steps a route may reach in the file', () => {
    const draft = defaultDraft()
    const next = appendEditorStep(draft, { ...draft.steps[0]!, id: 'prep', name: 'Prep' }, 'plan')
    next.steps.forEach((step, index) => {
      const offered = forwardEditorTargets(next, step.id).map(({ id }) => id)
      for (const later of next.steps.slice(index + 1)) {
        const routed = patchEditorStep(next, step.id, {
          outcomes: [{ name: 'Continue', to: [later.id], end: null, limit: null }],
        })
        const rejected = parseWorkflow(serializeDraftToYaml(routed)).problems.some(
          (problem) => problem.at === `steps[${index}].outcomes[0].to`,
        )
        expect(offered.includes(later.id), `${step.id} -> ${later.id}`).toBe(!rejected)
      }
    })
    expect(forwardEditorTargets(next, 'plan').map(({ id }) => id)).toEqual(['implement', 'review'])
  })

  it('joins both results before ending a workflow that originally had only one step', () => {
    const base = defaultDraft()
    const first = { ...base.steps[0]!, outcomes: [done()] }
    const draft = { ...base, steps: [first] }
    const next = appendEditorStep(draft, { ...first, id: 'other', youReview: false }, first.id)
    const { workflow, problems } = parseWorkflow(serializeDraftToYaml(next))
    expect(problems).toEqual([])
    expect(workflow?.start).toEqual([first.id, 'other'])
    expect(workflow?.steps.map((step) => step.outcomes[0])).toEqual([
      { name: 'Done', to: ['join'], end: null, limit: null },
      { name: 'Done', to: ['join'], end: null, limit: null },
      done(),
    ])
  })

  it('joins parallel starts once before a shared route splits further', () => {
    const base = defaultDraft()
    const draft = patchEditorStep(base, 'plan', {
      outcomes: [{ name: 'Continue', end: null, limit: null, to: ['implement', 'review'] }],
    })
    const next = appendEditorStep(draft, { ...base.steps[0]!, id: 'initial-check' }, 'plan')
    const { workflow, problems } = parseWorkflow(serializeDraftToYaml(next))
    expect(problems).toEqual([])
    expect(workflow?.start).toEqual(['plan', 'initial-check'])
    expect(workflow?.steps.slice(0, 3).map((step) => step.outcomes[0]?.to)).toEqual([
      ['join'],
      ['join'],
      ['implement', 'review'],
    ])
  })

  it('places a new parallel step beside its sibling and reconnects both to the same join', () => {
    const draft = defaultDraft()
    const sibling = { ...draft.steps[1]!, id: 'test', name: 'Independent tests' }
    const next = appendEditorStep(draft, sibling, 'implement')
    const parsed = parseWorkflow(serializeDraftToYaml(next))
    expect(parsed.problems).toEqual([])
    expect(parsed.workflow?.steps[0]?.outcomes[0]?.to).toEqual(['implement', 'test'])
    expect(parsed.workflow?.steps.slice(1, 3).map((step) => step.outcomes[0]?.to)).toEqual([
      ['review'],
      ['review'],
    ])
    const canvas = layoutFlow(workflowForCanvas(next), {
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
    const testing = canvas.nodes.find((node) => node.id === 'test')!
    const review = canvas.nodes.find((node) => node.id === 'review')!
    expect(testing.row).toBe(implementation.row)
    expect(testing.x).toBeGreaterThan(implementation.x)
    expect(review.row).toBeGreaterThan(testing.row)
    expect(canvas.edges.filter((edge) => edge.to === 'review').every((edge) => edge.join)).toBe(
      true,
    )
  })

  it('preserves decisions, send-backs, role and tools when editing an imported workflow', () => {
    const draft = defaultDraft()
    draft.when = 'When a change needs review.'
    draft.locales = { en: { steps: { implement: 'Implementation' } } }
    draft.steps[0]!.role = 'Designer'
    draft.steps[0]!.tools = { skills: ['design'], mcp: [] }
    draft.steps[0]!.outcomes.push({ name: 'Declined', to: [], end: 'dropped', limit: null })
    const { draft: loaded } = parseYamlToDraft(serializeDraftToYaml(draft))
    expect(loaded).not.toBeNull()
    const edited = patchEditorStep(loaded!, 'implement', { id: 'build', name: 'Build' })
    const { workflow, problems } = parseWorkflow(serializeDraftToYaml(edited))
    expect(problems).toEqual([])
    expect(workflow?.when).toBe('When a change needs review.')
    expect(workflow?.locales.en?.steps).toEqual({ build: 'Implementation' })
    expect(workflow?.steps[0]).toMatchObject({
      role: 'Designer',
      tools: { skills: ['design'] },
      outcomes: [
        { name: 'Done', to: ['build'] },
        { name: 'Declined', end: 'dropped' },
      ],
    })
    expect(workflow?.steps[2]).toMatchObject({
      reviewOf: ['build'],
      outcomes: [{ end: 'done' }, { name: 'Needs changes', to: ['build'] }],
    })
  })
})
