import { describe, expect, it } from 'vitest'
import type { AgentOptions, AgentStatus, PlanLimit } from '@shared/agent-host'
import { encodeProviderModelChoice, type AgentProvidersConfig } from '@shared/agent-providers'
import type { ModelProvider } from '@shared/providers'
import { isStepPick, type StepPick } from '@shared/workflow'
import { createValidators } from '../validate'
import type { ConfigOption } from '@shared/thread'
import {
  fallbackOptionIds,
  mergeWorkflowOptions,
  optionsOfPick,
  pickOfOptions,
  workflowAgents,
  workflowOptionsFromConfig,
} from './host-agents'
import { parseWorkflowsFile } from './library'
import { resolveStepPick } from './picks'
import { remoteSessionOptions } from './remote'

const CLAUDE_OPTIONS: AgentOptions = {
  agentId: 'claude-code',
  config: [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      value: 'sonnet',
      choices: [
        { value: 'sonnet', name: 'Sonnet' },
        { value: 'opus', name: 'Opus' },
        { value: 'haiku', name: 'Haiku' },
      ],
    },
    {
      id: 'effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      value: 'medium',
      choices: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  ],
  levels: {
    opus: {
      id: 'effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      value: 'high',
      choices: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  },
  remembered: {},
  observedAt: 1,
}

const CODEX_OPTIONS: AgentOptions = {
  agentId: 'codex',
  config: [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      value: 'gpt-5',
      choices: [
        { value: 'gpt-5', name: 'GPT-5' },
        { value: 'gpt-5-codex', name: 'GPT-5 Codex' },
      ],
    },
    {
      id: 'reasoning_effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      value: 'medium',
      choices: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  ],
  levels: {
    'gpt-5-codex': {
      id: 'reasoning_effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      value: 'medium',
      choices: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  },
  remembered: { model: 'gpt-5-codex', reasoning_effort: 'high' },
  observedAt: 1,
}

describe('workflow host-agents option conversion', () => {
  it('round-trips explicit Fast, Standard, and named speed tiers without inheriting a stale tier', () => {
    const base = { model: 'gpt-5-codex', reasoning_effort: 'high' }
    const speeds: Record<string, string | boolean>[] = [
      { 'fast-mode': true },
      { 'fast-mode': false },
      { 'service-tier': 'ultrafast' },
    ]
    for (const speed of speeds) {
      const values = { ...base, ...speed }
      expect(optionsOfPick(null, pickOfOptions(null, 'codex', values))).toEqual(values)
    }
    expect(
      mergeWorkflowOptions(null, 'codex', { ...base, 'fast-mode': true }, { model: 'other' }),
    ).toEqual({ model: 'other' })
  })

  it('round-trips Claude Code Fast mode, whose option id is fast', () => {
    for (const fast of [true, false]) {
      const values = { model: 'opus', effort: 'high', fast }
      const pick = pickOfOptions(null, 'claude-code', values)
      expect(pick.fast).toBe(fast)
      expect(optionsOfPick(null, pick)).toEqual(values)
    }
  })

  it('preserves explicit model and effort even before agent options are cached', () => {
    expect(pickOfOptions(null, 'claude-code', { model: 'opus', effort: 'high' })).toEqual({
      agentId: 'claude-code',
      model: 'opus',
      effort: 'high',
    })

    expect(optionsOfPick(null, { agentId: 'claude-code', model: 'opus', effort: 'high' })).toEqual({
      model: 'opus',
      effort: 'high',
    })

    expect(optionsOfPick(null, { agentId: 'codex', model: 'gpt-5-codex', effort: 'high' })).toEqual(
      {
        model: 'gpt-5-codex',
        reasoning_effort: 'high',
      },
    )

    expect(
      optionsOfPick(null, { agentId: 'antigravity', model: 'gemini-2.5-pro', effort: 'high' }),
    ).toEqual({
      model: 'gemini-2.5-pro',
      thought_level: 'high',
    })
    expect(
      pickOfOptions(null, 'antigravity~work', {
        model: 'gemini-2.5-pro',
        thought_level: 'medium',
      }),
    ).toEqual({
      agentId: 'antigravity~work',
      model: 'gemini-2.5-pro',
      effort: 'medium',
    })
  })

  it('does not attach the default model effort when a different model has no cached levels', () => {
    expect(pickOfOptions(CLAUDE_OPTIONS, 'claude-code', { model: 'haiku' })).toEqual({
      agentId: 'claude-code',
      model: 'haiku',
      effort: null,
    })
  })

  it('falls back to the agent configured remembered model when a pick omits model', () => {
    expect(optionsOfPick(CODEX_OPTIONS, { agentId: 'codex', model: null, effort: null })).toEqual({
      model: 'gpt-5-codex',
      reasoning_effort: 'high',
    })
  })

  it('merges inherited and explicit workflow options without leaking stale effort across model overrides', () => {
    expect(
      mergeWorkflowOptions(CLAUDE_OPTIONS, 'claude-code', { model: 'opus', effort: 'high' }, {}),
    ).toEqual({ model: 'opus', effort: 'high' })

    expect(
      mergeWorkflowOptions(
        CLAUDE_OPTIONS,
        'claude-code',
        { model: 'opus', effort: 'high' },
        { model: 'opus' },
      ),
    ).toEqual({ model: 'opus', effort: 'high' })

    expect(
      mergeWorkflowOptions(
        CLAUDE_OPTIONS,
        'claude-code',
        { model: 'opus', effort: 'high' },
        { model: 'sonnet' },
      ),
    ).toEqual({ model: 'sonnet' })

    expect(
      mergeWorkflowOptions(
        CLAUDE_OPTIONS,
        'claude-code',
        { model: 'opus', effort: 'high' },
        { model: 'sonnet', effort: 'low' },
      ),
    ).toEqual({ model: 'sonnet', effort: 'low' })

    expect(
      mergeWorkflowOptions(
        CLAUDE_OPTIONS,
        'claude-code',
        { model: 'opus', effort: 'high' },
        { effort: 'low' },
      ),
    ).toEqual({ model: 'opus', effort: 'low' })
  })

  it('inherits source session model and effort for same agent, adapts cross-account, and falls back safely cross-agent', () => {
    const sourceConfig: ConfigOption[] = [
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', value: 'bypassPermissions' },
      { id: 'model', name: 'Model', category: 'model', type: 'select', value: 'opus' },
      { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', value: 'high' },
    ]

    // Same agent inherits non-default model and effort (never permission mode).
    expect(
      workflowOptionsFromConfig('claude-code', sourceConfig, null, 'claude-code', CLAUDE_OPTIONS),
    ).toEqual({ model: 'opus', effort: 'high' })

    // Same agent falls back to remembered/default if the old source model is no longer offered.
    const removedConfig: ConfigOption[] = [
      { id: 'model', name: 'Model', category: 'model', type: 'select', value: 'retired-model' },
    ]
    expect(
      workflowOptionsFromConfig('claude-code', removedConfig, null, 'claude-code', CLAUDE_OPTIONS),
    ).toEqual({})

    // Cross-agent without the source model falls back safely to target agent configured options.
    expect(
      workflowOptionsFromConfig('claude-code', sourceConfig, null, 'codex', CODEX_OPTIONS),
    ).toEqual({ model: 'gpt-5-codex', reasoning_effort: 'high' })

    // Cross-agent with no remembered options falls back to empty (agent default).
    expect(
      workflowOptionsFromConfig('claude-code', sourceConfig, null, 'codex', {
        ...CODEX_OPTIONS,
        remembered: {},
      }),
    ).toEqual({})

    // Cross-account agent offering the same model inherits it and carries effort down if needed.
    const claudeWork: AgentOptions = {
      ...CLAUDE_OPTIONS,
      agentId: 'claude-code~work',
      levels: {
        opus: {
          id: 'effort',
          name: 'Effort',
          category: 'thought_level',
          type: 'select',
          value: 'medium',
          choices: [
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' },
          ],
        },
      },
    }
    expect(
      workflowOptionsFromConfig('claude-code', sourceConfig, null, 'claude-code~work', claudeWork),
    ).toEqual({ model: 'opus', effort: 'medium' })

    // Cross-harness never carries the sentinel `default` model.
    const defaultClaude: ConfigOption[] = [
      { id: 'model', name: 'Model', category: 'model', type: 'select', value: 'default' },
    ]
    const piWithDefault: AgentOptions = {
      agentId: 'pi',
      config: [
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          value: 'default',
          choices: [{ value: 'default', name: 'Default' }],
        },
      ],
      levels: {},
      remembered: {},
      observedAt: 1,
    }
    expect(
      workflowOptionsFromConfig('claude-code', defaultClaude, null, 'pi', piWithDefault),
    ).toEqual({})
  })

  it('marks kettu false in workflowAgents when mcpHttp is false or kettuServer is off', () => {
    const base = (id: AgentStatus['id'], more: Partial<AgentStatus> = {}): AgentStatus =>
      ({
        id,
        name: id,
        harnessId: id,
        disabled: false,
        registered: true,
        uninstalled: false,
        limits: [],
        ...more,
      }) as AgentStatus

    const list = workflowAgents({
      statuses: [
        base('antigravity', { capabilities: { mcpHttp: true } as AgentStatus['capabilities'] }),
        base('gemini', { capabilities: { mcpHttp: false } as AgentStatus['capabilities'] }),
        base('pi', { kettuServer: { runs: false, active: false } }),
      ],
      options: () => null,
      catalog: [],
      marketplace: { mcp: [], skills: [] },
    })

    expect(list.map((a) => [a.id, a.kettu])).toEqual([
      ['antigravity', true],
      ['gemini', false],
      ['pi', false],
    ])
  })
})

function codexOptions(fastDefault = true): AgentOptions {
  return {
    agentId: 'codex',
    config: [
      {
        id: 'model',
        name: 'Model',
        type: 'select',
        category: 'model',
        value: '6-luna',
        choices: [{ value: '6-luna', name: '6 Luna' }],
      },
      {
        id: 'reasoning_effort',
        name: 'Effort',
        type: 'select',
        category: 'thought_level',
        value: 'high',
        choices: [
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
        ],
      },
      {
        id: 'fast-mode',
        name: 'Fast mode',
        type: 'boolean',
        category: 'model_config',
        value: fastDefault,
      },
    ],
    levels: {},
    remembered: {},
    observedAt: 0,
  }
}

function codexMultiTierOptions(): AgentOptions {
  return {
    agentId: 'codex',
    config: [
      {
        id: 'model',
        name: 'Model',
        type: 'select',
        category: 'model',
        value: '6-luna',
        choices: [{ value: '6-luna', name: '6 Luna' }],
      },
      {
        id: 'service-tier',
        name: 'Speed',
        type: 'select',
        category: 'model_config',
        value: 'priority',
        choices: [
          { value: 'default', name: 'Standard' },
          { value: 'priority', name: 'Fast' },
        ],
      },
    ],
    levels: {},
    remembered: {},
    observedAt: 0,
  }
}

describe('workflow fast-mode pin validation, resolution and launch options (#5218)', () => {
  const validators = createValidators('darwin')

  it('validates StepPick.fast in isStepPick and workflows.pin', () => {
    expect(isStepPick({ agentId: 'codex', model: '6-luna', effort: 'high', fast: true })).toBe(true)
    expect(isStepPick({ agentId: 'codex', model: '6-luna', effort: 'high', fast: false })).toBe(
      true,
    )
    expect(isStepPick({ agentId: 'codex', model: '6-luna', effort: 'high', fast: null })).toBe(true)
    expect(isStepPick({ agentId: 'codex', model: '6-luna', effort: 'high' })).toBe(true)
    expect(isStepPick({ agentId: 'codex', model: '6-luna', effort: 'high', fast: 'fast' })).toBe(
      false,
    )

    const pinTrue = validators['workflows.pin']({
      workflowId: 'wf-1',
      stepId: 'build',
      pick: { agentId: 'codex', model: '6-luna', effort: 'high', fast: true },
    })
    expect(pinTrue.pick).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: true,
    })

    const pinFalse = validators['workflows.pin']({
      workflowId: 'wf-1',
      stepId: 'build',
      pick: { agentId: 'codex', model: '6-luna', effort: 'high', fast: false },
    })
    expect(pinFalse.pick).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: false,
    })

    const pinOmitted = validators['workflows.pin']({
      workflowId: 'wf-1',
      stepId: 'build',
      pick: { agentId: 'codex', model: '6-luna', effort: 'high' },
    })
    expect(pinOmitted.pick).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
    })

    expect(() =>
      validators['workflows.pin']({
        workflowId: 'wf-1',
        stepId: 'build',
        pick: { agentId: 'codex', model: '6-luna', effort: 'high', fast: 1 },
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_params' }))
  })

  it('emits fast-mode / service-tier / fallback fast option from optionsOfPick and round-trips pickOfOptions', () => {
    const options = codexOptions(true)

    expect(
      optionsOfPick(options, { agentId: 'codex', model: '6-luna', effort: 'high', fast: false }),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
      'fast-mode': false,
    })
    expect(
      optionsOfPick(options, { agentId: 'codex', model: '6-luna', effort: 'high', fast: true }),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
      'fast-mode': true,
    })
    expect(optionsOfPick(options, { agentId: 'codex', model: '6-luna', effort: 'high' })).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
    })
    expect(
      optionsOfPick(options, { agentId: 'codex', model: '6-luna', effort: 'high', fast: null }),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
    })

    // Multi-tier service-tier select mapping.
    const multiTier = codexMultiTierOptions()
    expect(
      optionsOfPick(multiTier, { agentId: 'codex', model: '6-luna', effort: null, fast: false }),
    ).toEqual({
      model: '6-luna',
      'service-tier': 'default',
    })
    expect(
      optionsOfPick(multiTier, { agentId: 'codex', model: '6-luna', effort: null, fast: true }),
    ).toEqual({
      model: '6-luna',
      'service-tier': 'priority',
    })

    // Uncached options fall back to harness default fast option id.
    expect(
      optionsOfPick(null, { agentId: 'codex', model: '6-luna', effort: null, fast: false }),
    ).toEqual({
      model: '6-luna',
      'fast-mode': false,
    })
    expect(
      optionsOfPick(null, { agentId: 'claude-code', model: 'opus', effort: null, fast: true }),
    ).toEqual({
      model: 'opus',
      fast: true,
    })

    // pickOfOptions preserves explicit fast values and omits when absent.
    expect(
      pickOfOptions(options, 'codex', {
        model: '6-luna',
        reasoning_effort: 'high',
        'fast-mode': false,
      }),
    ).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: false,
    })
    expect(pickOfOptions(options, 'codex', { model: '6-luna' })).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
    })
  })

  it('preserves explicit StepPick.fast and inherits same-agent fast in resolveStepPick', () => {
    const inherited: StepPick = {
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: true,
    }

    expect(
      resolveStepPick(
        { agentId: 'codex', model: '6-luna', effort: 'high', fast: false },
        inherited,
        undefined,
      ),
    ).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: false,
    })

    expect(
      resolveStepPick({ agentId: 'codex', model: null, effort: null }, inherited, undefined),
    ).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: true,
    })

    expect(
      resolveStepPick(
        { agentId: 'codex', model: '6-luna', effort: 'high', fast: null },
        inherited,
        undefined,
      ),
    ).toEqual({
      agentId: 'codex',
      model: '6-luna',
      effort: 'high',
      fast: null,
    })

    expect(
      resolveStepPick(
        { agentId: 'claude-code', model: 'opus', effort: null },
        inherited,
        undefined,
      ),
    ).toEqual({
      agentId: 'claude-code',
      model: 'opus',
      effort: null,
    })
  })

  it('forwards fast-mode on remoteSessionOptions when set and omits when unset', () => {
    expect(
      remoteSessionOptions(
        { agentId: 'codex', model: '6-luna', effort: 'high', fast: false },
        null,
        null,
      ),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
      'fast-mode': false,
    })
    expect(
      remoteSessionOptions(
        { agentId: 'codex', model: '6-luna', effort: 'high', fast: true },
        null,
        null,
      ),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
      'fast-mode': true,
    })
    expect(
      remoteSessionOptions({ agentId: 'codex', model: '6-luna', effort: 'high' }, null, null),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
    })
  })
})

function makeProvider(overrides: Partial<ModelProvider> = {}): ModelProvider {
  return {
    id: 'p-gateway',
    name: 'My Gateway',
    icon: 'openai',
    kind: 'custom',
    presetId: null,
    followPresetUpdates: false,
    endpoints: {
      responses: 'https://gateway.example.com/v1',
      anthropic: 'https://gateway.example.com/anthropic',
    },
    authKind: 'bearer',
    headers: {},
    isLocal: false,
    key: { set: true, last4: '1234' },
    currency: null,
    balanceSpec: null,
    balance: null,
    budget: null,
    models: [
      {
        id: 'gw-pro',
        name: 'Gateway Pro',
        contextWindow: 200_000,
        reasoning: true,
        reasoningLevels: ['low', 'high'],
        price: null,
        enabled: true,
        source: 'preset',
      },
      {
        id: 'gw-fast',
        name: 'Gateway Fast',
        contextWindow: 128_000,
        reasoning: false,
        price: null,
        enabled: true,
        source: 'preset',
      },
    ],
    status: { state: 'connected', checkedAt: 1, latencyMs: 10, error: null },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function makeStatus(overrides: Partial<AgentStatus> = {}): AgentStatus {
  return {
    id: 'codex',
    harnessId: 'codex',
    harnessName: 'Codex',
    name: 'Codex',
    state: 'ready',
    signIn: 'signed-in',
    registered: true,
    limits: [],
    capabilities: {
      loadSession: true,
      closeSession: true,
      prompt: { image: false, audio: false, embeddedContext: false },
    },
    ...overrides,
  } as AgentStatus
}

describe('workflowAgents Model API integration and officialDisabled (#5870)', () => {
  const officialLimit: PlanLimit = {
    window: 'five_hour',
    label: '5-hour',
    usedPercent: 95,
    resetsAt: null,
    state: 'warning',
    observedAt: 1,
  }

  it('merges bound Model API models, tiers, efforts and clears official limits for provider models', () => {
    const provider = makeProvider()
    const encodedPro = encodeProviderModelChoice(provider.id, 'gw-pro')
    const encodedFast = encodeProviderModelChoice(provider.id, 'gw-fast')
    const cfg: AgentProvidersConfig = {
      bindings: [{ providerId: provider.id, mainModel: 'gw-pro' }],
    }

    const [agent] = workflowAgents({
      statuses: [makeStatus({ limits: [officialLimit] })],
      options: () => codexOptions(false),
      catalog: [],
      marketplace: { mcp: [], skills: [] },
      customModelTiers: { [`codex:${encodedPro}`]: 'strong' },
      agentProviders: () => cfg,
      providers: [provider],
    })

    expect(agent).toBeDefined()
    expect(agent!.models?.map((m) => m.value)).toEqual(['6-luna', encodedPro, encodedFast])
    const pro = agent!.models?.find((m) => m.value === encodedPro)
    expect(pro).toMatchObject({
      value: encodedPro,
      name: 'My Gateway · Gateway Pro',
      modelId: 'gw-pro',
      efforts: ['low', 'high'],
      tier: 'strong',
    })
    const fast = agent!.models?.find((m) => m.value === encodedFast)
    expect(fast?.efforts).toEqual([])

    // Official model still sees plan limits; encoded provider models bypass official plan limits.
    expect(agent!.limits('6-luna')).toEqual([officialLimit])
    expect(agent!.limits(encodedPro)).toEqual([])
  })

  it('hides official native models, resolves provider defaultModel, and empties limits when officialDisabled is true', () => {
    const provider = makeProvider()
    const encodedPro = encodeProviderModelChoice(provider.id, 'gw-pro')
    const encodedFast = encodeProviderModelChoice(provider.id, 'gw-fast')
    const cfg: AgentProvidersConfig = {
      officialDisabled: true,
      bindings: [{ providerId: provider.id, mainModel: 'gw-pro' }],
      defaultSelection: { kind: 'provider', providerId: provider.id, model: 'gw-fast' },
    }

    const [agent] = workflowAgents({
      statuses: [makeStatus({ limits: [officialLimit] })],
      options: () => codexOptions(false),
      catalog: [],
      marketplace: { mcp: [], skills: [] },
      customModels: { codex: ['legacy-custom'] },
      agentProviders: () => cfg,
      providers: [provider],
    })

    expect(agent).toBeDefined()
    expect(agent!.models?.map((m) => m.value)).toEqual([encodedPro, encodedFast])
    expect(agent!.defaultModel).toBe(encodedFast)
    expect(agent!.limits('6-luna')).toEqual([])
    expect(agent!.limits(encodedPro)).toEqual([])
    expect(agent!.limits(null)).toEqual([])
  })

  it('preserves encoded provider model and effort through optionsOfPick and workflowOptionsFromConfig', () => {
    const encoded = encodeProviderModelChoice('p-gateway', 'gw-pro')
    expect(optionsOfPick(null, { agentId: 'codex', model: encoded, effort: 'high' })).toEqual({
      model: encoded,
      reasoning_effort: 'high',
    })

    const fromConfig = workflowOptionsFromConfig(
      'codex',
      [
        {
          id: 'model',
          name: 'Model',
          type: 'select',
          category: 'model',
          value: encoded,
          choices: [{ value: encoded, name: 'Gateway Pro' }],
        },
        {
          id: 'reasoning_effort',
          name: 'Effort',
          type: 'select',
          category: 'thought_level',
          value: 'high',
          choices: [{ value: 'high', name: 'High' }],
        },
      ],
      encoded,
      'codex',
      null,
    )
    expect(fromConfig).toEqual({ model: encoded, reasoning_effort: 'high' })
  })

  it('exposes Antigravity custom provider effort levels and thought_level option id in workflowAgents and optionsOfPick (#8546)', () => {
    const relay = makeProvider({
      id: 'p-relay',
      name: 'Gemini Relay',
      endpoints: { gemini: 'https://relay.example.com/v1beta' },
      models: [
        {
          id: 'gemini-4-neon',
          name: 'Gemini 4 Neon',
          contextWindow: 1_000_000,
          reasoning: true,
          reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
          price: null,
          enabled: true,
          source: 'custom',
        },
        {
          id: 'gpt-5.2',
          name: 'GPT-5.2',
          contextWindow: 400_000,
          reasoning: true,
          reasoningLevels: ['low', 'medium', 'high'],
          price: null,
          enabled: true,
          source: 'custom',
        },
      ],
    })
    const encodedNeon = encodeProviderModelChoice(relay.id, 'gemini-4-neon')
    const encodedGpt = encodeProviderModelChoice(relay.id, 'gpt-5.2')
    const [agent] = workflowAgents({
      statuses: [
        makeStatus({
          id: 'antigravity',
          harnessId: 'antigravity',
          harnessName: 'Google Antigravity',
          name: 'Google Antigravity',
        }),
      ],
      options: () => null,
      catalog: [],
      marketplace: { mcp: [], skills: [] },
      agentProviders: () => ({
        bindings: [{ providerId: relay.id }],
        officialDisabled: true,
      }),
      providers: [relay],
    })

    expect(agent?.models).toEqual([
      {
        value: encodedNeon,
        name: 'Gemini Relay · Gemini 4 Neon',
        modelId: 'gemini-4-neon',
        note: null,
        efforts: ['low', 'medium', 'high', 'xhigh'],
      },
      {
        value: encodedGpt,
        name: 'Gemini Relay · GPT-5.2',
        modelId: 'gpt-5.2',
        note: null,
        efforts: [],
      },
    ])
    expect(
      optionsOfPick(null, { agentId: 'antigravity', model: encodedNeon, effort: 'xhigh' }),
    ).toEqual({
      model: encodedNeon,
      thought_level: 'xhigh',
    })
  })

  it('honors remembered speed in optionsOfPick when fast is omitted and carries same-agent fast in workflowOptionsFromConfig (#6953)', () => {
    const codexRememberedOff: AgentOptions = {
      ...codexOptions(true),
      remembered: { 'fast-mode': false },
      noSpeeds: ['no-speed-model'],
    }
    // Unpinned / legacy pin (fast omitted) honors remembered fast-mode: false so it does not
    // silently inherit config.toml service_tier=priority.
    expect(
      optionsOfPick(codexRememberedOff, { agentId: 'codex', model: '6-luna', effort: 'high' }),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
      'fast-mode': false,
    })
    // Omitted model also falls back to remembered fast-mode: false.
    expect(
      optionsOfPick(codexRememberedOff, { agentId: 'codex', model: null, effort: null }),
    ).toEqual({
      'fast-mode': false,
    })
    // Explicit pin fast: true overrides remembered fast-mode: false.
    expect(
      optionsOfPick(codexRememberedOff, {
        agentId: 'codex',
        model: '6-luna',
        effort: 'high',
        fast: true,
      }),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
      'fast-mode': true,
    })
    // Explicit fast: null leaves the agent's own default untouched.
    expect(
      optionsOfPick(codexRememberedOff, {
        agentId: 'codex',
        model: '6-luna',
        effort: 'high',
        fast: null,
      }),
    ).toEqual({
      model: '6-luna',
      reasoning_effort: 'high',
    })
    // Multi-tier target translates remembered fast-mode: false to service-tier: default.
    const multiRememberedOff: AgentOptions = {
      ...codexMultiTierOptions(),
      remembered: { 'fast-mode': false },
    }
    expect(
      optionsOfPick(multiRememberedOff, { agentId: 'codex', model: '6-luna', effort: null }),
    ).toEqual({
      model: '6-luna',
      'service-tier': 'default',
    })
    // Models known to lack speed tiers omit remembered fast-mode.
    expect(
      optionsOfPick(codexRememberedOff, {
        agentId: 'codex',
        model: 'no-speed-model',
        effort: null,
      }),
    ).toEqual({
      model: 'no-speed-model',
    })

    // Same-agent workflow launched from an existing Codex session carries its fast-mode state.
    expect(
      workflowOptionsFromConfig(
        'codex',
        [
          {
            id: 'model',
            name: 'Model',
            type: 'select',
            category: 'model',
            value: '6-luna',
            choices: [{ value: '6-luna', name: '6 Luna' }],
          },
          {
            id: 'fast-mode',
            name: 'Fast mode',
            type: 'boolean',
            category: 'model_config',
            value: false,
          },
        ],
        '6-luna',
        'codex',
        codexOptions(true),
      ),
    ).toEqual({
      model: '6-luna',
      'fast-mode': false,
    })
  })
})

describe('a step pinned to Ultrafast (#9938)', () => {
  const pin: StepPick = {
    agentId: 'codex',
    model: '6-luna',
    effort: 'max',
    fast: true,
    serviceTier: 'ultrafast',
  }
  const inherited: StepPick = { agentId: 'codex', model: '6-luna', effort: 'high', fast: true }
  const withUltrafast = (): AgentOptions => {
    const options = codexMultiTierOptions()
    options.config
      .find((o) => o.id === 'service-tier')!
      .choices!.push({ value: 'ultrafast', name: 'Ultrafast' })
    return options
  }

  it('survives the request and wins over the Fast of the session that starts it', () => {
    const { pick } = createValidators('darwin')['workflows.pin']({
      workflowId: 'flow',
      stepId: 'build',
      pick: { ...pin },
    }) as { pick: StepPick }
    expect(pick).toEqual(pin)
    expect(isStepPick({ ...pin, serviceTier: 3 })).toBe(false)

    const resolved = resolveStepPick(pick, inherited, undefined)
    expect(resolved).toEqual(pin)
    expect(optionsOfPick(withUltrafast(), resolved)['service-tier']).toBe('ultrafast')
    expect(optionsOfPick(null, resolved)).toMatchObject({ 'service-tier': 'ultrafast' })
    expect(optionsOfPick(null, resolved)).not.toHaveProperty('fast-mode')
    const remote = remoteSessionOptions(resolved, null, null)
    expect(remote).toMatchObject({ 'service-tier': 'ultrafast' })
    expect(remote).not.toHaveProperty('fast-mode')
  })

  it('is read back as it was saved, beside pins from before it', () => {
    const older: StepPick = { agentId: 'codex', model: '6-luna', effort: null, fast: true }
    const pins = { flow: { build: pin, review: older } }
    const saved = JSON.parse(JSON.stringify({ version: 2, entries: {}, pins }))
    expect(parseWorkflowsFile(saved)).toMatchObject({ pins })
    expect(optionsOfPick(withUltrafast(), older)['service-tier']).toBe('priority')
  })

  it('takes over the speed a 0.1.85 preview saved under its option', () => {
    const base = { agentId: 'codex', model: '6-luna', effort: null }
    const saved = {
      fast: { ...base, speed: { id: 'fast-mode', value: true } },
      standard: { ...base, speed: { id: 'service-tier', value: 'default' } },
      tier: { ...base, speed: { id: 'service-tier', value: 'ultrafast' } },
      blank: { ...base, speed: { id: 'service-tier', value: ' ' } },
    }
    const file = parseWorkflowsFile({ version: 2, entries: {}, pins: { flow: saved } })
    if (typeof file === 'string') throw new Error(file)
    expect(file.pins.flow).toEqual({
      fast: { ...base, fast: true },
      standard: { ...base, fast: false },
      tier: { ...base, fast: true, serviceTier: 'ultrafast' },
      blank: base,
    })
  })

  it('runs at Standard rather than Fast on a model without it', () => {
    expect(optionsOfPick(codexMultiTierOptions(), pin)['service-tier']).toBe('default')
  })
})

describe('cross-agent workflow handoff into DeepSeek Harness (#12813)', () => {
  const dshOptions = (): AgentOptions => ({
    agentId: 'deepseek',
    config: [
      {
        id: 'model',
        name: 'Model',
        type: 'select',
        category: 'model',
        value: 'deepseek-flash',
        choices: [
          { value: 'deepseek-flash', name: 'DeepSeek V4.1 Flash' },
          { value: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
        ],
      },
      {
        id: 'effort',
        name: 'Reasoning',
        type: 'select',
        category: 'thought_level',
        value: 'high',
        choices: [
          { value: 'off', name: 'Off' },
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
          { value: 'max', name: 'Max' },
        ],
      },
    ],
    levels: {
      'deepseek-flash': {
        id: 'effort',
        name: 'Reasoning',
        type: 'select',
        category: 'thought_level',
        value: 'high',
        choices: [
          { value: 'off', name: 'Off' },
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
          { value: 'max', name: 'Max' },
        ],
      },
    },
    remembered: {},
    observedAt: 0,
  })

  it('includes deepseek in fallbackOptionIds and drops stale inherited effort on model override', () => {
    expect(fallbackOptionIds('deepseek')).toEqual({
      model: 'model',
      level: 'effort',
      fast: null,
    })
    expect(fallbackOptionIds('deepseek~work')).toEqual({
      model: 'model',
      level: 'effort',
      fast: null,
    })
    expect(
      mergeWorkflowOptions(
        null,
        'deepseek',
        { model: 'deepseek-flash', effort: 'high' },
        { model: 'deepseek-v4-pro' },
      ),
    ).toEqual({ model: 'deepseek-v4-pro' })
  })

  it('clamps Codex medium, xhigh, and none reasoning efforts across optionsOfPick, remoteSessionOptions, and workflowOptionsFromConfig', () => {
    // Cached options clamp medium -> low, xhigh -> high, none -> off.
    expect(
      optionsOfPick(dshOptions(), {
        agentId: 'deepseek',
        model: 'deepseek-flash',
        effort: 'medium',
      }),
    ).toEqual({ model: 'deepseek-flash', effort: 'low' })
    expect(
      optionsOfPick(dshOptions(), {
        agentId: 'deepseek',
        model: 'deepseek-flash',
        effort: 'xhigh',
      }),
    ).toEqual({ model: 'deepseek-flash', effort: 'high' })
    expect(
      optionsOfPick(dshOptions(), {
        agentId: 'deepseek',
        model: 'deepseek-flash',
        effort: 'none',
      }),
    ).toEqual({ model: 'deepseek-flash', effort: 'off' })

    // Cold/uncached options also clamp native DeepSeek picks and remote handoffs.
    expect(
      optionsOfPick(null, { agentId: 'deepseek', model: 'deepseek-flash', effort: 'medium' }),
    ).toEqual({ model: 'deepseek-flash', effort: 'low' })
    expect(
      optionsOfPick(null, { agentId: 'deepseek', model: 'deepseek-flash', effort: 'xhigh' }),
    ).toEqual({ model: 'deepseek-flash', effort: 'high' })
    expect(
      optionsOfPick(null, { agentId: 'deepseek', model: 'deepseek-flash', effort: 'none' }),
    ).toEqual({ model: 'deepseek-flash', effort: 'off' })

    expect(
      remoteSessionOptions(
        { agentId: 'deepseek', model: 'deepseek-flash', effort: 'medium' },
        null,
        null,
      ),
    ).toEqual({ model: 'deepseek-flash', effort: 'low' })
    expect(
      remoteSessionOptions(
        { agentId: 'deepseek', model: 'deepseek-flash', effort: 'xhigh' },
        null,
        null,
      ),
    ).toEqual({ model: 'deepseek-flash', effort: 'high' })

    // Cross-agent Codex -> DeepSeek workflow handoff clamps shared model effort and stale remembered effort.
    const codexSharedConfig = [
      {
        id: 'model',
        name: 'Model',
        type: 'select' as const,
        category: 'model' as const,
        value: 'deepseek-flash',
        choices: [{ value: 'deepseek-flash', name: 'DeepSeek Flash' }],
      },
      {
        id: 'reasoning_effort',
        name: 'Effort',
        type: 'select' as const,
        category: 'thought_level' as const,
        value: 'medium',
        choices: [
          { value: 'none', name: 'None' },
          { value: 'low', name: 'Low' },
          { value: 'medium', name: 'Medium' },
          { value: 'high', name: 'High' },
          { value: 'xhigh', name: 'Xhigh' },
        ],
      },
    ]
    expect(
      workflowOptionsFromConfig(
        'codex',
        codexSharedConfig,
        'deepseek-flash',
        'deepseek',
        dshOptions(),
      ),
    ).toEqual({ model: 'deepseek-flash', effort: 'low' })

    const codexDifferentModelConfig = [
      {
        id: 'model',
        name: 'Model',
        type: 'select' as const,
        category: 'model' as const,
        value: 'gpt-5.4',
        choices: [{ value: 'gpt-5.4', name: 'GPT-5.4' }],
      },
      {
        id: 'reasoning_effort',
        name: 'Effort',
        type: 'select' as const,
        category: 'thought_level' as const,
        value: 'xhigh',
        choices: [{ value: 'xhigh', name: 'Xhigh' }],
      },
    ]
    const dshWithStaleRemembered: AgentOptions = {
      ...dshOptions(),
      remembered: { effort: 'medium' },
    }
    expect(
      workflowOptionsFromConfig(
        'codex',
        codexDifferentModelConfig,
        'gpt-5.4',
        'deepseek',
        dshWithStaleRemembered,
      ),
    ).toEqual({ effort: 'low' })
  })

  it('exposes DeepSeek provider default efforts without medium/xhigh and clamps inherited Codex effort in resolveStepPick', () => {
    const provider = makeProvider({
      id: 'ds-gateway',
      name: 'DeepSeek Gateway',
      icon: 'deepseek',
      endpoints: { chat: 'https://gateway.example.com/v1' },
      models: [
        {
          id: 'deepseek-reasoner',
          name: 'DeepSeek Reasoner',
          contextWindow: 128_000,
          reasoning: true,
          price: null,
          enabled: true,
          source: 'custom',
        },
      ],
    })
    const encoded = encodeProviderModelChoice(provider.id, 'deepseek-reasoner')
    const [dshAgent] = workflowAgents({
      statuses: [
        makeStatus({
          id: 'deepseek',
          harnessId: 'deepseek',
          harnessName: 'DeepSeek Harness',
          name: 'DeepSeek Harness',
          account: { kind: 'api_key', label: 'API Key', email: null },
        }),
      ],
      options: () => null,
      catalog: [],
      marketplace: { mcp: [], skills: [] },
      agentProviders: () => ({
        bindings: [{ providerId: provider.id }],
        officialDisabled: true,
      }),
      providers: [provider],
    })
    expect(dshAgent?.models).toEqual([
      {
        value: encoded,
        name: 'DeepSeek Gateway · DeepSeek Reasoner',
        modelId: 'deepseek-reasoner',
        note: null,
        efforts: ['off', 'low', 'high', 'max'],
      },
    ])

    // Cross-agent Codex -> DeepSeek handoff sharing the same provider model clamps medium -> low.
    expect(
      resolveStepPick(
        { agentId: 'deepseek', model: null, effort: null },
        { agentId: 'codex', model: encoded, effort: 'medium' },
        dshAgent,
      ),
    ).toEqual({
      agentId: 'deepseek',
      model: encoded,
      effort: 'low',
    })
    expect(
      resolveStepPick(
        { agentId: 'deepseek', model: null, effort: null },
        { agentId: 'codex', model: encoded, effort: 'xhigh' },
        dshAgent,
      ),
    ).toEqual({
      agentId: 'deepseek',
      model: encoded,
      effort: 'high',
    })
    expect(
      resolveStepPick(
        { agentId: 'deepseek', model: null, effort: null },
        { agentId: 'codex', model: encoded, effort: 'none' },
        dshAgent,
      ),
    ).toEqual({
      agentId: 'deepseek',
      model: encoded,
      effort: 'off',
    })
  })
})
