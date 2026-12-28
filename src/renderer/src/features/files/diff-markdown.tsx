import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '@renderer/components/affect/segmented-control'
import { diffId, type DiffTarget } from '@renderer/stores/files'
import { panelSession } from '@renderer/stores/view'
import { diffContext, pathInDiffProject, type MarkdownSide } from './diff-sides'
import { stageFileComment, useNoteSendAvailability } from './file-note-send'
import { RenderedMarkdown } from './file-preview'

export type DiffViewMode = 'preview' | 'diff'

/** Between how a Markdown file reads and its changes. */
export function DiffViewToggle({
  mode,
  onChange,
}: {
  mode: DiffViewMode
  onChange: (mode: DiffViewMode) => void
}) {
  const { t } = useTranslation('files')
  return (
    <SegmentedControl<DiffViewMode>
      aria-label={t('preview.view')}
      variant="tray"
      size="md"
      value={mode}
      onChange={onChange}
      options={[
        { value: 'preview', label: t('preview.preview') },
        { value: 'diff', label: t('diff.viewChanges') },
      ]}
    />
  )
}

/** A review reads the text of the selected revision, independently of the file editor's buffer. */
export function MarkdownSnapshot({
  projectPath,
  panel,
  diff,
  snapshot: { path, before, text },
}: {
  projectPath: string
  panel?: string
  diff: DiffTarget
  snapshot: MarkdownSide
}) {
  const { t } = useTranslation('files')
  const sessionId = panel ? panelSession(panel) : null
  const availability = useNoteSendAvailability(sessionId)
  const working = (diff.ref === null || !!diff.toWorkingTree) && !before
  const previewRoot = diff.projectFile !== null ? projectPath : diff.repoPath
  const previewPath = diff.projectFile ?? path
  // Relative images are reads of the working tree; historical text cannot borrow those bytes.
  const preview = useMemo(
    () => (working && previewRoot ? { projectPath: previewRoot, path: previewPath } : null),
    [previewPath, previewRoot, working],
  )
  const label = (before ? null : diff.projectFile) ?? pathInDiffProject(diff, projectPath, path)
  return (
    <RenderedMarkdown
      viewKey={`${projectPath}\0${panel ?? ''}\0diff:${diffId(diff)}\0${before}`}
      text={text}
      preview={preview}
      path={label}
      sessionId={sessionId}
      agent={null}
      canComment={availability.canSend}
      onComment={async (passage, note) => {
        if (!sessionId) throw new Error(t('note.disabled.noSession'))
        if (!availability.canSend) throw new Error(t('note.disabled.unavailable'))
        stageFileComment(sessionId, {
          projectPath: working && diff.projectFile !== null ? projectPath : null,
          path: label,
          passage,
          note,
          context: diffContext(t, diff, before),
        })
      }}
    />
  )
}
