import {
  isAgyExplicitAuthRejection,
  isAgyTokenRefreshFailure,
  isAgyTransientNetworkError,
} from '../antigravity-token'
import { t } from '../i18n'
import { formatRpcErrorMessage } from './rpc-error'

type RpcFailure = { message: string; data?: unknown }

/** The words for what the session router reports with a `data.reason`; the agent's own otherwise. */
export function routerText(error: RpcFailure): string {
  const data = error.data as { reason?: unknown; folder?: unknown } | null
  if (data?.reason === 'folder_missing') {
    return t('agent.sessionFolderMissing', { folder: String(data.folder ?? '(none)') })
  }
  if (data?.reason === 'no_session_flag') return t('agent.noSessionFlag')
  return formatRpcErrorMessage(error)
}

const GLM_MISSING_KEY = /no api key found.*Z_AI_API_KEY/i

/** Extracts `glm-acp-agent`'s missing-key message when it surfaces as an uncoded JSON-RPC error. */
export function glmMissingKeyText(error: RpcFailure): string | null {
  const details = (error.data as { details?: unknown } | null)?.details
  if (typeof details === 'string' && GLM_MISSING_KEY.test(details)) return details
  if (GLM_MISSING_KEY.test(error.message)) return error.message
  return null
}

/** Extracts an Antigravity OAuth refresh-token rejection message from a JSON-RPC error. */
export function agyRefreshFailureText(error: RpcFailure): string | null {
  const details = (error.data as { details?: unknown } | null)?.details
  if (typeof details === 'string' && isAgyTokenRefreshFailure(details)) return details
  const routed = routerText(error)
  if (isAgyTokenRefreshFailure(routed)) return routed
  if (isAgyTokenRefreshFailure(error.message)) return error.message
  return null
}

/** Extracts an Antigravity transient network error from a JSON-RPC error, excluding explicit auth rejections. */
export function agyTransientNetworkText(error: RpcFailure): string | null {
  const details = (error.data as { details?: unknown } | null)?.details
  const formatted = formatRpcErrorMessage(error)
  const routed = routerText(error)
  const candidates = [
    ...(typeof details === 'string' ? [details] : []),
    formatted,
    routed,
    error.message,
  ]
  if (candidates.some((text) => isAgyExplicitAuthRejection(text))) return null
  for (const text of candidates) {
    if (isAgyTransientNetworkError(text)) return text
  }
  return null
}
