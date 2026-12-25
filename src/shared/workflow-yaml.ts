// Edits of one map of a workflow's YAML that keep what the file says around them: the comments, the
// order of its keys and how its values are written.

import { isMap, isScalar, isSeq, Pair, Scalar, YAMLMap, YAMLSeq } from 'yaml'
import type { WorkflowPlacement } from './workflow'

export function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((item) => isScalar(item.key) && String(item.key.value) === key)
}

export function setScalar(map: YAMLMap, key: string, value: string | number | boolean): void {
  const existing = pairOf(map, key)
  if (existing && isScalar(existing.value)) {
    existing.value.value = value
    if (
      typeof value === 'string' &&
      value.includes('\n') &&
      existing.value.type !== Scalar.BLOCK_LITERAL &&
      existing.value.type !== Scalar.BLOCK_FOLDED
    ) {
      existing.value.type = Scalar.BLOCK_LITERAL
    } else if (
      typeof value === 'string' &&
      !value.includes('\n') &&
      (existing.value.type === Scalar.BLOCK_LITERAL || existing.value.type === Scalar.BLOCK_FOLDED)
    ) {
      existing.value.type = Scalar.PLAIN
    }
    return
  }
  const scalar = new Scalar(value)
  if (typeof value === 'string' && value.includes('\n')) {
    scalar.type = Scalar.BLOCK_LITERAL
  }
  if (existing) {
    existing.value = scalar
  } else {
    map.items.push(new Pair(new Scalar(key), scalar))
  }
}

export function deleteKey(map: YAMLMap, key: string): void {
  const idx = map.items.findIndex((item) => isScalar(item.key) && String(item.key.value) === key)
  if (idx !== -1) map.items.splice(idx, 1)
}

export function setStringList(
  map: YAMLMap,
  key: string,
  values: string[],
  options: { singleAsScalar?: boolean; flow?: boolean } = {},
): void {
  const cleaned = [...new Set(values.map((v) => v.trim()).filter(Boolean))]
  if (cleaned.length === 0) {
    deleteKey(map, key)
    return
  }
  if (options.singleAsScalar && cleaned.length === 1) {
    setScalar(map, key, cleaned[0]!)
    return
  }
  const existing = pairOf(map, key)
  const flow = existing && isSeq(existing.value) ? existing.value.flow : (options.flow ?? false)
  const seq = new YAMLSeq()
  seq.flow = flow
  for (const v of cleaned) seq.items.push(new Scalar(v))
  if (existing && isSeq(existing.value)) {
    seq.comment = existing.value.comment
    seq.commentBefore = existing.value.commentBefore
    existing.value = seq
  } else if (existing) {
    existing.value = seq
  } else {
    map.items.push(new Pair(new Scalar(key), seq))
  }
}

/** Writes where the steps run. */
export function setPlacement(root: YAMLMap, placement: WorkflowPlacement): void {
  const existing = pairOf(root, 'placement')
  const map = existing && isMap(existing.value) ? existing.value : new YAMLMap()
  const { host, project } =
    placement.mode === 'single' ? placement : { host: undefined, project: undefined }
  setScalar(map, 'mode', placement.mode)
  if (host) setScalar(map, 'host', host)
  else deleteKey(map, 'host')
  if (project) setScalar(map, 'project', project)
  else deleteKey(map, 'project')
  if (existing) existing.value = map
  else root.items.push(new Pair(new Scalar('placement'), map))
}
