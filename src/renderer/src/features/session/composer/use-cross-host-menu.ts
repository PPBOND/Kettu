import { useShallow } from 'zustand/react/shallow'
import { isMac, isWeb } from '@renderer/lib/platform'
import { useAccountStore } from '@renderer/stores/account'
import { useHostsStore } from '@renderer/stores/hosts'
import {
  crossHostMenuState,
  pairedHostTargets,
  type CrossHostMenuState,
} from './cross-host-delegation'

/** Whether the composer offers to hand the task to another computer of the account. */
export function useCrossHostMenu(
  canDelegate: boolean,
  originHostId: string | null,
  selfName: string,
): CrossHostMenuState {
  const signedInAccountId = useAccountStore((s) =>
    s.status?.state === 'signed-in' ? s.status.account.id : null,
  )
  return useHostsStore(
    useShallow((s) => {
      if (!canDelegate || isWeb || signedInAccountId === null) {
        return { visible: false, disabled: false }
      }
      const targets = pairedHostTargets({
        accountStatus: useAccountStore.getState().status,
        hostsStatus: s.status,
        originHostId,
        isWebClient: isWeb,
        selfName,
        selfPlatform: isMac ? 'darwin' : 'linux',
      })
      return crossHostMenuState({ canDelegate, targets })
    }),
  )
}
