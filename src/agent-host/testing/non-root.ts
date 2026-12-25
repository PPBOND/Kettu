import { onTestFinished, vi } from 'vitest'

/** Keeps permission-mode tests independent of whether the runner is logged in as root. */
export function mockNonRootUser(): void {
  if (typeof process.getuid !== 'function') return
  const uid = vi.spyOn(process, 'getuid').mockReturnValue(1000)
  onTestFinished(() => {
    uid.mockRestore()
  })
}
