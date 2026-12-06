import { toast } from '@renderer/components/ui/toast'
import { errorMessage, host } from '@renderer/lib/host'
import { hostOfPath } from '@renderer/lib/host-paths'
import { i18n } from '@renderer/lib/i18n'
import { isWeb } from '@renderer/lib/platform'

export function canDownloadProjectFile(projectPath: string): boolean {
  return isWeb || hostOfPath(projectPath) !== null
}

export async function downloadProjectFile(projectPath: string, path: string): Promise<void> {
  try {
    const file = await host('files.read', { projectPath, path, download: true })
    if (file.kind !== 'media' || file.grant.kind !== 'download') {
      throw new Error(i18n.t('files:preview.downloadUnavailable'))
    }
    await window.kettu.media.saveAs(file.grant.url)
  } catch (error) {
    toast(i18n.t('files:preview.saveFailed', { message: errorMessage(error) }))
  }
}
