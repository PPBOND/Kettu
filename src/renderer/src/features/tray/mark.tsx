// An agent's mark for the panel, each harness's read only once an account of it shows, so the page
// carries no marks it does not draw.

import { useEffect, useState } from 'react'
import { agentColorVar, agentDotGeometry } from '@shared/agent-color'
import { harnessOf, type AgentId, type HarnessId } from '@shared/agents'
import type { AgentColor } from '@shared/settings'
import type { AgentMarkModule } from '@renderer/components/agents/marks'
import { NEUTRAL_MARK } from '@renderer/components/agents/neutral-mark'

const files = import.meta.glob<AgentMarkModule>('../../components/agents/marks/*.tsx', {
  query: '?tray',
})
const loaders = new Map(
  Object.entries(files).map(([path, load]) => [/\/([^/]+)\.tsx$/.exec(path)![1]!, load]),
)
// Harnesses that share another's mark, as the window's list of marks says.
const SHARED: Partial<Record<HarnessId, string>> = { 'qoder-cn': 'qoder' }

const loaded = new Map<HarnessId, AgentMarkModule>()

function useMark(harness: HarnessId | null): AgentMarkModule {
  const [resolved, setResolved] = useState<{ harness: HarnessId; mark: AgentMarkModule } | null>(
    null,
  )
  const mark = harness
    ? (loaded.get(harness) ?? (resolved?.harness === harness ? resolved.mark : null))
    : null
  useEffect(() => {
    if (mark || !harness) return
    const load = loaders.get(SHARED[harness] ?? harness)
    if (!load) return
    let current = true
    void load().then(
      (module) => {
        loaded.set(harness, module)
        if (current) setResolved({ harness, mark: module })
      },
      (error: unknown) => console.warn(`Could not load the mark of ${harness}`, error),
    )
    return () => {
      current = false
    }
  }, [harness, mark])
  return mark ?? NEUTRAL_MARK
}

/** Corner palette dot ringed in `--tray-badge-ring`, shared by marks and quota rings. */
export function TrayDot({ dot, size }: { dot: AgentColor; size: number }) {
  const { diameter, ring } = agentDotGeometry(size)
  return (
    <span
      aria-hidden
      data-agent-dot={dot}
      className="absolute rounded-full"
      style={{
        backgroundColor: agentColorVar(dot),
        width: diameter,
        height: diameter,
        right: -ring,
        bottom: -ring,
        boxShadow: `0 0 0 ${ring}px var(--tray-badge-ring)`,
      }}
    />
  )
}

/** Quiet inline palette dot for tooltip headers that carry no icon mark. */
export function TrayColorDot({ dot, size = 6 }: { dot: AgentColor; size?: number }) {
  return (
    <span
      aria-hidden
      data-agent-dot={dot}
      className="inline-block shrink-0 rounded-full"
      style={{
        backgroundColor: agentColorVar(dot),
        width: size,
        height: size,
      }}
    />
  )
}

/** Keep the neutral mark until the current agent's icon is available. */
export function Mark({
  agent,
  size,
  dot,
}: {
  agent: AgentId
  size: number
  dot: AgentColor | null
}) {
  const mark = useMark(typeof agent === 'string' && agent ? harnessOf(agent) : null)
  const svg = (
    <svg width={size} height={size} viewBox={mark.viewBox} aria-hidden className="block shrink-0">
      <mark.Body mono={false} />
    </svg>
  )
  if (!dot) return svg
  return (
    <span aria-hidden data-agent-mark="" className="relative block shrink-0">
      {svg}
      <TrayDot dot={dot} size={size} />
    </span>
  )
}
