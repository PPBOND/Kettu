import { useLayoutEffect, useRef, useState } from 'react'
import { Comment01Icon } from '@hugeicons/core-free-icons'
import { motion, useReducedMotionConfig } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { Icon } from '@renderer/components/affect/app-shell'
import { Button } from '@renderer/components/affect/button'
import { COMMENT_CHARS } from '@shared/artifact-comments'
import { QUOTE_LIMIT } from '@renderer/features/session/entries/quote-block'
import { formatShortcut, isPlainEnter } from '@renderer/lib/platform'
import { sendErrorMessage } from '@renderer/lib/send-once'
import {
  clearReviewDraft,
  getReviewDraft,
  reviewDraftKey,
  setReviewDraft,
} from '@renderer/stores/file-reviews'
import { lineRef } from './file-quote'
import { nameOf } from './paths'

export interface AnchorBox {
  left: number
  top: number
  right: number
  bottom: number
}

export const FILE_COMMENT_WIDTH = 340
const GAP = 8
const EDGE = 10

interface FileCommentPopProps {
  panel: string
  /** Optional primary project path owning `panel`, used to remap drafts on rename/delete. */
  projectPath?: string
  /** Optional unique draft cache key (e.g. multi-root tab id); defaults to `path`. */
  draftPath?: string
  path: string
  range: [number, number]
  text: string
  at: AnchorBox
  onCancel: () => void
  onSubmit: (comment: string) => void
}

/**
 * Floating inline review composer anchored beside the gutter-selected lines. Clicking anywhere
 * outside it dismisses without losing the unfinished draft text for that line range.
 */
export function FileCommentPop({
  panel,
  projectPath,
  draftPath,
  path,
  range,
  text,
  at,
  onCancel,
  onSubmit,
}: FileCommentPopProps) {
  const [startLine, endLine] = range
  const draftKeyPath = draftPath ?? path
  const clear = () => clearReviewDraft(panel, draftKeyPath, startLine, endLine)
  return (
    <FileCommentCard
      key={reviewDraftKey(panel, draftKeyPath, startLine, endLine)}
      at={at}
      label={lineRef(nameOf(path), range)}
      title={lineRef(path, range)}
      text={text}
      initialBody={getReviewDraft(panel, draftKeyPath, startLine, endLine)}
      onDraftChange={(next) =>
        setReviewDraft(panel, draftKeyPath, startLine, endLine, next, projectPath)
      }
      onCancel={() => {
        clear()
        onCancel()
      }}
      onSubmit={(body) => {
        onSubmit(body)
        clear()
      }}
    />
  )
}

/** The file review card, either positioned at the gutter or laid out by its caller. */
export function FileCommentCard({
  at,
  label,
  title = label,
  text,
  hint = null,
  sends = false,
  placeholder,
  prose = false,
  initialBody = '',
  onDraftChange,
  onCancel,
  onSubmit,
}: {
  at?: AnchorBox
  label: string
  title?: string
  text: string
  /** Said under the field, such as that the comment waits its turn. */
  hint?: string | null
  sends?: boolean
  /** In place of the one for a passage or lines. */
  placeholder?: string
  prose?: boolean
  initialBody?: string
  onDraftChange?: (text: string) => void
  onCancel: () => void
  onSubmit: (comment: string) => void | Promise<void>
}) {
  const { t } = useTranslation(['files', 'artifacts'])
  const [body, setBody] = useState(initialBody)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotionConfig()
  const isSummary = text.length > QUOTE_LIMIT
  const prompt = placeholder ?? t(prose ? 'review.passagePlaceholder' : 'review.placeholder')

  useLayoutEffect(() => {
    const el = popRef.current
    const area = el?.offsetParent?.getBoundingClientRect()
    if (!el || !area || !at) return
    const width = Math.min(FILE_COMMENT_WIDTH, Math.max(220, area.width - EDGE * 2))
    el.style.setProperty('width', `${Math.round(width)}px`)
    const height = el.offsetHeight || 156
    const relTop = at.top - area.top
    const relBottom = at.bottom - area.top
    const relLeft = at.left - area.left
    const left = Math.min(Math.max(EDGE, relLeft + 12), Math.max(EDGE, area.width - width - EDGE))
    let top = relBottom + GAP
    if (top + height > area.height - EDGE) {
      top = relTop - height - GAP
    }
    top = Math.max(EDGE, Math.min(top, Math.max(EDGE, area.height - height - EDGE)))
    el.style.setProperty('left', `${Math.round(left)}px`)
    el.style.setProperty('top', `${Math.round(top)}px`)
    el.setAttribute('data-placed', '')
  }, [at])

  const submit = async () => {
    const trimmed = body.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(trimmed)
    } catch (reason) {
      setError(sendErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.div
      ref={popRef}
      role="dialog"
      data-file-comment-pop=""
      data-inline={!at || undefined}
      data-placed={!at ? '' : undefined}
      aria-label={t('files:review.addTitle', { target: label })}
      className="kp-review-pop"
      style={at ? undefined : { maxWidth: FILE_COMMENT_WIDTH }}
      initial={reduce ? false : { y: 6, opacity: 0 }}
      animate={{ y: 0, opacity: 1, transition: { duration: reduce ? 0 : 0.16 } }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        if (!busy) onCancel()
      }}
    >
      <div className="kp-review-pop__head">
        <span className="kp-review-pop__on">
          <Icon icon={Comment01Icon} size={14} />
          <span title={title}>{label}</span>
        </span>
        {text && (
          <span className="kp-review-pop__mode" data-summary={isSummary || undefined}>
            {t(
              isSummary
                ? 'review.summaryBadge'
                : prose
                  ? 'review.passageBadge'
                  : 'review.codeBadge',
              { chars: text.length },
            )}
          </span>
        )}
      </div>
      <textarea
        autoFocus
        value={body}
        rows={2}
        maxLength={at ? undefined : COMMENT_CHARS}
        placeholder={prompt}
        aria-label={prompt}
        onChange={(event) => {
          setBody(event.target.value)
          onDraftChange?.(event.target.value)
        }}
        onKeyDown={(event) => {
          if (isPlainEnter(event)) {
            event.preventDefault()
            event.stopPropagation()
            void submit()
          }
        }}
        className="kp-review-pop__field"
      />
      {error && (
        <p role="alert" className="text-small text-danger">
          {t('artifacts:comments.saveFailed', { error })}
        </p>
      )}
      {hint && !error && <p className="text-small text-tertiary">{hint}</p>}
      <div className="kp-review-pop__foot">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          {t('artifacts:comments.cancel')}
        </Button>
        <Button size="sm" disabled={!body.trim()} loading={busy} onClick={() => void submit()}>
          {sends ? t('artifacts:comments.comment') : t('files:review.addButton')}
          <kbd className="kp-review-pop__kbd">{formatShortcut('Enter')}</kbd>
        </Button>
      </div>
    </motion.div>
  )
}
