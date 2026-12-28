import { providerErrorMessage } from '../errors'
import { t } from '../i18n'

export function retryCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

/** What the thread keeps of a request Claude Code sends again: why, its HTTP status and when. */
export function retryNotice(
  title: string,
  status: string | undefined,
  attempt: number | undefined,
  total: number | undefined,
  delay: number | undefined,
): { kind: 'notice'; severity: 'warning'; title: string; description?: string } {
  const retry =
    attempt && total && delay ? t('agent.retryAttemptIn', { attempt, total, delay }) : undefined
  const description = providerErrorMessage(status, retry)
  return { kind: 'notice', severity: 'warning', title, ...(description ? { description } : {}) }
}
