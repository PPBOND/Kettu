import { ArrowDown01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { isFullAccessMode } from '@shared/agents'
import {
  effectiveModeOf,
  isWorkflowPermissionMode,
  WORKFLOW_PERMISSION_MODES,
  type WorkflowPermissionMode,
} from '@shared/permission-modes'
import type { AgentId, ConfigOption } from '@shared/thread'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu'
import { MODE_GLYPH, modeLook } from '@renderer/features/session/composer/modes'
import { Glyph } from '@renderer/features/shell/glyph'
import { cn } from '@renderer/lib/utils'

/** A run's permission: one of the cross-harness levels, or what the run inherits. */
export type WorkflowPermissionChoice = WorkflowPermissionMode | 'inherit'

/**
 * The workflow permission picker, as a field beside the computer and project of a run, or of a
 * workflow's defaults with `workflowDefault`. `inheritFrom` names the mode a run that inherits
 * gets; without it the run takes each step agent's default. `saved` marks the workflow's default.
 */
export function WorkflowPermissionField({
  value,
  onChange,
  saved = null,
  inheritFrom,
  workflowDefault = false,
  disabled = false,
}: {
  value: WorkflowPermissionChoice
  onChange: (next: WorkflowPermissionChoice) => void
  saved?: WorkflowPermissionMode | null
  inheritFrom?: { agentId: AgentId; config: readonly ConfigOption[] } | null
  workflowDefault?: boolean
  disabled?: boolean
}) {
  const { t } = useTranslation('session')
  const effective = inheritFrom ? effectiveModeOf(inheritFrom.agentId, inheritFrom.config) : null
  const inheritedName = effective
    ? effective.planning
      ? t('workflow.permission.modes.ask.name')
      : (inheritFrom?.config
          .find((o) => o.id === effective.optionId)
          ?.choices?.find((c) => c.value === effective.value)?.name ?? effective.value)
    : null
  const inheritedLook = effective
    ? modeLook(effective.planning ? 'default' : effective.value)
    : 'asks'
  const inheritsFull = !!effective && !effective.planning && isFullAccessMode(effective.value)
  const full = value === 'full-access' || (value === 'inherit' && inheritsFull)
  const look = value === 'inherit' ? inheritedLook : modeLook(value)
  const shownInherit = workflowDefault
    ? t('workflow.permission.noDefault')
    : t('workflow.permission.inherit')
  const inheritHint = workflowDefault
    ? t('workflow.permission.noDefaultHint')
    : inheritedName
      ? t('workflow.permission.inheritHintNamed', { mode: inheritedName })
      : t('workflow.permission.inheritHintDefault')
  const label =
    value === 'inherit'
      ? inheritedName
        ? t('workflow.permission.inheritBadge', { mode: inheritedName })
        : shownInherit
      : t(`workflow.permission.modes.${value}.name`)

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-small text-tertiary">{t('workflow.permission.label')}</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              disabled={disabled}
              aria-label={`${t('workflow.permission.label')}: ${label}`}
              className={cn(
                'inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg bg-subtle px-2 text-left text-small outline-none transition-colors hover:bg-hover focus-visible:ring-[1.5px] focus-visible:ring-(--focus) disabled:opacity-50',
                full ? 'text-danger' : 'text-primary',
              )}
            />
          }
        >
          <Glyph
            icon={MODE_GLYPH[look]}
            size={13}
            className={cn('shrink-0', full ? 'text-danger' : 'text-tertiary')}
          />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <Glyph icon={ArrowDown01Icon} size={11} className="shrink-0 text-tertiary" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start" sideOffset={6} className="w-76">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t('workflow.permission.label')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={value}
              onValueChange={(next) => {
                const picked = String(next)
                if (picked === 'inherit' || isWorkflowPermissionMode(picked)) onChange(picked)
              }}
            >
              <DropdownMenuRadioItem value="inherit" closeOnClick className="py-1.5">
                <Glyph
                  icon={MODE_GLYPH[inheritedLook]}
                  size={14}
                  className="mt-0.5 shrink-0 self-start text-icon"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{shownInherit}</span>
                  <span className="truncate text-meta text-tertiary">{inheritHint}</span>
                </span>
              </DropdownMenuRadioItem>
              <DropdownMenuSeparator />
              {WORKFLOW_PERMISSION_MODES.map((level) => {
                const levelLook = modeLook(level)
                const danger = levelLook === 'full'
                return (
                  <DropdownMenuRadioItem key={level} value={level} closeOnClick className="py-1.5">
                    <Glyph
                      icon={MODE_GLYPH[levelLook]}
                      size={14}
                      className={cn(
                        'mt-0.5 shrink-0 self-start',
                        danger ? 'text-danger' : 'text-icon',
                      )}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={cn('truncate font-medium', danger && 'text-danger')}>
                          {t(`workflow.permission.modes.${level}.name`)}
                        </span>
                        {saved === level && (
                          <span className="shrink-0 rounded-full bg-subtle px-1.5 text-caption text-secondary">
                            {t('workflow.permission.saved')}
                          </span>
                        )}
                      </span>
                      <span className="truncate text-meta text-tertiary">
                        {t(`workflow.permission.modes.${level}.description`)}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
