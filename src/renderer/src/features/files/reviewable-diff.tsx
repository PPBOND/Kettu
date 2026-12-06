import { useCallback, useState } from 'react'
import type { SelectedLineRange } from '@pierre/diffs'
import { Diff } from '@renderer/features/session/markdown'
import { cn } from '@renderer/lib/utils'
import { useDiffComment } from './diff-comment'

export function ReviewableDiff({
  panel,
  path,
  displayPath = path,
  oldPath,
  oldText,
  newText,
  inline = false,
  turnPart,
  expandUnchanged,
}: {
  panel: string
  path: string
  displayPath?: string
  oldPath?: string | null
  oldText: string | null
  newText: string | null
  inline?: boolean
  turnPart?: number
  expandUnchanged?: boolean
}) {
  const [selection, setSelection] = useState<{
    oldText: typeof oldText
    newText: typeof newText
    range: SelectedLineRange
  } | null>(null)
  const selected =
    selection?.oldText === oldText && selection?.newText === newText ? selection.range : null
  const onSelect = useCallback(
    (range: SelectedLineRange | null) => setSelection(range ? { oldText, newText, range } : null),
    [oldText, newText],
  )
  const comment = useDiffComment({
    panel,
    path,
    oldPath,
    oldText,
    newText,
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
