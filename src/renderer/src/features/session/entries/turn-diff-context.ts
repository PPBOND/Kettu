import { Text } from '@codemirror/state'
import { hunksOfDiff } from '@shared/diff-hunks'
import type { DiffContent } from '@shared/thread'
import type { TurnChange } from '../turn-work'

type RecordedDiff = Pick<DiffContent, 'oldText' | 'newText'>

/** The pieces a turn changed of a file, in the order it did; one that changed nothing is left out. */
export function turnDiffParts(diffs: TurnChange['diffs']): DiffContent[] {
  return diffs.flatMap((diff): DiffContent[] => {
    if (diff.type !== 'diff') return []
    const hunks = hunksOfDiff(diff)
    if (hunks) return hunks.map((hunk) => ({ type: 'diff', path: diff.path, ...hunk }))
    return (diff.oldText ?? '') === diff.newText ? [] : [diff]
  })
}

export interface TurnDiffContext {
  snapshot: Text
  from: number
  to: number
  oldText: string
  newText: string
}

function uniqueWholeLineMatch(source: string, fragment: string): number | null {
  let match = null
  for (
    let start = source.indexOf(fragment);
    start !== -1;
    start = source.indexOf(fragment, start + 1)
  ) {
    const end = start + fragment.length
    if (start !== 0 && source[start - 1] !== '\n') continue
    if (end !== source.length && source[end] !== '\n') continue
    if (match !== null) return null
    match = start
  }
  return match
}

/** Recover context from the working file while undoing each uniquely located edit in reverse. */
export function turnDiffContexts(
  diffs: readonly RecordedDiff[],
  fileText: string,
): (TurnDiffContext | undefined)[] {
  const contexts: (TurnDiffContext | undefined)[] = Array(diffs.length).fill(undefined)
  let source = fileText.replaceAll('\r\n', '\n')
  let snapshot: Text | undefined
  for (let i = diffs.length - 1; i >= 0; i--) {
    const diff = diffs[i]!
    if (diff.oldText === null || !diff.newText) break

    const recordedNew = diff.newText.replaceAll('\r\n', '\n')
    const fragment = recordedNew.replace(/\n$/, '')
    if (!fragment) break
    const start = uniqueWholeLineMatch(source, fragment)
    if (start === null) break
    const end = start + fragment.length
    const blockEnd = source[end] === '\n' ? end + 1 : end
    if (recordedNew.endsWith('\n') && blockEnd === end) break

    const hasAbove = start > 0
    const hasBelow = blockEnd < source.length
    const newText = end === blockEnd ? fragment : fragment + '\n'
    let oldText = diff.oldText.replaceAll('\r\n', '\n')
    // Provider hunks often omit the separator after the last line of the excerpt.
    if (
      oldText &&
      !oldText.endsWith('\n') &&
      (hasBelow || (!recordedNew.endsWith('\n') && end !== blockEnd))
    ) {
      oldText += '\n'
    }
    if (oldText === newText) break
    // Persistent text shares unchanged lines across snapshots of the same file.
    snapshot ??= Text.of(source.split('\n'))
    if (hasAbove || hasBelow) {
      contexts[i] = { snapshot, from: start, to: blockEnd, oldText, newText }
    }
    if (i > 0) {
      snapshot = snapshot.replace(start, blockEnd, Text.of(oldText.split('\n')))
      source = source.slice(0, start) + oldText + source.slice(blockEnd)
    }
  }
  return contexts
}

export function turnDiffContextLines(
  { snapshot, from, to }: TurnDiffContext,
  above: number,
  below: number,
) {
  const first = Math.max(1, snapshot.lineAt(from).number - above)
  const afterLast = snapshot.lineAt(to).number + below
  const prefix = snapshot.sliceString(snapshot.line(first).from, from)
  const suffix = below
    ? snapshot.sliceString(
        to,
        afterLast > snapshot.lines ? snapshot.length : snapshot.line(afterLast).from,
      )
    : ''
  return { prefix, suffix }
}

/** `part` with `above` and `below` lines of its context, still by the file's own line numbers. */
export function turnDiffWithContext(
  part: DiffContent,
  context: TurnDiffContext,
  { prefix, suffix }: { prefix: string; suffix: string },
): DiffContent {
  const above = prefix.split('\n').length - 1
  return {
    type: 'diff',
    path: part.path,
    oldText: prefix + context.oldText + suffix,
    newText: prefix + context.newText + suffix,
    ...(part.oldStart !== undefined &&
      part.newStart !== undefined && {
        oldStart: part.oldStart - above,
        newStart: part.newStart - above,
        ...(context.to + suffix.length === context.snapshot.length && { atEnd: true }),
      }),
  }
}
