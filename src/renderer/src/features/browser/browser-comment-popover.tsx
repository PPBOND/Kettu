import { useLayoutEffect, useRef, useState } from 'react'
import type { BrowserBounds, BrowserElementAnnotation } from '@shared/browser'
import type { AnchorBox } from '@renderer/features/files/file-comment-pop'
import { BrowserCommentCard } from '@renderer/features/session/composer/browser-annotation-chips'
import { finishBrowserComment } from '@renderer/features/session/composer/browser-annotations'
import { useOverlayPresence } from '@renderer/stores/overlays'
import { browserCommentAnchor } from './overlay-cover'

export function BrowserCommentPopover({
  sessionId,
  annotation,
  frame: { x, y, width, height },
  zoom,
}: {
  sessionId: string
  annotation: BrowserElementAnnotation
  frame: Omit<BrowserBounds, 'radius'>
  zoom: number
}) {
  const layer = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<AnchorBox>()
  useOverlayPresence(true, { dismissible: true })

  useLayoutEffect(() => {
    const origin = layer.current?.getBoundingClientRect()
    if (!origin) return
    setAt(
      browserCommentAnchor(annotation, {
        x: origin.left + x / zoom,
        y: origin.top + y / zoom,
        width: width / zoom,
        height: height / zoom,
      }),
    )
  }, [annotation, height, width, x, y, zoom])

  return (
    <div
      ref={layer}
      data-overlay-layer=""
      data-browser-comment-popover=""
      className="absolute inset-0"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) finishBrowserComment(sessionId)
      }}
    >
      {at && (
        <BrowserCommentCard
          annotation={annotation}
          at={at}
          onCancel={() => finishBrowserComment(sessionId)}
          onSubmit={(text) => finishBrowserComment(sessionId, text)}
        />
      )}
    </div>
  )
}
