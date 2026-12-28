// Whether a file or a diff read again says anything new, so that what is shown of it can stay.

import type { FileContent } from '@shared/files'
import type { FileDiff } from '@shared/git'

/** Whether `patch` gives any field of `now` another value. */
export function changesAny<T extends object>(now: T, patch: Partial<T>): boolean {
  const fields = Object.keys(patch) as (keyof T)[]
  return !fields.every((field) => Object.is(now[field], patch[field]))
}

export function sameText(before: FileContent | null | undefined, next: FileContent): boolean {
  return (
    before?.kind === 'text' &&
    next.kind === 'text' &&
    Boolean(next.version) &&
    before.version === next.version &&
    before.editable === next.editable &&
    before.path === next.path
  )
}

/** A re-read with the same contents can keep the snapshot used by the renderer's caches. */
export function reuseFileDiff(previous: FileDiff | null | undefined, next: FileDiff): FileDiff {
  return previous &&
    previous.path === next.path &&
    previous.oldText === next.oldText &&
    previous.newText === next.newText &&
    previous.binary === next.binary &&
    previous.tooLarge === next.tooLarge
    ? previous
    : next
}

/** A diff shown now with `change` read for it, keeping its contents while they are the same. */
export function settledDiff<T extends { result: FileDiff | null }>(now: T, change: Partial<T>): T {
  const result = change.result ? reuseFileDiff(now.result, change.result) : now.result
  return { ...now, ...change, result }
}
