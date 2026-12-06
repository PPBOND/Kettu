import { useTranslation } from 'react-i18next'
import { MAX_OUTCOMES, MAX_SEND_BACK_LIMIT, type WorkflowOutcome } from '@shared/workflow'
import { Button } from '@renderer/components/ui/button'
import { forwardEditorTargets, type EditorStep } from './workflow-editor-model'

type Route = 'forward' | 'back' | 'done' | 'dropped'
const FIELD =
  'h-8 min-w-0 rounded-lg bg-subtle px-2 text-small text-primary outline-none focus:ring-[1.5px] focus:ring-(--focus)'

export function WorkflowOutcomes({
  step,
  steps,
  start,
  sendBackLimit,
  onChange,
}: {
  step: EditorStep
  steps: readonly EditorStep[]
  start?: readonly string[]
  sendBackLimit: number
  onChange: (outcomes: WorkflowOutcome[]) => void
}) {
  const { t } = useTranslation('tasks')
  const index = steps.findIndex(({ id }) => id === step.id)
  const forward = forwardEditorTargets({ start, steps }, step.id)
  const previous = steps.slice(0, index + 1)
  const earlier = new Set(previous.map(({ id }) => id))
  const update = (at: number, patch: Partial<WorkflowOutcome>) =>
    onChange(step.outcomes.map((outcome, i) => (i === at ? { ...outcome, ...patch } : outcome)))

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t('editor.outcomesTitle')}>
      <h2 className="text-small font-semibold text-primary">{t('editor.outcomesTitle')}</h2>
      <p className="text-small text-secondary">{t('editor.outcomesHint')}</p>
      {step.outcomes.map((outcome, at) => {
        const route = outcome.end ?? (outcome.to.some((id) => earlier.has(id)) ? 'back' : 'forward')
        const changeRoute = (next: Route) => {
          if (route === next) return
          const target = next === 'forward' ? forward[0] : next === 'back' ? previous[0] : undefined
          update(at, {
            end: next === 'done' || next === 'dropped' ? next : null,
            to: target ? [target.id] : [],
            limit: null,
          })
        }
        return (
          <div
            key={at}
            className="flex min-w-0 flex-col gap-2 rounded-xl bg-surface p-3 shadow-(--thread-card-shadow)"
          >
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-small text-tertiary">{t('editor.outcomeName')}</span>
              <input
                className={FIELD}
                value={outcome.name}
                onChange={(e) => update(at, { name: e.target.value })}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-small text-tertiary">{t('editor.outcomeRoute')}</span>
              <select
                className={FIELD}
                value={route}
                onChange={(e) => changeRoute(e.target.value as Route)}
              >
                <option value="forward" disabled={!forward.length}>
                  {t('editor.outcomeForward')}
                </option>
                <option value="back">{t('editor.backToLabel')}</option>
                <option value="done">{t('flow.end.done')}</option>
                <option value="dropped">{t('flow.end.dropped')}</option>
              </select>
            </label>
            {route === 'forward' && (
              <fieldset className="flex flex-wrap gap-1.5">
                <legend className="mb-1 text-small text-tertiary">
                  {t('editor.outcomeNextSteps')}
                </legend>
                {forward.map((target) => {
                  const checked = outcome.to.includes(target.id)
                  return (
                    <label
                      key={target.id}
                      className="inline-flex min-w-0 items-center gap-1 rounded-md bg-subtle px-2 py-1 text-small text-primary"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          update(at, {
                            to: checked
                              ? outcome.to.filter((id) => id !== target.id)
                              : [...outcome.to, target.id],
                          })
                        }
                      />
                      <span className="truncate">{target.name || target.id}</span>
                    </label>
                  )
                })}
              </fieldset>
            )}
            {route === 'back' && (
              <div className="grid min-w-0 grid-cols-2 gap-2">
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="text-small text-tertiary">{t('editor.backToLabel')}</span>
                  <select
                    className={FIELD}
                    value={outcome.to[0] ?? ''}
                    onChange={(e) => update(at, { to: [e.target.value] })}
                  >
                    {previous.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.name || target.id}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="text-small text-tertiary">{t('editor.backLimitLabel')}</span>
                  <input
                    className={FIELD}
                    type="number"
                    min={1}
                    max={MAX_SEND_BACK_LIMIT}
                    placeholder={String(sendBackLimit)}
                    value={outcome.limit ?? ''}
                    onChange={(e) =>
                      update(at, { limit: e.target.value ? e.target.valueAsNumber : null })
                    }
                  />
                </label>
              </div>
            )}
            <Button
              type="button"
              variant="quiet"
              size="xs"
              className="self-end"
              disabled={step.outcomes.length <= 1}
              onClick={() => onChange(step.outcomes.filter((_, i) => i !== at))}
            >
              {t('editor.removeOutcome')}
            </Button>
          </div>
        )
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={step.outcomes.length >= MAX_OUTCOMES}
        onClick={() =>
          onChange([
            ...step.outcomes,
            {
              name: '',
              to: forward[0] ? [forward[0].id] : [],
              end: forward.length ? null : 'dropped',
              limit: null,
            },
          ])
        }
      >
        {t('editor.addOutcome')}
      </Button>
    </section>
  )
}
