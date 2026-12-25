import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight01Icon, Folder01Icon, FolderOpenIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { ChangeStatus } from '@shared/git'
import { lazyPart } from '@renderer/components/lazy-part'
import { PartBoundary } from '@renderer/components/part-boundary'
import { Button } from '@renderer/components/ui/button'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@renderer/components/ui/resizable'
import { ChangeBadge } from '@renderer/features/files/change-badge'
import { FileTypeIcon } from '@renderer/features/files/file-type-icon'
import { Glyph } from '@renderer/features/shell/glyph'
import { cn } from '@renderer/lib/utils'

const VirtualRows = lazyPart(async () => ({
  default: (await import('@renderer/features/files/virtual-rows')).VirtualRows,
}))

interface ChangeFile {
  path: string
  status?: ChangeStatus
}

type Node =
  | { kind: 'folder'; name: string; path: string; children: Map<string, Node> }
  | { kind: 'file'; name: string; file: ChangeFile }

function changeTree(files: readonly ChangeFile[]): Map<string, Node> {
  const tree = new Map<string, Node>()
  for (const file of files) {
    const parts = file.path.split('/')
    const name = parts.pop()!
    let parent = tree
    let path = ''
    for (const part of parts) {
      path = path ? `${path}/${part}` : part
      const key = `folder:${part}`
      let node = parent.get(key)
      if (node?.kind !== 'folder') {
        node = { kind: 'folder', name: part, path, children: new Map() }
        parent.set(key, node)
      }
      parent = node.children
    }
    parent.set(`file:${name}`, { kind: 'file', name, file })
  }
  return tree
}

function visibleRows(tree: Map<string, Node>, closed: ReadonlySet<string>) {
  const rows: { node: Node; depth: number; parent: number | null }[] = []
  const walk = (children: Map<string, Node>, depth: number, parent: number | null) => {
    const sorted = [...children.values()].sort(
      (a, b) =>
        Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name),
    )
    for (const node of sorted) {
      const index = rows.push({ node, depth, parent }) - 1
      if (node.kind === 'folder' && !closed.has(node.path)) walk(node.children, depth + 1, index)
    }
  }
  walk(tree, 1, null)
  return rows
}

function ChangeTree({
  files,
  activePath,
  onSelect,
}: {
  files: readonly ChangeFile[]
  activePath: string | null
  onSelect: (path: string) => void
}) {
  const { t } = useTranslation('git')
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const tree = useMemo(() => changeTree(files), [files])
  const rows = useMemo(() => visibleRows(tree, closed), [tree, closed])
  const active = rows.findIndex(({ node }) => node.kind === 'file' && node.file.path === activePath)
  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  return (
    <>
      <h3 className="px-2 py-1.5 text-small font-medium text-secondary">
        {t('pane.changes.tree')}
      </h3>
      <PartBoundary fallback={null}>
        <VirtualRows
          count={rows.length}
          scrollTo={active >= 0 ? active : null}
          className="flex-1 px-1"
          role="tree"
          label={t('pane.changes.tree')}
          roving
          onRowKey={(index, event) => {
            const { node, parent } = rows[index]!
            if (event.key === 'ArrowLeft') {
              if (node.kind === 'folder' && !closed.has(node.path)) {
                toggle(node.path)
                event.preventDefault()
              } else return parent
            } else if (event.key === 'ArrowRight' && node.kind === 'folder') {
              if (!closed.has(node.path)) return index + 1
              toggle(node.path)
              event.preventDefault()
            }
            return null
          }}
        >
          {(index, tabIndex) => {
            const { node, depth } = rows[index]!
            const folder = node.kind === 'folder'
            const expanded = folder && !closed.has(node.path)
            const path = folder ? node.path : node.file.path
            return (
              <button
                key={`${node.kind}:${path}`}
                type="button"
                role="treeitem"
                tabIndex={tabIndex}
                aria-level={depth}
                aria-expanded={folder ? expanded : undefined}
                aria-selected={folder ? undefined : path === activePath}
                title={path}
                style={{ paddingInlineStart: `calc((${depth} - 1) * 0.75rem + 0.375rem)` }}
                className={cn(
                  'flex h-(--control-height) w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-small outline-none hover:bg-hover focus-visible:focus-ring',
                  !folder && path === activePath && 'bg-selected',
                )}
                onClick={() => (folder ? toggle(path) : onSelect(path))}
              >
                {folder ? (
                  <>
                    <Glyph
                      icon={ArrowRight01Icon}
                      size={12}
                      className={cn('shrink-0 text-tertiary', expanded && 'rotate-90')}
                    />
                    <Glyph
                      icon={expanded ? FolderOpenIcon : Folder01Icon}
                      size={15}
                      className="shrink-0 text-secondary"
                    />
                  </>
                ) : (
                  <FileTypeIcon path={path} className="ms-3 size-4 shrink-0" />
                )}
                <span className="flex-1 truncate">{node.name}</span>
                {!folder && node.file.status && <ChangeBadge status={node.file.status} />}
              </button>
            )
          }}
        </VirtualRows>
      </PartBoundary>
    </>
  )
}

export function ChangesWithTree({
  files,
  activePath,
  onSelect,
  children,
}: {
  files: readonly ChangeFile[]
  activePath: string | null
  onSelect: (path: string) => void
  children: ReactNode
}) {
  const { t } = useTranslation('git')
  const container = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  useEffect(() => {
    const element = container.current
    if (!element) return
    const measure = () => setWide(element.clientWidth >= 600)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const label = t('pane.changes.tree')
  const rail = (
    <ChangeTree
      files={files}
      activePath={activePath}
      onSelect={(path) => {
        setDrawerOpen(false)
        onSelect(path)
      }}
    />
  )

  return (
    <div ref={container} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {wide ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 min-w-0 flex-1">
          <ResizablePanel id="change-review-content" minSize={240} className="min-w-0">
            {children}
          </ResizablePanel>
          <ResizableHandle className="kp-rail-resizer" />
          <ResizablePanel
            id="change-review-tree"
            defaultSize="220px"
            minSize={160}
            maxSize={380}
            groupResizeBehavior="preserve-pixel-size"
          >
            <aside className="kp-rail" aria-label={label}>
              {rail}
            </aside>
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <>
          <div className="flex shrink-0 justify-end">
            <Button
              variant="quiet"
              size="xs"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(!drawerOpen)}
            >
              <Glyph icon={Folder01Icon} size={14} />
              {label}
            </Button>
          </div>
          <div className="relative min-h-0 flex-1">
            {children}
            {drawerOpen && (
              <aside className="kp-rail kp-rail--drawer" aria-label={label}>
                {rail}
              </aside>
            )}
          </div>
        </>
      )}
    </div>
  )
}
