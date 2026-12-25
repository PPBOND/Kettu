import { useState } from 'react'
import type { DiffLineAnnotation, GetHoveredLineResult, SelectedLineRange } from '@pierre/diffs'
import { PlusSignIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { hunkTextToLines } from '@shared/diff-hunks'
import type { DiffHunk } from '@shared/thread'
import { Button } from '@renderer/components/ui/button'
import { toast } from '@renderer/components/ui/toast'
import { Glyph } from '@renderer/features/shell/glyph'
import { panelSession } from '@renderer/stores/view'
import { FileCommentCard } from './file-comment-pop'
import { stageFileComment, useNoteSendAvailability } from './file-note-send'
import { lineRef, type FilePassage } from './file-quote'
import { nameOf } from './paths'

interface DiffSelection {
  path: string
  lines: [number, number]
  text: string
  before: boolean
}

interface DiffCommentProps {
  panel?: string
  path: string
  oldPath?: string | null
  refName?: string | null
  turnPart?: number
  oldText: string | null
  newText: string | null
  /** The pieces of a recorded diff that says where they are, shown by the file's line numbers. */
  hunks?: readonly DiffHunk[]
  selected?: SelectedLineRange | null
  onClose?: () => void
}

export interface DiffCommentControls {
  renderGutterUtility?: (hovered: () => GetHoveredLineResult<'diff'> | undefined) => React.ReactNode
  lineAnnotations?: DiffLineAnnotation[]
  renderAnnotation?: () => React.ReactNode
}

export const DIFF_COMMENT_CSS = '[data-gutter-utility-slot]{z-index:1}'

function focusComment(element: HTMLDivElement | null) {
  if (!element) return
  // Pierre attaches the annotation slot after React mounts its children.
  const frame = requestAnimationFrame(() => element.querySelector('textarea')?.focus())
  return () => cancelAnimationFrame(frame)
}

/** The lines shown of one side, each run from the number of its first one. */
function shownLines(
  { oldText, newText, hunks }: DiffCommentProps,
  before: boolean,
): { start: number; lines: string[] }[] {
  if (hunks) {
    return hunks.map((hunk) => ({
      start: before ? hunk.oldStart : hunk.newStart,
      lines: hunkTextToLines(
        (before ? hunk.oldText : hunk.newText).replaceAll('\r\n', '\n'),
        hunk.atEnd === true,
      ),
    }))
  }
  const text = before ? oldText : newText
  return text === null ? [] : [{ start: 1, lines: text.split(/\r?\n/) }]
}

function selectedPassage(
  props: DiffCommentProps,
  selected: SelectedLineRange,
): DiffSelection | null {
  const { path, oldPath, newText } = props
  const before = (selected.side ?? selected.endSide) === 'deletions' || newText === null
  const last = Math.max(selected.start, selected.end)
  // A selection across two pieces of a file is of the one it ends in.
  const run = shownLines(props, before).find(
    ({ start, lines }) => last >= start && last < start + lines.length,
  )
  if (!run) return null
  const first = Math.max(run.start, Math.min(selected.start, selected.end))
  return {
    path: before ? (oldPath ?? path) : path,
    lines: [first, last],
    text: run.lines.slice(first - run.start, last - run.start + 1).join('\n'),
    before,
  }
}

export function useDiffComment(props: DiffCommentProps) {
  const { t } = useTranslation(['files', 'artifacts'])
  const sessionId = props.panel ? panelSession(props.panel) : null
  const availability = useNoteSendAvailability(sessionId)
  const [draft, setDraft] = useState<{
    selection: DiffSelection
    oldText: string | null
    newText: string | null
  } | null>(null)

  const controls: DiffCommentControls = {}
  const disabledHint = t(sessionId ? 'note.disabled.unavailable' : 'note.disabled.noSession')
  const open = (range: SelectedLineRange) => {
    if (draft || !availability.canSend) return
    if (range.side && range.endSide && range.side !== range.endSide) {
      toast(t('diff.commentOneSide'))
      return
    }
    const selection = selectedPassage(props, range)
    if (selection) setDraft({ selection, oldText: props.oldText, newText: props.newText })
  }
  if (props.panel && !draft) {
    controls.renderGutterUtility = (hovered) => (
      <Button
        type="button"
        size="icon-xs"
        className="size-5"
        aria-label={t('artifacts:doc.comment')}
        title={availability.canSend ? t('artifacts:doc.comment') : disabledHint}
        disabled={!availability.canSend}
        onClick={() => {
          const line = hovered()
          if (props.selected) open(props.selected)
          else if (line) open({ start: line.lineNumber, end: line.lineNumber, side: line.side })
        }}
      >
        <Glyph icon={PlusSignIcon} size={14} />
      </Button>
    )
  }
  if (draft) {
    const { path, lines, text, before } = draft.selection
    // Older sessions and provider edit tools can record a hunk without its file line offset.
    const passage: FilePassage = { lines: props.turnPart && !props.hunks ? null : lines, text }
    const side = t(before ? 'diff.beforeSide' : 'diff.afterSide')
    const tag = `${passage.lines ? lineRef(path, passage.lines) : path} · ${side}`
    const name = nameOf(path)
    const label = `${passage.lines ? lineRef(name, passage.lines) : name} · ${side}`
    const close = () => {
      setDraft((current) => (current === draft ? null : current))
      props.onClose?.()
    }
    controls.lineAnnotations = [{ side: before ? 'deletions' : 'additions', lineNumber: lines[1] }]
    controls.renderAnnotation = () => (
      <div
        ref={focusComment}
        className="sticky start-0 max-w-140 px-2 py-1.5 font-sans"
        data-diff-comment=""
      >
        <FileCommentCard
          label={label}
          title={tag}
          text={text}
          onCancel={close}
          onSubmit={(note) => {
            if (!sessionId) throw new Error(t('note.disabled.noSession'))
            if (!availability.canSend) throw new Error(disabledHint)
            const location = props.turnPart
              ? t('diff.commentTurn', { side, index: props.turnPart })
              : props.refName
                ? t('diff.commentCommit', { side, ref: props.refName })
                : t('diff.commentWorkingTree', { side })
            stageFileComment(sessionId, {
              path,
              passage,
              note,
              context: location,
              label: tag,
            })
            close()
          }}
        />
      </div>
    )
  }

  // Keep the rendered lines and the quote on the same snapshot while writing.
  const snapshot = draft ?? props
  return { controls, oldText: snapshot.oldText, newText: snapshot.newText }
}
