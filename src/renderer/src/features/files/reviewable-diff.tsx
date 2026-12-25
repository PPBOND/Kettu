import { useCallback, useMemo, useState } from 'react'
import type { SelectedLineRange } from '@pierre/diffs'
import { hunksOfDiff } from '@shared/diff-hunks'
import type { DiffContent } from '@shared/thread'
import { Diff } from '@renderer/features/session/markdown'
import { cn } from '@renderer/lib/utils'
import { useDiffComment } from './diff-comment'

/** A diff a turn recorded, whose lines can be commented on. */
export function ReviewableDiff({
  panel,
  path,
  displayPath = path,
  diff,
  inline = false,
  turnPart,
  expandUnchanged,
}: {
  panel: string
  path: string
  displayPath?: string
  diff: DiffContent
  inline?: boolean
  turnPart?: number
  expandUnchanged?: boolean
}) {
  const [selection, setSelection] = useState<{
    diff: DiffContent
    range: SelectedLineRange
  } | null>(null)
  const selected = selection?.diff === diff ? selection.range : null
  const onSelect = useCallback(
    (range: SelectedLineRange | null) => setSelection(range ? { diff, range } : null),
    [diff],
  )
  const hunks = useMemo(() => hunksOfDiff(diff) ?? undefined, [diff])
  const comment = useDiffComment({
    panel,
    path,
    oldText: diff.oldText,
    newText: diff.newText,
    hunks,
    selected,
    turnPart,
    onClose: () => setSelection(null),
  })
  return (
    <div
      data-inline-diff-scroll={inline ? '' : undefined}
      className={cn('min-h-0 min-w-0', inline && 'max-h-88 overflow-auto overscroll-contain')}
    >
      <Diff
        path={displayPath}
        oldText={comment.oldText}
        newText={comment.newText ?? ''}
        hunks={hunks}
        selected={selected}
        onSelect={onSelect}
        comments={comment.controls}
        layout={inline ? 'unified' : undefined}
        overflow="scroll"
        expandUnchanged={expandUnchanged}
        className={inline ? 'git-inline-diff' : undefined}
      />
    </div>
  )
}
