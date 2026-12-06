import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  DEFAULT_SEND_BACK_LIMIT,
  MAX_WORKFLOW_STEPS,
  WORKFLOW_FORMAT,
  isLocalHostAlias,
  isWorkflowPlacement,
  workflowStartIds,
  type HandIn,
  type Workflow,
  type WorkflowLocale,
  type WorkflowOutcome,
  type WorkflowPlacement,
} from '@shared/workflow'

export interface EditorStep {
  id: string
  name: string
  prompt: string
  by: 'agent' | 'you'
  handIn: HandIn
  youReview: boolean
  hint: string
  reviewOf: string[]
  host: string
  project: string
  role?: string
  tools?: unknown
  outcomes: WorkflowOutcome[]
}

export interface EditorDraft {
  name: string
  description: string
  when?: string
  locales?: Record<string, WorkflowLocale>
  sendBackLimit: number
  start?: string[]
  placement?: WorkflowPlacement
  steps: EditorStep[]
}

export function done(to?: string): WorkflowOutcome {
  return { name: 'Done', to: to ? [to] : [], end: to ? null : 'done', limit: null }
}

export function defaultDraft(): EditorDraft {
  return {
    name: 'Feature Delivery Flow',
    description: 'Plan the interface, implement and verify, then review before shipping.',
    sendBackLimit: DEFAULT_SEND_BACK_LIMIT,
    steps: [
      {
        id: 'plan',
        name: 'Design & Contract',
        prompt: 'Analyze the codebase and write a concise implementation plan document.',
        by: 'agent',
        handIn: 'document',
        youReview: true,
        hint: 'Architecture and scope decisions; prefer a strong reasoning model.',
        reviewOf: [],
        host: '',
        project: '',
        outcomes: [done('implement')],
      },
      {
        id: 'implement',
        name: 'Implement & Test',
        prompt: 'Implement the approved plan cleanly and run unit/type checks.',
        by: 'agent',
        handIn: 'note',
        youReview: false,
        hint: 'Standard implementation and verification; a balanced model works well.',
        reviewOf: [],
        host: '',
        project: '',
        outcomes: [done('review')],
      },
      {
        id: 'review',
        name: 'Cross Code Review',
        prompt:
          'Review the diff for regressions, edge cases and tests; send back if issues remain.',
        by: 'agent',
        handIn: 'outcome',
        youReview: false,
        hint: 'Cross-check with a different model or agent than the implementer.',
        reviewOf: ['implement'],
        host: '',
        project: '',
        outcomes: [done(), { name: 'Needs changes', to: ['implement'], end: null, limit: null }],
      },
    ],
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function names(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : typeof value === 'string'
      ? [value]
      : []
}

/** Keeps translations that still name a step and an outcome in the visual editor. */
function draftLocales(draft: EditorDraft): EditorDraft['locales'] {
  if (!draft.locales) return undefined
  const byId = new Map(draft.steps.map((step) => [step.id, step]))
  return Object.fromEntries(
    Object.entries(draft.locales).map(([language, locale]) => [
      language,
      {
        ...locale,
        ...(locale.steps && {
          steps: Object.fromEntries(Object.entries(locale.steps).filter(([id]) => byId.has(id))),
        }),
        ...(locale.outcomes && {
          outcomes: Object.fromEntries(
            Object.entries(locale.outcomes).flatMap(([id, named]) => {
              const step = byId.get(id)
              if (!step) return []
              const names = new Set(step.outcomes.map(({ name }) => name))
              return [
                [
                  id,
                  Object.fromEntries(
                    Object.entries(named ?? {}).filter(
                      ([name, text]) => names.has(name) && typeof text === 'string',
                    ),
                  ),
                ],
              ]
            }),
          ),
        }),
      },
    ]),
  )
}

export function serializeDraftToYaml(draft: EditorDraft): string {
  return stringifyYaml(
    {
      format: WORKFLOW_FORMAT,
      name: draft.name.trim() || 'Untitled Workflow',
      description: draft.description.trim() || undefined,
      when: draft.when,
      locales: draftLocales(draft),
      send_back_limit:
        draft.sendBackLimit === DEFAULT_SEND_BACK_LIMIT ? undefined : draft.sendBackLimit,
      start: draft.start,
      placement: draft.placement,
      steps: draft.steps.map((step) => {
        const agent = step.by === 'agent'
        const remote = agent && !isLocalHostAlias(step.host)
        return {
          id: step.id,
          name: step.name,
          prompt: step.prompt,
          by: agent ? undefined : 'you',
          hand_in: step.handIn === 'note' ? undefined : step.handIn,
          you_review: agent && step.youReview ? true : undefined,
          hint: agent ? step.hint.trim() || undefined : undefined,
          review_of: agent && step.reviewOf.length ? step.reviewOf : undefined,
          role: agent ? step.role : undefined,
          tools: agent ? step.tools : undefined,
          host: remote ? step.host.trim() : undefined,
          project: remote ? step.project.trim() || undefined : undefined,
          outcomes: step.outcomes.map((outcome) => ({
            name: outcome.name,
            to: outcome.end ? undefined : outcome.to.length === 1 ? outcome.to[0] : outcome.to,
            end: outcome.end ?? undefined,
            limit: outcome.limit ?? undefined,
          })),
        }
      }),
    },
    { lineWidth: 100 },
  )
}

export function parseYamlToDraft(raw: string): { draft: EditorDraft | null; error: string | null } {
  try {
    const value: unknown = parseYaml(raw, { maxAliasCount: 0 })
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { draft: null, error: 'YAML root must be an object' }
    }
    const parsed = record(value)
    if (parsed.placement !== undefined && !isWorkflowPlacement(parsed.placement)) {
      return { draft: null, error: 'Invalid workflow placement' }
    }
    const steps = (Array.isArray(parsed.steps) ? parsed.steps : []).map(
      (item, index): EditorStep => {
        const step = record(item)
        const id = typeof step.id === 'string' ? step.id : `step-${index + 1}`
        const handIn = step.hand_in
        return {
          id,
          name: typeof step.name === 'string' ? step.name : id,
          prompt: typeof step.prompt === 'string' ? step.prompt : '',
          by: step.by === 'you' ? 'you' : 'agent',
          handIn:
            handIn === 'document' || handIn === 'outcome' || handIn === 'note'
              ? handIn
              : step.by === 'you'
                ? 'outcome'
                : 'note',
          youReview: step.you_review === true,
          hint: typeof step.hint === 'string' ? step.hint : '',
          reviewOf: names(step.review_of),
          host: typeof step.host === 'string' && !isLocalHostAlias(step.host) ? step.host : '',
          project: typeof step.project === 'string' ? step.project : '',
          ...(typeof step.role === 'string' ? { role: step.role } : {}),
          ...(step.tools === undefined ? {} : { tools: step.tools }),
          outcomes: (Array.isArray(step.outcomes) ? step.outcomes : []).map(
            (item): WorkflowOutcome => {
              const outcome = record(item)
              return {
                name: typeof outcome.name === 'string' ? outcome.name : '',
                to: names(outcome.to),
                end: outcome.end === 'done' || outcome.end === 'dropped' ? outcome.end : null,
                limit: typeof outcome.limit === 'number' ? outcome.limit : null,
              }
            },
          ),
        }
      },
    )
    const locales =
      parsed.locales === undefined
        ? undefined
        : Object.fromEntries(
            Object.entries(record(parsed.locales)).map(([code, locale]) => [
              code,
              record(locale) as WorkflowLocale,
            ]),
          )
    return {
      draft: {
        name: typeof parsed.name === 'string' ? parsed.name : '',
        description: typeof parsed.description === 'string' ? parsed.description : '',
        sendBackLimit:
          typeof parsed.send_back_limit === 'number'
            ? parsed.send_back_limit
            : DEFAULT_SEND_BACK_LIMIT,
        ...(typeof parsed.when === 'string' ? { when: parsed.when } : {}),
        ...(locales ? { locales } : {}),
        ...(parsed.start === undefined ? {} : { start: names(parsed.start) }),
        ...(isWorkflowPlacement(parsed.placement) ? { placement: parsed.placement } : {}),
        steps: steps.length ? steps : defaultDraft().steps,
      },
      error: null,
    }
  } catch (error) {
    return { draft: null, error: (error as Error).message }
  }
}

/** The chart skips dangling links while they are being edited. The YAML keeps them for validation. */
export function workflowForCanvas(draft: EditorDraft): Workflow {
  const byId = new Map(draft.steps.map((step) => [step.id, step]))
  const starts = draft.start?.filter((id) => byId.has(id))
  return {
    name: draft.name,
    description: draft.description,
    format: WORKFLOW_FORMAT,
    sendBackLimit: draft.sendBackLimit,
    ...(starts?.length ? { start: [...new Set(starts)] } : {}),
    ...(draft.placement ? { placement: draft.placement } : {}),
    locales: draft.locales ?? {},
    steps: [...byId.values()].map((step) => ({
      ...step,
      tools: { mcp: [], skills: [] },
      outcomes: step.outcomes.map((outcome) => ({
        ...outcome,
        to: outcome.end ? [] : outcome.to.filter((id) => byId.has(id)),
      })),
    })),
  }
}

export function patchEditorStep(
  draft: EditorDraft,
  id: string,
  patch: Partial<EditorStep>,
): EditorDraft {
  const nextId = patch.id ?? id
  if (nextId === id) {
    return {
      ...draft,
      steps: draft.steps.map((step) => (step.id === id ? { ...step, ...patch } : step)),
    }
  }
  const rename = (target: string) => (target === id ? nextId : target)
  const renameKeys = <T>(items: Record<string, T> | undefined) =>
    items &&
    Object.fromEntries(
      Object.entries(items).map(([target, translated]) => [rename(target), translated]),
    )
  const locales =
    draft.locales &&
    Object.fromEntries(
      Object.entries(draft.locales).map(([language, locale]) => [
        language,
        { ...locale, steps: renameKeys(locale.steps), outcomes: renameKeys(locale.outcomes) },
      ]),
    )
  return {
    ...draft,
    ...(locales ? { locales } : {}),
    ...(draft.start ? { start: draft.start.map(rename) } : {}),
    steps: draft.steps.map((step) => {
      const next = step.id === id ? { ...step, ...patch } : step
      return {
        ...next,
        reviewOf: next.reviewOf.map(rename),
        outcomes: next.outcomes.map((o) => ({ ...o, to: o.to.map(rename) })),
      }
    }),
  }
}

/** Removing an ordinary sequential step keeps its predecessor linked to the handoff. */
export function removeEditorStep(draft: EditorDraft, id: string): EditorDraft {
  const at = draft.steps.findIndex((step) => step.id === id)
  const removed = draft.steps[at]
  const handoff = removed?.outcomes.length === 1 ? removed.outcomes[0] : undefined
  const simpleHandoff = handoff?.to.every(
    (target) => draft.steps.findIndex((s) => s.id === target) > at,
  )
    ? handoff
    : undefined
  const steps = draft.steps
    .filter((step) => step.id !== id)
    .map((step, index) => ({
      ...step,
      reviewOf: step.reviewOf.filter((target) => target !== id),
      outcomes: step.outcomes.map((outcome) => {
        if (!outcome.to.includes(id)) return outcome
        const to = outcome.to.filter((target) => target !== id)
        return !to.length && simpleHandoff && index < at
          ? { ...outcome, end: simpleHandoff.end, to: [...simpleHandoff.to], limit: null }
          : { ...outcome, to }
      }),
    }))
  const starts = workflowStartIds(draft)
  if (!starts.includes(id)) return { ...draft, steps }
  const promoted =
    simpleHandoff?.to.filter((target) => {
      const to = steps.findIndex((step) => step.id === target)
      return !steps
        .slice(0, to)
        .some((step) => step.outcomes.some((outcome) => outcome.to.includes(target)))
    }) ?? []
  const remaining = [...new Set(starts.flatMap((start) => (start === id ? promoted : [start])))]
  return {
    ...draft,
    steps,
    start:
      remaining.length === 0 || (remaining.length === 1 && remaining[0] === steps[0]?.id)
        ? undefined
        : remaining,
  }
}

/** A parallel sibling shares this step's incoming route and its forward handoff. */
export function parallelHandoff(draft: EditorDraft, id: string): WorkflowOutcome | undefined {
  const at = draft.steps.findIndex((step) => step.id === id)
  const startsHere = workflowStartIds(draft).includes(id)
  if (
    at < 0 ||
    (!startsHere &&
      !draft.steps
        .slice(0, at)
        .some((step) => step.outcomes.some((outcome) => outcome.to.includes(id))))
  ) {
    return undefined
  }
  const outcomes = draft.steps[at]!.outcomes
  return (
    outcomes.find(
      (outcome) =>
        outcome.to.length > 0 &&
        outcome.to.every((target) => draft.steps.findIndex((step) => step.id === target) > at),
    ) ?? (startsHere ? outcomes.find((outcome) => outcome.end === 'done') : undefined)
  )
}

export function parallelNeedsJoin(handoff: WorkflowOutcome | undefined): boolean {
  return handoff?.end === 'done' || (handoff?.to.length ?? 0) > 1
}

export function appendEditorStep(
  draft: EditorDraft,
  step: EditorStep,
  parallelTo?: string,
  joinLabel: Pick<EditorStep, 'name' | 'prompt'> = {
    name: 'Summarize results',
    prompt: 'Review the results of both paths and summarize the findings.',
  },
): EditorDraft {
  const handoff = parallelTo ? parallelHandoff(draft, parallelTo) : undefined
  if (!handoff) {
    if (parallelTo) return draft
    return {
      ...draft,
      steps: [
        ...draft.steps.map((item, index) =>
          index === draft.steps.length - 1
            ? {
                ...item,
                outcomes: item.outcomes.map((o) =>
                  o.end === 'done' ? { ...o, end: null, to: [step.id] } : o,
                ),
              }
            : item,
        ),
        step,
      ],
    }
  }
  const starts = workflowStartIds(draft)
  const startsHere = starts.includes(parallelTo!)
  const at = draft.steps.findIndex((item) => item.id === parallelTo)
  const needsJoin = parallelNeedsJoin(handoff)
  if (draft.steps.length + (needsJoin ? 2 : 1) > MAX_WORKFLOW_STEPS) return draft
  let joinId = 'join'
  for (
    let n = 2;
    needsJoin && (step.id === joinId || draft.steps.some((item) => item.id === joinId));
    n += 1
  ) {
    joinId = `join-${n}`
  }
  const targets = needsJoin ? [joinId] : handoff.to
  const steps = draft.steps.map((item, index) => {
    if (needsJoin && item.id === parallelTo) {
      return {
        ...item,
        outcomes: item.outcomes.map((outcome) =>
          outcome === handoff ? { ...outcome, end: null, to: targets } : outcome,
        ),
      }
    }
    return !startsHere && index < at
      ? {
          ...item,
          outcomes: item.outcomes.map((o) =>
            o.to.includes(parallelTo!) ? { ...o, to: [...o.to, step.id] } : o,
          ),
        }
      : item
  })
  steps.splice(at + 1, 0, { ...step, outcomes: [{ ...done(), to: [...targets], end: null }] })
  if (needsJoin)
    steps.splice(at + 2, 0, {
      ...step,
      ...joinLabel,
      id: joinId,
      host: '',
      project: '',
      outcomes: [{ ...done(), to: [...handoff.to], end: handoff.end }],
    })
  return {
    ...draft,
    ...(startsHere ? { start: [...starts, step.id] } : {}),
    steps,
  }
}

export function canMoveEditorStep(steps: readonly EditorStep[], id: string, dir: -1 | 1): boolean {
  const at = steps.findIndex((step) => step.id === id)
  const other = steps[at + dir]
  const step = steps[at]
  return Boolean(
    step &&
    other &&
    !step.outcomes.some((outcome) => outcome.to.includes(other.id)) &&
    !other.outcomes.some((outcome) => outcome.to.includes(step.id)),
  )
}

/**
 * The steps an outcome of `id` may lead forward to: the later ones apart from the other starts,
 * which the workflow file keeps free of forward routes into them (`startNeedsRoot`).
 */
export function forwardEditorTargets(
  draft: { start?: readonly string[]; steps: readonly EditorStep[] },
  id: string,
): EditorStep[] {
  const at = draft.steps.findIndex((step) => step.id === id)
  const starts = workflowStartIds(draft)
  return draft.steps.slice(at + 1).filter((step) => !starts.includes(step.id))
}
