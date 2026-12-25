import { parseDiffFromFile, type FileContents, type FileDiffMetadata } from '@pierre/diffs'
import { placeBareHunks } from '@shared/diff-hunks'

/** A diff with no unchanged line around a change, for the views that show only changed lines. */
export function parseWithoutContext(
  oldFile: FileContents | null,
  newFile: FileContents | null,
): FileDiffMetadata {
  const fileDiff = parseDiffFromFile(oldFile, newFile, { context: 0 })
  placeBareHunks(fileDiff.hunks)
  return fileDiff
}
