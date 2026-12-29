import type { AgentDefinition } from '../catalog'

// The Magpie harness in its ACP mode, checked on 0.7.0. It has no account of its own: a session
// runs on a model provider that is a Magpie gateway, in a process of its own.
export const MAGPIE: AgentDefinition = {
  id: 'magpie',
  name: 'Magpie',
  // The ACP Registry does not list it; `fetchListing` adds its newest release under this id.
  registryId: 'arco-magpie',
  protocol: 'acp-providers',
  launch: { kind: 'binary', command: 'arco-magpie', args: ['acp'] },
  // It ends at once without a gateway's address. This one leads nowhere, and with no key it asks
  // for nothing there, so the process that runs no session can say what the harness offers.
  idleEnv: {
    MAGPIE_BASE_URL: 'http://127.0.0.1:9',
    MAGPIE_API_KEY: '',
    MAGPIE_KEY_FILE: '',
    MAGPIE_PROTOCOL: 'auto',
    ARCO_MAGPIE_PROFILE: 'kettu-idle',
  },
  builds: { win32: ['x64'] },
  install: {
    hint: 'detect.hint.archive',
    url: 'https://github.com/PPBOND/magpie-harness',
  },
  installs: { archive: {} },
  limitsReason: 'model-provider-managed',
}
