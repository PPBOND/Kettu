import { describe, expect, it } from 'vitest'
import { resolveProviderRoute } from './agent-providers'
import { magpieTakesGateway } from './provider-only'

describe('the providers Magpie takes', () => {
  it('sends its key over HTTPS or to this computer, and only to a gateway at its own origin', () => {
    for (const url of [
      'https://gw.example.com',
      'https://gw.example.com/v1/',
      'http://127.0.0.1:3425',
      'http://localhost:3425/v1',
    ]) {
      expect(magpieTakesGateway(url), url).toBe(true)
    }
    for (const url of [
      'http://gw.example.com',
      'http://192.168.1.4:3425',
      'https://gw.example.com/api/v1',
      'https://gw.example.com/?key=a',
      'https://user@gw.example.com',
      'ftp://127.0.0.1',
      'gw.example.com',
    ]) {
      expect(magpieTakesGateway(url), url).toBe(false)
    }
  })

  it('reaches them directly or not at all, since its history is tied to their address', () => {
    const route = (url: string, extra: object = {}) =>
      resolveProviderRoute('magpie', {
        endpoints: { chat: `${url}/v1`, anthropic: url },
        authKind: 'bearer',
        ...extra,
      })
    expect(route('https://gw.example.com')).toEqual({ kind: 'direct', protocol: 'anthropic' })
    expect(route('http://gw.example.com').kind).toBe('unavailable')
    expect(route('https://gw.example.com', { headers: { 'X-Tenant': 'a' } }).kind).toBe(
      'unavailable',
    )
    expect(route('https://gw.example.com', { authKind: 'x-api-key' }).kind).toBe('unavailable')
  })
})
