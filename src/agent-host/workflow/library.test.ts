import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  emptyWorkflowsFile,
  migrateWorkflowsV1ToV2,
  parseWorkflowsFile,
  WorkflowLibrary,
  workflowsFile,
  WORKFLOWS_VERSION,
  type WorkflowsFile,
} from './library'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kettu-wf-lib-'))
  dirs.push(dir)
  return dir
}

const TEXT = `format: 1
name: Quick fix
steps:
  - id: fix
    name: Fix
    prompt: Fix it.
    outcomes:
      - name: Done
        end: done
`

function library(
  data: WorkflowsFile = emptyWorkflowsFile(),
  options: {
    now?: () => number
    fetch?: typeof fetch
  } = {},
) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'kettu-workflows-'))
  const dir = path.join(root, 'workflows')
  const approvedDir = path.join(root, 'workflow-approved')
  mkdirSync(dir, { recursive: true })
  dirs.push(root)
  let saved = structuredClone(data)
  let saves = 0
  const lib = new WorkflowLibrary({
    dir,
    approvedDir,
    file: {
      load: async () => structuredClone(saved),
      save: (value) => {
        saves++
        saved = structuredClone(value)
      },
      flush: async () => {},
    },
    knownTools: () => ({ mcp: new Set(), skills: new Set() }),
    log: () => {},
    fetch: options.fetch ?? (async () => new Response('', { status: 404 })),
    ...(options.now ? { now: options.now } : {}),
  })
  return { lib, dir, approvedDir, saved: () => saved, saves: () => saves }
}

describe('WorkflowLibrary autoPick migration & candidate pool (#4935)', () => {
  it('migrates legacy v1 flat autoPick map cleanly to v2 on disk load', async () => {
    const root = tempDir()
    const stateDir = path.join(root, 'state')
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(
      path.join(stateDir, 'workflows.json'),
      JSON.stringify({
        version: 1,
        entries: {},
        pins: {},
        suggest: false,
        autoPick: {
          'claude-code': false,
          codex: true,
          'not-a-valid-agent!': true,
        },
      }),
      'utf8',
    )

    const file = workflowsFile(root, () => {})
    const library = new WorkflowLibrary({
      dir: path.join(root, 'workflows'),
      file,
      knownTools: () => ({ mcp: new Set(), skills: new Set() }),
      log: () => {},
    })
    await library.load()
    await library.flush()

    expect(file.status).toBe('migrated')
    expect(library.suggest).toBe(false)
    expect(library.autoPick('claude-code', false)).toEqual({ allowed: false, byDefault: true })
    expect(library.autoPick('codex', true)).toEqual({ allowed: true, byDefault: false })
    expect(library.autoModelPool()).toBeNull()

    const saved = JSON.parse(readFileSync(path.join(stateDir, 'workflows.json'), 'utf8')) as {
      version: number
      autoPick: { agents: Record<string, boolean>; pool: unknown }
    }
    expect(saved.version).toBe(WORKFLOWS_VERSION)
    expect(saved.autoPick).toEqual({
      agents: { 'claude-code': false, codex: true },
      pool: null,
    })
  })

  it('persists (Agent, Model) candidate pools, keeps same model IDs distinct per agent, and distinguishes null vs empty', async () => {
    const root = tempDir()
    const makeLibrary = () =>
      new WorkflowLibrary({
        dir: path.join(root, 'workflows'),
        file: workflowsFile(root, () => {}),
        knownTools: () => ({ mcp: new Set(), skills: new Set() }),
        log: () => {},
      })

    const lib = makeLibrary()
    await lib.load()
    expect(lib.autoModelPool()).toBeNull()

    // Save multiple models for one agent, same model ID under two agents, and duplicate entries.
    lib.setSettings({
      autoPick: { codex: true },
      autoModelPool: [
        { agentId: 'claude-code', model: 'shared-model' },
        { agentId: 'claude-code', model: 'opus' },
        { agentId: 'codex', model: 'shared-model' },
        { agentId: 'claude-code', model: '  shared-model  ' },
      ],
    })
    await lib.flush()

    const reloaded = makeLibrary()
    await reloaded.load()
    expect(reloaded.autoPick('codex', true)).toEqual({ allowed: true, byDefault: false })
    expect(reloaded.autoModelPool()).toEqual([
      { agentId: 'claude-code', model: 'shared-model' },
      { agentId: 'claude-code', model: 'opus' },
      { agentId: 'codex', model: 'shared-model' },
    ])

    // Restricted empty pool `[]` stays distinct from unrestricted `null`.
    reloaded.setSettings({ autoModelPool: [] })
    await reloaded.flush()
    const afterEmpty = makeLibrary()
    await afterEmpty.load()
    expect(afterEmpty.autoModelPool()).toEqual([])

    // Explicit `null` restores unrestricted Auto while preserving per-agent toggles.
    afterEmpty.setSettings({ autoModelPool: null })
    await afterEmpty.flush()
    const afterClear = makeLibrary()
    await afterClear.load()
    expect(afterClear.autoModelPool()).toBeNull()
    expect(afterClear.autoPick('codex', true)).toEqual({ allowed: true, byDefault: false })
  })

  it('handles direct v1 migration helper and drops malformed pool items defensively', () => {
    const migrated = migrateWorkflowsV1ToV2({
      version: 1,
      entries: {},
      pins: {},
      permissions: {},
      suggest: true,
      autoPick: { 'claude-code': true, codex: false },
    })
    expect(migrated.autoPick).toEqual({
      agents: { 'claude-code': true, codex: false },
      pool: null,
    })

    const parsed = parseWorkflowsFile({
      ...emptyWorkflowsFile(),
      autoPick: {
        agents: { 'claude-code': true },
        pool: [
          { agentId: 'claude-code', model: 'sonnet' },
          { agentId: 'claude-code', model: '   ' },
          { agentId: 'bad agent!', model: 'gpt' },
          'invalid-entry',
          { agentId: 'codex', model: 'gpt-5.4' },
        ],
      },
    })
    expect(typeof parsed).not.toBe('string')
    if (typeof parsed !== 'string') {
      expect(parsed.autoPick).toEqual({
        agents: { 'claude-code': true },
        pool: [
          { agentId: 'claude-code', model: 'sonnet' },
          { agentId: 'codex', model: 'gpt-5.4' },
        ],
      })
    }
  })

  it('keeps the permission mode the user saves beside the file, and nothing else sets it', async () => {
    const { lib, dir, saved } = library()
    await lib.load()
    const created = await lib.saveUserWorkflow({ text: TEXT, approve: true, permission: 'auto' })
    expect(created.entry.permission).toBe('auto')
    expect(lib.permission(created.entry.id)).toBe('auto')
    expect(saved().permissions).toEqual({ [created.entry.id]: 'auto' })

    // A save that names no permission keeps it; null goes back to inheriting.
    const kept = await lib.saveUserWorkflow({
      workflowId: created.entry.id,
      text: TEXT.replace('Fix it.', 'Fix it well.'),
      approve: true,
    })
    expect(kept.entry.permission).toBe('auto')
    const cleared = await lib.saveUserWorkflow({
      workflowId: created.entry.id,
      text: TEXT,
      approve: true,
      permission: null,
    })
    expect(cleared.entry).not.toHaveProperty('permission')
    expect(lib.permission(created.entry.id)).toBeNull()

    // A file that asks for a permission does not read, and an agent's or a listing's workflow
    // starts without one even on an id a deleted workflow left a permission on.
    expect(
      await lib.create(
        TEXT.replace('name: Quick fix', 'name: Quick fix\npermission: full-access'),
        {
          sessionId: 's1',
          agentId: 'codex',
        },
      ),
    ).toHaveProperty('problems')
    const stale = await lib.saveUserWorkflow({
      text: TEXT.replace('Quick fix', 'Wide'),
      approve: true,
      permission: 'full-access',
    })
    rmSync(path.join(dir, `${stale.entry.id}.yaml`))
    const written = await lib.create(TEXT.replace('Quick fix', 'Wide'), {
      sessionId: 's1',
      agentId: 'codex',
    })
    expect(written).toMatchObject({ id: stale.entry.id })
    expect(written).not.toHaveProperty('permission')
    expect(lib.permission(stale.entry.id)).toBeNull()

    await lib.saveUserWorkflow({
      workflowId: created.entry.id,
      text: TEXT,
      approve: true,
      permission: 'ask',
    })
    await lib.remove(created.entry.id)
    expect(saved().permissions).toEqual({})
  })

  it('reads only the permission modes it knows', () => {
    const parsed = parseWorkflowsFile({
      entries: {},
      permissions: { good: 'accept-edits', plan: 'plan', '../x': 'auto', other: 4 },
    }) as WorkflowsFile
    expect(parsed.permissions).toEqual({ good: 'accept-edits' })
    expect((parseWorkflowsFile({ entries: {} }) as WorkflowsFile).permissions).toEqual({})
  })
})
