// Fills in what an agent leaves out of the workflow tool calls whose results a card draws.

import { workflowToolOfCall, type WorkflowCardTool } from '@shared/mcp-call'
import type { Patch, ToolEntry } from '@shared/thread'
import type { Live } from './live'

/** 在 `session/load` 重放期间，为省略输出的工作流卡片工具条目按 ID 恢复之前保留的 `structured` 与 `content`。 */
export function restoreReplayedWorkflowToolPatch(live: Live, patch: Patch): Patch {
  const saved = live.replayWorkflowResults
  if (!saved) return patch
  if (patch.op === 'entry.add') {
    const entry = patch.entry
    if (entry.kind !== 'tool' || (entry.status !== 'completed' && entry.status !== 'failed')) {
      return patch
    }
    if (!workflowToolOfCall(entry.title, entry.rawInput)) return patch
    const prior = saved.get(entry.id)
    if (!prior) return patch
    const needStructured = entry.structured === undefined && prior.structured !== undefined
    const needContent = entry.content.length === 0 && prior.content.length > 0
    if (!needStructured && !needContent) return patch
    return {
      op: 'entry.add',
      entry: {
        ...entry,
        ...(needStructured ? { structured: prior.structured } : {}),
        ...(needContent ? { content: prior.content } : {}),
      },
    }
  }
  if (patch.op === 'entry.update') {
    const existing = live.thread.byId[patch.id]
    if (existing?.kind !== 'tool') return patch
    const changes = patch.changes as Partial<Omit<ToolEntry, 'id' | 'kind'>>
    const nextStatus = changes.status ?? existing.status
    if (nextStatus !== 'completed' && nextStatus !== 'failed') return patch
    const title = typeof changes.title === 'string' ? changes.title : existing.title
    const rawInput = changes.rawInput ?? existing.rawInput
    if (!workflowToolOfCall(title, rawInput)) return patch
    const prior = saved.get(patch.id)
    if (!prior) return patch
    const effectiveStructured = changes.structured ?? existing.structured
    const effectiveContent = changes.content ?? existing.content
    const needStructured = effectiveStructured === undefined && prior.structured !== undefined
    const needContent = effectiveContent.length === 0 && prior.content.length > 0
    if (!needStructured && !needContent) return patch
    return {
      op: 'entry.update',
      id: patch.id,
      changes: {
        ...changes,
        ...(needStructured ? { structured: prior.structured } : {}),
        ...(needContent ? { content: prior.content } : {}),
      },
    }
  }
  return patch
}

/** 为终态工作流工具条目按 FIFO 补齐缺失的 `structured` 与 `content`，不覆盖已有输出。 */
export function enrichWorkflowToolPatch(live: Live, patch: Patch): Patch {
  const take = (tool: WorkflowCardTool) => {
    const index = live.pendingWorkflowResults.findIndex((item) => item.tool === tool)
    if (index < 0) return null
    return live.pendingWorkflowResults.splice(index, 1)[0]!
  }
  if (patch.op === 'entry.add') {
    const entry = patch.entry
    if (entry.kind !== 'tool' || (entry.status !== 'completed' && entry.status !== 'failed')) {
      return patch
    }
    const cardTool = workflowToolOfCall(entry.title, entry.rawInput)
    if (!cardTool) return patch
    const pending = take(cardTool)
    if (!pending) return patch
    const needStructured = entry.structured === undefined && pending.structured !== undefined
    const needContent = entry.content.length === 0 && pending.text !== ''
    if (!needStructured && !needContent) return patch
    return {
      op: 'entry.add',
      entry: {
        ...entry,
        ...(needStructured ? { structured: pending.structured } : {}),
        ...(needContent ? { content: [{ type: 'markdown', markdown: pending.text }] } : {}),
      },
    }
  }
  if (patch.op === 'entry.update') {
    const existing = live.thread.byId[patch.id]
    if (existing?.kind !== 'tool') return patch
    const nextStatus = (patch.changes as Partial<ToolEntry>).status
    if (
      (nextStatus !== 'completed' && nextStatus !== 'failed') ||
      existing.status === 'completed' ||
      existing.status === 'failed'
    ) {
      return patch
    }
    const changes = patch.changes as Partial<Omit<ToolEntry, 'id' | 'kind'>>
    const title = typeof changes.title === 'string' ? changes.title : existing.title
    const rawInput = changes.rawInput ?? existing.rawInput
    const cardTool = workflowToolOfCall(title, rawInput)
    if (!cardTool) return patch
    const pending = take(cardTool)
    if (!pending) return patch
    const effectiveStructured = changes.structured ?? existing.structured
    const effectiveContent = changes.content ?? existing.content
    const needStructured = effectiveStructured === undefined && pending.structured !== undefined
    const needContent = effectiveContent.length === 0 && pending.text !== ''
    if (!needStructured && !needContent) return patch
    return {
      op: 'entry.update',
      id: patch.id,
      changes: {
        ...changes,
        ...(needStructured ? { structured: pending.structured } : {}),
        ...(needContent ? { content: [{ type: 'markdown', markdown: pending.text }] } : {}),
      },
    }
  }
  return patch
}
