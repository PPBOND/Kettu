// The context menu of a page's selected text or image: a comment on it, and a copy of it.

import { Menu, type BaseWindow, type ContextMenuParams, type WebContents } from 'electron'
import { t } from '../i18n'
import { buildAnnotateImageScript, buildAnnotateSelectionScript } from './annotate'
import { readContextAnnotation } from './annotation-world'

/** Whether there is something under the pointer, in the page itself, to comment on. */
export function annotatable(contents: WebContents, params: ContextMenuParams): boolean {
  if (params.frame && params.frame !== contents.mainFrame) return false
  return params.selectionText.trim() !== '' || (params.mediaType === 'image' && !!params.srcURL)
}

/** `current`: whether the page is still the one the menu opened on. */
export function popupAnnotationMenu(
  contents: WebContents,
  params: ContextMenuParams,
  window: BaseWindow,
  current: () => boolean,
  open: (element: unknown) => void,
): void {
  const selection = params.selectionText.trim()
  const image = !selection
  // The native menu can blur the page and collapse its selection before the click.
  // Read through the same isolated-world checks, but only deliver on explicit selection.
  const snapshot = selection
    ? readContextAnnotation(contents, buildAnnotateSelectionScript(selection))
    : null
  Menu.buildFromTemplate([
    {
      label: t(image ? 'menu.annotateBrowserImage' : 'menu.annotateBrowserSelection'),
      click: async () => {
        if (!current()) return
        const element = await (snapshot ??
          readContextAnnotation(
            contents,
            buildAnnotateImageScript(params.x, params.y, params.srcURL),
          ))
        if (element && current()) open(element)
      },
    },
    {
      label: t(image ? 'menu.copyImage' : 'menu.copy'),
      enabled: image ? params.hasImageContents : params.editFlags.canCopy,
      click: () => {
        if (contents.isDestroyed()) return
        if (image) contents.copyImageAt(params.x, params.y)
        else contents.copy()
      },
    },
  ]).popup({ window, sourceType: params.menuSourceType })
}
