import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { tempFolder } from '../testing/temp'
import { codexRenewalDue } from '../vendor-usage/codex'
import { RENEWAL_SAID, renewalFailure, RenewalLog } from './renewal'

const AT = '\x1b[2m2026-12-24T10:00:00.000000Z\x1b[0m \x1b[31mERROR\x1b[0m'
const line = (said: string) => `${AT} codex_login::auth::manager: Failed to refresh token: ${said}`
const COULD_NOT = 'Your access token could not be refreshed'

describe('renewalFailure', () => {
  it.each([
    [`${COULD_NOT} because your refresh token was already used. Please log out and sign in again.`],
    [`${COULD_NOT} because your refresh token has expired. Please log out and sign in again.`],
    [`${COULD_NOT} because your refresh token was revoked. Please log out and sign in again.`],
    [`${COULD_NOT}. Please log out and sign in again.`],
  ])('takes "%s" for a refusal', (said) => {
    expect(renewalFailure(line(said))).toBe('refused')
  })

  it.each([
    ['Failed to refresh token: 503 Service Unavailable', 'unavailable'],
    ['Failed to refresh token: 403 Forbidden', 'unavailable'],
    ['credential commit lock timed out', 'not-kept'],
    ['credential persistence task failed', 'not-kept'],
    ['failed to write OAuth tokens to keyring: locked', 'not-kept'],
    [
      `${COULD_NOT} because you have since logged out or signed in to another account. Please sign in again.`,
      'switched',
    ],
    // Codex words a request that never left and one that got no answer the same.
    ['error sending request for url (https://auth.openai.com/oauth/token)', 'unknown'],
    ['OAuth token response is invalid', 'unknown'],
    ['words no version said yet', 'unknown'],
  ])('takes "%s" for %s, never for a refusal', (said, failure) => {
    expect(renewalFailure(line(said))).toBe(failure)
  })

  it('leaves the exchange it is told of twice, an MCP server and other lines alone', () => {
    const status = 'codex_login::auth::manager: Failed to refresh token status=401 Unauthorized'
    expect(renewalFailure(`${AT} ${status}`)).toBeNull()
    expect(renewalFailure(`${AT} rmcp::auth: Failed to refresh token: expired`)).toBeNull()
    expect(renewalFailure(`${AT} codex_core::client: stream error`)).toBeNull()
    expect(renewalFailure('')).toBeNull()
  })

  it('reads whole lines from any pieces, and says each without what Codex wrote', () => {
    const log = new RenewalLog()
    const text = `${line('Failed to refresh token: 500 SENTINEL')}\r\n${line('credential commit lock timed out')}\n`
    const failures = [...text].flatMap((character) => log.push(character))
    expect(failures).toEqual(['unavailable', 'not-kept'])
    expect(log.push(line('OAuth token response is invalid'))).toEqual([])
    log.clear()
    expect(log.push('\n')).toEqual([])
    expect(Object.values(RENEWAL_SAID).join(' ')).not.toMatch(/token|https?:/i)
  })
})

describe('codexRenewalDue', () => {
  const NOW = Date.UTC(2026, 11, 25)
  const jwt = (claims: object) =>
    ['header', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'signature'].join('.')
  const kept = async (file: unknown): Promise<string> => {
    const folder = await tempFolder('kettu-codex-renewal-')
    await mkdir(folder, { recursive: true })
    const text = typeof file === 'string' ? file : JSON.stringify(file)
    await writeFile(path.join(folder, 'auth.json'), text)
    return folder
  }
  const ending = (inMs: number) => ({
    tokens: { access_token: jwt({ exp: (NOW + inMs) / 1000 }) },
  })

  it('follows the end of the access token, five minutes ahead as Codex does', async () => {
    expect(await codexRenewalDue(await kept(ending(-60_000)), NOW)).toBe(true)
    expect(await codexRenewalDue(await kept(ending(4 * 60_000)), NOW)).toBe(true)
    expect(await codexRenewalDue(await kept(ending(6 * 60_000)), NOW)).toBe(false)
  })

  it('follows the last renewal of a token that does not say when it ends', async () => {
    const renewed = (days: number) => ({
      tokens: { access_token: 'opaque' },
      last_refresh: new Date(NOW - days * 86_400_000).toISOString(),
    })
    expect(await codexRenewalDue(await kept(renewed(9)), NOW)).toBe(true)
    expect(await codexRenewalDue(await kept(renewed(7)), NOW)).toBe(false)
    expect(
      await codexRenewalDue(await kept({ tokens: { access_token: 'opaque' } }), NOW),
    ).toBeNull()
  })

  it('has nothing to renew with an API key, and does not know what it cannot read', async () => {
    expect(await codexRenewalDue(await kept({ OPENAI_API_KEY: 'mock' }), NOW)).toBe(false)
    expect(await codexRenewalDue(await kept('{ half written'), NOW)).toBeNull()
    expect(await codexRenewalDue(await tempFolder('kettu-codex-empty-'), NOW)).toBeNull()
  })
})
