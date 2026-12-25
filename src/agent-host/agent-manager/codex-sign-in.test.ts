// Codex's ChatGPT sign-in around the stops, restarts and refusals of its process, on a scripted
// app-server, mock tokens and folders of the test's own.

import { utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type HostSettings } from '@shared/settings'
import { AgentManager } from '../agents'
import { CODEX } from '../agents/codex'
import { configFolders } from '../catalog'
import { CODEX_DRIVER } from '../codex/driver'
import { Diagnostics } from '../diagnostics'
import { EnvironmentService } from '../shell-env'
import { FAKE_MODELS, FakeAppServer } from '../testing/fake-app-server'
import { tempFolder } from '../testing/temp'
import type { ConfigWatch } from './config-watch'
import type { AgentTimings, LaunchOutput } from './deps'

const ID = 'codex~work'
const MINUTE = 60_000
const REFUSED =
  'Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.'

const jwt = (claims: object): string =>
  ['mock', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'mock'].join('.')

interface Run {
  server: FakeAppServer
  /** What was asked of the process to stop it: its stop, or its kill. */
  ended: string[]
  log(said: string): void
  exit(): void
}

const managers: AgentManager[] = []
afterEach(async () => {
  for (const agents of managers.splice(0)) await agents.stopAll()
})

async function setup(timings: Partial<AgentTimings> = {}) {
  const dir = await tempFolder('kettu-codex-sign-in-')
  const auth = path.join(dir, 'auth.json')
  let email = 'first@example.com'
  let written = 0
  /** Writes the sign-in Codex keeps, whose access token ends in `endsIn`; later ones are newer. */
  const signIn = async (endsIn: number, as = email): Promise<void> => {
    email = as
    const access_token = jwt({ exp: (Date.now() + endsIn) / 1000 })
    await writeFile(auth, JSON.stringify({ tokens: { access_token } }))
    // Never the time of the write before, however coarse the file system's clock is.
    written = Math.max(written + 2, Date.now())
    await utimes(auth, new Date(written), new Date(written))
  }
  await signIn(60 * MINUTE)

  const settings = {
    ...DEFAULT_SETTINGS,
    locale: 'en',
    agents: { codex: { enabled: true } },
    addedAgents: [{ id: ID, name: 'Codex Work', configDir: dir, created: true }],
    disabledAgents: [],
  } as unknown as HostSettings
  const { platform } = process
  const env = new EnvironmentService({
    platform,
    nodeRuntime: { command: process.execPath, env: {} },
    baseEnv: { PATH: '', HOME: dir, USERPROFILE: dir },
    resolve: async ({ baseEnv }) => ({
      env: baseEnv,
      source: 'inherited',
      shell: null,
      durationMs: 0,
      warning: null,
    }),
    probe: async () => ({ nodeVersion: null, npmPath: null, nodePath: null }),
  })
  env.setConfigFolders(configFolders([CODEX], settings))

  const runs: Run[] = []
  const logs: string[] = []
  const diagnostics = new Diagnostics()
  vi.spyOn(diagnostics, 'log').mockImplementation((_level, message) => void logs.push(message))
  /** What the next request of a method waits for, as for an exchange under way. */
  const held = new Map<string, Promise<unknown>>()
  const answered = async (method: string): Promise<void> => {
    const wait = held.get(method)
    held.delete(method)
    await wait
  }
  const launch = (output: LaunchOutput) => {
    const server = new FakeAppServer()
    // app-server keeps the account it started on, whatever the folder holds since.
    const loaded = email
    server.on('account/read', () => ({
      account: { type: 'chatgpt', email: loaded, planType: 'plus' },
      requiresOpenaiAuth: true,
    }))
    server.on('account/rateLimits/read', async () => {
      await answered('account/rateLimits/read')
      return {
        rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 2e9 } },
      }
    })
    server.on('model/list', async () => {
      await answered('model/list')
      return { data: FAKE_MODELS, nextCursor: null }
    })
    const exited = Promise.withResolvers<{ code: number; signal: null }>()
    let hasExited = false
    const run: Run = {
      server,
      ended: [],
      log: (said) =>
        output.stderr(`ERROR codex_login::auth::manager: Failed to refresh token: ${said}\n`),
      exit: () => {
        hasExited = true
        exited.resolve({ code: 0, signal: null })
      },
    }
    const end = (how: string) => async () => {
      run.ended.push(how)
      run.exit()
      return exited.promise
    }
    runs.push(run)
    return {
      transport: server.transport,
      pid: 4000 + runs.length,
      startedAt: Date.now(),
      exited: exited.promise,
      get hasExited() {
        return hasExited
      },
      stop: end('stop'),
      kill: async () => void (await end('kill')()),
    }
  }
  const spec = {
    command: '/bin/codex',
    args: ['app-server'],
    env: {},
    shell: false,
    display: { command: '/bin/codex', args: ['app-server'], env: {} },
  }
  const agents = new AgentManager({
    catalog: [CODEX],
    platform,
    nodeRuntime: { command: process.execPath, env: {} },
    appVersion: '0.1.107',
    env,
    diagnostics,
    detect: async () => ({
      state: 'available',
      spec,
      adapter: null,
      cli: { path: '/bin/codex', version: '0.160.0', variable: null, problem: null },
    }),
    launcher: { launch: (_def, _spec, _env, output) => launch(output) },
    settings: () => settings,
    reportsDir: path.join(dir, 'reports'),
    adaptersDir: dir,
    drivers: { 'codex-app-server': CODEX_DRIVER },
    probeCli: async () => ({ version: '0.160.0' }),
    status: () => {},
    processes: () => {},
    authCommands: () => {},
    timings: { idleMs: 20, codexRenewalMs: 5_000, codexRefusalMs: 30, limitsMs: 0, ...timings },
  })
  managers.push(agents)
  const sessions = { live: 0, busy: 0 }
  agents.hooks = {
    ...agents.hooks,
    liveSessions: () => sessions.live,
    busySessions: () => sessions.busy,
    accountChanged: async () => {
      if (sessions.busy === 0) sessions.live = 0
    },
  }
  return {
    agents,
    runs,
    logs,
    sessions,
    signIn,
    status: () => agents.status(ID),
    /**
     * Has a request wait that Codex renews its sign-in for, answered by the result's call. One for
     * the limits also keeps the process in use, as every session of Kettu's own does.
     */
    async renewing(method: 'model/list' | 'account/rateLimits/read' = 'model/list') {
      const { connection } = await agents.ensureReady(ID)
      const { server } = runs.at(-1)!
      const before = server.sent(method).length
      const answer = Promise.withResolvers<void>()
      held.set(method, answer.promise)
      const asked =
        method === 'model/list'
          ? connection.request!(method)
          : agents.refreshLimits(ID, { force: true })
      asked.catch(() => {})
      await vi.waitFor(() => expect(server.sent(method).length).toBeGreaterThan(before))
      return answer.resolve
    },
  }
}

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('stopping a Codex that may be renewing its sign-in', () => {
  it('waits for the answer before an idle stop, then stops it', async () => {
    const { agents, runs, signIn, renewing } = await setup()
    await signIn(-MINUTE)
    const answer = await renewing()
    agents.sessionsChanged(ID)
    await later(120)
    expect(runs[0]!.ended).toEqual([])
    answer()
    await vi.waitFor(() => expect(runs[0]!.ended).toEqual(['stop']))
  })

  it('calls the idle stop off for a session that came meanwhile', async () => {
    const { agents, runs, sessions, signIn, renewing, status } = await setup()
    await signIn(-MINUTE)
    const answer = await renewing()
    agents.sessionsChanged(ID)
    await later(60)
    sessions.live = 1
    agents.sessionsChanged(ID)
    answer()
    await later(60)
    expect(runs[0]!.ended).toEqual([])
    expect(status().state).toBe('ready')
  })

  it('stops it at once while the sign-in is not due, whatever is unanswered', async () => {
    const { agents, runs, renewing } = await setup()
    const answer = await renewing()
    agents.sessionsChanged(ID)
    await vi.waitFor(() => expect(runs[0]!.ended).toEqual(['stop']), { timeout: 500 })
    answer()
  })

  it('gives up on an answer that does not come, and says that nothing is known', async () => {
    const { agents, runs, logs, signIn, renewing } = await setup({ codexRenewalMs: 60 })
    await signIn(-MINUTE)
    const answer = await renewing()
    await agents.stop(ID)
    expect(runs[0]!.ended).toEqual(['stop'])
    expect(logs.join('\n')).toContain('whether a new one was kept is not known')
    answer()
  })

  it('waits for the exit of one that is cut off from Kettu, which alone tells it is done', async () => {
    const { runs, signIn, renewing, status } = await setup({ idleMs: 60_000, disconnectedMs: 10 })
    await signIn(-MINUTE)
    await renewing()
    runs[0]!.server.close()
    await later(120)
    expect(runs[0]!.ended).toEqual([])
    runs[0]!.exit()
    await vi.waitFor(() => expect(status().state).not.toBe('ready'))
    expect(runs[0]!.ended).toEqual([])
  })

  it('ends one that is cut off and stays, at once when it can have nothing to renew', async () => {
    const { runs, renewing } = await setup({ idleMs: 60_000, disconnectedMs: 10 })
    await renewing()
    runs[0]!.server.close()
    await vi.waitFor(() => expect(runs[0]!.ended).toEqual(['stop']), { timeout: 500 })
  })

  it('holds a quit up for nothing', async () => {
    const { agents, runs, signIn, renewing } = await setup()
    await signIn(-MINUTE)
    const answer = await renewing()
    const stopping = agents.stop(ID)
    await later(30)
    expect(runs[0]!.ended).toEqual([])
    const quitAt = Date.now()
    await agents.stopAll()
    await stopping
    expect(Date.now() - quitAt).toBeLessThan(1_000)
    expect(runs[0]!.ended).toEqual(['stop'])
    answer()
  })
})

describe('signing in to Codex again', () => {
  it('ends an idle process at once for a sign-in that is not due, whatever it still waits for', async () => {
    const { agents, runs, signIn, renewing, status } = await setup({ idleMs: 60_000 })
    await signIn(-MINUTE)
    const answer = await renewing()
    // What the old process may still get for the sign-in before is worth nothing by now.
    await signIn(60 * MINUTE, 'second@example.com')
    await agents.refreshAccount(ID, { force: true, afterSignIn: true })
    expect(runs[0]!.ended).toEqual(['stop'])
    expect(runs).toHaveLength(2)
    expect(status()).toMatchObject({
      signIn: 'signed-in',
      account: { email: 'second@example.com' },
    })
    answer()
  })

  it('lets a renewal of the sign-in that is there now end before it ends the process', async () => {
    const { agents, runs, signIn, renewing } = await setup({ idleMs: 60_000 })
    await signIn(-MINUTE)
    const answer = await renewing()
    const refreshed = agents.refreshAccount(ID, { force: true, afterSignIn: true })
    await later(60)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.ended).toEqual([])
    answer()
    await refreshed
    expect(runs[0]!.ended).toEqual(['stop'])
    expect(runs).toHaveLength(2)
  })

  it('waits for a read of the limits under way, then loads the new sign-in once', async () => {
    const { agents, runs, signIn, renewing, status } = await setup({ idleMs: 60_000 })
    const answer = await renewing('account/rateLimits/read')
    await signIn(60 * MINUTE, 'second@example.com')
    const refreshed = agents.refreshAccount(ID, { force: true, afterSignIn: true })
    await later(60)
    expect(runs[0]!.ended).toEqual([])
    answer()
    await refreshed
    await vi.waitFor(() => expect(status().account?.email).toBe('second@example.com'))
    expect(runs.map((run) => run.ended)).toEqual([['stop'], []])
  })

  it('starts one process for sign-ins read at once, and never has app-server renew one', async () => {
    const { agents, runs, signIn, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    await signIn(60 * MINUTE, 'second@example.com')
    const read = () => agents.refreshAccount(ID, { force: true, afterSignIn: true })
    await Promise.all([read(), read(), agents.refreshLimits(ID, { force: true }), read()])
    await agents.refreshAccount(ID, { force: true })
    expect(runs).toHaveLength(2)
    expect(runs.map((run) => run.ended)).toEqual([['stop'], []])
    expect(status().account?.email).toBe('second@example.com')
    const reads = runs.flatMap((run) => run.server.sent('account/read'))
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.every((asked) => asked.refreshToken === false)).toBe(true)
  })

  it('leaves the process alone that another refresh started in the meantime', async () => {
    const { agents, runs, signIn } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    await signIn(60 * MINUTE, 'second@example.com')
    const { configWatch } = agents as unknown as { configWatch: ConfigWatch }
    const inspect = configWatch.inspectCodexConfig.bind(configWatch)
    const held = Promise.withResolvers<void>()
    vi.spyOn(configWatch, 'inspectCodexConfig').mockImplementationOnce(async (slot) => {
      await held.promise
      return inspect(slot)
    })
    const slow = agents.refreshAccount(ID, { force: true, afterSignIn: true })
    await agents.refreshAccount(ID, { force: true, afterSignIn: true })
    expect(runs).toHaveLength(2)
    held.resolve()
    await slow
    expect(runs.map((run) => run.ended)).toEqual([['stop'], []])
  })

  it('lets a running turn end first, and holds no refusal of its old sign-in against the new', async () => {
    const { agents, runs, sessions, signIn, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    sessions.live = 2
    sessions.busy = 1
    agents.authRequired(ID, { credentialExpired: true })
    expect(status()).toMatchObject({ signIn: 'required', credentialExpired: true })

    await signIn(60 * MINUTE, 'first@example.com')
    await agents.refreshAccount(ID, { force: true, afterSignIn: true })
    expect(runs).toHaveLength(1)
    expect(runs[0]!.ended).toEqual([])
    expect(status().signIn).toBe('signed-in')

    // The turn that still runs is refused, and so is a renewal of the old process.
    agents.authRequired(ID, { credentialExpired: true })
    runs[0]!.log(REFUSED)
    await later(80)
    expect(status().signIn).toBe('signed-in')
    expect(status().credentialExpired).toBeUndefined()

    sessions.busy = 0
    agents.sessionActivityChanged(ID)
    await vi.waitFor(() => expect(runs).toHaveLength(2))
    expect(runs[0]!.ended).toEqual(['stop'])
    // The new process speaks for the new sign-in.
    agents.authRequired(ID, { credentialExpired: true })
    expect(status().signIn).toBe('required')
  })

  it('keeps the mark when the user cancelled the sign-in', async () => {
    const { agents, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    await later(5)
    agents.authRequired(ID, { credentialExpired: true })
    await agents.refreshAccount(ID, { force: true, afterSignIn: true })
    expect(status()).toMatchObject({ signIn: 'required', credentialExpired: true })
  })
})

describe('a renewal Codex says failed', () => {
  it('asks for a new sign-in once the service refused it, without what Codex wrote', async () => {
    const { agents, runs, logs, signIn, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    await signIn(-MINUTE)
    // Longer ago than an exchange takes: nobody else has stored a new one.
    await utimesAgo(agents, 10 * MINUTE)
    runs[0]!.log(`${REFUSED} SENTINEL`)
    await vi.waitFor(() =>
      expect(status()).toMatchObject({ signIn: 'required', credentialExpired: true }),
    )
    expect(logs.join('\n')).toContain('the service refused to renew its sign-in')
    expect(logs.join('\n')).not.toContain('SENTINEL')
  })

  it('takes no refusal for good when another program stored the new sign-in', async () => {
    const { agents, runs, signIn, status } = await setup({ idleMs: 60_000, codexRefusalMs: 80 })
    await agents.refreshAccount(ID)
    await signIn(-MINUTE)
    await utimesAgo(agents, 10 * MINUTE)
    runs[0]!.log(REFUSED)
    await signIn(60 * MINUTE)
    await later(160)
    expect(status().signIn).toBe('signed-in')
    expect(runs).toHaveLength(1)
  })

  it('knows nothing of the sign-in after one without an answer, until a request works', async () => {
    const { agents, runs, signIn, renewing, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    await signIn(-MINUTE)
    const answer = await renewing('account/rateLimits/read')
    runs[0]!.log('error sending request for url (https://auth.openai.com/oauth/token)')
    await vi.waitFor(() => expect(status().signIn).toBe('unknown'))
    // The account app-server names from memory proves nothing.
    runs[0]!.server.notify('account/updated', {})
    await vi.waitFor(() => expect(runs[0]!.server.sent('account/read')).toHaveLength(2))
    await later(20)
    expect(status().signIn).toBe('unknown')
    answer()
    await vi.waitFor(() => expect(status().signIn).toBe('signed-in'))
    expect(runs).toHaveLength(1)
  })

  it('goes on while the token there still works', async () => {
    const { agents, runs, logs, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    runs[0]!.log('credential commit lock timed out')
    await later(40)
    expect(logs.join('\n')).toContain('Codex could not keep its renewed sign-in')
    expect(status().signIn).toBe('signed-in')
  })

  it('takes a new process for a folder that holds another account by now', async () => {
    const { agents, runs, signIn, status } = await setup({ idleMs: 60_000 })
    await agents.refreshAccount(ID)
    await signIn(60 * MINUTE, 'second@example.com')
    runs[0]!.log(
      'Your access token could not be refreshed because you have since logged out or signed in to another account. Please sign in again.',
    )
    await vi.waitFor(() => expect(runs[0]!.ended).toEqual(['stop']))
    await agents.refreshAccount(ID)
    expect(runs).toHaveLength(2)
    expect(status().account?.email).toBe('second@example.com')
  })
})

/** Makes the sign-in look written `ms` ago. */
async function utimesAgo(agents: AgentManager, ms: number): Promise<void> {
  const at = new Date(Date.now() - ms)
  await utimes(path.join(agents.configFolder(ID)!, 'auth.json'), at, at)
}
