import { memo, useMemo } from 'react'
import type { FileDiffMetadata, SelectedLineRange } from '@pierre/diffs'
import { FileDiff, WorkerPoolContext } from '@pierre/diffs/react'
import { useCodeThemes } from '@renderer/features/session/markdown/code-themes'
import { getDiffsPool } from '@renderer/features/session/markdown/diff-pool'
import { useDark } from '@renderer/hooks/use-dark'
import { useDiffStyle } from '@renderer/stores/diff-style'
import { DIFF_COMMENT_CSS, type DiffCommentControls } from './diff-comment'
import { hunkHeader } from './hunk-header'

// @pierre/diffs mixes a changed row's tint into the background once more, which leaves a
// translucent tint all but invisible, so the tints are laid on as they are.
const TINTS_AS_GIVEN =
  '[data-line],[data-no-newline],[data-gutter-buffer],[data-column-number]{--mix-light:0%;--mix-dark:0%}'

// The folded lines between hunks as a flat strip across the diff, both columns of it side by side,
// rather than the library's rounded, inset bar, whose height, gaps and corners no variable sets.
const FLAT_SEPARATOR = [
  '[data-separator=line-info]{height:26px;margin-block:0;background-color:var(--diffs-bg-separator)}',
  '[data-separator=line-info] [data-separator-wrapper]{padding-inline:12px;column-gap:8px;grid-template-columns:auto 1fr;background-color:var(--diffs-bg-separator);border-radius:0}',
  '[data-separator=line-info] :is([data-expand-button],[data-separator-content]){border-radius:0}',
  '[data-separator=line-info] [data-expand-button]{min-width:16px;border:0}',
  '[data-separator=line-info] [data-separator-content]{padding:0}',
].join('')

// The hunk header sits on the first line, with the diff's 6px margin above it.
const CODE_SPACING = '[data-code]{padding-block:0 6px}'

/**
 * The Files pane's diff of a parsed change: unified or side by side as last chosen, a bar along each
 * changed line, the first hunk's header above, unchanged runs folded, lines selectable by their
 * numbers to mention them.
 */
function FilesDiffImpl({
  fileDiff,
  selected,
  onSelect,
  comments,
  expandUnchanged = false,
}: {
  fileDiff: FileDiffMetadata
  selected: SelectedLineRange | null
  onSelect: (range: SelectedLineRange | null) => void
  comments: DiffCommentControls
  expandUnchanged?: boolean
}) {
  const dark = useDark()
  const theme = useCodeThemes()
  const diffStyle = useDiffStyle((s) => s.style)
  const enableGutterUtility = Boolean(comments.renderGutterUtility)
  const options = useMemo(
    () => ({
      theme,
      themeType: dark ? ('dark' as const) : ('light' as const),
      diffStyle,
      overflow: 'scroll' as const,
      diffIndicators: 'bars' as const,
      hunkSeparators: 'line-info' as const,
      lineDiffType: 'word' as const,
      disableFileHeader: true,
      preferredHighlighter: 'shiki-js' as const,
      enableLineSelection: true,
      enableGutterUtility,
      expandUnchanged,
      onLineSelected: onSelect,
      unsafeCSS: TINTS_AS_GIVEN + FLAT_SEPARATOR + CODE_SPACING + DIFF_COMMENT_CSS,
    }),
    [dark, theme, diffStyle, onSelect, enableGutterUtility, expandUnchanged],
  )
  const pool = useMemo(() => getDiffsPool(), [])
  const first = fileDiff.hunks[0]
  return (
    <WorkerPoolContext.Provider value={pool}>
      {first && (
        <div className="files-diff-hunk mt-1.5 bg-hover px-3 py-0.5 font-mono text-disabled select-none">
          {hunkHeader(first)}
        </div>
      )}
      <FileDiff
        fileDiff={fileDiff}
        options={options}
        selectedLines={selected}
        lineAnnotations={comments.lineAnnotations}
        renderAnnotation={comments.renderAnnotation}
        renderGutterUtility={comments.renderGutterUtility}
        className="files-diff"
      />
    </WorkerPoolContext.Provider>
  )
}

export const FilesDiff = memo(FilesDiffImpl)
