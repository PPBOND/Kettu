import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowLeft02Icon,
  ArrowUp01Icon,
  CheckmarkCircle02Icon,
  CodeIcon,
  ComputerIcon,
  Copy01Icon,
  Delete02Icon,
  FlowIcon,
  MinusSignIcon,
  PinIcon,
  PlayIcon,
  Shield01Icon,
  SparklesIcon,
  Tick02Icon,
  UserIcon,
} from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { useDefaultLayout } from 'react-resizable-panels'
import type { WorkflowPermissionMode } from '@shared/permission-modes'
import {
  MAX_WORKFLOW_STEPS,
  DEFAULT_WORKFLOW_PLACEMENT,
  isLocalHostAlias,
  workflowStartIds,
  type HandIn,
  type StepPick,
  type WireWorkflowEntry,
  type WorkflowProblem,
} from '@shared/workflow'
import { startNewSession } from '@renderer/app/actions'
import { canShow } from '@renderer/app/history'
import { SegmentedControl } from '@renderer/components/affect/segmented-control'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@renderer/components/ui/dialog'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@renderer/components/ui/resizable'
import { Switch } from '@renderer/components/ui/switch'
import { toast } from '@renderer/components/ui/toast'
import { chooseWorkflowSelection } from '@renderer/features/session/new-session/workflow-choice'
import { StepOverrideBar } from '@renderer/features/session/new-session/workflow-launch-card'
import { Glyph } from '@renderer/features/shell/glyph'
import { useNarrowWindow } from '@renderer/features/shell/narrow'
import { SHEET, SHEET_PANEL } from '@renderer/features/shell/sheet'
import { NoDrag, TopBar } from '@renderer/features/shell/top-bar'
import {
  headOf,
  intoJoin,
  layoutFlow,
  pathOf,
  type FlowMetrics,
} from '@renderer/features/tasks/flow-layout'
import { errorMessage, hostAt } from '@renderer/lib/host'
import { hostOfPath } from '@renderer/lib/host-paths'
import { layoutStorage } from '@renderer/lib/storage'
import { cn } from '@renderer/lib/utils'
import { agentName, agentsOn, usableAgents, useAgentsStore } from '@renderer/stores/agents'
import { useHostDefaultAgent } from '@renderer/stores/host-scope'
import { useLocalHostLabel, useOtherHosts } from '@renderer/stores/hosts'
import { activeProjects, useProjectsStore } from '@renderer/stores/projects'
import { goBack, openNewSession, openWorkflowEditor } from '@renderer/stores/view'
import { useWorkflowsStore } from '@renderer/stores/workflows'
import {
  appendEditorStep,
  canMoveEditorStep,
  defaultDraft,
  done,
  parallelHandoff,
  parallelNeedsJoin,
  parseYamlToDraft,
  patchEditorStep,
  removeEditorStep,
  serializeDraftToYaml,
  workflowForCanvas,
  type EditorDraft,
  type EditorStep,
} from './workflow-editor-model'
import { WorkflowOutcomes } from './workflow-outcomes'
import { WorkflowPermissionField } from './workflow-permission'
import { WorkflowPlacementFields, WorkflowTargetFields } from './workflow-placement'

const EDITOR_FLOW: FlowMetrics = {
  nodeW: 242,
  nodeH: 138,
  endSize: 26,
  colGap: 22,
  rowGap: 44,
  laneStart: 22,
  laneGap: 18,
  labelRoom: 14,
  slot: 8,
  inset: 16,
  bend: 14,
  pad: 16,
}

/**
 * Hybrid dual-mode workflow editor (Plan A dual SHEET):
 * - Left SHEET: visual top-down flowchart editor <-> live synced `format: 1` YAML editor,
 *   plus bottom AI rewrite bar and one-click Save & Approve (`workflows.save`).
 * - Right SHEET: structured step property form including Auto model selection `hint` and
 *   Phase 2 cross-host `host`/`project` declarations.
 */
export default function WorkflowEditorPage({
  workflowId,
  hostId,
}: {
  workflowId: string | null
  hostId: string | null
}) {
  const { t } = useTranslation(['tasks', 'common'])
  const narrow = useNarrowWindow()
  const otherHosts = useOtherHosts()
  const localHostLabel = useLocalHostLabel(t('pin.thisComputer'))
  const projects = useProjectsStore((s) => s.projects)
  const { defaultAgent } = useHostDefaultAgent(hostId)

  const [viewMode, setViewMode] = useState<'visual' | 'yaml'>('visual')
  const [draft, setDraft] = useState<EditorDraft>(() => defaultDraft())
  const [yamlText, setYamlText] = useState<string>(() => serializeDraftToYaml(defaultDraft()))
  const [yamlError, setYamlError] = useState<string | null>(null)
  const [serverProblems, setServerProblems] = useState<WorkflowProblem[]>([])
  const [entry, setEntry] = useState<WireWorkflowEntry | null>(null)
  const [pins, showPins] = useState<Record<string, StepPick>>({})
  const latestPins = useRef<Record<string, StepPick>>({})
  const setPins = useCallback(
    (
      change:
        | Record<string, StepPick>
        | ((current: Record<string, StepPick>) => Record<string, StepPick>),
    ) => {
      const next = typeof change === 'function' ? change(latestPins.current) : change
      latestPins.current = next
      showPins(next)
    },
    [],
  )
  // The permission mode the workflow's tasks start with; null leaves them to inherit.
  const [permission, showPermission] = useState<WorkflowPermissionMode | null>(null)
  const latestPermission = useRef<WorkflowPermissionMode | null>(null)
  const setPermission = useCallback((next: WorkflowPermissionMode | null) => {
    latestPermission.current = next
    showPermission(next)
  }, [])
  const [selectedStepId, setSelectedStepId] = useState<string>('plan')
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [dirty, setDirty] = useState(workflowId === null)
  const [saving, setSaving] = useState(false)
  const loadKey = workflowId ? `${hostId ?? ''}:${workflowId}` : null
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<{ key: string; message: string } | null>(null)
  const [reloads, setReloads] = useState(0)
  const loading = loadKey !== null && loadedKey !== loadKey
  // Until a saved workflow is read, saving would write the starting template over it.
  const unread = loading || (loadError !== null && loadError.key === loadKey)
  const [aiPrompt, setAiPrompt] = useState('')

  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: 'kettu-workflow-editor',
    storage: layoutStorage,
  })

  useEffect(() => {
    if (!workflowId || !loadKey) return
    let active = true
    hostAt(hostId, 'workflows.read', { workflowId })
      .then((res) => {
        if (!active) return
        setLoadError(null)
        setEntry(res.entry)
        setPins(res.entry.pins)
        setPermission(res.entry.permission ?? null)
        setServerProblems(res.entry.problems)
        if (res.text) {
          setYamlText(res.text)
          const parsed = parseYamlToDraft(res.text)
          if (parsed.draft) {
            setDraft(parsed.draft)
            setSelectedStepId(workflowStartIds(parsed.draft)[0] ?? '')
          }
          setYamlError(parsed.error)
        }
        setDirty(false)
      })
      .catch((error: unknown) => {
        if (active) setLoadError({ key: loadKey, message: errorMessage(error) })
      })
      .finally(() => {
        if (active) setLoadedKey(loadKey)
      })
    return () => {
      active = false
    }
  }, [workflowId, hostId, loadKey, reloads, setPins, setPermission])

  const reload = () => {
    setLoadError(null)
    setLoadedKey(null)
    setReloads((n) => n + 1)
  }

  const selectedStep = useMemo(
    () => draft.steps.find((s) => s.id === selectedStepId) ?? draft.steps[0] ?? null,
    [draft.steps, selectedStepId],
  )
  const startIds = workflowStartIds(draft)
  const selectedHandoff = selectedStep ? parallelHandoff(draft, selectedStep.id) : undefined
  const parallelCost = parallelNeedsJoin(selectedHandoff) ? 2 : 1
  const canvas = useMemo(() => layoutFlow(workflowForCanvas(draft), EDITOR_FLOW), [draft])
  const findRemoteHost = (reference: string) =>
    otherHosts.find(
      (host) => host.id === reference || host.name.toLowerCase() === reference.trim().toLowerCase(),
    )
  const placement = draft.placement ?? DEFAULT_WORKFLOW_PLACEMENT

  const localErrors = useMemo(() => {
    const errs: string[] = []
    if (!draft.name.trim()) errs.push('name required')
    const seen = new Set<string>()
    for (const s of draft.steps) {
      if (!s.id.trim()) errs.push('step id required')
      else if (seen.has(s.id)) errs.push(`duplicate step id: ${s.id}`)
      seen.add(s.id)
      if (!s.name.trim()) errs.push(`step ${s.id} missing name`)
    }
    if (yamlError) errs.push(yamlError)
    return errs
  }, [draft, yamlError])

  const totalErrors = localErrors.length + serverProblems.length
  const isPlugin = entry?.origin?.kind === 'plugin'

  const selectStep = (id: string) => {
    setSelectedStepId(id)
    if (narrow) setInspectorOpen(true)
  }

  const commitDraft = (updater: (prev: EditorDraft) => EditorDraft) => {
    setDraft((prev) => {
      const next = updater(prev)
      setYamlText(serializeDraftToYaml(next))
      setYamlError(null)
      setServerProblems([])
      setDirty(true)
      return next
    })
  }

  const updateSelectedStep = (patch: Partial<EditorStep>) => {
    if (!selectedStep) return
    const targetId = selectedStep.id
    commitDraft((prev) => patchEditorStep(prev, targetId, patch))
    if (patch.id !== undefined && patch.id !== targetId) {
      const nextId = patch.id
      setSelectedStepId(nextId)
      setPins((current) => {
        const pick = current[targetId]
        if (!pick) return current
        const next = { ...current, [nextId]: pick }
        delete next[targetId]
        return next
      })
    }
  }

  const onYamlEdit = (nextText: string) => {
    setYamlText(nextText)
    setDirty(true)
    setServerProblems([])
    const parsed = parseYamlToDraft(nextText)
    setYamlError(parsed.error)
    if (parsed.draft) {
      setDraft(parsed.draft)
      if (!parsed.draft.steps.some((s) => s.id === selectedStepId)) {
        setSelectedStepId(workflowStartIds(parsed.draft)[0] ?? '')
      }
    }
  }

  const moveStep = (stepId: string, dir: -1 | 1) => {
    commitDraft((prev) => {
      if (!canMoveEditorStep(prev.steps, stepId, dir)) return prev
      const idx = prev.steps.findIndex((s) => s.id === stepId)
      const nextIdx = idx + dir
      const copy = [...prev.steps]
      const [item] = copy.splice(idx, 1)
      copy.splice(nextIdx, 0, item!)
      return { ...prev, steps: copy }
    })
  }

  const removeStep = (stepId: string) => {
    if (draft.steps.length <= 1) {
      toast(t('editor.minStepsToast'), undefined, { tone: 'warning' })
      return
    }
    if (selectedStepId === stepId)
      setSelectedStepId(draft.steps.find((step) => step.id !== stepId)?.id ?? '')
    commitDraft((prev) => removeEditorStep(prev, stepId))
    setPins((prev) => {
      if (!Object.hasOwn(prev, stepId)) return prev
      const next = { ...prev }
      delete next[stepId]
      return next
    })
  }

  const addStep = (by: 'agent' | 'you', parallelTo?: string) => {
    if (draft.steps.length + (parallelTo ? parallelCost : 1) > MAX_WORKFLOW_STEPS) return
    let n = draft.steps.length + 1
    const prefix = by === 'you' ? 'decision' : 'step'
    while (draft.steps.some((step) => step.id === `${prefix}-${n}`)) n += 1
    const id = `${prefix}-${n}`
    const newStep: EditorStep = {
      id,
      name: by === 'you' ? t('editor.addHuman') : `${t('editor.addStep')} ${n}`,
      prompt:
        by === 'you'
          ? 'Review upstream outputs and decide whether to ship or send back.'
          : 'Complete this stage and report the verified result.',
      by,
      handIn: by === 'you' ? 'outcome' : 'note',
      youReview: false,
      hint: by === 'you' ? '' : t('editor.hintPresetBalanced'),
      reviewOf: [],
      host: '',
      project: '',
      outcomes:
        by === 'you' ? [done(), { name: 'Stop', end: 'dropped', to: [], limit: null }] : [done()],
    }
    commitDraft((prev) =>
      appendEditorStep(prev, newStep, parallelTo, {
        name: t('editor.joinStep'),
        prompt: t('editor.joinPrompt'),
      }),
    )
    setSelectedStepId(id)
  }

  const saveAndApprove = async (): Promise<WireWorkflowEntry | null> => {
    if (unread) return null
    if (yamlError) {
      toast(yamlError, undefined, { tone: 'warning' })
      return null
    }
    setSaving(true)
    try {
      const targetId = isPlugin ? undefined : (entry?.id ?? workflowId ?? undefined)
      const requestedPins = latestPins.current
      const requestedPermission = latestPermission.current
      const res = await hostAt(hostId, 'workflows.save', {
        ...(targetId ? { workflowId: targetId } : {}),
        text: yamlText,
        approve: true,
        pins: requestedPins,
        permission: requestedPermission,
      })
      setEntry(res.entry)
      setServerProblems(res.problems)
      if (res.problems.length > 0) {
        toast(res.problems[0]!.message, undefined, { tone: 'warning' })
        return null
      }
      const failedPin = draft.steps.find((step) => {
        const requested = requestedPins[step.id]
        if (step.by !== 'agent' || !requested) return false
        const saved = res.entry.pins[step.id]
        return (
          !saved ||
          saved.agentId !== requested.agentId ||
          saved.model !== requested.model ||
          saved.effort !== requested.effort ||
          saved.speed?.id !== requested.speed?.id ||
          saved.speed?.value !== requested.speed?.value
        )
      })
      if (failedPin) {
        toast(t('editor.pinSaveFailed', { step: failedPin.name }), undefined, { tone: 'warning' })
        return null
      }
      // An older host drops a permission it does not know, which the user must hear.
      if ((res.entry.permission ?? null) !== requestedPermission) {
        toast(t('editor.permissionSaveFailed'), undefined, { tone: 'warning' })
        return null
      }
      if (latestPins.current !== requestedPins) {
        toast(t('editor.pinsChangedWhileSaving'), undefined, { tone: 'info' })
        return null
      }
      if (latestPermission.current !== requestedPermission) {
        toast(t('editor.permissionChangedWhileSaving'), undefined, { tone: 'info' })
        return null
      }
      setPins(res.entry.pins)
      setDirty(false)
      await useWorkflowsStore.getState().load(hostId)
      toast(t('editor.savedToast', { name: res.entry.name }), undefined, { tone: 'success' })
      if (!targetId || targetId !== res.entry.id) {
        openWorkflowEditor(res.entry.id, hostId)
      }
      return res.entry
    } catch (error) {
      toast(errorMessage(error), undefined, { tone: 'warning' })
      return null
    } finally {
      setSaving(false)
    }
  }

  const runNow = async () => {
    let target = entry
    if (dirty || !target || target.approval !== 'approved') {
      target = await saveAndApprove()
    }
    if (!target) return
    const project =
      activeProjects(projects).find((p) => !p.missing && hostOfPath(p.path) === hostId) ?? null
    if (project) {
      chooseWorkflowSelection(project.path, { kind: 'library', workflowId: target.id })
    }
    openNewSession(project?.path ?? null, null)
  }

  const runAiRewrite = (instruction: string) => {
    const text = instruction.trim()
    if (!text) return
    const project = activeProjects(projects).find((p) => !p.missing) ?? null
    const agentsState = agentsOn(useAgentsStore.getState(), hostId)
    const available = usableAgents(agentsState.order, agentsState.byId).filter((a) => !a.disabled)
    const pickedAgent =
      (defaultAgent && available.find((a) => a.id === defaultAgent)?.id) ?? available[0]?.id ?? null
    if (!pickedAgent) {
      toast('No active agent available for AI rewrite', undefined, { tone: 'warning' })
      return
    }
    const prompt = t('editor.aiRewritePrompt', { instruction: text, yaml: yamlText })
    setAiPrompt('')
    void startNewSession(
      pickedAgent,
      project?.path ?? null,
      [{ type: 'text', text: prompt }],
      null,
      null,
      null,
      null,
      hostId,
    )
  }

  const copyYaml = () => {
    void navigator.clipboard.writeText(yamlText).then(() => {
      toast(t('editor.copiedYaml'), undefined, { tone: 'success' })
    })
  }

  const permissionField = (
    <WorkflowPermissionField
      workflowDefault
      value={permission ?? 'inherit'}
      onChange={(next) => {
        setPermission(next === 'inherit' ? null : next)
        setDirty(true)
      }}
    />
  )

  const leftSheet = (
    <div className={cn(SHEET, 'flex h-full min-h-0 flex-1 flex-col')}>
      <TopBar>
        <NoDrag className="flex min-w-0 items-center gap-2">
          <Button variant="quiet" size="icon-sm" onClick={() => goBack(canShow)}>
            <Glyph icon={ArrowLeft02Icon} size={15} />
          </Button>
          <Glyph icon={FlowIcon} size={15} className="shrink-0 text-(--control-on)" />
          <input
            type="text"
            value={unread ? '' : draft.name}
            disabled={unread}
            placeholder={t('editor.namePlaceholder')}
            onChange={(e) => commitDraft((prev) => ({ ...prev, name: e.target.value }))}
            className="h-7 w-56 min-w-32 rounded-md bg-transparent px-1.5 text-label font-medium text-primary outline-none hover:bg-hover focus:bg-surface focus:ring-[1.5px] focus:ring-(--focus)"
          />
          {unread ? null : totalErrors > 0 ? (
            <span className="shrink-0 rounded-full bg-(--danger-tint) px-2 py-0.5 text-small font-medium text-danger">
              {t('editor.errorCount', { count: totalErrors })}
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-(--success-tint) px-2 py-0.5 text-small font-medium text-success">
              <Glyph icon={Tick02Icon} size={11} />
              {t('editor.valid')}
            </span>
          )}
        </NoDrag>
        <span className="flex-1" />
        <NoDrag className="flex shrink-0 items-center gap-1.5">
          <SegmentedControl<'visual' | 'yaml'>
            aria-label={t('editor.modeVisual')}
            variant="tray"
            size="sm"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'visual', label: t('editor.modeVisual') },
              { value: 'yaml', label: t('editor.modeYaml') },
            ]}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={saving || unread || !!yamlError}
            onClick={() => void saveAndApprove()}
          >
            <Glyph icon={Shield01Icon} size={12} />
            <span>
              {saving
                ? t('editor.saving')
                : dirty || entry?.approval !== 'approved'
                  ? t('editor.saveApprove')
                  : t('editor.savedApproved')}
            </span>
          </Button>
          <Button
            size="sm"
            disabled={saving || unread || totalErrors > 0}
            onClick={() => void runNow()}
          >
            <Glyph icon={PlayIcon} size={12} />
            <span>{t('editor.runNow')}</span>
          </Button>
        </NoDrag>
      </TopBar>

      {/* Meta strip; none until the workflow is read, as the template shown is not it. */}
      {!unread && (
        <div className="flex flex-wrap items-center gap-2.5 border-b border-(--border-subtle) bg-app px-4 py-1.5 text-meta">
          <input
            type="text"
            value={draft.description}
            placeholder={t('editor.descPlaceholder')}
            onChange={(e) => commitDraft((prev) => ({ ...prev, description: e.target.value }))}
            className="min-w-44 flex-1 rounded-md bg-transparent px-1.5 py-0.5 text-meta text-secondary outline-none hover:bg-hover focus:bg-surface focus:text-primary"
          />
          {entry?.hash && (
            <span className="shrink-0 font-mono text-[10.5px] text-tertiary">
              sha256:{entry.hash.slice(0, 8)}
            </span>
          )}
          <span className="shrink-0 text-small text-tertiary">{t('editor.globalLimit')}</span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-subtle px-1 py-0.5">
            <button
              type="button"
              onClick={() =>
                commitDraft((prev) => ({
                  ...prev,
                  sendBackLimit: Math.max(1, prev.sendBackLimit - 1),
                }))
              }
              className="grid size-5 place-items-center rounded hover:bg-hover"
            >
              <Glyph icon={MinusSignIcon} size={11} />
            </button>
            <span className="px-1 text-small font-medium tabular-nums">{draft.sendBackLimit}</span>
            <button
              type="button"
              onClick={() =>
                commitDraft((prev) => ({
                  ...prev,
                  sendBackLimit: Math.min(20, prev.sendBackLimit + 1),
                }))
              }
              className="grid size-5 place-items-center rounded hover:bg-hover"
            >
              <Glyph icon={Add01Icon} size={11} />
            </button>
          </span>
        </div>
      )}

      {/* Where it runs and with what access: the placement lives in the file, the permission
          mode only in the library, so the YAML view keeps the permission field alone. */}
      {!unread && (
        <div className="border-b border-(--border-subtle) px-4 py-2">
          {viewMode === 'visual' ? (
            <WorkflowPlacementFields
              value={placement}
              originHostId={hostId}
              onChange={(next) => commitDraft((prev) => ({ ...prev, placement: next }))}
            >
              {permissionField}
            </WorkflowPlacementFields>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
              {permissionField}
            </div>
          )}
        </div>
      )}

      {isPlugin && (
        <div className="border-b border-(--border-subtle) bg-(--warning-tint) px-4 py-1.5 text-small text-warning">
          {t('editor.readOnlyPlugin')}
        </div>
      )}

      {/* Visual canvas or live YAML source */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-meta text-tertiary">
          {t('editor.loading')}
        </div>
      ) : unread ? (
        <div
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
        >
          <p className="max-w-md text-meta text-secondary">
            {t('editor.loadFailed', { error: loadError?.message ?? '' })}
          </p>
          <Button size="sm" variant="outline" onClick={reload}>
            {t('common:actions.retry')}
          </Button>
        </div>
      ) : viewMode === 'visual' ? (
        <div className="min-h-0 flex-1 overflow-auto bg-(--thread-card) px-4 py-4">
          <div
            className="relative mx-auto"
            style={{ width: canvas.width, height: canvas.height }}
            data-workflow-canvas=""
          >
            <svg
              width={canvas.width}
              height={canvas.height}
              className="absolute inset-0"
              aria-hidden
            >
              {canvas.edges.map((edge, index) => {
                const { points, dot } = edge.join
                  ? intoJoin(edge.points)
                  : { points: edge.points, dot: null }
                return (
                  <g key={`${edge.id}:${index}`} data-workflow-edge="">
                    <path
                      d={pathOf(points, 8)}
                      fill="none"
                      stroke="var(--thread-line-strong)"
                      strokeWidth={1.5}
                      strokeDasharray={edge.back ? '4 4' : undefined}
                    />
                    {!edge.join && (
                      <path
                        d={headOf(points)}
                        fill="none"
                        stroke="var(--thread-line-strong)"
                        strokeWidth={1.5}
                      />
                    )}
                    {dot && (
                      <circle cx={dot[0]} cy={dot[1]} r={3.5} fill="var(--thread-line-strong)" />
                    )}
                  </g>
                )
              })}
            </svg>
            {canvas.edges.map(
              (edge, index) =>
                edge.outcomes.length > 0 && (
                  <span
                    key={`${edge.id}:${index}`}
                    className="pointer-events-none absolute max-w-36 truncate rounded bg-app px-1 text-caption text-secondary"
                    style={{
                      left: edge.label[0],
                      top: edge.label[1],
                      transform: `translate(${edge.align === 'center' ? '-50%' : edge.align === 'end' ? '-100%' : '0'}, -50%)`,
                    }}
                  >
                    {edge.outcomes.join(t('or'))}
                  </span>
                ),
            )}
            {canvas.ends.map((end) => (
              <span
                key={end.end}
                className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-surface px-2 py-1 text-small text-secondary shadow-(--thread-card-shadow)"
                style={{ left: end.x, top: end.y }}
              >
                {t(`flow.end.${end.end}`)}
              </span>
            ))}
            {canvas.nodes.map((node) => {
              const index = draft.steps.findIndex((step) => step.id === node.id)
              const step = draft.steps[index]!
              const selected = selectedStep?.id === step.id
              const pin = pins[step.id]
              const remoteHost =
                placement.mode === 'single' || isLocalHostAlias(step.host)
                  ? null
                  : (findRemoteHost(step.host)?.name ?? step.host)
              const handLabel =
                step.handIn === 'document'
                  ? 'document'
                  : step.handIn === 'outcome'
                    ? 'outcome'
                    : 'note'
              return (
                <div
                  key={node.id}
                  className="absolute"
                  data-workflow-node={node.id}
                  data-workflow-start={startIds.includes(node.id) || undefined}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: EDITOR_FLOW.nodeW,
                    height: node.length,
                  }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => selectStep(step.id)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        selectStep(step.id)
                      }
                    }}
                    className={cn(
                      'flex h-full min-w-0 cursor-pointer flex-col gap-1.5 overflow-hidden rounded-xl bg-surface px-3 py-2.5 text-left shadow-(--thread-card-shadow) transition-shadow hover:shadow-(--thread-float-shadow)',
                      selected &&
                        'ring-[1.5px] ring-(--control-on) shadow-[0_0_0_3.5px_var(--control-on-tint)]',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-subtle px-1.5 text-[10.5px] font-semibold text-secondary tabular-nums">
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-ui font-medium text-primary">
                        {step.name || step.id}
                      </span>
                      {step.youReview && step.by !== 'you' && (
                        <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--attention)_11%,transparent)] px-1.5 py-0.5 text-[10px] font-medium text-(--attention)">
                          you_review
                        </span>
                      )}
                      {step.by === 'you' && (
                        <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--attention)_11%,transparent)] px-1.5 py-0.5 text-[10px] font-medium text-(--attention)">
                          by: you
                        </span>
                      )}
                      <span className="shrink-0 rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
                        {handLabel}
                      </span>
                      {selected && (
                        <span
                          className="inline-flex shrink-0 items-center gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            title={t('editor.moveUp')}
                            disabled={!canMoveEditorStep(draft.steps, step.id, -1)}
                            onClick={() => moveStep(step.id, -1)}
                            className="grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
                          >
                            <Glyph icon={ArrowUp01Icon} size={12} />
                          </button>
                          <button
                            type="button"
                            title={t('editor.moveDown')}
                            disabled={!canMoveEditorStep(draft.steps, step.id, 1)}
                            onClick={() => moveStep(step.id, 1)}
                            className="grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
                          >
                            <Glyph icon={ArrowDown01Icon} size={12} />
                          </button>
                          <button
                            type="button"
                            title={t('editor.removeStep')}
                            onClick={() => removeStep(step.id)}
                            className="grid size-5 place-items-center rounded text-danger hover:bg-(--danger-tint)"
                          >
                            <Glyph icon={Delete02Icon} size={12} />
                          </button>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-7 text-small">
                      {startIds.length > 1 && startIds.includes(step.id) && (
                        <span className="rounded bg-(--control-on-tint) px-1.5 py-0.5 text-(--control-on)">
                          {t('editor.entryStep')}
                        </span>
                      )}
                      {step.by === 'you' ? (
                        <span className="inline-flex items-center gap-1 text-(--attention)">
                          <Glyph icon={UserIcon} size={11} />
                          <span>{t('flow.you')}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-(--agent-violet)">
                          <Glyph icon={pin ? PinIcon : SparklesIcon} size={11} />
                          <span>
                            {pin
                              ? [pin.model ?? agentName(pin.agentId, hostId), pin.effort]
                                  .filter(Boolean)
                                  .join(' · ')
                              : t('editor.modelAutoPill')}
                          </span>
                        </span>
                      )}
                      {remoteHost ? (
                        <span className="inline-flex items-center gap-1 rounded bg-(--control-on-tint) px-1.5 py-0.5 text-[10.5px] font-medium text-(--control-on)">
                          <Glyph icon={ComputerIcon} size={10} />
                          <span>
                            {remoteHost}
                            {step.project ? ` · ${step.project}` : ''}
                          </span>
                        </span>
                      ) : placement.mode === 'distributed' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-subtle px-1.5 py-0.5 text-[10.5px] text-tertiary">
                          {localHostLabel}
                        </span>
                      ) : null}
                      {step.reviewOf.length > 0 && (
                        <span className="rounded bg-[color-mix(in_srgb,var(--agent-violet)_11%,transparent)] px-1.5 py-0.5 text-[10px] text-(--agent-violet)">
                          review_of: {step.reviewOf.join(', ')}
                        </span>
                      )}
                    </div>

                    <p className="truncate pl-7 text-small text-tertiary">{step.prompt}</p>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={draft.steps.length >= MAX_WORKFLOW_STEPS}
              onClick={() => addStep('agent')}
            >
              <Glyph icon={Add01Icon} size={12} />
              <span>{t('editor.addStep')}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={draft.steps.length >= MAX_WORKFLOW_STEPS}
              onClick={() => addStep('you')}
            >
              <Glyph icon={UserIcon} size={12} />
              <span>{t('editor.addHuman')}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                !selectedStep ||
                !selectedHandoff ||
                draft.steps.length + parallelCost > MAX_WORKFLOW_STEPS
              }
              title={t('editor.addParallelHint')}
              onClick={() => selectedStep && addStep('agent', selectedStep.id)}
            >
              <Glyph icon={Add01Icon} size={12} />
              <span>{t('editor.addParallel')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col bg-(--bg-code,var(--bg-subtle))">
          <div className="flex items-center justify-between border-b border-(--border-subtle) bg-subtle px-4 py-2 text-small text-secondary">
            <span className="inline-flex items-center gap-1.5">
              <Glyph icon={CodeIcon} size={13} />
              <span>{t('editor.yamlSyncHint')}</span>
            </span>
            <Button size="xs" variant="outline" onClick={copyYaml}>
              <Glyph icon={Copy01Icon} size={12} />
              <span>{t('editor.copyYaml')}</span>
            </Button>
          </div>
          <textarea
            value={yamlText}
            spellCheck={false}
            onChange={(e) => onYamlEdit(e.target.value)}
            className="min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-code leading-relaxed text-primary outline-none"
          />
          {(yamlError || serverProblems.length > 0) && (
            <div className="border-t border-(--border-subtle) bg-(--danger-tint) px-4 py-2 text-small text-danger">
              {yamlError ?? serverProblems.map((p) => `${p.at} ${p.message}`.trim()).join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Bottom AI natural-language rewrite bar */}
      {!unread && (
        <div className="flex flex-col gap-2 border-t border-(--border-subtle) bg-app px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5 text-small text-tertiary">
            <span className="inline-flex items-center gap-1">
              <Glyph icon={SparklesIcon} size={12} className="text-(--agent-violet)" />
              <span>{t('editor.aiBarLabel')}</span>
            </span>
            <button
              type="button"
              onClick={() => runAiRewrite(t('editor.aiPresetReview'))}
              className="rounded-full bg-subtle px-2.5 py-0.5 text-secondary transition-colors hover:bg-[color-mix(in_srgb,var(--agent-violet)_12%,transparent)] hover:text-(--agent-violet)"
            >
              {t('editor.aiPresetReview')}
            </button>
            <button
              type="button"
              onClick={() => runAiRewrite(t('editor.aiPresetCross'))}
              className="rounded-full bg-subtle px-2.5 py-0.5 text-secondary transition-colors hover:bg-[color-mix(in_srgb,var(--agent-violet)_12%,transparent)] hover:text-(--agent-violet)"
            >
              {t('editor.aiPresetCross')}
            </button>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-surface px-2.5 py-1.5 shadow-(--thread-card-shadow)">
            <Glyph icon={SparklesIcon} size={14} className="shrink-0 text-(--agent-violet)" />
            <input
              type="text"
              value={aiPrompt}
              placeholder={t('editor.aiPlaceholder')}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter' && aiPrompt.trim()) {
                  e.preventDefault()
                  runAiRewrite(aiPrompt)
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-meta text-primary outline-none placeholder:text-tertiary"
            />
            <Button size="xs" disabled={!aiPrompt.trim()} onClick={() => runAiRewrite(aiPrompt)}>
              {t('editor.aiSend')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )

  const otherSteps = selectedStep ? draft.steps.filter((s) => s.id !== selectedStep.id) : []

  const rightSheet =
    selectedStep && !unread ? (
      <aside className={cn(SHEET, 'flex h-full min-h-0 flex-col bg-app')}>
        <header className="kp-head flex h-(--top-bar) shrink-0 items-center justify-between gap-2 border-b border-(--border-subtle) px-3.5 app-region-drag">
          <NoDrag className="min-w-0 truncate text-ui font-semibold text-primary">
            {t('editor.propsTitle', { step: selectedStep.name || selectedStep.id })}
          </NoDrag>
          <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-small text-secondary">
            {selectedStep.by === 'you' ? 'by: you' : 'agent'}
          </span>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3.5">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-small font-medium text-tertiary">{t('editor.stepName')}</span>
              <input
                type="text"
                value={selectedStep.name}
                onChange={(e) => updateSelectedStep({ name: e.target.value })}
                className="h-8 rounded-lg bg-surface px-2.5 text-meta text-primary shadow-(--thread-card-shadow) outline-none focus:ring-[1.5px] focus:ring-(--focus)"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-small font-medium text-tertiary">{t('editor.stepId')}</span>
              <input
                type="text"
                value={selectedStep.id}
                onChange={(e) => updateSelectedStep({ id: e.target.value })}
                className="h-8 rounded-lg bg-surface px-2.5 font-mono text-small text-primary shadow-(--thread-card-shadow) outline-none focus:ring-[1.5px] focus:ring-(--focus)"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-small font-medium text-tertiary">{t('editor.handIn')}</span>
            <select
              value={selectedStep.handIn}
              disabled={selectedStep.by === 'you'}
              onChange={(e) => updateSelectedStep({ handIn: e.target.value as HandIn })}
              className="h-8 rounded-lg bg-surface px-2 text-meta text-primary shadow-(--thread-card-shadow) outline-none focus:ring-[1.5px] focus:ring-(--focus)"
            >
              <option value="document">{t('editor.handInDocument')}</option>
              <option value="note">{t('editor.handInNote')}</option>
              <option value="outcome">{t('editor.handInOutcome')}</option>
            </select>
          </label>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-2">
            <div>
              <div className="text-meta font-medium text-primary">{t('editor.byYouToggle')}</div>
              <div className="text-small text-tertiary">{t('editor.byYouDesc')}</div>
            </div>
            <Switch
              size="sm"
              checked={selectedStep.by === 'you'}
              onCheckedChange={(checked) =>
                updateSelectedStep(
                  checked
                    ? {
                        by: 'you',
                        handIn: 'outcome',
                        ...(selectedStep.outcomes.length === 1
                          ? {
                              outcomes: [
                                ...selectedStep.outcomes,
                                {
                                  name: selectedStep.outcomes[0]?.name === 'Stop' ? 'End' : 'Stop',
                                  end: 'dropped',
                                  limit: null,
                                  to: [],
                                },
                              ],
                            }
                          : {}),
                      }
                    : { by: 'agent' },
                )
              }
            />
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-small font-medium text-tertiary">{t('editor.promptLabel')}</span>
            <textarea
              rows={4}
              value={selectedStep.prompt}
              onChange={(e) => updateSelectedStep({ prompt: e.target.value })}
              className="resize-y rounded-lg bg-surface p-2.5 text-meta leading-relaxed text-primary shadow-(--thread-card-shadow) outline-none focus:ring-[1.5px] focus:ring-(--focus)"
            />
          </label>

          {selectedStep.by !== 'you' && (
            <div className="flex flex-col gap-2 rounded-xl bg-surface p-3 shadow-(--thread-card-shadow)">
              <StepOverrideBar
                key={JSON.stringify([
                  selectedStep.id,
                  selectedStep.host,
                  placement.mode === 'single' ? placement.host : null,
                ])}
                step={{
                  id: selectedStep.id,
                  host: selectedStep.host || undefined,
                  project: selectedStep.project || undefined,
                  hint: selectedStep.hint || null,
                }}
                stepTitle={selectedStep.name || selectedStep.id}
                hostId={hostId}
                placement={placement}
                editTarget={false}
                currentPin={pins[selectedStep.id] ?? null}
                onChange={(pick) => {
                  setPins((current) => {
                    const next = { ...current }
                    if (pick) next[selectedStep.id] = pick
                    else delete next[selectedStep.id]
                    return next
                  })
                  setDirty(true)
                }}
              />
              <p className="text-small leading-snug text-secondary">{t('editor.modelCardDesc')}</p>
              <label className="flex flex-col gap-1">
                <span className="flex items-center justify-between text-small font-medium text-tertiary">
                  <span>{t('editor.hintLabel')}</span>
                  <span className="font-normal">{t('editor.hintSyncTag')}</span>
                </span>
                <input
                  type="text"
                  value={selectedStep.hint}
                  placeholder={t('editor.hintPlaceholder')}
                  onChange={(e) => updateSelectedStep({ hint: e.target.value })}
                  className="h-8 rounded-lg bg-subtle px-2.5 text-meta text-primary outline-none focus:ring-[1.5px] focus:ring-(--focus)"
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['editor.hintStrong', 'editor.hintPresetStrong'],
                    ['editor.hintBalanced', 'editor.hintPresetBalanced'],
                    ['editor.hintFast', 'editor.hintPresetFast'],
                  ] as const
                ).map(([labelKey, presetKey]) => (
                  <button
                    key={labelKey}
                    type="button"
                    onClick={() => updateSelectedStep({ hint: t(presetKey) })}
                    className="rounded-full bg-subtle px-2.5 py-0.5 text-small text-secondary transition-colors hover:bg-[color-mix(in_srgb,var(--agent-violet)_12%,transparent)] hover:text-(--agent-violet)"
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Phase 2 cross-host host/project declarations */}
          {selectedStep.by !== 'you' && placement.mode === 'distributed' && (
            <div className="flex flex-col gap-2 rounded-xl bg-surface p-3 shadow-(--thread-card-shadow)">
              <div className="flex items-center justify-between gap-2">
                <span className="text-small font-semibold text-primary">
                  {t('editor.crossHostTitle')}
                </span>
                {selectedStep.host && (
                  <span className="rounded-full bg-(--control-on-tint) px-2 py-0.5 text-[10px] font-medium text-(--control-on)">
                    {t('editor.remoteTag')}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <WorkflowTargetFields
                  host={selectedStep.host}
                  project={selectedStep.project}
                  originHostId={hostId}
                  remoteProjectOnly
                  onChange={(host, project) =>
                    updateSelectedStep({ host: isLocalHostAlias(host) ? '' : host, project })
                  }
                />
              </div>
            </div>
          )}

          {selectedStep.by !== 'you' && (
            <>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-2">
                <div>
                  <div className="text-meta font-medium text-primary">
                    {t('editor.youReviewToggle')}
                  </div>
                  <div className="text-small text-tertiary">{t('editor.youReviewDesc')}</div>
                </div>
                <Switch
                  size="sm"
                  checked={selectedStep.youReview}
                  onCheckedChange={(checked) => updateSelectedStep({ youReview: checked })}
                />
              </div>

              {otherSteps.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-small font-medium text-tertiary">
                    {t('editor.reviewOfLabel')}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {otherSteps.map((other) => {
                      const on = selectedStep.reviewOf.includes(other.id)
                      return (
                        <button
                          key={other.id}
                          type="button"
                          onClick={() =>
                            updateSelectedStep({
                              reviewOf: on
                                ? selectedStep.reviewOf.filter((id) => id !== other.id)
                                : [...selectedStep.reviewOf, other.id],
                            })
                          }
                          className={cn(
                            'inline-flex h-6.5 items-center gap-1 rounded-md px-2 text-small transition-colors',
                            on
                              ? 'bg-(--control-on-tint) font-medium text-(--control-on)'
                              : 'bg-subtle text-secondary hover:text-primary',
                          )}
                        >
                          {on && <Glyph icon={CheckmarkCircle02Icon} size={11} />}
                          <span>{other.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          <WorkflowOutcomes
            step={selectedStep}
            steps={draft.steps}
            start={draft.start}
            sendBackLimit={draft.sendBackLimit}
            onChange={(outcomes) => updateSelectedStep({ outcomes })}
          />
        </div>
      </aside>
    ) : null

  if (!rightSheet) return leftSheet
  if (narrow) {
    return (
      <>
        {leftSheet}
        <Dialog open={inspectorOpen} onOpenChange={setInspectorOpen}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-auto p-2 pt-7">
            <DialogTitle className="sr-only">
              {t('editor.propsTitle', { step: selectedStep?.name || selectedStep?.id })}
            </DialogTitle>
            {rightSheet}
          </DialogContent>
        </Dialog>
      </>
    )
  }

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      className="h-full min-h-0 flex-1"
    >
      <ResizablePanel
        id="workflow-editor-main"
        minSize={460}
        style={SHEET_PANEL}
        className="flex min-w-0 flex-col"
      >
        {leftSheet}
      </ResizablePanel>
      <ResizableHandle className="w-2 bg-transparent after:hidden" />
      <ResizablePanel
        id="workflow-editor-props"
        defaultSize="384px"
        minSize={320}
        maxSize="46%"
        style={SHEET_PANEL}
        className="flex min-w-0 flex-col"
      >
        {rightSheet}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
