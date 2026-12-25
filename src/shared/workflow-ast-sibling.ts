// Adds a step that runs beside another one, for the workflow editor.

import { isMap, type YAMLMap } from 'yaml'
import { MAX_WORKFLOW_STEPS, workflowStartIds, type TaskEnd } from './workflow'
import {
  buildStepMap,
  existingStepIds,
  inspectWorkflowYaml,
  isV2Root,
  parseDoc,
  readStepOutcomesFromMap,
  stepMapById,
  STRINGIFY_OPTS,
  uniqueStepId,
  writeStepOutcomesToMap,
} from './workflow-ast'
import { setStringList } from './workflow-yaml'

/** Creates a sibling of an existing step and connects both to the same downstream join. */
export function addParallelSibling(
  raw: string,
  stepId: string,
  labels: { branch: string; join: string; joinPrompt: string },
): { yaml: string; stepId: string } {
  const unchanged = { yaml: raw, stepId: '' }
  const { view } = inspectWorkflowYaml(raw)
  const { doc } = parseDoc(raw)
  if (!view || !doc || !isMap(doc.contents)) return unchanged
  const root = doc.contents
  const found = stepMapById(root, stepId)
  if (!found) return unchanged
  const ids = existingStepIds(root)
  const starts = workflowStartIds(view)
  const isStart = starts.includes(stepId)
  const v2 = isV2Root(root)
  const incoming = found.seq.items
    .slice(0, found.index)
    .filter(
      (step): step is YAMLMap =>
        isMap(step) && readStepOutcomesFromMap(step, v2).some((o) => o.to.includes(stepId)),
    )
  if (!isStart && !incoming.length) return unchanged
  const routes = readStepOutcomesFromMap(found.map, v2)
  const handoff =
    routes.find((o) => o.to.length > 0 && o.to.every((id) => ids.indexOf(id) > found.index)) ??
    (isStart ? routes.find((o) => o.end === 'done') : undefined)
  if (!handoff) return unchanged
  const { to, end } = handoff
  const needsJoin = end === 'done' || to.length > 1
  if (ids.length + (needsJoin ? 2 : 1) > MAX_WORKFLOW_STEPS) return unchanged
  const taken = new Set(ids)
  const sibling = uniqueStepId(taken, 'branch')
  const join = needsJoin ? uniqueStepId(taken, 'join') : null
  const targets = join ? [join] : to
  const newStep = (
    id: string,
    name: string,
    prompt: string,
    next: string[],
    terminal: TaskEnd | null,
  ) =>
    buildStepMap(
      {
        id,
        name,
        prefix: '',
        mode: 'auto',
        output: 'note',
        input: null,
        prompt,
        by: 'agent',
        handIn: 'note',
        youReview: false,
        hint: '',
        reviewOf: [],
        tools: { mcp: [], skills: [] },
        role: '',
        host: '',
        project: '',
        outcomes: [{ name: 'Done', to: next, end: terminal, limit: null }],
      },
      v2,
    )
  if (isStart) setStringList(root, 'start', [...starts, sibling])
  else
    for (const step of incoming) {
      writeStepOutcomesToMap(
        step,
        readStepOutcomesFromMap(step, v2).map((o) =>
          o.to.includes(stepId) ? { ...o, to: [...o.to, sibling] } : o,
        ),
        v2,
      )
    }
  const inserted = [
    newStep(
      sibling,
      labels.branch,
      'Complete this stage and report the verified result.',
      targets,
      null,
    ),
  ]
  if (join) {
    writeStepOutcomesToMap(
      found.map,
      routes.map((o) => (o === handoff ? { ...o, to: [join], end: null } : o)),
      v2,
    )
    inserted.push(newStep(join, labels.join, labels.joinPrompt, to, end))
  }
  found.seq.items.splice(found.index + 1, 0, ...inserted)
  return { yaml: doc.toString(STRINGIFY_OPTS), stepId: sibling }
}
