import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowExpand01Icon,
  ComputerIcon,
  MinusSignIcon,
  SparklesIcon,
  Tick02Icon,
  UserIcon,
} from '@hugeicons/core-free-icons'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WHOLE_MODEL_LINE, type ModelLine } from '@shared/model-line'
import {
  MAX_WORKFLOW_ROUNDS,
  type ArrowView,
  stepModeOf,
  stepPrefixOf,
  type RoundView,
  type StepMode,
  type StepPick,
  type TaskEnd,
  type TaskView,
  type WaitingView,
} from '@shared/workflow'
import { AgentMark } from '@renderer/components/agents/agent-mark'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { useModelLine } from '@renderer/features/agents/model-line'
import { TurnDots } from '@renderer/features/session/turn-dots'
import { Glyph } from '@renderer/features/shell/glyph'
import { hostNoticeRoom } from '@renderer/features/shell/host-notice'
import { runningFor } from '@renderer/lib/format'
import { errorMessage, host, taskHost } from '@renderer/lib/host'
import { hostOfPath } from '@renderer/lib/host-paths'
import { useNow } from '@renderer/lib/use-now'
import { cn } from '@renderer/lib/utils'
import { useAgentOptionsStore } from '@renderer/stores/agent-options'
import { useOtherHosts, type OtherHost } from '@renderer/stores/hosts'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useTasksStore } from '@renderer/stores/tasks'
import { useChartMorph, type ChartRect } from './chart-morph'
import {
  flowLaneEdges,
  headOf,
  intoJoin,
  layoutFlow,
  pathOf,
  type FlowEdge,
  type FlowEdgeRef,
  type FlowLayout,
  type FlowMetrics,
} from './flow-layout'
import { useEdgeLabelSizes } from './use-edge-label-sizes'
import {
  latestRound,
  modelTextOf,
  openStepSession,
  outcomeTitle,
  pickedByText,
  pickLine,
  stepHostLabel,
  stepTitle,
  stepWord,
  useModelText,
  whoPicksText,
  type Word,
} from './model'
import { PinEditor } from './pin-editor'

const DEFER_PIN = new Set(['queued', 'starting', 'working', 'picking', 'reviewing'])

/**
 * Top-down vertical swimlane flowchart metrics: each step is a generous card stacked downwards,
 * parallel steps sit side by side in the same row, and send-back arrows run on right-hand lanes.
 */
const METRICS: FlowMetrics = {
  nodeW: 264,
  nodeH: 96,
  endSize: 28,
  colGap: 20,
  rowGap: 36,
  laneStart: 36,
  laneGap: 22,
  labelRoom: 96,
  slot: 16,
  inset: 22,
  bend: 14,
  pad: 20,
}
/** The chart is shown at 100% when it fits, and shrunk no further than this to fit. */
const MIN_FIT = 0.72
/** Room kept around the chart when it is placed, and above it when the pane has more. */
const MARGIN = 28
const TOP = 32
const EDGE_LABEL_CLASS =
  'max-w-60 truncate rounded-[5px] px-1.5 text-[calc(11px*var(--ui-scale))] leading-4 whitespace-nowrap'

interface StepFacts {
  id: string
  name: string
  prefix: string
  mode: StepMode
  by: 'agent' | 'you'
  reviews: string[]
  youReview: boolean
  round: RoundView | undefined
  waiting: WaitingView | undefined
  /** Who does it or will: the round's agent, a pick made ahead, or this task's pin. */
  pick: StepPick | null
  /** 若该步骤指向或运行于远端主机，显示目标主机名。 */
  remoteHost: string | null
  /** 该步骤实际归属的远端主机 ID（用于解析 Agent 名称与打开远端会话）。 */
  stepHostId: string | null
  word: Word | null
  state: TaskView['steps'][number]['state']
}

function factsOf(
  view: TaskView,
  stepId: string,
  hosts: readonly OtherHost[],
  locale?: string,
): StepFacts {
  const step = view.workflow.steps.find((s) => s.id === stepId)!
  const summary = view.steps.find((s) => s.id === stepId)!
  const round = latestRound(view, stepId)
  const waiting = view.waiting.find((w) => w.stepId === stepId)
  const live = round && round.state !== 'stopped' ? round : undefined
  return {
    id: stepId,
    name: stepTitle(view.workflow, stepId),
    prefix: stepPrefixOf(view.workflow, stepId, locale),
    mode: stepModeOf(step),
    by: step.by,
    reviews: step.reviewOf,
    youReview: step.youReview,
    round,
    waiting,
    pick:
      live?.by ??
      waiting?.pick?.by ??
      view.pins[stepId] ??
      round?.by ??
      view.workflowPins?.[stepId] ??
      null,
    remoteHost: stepHostLabel(view, stepId, hosts),
    stepHostId: round?.hostId ?? null,
    word: stepWord(summary, view),
    state: summary.state,
  }
}

/** Who does a step, under its name: you, its agent and model, or a pick to come; and a review. */
function whoLine(
  facts: StepFacts,
  hostId: string | null,
  models: { model: string | null; effort: string | null },
  line: ModelLine,
  t: TFunction<['tasks', 'session']>,
): string {
  const effectiveHostId = facts.stepHostId ?? hostId
  const who =
    facts.by === 'you'
      ? t('session:workflow.card.node.yours')
      : facts.pick
        ? pickLine(line, facts.pick, effectiveHostId, { model: models.model, effort: null })
        : t('flow.picksAtStart')
  const parts = [who]
  if (facts.remoteHost) parts.push(facts.remoteHost)
  if (facts.reviews.length > 0) parts.push(t('session:workflow.card.node.other'))
  return parts.join(t('separator'))
}

/** Beside a step's state: that you see it, and its round once it was sent back. */
function besideText(
  facts: StepFacts,
  index: number,
  t: TFunction<['tasks', 'session']>,
): [see: string | null, again: string | null] | null {
  const see = facts.youReview
    ? t(index === 0 ? 'session:workflow.card.node.firstSee' : 'session:workflow.card.node.see')
    : null
  const again = facts.round && facts.round.n > 1 ? t('round', { n: facts.round.n }) : null
  return see || again ? [see, again] : null
}

/** The arrows the task took that an edge stands for, by its outcomes. */
function arrowsOf(view: TaskView, edge: Pick<FlowEdgeRef, 'from' | 'outcomes'>) {
  return view.arrows.filter((a) => a.from === edge.from && edge.outcomes.includes(a.outcome))
}

function laneLabelText(
  view: TaskView,
  edge: Pick<FlowEdgeRef, 'from' | 'to' | 'outcomes' | 'back'>,
  t: TFunction<['tasks', 'session']>,
): string | null {
  if (!edge.back && edge.to !== 'end:dropped') return null
  const arrow = arrowsOf(view, edge)[0]
  const name = edge.outcomes.map((o) => outcomeTitle(view.workflow, edge.from, o)).join(t('or'))
  return edge.back
    ? `${name}${t('separator')}${
        arrow && arrow.taken > 0
          ? t('flow.taken', {
              taken: arrow.taken,
              limit: arrow.limit ?? view.workflow.sendBackLimit,
            })
          : t('flow.upTo', { limit: arrow?.limit ?? view.workflow.sendBackLimit })
      }`
    : name
}

const taken = (view: TaskView, edge: FlowEdge) =>
  arrowsOf(view, edge).some((arrow) => arrow.taken > 0)

/** The steps a waiting step still waits on: those leading to it that are not done. */
function waitsOn(view: TaskView, stepId: string): string[] {
  return view.workflow.steps
    .filter((s) => s.outcomes.some((o) => o.to.includes(stepId)) && s.id !== stepId)
    .filter((s) => {
      const state = view.steps.find((x) => x.id === s.id)?.state
      return state === 'running' || state === 'needs_you' || state === 'waiting'
    })
    .map((s) => stepTitle(view.workflow, s.id))
}

/**
 * Where the vertical chart sits in a pane of `size`: at 100% when it fits, else shrunk to fit down
 * to MIN_FIT; centered horizontally, and vertically focused on `focusY` (the active step).
 */
function placement(
  layout: FlowLayout,
  size: { width: number; height: number },
  focusY: number,
): Viewport {
  const zoom = Math.max(
    MIN_FIT,
    Math.min(
      1,
      (size.width - MARGIN * 2) / layout.width,
      (size.height - MARGIN * 2) / layout.height,
    ),
  )
  const width = layout.width * zoom
  const height = layout.height * zoom
  const x = (size.width - width) / 2
  const y =
    height <= size.height - MARGIN * 2
      ? Math.min(TOP, (size.height - height) / 2)
      : Math.min(MARGIN, Math.max(size.height - MARGIN - height, size.height / 2 - focusY * zoom))
  return { x, y, zoom }
}

type StepNodeData = {
  view: TaskView
  stepId: string
  index: number
  who: string
  selected: boolean
  onSelect?: (stepId: string) => void
}
type EndNodeData = { end: TaskEnd; reached: boolean }
type EdgeData = { view: TaskView; edge: FlowEdge }

/**
 * The task's workflow as a top-down vertical flowchart on a pan/zoom canvas: each step shows its
 * agent/model, cross-host badge and live state. Clicking selects the step for the right inspector
 * sheet; double-clicking an active/finished step opens its full session.
 */
export function Flowchart({
  view,
  selectedStepId = null,
  onSelectStep,
}: {
  view: TaskView
  selectedStepId?: string | null
  onSelectStep?: (stepId: string) => void
}) {
  return (
    <ReactFlowProvider>
      <Canvas view={view} selectedStepId={selectedStepId} onSelectStep={onSelectStep} />
    </ReactFlowProvider>
  )
}

function Canvas({
  view,
  selectedStepId,
  onSelectStep,
}: {
  view: TaskView
  selectedStepId: string | null
  onSelectStep?: (stepId: string) => void
}) {
  const { t } = useTranslation(['tasks', 'session'])
  const hostId = hostOfPath(view.projectPath)
  const hosts = useOtherHosts()
  // A step the user sees says so on its node, so its send-back is not drawn as a loop.
  const drawn = useMemo(
    () => ({
      ...view.workflow,
      steps: view.workflow.steps.map((step) => ({ ...step, youReview: false })),
    }),
    [view.workflow],
  )
  const line = useModelLine()
  const who = useAgentOptionsStore(
    useShallow((s) =>
      view.workflow.steps.map((step) => {
        const facts = factsOf(view, step.id, hosts)
        const effectiveHost = facts.stepHostId ?? hostId
        return whoLine(facts, hostId, modelTextOf(s, effectiveHost, facts.pick), line, t)
      }),
    ),
  )
  const laneEdges = useMemo(() => flowLaneEdges(drawn), [drawn])
  const labelEntries = useMemo(
    () =>
      laneEdges.flatMap((edge) => {
        const text = laneLabelText(view, edge, t)
        return text ? [{ id: edge.id, text }] : []
      }),
    [laneEdges, view, t],
  )
  const { labelSizeOf, probe: labelProbe } = useEdgeLabelSizes(labelEntries, EDGE_LABEL_CLASS, {
    fontSize: 11,
    padX: 12,
    height: 16,
    maxWidth: 240,
  })
  const layout = useMemo(() => layoutFlow(drawn, METRICS, { labelSizeOf }), [drawn, labelSizeOf])
  const nodes = useMemo<Node[]>(
    () => [
      ...layout.nodes.map((n) => ({
        id: n.id,
        type: 'step',
        position: { x: n.x, y: n.y },
        width: METRICS.nodeW,
        height: n.length,
        data: {
          view,
          stepId: n.id,
          index: view.workflow.steps.findIndex((s) => s.id === n.id),
          who: who[view.workflow.steps.findIndex((s) => s.id === n.id)] ?? '',
          selected: selectedStepId === n.id,
          onSelect: onSelectStep,
        } satisfies StepNodeData,
      })),
      ...layout.ends.map((e) => ({
        id: `end:${e.end}`,
        type: 'end',
        position: { x: e.x - METRICS.endSize / 2, y: e.y - METRICS.endSize / 2 },
        width: METRICS.endSize,
        height: METRICS.endSize,
        data: { end: e.end, reached: view.end === e.end } satisfies EndNodeData,
      })),
    ],
    [layout, view, who, selectedStepId, onSelectStep],
  )
  // Quiet arrows first, so the path taken is drawn over them.
  const edges = useMemo<Edge[]>(
    () =>
      [...layout.edges]
        .sort((a, b) => Number(taken(view, a)) - Number(taken(view, b)))
        .map((edge) => ({
          id: edge.id,
          source: edge.from,
          target: edge.to,
          type: 'flow',
          data: { view, edge } satisfies EdgeData,
        })),
    [layout, view],
  )
  // The step at work, which a tall chart centers vertically around.
  const focusY = useMemo(() => {
    const lit = view.steps.find(
      (s) => s.state === 'running' || s.state === 'needs_you' || s.state === 'error',
    )
    const node = layout.nodes.find((n) => n.id === (lit ?? view.steps[0])?.id)
    return node ? node.y + node.length / 2 : 0
  }, [view.steps, layout])

  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    let raf = 0
    const read = () => {
      const height = el.clientHeight + hostNoticeRoom()
      setSize((was) =>
        was?.width === el.clientWidth && was.height === height
          ? was
          : { width: el.clientWidth, height },
      )
    }
    read()
    // ResizeObserver 使用 rAF 合并防抖，避免窗口/检查器拖拽时触发高频全图重算。
    const observer = new ResizeObserver(() => {
      if (raf) cancelAnimationFrame(raf)
      raf = requestAnimationFrame(read)
    })
    observer.observe(el)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])
  const flow = useReactFlow()
  const focus = useRef(focusY)
  useEffect(() => {
    focus.current = focusY
  }, [focusY])
  const fit = useCallback(() => {
    if (size) void flow.setViewport(placement(layout, size, focus.current))
  }, [flow, layout, size])
  useEffect(fit, [fit])
  useChartMorph(view.id, box, size !== null, (): ChartRect | null => {
    const el = box.current
    if (!el || !size) return null
    const at = placement(layout, size, focusY)
    const rect = el.getBoundingClientRect()
    return {
      left: rect.left + at.x,
      top: rect.top + at.y,
      width: layout.width * at.zoom,
      height: layout.height * at.zoom,
    }
  })

  const handleNodeClick = useCallback(
    (_event: MouseEvent, node: Node) => {
      if (node.type === 'step') onSelectStep?.(node.id)
    },
    [onSelectStep],
  )

  return (
    <div
      ref={box}
      role="group"
      aria-label={view.title}
      className="relative isolate min-h-80 flex-1 origin-top-left overflow-hidden rounded-2xl bg-(--thread-card) shadow-(--thread-card-shadow)"
    >
      {labelProbe}
      {size && (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          defaultViewport={placement(layout, size, focusY)}
          minZoom={0.3}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          zoomOnDoubleClick={false}
          panOnScroll
          onNodeClick={onSelectStep ? handleNodeClick : undefined}
          proOptions={{ hideAttribution: true }}
          className="[&_.react-flow__pane]:cursor-grab"
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={16}
            size={1.1}
            color="var(--thread-line-strong)"
          />
          <ZoomControls onFit={fit} />
        </ReactFlow>
      )}
    </div>
  )
}

function ZoomControls({ onFit }: { onFit: () => void }) {
  const { t } = useTranslation('tasks')
  const flow = useReactFlow()
  const button =
    'grid size-7 place-items-center rounded-md text-(--thread-muted) outline-none hover:bg-(--thread-chip) hover:text-(--thread-ink) focus-visible:ring-[1.5px] focus-visible:ring-(--focus)'
  const actions = [
    { label: t('flow.zoomOut'), icon: MinusSignIcon, run: () => void flow.zoomOut() },
    { label: t('flow.zoomIn'), icon: Add01Icon, run: () => void flow.zoomIn() },
    { label: t('flow.fit'), icon: ArrowExpand01Icon, run: onFit },
  ]
  return (
    <Panel
      position="bottom-left"
      className="flex items-center gap-0.5 rounded-lg bg-(--thread-card) p-0.5 shadow-(--thread-card-shadow)"
    >
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          aria-label={action.label}
          title={action.label}
          className={button}
          onClick={action.run}
        >
          <Glyph icon={action.icon} size={14} />
        </button>
      ))}
    </Panel>
  )
}

function ReturnLimit({
  taskId,
  arrow,
  label,
}: {
  taskId: string
  arrow: ArrowView
  label: string
}) {
  const { t } = useTranslation(['tasks', 'common'])
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  if (!arrow.edit || arrow.limit === null) return <span>{label}</span>
  const { min, resume } = arrow.edit
  const max = MAX_WORKFLOW_ROUNDS
  const limit = Number(value)
  const valid = Number.isInteger(limit) && limit >= min && limit <= max
  const save = async () => {
    if (!valid || busy || limit === arrow.limit) return
    setBusy(true)
    setError(null)
    try {
      const view = await host('tasks.setSendBackLimit', {
        taskId,
        stepId: arrow.from,
        outcome: arrow.outcome,
        limit,
      })
      useTasksStore.getState().receive(view, taskHost(taskId))
      setOpen(false)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        if (next) {
          setValue(String(Math.max(min, arrow.limit ?? min)))
          setError(null)
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            title={t('flow.editLimit')}
            aria-label={`${t('flow.editLimit')} · ${label}`}
            className="nodrag nopan pointer-events-auto shrink-0 cursor-pointer rounded-sm font-medium tabular-nums underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:ring-2 focus-visible:ring-(--focus)"
          />
        }
      >
        {label}
      </PopoverTrigger>
      <PopoverContent className="nodrag nopan nowheel w-64 p-3" initialFocus={input}>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label className="flex flex-col gap-2 text-small font-medium">
            {t('flow.editLimit')}
            <Input
              ref={input}
              type="number"
              min={min}
              max={max}
              step={1}
              required
              disabled={busy}
              value={value}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setValue(e.currentTarget.value)
                setError(null)
              }}
            />
          </label>
          <span className="text-small text-secondary">
            {t('flow.limitScope', { count: arrow.taken })}
          </span>
          {(!valid || error) && (
            <span role="alert" className="text-small text-danger">
              {error ?? t('flow.limitRange', { min, max })}
            </span>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" size="xs" disabled={busy || !valid || limit === arrow.limit}>
              {resume ? t('flow.resumeLimit') : t('flow.saveLimit')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

const FlowArrow = memo(function FlowArrow({ data }: EdgeProps) {
  const { view, edge } = data as EdgeData
  const { t } = useTranslation('tasks')
  const on = taken(view, edge)
  // An arrow to the early end runs above the steps like one back, so it is dashed as they are.
  const dashed = edge.back || edge.to === 'end:dropped'
  const tone = on
    ? edge.back
      ? 'stroke-warning!'
      : 'stroke-(--focus)!'
    : 'stroke-(--thread-line-strong)!'
  const { points, dot } = edge.join ? intoJoin(edge.points) : { points: edge.points, dot: null }
  // Only the lanes are named; a forward arrow's gap is too short for words.
  const lane = edge.back || (edge.to === 'end:dropped' && edge.points.length > 4)
  const arrow = arrowsOf(view, edge)[0]
  const name = edge.outcomes.map((o) => outcomeTitle(view.workflow, edge.from, o)).join(t('or'))
  const limit = arrow?.limit ?? view.workflow.sendBackLimit
  const count =
    arrow && arrow.taken > 0
      ? t('flow.taken', { taken: arrow.taken, limit })
      : t('flow.upTo', { limit })
  const [x, y] = edge.label
  return (
    <>
      <BaseEdge
        path={pathOf(points, 10)}
        className={cn(
          tone,
          '[stroke-linecap:round] [stroke-linejoin:round]',
          // React Flow's own stylesheet is unlayered and would win over plain utilities.
          on ? '[stroke-width:1.6]!' : '[stroke-width:1.25]!',
          dashed && '[stroke-dasharray:4_4]',
        )}
      />
      {!edge.join && (
        <path
          d={headOf(points)}
          className={cn(tone, 'fill-none [stroke-linecap:round] [stroke-width:1.25]')}
        />
      )}
      {dot && (
        <circle
          cx={dot[0]}
          cy={dot[1]}
          r={3.5}
          className={on ? 'fill-(--focus)' : 'fill-(--thread-line-strong)'}
        />
      )}
      {lane && (
        <EdgeLabelRenderer>
          <span
            className={cn(
              'pointer-events-none absolute flex max-w-60 items-center rounded-[5px] px-1.5 text-[calc(11px*var(--ui-scale))] leading-4 whitespace-nowrap',
              on && edge.back
                ? 'bg-warning-tint text-warning'
                : 'bg-(--thread-card) text-(--thread-muted)',
            )}
            style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
          >
            <span className="truncate">{name || t('flow.youSendBack')}</span>
            {edge.back && arrow && (
              <>
                <span className="whitespace-pre">{t('separator')}</span>
                <ReturnLimit taskId={view.id} arrow={arrow} label={count} />
              </>
            )}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
})

const EndNode = memo(function EndNode({ data }: NodeProps) {
  const { end, reached } = data as EndNodeData
  const { t } = useTranslation('tasks')
  return (
    <div className="relative flex size-full flex-col items-center">
      <Handle type="target" position={Position.Top} isConnectable={false} className="invisible!" />
      <span
        className={cn(
          'grid size-full place-items-center rounded-full bg-(--thread-card) shadow-(--thread-card-shadow)',
          reached
            ? end === 'done'
              ? 'text-(--thread-done)'
              : 'text-(--shell-faint)'
            : 'text-(--thread-faint)',
        )}
      >
        {end === 'done' ? (
          <Glyph icon={Tick02Icon} size={13} />
        ) : (
          <span className="size-2 rounded-[2px] bg-current" />
        )}
      </span>
      <span className="absolute top-[calc(100%+5px)] text-[calc(11px*var(--ui-scale))] whitespace-nowrap text-(--thread-muted)">
        {t(`flow.end.${end}`)}
      </span>
    </div>
  )
})

const StepNode = memo(function StepNode({ data }: NodeProps) {
  const { view, stepId, index, who, selected, onSelect } = data as StepNodeData
  const hosts = useOtherHosts()
  const { i18n } = useTranslation('tasks')
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} className="invisible!" />
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className="invisible!"
      />
      <StepCard
        view={view}
        facts={factsOf(view, stepId, hosts, i18n.language)}
        index={index}
        who={who}
        selected={selected}
        onSelect={onSelect}
      />
    </>
  )
})

/** Who does a step on its card: its agent's mark, Auto's spark or you. */
function WhoMark({ facts, hostId }: { facts: StepFacts; hostId: string | null }) {
  return (
    <span
      className={cn(
        'grid size-6 shrink-0 place-items-center rounded-[7px]',
        facts.by === 'you' ? 'bg-warning-tint text-warning' : 'bg-(--thread-chip)',
      )}
    >
      {facts.by === 'you' ? (
        <Glyph icon={UserIcon} size={13} />
      ) : facts.pick ? (
        <AgentMark agent={facts.pick.agentId} size={13} hostId={hostId} />
      ) : (
        <Glyph icon={SparklesIcon} size={13} className="text-(--agent-violet)" />
      )}
    </span>
  )
}

function StepCard({
  view,
  facts,
  index,
  who,
  selected,
  onSelect,
}: {
  view: TaskView
  facts: StepFacts
  index: number
  who: string
  selected: boolean
  onSelect?: (stepId: string) => void
}) {
  const { t } = useTranslation(['tasks', 'session'])
  const [pinning, setPinning] = useState<{ afterRoundId?: string } | null>(null)
  const hostId = facts.stepHostId ?? hostOfPath(view.projectPath)
  const models = useModelText(hostId, facts.pick)
  const sessionId = facts.round?.sessionId
  const session = useSessionsStore((s) => (sessionId ? s.byId[sessionId] : undefined))
  const canOpenSession = Boolean(session || (sessionId && facts.round?.hostId))
  const round = facts.round
  const canPin = view.status === 'running' && facts.by === 'agent'
  const held =
    round?.state === 'working' &&
    view.needs.some(
      (need) => need.kind === 'blocked' && need.stepId === facts.id && need.reason.kind === 'limit',
    )
  const next = canPin && round?.by && view.pins[facts.id]
  const changed =
    next &&
    (next.agentId !== round?.by?.agentId ||
      (next.model !== null && next.model !== round?.by?.model))
  const modelLabel = changed ? t('pin.nextModel', { model: next.model ?? next.agentId }) : who
  const picked =
    facts.by === 'you'
      ? t('flow.yourCall')
      : round
        ? pickedByText(round.pickedBy, view)
        : facts.waiting?.pick
          ? pickedByText(facts.waiting.pick.pickedBy, view)
          : whoPicksText(view, facts.id)
  const on = facts.state === 'waiting' ? waitsOn(view, facts.id) : []
  const now =
    facts.state === 'waiting'
      ? on.length > 0
        ? t('flow.waitingOn', { steps: on.join(t('and')) })
        : null
      : round?.outcome
        ? t('flow.reported', { outcome: outcomeTitle(view.workflow, facts.id, round.outcome) })
        : facts.reviews.length > 0
          ? t('flow.reviews', {
              steps: facts.reviews.map((id) => stepTitle(view.workflow, id)).join(t('and')),
            })
          : null
  const [see, again] = besideText(facts, index, t) ?? [null, null]
  const reason = round?.reason ?? facts.waiting?.pick?.reason
  const action = canOpenSession
    ? t('asking.open')
    : canPin
      ? view.pins[facts.id] || view.workflowPins?.[facts.id]
        ? t('pin.change')
        : t('pin.open')
      : null
  const title = [
    facts.name,
    facts.pick ? pickLine(WHOLE_MODEL_LINE, facts.pick, hostId, models) : who,
    facts.remoteHost ? t('flow.onHost', { host: facts.remoteHost }) : null,
    picked,
    now,
    reason ? t('timeline.why', { reason }) : null,
    action,
  ]
    .filter(Boolean)
    .join('\n')
  const notReached = facts.state === 'not_reached' && !round
  const className = cn(
    // 显式开启 pointer-events-auto，避免 @xyflow/react 在不可拖拽/不可框选时于外层 NodeWrapper 注入 pointer-events: none 阻断点击与悬停（#4224）。
    'pointer-events-auto relative flex size-full flex-col justify-center gap-1 rounded-[12px] bg-surface px-3 py-2.5 text-left shadow-(--thread-card-shadow) outline-none transition-shadow',
    (onSelect || action) &&
      'cursor-pointer hover:shadow-(--shell-card-shadow-hover) focus-visible:ring-[1.5px] focus-visible:ring-(--focus)',
    facts.state === 'running' &&
      'shadow-[0_0_0_1px_var(--control-on),0_0_0_4px_var(--control-on-tint)]',
    facts.state === 'waiting' &&
      'bg-transparent shadow-none outline-1 -outline-offset-1 outline-(--thread-line-strong) outline-dashed',
    (selected || pinning !== null) &&
      'shadow-[0_0_0_1.5px_var(--control-on),0_0_0_4.5px_var(--control-on-tint)]',
  )
  return (
    <div title={title} className={className}>
      {(onSelect || canOpenSession) && (
        <button
          type="button"
          className="absolute inset-0 cursor-pointer rounded-[inherit] focus-visible:ring-2 focus-visible:ring-(--focus)"
          aria-label={title}
          onClick={(event) => {
            event.stopPropagation()
            if (onSelect) onSelect(facts.id)
            else if (sessionId)
              openStepSession(sessionId, view.projectPath, round?.hostId, round?.projectPath)
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            if (onSelect && canOpenSession && sessionId)
              openStepSession(sessionId, view.projectPath, round?.hostId, round?.projectPath)
          }}
        />
      )}
      <span className="flex h-6 min-w-0 items-center gap-2">
        <WhoMark facts={facts} hostId={hostId} />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[calc(13px*var(--ui-scale))] leading-5 font-medium',
            notReached ? 'text-(--thread-muted)' : 'text-(--thread-ink)',
          )}
        >
          {facts.prefix || facts.name}
        </span>
        {facts.mode !== 'auto' && (
          <span
            className={cn(
              'shrink-0 rounded-full px-1.5 py-0.5 text-[calc(10px*var(--ui-scale))] font-medium',
              facts.mode === 'input' || facts.mode === 'review'
                ? 'bg-[color-mix(in_srgb,var(--attention)_11%,transparent)] text-(--attention)'
                : 'bg-(--control-on-tint) text-(--control-on)',
            )}
          >
            {t(
              facts.mode === 'input'
                ? 'editor.modeInput'
                : facts.mode === 'collab'
                  ? 'editor.modeCollab'
                  : 'editor.modeReview',
            )}
          </span>
        )}
        {facts.remoteHost && (
          <span className="inline-flex max-w-24 shrink-0 items-center gap-1 rounded-md bg-(--control-on-tint) px-1.5 py-0.5 text-[calc(10px*var(--ui-scale))] font-medium text-(--control-on)">
            <Glyph icon={ComputerIcon} size={10} className="shrink-0" />
            <span className="truncate">{facts.remoteHost}</span>
          </span>
        )}
      </span>
      {canPin ? (
        <Popover
          open={pinning !== null}
          onOpenChange={(open) => {
            setPinning(
              open
                ? {
                    afterRoundId:
                      round && DEFER_PIN.has(round.state) && !held ? round.id : undefined,
                  }
                : null,
            )
          }}
        >
          <PopoverTrigger
            render={
              <button
                type="button"
                title={`${t('pin.chooseModel')} · ${who}`}
                aria-label={`${t('pin.chooseModel')} · ${facts.name} · ${modelLabel}`}
                className="nodrag nopan relative ml-8 flex min-w-0 cursor-pointer items-center gap-1 self-start rounded text-[calc(12px*var(--ui-scale))] leading-4 text-(--thread-muted) hover:text-link focus-visible:ring-2 focus-visible:ring-(--focus)"
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
              />
            }
          >
            <span className="truncate">{modelLabel}</span>
            <Glyph icon={ArrowDown01Icon} size={12} className="shrink-0" />
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="nodrag nopan nowheel w-auto max-w-[min(32rem*var(--ui-scale),90vw)]"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="text-small font-medium text-(--thread-ink)">{facts.name}</span>
            <PinEditor
              view={view}
              stepId={facts.id}
              initialPick={facts.pick}
              afterRoundId={pinning?.afterRoundId}
              onDone={() => setPinning(null)}
            />
          </PopoverContent>
        </Popover>
      ) : (
        <span
          className={cn(
            'truncate pl-8 text-[calc(12px*var(--ui-scale))] leading-4',
            facts.by === 'you' ? 'text-warning' : 'text-(--thread-muted)',
          )}
        >
          {round?.generatedTitle?.trim() || who}
        </span>
      )}
      <span className="mt-0.5 flex h-5 min-w-0 items-center gap-1.5 pl-8">
        <StateChip facts={facts} />
        {(see || again) && (
          <span className="min-w-0 truncate text-caption text-(--thread-muted)">
            {see && <span className="text-warning">{see}</span>}
            {see && again && t('separator')}
            {again}
          </span>
        )}
      </span>
    </div>
  )
}

/** A step's state in a small pill: done and running with their time, the rest in a word. */
function StateChip({ facts }: { facts: StepFacts }) {
  const { t } = useTranslation('tasks')
  const now = useNow()
  const round = facts.round
  const time =
    round?.startedAt != null ? runningFor((round.endedAt ?? now) - round.startedAt) : null
  if (facts.state === 'waiting') return <Badge variant="neutral">{t('state.waiting')}</Badge>
  if (!facts.word) return <Badge variant="neutral">{t('flow.notStarted')}</Badge>
  const variant =
    facts.state === 'done'
      ? 'success'
      : facts.state === 'running'
        ? 'info'
        : facts.state === 'error'
          ? 'error'
          : 'warning'
  return (
    <Badge variant={variant} className="min-w-0 tabular-nums">
      {facts.state === 'running' && <TurnDots phase="working" />}
      {facts.state === 'done' && <Glyph icon={Tick02Icon} size={11} />}
      <span className="truncate">
        {(facts.state === 'done' || facts.state === 'running') && time
          ? time
          : t(`state.${facts.word}`)}
      </span>
    </Badge>
  )
}

const NODE_TYPES = { step: StepNode, end: EndNode }
const EDGE_TYPES = { flow: FlowArrow }
