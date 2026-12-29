import { describe, expect, it } from 'vitest'
import { MAGPIE } from './agents/magpie'
import { listedRelease } from './harness-versions'
import { fetchListing, magpieEntry } from './release-listing'

const HASH = 'ab'.repeat(32)
const sums = (version: string): string =>
  `${'cd'.repeat(32)}  arco-magpie.exe\n${HASH}  Arco-Magpie-${version}-windows-x64.zip\n`

describe("Magpie's release in the listing", () => {
  it('is the archive its hashes name, from its own repository, with its hash', () => {
    const listing = new Map([['arco-magpie', magpieEntry(sums('0.8.1'))]])
    expect(listedRelease(MAGPIE, listing, 'win32', 'x64')).toEqual({
      kind: 'archive',
      version: '0.8.1',
      entry: {
        url: 'https://github.com/PPBOND/magpie-harness/releases/download/v0.8.1/Arco-Magpie-0.8.1-windows-x64.zip',
        sha256: HASH,
        cmd: './arco-magpie.exe',
        args: ['acp'],
      },
    })
    expect(listedRelease(MAGPIE, listing, 'darwin', 'arm64')).toHaveProperty('reason')
  })

  it('is none for hashes that name no plain version of the archive', () => {
    for (const text of ['', 'Not Found', sums('0.8.1-rc.1'), sums('../../x'), sums('1').slice(4)]) {
      expect(magpieEntry(text)).toBeNull()
    }
  })

  const read = (answer: (url: string) => Response, kept: string | null) =>
    fetchListing({
      platform: 'win32',
      timeoutMs: 1_000,
      kept: kept ? new Map([['arco-magpie', magpieEntry(sums(kept))]]) : null,
      diagnostics: { log: () => {} },
      fetch: async (url) => answer(String(url)),
    })
  const registry = JSON.stringify({ agents: [{ id: 'goose', version: '1.0.0' }] })

  it.runIf(process.arch === 'x64')(
    'stands beside the Registry, and the last one stays',
    async () => {
      const found = await read(
        (url) => new Response(url.endsWith('SHA256SUMS') ? sums('0.9.0') : registry),
        '0.8.1',
      )
      expect([...found.keys()]).toEqual(['goose', 'arco-magpie'])
      expect(found.get('arco-magpie')).toMatchObject({ version: '0.9.0' })
      const failing = (url: string): Response =>
        url.endsWith('SHA256SUMS') ? new Response('', { status: 404 }) : new Response(registry)
      expect((await read(failing, '0.8.1')).get('arco-magpie')).toMatchObject({ version: '0.8.1' })
      expect([...(await read(failing, null)).keys()]).toEqual(['goose'])
    },
  )
})
