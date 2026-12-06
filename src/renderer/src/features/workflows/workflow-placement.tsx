import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowPlacement } from '@shared/workflow'
import { hostOfPath, hostPath, placementHostId } from '@renderer/lib/host-paths'
import { useHostsStore, useLocalHostLabel, useOtherHosts } from '@renderer/stores/hosts'
import { activeProjects, useProjectsStore } from '@renderer/stores/projects'

const field =
  'h-8 min-w-0 rounded-lg bg-subtle px-2 text-small text-primary outline-none focus-visible:ring-[1.5px] focus-visible:ring-(--focus)'

export function WorkflowTargetFields({
  host,
  project,
  originHostId,
  defaultProjectPath,
  remoteProjectOnly,
  onChange,
}: {
  host: string
  project: string
  originHostId: string | null
  defaultProjectPath?: string
  remoteProjectOnly?: boolean
  onChange: (host: string, project: string) => void
}) {
  const { t } = useTranslation('tasks')
  const systemName = useHostsStore((s) => s.status?.self.name)
  const hostLabel = useLocalHostLabel(systemName || t('pin.thisComputer'))
  const hosts = useOtherHosts()
  const projects = useProjectsStore((s) => s.projects)
  const target = placementHostId(host, originHostId, hosts)
  const choices = activeProjects(projects).filter(
    (item) => !item.missing && hostOfPath(item.path) === target,
  )
  const entries = new Map(choices.map((item) => [hostPath(item.path), item.name]))
  const fallback = target === originHostId && defaultProjectPath ? hostPath(defaultProjectPath) : ''
  if (fallback && !entries.has(fallback)) entries.set(fallback, fallback)
  const hostValue = target === originHostId ? 'local' : (target ?? host)
  const projectEnabled = !remoteProjectOnly || hostValue !== 'local'
  return (
    <>
      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-small text-tertiary">{t('placement.computer')}</span>
        <select className={field} value={hostValue} onChange={(e) => onChange(e.target.value, '')}>
          <option value="local">
            {hosts.find((item) => item.id === originHostId)?.name ?? hostLabel}
          </option>
          {hosts
            .filter((item) => item.id !== originHostId)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          {hostValue !== 'local' && !hosts.some((item) => item.id === hostValue) && (
            <option value={hostValue}>{host}</option>
          )}
        </select>
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-small text-tertiary">{t('placement.project')}</span>
        {projectEnabled && entries.size > 0 && (
          <select
            aria-label={t('placement.knownProjects')}
            className={field}
            value={entries.has(project) ? project : ''}
            onChange={(e) => onChange(host, e.target.value)}
          >
            <option value="">{t('placement.chooseProject')}</option>
            {[...entries].map(([path, name]) => (
              <option key={path} value={path}>
                {name === path ? path : `${name} · ${path}`}
              </option>
            ))}
          </select>
        )}
        <input
          aria-label={t('placement.project')}
          className={field + ' disabled:opacity-50'}
          value={project}
          disabled={!projectEnabled}
          placeholder={
            fallback ||
            t(hostValue === 'local' ? 'placement.pathPlaceholder' : 'placement.projectPlaceholder')
          }
          onChange={(e) => onChange(host, e.target.value)}
        />
      </div>
    </>
  )
}

/** Where a workflow runs; `children` are more run-wide fields, such as its permission mode. */
export function WorkflowPlacementFields({
  value,
  originHostId,
  defaultProjectPath,
  onChange,
  children,
}: {
  value: WorkflowPlacement
  originHostId: string | null
  defaultProjectPath?: string
  onChange: (placement: WorkflowPlacement) => void
  children?: ReactNode
}) {
  const { t } = useTranslation('tasks')
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-small text-tertiary">{t('placement.mode')}</span>
        <select
          className={field}
          value={value.mode}
          onChange={(e) =>
            onChange(
              e.target.value === 'single'
                ? { mode: 'single', host: 'local' }
                : { mode: 'distributed' },
            )
          }
        >
          <option value="single">{t('placement.single')}</option>
          <option value="distributed">{t('placement.distributed')}</option>
        </select>
      </label>
      {value.mode === 'single' && (
        <WorkflowTargetFields
          host={value.host}
          project={value.project ?? ''}
          originHostId={originHostId}
          defaultProjectPath={defaultProjectPath}
          onChange={(host, project) =>
            onChange({ mode: 'single', host, ...(project ? { project } : {}) })
          }
        />
      )}
      {children}
    </div>
  )
}
