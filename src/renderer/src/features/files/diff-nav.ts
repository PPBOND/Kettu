// Parsing the changes the Files pane's diff draws.

import { useMemo } from 'react'
import { parseDiffFromFile, type FileDiffMetadata } from '@pierre/diffs'
import { customCodeLanguageFromFilePath } from '@shared/code-language'
import type { FileDiff } from '@shared/git'
import type { DiffTabView } from '@shared/inline-diff-model'
import { parseUnifiedFileDiff } from '@renderer/features/session/markdown/structured-diff'
import { parseWithoutContext } from './no-context-diff'

export interface ParsedDiffTab {
  fileDiff: FileDiffMetadata
  partialPatch: boolean
}

const MAX_PARSED_DIFFS = 4
/** The last snapshots parsed, so a tab gone back to draws at once. */
const parsedDiffs = new Map<FileDiff, { changesOnly: boolean; parsed: ParsedDiffTab }>()

function rememberParsed(snapshot: FileDiff, changesOnly: boolean, parsed: ParsedDiffTab): void {
  parsedDiffs.delete(snapshot)
  parsedDiffs.set(snapshot, { changesOnly, parsed })
  if (parsedDiffs.size <= MAX_PARSED_DIFFS) return
  const oldest = parsedDiffs.keys().next().value
  if (oldest) parsedDiffs.delete(oldest)
}

/**
 * Parses a classified Diff tab view into `@pierre/diffs` metadata, preferring bounded patches
 * when the backend supplied one for a > 1 MB file. With `changesOnly` every unchanged line is
 * folded, none kept around a change.
 */
export function useParsedDiffTab(
  path: string,
  oldPath: string | null,
  tabView: DiffTabView,
  snapshot: FileDiff | null = null,
  changesOnly = false,
): ParsedDiffTab | null {
  return useMemo(() => {
    const cached = snapshot ? parsedDiffs.get(snapshot) : undefined
    if (cached?.changesOnly === changesOnly && tabView.kind === 'full') return cached.parsed
    if (tabView.kind === 'patch') {
      const fileDiff = parseUnifiedFileDiff(path, tabView.patch, oldPath)
      return fileDiff ? { fileDiff, partialPatch: true } : null
    }
    if (tabView.kind === 'full') {
      const { oldText, newText } = tabView
      // An empty file, added or deleted, has no lines to draw.
      if (!oldText && !newText) return null
      const lang = customCodeLanguageFromFilePath(path)
      const parse = changesOnly ? parseWithoutContext : parseDiffFromFile
      const parsed: ParsedDiffTab = {
        fileDiff: parse(
          oldText === null ? null : { name: path, contents: oldText, ...(lang ? { lang } : {}) },
          newText === null ? null : { name: path, contents: newText, ...(lang ? { lang } : {}) },
        ),
        partialPatch: false,
      }
      if (snapshot) rememberParsed(snapshot, changesOnly, parsed)
      return parsed
    }
    return null
  }, [path, oldPath, tabView, snapshot, changesOnly])
}

const NOT_BLANK = /\S/

/** Whether two texts are the same but for their blanks and line breaks. */
export function onlyWhitespaceDiffers(before: string, after: string): boolean {
  let i = 0
  let j = 0
  for (;;) {
    while (i < before.length && !NOT_BLANK.test(before[i]!)) i++
    while (j < after.length && !NOT_BLANK.test(after[j]!)) j++
    if (i === before.length || j === after.length) return i === before.length && j === after.length
    if (before[i++] !== after[j++]) return false
  }
}
