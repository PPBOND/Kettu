import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { HostEvent, HostMethod, Project, SessionSummary } from '@shared/agent-host'
import { harnessOf, isAgentId, type AgentId } from '@shared/agents'
import type { Platform } from '@shared/platform'
import { DEFAULT_BOT_LIMITS, type BotRequest, type BotView } from '@shared/bots'
import { DEVICE_ID, type DeviceProjectAccess, type PortDevice } from '@shared/remote/device'
import { HostError } from './errors'
import { isAbsolutePath, isInside, samePath } from './paths'
import { JsonFile, type LogFn } from './storage'

const GUEST_READS = new Set<HostMethod>([
  'agents.list',
  'agents.options',
  'projects.list',
  'projects.noProject',
  'sessions.list',
  'sessions.create',
  'paths.complete',
  'paths.drives',
  'paths.mkdir',
  'bots.list',
  'bots.get',
  'bots.readAvatar',
  'bots.update',
  'bots.show',
  'bots.sendMain',
  'bots.listTargets',
])

const PROJECT_REQUESTS = new Set<HostMethod>([
  'bots.dispatch',
  'projects.add',
  'projects.touch',
  'files.list',
  'files.listFolder',
  'files.read',
  'files.search',
  'files.watch',
  'files.unwatch',
  'files.create',
  'files.write',
  'files.rename',
  'files.delete',
  'files.copy',
  'files.upload',
  'media.authorize',
])

const SESSION_REQUESTS = new Set<HostMethod>([
  'sessions.open',
  'sessions.snapshot',
  'sessions.page',
  'sessions.entry',
  'sessions.requests',
  'sessions.outline',
  'sessions.find',
  'sessions.outputs',
  'sessions.watch',
  'sessions.unwatch',
  'sessions.cancel',
  'sessions.rename',
  'sessions.prompt',
  'sessions.queue',
  'sessions.setConfigOption',
])

export function guestDenied(): never {
  throw new HostError('forbidden', 'This action is outside the paired device’s workspace.')
}

export function guestText(content: unknown): void {
  if (
    !Array.isArray(content) ||
    content.some((item) => item?.type !== 'text' || item.command !== undefined)
  )
    guestDenied()
}

export function guestAgent(agentId: AgentId, projectAccess: DeviceProjectAccess): boolean {
  return (
    projectAccess === 'hidden' || harnessOf(agentId) === 'claude-code' || agentId === 'fake-agent'
  )
}

const GUEST_OPTIONS = ['model', 'effort'] as const

export function guestOptions(options?: Readonly<Record<string, unknown>>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const key of GUEST_OPTIONS) {
    const value = options?.[key]
    if (typeof value === 'string') result[key === 'effort' ? 'thought_level' : key] = value
  }
  return result
}

export function guestBot(
  bot: BotView,
  mainSessionId: string | null,
  hideListOnly = false,
): BotView {
  if (hideListOnly) return { ...bot, mainSessionId, chats: [], guestMainOnly: true }
  return {
    id: bot.id,
    name: bot.name,
    description: bot.description,
    handle: bot.handle,
    avatar: bot.avatar,
    agentId: bot.agentId,
    model: bot.model,
    effort: bot.effort,
    grants: [],
    limits: { ...DEFAULT_BOT_LIMITS },
    paused: bot.paused,
    mainSessionId,
    guestMainOnly: true,
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
    roleMarkdown: '',
    authorizedHosts: [],
    unassignedTargetPolicy: 'ask',
    targetMode: 'selected',
    targets: [],
    scope: { level: 'read', web: false },
    status: bot.paused ? 'paused' : 'idle',
    unread: false,
    activeCount: 0,
    needsYouCount: 0,
    pendingHostCount: 0,
    todayCount: 0,
    memoryCount: 0,
    lastActivityAt: null,
  }
}

type BotSelection = Pick<BotView, 'agentId' | 'model' | 'effort'>
type GuestBotSelection = BotSelection & { revision: number }
type DeviceLists = { projects: string[]; tasks: string[] }
type GuestBotFile = {
  version: 1
  choices: Record<string, GuestBotSelection>
  lists?: Record<string, DeviceLists>
}

function parseBotChoices(data: Record<string, unknown>): GuestBotFile | string {
  if (!data.choices || typeof data.choices !== 'object' || Array.isArray(data.choices))
    return 'Invalid isolated Bot choices'
  const choices: GuestBotFile['choices'] = Object.create(null)
  for (const [key, value] of Object.entries(data.choices)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(key) || !value || typeof value !== 'object')
      return 'Invalid isolated Bot choice'
    const { agentId, model, effort, revision } = value as Record<string, unknown>
    if (
      !isAgentId(agentId) ||
      (model !== null && typeof model !== 'string') ||
      (effort !== null && typeof effort !== 'string') ||
      typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    )
      return 'Invalid isolated Bot choice'
    choices[key] = { agentId, model, effort, revision }
  }
  const lists: Record<string, DeviceLists> = Object.create(null)
  if (data.lists && typeof data.lists === 'object' && !Array.isArray(data.lists)) {
    for (const [id, value] of Object.entries(data.lists)) {
      if (!DEVICE_ID.test(id) || !value || typeof value !== 'object') continue
      const { projects, tasks } = value as Record<string, unknown>
      lists[id] = {
        projects: Array.isArray(projects)
          ? projects.filter((v): v is string => typeof v === 'string')
          : [],
        tasks: Array.isArray(tasks) ? tasks.filter((v): v is string => typeof v === 'string') : [],
      }
    }
  }
  return { version: 1, choices, lists }
}

export function guestTask(
  botId: string,
  prompt: string,
  session: SessionSummary,
  platform: Platform,
  hostName: string,
): BotRequest {
  const running = session.status === 'running' || session.status === 'starting'
  const status = running
    ? 'running'
    : session.status === 'failed'
      ? 'failed'
      : session.status === 'awaiting_permission'
        ? 'waiting_user'
        : 'delivered'
  return {
    id: session.id,
    botId,
    title: session.title ?? '',
    prompt,
    source: { kind: 'main' },
    targetHostId: null,
    targetHostName: hostName,
    targetPlatform: platform,
    projectPath: session.projectPath,
    projectName: (platform === 'win32' ? path.win32 : path.posix).basename(session.projectPath),
    agentId: session.agentId,
    model: session.model,
    scope: { level: 'read', web: false },
    worktree: false,
    branch: null,
    sessionId: session.id,
    status,
    summary: null,
    error: null,
    dedupKey: null,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    startedAt: session.createdAt,
    endedAt: status === 'delivered' || status === 'failed' ? session.updatedAt : null,
    archivedAt: session.archivedAt,
  }
}

export class GuestWorkspaces {
  private readonly paths: path.PlatformPath
  private readonly canonicalRoots = new Map<string, string>()
  private readonly botFile: JsonFile<GuestBotFile>
  private botChoices: Promise<GuestBotFile> | null = null
  private loadedBotChoices: GuestBotFile['choices'] = {}
  private loadedLists: NonNullable<GuestBotFile['lists']> = {}

  constructor(
    private readonly userData: string,
    private readonly platform: Platform,
    private readonly sessionOwner: (
      sessionId: string,
      filesIsolated: boolean,
    ) => string | undefined,
    log: LogFn,
  ) {
    this.paths = platform === 'win32' ? path.win32 : path.posix
    this.botFile = new JsonFile({
      file: this.paths.join(userData, 'state', 'isolated-bot-choices.json'),
      version: 1,
      migrations: {},
      parse: parseBotChoices,
      empty: () => ({ version: 1, choices: Object.create(null) }),
      log,
    })
  }

  private loadBotChoices(): Promise<GuestBotFile> {
    return (this.botChoices ??= this.botFile.load().then((file) => {
      this.loadedBotChoices = file.choices
      this.loadedLists = file.lists ??= Object.create(null)
      return file
    }))
  }

  currentBotSelection(bot: BotView): GuestBotSelection {
    return (
      (Object.hasOwn(this.loadedBotChoices, bot.id)
        ? this.loadedBotChoices[bot.id]
        : undefined) ?? {
        agentId: bot.agentId,
        model: bot.model,
        effort: bot.effort,
        revision: 0,
      }
    )
  }

  async botSelection(bot: BotView): Promise<GuestBotSelection> {
    await this.loadBotChoices()
    return this.currentBotSelection(bot)
  }

  async loadLists(deviceId: string): Promise<void> {
    await this.loadBotChoices()
    // A device may already have projects created in its earlier managed workspace.
    if (!this.canonicalRoots.has(deviceId)) await this.root(deviceId)
  }

  showsProject(deviceId: string, projectPath: string): boolean {
    return (
      this.ownsProject(deviceId, projectPath) ||
      (this.loadedLists[deviceId]?.projects.some((p) => samePath(p, projectPath, this.platform)) ??
        false)
    )
  }

  showsTask(deviceId: string, taskId: string): boolean {
    return this.loadedLists[deviceId]?.tasks.includes(taskId) ?? false
  }

  async showInList(deviceId: string, list: keyof DeviceLists, value: string): Promise<boolean> {
    const data = await this.loadBotChoices()
    if (!DEVICE_ID.test(deviceId) || this.botFile.readOnly) guestDenied()
    const current = this.loadedLists[deviceId] ?? { projects: [], tasks: [] }
    if (current[list].includes(value)) return false
    this.loadedLists[deviceId] = { ...current, [list]: [...current[list], value] }
    this.botFile.save({ ...data, choices: { ...data.choices }, lists: { ...this.loadedLists } })
    await this.botFile.flush()
    return true
  }

  async updateBotSelection(
    bot: BotView,
    changes: Partial<BotSelection>,
    projectAccess: DeviceProjectAccess,
  ): Promise<boolean> {
    if (
      Object.keys(changes).some((key) => key !== 'agentId' && key !== 'model' && key !== 'effort')
    )
      guestDenied()
    const data = await this.loadBotChoices()
    const previous = this.currentBotSelection(bot)
    if (this.botFile.readOnly) guestDenied()
    const next = { ...previous, ...changes }
    if (!guestAgent(next.agentId, projectAccess))
      throw new HostError('forbidden', 'Choose an agent that supports isolated conversations.')
    if (
      next.agentId === previous.agentId &&
      next.model === previous.model &&
      next.effort === previous.effort
    )
      return false
    data.choices[bot.id] = { ...next, revision: previous.revision + 1 }
    this.botFile.save({ ...data, choices: { ...data.choices }, lists: { ...this.loadedLists } })
    await this.botFile.flush()
    return true
  }

  async root(deviceId: string): Promise<string> {
    if (!DEVICE_ID.test(deviceId)) guestDenied()
    const base = this.paths.join(await realpath(this.userData), 'remote-projects')
    await mkdir(base, { recursive: true, mode: 0o700 })
    if (!samePath(await realpath(base), base, this.platform)) guestDenied()
    const root = this.paths.join(base, deviceId)
    await mkdir(root, { recursive: true, mode: 0o700 })
    const resolved = await realpath(root)
    if (!samePath(resolved, root, this.platform)) guestDenied()
    this.canonicalRoots.set(deviceId, resolved)
    return resolved
  }

  ownsProject(deviceId: string, projectPath: string): boolean {
    const root = this.canonicalRoots.get(deviceId)
    return root !== undefined && isInside(projectPath, root, this.platform)
  }

  ownsSession(device: PortDevice, sessionId: string): boolean {
    return this.sessionOwner(sessionId, device.projectAccess === 'isolated') === device.id
  }

  projects(deviceId: string, projects: readonly Project[]): Project[] {
    return projects
      .filter((project) => this.ownsProject(deviceId, project.path))
      .map(({ path, name, missing, lastOpenedAt, archivedAt }) => ({
        path,
        name,
        missing,
        lastOpenedAt,
        archivedAt,
      }))
  }

  async project(deviceId: string, projectPath: string): Promise<string> {
    const root = await this.root(deviceId)
    if (
      !isAbsolutePath(projectPath, this.platform) ||
      !(samePath(projectPath, root, this.platform) || this.ownsProject(deviceId, projectPath))
    ) {
      guestDenied()
    }
    const resolved = await realpath(projectPath)
    if (!samePath(resolved, root, this.platform) && !this.ownsProject(deviceId, resolved))
      guestDenied()
    return resolved
  }

  async scratch(deviceId: string): Promise<string> {
    return mkdtemp(this.paths.join(await this.root(deviceId), 'session-'))
  }

  async completion(deviceId: string, written: string): Promise<string> {
    const root = await this.root(deviceId)
    if (!written || written === '~' || written === '~/' || written === '~\\') {
      return root + this.paths.sep
    }
    const parent =
      written.endsWith('/') || written.endsWith('\\') ? written : this.paths.dirname(written)
    await this.project(deviceId, parent)
    const exact = await realpath(written).catch(() => null)
    if (exact && !samePath(root, exact, this.platform) && !this.ownsProject(deviceId, exact)) {
      guestDenied()
    }
    return written
  }

  async authorize(method: HostMethod, params: unknown, device: PortDevice): Promise<void> {
    const input = (params ?? {}) as Record<string, unknown>
    if (GUEST_READS.has(method)) {
      await this.root(device.id)
      if (typeof input.projectPath === 'string') await this.project(device.id, input.projectPath)
      return
    }
    if (PROJECT_REQUESTS.has(method)) {
      if (
        method === 'media.authorize' &&
        (input.sessionId !== undefined || input.grantSessionId !== undefined)
      )
        guestDenied()
      if (method === 'files.upload' && !(input.source as { bytes?: unknown })?.bytes) guestDenied()
      const path =
        method === 'projects.add' || method === 'projects.touch' ? input.path : input.projectPath
      if (typeof path !== 'string') guestDenied()
      const resolved = await this.project(device.id, path)
      if (!this.ownsProject(device.id, resolved)) guestDenied()
      if (!samePath(resolved, path, this.platform)) guestDenied()
      return
    }
    if (method === 'sessions.show') {
      const ids = input.sessionIds
      if (!Array.isArray(ids) || ids.some((id) => !this.ownsSession(device, id))) guestDenied()
      return
    }
    if (SESSION_REQUESTS.has(method)) {
      const id = input.sessionId
      if (typeof id !== 'string' || !this.ownsSession(device, id)) guestDenied()
      if (
        device.projectAccess === 'isolated' &&
        (method === 'sessions.prompt' || method === 'sessions.queue')
      )
        guestText(input.content)
      if (device.projectAccess === 'isolated' && method === 'sessions.setConfigOption') {
        const { optionId, value } = input
        if (!GUEST_OPTIONS.some((key) => key === optionId) || typeof value !== 'string')
          guestDenied()
      }
      return
    }
    guestDenied()
  }

  event(device: PortDevice, event: HostEvent): HostEvent | null {
    const deviceId = device.id
    if (device.projectAccess === 'hidden') {
      switch (event.type) {
        case 'projects.changed':
          return {
            ...event,
            projects: event.projects.filter((p) => this.showsProject(deviceId, p.path)),
          }
        case 'session.summary':
          return this.ownsSession(device, event.summary.id) ||
            this.showsProject(deviceId, event.summary.projectOwner ?? event.summary.projectPath)
            ? event
            : null
        case 'task.changed':
          return this.showsTask(deviceId, event.task.id) ? event : null
        default:
          return event
      }
    }
    switch (event.type) {
      case 'bot.removed':
        return event
      case 'projects.changed':
        return {
          type: event.type,
          projects: this.projects(deviceId, event.projects),
        }
      case 'session.summary':
        return this.ownsSession(device, event.summary.id) ? event : null
      case 'session.patches':
        return this.ownsSession(device, event.batch.sessionId) ? event : null
      case 'files.changed':
        return this.ownsProject(deviceId, event.projectPath) ? event : null
      default:
        return null
    }
  }
}
