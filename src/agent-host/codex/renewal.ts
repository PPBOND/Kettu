// How a renewal of its ChatGPT sign-in went wrong, as far as Codex says. Codex alone exchanges and
// keeps the tokens, and its protocol tells nothing of it: `account/read` answers from memory, also
// after an exchange that failed. What it does say is a line on stderr, read here (CLI 0.179) for
// the kind alone, so that nothing Codex writes there is kept or shown.

import { stripAnsi } from '../exit-reason'

export type RenewalFailure =
  /** The service refused the refresh token: spent, expired or revoked. */
  | 'refused'
  /** The folder holds another account's sign-in by now, or none, so this process keeps an old one. */
  | 'switched'
  /** The service answered with an error that says nothing of the refresh token. */
  | 'unavailable'
  /** The tokens may have been exchanged, but Codex could not keep the new ones. */
  | 'not-kept'
  /** No answer that Codex could use: the refresh token may be spent or not. */
  | 'unknown'

/** What the log says of each, for good: never what Codex wrote. */
export const RENEWAL_SAID: Record<RenewalFailure, string> = {
  refused: 'the service refused to renew its sign-in',
  switched: 'its folder no longer holds the sign-in it runs on',
  unavailable: 'the service could not renew its sign-in for now',
  'not-kept': 'Codex could not keep its renewed sign-in',
  unknown: 'renewing its sign-in got no usable answer, so whether it was renewed is not known',
}

// Only Codex's own sign-in: an MCP server's is renewed elsewhere.
const FAILED = /\bcodex_(?:login|core)\b.*?\bFailed to refresh token: (.+)$/
// Codex's own sentences for a refusal, which name no code. The last one is any other refusal's.
const REFUSED =
  /refresh token (?:has expired|was already used|was revoked)|could not be refreshed\. Please log out/i
const SWITCHED = /since logged out or signed in to another account/i
const UNAVAILABLE = /^Failed to refresh token: \d{3}\b/i
const NOT_KEPT =
  /credential commit lock|credential persistence|credentials changed during refresh|auth storage commit lock|\bkeyring\b|auth file has no parent/i

/** The failed renewal a line of Codex's log tells of; null for every other line. */
export function renewalFailure(line: string): RenewalFailure | null {
  const said = FAILED.exec(stripAnsi(line).trimEnd())?.[1]
  if (said === undefined) return null
  if (SWITCHED.test(said)) return 'switched'
  if (REFUSED.test(said)) return 'refused'
  if (UNAVAILABLE.test(said)) return 'unavailable'
  if (NOT_KEPT.test(said)) return 'not-kept'
  // Its HTTP client words a connection never made as it does one that broke after the request.
  return 'unknown'
}

const LINE_LIMIT = 4 * 1024

/** The failed renewals in what a process writes to stderr, which comes in any pieces. */
export class RenewalLog {
  private rest = ''

  push(text: string): RenewalFailure[] {
    const lines = (this.rest + text).split('\n')
    this.rest = lines.pop()!.slice(-LINE_LIMIT)
    return lines.flatMap((line) => renewalFailure(line) ?? [])
  }

  clear(): void {
    this.rest = ''
  }
}
