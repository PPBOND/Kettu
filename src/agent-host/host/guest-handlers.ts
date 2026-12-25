// What a paired device gets of the host when its owner keeps their projects from it. A `hidden`
// device works as any other, but is not told of the projects, sessions, tasks and Bot chats that
// are not its own; an `isolated` one has a workspace and conversations of its own and nothing else.
// Every window and other device goes straight to the host's own handlers, which are passed in here
// rather than written a second time.

import type { AgentStatus, HostEvent, HostMethod, SessionSummary } from '@shared/agent-host'
import type { BotView } from '@shared/bots'
import type { Platform } from '@shared/platform'
import { hasHiddenProjects, type PortDevice } from '@shared/remote/device'
import type { UserContent } from '@shared/thread'
import type { AgentManager } from '../agents'
import { CapabilityError } from '../artifacts/runtime/dispatcher'
import type { BotManager } from '../bots/manager'
import { HostError } from '../errors'
import {
  guestAgent,
  guestBot,
  guestDenied,
  guestOptions,
  guestTask,
  guestText,
  type GuestWorkspaces,
} from '../guest-workspaces'
import type { Projects } from '../projects'
import type { Handlers, RequestContext } from '../rpc'
import type { SessionManager } from '../sessions'
import { fromDevice } from './helpers'

export interface GuestHost {
  readonly guests: GuestWorkspaces
  readonly platform: Platform
  readonly agents: Pick<AgentManager, 'list'>
  readonly bots: Pick<BotManager, 'get'>
  readonly projects: Pick<Projects, 'find' | 'list' | 'noProject'>
  readonly sessions: Pick<SessionManager, 'create' | 'queue' | 'guestBotSession' | 'guestBotTasks'>
  hostName(): string
  /** Tells the devices with hidden projects alone, whose view of it changed. */
  tellGuests(event: HostEvent): void
}

type GuestDevice = PortDevice & { projectAccess: 'hidden' | 'isolated' }

/** The status of an agent without its account, its programs and its folders. */
function agentForGuest(agent: AgentStatus): AgentStatus {
  return {
    id: agent.id,
    name: agent.name,
    harnessId: agent.harnessId,
    harnessName: agent.harnessName,
    isDefault: agent.isDefault,
    registered: agent.registered,
    disabled: agent.disabled,
    hidden: agent.hidden,
    apiKey: null,
    state: agent.state,
    version: agent.version,
    package: null,
    signIn: agent.signIn,
    authMethods: [],
    canLogout: false,
    account: null,
    limits: agent.limits,
    detail: null,
    installUrl: null,
    progress: [],
    launchCommand: '',
    binaryOverride: null,
    binaryCommand: null,
    update: null,
    updateCheckedAt: null,
    updateSkipped: false,
    task: null,
    installMethods: [],
    cli: null,
    configDir: null,
    kettuServer: { runs: false, active: null },
    capabilities: {
      loadSession: false,
      listSessions: false,
      resumeSession: agent.capabilities.resumeSession,
      closeSession: false,
      deleteSession: false,
      forkSession: false,
      forkAtMessage: false,
      steering: false,
      reports: false,
      context: false,
      liveContext: false,
      account: false,
      mcpHttp: false,
      prompt: null,
    },
  }
}

export class GuestHandlers {
  /** The Bots whose first conversation with a device starts now. */
  private readonly botStarts = new Set<string>()

  constructor(private readonly host: GuestHost) {}

  /** The event as the device may see it; null for none of it. */
  event(device: PortDevice, event: HostEvent): HostEvent | null {
    const { guests } = this.host
    if (
      device.projectAccess === 'hidden' &&
      event.type === 'task.changed' &&
      event.task.from &&
      guests.ownsSession(device, event.task.from.sessionId)
    ) {
      return event
    }
    if (event.type !== 'bot.changed') return guests.event(device, event)
    return { type: event.type, bot: this.botNow(device, event.bot).view }
  }

  /** A device's task shows in its list from now on, though the host's other tasks do not. */
  async taskStarted(
    device: PortDevice | null,
    task: Extract<HostEvent, { type: 'task.changed' }>['task'],
  ): Promise<void> {
    if (device?.projectAccess !== 'hidden') return
    if (await this.host.guests.showInList(device.id, 'tasks', task.id)) {
      this.host.tellGuests({ type: 'task.changed', task })
    }
  }

  /** `own`, with what the devices with hidden projects get instead. */
  over(own: Handlers): Handlers {
    const { guests, sessions, agents } = this.host
    /** Refused to both kinds of device, since it tells of what is not theirs. */
    const refused = <M extends HostMethod>(method: M): Handlers[M] =>
      ((params, ctx) =>
        hasHiddenProjects(ctx.device)
          ? guestDenied()
          : (own[method] as (p: typeof params, c: RequestContext) => unknown)(
              params,
              ctx,
            )) as Handlers[M]
    /** Bot answers show the device's own main conversation with it. */
    const seenBot = async (device: PortDevice | null, bot: BotView): Promise<BotView> =>
      hasHiddenProjects(device) ? (await this.bot(device, bot)).view : bot
    return {
      ...own,
      'agents.list': async (params, ctx) => {
        const listed = (await own['agents.list'](params, ctx)) as AgentStatus[]
        const { device } = ctx
        if (!hasHiddenProjects(device)) return listed
        return listed
          .filter((agent) => guestAgent(agent.id, device.projectAccess))
          .map(agentForGuest)
      },
      'agents.options': (params, ctx) =>
        ctx.device?.projectAccess === 'isolated' ? [] : own['agents.options'](params, ctx),
      'projects.list': async (params, ctx) => {
        const list = await own['projects.list'](params, ctx)
        const { device } = ctx
        if (device?.projectAccess === 'hidden') {
          await guests.loadLists(device.id)
          return list.filter((project) => guests.showsProject(device.id, project.path))
        }
        return device?.projectAccess === 'isolated' ? guests.projects(device.id, list) : list
      },
      'projects.add': async (params, ctx) => {
        const project = await own['projects.add'](params, ctx)
        const { device } = ctx
        if (device?.projectAccess === 'hidden') await this.showProject(device, project.path)
        return device?.projectAccess === 'isolated'
          ? (guests.projects(device.id, [project])[0] ?? guestDenied())
          : project
      },
      'projects.noProject': (params, ctx) =>
        ctx.device?.projectAccess === 'isolated'
          ? { pinnedAt: null }
          : own['projects.noProject'](params, ctx),
      'paths.complete': async (params, ctx) => {
        const { device } = ctx
        if (device?.projectAccess !== 'isolated') return own['paths.complete'](params, ctx)
        const path = await guests.completion(device.id, params.path)
        return own['paths.complete']({ ...params, path }, ctx)
      },
      'paths.drives': async (params, ctx) =>
        ctx.device?.projectAccess === 'isolated'
          ? [await guests.root(ctx.device.id)]
          : own['paths.drives'](params, ctx),
      'paths.mkdir': async (params, ctx) => {
        const { device } = ctx
        if (device?.projectAccess !== 'isolated') return own['paths.mkdir'](params, ctx)
        const parent = await guests.project(device.id, params.parent)
        return own['paths.mkdir']({ ...params, parent }, ctx)
      },
      'sessions.list': async (params, ctx) => {
        const { device } = ctx
        const whole =
          device?.projectAccess !== 'isolated' &&
          !(device?.projectAccess === 'hidden' && params.projectPath === undefined)
        if (!device || whole) return own['sessions.list'](params, ctx)
        if (device.projectAccess === 'hidden') await guests.loadLists(device.id)
        const { since, ...all } = params
        const changed = ((await own['sessions.list'](all, ctx)) as SessionSummary[]).filter(
          (item) =>
            guests.ownsSession(device, item.id) ||
            (device.projectAccess === 'hidden' &&
              guests.showsProject(device.id, item.projectOwner ?? item.projectPath)),
        )
        if (since === undefined) return changed
        const delta = await own['sessions.list'](params, ctx)
        const revision = Array.isArray(delta) ? since : delta.revision
        return { revision, full: true, changed, removed: [] }
      },
      // An isolated device reads its own files, never by what a session was let into.
      'files.read': (params, ctx) =>
        own['files.read'](
          ctx.device?.projectAccess === 'isolated' ? { ...params, sessionId: undefined } : params,
          ctx,
        ),
      // These devices use the filtered `sessions.list`, archived sessions included.
      'sessions.listArchived': refused('sessions.listArchived'),
      'sessions.archivedStats': refused('sessions.archivedStats'),
      'sessions.summary': refused('sessions.summary'),
      'sessions.create': async (params, ctx) => {
        const { device, portId } = ctx
        if (device?.projectAccess === 'isolated') {
          if (!guestAgent(params.agentId, device.projectAccess)) guestDenied()
          if (params.prompt) guestText(params.prompt)
          const projectPath =
            params.projectPath === null
              ? await guests.scratch(device.id)
              : await guests.project(device.id, params.projectPath)
          return sessions.create(
            {
              agentId: params.agentId,
              projectPath,
              registerProject: params.projectPath !== null,
              options: guestOptions(params.options),
              remoteGuest: {
                deviceId: device.id,
                ...(params.projectPath === null && { scratch: true }),
              },
              device: fromDevice(device),
              prompt: params.prompt,
            },
            portId,
          )
        }
        if (device?.projectAccess !== 'hidden') return own['sessions.create'](params, ctx)
        // The host's own handler hands on what it is given; a device cannot send this itself.
        const owned = { ...params, remoteGuest: { deviceId: device.id, hideListOnly: true } }
        const created = await own['sessions.create'](owned as typeof params, ctx)
        if (params.projectPath !== null) {
          await this.showProject(device, created.projectOwner ?? created.projectPath)
        }
        return created
      },
      'bots.list': async (params, ctx) => {
        const list = await own['bots.list'](params, ctx)
        const { device } = ctx
        if (!hasHiddenProjects(device)) return list
        return {
          bots: await Promise.all(list.bots.map((bot) => seenBot(device, bot))),
          requests: this.tasksOf(device),
          channels: [],
        }
      },
      'bots.get': async (params, ctx) => seenBot(ctx.device, await own['bots.get'](params, ctx)),
      // A Bot's further pages: the conversations and work of the owner and of others.
      'bots.chats': (params, ctx) =>
        hasHiddenProjects(ctx.device)
          ? { chats: [], before: null }
          : own['bots.chats'](params, ctx),
      'bots.requests': (params, ctx) => {
        const { device } = ctx
        if (!hasHiddenProjects(device)) return own['bots.requests'](params, ctx)
        const requests = this.tasksOf(device).filter(
          (request) =>
            request.botId === params.botId &&
            (params.requestId === undefined || request.id === params.requestId) &&
            (params.sessionId === undefined || request.sessionId === params.sessionId),
        )
        return { requests, before: null }
      },
      'bots.keptWork': (params, ctx) =>
        hasHiddenProjects(ctx.device)
          ? { sessions: 0, projects: [] }
          : own['bots.keptWork'](params, ctx),
      'bots.webhookCalls': (params, ctx) =>
        hasHiddenProjects(ctx.device)
          ? { calls: [], requests: [], before: null }
          : own['bots.webhookCalls'](params, ctx),
      'bots.channelGroups': (params, ctx) =>
        hasHiddenProjects(ctx.device)
          ? { groups: [], chats: [], before: null }
          : own['bots.channelGroups'](params, ctx),
      'bots.show': (params, ctx) => {
        if (!hasHiddenProjects(ctx.device)) return own['bots.show'](params, ctx)
      },
      'bots.create': async (params, ctx) =>
        seenBot(ctx.device, await own['bots.create'](params, ctx)),
      'bots.update': async (params, ctx) => {
        const { device } = ctx
        const { botId, changes } = params
        const onlyAgent = Object.keys(changes).every((key) =>
          ['agentId', 'model', 'effort'].includes(key),
        )
        if (!hasHiddenProjects(device) || (device.projectAccess === 'hidden' && !onlyAgent)) {
          return seenBot(device, await own['bots.update'](params, ctx))
        }
        // The agent a device talks to is its own choice, not the Bot's for everyone.
        const bot = await this.host.bots.get(botId)
        if (
          changes.agentId &&
          !(await agents.list()).some((agent) => agent.id === changes.agentId && agent.registered)
        ) {
          guestDenied()
        }
        if (await guests.updateBotSelection(bot, changes, device.projectAccess)) {
          this.host.tellGuests({ type: 'bot.changed', bot })
        }
        return seenBot(device, bot)
      },
      'bots.export': refused('bots.export'),
      'bots.setPaused': async (params, ctx) =>
        seenBot(ctx.device, await own['bots.setPaused'](params, ctx)),
      'bots.sendMain': (params, ctx) =>
        hasHiddenProjects(ctx.device)
          ? this.sendMain(ctx.device, params, ctx.portId)
          : own['bots.sendMain'](params, ctx),
      'bots.resetMain': async (params, ctx) =>
        seenBot(ctx.device, await own['bots.resetMain'](params, ctx)),
      'bots.newChat': refused('bots.newChat'),
      'bots.prepareChat': refused('bots.prepareChat'),
      'bots.discardPrepared': refused('bots.discardPrepared'),
      'bots.sendChat': refused('bots.sendChat'),
      'bots.archiveChat': refused('bots.archiveChat'),
      'bots.deleteChat': refused('bots.deleteChat'),
      'bots.renameChat': refused('bots.renameChat'),
      'bots.setDefaultChat': refused('bots.setDefaultChat'),
      'bots.restoreChat': refused('bots.restoreChat'),
      'bots.setChatLevel': refused('bots.setChatLevel'),
      'bots.dispatch': async (params, ctx) => {
        const { device, portId } = ctx
        const here =
          device?.projectAccess === 'isolated' ||
          (device?.projectAccess === 'hidden' && params.targetHostId === null)
        if (!hasHiddenProjects(device) || !here) return own['bots.dispatch'](params, ctx)
        if (params.targetHostId !== null) guestDenied()
        const { bot, view, revision } = await this.startable(device, params.botId)
        const session = await sessions.create(
          {
            agentId: view.agentId,
            projectPath:
              device.projectAccess === 'hidden'
                ? params.projectPath
                : await guests.project(device.id, params.projectPath),
            options: guestOptions({ model: view.model, effort: view.effort }),
            title: params.title,
            prompt: [{ type: 'text', text: params.prompt }],
            guestBot: { name: view.name, description: view.description },
            remoteGuest: {
              deviceId: device.id,
              botId: bot.id,
              botRevision: revision,
              task: params.prompt,
              ...(device.projectAccess === 'hidden' ? { hideListOnly: true as const } : {}),
            },
            device: fromDevice(device),
          },
          portId,
        )
        return guestTask(bot.id, params.prompt, session, this.host.platform, this.host.hostName())
      },
      'bots.listTargets': async (params, ctx) => {
        const { device } = ctx
        if (device?.projectAccess === 'isolated') return { targets: [await this.ownTarget(device)] }
        const listed = await own['bots.listTargets'](params, ctx)
        if (device?.projectAccess !== 'hidden') return listed
        await guests.loadLists(device.id)
        const targets = listed.targets.map((target) =>
          target.self
            ? {
                ...target,
                projects: target.projects.filter((project) =>
                  guests.showsProject(device.id, project.path),
                ),
              }
            : target,
        )
        return { ...listed, targets }
      },
      'tasks.list': async (params, ctx) => {
        const list = await own['tasks.list'](params, ctx)
        const { device } = ctx
        if (device?.projectAccess !== 'hidden') return list
        await guests.loadLists(device.id)
        return list.filter(
          (task) =>
            guests.showsTask(device.id, task.id) ||
            (!!task.from && guests.ownsSession(device, task.from.sessionId)),
        )
      },
      'tasks.start': async (params, ctx) => {
        const task = await own['tasks.start'](params, ctx)
        await this.taskStarted(ctx.device, task)
        return task
      },
      'usage.summary': async (params, ctx) => {
        const usage = await own['usage.summary'](params, ctx)
        const { device } = ctx
        if (device?.projectAccess !== 'hidden') return usage
        await guests.loadLists(device.id)
        const projects = usage.projects.filter(
          (row) => row.project === null || guests.showsProject(device.id, row.project),
        )
        return { ...usage, projects }
      },
    }
  }

  private async showProject(device: PortDevice, projectPath: string): Promise<void> {
    const { guests, projects } = this.host
    const project = projects.find(projectPath)
    if (!project || !(await guests.showInList(device.id, 'projects', project.path))) return
    const noProject = projects.noProject()
    this.host.tellGuests({ type: 'projects.changed', projects: projects.list(), noProject })
  }

  /** The Bot as the device sees it, from the choices already read. */
  private botNow(device: PortDevice, bot: BotView): { view: BotView; revision: number } {
    const { guests, sessions } = this.host
    const { revision, ...selection } = guests.currentBotSelection(bot)
    const hidden = device.projectAccess === 'hidden'
    const main = sessions.guestBotSession(device.id, bot.id, selection.agentId, revision, hidden)
    return { view: guestBot({ ...bot, ...selection }, main, hidden), revision }
  }

  private async bot(
    device: PortDevice,
    bot: BotView,
  ): Promise<{ view: BotView; revision: number }> {
    await this.host.guests.botSelection(bot)
    return this.botNow(device, bot)
  }

  /** A Bot the device may give work to now. */
  private async startable(
    device: GuestDevice,
    botId: string,
  ): Promise<{ bot: BotView; view: BotView; revision: number }> {
    const bot = await this.host.bots.get(botId)
    const { view, revision } = await this.bot(device, bot)
    if (!guestAgent(view.agentId, device.projectAccess)) {
      throw new CapabilityError(
        'unsupported',
        'This Bot’s agent cannot run in an isolated workspace',
      )
    }
    if (bot.paused) throw new HostError('forbidden', 'This Bot is paused')
    return { bot, view, revision }
  }

  private tasksOf(device: PortDevice): ReturnType<typeof guestTask>[] {
    return this.host.sessions
      .guestBotTasks(device.id)
      .map(({ botId, prompt, session }) =>
        guestTask(botId, prompt, session, this.host.platform, this.host.hostName()),
      )
  }

  /** Sends to the device's own main conversation with a Bot, which the first message starts. */
  private async sendMain(
    device: GuestDevice,
    params: { botId: string; text: string; content?: UserContent[] },
    portId: string,
  ): Promise<{ sessionId: string; bot: BotView }> {
    const { guests, sessions } = this.host
    const { bot, view, revision } = await this.startable(device, params.botId)
    const prompt: UserContent[] = params.content?.length
      ? params.content
      : [{ type: 'text', text: params.text }]
    if (device.projectAccess === 'isolated') guestText(prompt)
    const key = `${device.id}:${bot.id}`
    if (this.botStarts.has(key)) throw new HostError('busy', 'The Bot is starting')
    this.botStarts.add(key)
    try {
      let sessionId = view.mainSessionId
      if (sessionId !== null) {
        await sessions.queue(sessionId, prompt, portId, fromDevice(device))
      } else {
        const created = await sessions.create(
          {
            agentId: view.agentId,
            projectPath: await guests.scratch(device.id),
            registerProject: false,
            options: guestOptions({ model: view.model, effort: view.effort }),
            title: view.name,
            guestBot: { name: view.name, description: view.description },
            remoteGuest: {
              deviceId: device.id,
              botId: bot.id,
              botRevision: revision,
              scratch: true,
              ...(device.projectAccess === 'hidden' ? { hideListOnly: true as const } : {}),
            },
            prompt,
            device: fromDevice(device),
          },
          portId,
        )
        sessionId = created.id
      }
      return { sessionId, bot: { ...view, mainSessionId: sessionId } }
    } finally {
      this.botStarts.delete(key)
    }
  }

  /** This computer as the place an isolated device's work runs, with the projects it has there. */
  private async ownTarget(device: PortDevice) {
    const { guests, platform, projects, agents } = this.host
    return {
      hostId: null,
      name: this.host.hostName(),
      platform,
      online: true,
      self: true,
      projects: guests
        .projects(device.id, projects.list())
        .map(({ path, name }) => ({ path, name })),
      agents: (await agents.list())
        .filter((agent) => guestAgent(agent.id, 'isolated'))
        .map((agent) => ({
          id: agent.id,
          name: agent.name,
          ready: agent.state === 'ready',
          mcp: false,
        })),
      load: null,
    }
  }
}
