// A comment on a passage goes as the passage in a Markdown blockquote with the comment after it.

import { fileQuote } from '@renderer/features/files/file-quote'
import { rootFileDisplayPath } from '@renderer/features/files/multi-root'
import type { DraftFileComment } from '../composer/drafts'
import { QUOTE_LIMIT, quoteBlock } from './quote-block'

export { QUOTE_LIMIT, quoteBlock }

export interface QuotableComment {
  passage: string
  comment: string
  file?: Omit<DraftFileComment, 'projectPath'> & { projectPath?: string | null }
}

/**
 * The message the composer sends with comments: each passage quoted with its comment after it, in
 * the order given, then the composer's text. Without comments, the text as it is.
 */
export function commentsMessage(comments: readonly QuotableComment[], text: string): string {
  if (comments.length === 0) return text
  const parts = comments.map((c) => {
    if (!c.file) return `${quoteBlock(c.passage)}\n\n${c.comment.trim()}`
    const { projectPath, root, path, startLine, endLine, text, prose, context } = c.file
    const lines: [number, number] | null =
      startLine === null || endLine === null ? null : [startLine, endLine]
    const shown = rootFileDisplayPath(root, path, projectPath ?? undefined)
    return [fileQuote(shown, { lines, text, prose }), context, c.comment.trim()]
      .filter(Boolean)
      .join('\n\n')
  })
  if (text.trim()) parts.push(text.trim())
  return parts.join('\n\n')
}

/** The quote a message starts with, without its markers, and the text after it. */
export function splitQuote(text: string): { quote: string; rest: string } | null {
  const lines = text.split('\n')
  let end = 0
  while (end < lines.length && lines[end]!.startsWith('>')) end++
  if (end === 0) return null
  const quote = lines
    .slice(0, end)
    .map((line) => line.replace(/^> ?/, ''))
    .join('\n')
    .trim()
  if (!quote) return null
  return {
    quote,
    rest: lines
      .slice(end)
      .join('\n')
      .replace(/^\s*\n/, ''),
  }
}
