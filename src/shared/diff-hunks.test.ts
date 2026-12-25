import { parseDiffFromFile, type FileContents, type FileDiffMetadata } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'
import { extractDiffChangeRefs, revertChangeInLines, splitLinesKeepEol } from './diff-change'
import { placeBareHunks } from './diff-hunks'
import { buildSplitLayout, type SplitDiffInput } from './split-diff'

const LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}\n`)
const edited = (edit: (lines: string[]) => void): string => {
  const lines = [...LINES]
  edit(lines)
  return lines.join('')
}
const file = (contents: string) => ({ name: 'a.ts', contents })
const parseWithoutContext = (before: FileContents, after: FileContents): FileDiffMetadata => {
  const diff = parseDiffFromFile(before, after, { context: 0 })
  placeBareHunks(diff.hunks)
  return diff
}
const input = (diff: FileDiffMetadata): SplitDiffInput => ({
  oldLines: diff.deletionLines,
  newLines: diff.additionLines,
  hunks: diff.hunks,
  isPartial: diff.isPartial,
})
const placed = (diff: FileDiffMetadata) =>
  buildSplitLayout(input(diff), new Set()).changes.map(
    ({ oldIndex, oldCount, newIndex, newCount }) => ({ oldIndex, oldCount, newIndex, newCount }),
  )

describe('a diff without the lines around its changes', () => {
  it.each([
    ['lines added in the middle', edited((l) => l.splice(10, 0, 'a\n', 'b\n'))],
    ['a line added at the top', edited((l) => l.unshift('top\n'))],
    ['a line added at the end', edited((l) => l.push('end\n'))],
    ['lines taken out of the middle', edited((l) => l.splice(10, 2))],
    ['the first line taken out', edited((l) => l.splice(0, 1))],
    ['the last line taken out', edited((l) => l.splice(39, 1))],
    ['a line changed', edited((l) => l.splice(20, 1, 'changed\n'))],
    [
      'several of them',
      edited((l) => {
        l.splice(30, 0, 'x\n')
        l.splice(20, 2)
        l.splice(5, 1, 'y\n')
      }),
    ],
  ])('names %s as one with them does, which revert and commit go by', (_, text) => {
    const [before, after] = [file(LINES.join('')), file(text)]
    const whole = parseDiffFromFile(before, after)
    const bare = parseWithoutContext(before, after)
    expect(extractDiffChangeRefs(input(bare))).toEqual(extractDiffChangeRefs(input(whole)))
    expect(placed(bare)).toEqual(placed(whole))
  })

  it('puts lines taken out back where they were', () => {
    const text = edited((l) => l.splice(10, 2))
    const [change] = extractDiffChangeRefs(
      input(parseWithoutContext(file(LINES.join('')), file(text))),
    )
    expect(revertChangeInLines(LINES, splitLinesKeepEol(text), change!)).toEqual(LINES)
  })
})
