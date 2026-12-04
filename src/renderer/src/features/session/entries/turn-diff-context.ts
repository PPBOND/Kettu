interface RecordedDiff {
  oldText: string | null
  newText: string
}

export interface TurnDiffContext {
  above: string
  below: string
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

    const above = source.slice(0, start)
    const below = source.slice(blockEnd)
    const newText = source.slice(start, blockEnd)
    let oldText = diff.oldText.replaceAll('\r\n', '\n')
    // Provider hunks often omit the separator after the last line of the excerpt.
    if (
      oldText &&
      !oldText.endsWith('\n') &&
      (below || (!recordedNew.endsWith('\n') && end !== blockEnd))
    ) {
      oldText += '\n'
    }
    if (oldText === newText) break
    if (above || below) contexts[i] = { above, below, oldText, newText }
    source = above + oldText + below
  }
  return contexts
}
