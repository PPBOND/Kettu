import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { SelectedLineRange } from '@pierre/diffs'
import { Virtualizer } from '@pierre/diffs/react'
import { ArrowDown01Icon, ArrowUp01Icon, AtIcon, File01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { FileDiff } from '@shared/git'
import { Button } from '@renderer/components/ui/button'
import { SegmentedControl } from '@renderer/components/affect/segmented-control'
import { toast } from '@renderer/components/ui/toast'
import { LineCounts } from '@renderer/features/git/rows'
import { repoFileInProject } from '@renderer/features/git/open-change-diff'
import { PaneContext, PaneIcon, PanelButton } from '@renderer/features/shell/panel-button'
import { isMod } from '@renderer/lib/platform'
import { setDiffStyle, useDiffStyle, type DiffStyle } from '@renderer/stores/diff-style'
import {
  diffId,
  diffKey,
  openFile,
  showOpenDiff,
  useFilesStore,
  type DiffTarget,
  type DiffView,
} from '@renderer/stores/files'
import { addPreviewChatContext, usePreviewFloatingChat } from '@renderer/stores/preview-chat'
import { panelSession, type DocTab } from '@renderer/stores/view'
import { PathCopy } from './file-header'
import { hostFilePath, isMarkdownFile } from './file-location'
import type { AnchorRect } from './file-note-model'
import { stageFileComment, useNoteSendAvailability } from './file-note-send'
import { Lines, Notice, RenderedMarkdown } from './file-preview'
import { useDiffComment } from './diff-comment'
import { stepChange, useParsedDiff } from './diff-nav'
import {
  extractDiffSelectionContext,
  measureSelectedDiffLinesRect,
  readDiffDomSelection,
  type DiffDomSelection,
} from './diff-selection'
import { FilesDiff } from './files-diff'
import { mentionLines, selectedLines, type MentionMiss } from './mention-lines'
import { PreviewSelectionToolbar } from './preview-selection-toolbar'

const UNREAD: DiffView = { result: null, error: null }
const FROM_PANEL = { fromPanel: true }
type DiffViewMode = 'preview' | 'diff'

/**
 * A diff tab's content: its context bar, then a file's change, uncommitted against `HEAD` or at a
 * commit.
 */
export function DiffPreview({
  projectPath,
  panel,
  tab,
}: {
  projectPath: string
  panel?: string
  tab: Extract<DocTab, { kind: 'diff' }>
}) {
  const { path, oldPath, ref, projectFile, repoPath } = tab
  const view = useFilesStore((s) => s.diffs[diffKey(projectPath, diffId(tab))] ?? UNREAD)
  // Read as the tab shows: again after it was left, and after a restart brought it back.
  useEffect(() => {
    showOpenDiff(projectPath, { path, oldPath, ref, projectFile, ...(repoPath && { repoPath }) })
  }, [projectPath, path, oldPath, ref, projectFile, repoPath])
  return <DiffPreviewContent projectPath={projectPath} panel={panel} diff={tab} view={view} />
}

/** The full diff view, with its data supplied by a Git review or a standalone tab. */
export function DiffPreviewContent({
  projectPath,
  panel,
  diff,
  view,
  fullFile = false,
  retry,
}: {
  projectPath: string
  panel?: string
  diff: DiffTarget
  view: DiffView
  fullFile?: boolean
  retry?: () => void
}) {
  const { t } = useTranslation('files')
  const [mode, setMode] = useState<DiffViewMode>('preview')
  const { result, error } = view
  const textDiff = result && !result.binary && !result.tooLarge ? result : null
  const before = textDiff?.newText === null
  const snapshotPath = before ? (diff.oldPath ?? diff.path) : diff.path
  const markdown = isMarkdownFile(snapshotPath)
    ? (textDiff?.newText ?? textDiff?.oldText ?? null)
    : null
  const viewToggle = markdown !== null && (
    <SegmentedControl<DiffViewMode>
      aria-label={t('preview.view')}
      variant="tray"
      size="md"
      value={mode}
      onChange={setMode}
      options={[
        { value: 'preview', label: t('preview.preview') },
        { value: 'diff', label: t('diff.viewChanges') },
      ]}
    />
  )
  const drawn = textDiff && textDiff.oldText !== textDiff.newText ? textDiff : null
  return (
    <div className="kp-doc">
      {markdown !== null && mode === 'preview' ? (
        <>
          <Bar
            projectPath={projectPath}
            diff={diff}
            viewToggle={viewToggle}
            counts={before && <span className="kp-doc__ref">{t('diff.beforeSide')}</span>}
          />
          <div className="kp-doc__body" data-markdown-diff-preview="">
            <MarkdownSnapshot
              key={`${snapshotPath}\0${before}`}
              projectPath={projectPath}
              panel={panel}
              diff={diff}
              path={snapshotPath}
              before={before}
              text={markdown}
            />
          </div>
        </>
      ) : drawn ? (
        <Changes
          key={`${drawn.path}\0${diff.ref ?? ''}`}
          projectPath={projectPath}
          panel={panel}
          diff={diff}
          result={drawn}
          fullFile={fullFile}
          viewToggle={viewToggle}
        />
      ) : (
        <>
          <Bar projectPath={projectPath} diff={diff} viewToggle={viewToggle} />
          <div className="kp-doc__body">
            <Body result={result} error={error} retry={retry} />
          </div>
        </>
      )}
    </div>
  )
}

function pathInDiffProject(diff: DiffTarget, projectPath: string, path: string): string {
  return diff.repoPath
    ? (repoFileInProject(diff.repoPath, projectPath, path) ?? hostFilePath(diff.repoPath, path))
    : path
}

/** A review reads the text of the selected revision, independently of the file editor's buffer. */
function MarkdownSnapshot({
  projectPath,
  panel,
  diff,
  path,
  before,
  text,
}: {
  projectPath: string
  panel?: string
  diff: DiffTarget
  path: string
  before: boolean
  text: string
}) {
  const { t } = useTranslation('files')
  const sessionId = panel ? panelSession(panel) : null
  const availability = useNoteSendAvailability(sessionId)
  const working = diff.ref === null && !before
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
        const side = t(before ? 'diff.beforeSide' : 'diff.afterSide')
        stageFileComment(sessionId, {
          projectPath: working && diff.projectFile !== null ? projectPath : null,
          path: label,
          openPath: working ? (diff.projectFile ?? undefined) : undefined,
          passage,
          note,
          context: diff.ref
            ? t('diff.commentCommit', { side, ref: diff.ref })
            : t('diff.commentWorkingTree', { side }),
        })
      }}
    />
  )
}

/**
 * The diff's context bar: its path, the commit and line counts, and once a change is drawn the
 * unified or side by side switch and the change steps, then Open file.
 */
function Bar({
  projectPath,
  diff,
  counts,
  hunks = 0,
  scroller,
  layout = !!scroller,
  viewToggle,
}: {
  projectPath: string
  diff: DiffTarget
  counts?: ReactNode
  hunks?: number
  scroller?: RefObject<HTMLDivElement | null>
  layout?: boolean
  viewToggle?: ReactNode
}) {
  const { t } = useTranslation('files')
  // Where the last step went, among the runs of changed lines the diff draws.
  const [at, setAt] = useState<{ current: number; total: number } | null>(null)
  const step = (direction: 1 | -1): void => {
    if (scroller) setAt(stepChange(scroller, direction, at?.current ?? null))
  }
  return (
    <PaneContext
      tools={
        <>
          {viewToggle}
          {layout && <DiffStyleToggle />}
          {scroller && hunks > 0 && (
            <span className="kp-doc__hunks">
              <span className="px-1.5 tabular">
                {at ? t('diff.position', at) : t('diff.hunks', { count: hunks })}
              </span>
              <PanelButton label={t('diff.previous')} onClick={() => step(-1)}>
                <PaneIcon icon={ArrowUp01Icon} />
              </PanelButton>
              <PanelButton label={t('diff.next')} onClick={() => step(1)}>
                <PaneIcon icon={ArrowDown01Icon} />
              </PanelButton>
            </span>
          )}
          <PanelButton
            label={t('diff.openFile')}
            disabled={diff.projectFile === null}
            onClick={() =>
              diff.projectFile !== null && openFile(projectPath, diff.projectFile, null, FROM_PANEL)
            }
          >
            <PaneIcon icon={File01Icon} />
          </PanelButton>
        </>
      }
    >
      <PathCopy
        path={diff.path}
        shown={diff.oldPath ? `${diff.oldPath} → ${diff.path}` : diff.path}
      />
      {diff.ref && <span className="kp-doc__ref">{diff.ref.slice(0, 7)}</span>}
      {counts}
    </PaneContext>
  )
}

/** Between one column and the old and new file side by side, for every diff on this device. */
function DiffStyleToggle() {
  const { t } = useTranslation('files')
  const style = useDiffStyle((s) => s.style)
  return (
    <SegmentedControl<DiffStyle>
      aria-label={t('diff.style')}
      variant="tray"
      size="md"
      value={style}
      onChange={setDiffStyle}
      options={[
        { value: 'unified', label: t('diff.unified') },
        { value: 'split', label: t('diff.split') },
      ]}
    />
  )
}

function Body({ result, error, retry }: DiffView & { retry?: () => void }) {
  const { t } = useTranslation(['files', 'common'])
  if (error && !result)
    return (
      <Notice title={t('diff.failed')} description={error}>
        {retry && (
          <Button variant="outline" size="xs" onClick={retry}>
            {t('common:actions.retry')}
          </Button>
        )}
      </Notice>
    )
  if (!result) return <Lines />
  if (result.binary) {
    return <Notice title={t('preview.binaryTitle')} description={t('diff.binaryDescription')} />
  }
  if (result.tooLarge) {
    return <Notice title={t('diff.tooLargeTitle')} description={t('diff.tooLargeDescription')} />
  }
  return <Notice title={t('diff.sameTitle')} description={t('diff.sameDescription')} />
}

function Changes({
  projectPath,
  panel,
  diff,
  result,
  fullFile,
  viewToggle,
}: {
  projectPath: string
  panel?: string
  diff: DiffTarget
  result: FileDiff
  fullFile: boolean
  viewToggle?: ReactNode
}) {
  const { t } = useTranslation(['files', 'composer'])
  const bodyRef = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const floatingChat = usePreviewFloatingChat()
  const [lineAnchor, setLineAnchor] = useState<AnchorRect | null>(null)
  const [domSelection, setDomSelection] = useState<DiffDomSelection | null>(null)
  const displayPath = diff.projectFile ?? diff.path
  const [selection, setSelection] = useState<{
    result: FileDiff
    range: SelectedLineRange
  } | null>(null)
  const selected = selection?.result === result ? selection.range : null
  const [miss, setMiss] = useState<MentionMiss | null>(null)
  const onSelect = useCallback(
    (range: SelectedLineRange | null) => {
      setSelection(range ? { result, range } : null)
      if (range) setDomSelection(null)
      setMiss(null)
    },
    [result],
  )
  const inProject = (path: string) => pathInDiffProject(diff, projectPath, path)
  const comment = useDiffComment({
    panel,
    path: diff.projectFile ?? inProject(diff.path),
    oldPath: diff.oldPath ? inProject(diff.oldPath) : null,
    refName: diff.ref,
    oldText: result.oldText,
    newText: result.newText,
    selected,
    onClose: () => setSelection(null),
  })
  const fileDiff = useParsedDiff(result, comment.oldText, comment.newText ?? '')
  // Lines at a commit or in a held comment snapshot may differ from the working file.
  const mentionable = diff.ref === null && diff.projectFile !== null
  const lines = mentionable && comment.newText === result.newText ? selectedLines(selected) : null

  const lineContext = useMemo(
    () =>
      floatingChat.active && selected
        ? extractDiffSelectionContext(fileDiff, selected, displayPath)
        : null,
    [floatingChat.active, selected, fileDiff, displayPath],
  )

  const activeToolbar = useMemo(() => {
    if (!floatingChat.active || !floatingChat.sessionId) return null
    if (lineContext && lineAnchor) {
      return { context: lineContext, rect: lineAnchor }
    }
    if (domSelection) {
      return { context: domSelection.context, rect: domSelection.rect }
    }
    return null
  }, [floatingChat.active, floatingChat.sessionId, lineContext, lineAnchor, domSelection])

  // Track the viewport position of `@pierre/diffs` gutter line selections across renders and scrolls.
  useEffect(() => {
    if (!floatingChat.active || !selected) return
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        setLineAnchor(measureSelectedDiffLinesRect(scroller.current))
      })
    }
    measure()
    const el = scroller.current
    el?.addEventListener('scroll', measure, { capture: true, passive: true })
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(frame)
      el?.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [floatingChat.active, selected, fileDiff])

  // Track mouse/keyboard text selections inside `@pierre/diffs` shadow DOM while in fullscreen preview.
  useEffect(() => {
    if (!floatingChat.active) return
    const el = scroller.current
    if (!el) return
    let frame = 0
    const refresh = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const next = readDiffDomSelection(el, fileDiff, displayPath)
        setDomSelection(next)
      })
    }
    const onSelectionChange = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) {
        setDomSelection(null)
      }
    }
    const onScroll = () => {
      setDomSelection((prev) => (prev ? readDiffDomSelection(el, fileDiff, displayPath) : null))
    }
    el.addEventListener('mouseup', refresh)
    el.addEventListener('keyup', refresh)
    el.addEventListener('scroll', onScroll, { capture: true, passive: true })
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('mouseup', refresh)
      el.removeEventListener('keyup', refresh)
      el.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [floatingChat.active, fileDiff, displayPath])

  const clearSelection = useCallback(() => {
    setSelection(null)
    setLineAnchor(null)
    setDomSelection(null)
    window.getSelection()?.removeAllRanges()
  }, [])

  const attachToFloatingChat = useCallback(
    (expand: boolean) => {
      if (!floatingChat.active || !floatingChat.sessionId || !activeToolbar) return
      const { limitReached } = addPreviewChatContext(
        floatingChat.sessionId,
        activeToolbar.context,
        {
          panel: floatingChat.panel,
          expand,
          focus: true,
        },
      )
      if (limitReached) toast(t('files:floatingChat.contextLimit'))
      clearSelection()
    },
    [
      floatingChat.active,
      floatingChat.sessionId,
      floatingChat.panel,
      activeToolbar,
      clearSelection,
      t,
    ],
  )

  // Support Mod+L to quote the active diff selection directly into the floating chat.
  useEffect(() => {
    if (!floatingChat.active || !activeToolbar) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        clearSelection()
        return
      }
      if (isMod(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        attachToFloatingChat(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [floatingChat.active, activeToolbar, attachToFloatingChat, clearSelection])

  const mention = (): void => {
    if (!lines || diff.projectFile === null) return
    const missed = mentionLines(projectPath, diff.projectFile, lines, panel)
    setMiss(missed)
    if (!missed) setSelection(null)
  }
  const code = (
    <FilesDiff
      fileDiff={fileDiff}
      selected={selected}
      onSelect={onSelect}
      comments={comment.controls}
      expandUnchanged={fullFile}
    />
  )
  const scrollerClass =
    'relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-9 outline-none'

  return (
    <>
      <Bar
        projectPath={projectPath}
        diff={diff}
        hunks={fileDiff.hunks.length}
        scroller={fullFile ? undefined : scroller}
        layout
        viewToggle={viewToggle}
        counts={
          <LineCounts
            insertions={fileDiff.hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0)}
            deletions={fileDiff.hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0)}
            className="ml-1"
          />
        }
      />
      <div
        ref={bodyRef}
        className="kp-doc__body flex flex-col"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape' && (selected || domSelection)) {
            // Handled here, so neither the session nor fullscreen exit takes this Esc.
            event.preventDefault()
            clearSelection()
          }
        }}
      >
        {/* Focusable, so a click on a line focuses it and Esc reaches the handler above. */}
        {fullFile ? (
          <div
            ref={scroller}
            tabIndex={-1}
            data-selectable=""
            className="flex min-h-0 flex-1 flex-col"
          >
            <Virtualizer className={scrollerClass}>{code}</Virtualizer>
          </div>
        ) : (
          <div
            ref={scroller}
            tabIndex={-1}
            data-selectable=""
            data-diff-scroller=""
            className={scrollerClass}
          >
            {code}
          </div>
        )}
        {activeToolbar && (
          <PreviewSelectionToolbar
            rect={activeToolbar.rect}
            containerRef={bodyRef}
            onAskAgent={() => attachToFloatingChat(true)}
            onQuoteToChat={() => attachToFloatingChat(false)}
          />
        )}
        {!floatingChat.active &&
          (miss ? (
            <span className="kp-doc__hint" data-tone="error">
              {miss === 'full' ? t('composer:attachments.limit') : t('diff.noComposer')}
            </span>
          ) : lines ? (
            <button type="button" className="kp-lines" onClick={mention}>
              <PaneIcon icon={AtIcon} size={13} />
              {lines[0] === lines[1]
                ? t('diff.mentionLine', { line: lines[0] })
                : t('diff.mentionLines', { start: lines[0], end: lines[1] })}
            </button>
          ) : selected === null ? (
            <span className="kp-doc__hint">
              {mentionable ? t('diff.selectHint') : t('diff.atCommit')}
            </span>
          ) : null)}
      </div>
    </>
  )
}
