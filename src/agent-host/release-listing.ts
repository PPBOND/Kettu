// The ACP Registry's listing, with the newest release of a harness Kettu installs that the
// Registry does not list. It stands in the listing as the Registry would have written it, so its
// installs and automatic updates are those of every other harness.

import type { AgentStatus } from '@shared/agent-host'
import type { Platform } from '@shared/platform'
import type { AgentDefinition } from './catalog'
import { hostFetch } from './network'
import {
  fetchRegistry,
  followsRegistry,
  readLimited,
  type RegistryAgents,
  type RegistryFetchOptions,
} from './registry'

const MAGPIE_ID = 'arco-magpie'
const MAGPIE_RELEASES = 'https://github.com/PPBOND/magpie-harness/releases'
/** The hashes a release publishes beside its files; the archive's name says the version. */
const MAGPIE_SUMS = `${MAGPIE_RELEASES}/latest/download/SHA256SUMS`
const MAGPIE_ARCHIVE = /^([0-9a-f]{64}) [ *](Arco-Magpie-(\d+\.\d+\.\d+)-windows-x64\.zip)\r?$/im
/** The file has a line for each of two or three files. */
const MAX_SUMS_BYTES = 16 * 1024

/** Whether the release Kettu installs of the harness is one this file adds to the listing. */
export function listsOwnReleases(def: Pick<AgentDefinition, 'registryId'>): boolean {
  return def.registryId === MAGPIE_ID
}

/** What gives Kettu's own install of the harness its versions, for its page. */
export function followedSource(
  def: AgentDefinition,
): NonNullable<NonNullable<AgentStatus['automatic']>['follows']> {
  if (listsOwnReleases(def)) return 'releases'
  return followsRegistry(def) ? 'registry' : 'kettu'
}

/** Magpie's entry of the listing, from the hashes of its release; null for anything else. */
export function magpieEntry(sums: string): Record<string, unknown> | null {
  const [, sha256, file, version] = MAGPIE_ARCHIVE.exec(sums) ?? []
  if (!sha256 || !file || !version) return null
  return {
    id: MAGPIE_ID,
    version,
    distribution: {
      binary: {
        'windows-x86_64': {
          archive: `${MAGPIE_RELEASES}/download/v${version}/${file}`,
          cmd: './arco-magpie.exe',
          args: ['acp'],
          sha256: sha256.toLowerCase(),
        },
      },
    },
  }
}

async function fetchMagpie(options: RegistryFetchOptions): Promise<Record<string, unknown>> {
  const timeout = AbortSignal.timeout(options.timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const response = await (options.fetch ?? hostFetch)(MAGPIE_SUMS, { signal, redirect: 'follow' })
  if (!response.ok) {
    void response.body?.cancel()
    throw new Error(`HTTP ${response.status}`)
  }
  const entry = magpieEntry((await readLimited(response, MAX_SUMS_BYTES)) ?? '')
  if (!entry) throw new Error('its hashes name no archive')
  return entry
}

export interface ListingFetchOptions extends RegistryFetchOptions {
  platform: Platform
  /** The listing read before, whose release stays when the newest cannot be read. */
  kept: RegistryAgents | null
  diagnostics: { log(level: 'warn', message: string): void }
}

/** Reads the Registry's listing and the release beside it; rejects as `fetchRegistry` does. */
export async function fetchListing(options: ListingFetchOptions): Promise<RegistryAgents> {
  const { platform, kept, diagnostics, ...request } = options
  const magpie =
    platform === 'win32' && process.arch === 'x64'
      ? fetchMagpie(request).catch((error: unknown) => {
          const { message } = error as Error
          diagnostics.log('warn', `Magpie's newest release could not be read: ${message}`)
          return kept?.get(MAGPIE_ID)
        })
      : undefined
  const [agents, entry] = await Promise.all([fetchRegistry(request), magpie])
  return entry === undefined ? agents : new Map([...agents, [MAGPIE_ID, entry]])
}
