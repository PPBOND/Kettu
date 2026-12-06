import type { ChangedFile, GitStatus } from '@shared/git'
import { hostPath } from '@renderer/lib/host-paths'
import { diffId, diffKey, openDiff, useFilesStore, type DiffTarget } from '@renderer/stores/files'
import { isPathWithinRepo, sameRepoPath } from '@renderer/stores/project-repos'
import type { OpenDocOptions } from '@renderer/stores/view'
import { projectRelative } from './sync'
import { peekFileDiff } from './use-git-data'

export interface OpenChangeDiffOptions extends OpenDocOptions {
  /** Owning panel project folder when `status.projectPath` is a nested or added repository. */
  panelProjectPath?: string
}

/** Computes a file's path relative to `panelProjectPath` when `repoRoot` is nested inside it. */
export function repoFileInProject(
  repoRoot: string,
  panelProjectPath: string,
  repoRelativePath: string,
): string | null {
  const direct = projectRelative(repoRoot, panelProjectPath, repoRelativePath)
  if (direct !== null) return direct
  if (!isPathWithinRepo(repoRoot, panelProjectPath)) return null
  const base = hostPath(panelProjectPath).replace(/\\/g, '/').replace(/\/+$/, '')
  const sub = hostPath(repoRoot).replace(/\\/g, '/').replace(/\/+$/, '')
  const relDir = sub.slice(base.length).replace(/^\/+/, '')
  return relDir ? `${relDir}/${repoRelativePath}` : repoRelativePath
}

export function changeDiffTarget(
  status: GitStatus,
  file: ChangedFile,
  commit: string | null,
  panelProjectPath?: string,
): { projectPath: string; target: DiffTarget } {
  const root = status.repo?.root ?? status.projectPath
  const isSubRepo = !!panelProjectPath && !sameRepoPath(status.projectPath, panelProjectPath)
  const targetProject = isSubRepo ? panelProjectPath : status.projectPath
  const repoPath = isSubRepo ? status.projectPath : undefined
  const target: DiffTarget = {
    path: file.path,
    oldPath: file.oldPath,
    ref: commit,
    projectFile:
      file.status === 'deleted'
        ? null
        : isSubRepo
          ? repoFileInProject(root, targetProject, file.path)
          : projectRelative(root, targetProject, file.path),
    ...(repoPath && { repoPath }),
  }
  return { projectPath: targetProject, target }
}

/** Shows a file's change, in the working tree or in a commit, in a diff tab. */
export function openChangeDiff(
  status: GitStatus,
  file: ChangedFile,
  commit: string | null,
  options: OpenChangeDiffOptions = { preview: true },
): void {
  const { panelProjectPath, ...docOptions } = options
  const { projectPath, target } = changeDiffTarget(status, file, commit, panelProjectPath)
  openDiff(projectPath, target, docOptions)
  // Prime a freshly created working-tree diff tab from an already-loaded inline preview so
  // switching to the full diff tab avoids a loading flash while the background refresh runs.
  if (commit === null) {
    const key = diffKey(projectPath, diffId(target))
    const cached = peekFileDiff(status.projectPath, file)
    if (cached && useFilesStore.getState().diffs[key]?.result === null) {
      useFilesStore.setState((s) =>
        s.diffs[key]?.result === null
          ? { diffs: { ...s.diffs, [key]: { ...s.diffs[key], result: cached } } }
          : s,
      )
    }
  }
}
