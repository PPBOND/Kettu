import type { AgentHost } from '../host'
import type { Handlers } from '../rpc'
import type { GuestHandlers } from './guest-handlers'
import { fromDevice } from './helpers'

export function workflowCardHandlers(
  host: Pick<AgentHost, 'workflowSuggestions' | 'tasks' | 'diagnostics'>,
  guests: GuestHandlers,
): Pick<
  Handlers,
  'workflows.suggestions' | 'workflows.suggestionFile' | 'workflows.answerSuggestion'
> {
  return {
    'workflows.suggestions': ({ sessionId }) => host.workflowSuggestions.forSession(sessionId),
    'workflows.suggestionFile': async ({ id }) => ({
      text: await host.workflowSuggestions.file(id),
    }),
    'workflows.answerSuggestion': async ({ id, answer, reason, ...first }, { device, portId }) => {
      const from = fromDevice(device)
      switch (answer) {
        case 'start': {
          const { view, done } = await host.workflowSuggestions.start(
            id,
            { ...first, portId },
            from,
          )
          void done
            .then(({ answer }) =>
              answer.kind === 'started'
                ? guests.taskStarted(device, host.tasks.get(answer.taskId))
                : undefined,
            )
            .catch((error: unknown) =>
              host.diagnostics.log(
                'warn',
                `Workflow card ${id} stopped: ${(error as Error).message}`,
              ),
            )
          return view
        }
        case 'decline':
        case 'another':
          return host.workflowSuggestions.decline(id, from, answer === 'another')
        case 'reconsider':
          return host.workflowSuggestions.reconsider(id)
        case 'save':
          return host.workflowSuggestions.save(id, from, first.pins)
        case 'not_save':
          return host.workflowSuggestions.notSave(id, from)
        case 'revoke':
          return host.workflowSuggestions.revoke(id, 'user', {
            ...(reason !== undefined ? { reason } : {}),
            device: from,
          })
      }
    },
  }
}
