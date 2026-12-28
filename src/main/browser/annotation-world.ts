import type { WebContents } from 'electron'
import { createLogger } from '../log'
import { ANNOTATE_WORLD } from './annotate'

const log = createLogger('browser')

export async function annotationWorld(contents: WebContents): Promise<number | null> {
  const tree = (await contents.debugger.sendCommand('Page.getFrameTree')) as {
    frameTree?: { frame?: { id?: string } }
  }
  const frameId = tree.frameTree?.frame?.id
  if (!frameId) return null
  const world = (await contents.debugger.sendCommand('Page.createIsolatedWorld', {
    frameId,
    worldName: ANNOTATE_WORLD,
  })) as { executionContextId?: number }
  return world.executionContextId ?? null
}

export async function readContextAnnotation(
  contents: WebContents,
  expression: string,
): Promise<unknown> {
  try {
    const contextId = await annotationWorld(contents)
    if (contextId === null) return
    const answer = (await contents.debugger.sendCommand('Runtime.evaluate', {
      expression,
      contextId,
      returnByValue: true,
    })) as { result?: { value?: unknown } }
    return answer.result?.value
  } catch (error) {
    log.warn(`Could not open a browser comment: ${(error as Error).message}`)
  }
}
