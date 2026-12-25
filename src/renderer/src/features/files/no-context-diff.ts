// A diff parsed with no unchanged line kept around a change, for the views that show only the
// changed lines.

import { parseDiffFromFile, type FileContents, type FileDiffMetadata } from '@pierre/diffs'

/**
 * Without context, a hunk that only adds or only removes lines is numbered on its other side by the
 * line before it, which leaves its indexes there one short. They are moved to where the change is:
 * a change is reverted and committed by them.
 */
export function parseWithoutContext(
  oldFile: FileContents | null,
  newFile: FileContents | null,
): FileDiffMetadata {
  const fileDiff = parseDiffFromFile(oldFile, newFile, { context: 0 })
  for (const hunk of fileDiff.hunks) {
    const before = hunk.deletionCount === 0 ? 1 : 0
    const after = hunk.additionCount === 0 ? 1 : 0
    for (const at of [hunk, ...hunk.hunkContent]) {
      at.deletionLineIndex += before
      at.additionLineIndex += after
    }
  }
  return fileDiff
}
