import { describe, expect, it } from 'vitest'
import { planLinkOpen, type LinkPrefs } from '@renderer/features/session/link-open'
import { codexCitations } from '@renderer/features/session/markdown/codex-citations'
import { localLinks, localTarget } from '@renderer/features/session/markdown/local-links'
import { fileLinkActions, fileLinkClickTarget } from '@renderer/features/files/file-link-actions'
import { hostFilePath } from '@renderer/features/files/file-location'
import { parseFileRef } from '@renderer/features/files/file-refs'

const LOCAL_PROJECT = '/Users/dev/app'
const WIN_PROJECT = 'C:\\Work\\App'
const REMOTE_PROJECT = 'kettu-host:0123456789abcdef0123456789abcdef:/home/dev/app'

describe('fileLinkActions and fileLinkClickTarget', () => {
  it('enables default-app Mod-click and local actions for local desktop files', () => {
    const actions = fileLinkActions({
      projectPath: LOCAL_PROJECT,
      hostFile: '/Users/dev/app/reports/sample.xlsx',
      web: false,
    })
    expect(actions).toEqual({ localFile: '/Users/dev/app/reports/sample.xlsx' })
    expect(fileLinkClickTarget({ localFile: actions.localFile, mod: false })).toBe('files-pane')
    expect(fileLinkClickTarget({ localFile: actions.localFile, mod: true })).toBe('default-app')
  })

  it('supports Windows local project paths', () => {
    const actions = fileLinkActions({
      projectPath: WIN_PROJECT,
      hostFile: 'C:\\Work\\App\\db\\schema.sql',
      web: false,
    })
    expect(actions).toEqual({ localFile: 'C:\\Work\\App\\db\\schema.sql' })
    expect(fileLinkClickTarget({ localFile: actions.localFile, mod: true })).toBe('default-app')
  })

  it('disables local actions and falls back to the Files pane for remote hosts, web clients, and non-absolute paths', () => {
    const remote = fileLinkActions({
      projectPath: REMOTE_PROJECT,
      hostFile: '/home/dev/app/README.md',
      web: false,
    })
    expect(remote.localFile).toBeNull()
    expect(fileLinkClickTarget({ localFile: remote.localFile, mod: true })).toBe('files-pane')

    const web = fileLinkActions({
      projectPath: LOCAL_PROJECT,
      hostFile: '/Users/dev/app/README.md',
      web: true,
    })
    expect(web.localFile).toBeNull()
    expect(fileLinkClickTarget({ localFile: web.localFile, mod: true })).toBe('files-pane')

    const relative = fileLinkActions({
      projectPath: LOCAL_PROJECT,
      hostFile: 'README.md',
      web: false,
    })
    expect(relative.localFile).toBeNull()
    expect(fileLinkClickTarget({ localFile: relative.localFile, mod: true })).toBe('files-pane')
  })

  it('strips line numbers and preserves spaces and CJK names when building host paths', () => {
    const refs = [
      parseFileRef('README.md', LOCAL_PROJECT, true),
      parseFileRef('reports/2026%20财报.xlsx', LOCAL_PROJECT, true),
      parseFileRef('db/schema.sql:42', LOCAL_PROJECT, true),
      parseFileRef('docs/中文 文档.md#L10-L20', LOCAL_PROJECT, true),
      parseFileRef('file:///Users/dev/app/docs/hello%20world.md#L5', LOCAL_PROJECT, true),
    ]
    expect(refs.map((ref) => ref && hostFilePath(LOCAL_PROJECT, ref.path))).toEqual([
      '/Users/dev/app/README.md',
      '/Users/dev/app/reports/2026 财报.xlsx',
      '/Users/dev/app/db/schema.sql',
      '/Users/dev/app/docs/中文 文档.md',
      '/Users/dev/app/docs/hello world.md',
    ])
  })

  it('resolves Codex file citations through localLinks without keeping line numbers in the opened path', () => {
    interface MdNode {
      type: string
      value?: string
      url?: string
      children?: MdNode[]
    }
    const root: MdNode = {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'text',
              value:
                'See :codex-file-citation{path="db/schema.sql" line_range_start=12 line_range_end=20} and :codex-file-citation{path="reports/2026 财报.xlsx" line_range_start=3}.',
            },
          ],
        },
      ],
    }
    codexCitations()(root)
    localLinks()(root)
    const links = (root.children?.[0]?.children ?? []).filter(
      (node): node is MdNode & { url: string } =>
        node.type === 'link' && typeof node.url === 'string',
    )
    const resolved = links.map((node) => {
      const target = localTarget(node.url)
      const parsed = target ? parseFileRef(target, LOCAL_PROJECT, true) : null
      return parsed
        ? {
            host: hostFilePath(LOCAL_PROJECT, parsed.path),
            line: parsed.line,
            endLine: parsed.endLine ?? null,
          }
        : null
    })
    expect(resolved).toEqual([
      { host: '/Users/dev/app/db/schema.sql', line: 12, endLine: 20 },
      { host: '/Users/dev/app/reports/2026 财报.xlsx', line: 3, endLine: null },
    ])
  })

  it('parses colon and GitHub line ranges without retaining them in the file path', () => {
    expect(parseFileRef('src/app.ts:10-25', LOCAL_PROJECT)).toMatchObject({
      path: 'src/app.ts',
      line: 10,
      endLine: 25,
    })
    expect(parseFileRef('src/app.ts:10\u201325', LOCAL_PROJECT)).toMatchObject({
      path: 'src/app.ts',
      line: 10,
      endLine: 25,
    })
    expect(parseFileRef('src/app.ts#L10-L25', LOCAL_PROJECT)).toMatchObject({
      path: 'src/app.ts',
      line: 10,
      endLine: 25,
    })
    expect(parseFileRef('src/app.ts:10:4', LOCAL_PROJECT)).toMatchObject({
      path: 'src/app.ts',
      line: 10,
    })
    expect(parseFileRef('src/app.ts:10:4', LOCAL_PROJECT)?.endLine).toBeUndefined()
  })
})

describe('web URL Mod+click behavior', () => {
  it('preserves web URL planLinkOpen Mod+click flipping between external browser and session browser', () => {
    const prefs: LinkPrefs = { openLinksIn: 'browser', confirmLinks: false, alwaysOpenIn: {} }
    expect(planLinkOpen('https://example.com/docs', prefs, { session: true }, true, false)).toEqual(
      {
        destination: 'browser',
        ask: false,
      },
    )
    expect(planLinkOpen('https://example.com/docs', prefs, { session: true }, true, true)).toEqual({
      destination: 'session',
      ask: false,
    })
  })
})
