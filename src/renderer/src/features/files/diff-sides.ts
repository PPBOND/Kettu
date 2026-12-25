// The two sides of a diff as a comment names them, and the Markdown one of them holds.

import type { TFunction } from 'i18next'
import { shortCommitRef } from '@shared/diff-ask'
import { isMarkdownPath } from '@shared/files'
import type { FileDiff } from '@shared/git'
import { repoFileInProject } from '@renderer/features/git/open-change-diff'
import type { DiffTarget } from '@renderer/stores/files'
import { hostFilePath } from './file-location'

export interface MarkdownSide {
  /** The side's path in its repository. */
  path: string
  /** The old side, which is all a deleted file has. */
  before: boolean
  text: string
}

/** The Markdown a diff's new side holds, or its old one when the file is gone. */
export function markdownSnapshot(diff: DiffTarget, result: FileDiff | null): MarkdownSide | null {
  if (!result || result.binary || result.tooLarge) return null
  const before = result.newText === null
  const path = before ? (diff.oldPath ?? diff.path) : diff.path
  const text = result.newText ?? result.oldText
  return text !== null && isMarkdownPath(path) ? { path, before, text } : null
}

export function pathInDiffProject(diff: DiffTarget, projectPath: string, path: string): string {
  return diff.repoPath
    ? (repoFileInProject(diff.repoPath, projectPath, path) ?? hostFilePath(diff.repoPath, path))
    : path
}

/** Which side and version of a file a comment on its diff is about. */
export function diffContext(t: TFunction<'files'>, diff: DiffTarget, before: boolean): string {
  const side = t(before ? 'diff.beforeSide' : 'diff.afterSide')
  return diff.ref && (before || !diff.toWorkingTree)
    ? t('diff.commentCommit', { side, ref: shortCommitRef(diff.ref) })
    : t('diff.commentWorkingTree', { side })
}
