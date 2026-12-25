import { useTranslation } from 'react-i18next'
import type { DiffAskTarget } from '@shared/diff-ask'
import type { DiffTarget } from '@renderer/stores/files'
import { diffContext, pathInDiffProject } from './diff-sides'
import { FileCommentCard } from './file-comment-pop'
import { stageFileComment } from './file-note-send'
import { lineRef } from './file-quote'
import { nameOf } from './paths'

/** Writes a comment on chosen lines of a diff into the session's composer. */
export function DiffLineComment({
  projectPath,
  sessionId,
  diff,
  target,
  disabledReason,
  onClose,
  onStaged,
}: {
  projectPath: string
  sessionId: string | null
  diff: DiffTarget
  target: DiffAskTarget
  /** Why no comment can be sent now; null when one can. */
  disabledReason: string | null
  onClose: () => void
  onStaged: () => void
}) {
  const { t } = useTranslation('files')
  const { lines, text } = target
  if (!lines) return null
  const before = target.side === 'deletions'
  const path =
    !before && diff.projectFile
      ? diff.projectFile
      : pathInDiffProject(diff, projectPath, before ? (diff.oldPath ?? diff.path) : diff.path)
  const side = t(before ? 'diff.beforeSide' : 'diff.afterSide')
  const label = (shown: string): string => `${lineRef(shown, [...lines])} · ${side}`
  return (
    <div className="kp-diff-comment" data-diff-comment="">
      <FileCommentCard
        label={label(nameOf(path))}
        title={label(path)}
        text={text}
        onCancel={onClose}
        onSubmit={(note) => {
          if (!sessionId) throw new Error(t('note.disabled.noSession'))
          if (disabledReason !== null) throw new Error(disabledReason)
          stageFileComment(sessionId, {
            path,
            passage: { lines: [...lines], text },
            note,
            context: diffContext(t, diff, before),
            label: label(path),
          })
          onClose()
          onStaged()
        }}
      />
    </div>
  )
}
