// What a device kept to projects of its own may ask of the host, and what it learns of it.

import { isHostAdminMethod } from '@shared/remote/host-admin'
import { NOTIFICATIONS_GET, NOTIFICATIONS_SET } from '@shared/remote/push'
import { hidesProjectList, type DeviceProjectAccess } from '@shared/remote/device'
import {
  ARCHIVED_SESSIONS_LAZY_FEATURE,
  DEVICE_LIST_WATCH_FEATURE,
  ISOLATED_PROJECTS_FEATURE,
  SESSION_AUTHORIZED_ROOT_FEATURE,
  SESSION_EXISTING_WORKTREE_FEATURE,
  SESSION_SCOPE_FEATURE,
} from '@shared/remote/protocol'
import { isDeviceMethod } from './device-devices'
import { isRemoteDesktopRpcMethod } from './device-remote-desktop'
import { isTerminalMethod } from './device-terminal'

/** What the device may do with the owner's projects and sessions, as its welcome names it. */
export function projectFeatures(access: DeviceProjectAccess | undefined): string[] {
  if (hidesProjectList(access)) return [DEVICE_LIST_WATCH_FEATURE, ISOLATED_PROJECTS_FEATURE]
  return [
    ARCHIVED_SESSIONS_LAZY_FEATURE,
    DEVICE_LIST_WATCH_FEATURE,
    SESSION_SCOPE_FEATURE,
    SESSION_AUTHORIZED_ROOT_FEATURE,
    SESSION_EXISTING_WORKTREE_FEATURE,
  ]
}

/** Whether the device may not call `method`, though another paired device may. */
export function refusedToIsolated(method: string): boolean {
  return (
    (isHostAdminMethod(method) && method !== 'host.info') ||
    isTerminalMethod(method) ||
    isDeviceMethod(method) ||
    isRemoteDesktopRpcMethod(method) ||
    method === NOTIFICATIONS_GET ||
    method === NOTIFICATIONS_SET ||
    method === 'artifacts.openFrame' ||
    method === 'artifacts.closeFrame' ||
    method === 'artifacts.frameRuntime'
  )
}

/** What a device kept to its own projects may know of the host. */
export function isolatedHostInfo(info: unknown): Record<string, unknown> {
  const { name, version, system, isPackaged } = info as Record<string, unknown>
  return {
    name,
    version,
    system,
    isPackaged,
    userDataPath: '',
    sharing: false,
    updates: false,
    isolatedProjects: true,
    mkdir: true,
    drives: true,
  }
}
