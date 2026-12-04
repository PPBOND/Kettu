import { useEffect, useMemo, useState } from 'react'
import { MinusSignIcon, PlusSignIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { ThreadEntry } from '@shared/thread'
import { Button } from '@renderer/components/ui/button'
import { Skeleton } from '@renderer/components/ui/skeleton'
import { readFilePreview } from '@renderer/features/files/file-hover-cache'
import { relativeToRoot } from '@renderer/features/files/file-location'
import { ReviewableDiff } from '@renderer/features/files/reviewable-diff'
import { ChangesWithTree } from '@renderer/features/git/change-tree'
import { Glyph } from '@renderer/features/shell/glyph'
import { PaneContext } from '@renderer/features/shell/panel-button'
import { errorMessage, host } from '@renderer/lib/host'
import { loadFullEntry, useThreadsStore } from '@renderer/stores/threads'
import type { DocTab } from '@renderer/stores/view'
import { turnChanges, type TurnChange } from '../turn-work'
import { turnDiffContexts, type TurnDiffContext } from './turn-diff-context'

const CONTEXT_STEP = 20

export function TurnReviewPane({
  sessionId,
  projectPath,
  tab,
}: {
  sessionId: string
  projectPath: string
  tab: Extract<DocTab, { kind: 'turnReview' }>
}) {
  const { t } = useTranslation(['session', 'git', 'common'])
  const entries = useThreadsStore(
    useShallow((s) => {
      const byId = s.replicas[sessionId]?.state?.byId
      return tab.toolIds.map((id) => byId?.[id])
    }),
  )
  const loading = useThreadsStore((s) => !s.replicas[sessionId]?.state)
  // A restored tab can point to a turn before the loaded part of the thread.
  const missing = useThreadsStore(
    useShallow((s) => {
      const byId = s.replicas[sessionId]?.state?.byId
      return byId ? tab.toolIds.filter((id) => !byId[id]) : []
    }),
  )
  const [retry, setRetry] = useState(0)
  const [older, setOlder] = useState<{
    ids: string[]
    attempt: number
    entries: Map<string, ThreadEntry>
    error: string | null
  } | null>(null)
  useEffect(() => {
    if (!missing.length) return
    let active = true
    void Promise.allSettled(
      missing.map((entryId) => host('sessions.entry', { sessionId, entryId })),
    ).then((results) => {
      if (!active) return
      const recovered = new Map<string, ThreadEntry>()
      let error = null
      for (const result of results) {
        if (result.status === 'fulfilled') recovered.set(result.value.id, result.value)
        else error ??= errorMessage(result.reason)
      }
      setOlder({ ids: missing, attempt: retry, entries: recovered, error })
    })
    return () => {
      active = false
    }
  }, [missing, retry, sessionId])
  const backfill = older?.ids === missing && older.attempt === retry ? older : null
  const changes = useMemo(() => {
    const all = turnChanges(entries.map((entry, i) => entry ?? older?.entries.get(tab.toolIds[i]!)))
    if (!tab.paths) return all
    const wanted = new Set(tab.paths)
    return all.filter((change) => wanted.has(change.path))
  }, [entries, older, tab.paths, tab.toolIds])
  const [selected, setSelected] = useState<string | null>(null)
  const current = changes.find((change) => change.path === selected) ?? changes[0]
  const tree = useMemo(
    () =>
      changes.map((change) => ({
        path: relativeToRoot(change.path, projectPath) ?? change.path,
        status: change.deleted
          ? ('deleted' as const)
          : change.diffs[0]?.type === 'diff' && change.diffs[0].oldText === null
            ? ('added' as const)
            : ('modified' as const),
      })),
    [changes, projectPath],
  )
  const currentIndex = current ? changes.indexOf(current) : -1
  const path = tree[currentIndex]?.path ?? null

  return (
    <section className="kp-doc" aria-label={t('changes.reviewTurn')} data-turn-review="">
      <PaneContext>{t('changes.files', { count: changes.length })}</PaneContext>
      {backfill?.error && (
        <div className="flex items-center gap-2 px-2 py-1.5 text-small">
          <span role="alert" className="min-w-0 truncate text-danger" title={backfill.error}>
            {backfill.error}
          </span>
          <Button variant="quiet" size="xs" onClick={() => setRetry((n) => n + 1)}>
            {t('common:actions.retry')}
          </Button>
        </div>
      )}
      {loading || (missing.length > 0 && !backfill && changes.length === 0) ? (
        <div className="px-2 py-2" aria-busy="true">
          <Skeleton className="h-3 w-2/3" />
        </div>
      ) : changes.length === 0 ? (
        <p className="px-2 py-2 text-small text-tertiary">{t('git:pane.changes.same')}</p>
      ) : (
        <ChangesWithTree
          files={tree}
          activePath={path}
          onSelect={(next) =>
            setSelected(changes[tree.findIndex((file) => file.path === next)]?.path ?? null)
          }
        >
          {current && path && (
            <div className="flex h-full min-h-0 min-w-0 flex-col">
              <h3
                className="shrink-0 truncate border-b border-subtle px-2 py-1.5 font-mono text-code-sm"
                title={path}
              >
                {path}
              </h3>
              <TurnFileDiff
                key={`${projectPath}\0${current.path}`}
                sessionId={sessionId}
                projectPath={projectPath}
                change={current}
                path={path}
              />
            </div>
          )}
        </ChangesWithTree>
      )}
    </section>
  )
}

function TurnFileDiff({
  sessionId,
  projectPath,
  change,
  path,
}: {
  sessionId: string
  projectPath: string
  change: TurnChange
  path: string
}) {
  const { t } = useTranslation(['git', 'common'])
  const needsFull = change.diffs.some((diff) => diff.type === 'digest')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<{ attempt: number; message: string } | null>(null)
  const [fileText, setFileText] = useState<string | null>(null)
  const entryIds = change.entryIds.join('\0')
  const relativePath = relativeToRoot(change.path, projectPath)
  useEffect(() => {
    if (!needsFull || !entryIds) return
    let active = true
    void Promise.all(entryIds.split('\0').map((id) => loadFullEntry(sessionId, id))).catch(
      (reason: unknown) => {
        if (active) setError({ attempt, message: errorMessage(reason) })
      },
    )
    return () => {
      active = false
    }
  }, [needsFull, entryIds, attempt, sessionId])

  useEffect(() => {
    if (needsFull || change.deleted || !relativePath) return
    let active = true
    void readFilePreview({ kind: 'project', projectPath, path: relativePath, asText: true }).then(
      (file) => {
        if (active) setFileText(file.kind === 'text' ? file.text : null)
      },
      () => {
        if (active) setFileText(null)
      },
    )
    return () => {
      active = false
    }
  }, [needsFull, change.deleted, projectPath, relativePath])

  const diffs = useMemo(
    () =>
      change.diffs
        .filter((diff) => diff.type === 'diff')
        .filter((diff) => (diff.oldText ?? '') !== diff.newText),
    [change.diffs],
  )
  const contexts = useMemo(
    () => (fileText !== null ? turnDiffContexts(diffs, fileText) : null),
    [diffs, fileText],
  )

  if (needsFull) {
    return error?.attempt === attempt ? (
      <div className="flex items-center gap-2 px-2 py-1.5 text-small">
        <span role="alert" className="min-w-0 truncate text-danger" title={error.message}>
          {error.message}
        </span>
        <Button variant="quiet" size="xs" onClick={() => setAttempt((n) => n + 1)}>
          {t('common:actions.retry')}
        </Button>
      </div>
    ) : (
      <div className="flex flex-col gap-2 px-2 py-2" aria-busy="true">
        <Skeleton className="h-3 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    )
  }

  if (diffs.length === 0)
    return <p className="px-2 py-2 text-small text-tertiary">{t('pane.changes.same')}</p>

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto overscroll-contain">
      {diffs.map((diff, index) => (
        <section key={index} className="shrink-0">
          {diffs.length > 1 && (
            <h4 className="px-2 py-1.5 text-small text-tertiary">
              {t('pane.changes.turnPart', { index: index + 1 })}
            </h4>
          )}
          <TurnDiffPart
            panel={sessionId}
            path={path}
            oldText={diff.oldText}
            newText={diff.newText}
            turnPart={index + 1}
            context={contexts?.[index]}
          />
        </section>
      ))}
    </div>
  )
}

function TurnDiffPart({
  context,
  ...diff
}: Pick<
  Parameters<typeof ReviewableDiff>[0],
  'panel' | 'path' | 'oldText' | 'newText' | 'turnPart'
> & {
  context?: TurnDiffContext
}) {
  const [above, setAbove] = useState(0)
  const [below, setBelow] = useState(0)

  const prefix =
    context && above
      ? context.above
          .split(/(?<=\n)/)
          .slice(-above)
          .join('')
      : ''
  const suffix =
    context && below
      ? context.below
          .split(/(?<=\n)/)
          .slice(0, below)
          .join('')
      : ''
  return (
    <>
      {context?.above && (
        <ContextToggle
          side="above"
          count={above}
          more={prefix !== context.above}
          setCount={setAbove}
        />
      )}
      <ReviewableDiff
        {...diff}
        oldText={context ? prefix + context.oldText + suffix : diff.oldText}
        newText={context ? prefix + context.newText + suffix : diff.newText}
        expandUnchanged={Boolean(context && (above > 0 || below > 0))}
      />
      {context?.below && (
        <ContextToggle
          side="below"
          count={below}
          more={suffix !== context.below}
          setCount={setBelow}
        />
      )}
    </>
  )
}

function ContextToggle({
  side,
  count,
  more,
  setCount,
}: {
  side: 'above' | 'below'
  count: number
  more: boolean
  setCount: (count: number) => void
}) {
  const { t } = useTranslation('git')
  const expanded = count > 0
  const label = t(`pane.changes.context.${side}.${expanded ? 'collapse' : 'expand'}`)
  return (
    <div className="flex items-center gap-1 border-y border-subtle bg-hover px-1">
      <Button
        type="button"
        size="xs"
        variant="quiet"
        aria-expanded={expanded}
        onClick={() => setCount(expanded ? 0 : CONTEXT_STEP)}
      >
        <Glyph icon={expanded ? MinusSignIcon : PlusSignIcon} size={14} />
        {label}
      </Button>
      {expanded && more && (
        <Button
          type="button"
          size="xs"
          variant="quiet"
          onClick={() => setCount(count + CONTEXT_STEP)}
        >
          <Glyph icon={PlusSignIcon} size={14} />
          {t(`pane.changes.context.${side}.more`)}
        </Button>
      )}
    </div>
  )
}
