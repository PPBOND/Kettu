import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { toast } from '@renderer/components/ui/toast'

type Point = { x: number; y: number }

function point(event: PointerEvent): Point {
  return {
    x: Math.max(0, Math.min(window.innerWidth, event.clientX)),
    y: Math.max(0, Math.min(window.innerHeight, event.clientY)),
  }
}

function selection(start: Point, end: Point) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  }
}

export function ScreenshotSelection({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('app')
  const overlay = useRef<HTMLDivElement>(null)
  const origin = useRef<{ pointerId: number; point: Point } | null>(null)
  const [rect, setRect] = useState<ReturnType<typeof selection> | null>(null)

  useEffect(() => {
    const previous = document.activeElement
    overlay.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [])

  const finish = async (event: PointerEvent<HTMLDivElement>): Promise<void> => {
    if (event.pointerId !== origin.current?.pointerId) return
    const area = selection(origin.current.point, point(event))
    origin.current = null
    onClose()
    if (area.width < 1 || area.height < 1) return
    try {
      // The selection overlay has to be gone from the frame before capturing.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      const bytes = await window.kettu.app.captureRect(area)
      if (!bytes?.length) throw new Error('Empty screenshot')
      const png = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      toast(t('areaCapture.screenshotCopied'), undefined, { tone: 'success' })
    } catch {
      toast(t('areaCapture.screenshotFailed'), undefined, { tone: 'warning' })
    }
  }

  return createPortal(
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={t('areaCapture.screenshotSelect')}
      tabIndex={-1}
      className="fixed inset-0 z-[100] cursor-crosshair touch-none select-none outline-none"
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Tab') event.preventDefault()
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || origin.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        origin.current = { pointerId: event.pointerId, point: point(event) }
        setRect(selection(origin.current.point, origin.current.point))
      }}
      onPointerMove={(event) => {
        if (event.pointerId === origin.current?.pointerId)
          setRect(selection(origin.current.point, point(event)))
      }}
      onPointerUp={(event) => void finish(event)}
      onPointerCancel={onClose}
    >
      {rect ? (
        <div
          className="pointer-events-none absolute border-2 border-primary shadow-[0_0_0_100vmax_var(--scrim)]"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        />
      ) : (
        <div className="pointer-events-none mx-auto mt-6 w-fit rounded-lg bg-raised px-3 py-2 text-sm text-primary shadow-lg">
          {t('areaCapture.screenshotSelect')}
        </div>
      )}
    </div>,
    document.body,
  )
}
