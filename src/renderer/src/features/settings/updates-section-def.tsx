// Settings, Updates and About as data.

import { useMemo } from 'react'
import { InformationCircleIcon, RefreshIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { useHostContext } from '@renderer/lib/host-features'
import { isWeb } from '@renderer/lib/platform'
import { useAppInfo } from '@renderer/lib/use-app-info'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  AboutHero,
  AutoUpdateSafeExtensions,
  CheckAgentUpdates,
  ContactEmailText,
  CopyContactEmail,
  FollowOnX,
  JoinWeChat,
  NewIssue,
  RefreshWebCache,
} from './about-section'
import type { RowDef, SectionDef } from './model'
import { group } from './section-group'

export function useUpdatesSection(): SectionDef {
  const { t } = useTranslation('settings')
  const onHost = useHostContext()
  // An older host does not know the switch, and refuses a change to it.
  const hasAgentChecks = useSettingsStore(
    (s) => typeof s.settings.updates.checkAgents === 'boolean',
  )

  return useMemo(() => {
    const preferences = group('updates-preferences', t('about.groups.preferences'))
    return {
      id: 'updates',
      title: t('sections.updates'),
      description: t('pages.updates', onHost),
      icon: RefreshIcon,
      rows: [
        ...(hasAgentChecks
          ? ([
              {
                id: 'check-updates',
                setting: 'harnesses.check-updates',
                group: preferences,
                render: () => <CheckAgentUpdates />,
              },
            ] satisfies RowDef[])
          : []),
        {
          id: 'auto-update-safe-extensions',
          setting: 'about.auto-update-safe-extensions',
          group: preferences,
          render: () => <AutoUpdateSafeExtensions />,
        },
      ],
    }
  }, [hasAgentChecks, onHost, t])
}

export function useAboutSection(): SectionDef {
  const { t } = useTranslation('settings')
  const info = useAppInfo()
  return useMemo(() => {
    const web = group('web', t('about.groups.web'))
    const contact = group('contact', t('about.groups.contact'))
    return {
      id: 'about',
      title: t('sections.about'),
      description: t('pages.about'),
      icon: InformationCircleIcon,
      hero: <AboutHero info={info} />,
      rows: [
        ...(isWeb
          ? ([
              {
                id: 'web-cache',
                setting: 'about.web-cache',
                group: web,
                render: () => <RefreshWebCache />,
              },
            ] satisfies RowDef[])
          : []),
        {
          id: 'issues',
          setting: 'about.issues',
          group: contact,
          render: () => <NewIssue info={info} />,
        },
        {
          id: 'email',
          setting: 'about.email',
          rich: <ContactEmailText />,
          group: contact,
          render: () => <CopyContactEmail />,
        },
        { id: 'x', setting: 'about.x', group: contact, render: () => <FollowOnX /> },
        { id: 'wechat', setting: 'about.wechat', group: contact, render: () => <JoinWeChat /> },
        {
          id: 'github',
          setting: 'about.github',
          searchOnly: true,
          render: () => null,
        },
      ],
    }
  }, [info, t])
}
