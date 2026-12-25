import { useState } from 'react'
import { Cancel01Icon, PinIcon, SparklesIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { AgentId } from '@shared/thread'
import type { StepPick, WorkflowPlacement, WorkflowStep } from '@shared/workflow'
import { Glyph } from '@renderer/features/shell/glyph'
import {
  pickOf,
  stepOptionsNow,
  useStepOptions,
  valuesOf,
} from '@renderer/features/tasks/step-pick'
import { WorkflowTargetFields } from '@renderer/features/workflows/workflow-placement'
import { placementHostId } from '@renderer/lib/host-paths'
import { cn } from '@renderer/lib/utils'
import { picksOf, useAgentOptionsStore, type OptionValues } from '@renderer/stores/agent-options'
import { useOtherHosts } from '@renderer/stores/hosts'
import { AgentMenu } from './agent-menu'
import { applyMenuModelChoice } from './start-options'
import { StepSpeedNote } from './step-speed-note'
import { runsSteps } from './workflow-picks'

/** Who does one step of a run or of a workflow: picked as it comes to it, or chosen here. */
export function StepOverrideBar({
  step,
  stepTitle,
  hostId,
  placement,
  editTarget = true,
  currentPin,
  onChange,
  onClose,
}: {
  step: Pick<WorkflowStep, 'id' | 'host' | 'project' | 'hint'>
  stepTitle: string
  hostId: string | null
  placement?: WorkflowPlacement
  editTarget?: boolean
  currentPin: StepPick | null
  onChange: (pick: StepPick | null) => void
  onClose?: () => void
}) {
  const { t } = useTranslation(['session', 'tasks', 'common'])
  const otherHosts = useOtherHosts()
  const single = placement?.mode === 'single' ? placement : null
  const [choosing, setChoosing] = useState(false)
  const mode = currentPin || choosing ? 'fixed' : 'auto'
  const [target, setTarget] = useState({
    host: currentPin?.host ?? step.host ?? 'local',
    project: currentPin?.project ?? step.project ?? '',
  })
  const effectiveHostId = placementHostId(single?.host ?? target.host, hostId, otherHosts)
  const [chosenAgent, setAgentId] = useState<AgentId | null>(null)
  const agentId = chosenAgent ?? currentPin?.agentId ?? null
  const [editedValues, setValues] = useState<OptionValues | null>(null)
  const savedOptions = useStepOptions(effectiveHostId, currentPin?.agentId ?? null)
  const values = editedValues ?? (currentPin ? valuesOf(savedOptions, currentPin) : {})

  const showTarget = !single && editTarget && mode === 'fixed'

  const applyPin = (nextAgentId: AgentId | null, nextValues: OptionValues, nextTarget = target) => {
    if (!nextAgentId) {
      onChange(null)
      return
    }
    const nextHost = placementHostId(single?.host ?? nextTarget.host, hostId, otherHosts)
    const hostSpec =
      !single && editTarget ? nextTarget.host : single ? null : (currentPin?.host ?? null)
    const projectSpec =
      !single && editTarget ? nextTarget.project : single ? '' : (currentPin?.project ?? '')
    onChange({
      ...pickOf(stepOptionsNow(nextHost, nextAgentId), nextAgentId, nextValues),
      ...(hostSpec ? { host: hostSpec, project: projectSpec.trim() || null } : {}),
      ...(currentPin?.permissionMode !== undefined
        ? { permissionMode: currentPin.permissionMode }
        : {}),
    })
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-surface px-3 py-2.5 shadow-(--thread-card-shadow)">
      <div className="flex flex-wrap items-center gap-2 text-meta">
        <span className="font-medium text-primary">
          {t('newSession.workflow.stepStrategyLabel', { step: stepTitle })}
        </span>
        <div className="inline-flex rounded-lg bg-subtle p-0.5 shadow-[inset_0_0_0_0.5px_var(--border-subtle)]">
          <button
            type="button"
            onClick={() => {
              setChoosing(false)
              setAgentId(null)
              setValues(null)
              onChange(null)
            }}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md px-2 text-small transition-colors',
              mode === 'auto'
                ? 'bg-surface font-medium text-primary shadow-xs'
                : 'text-secondary hover:text-primary',
            )}
          >
            <Glyph icon={SparklesIcon} size={11} className="text-(--agent-violet)" />
            <span>{t('newSession.workflow.stepAutoOption')}</span>
          </button>
          <button
            type="button"
            onClick={() => setChoosing(true)}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md px-2 text-small transition-colors',
              mode === 'fixed'
                ? 'bg-surface font-medium text-primary shadow-xs'
                : 'text-secondary hover:text-primary',
            )}
          >
            <Glyph icon={PinIcon} size={11} />
            <span>{t('newSession.workflow.stepFixedOption')}</span>
          </button>
        </div>

        {onClose && (
          <button
            type="button"
            aria-label={t('common:actions.close')}
            onClick={onClose}
            className="ml-auto grid size-6 place-items-center rounded-md text-tertiary hover:bg-hover hover:text-primary"
          >
            <Glyph icon={Cancel01Icon} size={12} />
          </button>
        )}
      </div>

      {showTarget && (
        <div className="grid grid-cols-2 gap-2">
          <WorkflowTargetFields
            {...target}
            originHostId={hostId}
            remoteProjectOnly
            onChange={(host, project) => {
              const next = { host, project }
              setTarget(next)
              applyPin(agentId, values, next)
            }}
          />
        </div>
      )}

      {mode === 'auto' ? (
        <div className="flex items-center gap-1.5 text-small text-secondary">
          <Glyph icon={SparklesIcon} size={12} className="shrink-0 text-(--agent-violet)" />
          <span>
            {step.hint
              ? t('newSession.workflow.stepAutoWithHint', { hint: step.hint })
              : t('newSession.workflow.stepAutoNoHint')}
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-small">
          <span className="text-tertiary">{t('newSession.workflow.stepFixedAgentLabel')}</span>
          <span className="inline-flex items-center rounded-lg bg-subtle">
            <AgentMenu
              folderless
              emptyLabel={t('newSession.workflow.chooseFixedModel')}
              only={runsSteps}
              agentId={agentId}
              values={values}
              hostId={effectiveHostId}
              onChoose={(id, model) => {
                setAgentId(id)
                const seed =
                  id === agentId
                    ? values
                    : (picksOf(useAgentOptionsStore.getState(), effectiveHostId, id) ?? {})
                const entry = stepOptionsNow(effectiveHostId, id)
                const settled = applyMenuModelChoice(entry, id, seed, model)
                setValues(settled)
                applyPin(id, settled)
              }}
              onValues={(optionId, value) => {
                const next = { ...values, [optionId]: value }
                setValues(next)
                applyPin(agentId, next)
              }}
            />
          </span>
          <StepSpeedNote pick={currentPin} taskHostId={hostId} hostId={effectiveHostId} />
        </div>
      )}
    </div>
  )
}
