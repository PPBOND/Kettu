import { create } from 'zustand'
import type { WorkflowPermissionMode } from '@shared/permission-modes'
import {
  usableWorkflow,
  type StepPick,
  type WireWorkflowEntry,
  type WorkflowPlacement,
  type AutoModelCandidate,
} from '@shared/workflow'
import { readJson, writeJson } from '@renderer/lib/storage'

// 新建会话页的启动模式（Chat / Workflow）、各项目选中的工作流目标、最近使用顺序、
// AI 规划偏好，以及启动前针对单个步骤的临时模型/跨主机覆写。

const KEY = 'workflow-choice'
const MODE_KEY = 'workflow-mode'
const RECENT_KEY = 'workflow-recent'

export type NewSessionMode = 'chat' | 'workflow'

export type WorkflowSelection =
  | { kind: 'library'; workflowId: string }
  | { kind: 'market'; listingId: string; name: string; handle: string; summary: string }
  | { kind: 'ai' }

export interface WorkflowAiPrefs {
  preferMarket: boolean
  addReview: boolean
  allowParallel: boolean
}

const DEFAULT_AI_PREFS: WorkflowAiPrefs = {
  preferMarket: true,
  addReview: true,
  allowParallel: true,
}

function loadRecord(storageKey: string): Record<string, string> {
  const parsed = readJson<unknown>(storageKey, {})
  if (typeof parsed !== 'object' || parsed === null) return {}
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
}

function loadRecent(): string[] {
  const parsed = readJson<unknown>(RECENT_KEY, [])
  if (!Array.isArray(parsed)) return []
  return parsed.filter((item): item is string => typeof item === 'string').slice(0, 12)
}

function loadModes(chosen: Record<string, string>): Record<string, NewSessionMode> {
  const saved = loadRecord(MODE_KEY)
  const modes: Record<string, NewSessionMode> = {}
  for (const [projectPath, workflowId] of Object.entries(chosen)) {
    if (workflowId) modes[projectPath] = 'workflow'
  }
  for (const [projectPath, value] of Object.entries(saved)) {
    if (value === 'chat' || value === 'workflow') modes[projectPath] = value
  }
  return modes
}

interface WorkflowChoiceStore {
  /** 各项目上次选中的本地工作流 ID（保留持久化，跨版本兼容）。 */
  chosen: Record<string, string>
  /** 各项目当前处于 Chat 还是 Workflow 模式。 */
  modes: Record<string, NewSessionMode>
  /** Active workflow target in Workflow mode, per project (library, marketplace, or AI-generated). */
  selections: Record<string, WorkflowSelection | null>
  /** 最近选用过的本地工作流 ID 列表，用于场景起手画廊优先展示高频编排流程。 */
  recentIds: string[]
  /**
   * The permission the task being composed runs with: a level, 'inherit' to skip the workflow's
   * saved default, or null for that default (or inheriting when it has none).
   */
  permissionMode: WorkflowPermissionMode | 'inherit' | null
  /** One-off step picks set on the New session flowchart before starting a task, per project. */
  stepPins: Record<string, Record<string, StepPick>>
  /** One-off computer and project for the task being composed, per project. */
  placement: Record<string, WorkflowPlacement>
  /** Per-task step model strategy override on launch ('default' follows host setting, 'auto' forces Auto). */
  stepModelMode: 'default' | 'auto'
  /** Per-task temporary Auto candidate pool override (undefined inherits settings, null lifts restriction). */
  autoPoolOverride: AutoModelCandidate[] | null | undefined
  /** 启动前临时覆盖的全局总轮数熔断上限（undefined 沿用流程定义，null 显式不限）。 */
  maxRounds: number | null | undefined
  /** 启动前临时覆盖的全局总时长熔断上限（分钟；undefined 沿用流程定义，null 显式不限）。 */
  maxDurationMinutes: number | null | undefined
  /** 让 Agent 自动规划工作流时的轻量偏好。 */
  aiPrefs: WorkflowAiPrefs
}

const initialChosen = loadRecord(KEY)

export const useWorkflowChoice = create<WorkflowChoiceStore>(() => ({
  chosen: initialChosen,
  modes: loadModes(initialChosen),
  selections: Object.fromEntries(
    Object.entries(initialChosen).map(([projectPath, workflowId]) => [
      projectPath,
      { kind: 'library', workflowId } satisfies WorkflowSelection,
    ]),
  ),
  recentIds: loadRecent(),
  permissionMode: null,
  stepPins: {},
  placement: {},
  stepModelMode: 'default',
  autoPoolOverride: undefined,
  maxRounds: undefined,
  maxDurationMinutes: undefined,
  aiPrefs: { ...DEFAULT_AI_PREFS },
}))

/** Drops the one-off step picks, placement and permission composed in `projectPath`. */
function withoutDraft(
  s: Pick<WorkflowChoiceStore, 'stepPins' | 'placement'>,
  projectPath: string,
): Pick<WorkflowChoiceStore, 'stepPins' | 'placement' | 'permissionMode'> {
  const stepPins = { ...s.stepPins }
  const placement = { ...s.placement }
  delete stepPins[projectPath]
  delete placement[projectPath]
  return { stepPins, placement, permissionMode: null }
}

/** Switches New session between Chat and Workflow mode for `projectPath`. */
/** 记录最近使用的本地工作流，保持去重且最新靠前。 */
function recordRecent(current: readonly string[], workflowId: string): string[] {
  const next = [workflowId, ...current.filter((id) => id !== workflowId)].slice(0, 12)
  writeJson(RECENT_KEY, next)
  return next
}

/** 切换指定项目的新建会话模式（Chat / Workflow）。 */
export function chooseNewSessionMode(projectPath: string, mode: NewSessionMode): void {
  useWorkflowChoice.setState((s) => ({
    modes: { ...s.modes, [projectPath]: mode },
  }))
  writeJson(MODE_KEY, useWorkflowChoice.getState().modes)
}

/** 为指定项目选中某条本地工作流，传入 null 则切回 Chat 模式。 */
export function chooseWorkflow(projectPath: string, workflowId: string | null): void {
  useWorkflowChoice.setState((s) => {
    const chosen = { ...s.chosen }
    const selections = { ...s.selections }
    const modes = { ...s.modes }
    let recentIds = s.recentIds
    if (workflowId === null) {
      delete chosen[projectPath]
      delete selections[projectPath]
      modes[projectPath] = 'chat'
    } else {
      chosen[projectPath] = workflowId
      selections[projectPath] = { kind: 'library', workflowId }
      modes[projectPath] = 'workflow'
      recentIds = recordRecent(s.recentIds, workflowId)
    }
    return {
      chosen,
      selections,
      modes,
      recentIds,
      ...withoutDraft(s, projectPath),
      stepModelMode: 'default',
      autoPoolOverride: undefined,
      maxRounds: undefined,
      maxDurationMinutes: undefined,
    }
  })
  writeJson(KEY, useWorkflowChoice.getState().chosen)
  writeJson(MODE_KEY, useWorkflowChoice.getState().modes)
}

/** 在 Workflow 模式下选中任意目标（本地已编排工作流、Marketplace 模板或 AI 自动规划）。 */
export function chooseWorkflowSelection(projectPath: string, selection: WorkflowSelection): void {
  useWorkflowChoice.setState((s) => {
    const chosen = { ...s.chosen }
    let recentIds = s.recentIds
    if (selection.kind === 'library') {
      chosen[projectPath] = selection.workflowId
      recentIds = recordRecent(s.recentIds, selection.workflowId)
    }
    return {
      chosen,
      modes: { ...s.modes, [projectPath]: 'workflow' },
      selections: { ...s.selections, [projectPath]: selection },
      recentIds,
      ...withoutDraft(s, projectPath),
      stepModelMode: 'default',
      autoPoolOverride: undefined,
      maxRounds: undefined,
      maxDurationMinutes: undefined,
    }
  })
  writeJson(KEY, useWorkflowChoice.getState().chosen)
  writeJson(MODE_KEY, useWorkflowChoice.getState().modes)
}

/** 清空当前选中的工作流，停留在 Workflow 模式并回到「态① 场景起手画廊」。 */
export function clearWorkflowSelection(projectPath: string): void {
  useWorkflowChoice.setState((s) => {
    const chosen = { ...s.chosen }
    delete chosen[projectPath]
    return {
      chosen,
      selections: { ...s.selections, [projectPath]: null },
      ...withoutDraft(s, projectPath),
      stepModelMode: 'default',
      autoPoolOverride: undefined,
      maxRounds: undefined,
      maxDurationMinutes: undefined,
    }
  })
  writeJson(KEY, useWorkflowChoice.getState().chosen)
}

export function chooseWorkflowPermissionMode(
  permissionMode: WorkflowPermissionMode | 'inherit' | null,
): void {
  useWorkflowChoice.setState({ permissionMode })
}

/** Sets or clears a one-off step override for the workflow task being composed in `projectPath`. */
export function setDraftStepPin(projectPath: string, stepId: string, pick: StepPick | null): void {
  useWorkflowChoice.setState((s) => {
    const pins = { ...s.stepPins[projectPath] }
    if (pick === null) delete pins[stepId]
    else pins[stepId] = pick
    return { stepPins: { ...s.stepPins, [projectPath]: pins } }
  })
}

/** Sets the one-off computer and project for the workflow task being composed in `projectPath`. */
export function setDraftPlacement(projectPath: string, placement: WorkflowPlacement): void {
  useWorkflowChoice.setState((s) => ({ placement: { ...s.placement, [projectPath]: placement } }))
}

export function toggleWorkflowAiPref(key: keyof WorkflowAiPrefs): void {
  useWorkflowChoice.setState((s) => ({
    aiPrefs: { ...s.aiPrefs, [key]: !s.aiPrefs[key] },
  }))
}

export function setDraftCircuitBreaker(patch: {
  maxRounds?: number | null | undefined
  maxDurationMinutes?: number | null | undefined
}): void {
  useWorkflowChoice.setState((s) => ({
    maxRounds: 'maxRounds' in patch ? patch.maxRounds : s.maxRounds,
    maxDurationMinutes:
      'maxDurationMinutes' in patch ? patch.maxDurationMinutes : s.maxDurationMinutes,
  }))
}

export function setDraftStepModelMode(stepModelMode: 'default' | 'auto'): void {
  useWorkflowChoice.setState((s) => ({
    stepModelMode,
    autoPoolOverride: stepModelMode === 'default' ? undefined : s.autoPoolOverride,
  }))
}

export function setDraftAutoPool(autoPoolOverride: AutoModelCandidate[] | null | undefined): void {
  useWorkflowChoice.setState({ autoPoolOverride })
}

/** 任务发出后重置一次性临时覆写。 */
export function taskStarted(projectPath: string): void {
  useWorkflowChoice.setState((s) => ({
    ...withoutDraft(s, projectPath),
    stepModelMode: 'default',
    autoPoolOverride: undefined,
    maxRounds: undefined,
    maxDurationMinutes: undefined,
  }))
}

export function resolveWorkflowSelection(
  stored: WorkflowSelection | null | undefined,
  entries: readonly WireWorkflowEntry[],
): WorkflowSelection {
  if (stored?.kind === 'ai' || stored?.kind === 'market') return stored
  if (stored?.kind === 'library') {
    if (entries.some((e) => e.id === stored.workflowId)) return stored
  }
  const firstUsable = entries.find((e) => usableWorkflow(e)) ?? entries[0]
  if (firstUsable) return { kind: 'library', workflowId: firstUsable.id }
  return { kind: 'ai' }
}

/** 将本地工作流按「最近使用优先、可用优先」排序，供画廊与切换器复用。 */
export function sortLibraryWorkflows(
  entries: readonly WireWorkflowEntry[],
  recentIds: readonly string[],
): WireWorkflowEntry[] {
  const rank = new Map(recentIds.map((id, i) => [id, i]))
  return [...entries].sort((a, b) => {
    const ua = usableWorkflow(a) ? 0 : 1
    const ub = usableWorkflow(b) ? 0 : 1
    if (ua !== ub) return ua - ub
    const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER
    const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER
    if (ra !== rb) return ra - rb
    return 0
  })
}
