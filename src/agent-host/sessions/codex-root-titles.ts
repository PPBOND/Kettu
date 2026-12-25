// Titles that older Codex child replies replaced: they could mark the parent as a subagent and give
// it the title "root". What the thread was stored with still tells which.

import { harnessOf } from '@shared/agents'
import { isReservedCodexTitle } from '../codex/mapper'
import type { SessionRecord } from '../storage'
import type { ThreadHead } from '../threads/model'
import type { ThreadStore } from '../threads/store'
import { fallbackTitle, sanitizedTitle } from './titles'

interface Reads {
  readHead(record: SessionRecord): Promise<{ session: { subagent?: unknown } } | null>
  isCurrent(record: SessionRecord, head: ThreadHead): boolean
}

const mayBeRoot = (record: SessionRecord): boolean =>
  record.origin === 'user' &&
  record.parentId === null &&
  record.customTitle === undefined &&
  record.titleSource !== 'given' &&
  isReservedCodexTitle(record.title) &&
  harnessOf(record.agentId) === 'codex'

/** Gives such sessions the title of their first message again; answers the ids of those changed. */
export async function restoreCodexRootTitles(
  records: Iterable<SessionRecord>,
  store: ThreadStore | null,
  { readHead, isCurrent }: Reads,
): Promise<string[]> {
  if (!store?.head || !store.titleEntries) return []
  const changed: string[] = []
  for (const record of records) {
    if (!mayBeRoot(record) || !(await readHead(record))?.session.subagent) continue
    const stored = await store.titleEntries(record.id).catch(() => null)
    if (!stored || !isCurrent(record, stored.head)) continue
    const first = stored.entries.find((entry) => entry.kind === 'user')
    const title = first && sanitizedTitle(fallbackTitle(first.content))
    if (!title || isReservedCodexTitle(title)) continue
    record.title = title
    changed.push(record.id)
  }
  return changed
}
