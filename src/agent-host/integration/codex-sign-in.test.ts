// Codex's ChatGPT sign-in around its sessions. Signed in to again in a terminal while they work,
// the turn that runs ends on the process it began on, and what waits behind it goes out once each,
// on the new sign-in. What a gateway of the user's config.toml answers is not about that sign-in.
// Scripted app-servers, a mock sign-in file and a home folder of the test's own.

import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { HostSettings } from '@shared/settings'
import { FakeAppServer, threadResponse, turn } from '../testing/fake-app-server'
import { startTestHost, type TestHost, type TestPort } from '../testing/harness'

vi.setConfig({ testTimeout: 30_000 })

const hosts: TestHost[] = []
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

/** A process of Codex, with the account it loaded as it started and the turns it was given. */
interface Run {
  account: string
  server: FakeAppServer
  turns: { thread: string; id: string; text: string }[]
}

/** `modelProvider` is the one the user's config.toml names, OpenAI unless given. */
async function setup(modelProvider = 'openai') {
  let account = 'first@example.com'
  let threads = 0
  let turns = 0
  const runs: Run[] = []
  const host = await startTestHost({
    sessionTimings: { flushMs: 0 },
    fakeAppServer: () => {
      const server = new FakeAppServer()
      const run: Run = { account, server, turns: [] }
      runs.push(run)
      server.on('account/read', () => ({
        account: { type: 'chatgpt', email: run.account, planType: 'plus' },
        requiresOpenaiAuth: true,
      }))
      server.on('thread/start', (params) => {
        const id = params.ephemeral ? `hidden-${++threads}` : `thread-${++threads}`
        const thread = { ...threadResponse('x').thread, id, ephemeral: !!params.ephemeral }
        return threadResponse(id, { cwd: params.cwd as string, thread, modelProvider })
      })
      server.on('turn/start', (params) => {
        const input = params.input as { type: string; text?: string }[]
        const id = `turn-${++turns}`
        const text = input.map((part) => part.text ?? '').join('')
        const threadId = params.threadId as string
        if (threadId.startsWith('thread-')) run.turns.push({ thread: threadId, id, text })
        // What Kettu asks beside the session, such as for its title, gets no answer to use.
        else server.notify('turn/completed', { threadId, turn: turn(id, 'interrupted') })
        return { turn: turn(id) }
      })
      return server
    },
  })
  hosts.push(host)
  const folder = path.join(host.dir, '.codex')
  await mkdir(folder, { recursive: true })
  const signIn = async (email: string): Promise<void> => {
    account = email
    await writeFile(path.join(folder, 'auth.json'), JSON.stringify({ tokens: { mock: email } }))
  }
  await signIn(account)
  const window = host.connect()
  const text = (words: string) => [{ type: 'text' as const, text: words }]
  const session = async (first: string): Promise<string> => {
    const { id } = await window.request('sessions.create', {
      agentId: 'codex',
      projectPath: host.project,
    })
    await window.open(id)
    await window.request('sessions.prompt', { sessionId: id, content: text(first) })
    await vi.waitFor(() => expect(sent(runs, first)).toHaveLength(1))
    return id
  }
  return {
    host: host.host,
    runs,
    window,
    signIn,
    session,
    queue: (id: string, words: string) =>
      window.request('sessions.queue', { sessionId: id, content: text(words) }),
    agent: async () =>
      (await window.request('agents.list', undefined)).find((agent) => agent.id === 'codex'),
    signedIn: () =>
      window.request('agents.refreshAccount', { agentId: 'codex', force: true, afterSignIn: true }),
  }
}

/** Every time `words` went to an app-server, with the account of that process. */
const sent = (runs: Run[], words: string) =>
  runs.flatMap((run) => run.turns.filter((t) => t.text.includes(words)).map(() => run.account))

/** Ends the turn that `words` began, well or with an error of that HTTP status. */
function end(runs: Run[], words: string, error: string | null = null, http?: number): void {
  for (const run of runs) {
    const found = run.turns.find((t) => t.text.includes(words))
    if (!found) continue
    const { thread: threadId, id } = found
    const codexErrorInfo = http ? { responseStreamDisconnected: { httpStatusCode: http } } : null
    const failure = error ? { message: error, codexErrorInfo, additionalDetails: null } : null
    run.server.notify('turn/completed', {
      threadId,
      turn: turn(id, error ? 'failed' : 'completed', failure),
    })
  }
}

const status = (window: TestPort, id: string) => window.thread(id).session.status

describe('messages queued while Codex is signed in to again', () => {
  it('go out in order and once each, on the new sign-in, after the running turn ended', async () => {
    const { runs, window, signIn, session, queue, signedIn } = await setup()
    const id = await session('one')
    await queue(id, 'two')
    await queue(id, 'three')

    await signIn('second@example.com')
    await signedIn()
    const [old] = runs
    expect(old!.server.closed).toBe(false)
    expect(status(window, id)).toBe('running')
    expect(sent(runs, 'two')).toEqual([])

    end(runs, 'one')
    await vi.waitFor(() => expect(sent(runs, 'two')).toHaveLength(1), { timeout: 10_000 })
    end(runs, 'two')
    await vi.waitFor(() => expect(sent(runs, 'three')).toHaveLength(1), { timeout: 10_000 })
    end(runs, 'three')
    await window.until(() => status(window, id) === 'ready')

    expect(sent(runs, 'one')).toEqual(['first@example.com'])
    expect(sent(runs, 'two')).toEqual(['second@example.com'])
    expect(sent(runs, 'three')).toEqual(['second@example.com'])
    expect(old!.server.closed).toBe(true)
    expect(runs).toHaveLength(2)
  })

  it('stay paused when the user had paused them', async () => {
    const { runs, window, signIn, session, queue, signedIn } = await setup()
    const id = await session('one')
    await queue(id, 'two')
    await window.request('sessions.cancel', { sessionId: id })
    end(runs, 'one', 'stopped')
    await window.until(() => status(window, id) === 'ready')
    expect(window.thread(id).session.queuePaused).toBe(true)

    await signIn('second@example.com')
    await signedIn()
    await window.request('sessions.open', { sessionId: id })
    expect(sent(runs, 'two')).toEqual([])
    expect(window.summary(id)).toBeDefined()
  })

  it('go to the new process, as a session does that starts while the old one is let go of', async () => {
    const { runs, window, signIn, session, signedIn } = await setup()
    const id = await session('one')
    end(runs, 'one')
    await window.until(() => status(window, id) === 'ready')
    const held = Promise.withResolvers<void>()
    const old = runs[0]!.server
    old.on('thread/unsubscribe', async () => {
      await held.promise
      return { status: 'unsubscribed' }
    })

    await signIn('second@example.com')
    const loaded = signedIn()
    await vi.waitFor(() => expect(old.sent('thread/unsubscribe')).toHaveLength(1))
    const started = session('new')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(sent(runs, 'new')).toEqual([])
    held.resolve()
    await Promise.all([loaded, started])
    expect(sent(runs, 'new')).toEqual(['second@example.com'])
    expect(runs).toHaveLength(2)
  })

  it('goes on after the sign-in with the message the service refused before it', async () => {
    const { runs, window, signIn, session, queue, signedIn } = await setup()
    const id = await session('one')
    await queue(id, 'two')
    end(runs, 'one', 'unexpected status 401 Unauthorized: token_expired')
    await window.until(() => status(window, id) === 'auth_required')
    expect(sent(runs, 'two')).toEqual([])

    await signIn('second@example.com')
    await signedIn()
    await vi.waitFor(() => expect(sent(runs, 'one')).toHaveLength(2), { timeout: 5_000 })
    expect(sent(runs, 'one')).toEqual(['first@example.com', 'second@example.com'])
    expect(runs[0]!.server.closed).toBe(true)
    expect(runs).toHaveLength(2)
    end(runs, 'one')
    await vi.waitFor(() => expect(sent(runs, 'two')).toEqual(['second@example.com']))
  })

  it('takes nothing from another session whose turn still runs on the old sign-in', async () => {
    const { runs, window, signIn, session, queue, signedIn } = await setup()
    const busy = await session('long')
    const id = await session('one')
    await queue(id, 'two')
    await signIn('second@example.com')
    await signedIn()
    end(runs, 'one')
    await vi.waitFor(() => expect(sent(runs, 'two')).toHaveLength(1), { timeout: 5_000 })
    expect(runs[0]!.server.closed).toBe(false)
    expect(status(window, busy)).toBe('running')
    // The old process still holds the old sign-in, which the service refuses by now.
    end(runs, 'two', 'unexpected status 401 Unauthorized: token_revoked')
    await window.until(() => status(window, id) === 'auth_required')
    end(runs, 'long')
    await vi.waitFor(() => expect(sent(runs, 'two')).toHaveLength(2), { timeout: 5_000 })
    expect(sent(runs, 'two')).toEqual(['first@example.com', 'second@example.com'])
    expect(sent(runs, 'long')).toEqual(['first@example.com'])
    expect(runs).toHaveLength(2)
  })
})

describe('a gateway of the config.toml Codex runs on', () => {
  const REFUSED = 'unexpected status 401 Unauthorized: invalid api key'

  it('is what a refusal of its key is about, not the ChatGPT sign-in', async () => {
    const { runs, window, session, agent } = await setup('proxy')
    const id = await session('one')
    expect((await agent())?.signIn).toBe('signed-in')
    end(runs, 'one', REFUSED, 401)
    await window.until(() => status(window, id) !== 'running')
    expect(status(window, id)).toBe('ready')
    const notice = window.entries(id).findLast((entry) => entry.kind === 'notice')
    expect(notice).toMatchObject({ severity: 'error', providerKey: { providerId: null } })
    expect(await agent()).toMatchObject({ signIn: 'signed-in' })
    expect((await agent())?.credentialExpired).toBeUndefined()
  })

  it('proves nothing of a sign-in the service refused, by a turn that works', async () => {
    const { host, runs, window, session, agent } = await setup('proxy')
    const id = await session('one')
    host.agents.authRequired('codex', { credentialExpired: true })
    expect(await agent()).toMatchObject({ signIn: 'required', credentialExpired: true })
    end(runs, 'one')
    await window.until(() => status(window, id) === 'ready')
    expect(await agent()).toMatchObject({ signIn: 'required', credentialExpired: true })
  })
})

describe('a proxy changed while Codex works', () => {
  it('restarts it once its turns ended, also with a session that waits for a sign-in', async () => {
    const { host, runs, window, session } = await setup()
    const refused = await session('one')
    const busy = await session('long')
    const { settings } = host as unknown as { settings: HostSettings }
    // One that answers: a refusal through a proxy out of reach is taken for the proxy's.
    const reached = createServer((socket) => socket.end()).listen(0, '127.0.0.1')
    onTestFinished(() => void reached.close())
    await once(reached, 'listening')
    const { port } = reached.address() as AddressInfo
    const proxy = { mode: 'custom' as const, url: `http://127.0.0.1:${port}`, noProxy: '' }
    host.updateSettings({ ...settings, proxy })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(runs[0]!.server.closed).toBe(false)
    end(runs, 'one', 'unexpected status 401 Unauthorized: token_expired')
    await window.until(() => status(window, refused) === 'auth_required')
    end(runs, 'long', 'the model stopped')
    await window.until(() => status(window, busy) !== 'running')
    await vi.waitFor(() => expect(runs[0]!.server.closed).toBe(true))
    expect(status(window, refused)).toBe('auth_required')
  })
})
