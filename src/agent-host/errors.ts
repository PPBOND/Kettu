// Errors that cross the port with a code the renderer can act on.

import { createRedactor } from '@shared/log/redact'
import type { PortError, PortErrorCode } from '@shared/port-rpc'

const redactProviderError = createRedactor()

/** Keeps provider text verbatim except for credentials before it is saved or sent to devices. */
export function providerErrorMessage(...values: unknown[]): string | undefined {
  const messages = new Set<string>()
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) messages.add(redactProviderError(value))
  }
  return messages.size ? [...messages].join('\n') : undefined
}

export class HostError extends Error {
  constructor(
    readonly code: PortErrorCode,
    message: string,
    readonly data?: unknown,
  ) {
    super(message)
    this.name = 'HostError'
  }

  toPortError(): PortError {
    return this.data === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, data: this.data }
  }
}

export function invalidParams(message: string, data?: unknown): HostError {
  return new HostError('invalid_params', message, data)
}

export function notFound(message: string): HostError {
  return new HostError('not_found', message)
}

export function isHostError(error: unknown): error is HostError {
  return error instanceof HostError
}
