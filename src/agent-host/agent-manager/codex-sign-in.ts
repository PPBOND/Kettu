// What the agent manager does around the ChatGPT sign-in a Codex process keeps. Codex alone renews
// and stores it, with no word of it in its protocol, so Kettu does three things: it lets a renewal
// end before it ends the process, since tokens exchanged but not stored are lost; it takes a
// renewal for failed only on what Codex logs, and for good only when the service refused it; and
// it never holds what a process says of an old sign-in against a new one.

import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { AgentAccount } from '@shared/agent-host'
import type { AgentId } from '@shared/thread'
import type { AgentRun } from '../agent-process'
import { configuredCodexAccount } from '../codex/account'
import { readCodexConfig, resolveCodexHome } from '../codex/originator'
import { RENEWAL_SAID, type RenewalFailure } from '../codex/renewal'
import type { AgentConnection } from '../connection'
import type { Env } from '../find-command'
import { codexRenewalDue } from '../vendor-usage/codex'
import type { HostNetwork } from '../network'
import { codexAccessWorks } from './codex-place'
import type { ConfigWatch } from './config-watch'
import type { AgentManagerDeps, AgentTimings } from './deps'
import type { Slot } from './slot'
import { settledWithin } from './timings'

/** What it needs of the agent manager. */
export interface CodexSignInHost {
  readonly deps: AgentManagerDeps
  network(): HostNetwork
  readonly timings: Pick<AgentTimings, 'codexRenewalMs' | 'codexRefusalMs' | 'disconnectedMs'>
  stopped(): boolean
  configFolder(agentId: AgentId): string | null
  authRequired(agentId: AgentId, options: { credentialExpired: boolean }): void
  terminateUnresponsive(slot: Slot, launched: AgentRun, reason: string): Promise<void> | null
  readonly configWatch: ConfigWatch
  startEnv(slot: Slot): Env
  chosenFolder(slot: Slot): string | null
  setAccount(slot: Slot, account: AgentAccount): void
  emit(slot: Slot): void
}

export class CodexSignIn {
  private readonly quitting = Promise.withResolvers<void>()

  constructor(private readonly host: CodexSignInHost) {}

  /** Ends every wait, for a quit, which has no time for them. */
  quit(): void {
    this.quitting.resolve()
  }

  /** Whether the service still takes the sign-in Codex keeps for the account it named before. */
  accessWorks(slot: Slot, workspace: string, user: string): Promise<boolean> {
    return codexAccessWorks(this.host, slot, workspace, user)
  }

  /** When the sign-in Codex keeps was last written; null without a file, as in a system's store. */
  private async writtenAt(slot: Slot): Promise<number | null> {
    const folder = this.host.configFolder(slot.id)
    const file = folder ? await stat(path.join(folder, 'auth.json')).catch(() => null) : null
    return file?.mtimeMs ?? null
  }

  /**
   * Whether the sign-in was written since `at`, which a sign-in's terminal does not tell: it also
   * ends when the user cancels it. True without a file to tell.
   */
  async signedInSince(slot: Slot, at: number): Promise<boolean> {
    const written = await this.writtenAt(slot)
    return written === null || written >= at
  }

  /** Whether the process may be renewing its sign-in, as far as Kettu can tell from outside. */
  private async mayRenew(slot: Slot): Promise<boolean> {
    const folder = this.host.configFolder(slot.id)
    const due = folder ? await codexRenewalDue(folder, Date.now()) : null
    // A store Kettu does not read may hold one that is due.
    return due ?? slot.account?.kind === 'account'
  }

  /**
   * Waits until the process is not renewing its sign-in: Codex does that within the requests that
   * need it, once it is due, and those still unanswered then may be waiting for the exchange. One
   * cut off from Kettu shows only by its exit that it is done. Bounded, and at once in every
   * other case.
   */
  async renewalEnded(
    slot: Slot,
    launched: AgentRun,
    connection: AgentConnection | undefined = slot.runtime?.connection,
  ): Promise<void> {
    if (slot.def.id !== 'codex' || !connection || launched.hasExited || this.host.stopped()) return
    const exited = launched.exited.then(() => {})
    const ended = connection.unanswered?.() ?? (connection.cutOff ? exited : null)
    // A new sign-in can already be on disk while the previous process finishes a quota read.
    if (!ended || (!slot.limitsRun && !(await this.mayRenew(slot)))) return
    const { diagnostics } = this.host.deps
    diagnostics.event(slot.id, 'stop waits', 'its sign-in may be renewed right now')
    let done = false
    const over = Promise.race([ended, exited]).then(() => void (done = true))
    await settledWithin(
      Promise.race([over, this.quitting.promise]),
      this.host.timings.codexRenewalMs,
    )
    if (done) return
    diagnostics.log(
      'warn',
      `${slot.name} is stopped while it may renew its sign-in; whether a new one was kept is not known`,
    )
  }

  /**
   * Ends a process that stays up after its connection broke, as a failed write to it does on
   * Windows, so that its sessions let go of it and the next one used starts a new process.
   */
  endOnceDisconnected(slot: Slot, launched: AgentRun, connection: AgentConnection): void {
    void connection.closed
      ?.then(async () => {
        // One that exits closes its streams first, and its exit tells more.
        const exited = launched.exited.then(() => {})
        await settledWithin(exited, this.host.timings.disconnectedMs)
        await this.renewalEnded(slot, launched, connection)
        if (launched.hasExited) return
        const reason = connection.closeReason ?? 'its connection closed'
        await this.host.terminateUnresponsive(slot, launched, reason)
      })
      .catch(() => {
        this.host.deps.diagnostics.log('warn', `Could not stop disconnected ${slot.name}`)
      })
  }

  /** Reads what the process logged for renewals that failed. */
  heard(slot: Slot, text: string): void {
    for (const failure of slot.renewalLog.push(text)) {
      void this.renewalFailed(slot, failure).catch(() => {})
    }
  }

  private async renewalFailed(slot: Slot, failure: RenewalFailure): Promise<void> {
    const at = Date.now()
    const { launched, signInProofs } = slot
    this.host.deps.diagnostics.log('warn', `${slot.name}: ${RENEWAL_SAID[failure]}`)
    // What a process says of the sign-in it is to be replaced for is of the old one.
    if (this.superseded(slot)) return
    const gone = (): boolean => this.host.stopped() || slot.launched !== launched
    if (failure === 'refused') {
      // Of two programs that renew one sign-in at once the service refuses one. The other stores
      // the new one in a moment, and Codex takes it from there before its next request.
      await settledWithin(this.quitting.promise, this.host.timings.codexRefusalMs)
      if (gone() || this.superseded(slot)) return
      const written = await this.writtenAt(slot)
      if (written !== null && written >= at - this.host.timings.codexRenewalMs) {
        this.host.deps.diagnostics.log('info', `${slot.name}: another program renewed its sign-in`)
        return
      }
      this.host.authRequired(slot.id, { credentialExpired: true })
      return
    }
    if (failure === 'switched') {
      // Codex keeps a process to the account it started on, so the sign-in there now needs another.
      if (await this.signedInSince(slot, launched?.startedAt ?? at)) {
        if (!gone()) await this.reload(slot)
      }
      return
    }
    // Neither a success nor a refusal. The request it was for goes on with the token there is, and
    // its answer tells; until one does, an account read from memory proves nothing.
    if (!(await this.mayRenew(slot)) || gone() || slot.signInProofs !== signInProofs) return
    slot.signInUnprovenAt = at
    if (slot.signIn !== 'signed-in') return
    slot.signIn = 'unknown'
    this.host.emit(slot)
  }

  /** The service answered a request made with the sign-in, which proves it for now. */
  proven(slot: Slot): void {
    if (slot.def.id !== 'codex') return
    slot.signInProofs++
    if (slot.signInUnprovenAt === 0) return
    slot.signInUnprovenAt = 0
    if (slot.signIn !== 'unknown') return
    slot.signIn = 'signed-in'
    this.host.emit(slot)
  }

  /**
   * Lifts what was held against the sign-in once a newer one is there, after a terminal's: a
   * request the service refuses again puts the mark back.
   */
  async signedInAgain(slot: Slot): Promise<void> {
    const marked = slot.credentialExpired || slot.signInUnprovenAt > 0
    if (
      !marked ||
      !(await this.signedInSince(slot, Math.max(slot.refusedAt, slot.signInUnprovenAt)))
    )
      return
    slot.credentialExpired = false
    slot.accountRefused = false
    slot.signInUnprovenAt = 0
  }

  /** Codex reads its sign-in as it starts, so a new one takes a new process, once turns ended. */
  async reload(slot: Slot): Promise<void> {
    const running = slot.launched
    const check = await this.host.configWatch.inspectCodexConfig(slot)
    // A refresh at the same time may have replaced it, by a process that has the new sign-in.
    if (slot.launched !== running) return
    const stale = { ...check, runtimeStale: true, stale: true }
    await this.host.configWatch.reconcileCodexRuntime(slot, stale, { ignoreHidden: true })
    await this.supersede(slot, running)
  }

  /**
   * Re-evaluates a Codex slot's account from its effective `config.toml` (e.g. a custom provider
   * section with `requires_openai_auth = false`) without spawning `codex app-server`.
   */
  async syncConfigured(
    slot: Slot,
    options?: { clearWhenRemoved?: boolean },
  ): Promise<AgentAccount | null> {
    if (slot.def.id !== 'codex') return null
    if (slot.h.detection !== null && slot.h.detection.state !== 'available') return null
    if (this.host.deps.settings().agents.codex?.uninstalled === true) return null
    const env = this.host.startEnv(slot)
    const home = this.host.configWatch.openCodeHome(env)
    const chosen = this.host.chosenFolder(slot)
    const p = this.host.deps.platform === 'win32' ? path.win32 : path.posix
    const codexHome = chosen
      ? p.resolve(home, chosen)
      : resolveCodexHome(env, this.host.deps.platform, home)
    const config = await readCodexConfig(p.join(codexHome, 'config.toml'))
    const configured = configuredCodexAccount(config)
    if (!configured) {
      if (options?.clearWhenRemoved && slot.account?.kind === 'gateway') {
        slot.account = null
        slot.signIn = 'unknown'
        this.host.emit(slot)
      }
      return null
    }
    const current = slot.account
    const unchanged =
      current?.kind === configured.kind &&
      current.label === configured.label &&
      current.email === configured.email &&
      slot.signIn === 'signed-in' &&
      slot.limits.size === 0 &&
      slot.limitsError === null
    if (!unchanged) {
      slot.credentialExpired = false
      this.host.setAccount(slot, configured)
    }
    return configured
  }

  /** Kettu wrote or cleared the agent's own `config.toml`, which only a new process loads. */
  async configChanged(slot: Slot, cleared: boolean): Promise<void> {
    const configured = await this.syncConfigured(slot, { clearWhenRemoved: cleared })
    if (!slot.runtime) return
    const { configWatch } = this.host
    const check = await configWatch.inspectCodexConfig(slot)
    if (!check.runtimeStale && !(cleared && configured === null)) return
    await configWatch.reconcileCodexRuntime(slot, { ...check, runtimeStale: true, stale: true })
  }

  /**
   * Notes that the running process only finishes its turns, with a new sign-in there for the next
   * one. Until then a refusal of the sign-in it holds says nothing of the new one.
   */
  async supersede(slot: Slot, launched: AgentRun | null): Promise<void> {
    if (!launched || slot.launched !== launched) return
    if (await this.signedInSince(slot, launched.startedAt)) slot.supersededRun = launched
  }

  superseded(slot: Slot): boolean {
    return slot.supersededRun !== null && slot.supersededRun === slot.launched
  }

  /** Whether a session was refused for that old sign-in: it goes on once the next process runs. */
  refusedOld(slot: Slot): boolean {
    if (!this.superseded(slot)) return false
    this.host.deps.diagnostics.log('info', `${slot.name}: its old sign-in was refused a request`)
    slot.refusedOld = true
    return true
  }

  /** The sessions refused before may go on, with the sign-in the process that runs now holds. */
  goesOn(slot: Slot): boolean {
    if (!slot.refusedOld || slot.signIn !== 'signed-in' || this.superseded(slot)) return false
    slot.refusedOld = false
    return true
  }
}
