import { AtIcon, Comment01Icon, SparklesIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { PaneIcon } from '@renderer/features/shell/panel-button'

/** What to do with the lines chosen in a diff: ask about them, comment on them or mention them. */
export function DiffSelectionBar({
  lines: [start, end],
  disabledReason,
  onAsk,
  onComment,
  onMention,
}: {
  lines: readonly [number, number]
  /** Why nothing can be sent now; null when it can. */
  disabledReason: string | null
  onAsk: () => void
  onComment: () => void
  onMention: () => void
}) {
  const { t } = useTranslation(['files', 'artifacts'])
  return (
    <div
      role="toolbar"
      aria-label={t('files:floatingChat.selectionToolbarLabel')}
      className="kp-lines"
      data-diff-selection-actions=""
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="kp-lines__btn"
        disabled={disabledReason !== null}
        title={disabledReason ?? t('files:diff.askAction')}
        data-diff-selection-ask=""
        onClick={onAsk}
      >
        <PaneIcon icon={SparklesIcon} size={13} />
        <span>{t('files:diff.askSelection')}</span>
      </button>
      <span className="kp-lines__sep" aria-hidden />
      <button
        type="button"
        className="kp-lines__btn"
        disabled={disabledReason !== null}
        title={disabledReason ?? t('artifacts:doc.comment')}
        data-diff-selection-comment=""
        onClick={onComment}
      >
        <PaneIcon icon={Comment01Icon} size={13} />
        <span>{t('artifacts:doc.comment')}</span>
      </button>
      <span className="kp-lines__sep" aria-hidden />
      <button
        type="button"
        className="kp-lines__btn"
        data-diff-selection-mention=""
        onClick={onMention}
      >
        <PaneIcon icon={AtIcon} size={13} />
        <span>
          {start === end
            ? t('files:diff.mentionLine', { line: start })
            : t('files:diff.mentionLines', { start, end })}
        </span>
      </button>
    </div>
  )
}
