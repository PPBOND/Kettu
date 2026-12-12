import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import {
  ArrowRight01Icon,
  ArrowLeft01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  File01Icon,
  LinkSquare02Icon,
  ViewIcon,
} from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { ChangedFile, GitStatus } from '@shared/git'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/components/ui/context-menu'
import { Skeleton } from '@renderer/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { ChangeBadge } from '@renderer/features/files/change-badge'
import { hostFilePath, isMarkdownFile } from '@renderer/features/files/file-location'
import { ReviewableDiff } from '@renderer/features/files/reviewable-diff'
import { Glyph } from '@renderer/features/shell/glyph'
import { cn } from '@renderer/lib/utils'
import {
  openGitDialog,
  setLeftOut,
  takeCommitAsk,
  updateCommitBox,
  useGitStore,
} from '@renderer/stores/git'
import { diffId, openFile } from '@renderer/stores/files'
import { useViewStore } from '@renderer/stores/view'
import { ChangesWithTree } from '../change-tree'
import { changeDiffTarget, openChangeDiff, repoFileInProject } from '../open-change-diff'
import { ErrorRow, LineBar, LineCounts, PartHead, Count } from '../rows'
import { projectRelative } from '../sync'
import { sameRepoPath } from '@renderer/stores/project-repos'
import { type Loaded, useFileDiff } from '../use-git-data'
import { committable, leftOutExcept, tickState, toggled } from './commit-selection'
import { prepareInlineDiff, pruneExpandedPaths, toggleExpandedPath } from './inline-diff-model'

const NO_PATHS: readonly string[] = []
const EMPTY_OPEN: ReadonlySet<string> = new Set()
const FullDiff = lazy(async () => ({
  default: (await import('@renderer/features/files/diff-preview')).DiffPreviewContent,
}))

// Opening a full diff or file from a row keeps a dedicated tab right after the Git tab.
const KEPT = { fromPanel: true }

/** The working tree's changed files, ticked for the next commit; each row expands its diff inline. */
export function ChangesPage({
  panel,
  panelProjectPath,
  status,
  changes,
  textarea,
  onRequestStash,
}: {
  /** The side panel the pane shows in, whose row the diffs open in. */
  panel: string
  /** Owning panel project folder when `status.projectPath` is a nested or added repository. */
  panelProjectPath?: string
  status: GitStatus
  changes: Loaded<ChangedFile[]>
  /** The commit box's field, which an opener's wish for the box focuses. */
  textarea: RefObject<HTMLTextAreaElement | null>
  /** Opens the inline Stash save composer in the Changes tab. */
  onRequestStash?: () => void
}) {
  const { t } = useTranslation('git')
  const { projectPath } = status
  const ownerFolder = panelProjectPath ?? projectPath
  const isSubRepo = !sameRepoPath(projectPath, ownerFolder)
  const { data, error } = changes
  const leftOut = useGitStore((s) => s.leftOut[projectPath] ?? NO_PATHS)
  const ask = useGitStore((s) => s.commitAsk[projectPath])
  const running = useGitStore((s) => s.running[projectPath] ?? null)
  // The change the panel's diff tab shows or showed last, whose row is marked.
  const shown = useViewStore((s) => s.sideDoc[panel])
  const blocked = !!status.operation || status.changes.conflicted > 0
  const [expandedState, setExpandedState] = useState<{
    projectPath: string
    paths: ReadonlySet<string>
    active: string | null
  }>(() => ({ projectPath, paths: EMPTY_OPEN, active: null }))
  const list = useRef<HTMLDivElement>(null)
  const listPosition = useRef<{ projectPath: string; top: number } | null>(null)
  const [review, setReview] = useState<{ projectPath: string; path: string } | null>(null)

  // An opener, such as the popover's Commit…, picks the files and takes the box's focus.
  useEffect(() => {
    if (!data || !ask) return
    const taken = takeCommitAsk(projectPath)
    if (!taken) return
    setLeftOut(projectPath, leftOutExcept(data, taken.only))
    updateCommitBox(projectPath, { andPush: taken.andPush })
    requestAnimationFrame(() => textarea.current?.focus())
  }, [data, ask, projectPath, textarea])

  const files = useMemo(
    () =>
      (data ?? []).toSorted((a, b) => +(b.status === 'conflicted') - +(a.status === 'conflicted')),
    [data],
  )
  const expandedPaths = useMemo(() => {
    const current = expandedState.projectPath === projectPath ? expandedState.paths : EMPTY_OPEN
    return pruneExpandedPaths(current, files)
  }, [expandedState, projectPath, files])
  const reviewed =
    review?.projectPath === projectPath
      ? files.find((file) => file.path === review.path)
      : undefined
  useLayoutEffect(() => {
    if (!reviewed && list.current && listPosition.current?.projectPath === projectPath) {
      list.current.scrollTop = listPosition.current.top
    }
  }, [projectPath, reviewed])

  if (!data) {
    return error ? (
      <div className="px-1">
        <ErrorRow message={error} />
      </div>
    ) : (
      <Loading />
    )
  }
  if (files.length === 0) {
    return (
      <div className="grid flex-1 place-items-center content-center gap-1.5 px-6 py-10 text-center">
        <span className="grid size-10 place-items-center rounded-xl bg-subtle text-icon">
          <Glyph icon={CheckmarkCircle02Icon} size={18} />
        </span>
        <b className="text-row font-semibold">{t('pane.changes.emptyTitle')}</b>
        <p className="max-w-72 text-small text-tertiary">{t('pane.changes.emptyText')}</p>
      </div>
    )
  }

  const conflicted = files.filter((file) => file.status === 'conflicted')
  const clean = committable(files)
  const state = tickState(files, leftOut)
  const insertions = clean.reduce((n, file) => n + (file.insertions ?? 0), 0)
  const deletions = clean.reduce((n, file) => n + (file.deletions ?? 0), 0)
  const ticked = clean.filter((file) => !leftOut.includes(file.path))
  const active = expandedState.projectPath === projectPath ? expandedState.active : null
  const showFile = (path: string): void => {
    setExpandedState((prev) => {
      const base =
        prev.projectPath === projectPath ? pruneExpandedPaths(prev.paths, files) : EMPTY_OPEN
      return {
        projectPath,
        paths: toggleExpandedPath(base, path),
        active: path,
      }
    })
  }
  const openReview = (path: string) => {
    if (list.current) listPosition.current = { projectPath, top: list.current.scrollTop }
    setReview({ projectPath, path })
  }

  const entries = !reviewed && (
    <div
      ref={list}
      className="flex h-full min-h-0 min-w-0 flex-col gap-0.5 overflow-y-auto overscroll-contain"
    >
      {conflicted.length > 0 && (
        <>
          <PartHead>
            <span className="text-danger">{t('pane.changes.conflicts')}</span>
            <Count>{conflicted.length}</Count>
          </PartHead>
          {conflicted.map((file) => (
            <FileEntry
              key={file.path}
              panel={panel}
              status={status}
              panelProjectPath={isSubRepo ? ownerFolder : undefined}
              file={file}
              ticked={false}
              expanded={expandedPaths.has(file.path)}
              shown={
                active === file.path ||
                shown ===
                  `diff:${diffId({ path: file.path, ref: null, ...(isSubRepo && { repoPath: projectPath }) })}`
              }
              onTick={() => {}}
              onToggle={() => showFile(file.path)}
              onPreview={isMarkdownFile(file.path) ? () => openReview(file.path) : undefined}
              blocked={blocked}
            />
          ))}
        </>
      )}
      {clean.length > 0 && (
        <>
          <div className="mt-1 mb-0.5 flex h-7 items-center gap-2 px-2 text-small text-tertiary">
            <Checkbox
              checked={state === 'all'}
              indeterminate={state === 'some'}
              aria-label={t('pane.changes.tickAll')}
              onCheckedChange={() =>
                setLeftOut(projectPath, state === 'all' ? clean.map((f) => f.path) : [])
              }
            />
            <span className="font-medium text-primary">
              {t('timeline.files', { count: clean.length })}
            </span>
            <LineCounts insertions={insertions} deletions={deletions} />
            <span className="flex-1" />
            {onRequestStash && (
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <Button
                    variant="quiet"
                    size="xs"
                    disabled={blocked || status.head.oid === null || running !== null}
                    onClick={onRequestStash}
                    className="text-secondary hover:text-primary"
                  >
                    {t('pane.stash.save')}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {blocked
                    ? t('pane.changes.discardBlocked')
                    : status.head.oid === null
                      ? t('pane.stash.noCommits')
                      : running !== null
                        ? t('sync.waiting')
                        : t('pane.stash.saveTooltip')}
                </TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger render={<span className="inline-flex" />}>
                <Button
                  variant="quiet"
                  size="xs"
                  disabled={ticked.length === 0 || blocked}
                  onClick={() =>
                    openGitDialog(projectPath, {
                      kind: 'discard',
                      paths: ticked.map((f) => f.path),
                    })
                  }
                  className="text-danger hover:text-danger"
                >
                  {t('pane.changes.discard')}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {blocked ? t('pane.changes.discardBlocked') : t('pane.changes.discardTicked')}
              </TooltipContent>
            </Tooltip>
          </div>
          {clean.map((file) => (
            <FileEntry
              key={file.path}
              panel={panel}
              status={status}
              panelProjectPath={isSubRepo ? ownerFolder : undefined}
              file={file}
              ticked={!leftOut.includes(file.path)}
              expanded={expandedPaths.has(file.path)}
              shown={
                active === file.path ||
                shown ===
                  `diff:${diffId({ path: file.path, ref: null, ...(isSubRepo && { repoPath: projectPath }) })}`
              }
              onTick={(on) => setLeftOut(projectPath, toggled(leftOut, file.path, on))}
              onToggle={() => showFile(file.path)}
              onPreview={isMarkdownFile(file.path) ? () => openReview(file.path) : undefined}
              blocked={blocked}
            />
          ))}
        </>
      )}
    </div>
  )
  return (
    <ChangesWithTree
      key={projectPath}
      files={files}
      activePath={reviewed?.path ?? active}
      onSelect={openReview}
    >
      {reviewed ? (
        <div className="flex h-full min-h-0 min-w-0 flex-col" data-git-file-review="">
          <div className="flex shrink-0 border-b border-subtle px-1">
            <Button variant="quiet" size="xs" onClick={() => setReview(null)}>
              <Glyph icon={ArrowLeft01Icon} size={14} />
              {t('pane.changes.backToList')}
            </Button>
          </div>
          <WorkingTreeReview
            key={reviewed.path}
            panel={panel}
            panelProjectPath={panelProjectPath}
            status={status}
            file={reviewed}
          />
        </div>
      ) : (
        entries
      )}
    </ChangesWithTree>
  )
}

function WorkingTreeReview({
  panel,
  panelProjectPath,
  status,
  file,
}: {
  panel: string
  panelProjectPath?: string
  status: GitStatus
  file: ChangedFile
}) {
  const { data: result, error, retry } = useFileDiff(status.projectPath, file, true)
  const { projectPath, target } = changeDiffTarget(status, file, null, panelProjectPath)
  return (
    <Suspense fallback={<Loading />}>
      <FullDiff
        projectPath={projectPath}
        panel={panel}
        diff={target}
        view={{ result, error }}
        retry={retry}
        fullFile
      />
    </Suspense>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-1.5 px-2" aria-busy="true">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex h-8 items-center gap-2.5">
          <Skeleton className="size-4" />
          <Skeleton className="h-3 flex-1" style={{ maxWidth: `${72 - i * 9}%` }} />
        </div>
      ))}
    </div>
  )
}

/** One changed file: its tick, name and line counts, with an inline diff below while expanded. */
function FileEntry({
  panel,
  status,
  panelProjectPath,
  file,
  ticked,
  expanded,
  shown,
  onTick,
  onToggle,
  onPreview,
  blocked,
}: {
  panel: string
  status: GitStatus
  panelProjectPath?: string
  file: ChangedFile
  ticked: boolean
  expanded: boolean
  /** The panel's diff tab shows this file's change. */
  shown: boolean
  onTick: (on: boolean) => void
  onToggle: () => void
  onPreview?: () => void
  blocked: boolean
}) {
  const { t } = useTranslation('git')
  const panelId = useId()
  const slash = file.path.lastIndexOf('/')
  const name = file.path.slice(slash + 1)
  // The two folders nearest the file say enough; the tooltip has the whole path.
  const folder = slash < 0 ? '' : file.path.slice(0, slash).split('/').slice(-2).join('/')
  const conflicted = file.status === 'conflicted'
  const root = status.repo?.root ?? status.projectPath
  const targetFolder = panelProjectPath ?? status.projectPath
  const inProject =
    file.status === 'deleted'
      ? null
      : panelProjectPath
        ? repoFileInProject(root, panelProjectPath, file.path)
        : projectRelative(root, status.projectPath, file.path)
  const openDiffTab = (): void =>
    openChangeDiff(status, file, null, panelProjectPath ? { ...KEPT, panelProjectPath } : KEPT)
  const openProjectFile = (): void => {
    if (inProject !== null) openFile(targetFolder, inProject, null, KEPT)
  }
  const discardFile = (): void => {
    openGitDialog(status.projectPath, { kind: 'discard', paths: [file.path] })
  }

  return (
    <div
      data-file-entry={file.path}
      data-expanded={expanded || undefined}
      aria-current={shown || undefined}
      className={cn(
        'group/file rounded-xl transition-colors',
        expanded && 'my-1 bg-card shadow-card',
      )}
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div
              className={cn(
                'flex h-8 items-center gap-2 rounded-xl px-2 transition-colors',
                !expanded && 'focus-within:bg-hover hover:bg-hover',
                shown && !expanded && 'bg-selected',
              )}
            />
          }
        >
          <Checkbox
            checked={ticked}
            disabled={conflicted}
            aria-label={t('pane.changes.tick', { name })}
            onCheckedChange={onTick}
          />
          <button
            type="button"
            aria-expanded={onPreview ? undefined : expanded}
            aria-controls={onPreview ? undefined : panelId}
            aria-label={t(
              onPreview
                ? 'pane.changes.previewMarkdown'
                : expanded
                  ? 'pane.changes.collapseDiff'
                  : 'pane.changes.expandDiff',
              { name },
            )}
            title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
            onClick={onPreview ?? onToggle}
            className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:focus-ring"
          >
            <Glyph
              icon={onPreview ? ViewIcon : ArrowRight01Icon}
              size={12}
              className={cn(
                'shrink-0 text-placeholder transition-transform duration-(--duration-fast) motion-reduce:transition-none',
                expanded && !onPreview && 'rotate-90 text-secondary',
              )}
            />
            <ChangeBadge status={file.status} />
            <span className="min-w-0 shrink truncate text-ui text-primary">{name}</span>
            <span className="min-w-0 flex-1 truncate text-small text-tertiary">{folder}</span>
          </button>
          <span
            className={cn(
              'hidden shrink-0 items-center group-focus-within/file:flex group-hover/file:flex',
              expanded && 'flex',
            )}
          >
            <RowAction
              label={t('pane.changes.openDiffTab')}
              icon={LinkSquare02Icon}
              onClick={openDiffTab}
            />
            {inProject !== null && (
              <RowAction
                label={t('pane.changes.openInFiles')}
                icon={File01Icon}
                onClick={openProjectFile}
              />
            )}
            {!conflicted && (
              <RowAction
                label={t('pane.changes.discardFile')}
                icon={Delete02Icon}
                disabled={blocked}
                onClick={discardFile}
              />
            )}
          </span>
          {conflicted ? (
            <span className="inline-flex h-4.5 shrink-0 items-center rounded-full bg-danger/11 px-1.75 text-caption font-medium text-danger">
              {t('popover.conflict')}
            </span>
          ) : (
            <>
              <LineCounts insertions={file.insertions} deletions={file.deletions} />
              {!expanded && file.insertions !== null && file.deletions !== null && (
                <span className="group-focus-within/file:hidden group-hover/file:hidden">
                  <LineBar insertions={file.insertions} deletions={file.deletions} />
                </span>
              )}
            </>
          )}
        </ContextMenuTrigger>
        <ContextMenuContent>
          {onPreview && (
            <ContextMenuItem onClick={onPreview}>
              <Glyph icon={ViewIcon} size={14} />
              {t('pane.changes.previewMarkdown', { name })}
            </ContextMenuItem>
          )}
          <ContextMenuItem onClick={onToggle}>
            <Glyph icon={ArrowRight01Icon} size={14} className={cn(expanded && 'rotate-90')} />
            {t(expanded ? 'pane.changes.collapseInline' : 'pane.changes.expandInline')}
          </ContextMenuItem>
          <ContextMenuItem onClick={openDiffTab}>
            <Glyph icon={LinkSquare02Icon} size={14} />
            {t('pane.changes.openDiffTab')}
          </ContextMenuItem>
          {inProject !== null && (
            <ContextMenuItem onClick={openProjectFile}>
              <Glyph icon={File01Icon} size={14} />
              {t('pane.changes.openInFiles')}
            </ContextMenuItem>
          )}
          {!conflicted && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" disabled={blocked} onClick={discardFile}>
                <Glyph icon={Delete02Icon} size={14} />
                {t('pane.changes.discardFile')}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {expanded && (
        <InlineDiff
          id={panelId}
          name={name}
          panel={panel}
          status={status}
          file={file}
          targetFolder={targetFolder}
          onOpenTab={openDiffTab}
        />
      )}
    </div>
  )
}

function RowAction({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string
  icon: typeof Delete02Icon
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="quiet"
            size="icon-xs"
            aria-label={label}
            disabled={disabled}
            onClick={(event) => {
              event.stopPropagation()
              onClick()
            }}
            className="text-tertiary"
          />
        }
      >
        <Glyph icon={icon} size={13} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Lazily loaded, height-capped scrollable inline diff preview shown directly below a file row. */
function InlineDiff({
  id,
  name,
  panel,
  status,
  file,
  targetFolder,
  onOpenTab,
}: {
  id: string
  name: string
  panel: string
  status: GitStatus
  file: ChangedFile
  targetFolder: string
  onOpenTab: () => void
}) {
  const { t } = useTranslation('git')
  const { data, error, retry } = useFileDiff(status.projectPath, file, true)
  const view = useMemo(() => prepareInlineDiff(file, data, error), [file, data, error])

  let body
  if (view.kind === 'loading') {
    body = (
      <div className="flex flex-col gap-1.5 px-3 py-3" aria-busy="true">
        <Skeleton className="h-3 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="h-3 w-3/4" />
      </div>
    )
  } else if (view.kind === 'error') {
    body = (
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <ErrorRow message={view.error} />
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="xs" onClick={retry}>
            {t('pane.changes.retry')}
          </Button>
          <Button variant="quiet" size="xs" onClick={onOpenTab}>
            {t('pane.changes.openFullDiff')}
          </Button>
        </div>
      </div>
    )
  } else if (view.kind !== 'diff') {
    const message =
      view.kind === 'binary'
        ? t('pane.changes.binary')
        : view.kind === 'too-large'
          ? t('pane.changes.tooLarge')
          : view.kind === 'renamed-only'
            ? t('pane.changes.renamedOnly', { oldPath: view.oldPath })
            : view.kind === 'empty-added'
              ? t('pane.changes.emptyAdded')
              : view.kind === 'empty-deleted'
                ? t('pane.changes.emptyDeleted')
                : t('pane.changes.same')
    body = (
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
        <p className="min-w-0 text-small text-tertiary [overflow-wrap:anywhere]">{message}</p>
        <Button variant="quiet" size="xs" onClick={onOpenTab} className="shrink-0">
          {t('pane.changes.openFullDiff')}
        </Button>
      </div>
    )
  } else {
    const repoRoot = status.repo?.root ?? status.projectPath
    const commentPath = (path: string) =>
      repoFileInProject(repoRoot, targetFolder, path) ?? hostFilePath(repoRoot, path)
    body = (
      <>
        {file.oldPath && file.oldPath !== file.path && (
          <div
            className="truncate border-b border-subtle bg-subtle/60 px-3 py-1 font-mono text-code-sm text-tertiary"
            title={`${file.oldPath} → ${file.path}`}
          >
            {file.oldPath} → {file.path}
          </div>
        )}
        {error && (
          <div className="flex items-center justify-between gap-2 border-b border-subtle bg-danger/8 px-3 py-1">
            <span className="min-w-0 truncate text-small text-danger" title={error}>
              {error.split('\n')[0]}
            </span>
            <Button variant="quiet" size="xs" onClick={retry} className="shrink-0">
              {t('pane.changes.retry')}
            </Button>
          </div>
        )}
        <ReviewableDiff
          panel={panel}
          path={commentPath(file.path)}
          displayPath={file.path}
          oldPath={file.oldPath ? commentPath(file.oldPath) : null}
          oldText={view.oldText}
          newText={file.status === 'deleted' ? null : view.newText}
          inline
        />
        {view.truncated && (
          <div className="flex items-center justify-between gap-2 border-t border-subtle bg-subtle/60 px-3 py-1.5 text-small text-tertiary">
            <span className="min-w-0 truncate">
              {view.totalLines !== null
                ? t('pane.changes.truncated', {
                    shown: view.shownLines,
                    total: view.totalLines,
                  })
                : t('pane.changes.truncatedGeneric')}
            </span>
            <Button variant="quiet" size="xs" onClick={onOpenTab} className="shrink-0">
              {t('pane.changes.openFullDiff')}
            </Button>
          </div>
        )}
      </>
    )
  }

  return (
    <div
      id={id}
      role="region"
      aria-label={t('pane.changes.inlineDiffRegion', { name })}
      data-inline-diff={file.path}
      className="overflow-hidden rounded-b-xl border-t border-subtle"
    >
      {body}
    </div>
  )
}
