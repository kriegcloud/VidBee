import { cn } from '@renderer/lib/utils'
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import {
  clampImageView,
  IMAGE_ZOOM_STEP,
  type ImageSize,
  type ImageView,
  imageDoubleClickScale,
  imageFitScale,
  imageWheelFactor,
  zoomImageAt
} from '../../lib/ImageViewer.model'

const ZOOM_ANIMATION_MS = 160

export interface ZoomPanHandle {
  actualSize: () => void
  fit: () => void
  zoomIn: () => void
  zoomOut: () => void
}

interface ZoomPanImageProps {
  alt: string
  className?: string
  /** Id of the element that lists the keyboard shortcuts. */
  describedBy?: string
  /** Accessible name of the interactive viewer region. */
  label: string
  /** Left, top, width and height of an area to outline, each as a part of the picture. */
  mark?: readonly number[]
  onError?: () => void
  onLoad?: (size: ImageSize) => void
  /** Reports the scale relative to natural pixels (1 = 100%) and whether the view is fitted. */
  onScaleChange?: (scale: number, isFit: boolean) => void
  /** Low-resolution image shown until the full image has decoded. */
  placeholderSrc?: string | null
  ref?: Ref<ZoomPanHandle>
  src: string
}

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Pan-and-zoom surface for one still: fit by default, cursor-anchored wheel
 * zoom, drag to pan, double-click toggles fit and 100%. Keyboard zoom is wired
 * by the page through the imperative handle.
 */
export function ZoomPanImage({
  alt,
  className,
  describedBy,
  label,
  mark,
  onError,
  onLoad,
  onScaleChange,
  placeholderSrc,
  ref,
  src
}: ZoomPanImageProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  // The image on screen only changes once the next one has decoded, so moving
  // between images never blanks the stage or paints a half-loaded frame.
  const [shown, setShown] = useState<(ImageSize & { src: string }) | null>(null)
  const [viewport, setViewport] = useState<ImageSize>({ height: 0, width: 0 })
  const [view, setView] = useState<ImageView>({ scale: 1, x: 0, y: 0 })
  const [isFit, setIsFit] = useState(true)
  const [animate, setAnimate] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    view: ImageView
  } | null>(null)
  const onLoadRef = useRef(onLoad)
  const onErrorRef = useRef(onError)
  onLoadRef.current = onLoad
  onErrorRef.current = onError

  const fitScale = shown ? imageFitScale({ image: shown, viewport }) : 1
  // While fitted, the view is derived during render so a new image never
  // paints for a frame at the previous image's scale.
  const effectiveView: ImageView = isFit ? { scale: fitScale, x: 0, y: 0 } : view
  const effectiveRef = useRef(effectiveView)
  effectiveRef.current = effectiveView

  useEffect(() => {
    let cancelled = false
    const image = new Image()
    image.decoding = 'async'
    image.src = src
    image
      .decode()
      .then(() => {
        if (cancelled) {
          return
        }
        const next = { height: image.naturalHeight, src, width: image.naturalWidth }
        setShown(next)
        setAnimate(false)
        setIsFit(true)
        onLoadRef.current?.({ height: next.height, width: next.width })
      })
      .catch(() => {
        if (!cancelled) {
          onErrorRef.current?.()
        }
      })
    return () => {
      cancelled = true
    }
  }, [src])

  useEffect(() => {
    if (!animate) {
      return
    }
    const timer = window.setTimeout(() => setAnimate(false), ZOOM_ANIMATION_MS)
    return () => window.clearTimeout(timer)
  }, [animate])

  useLayoutEffect(() => {
    const element = containerRef.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setViewport({ height: entry.contentRect.height, width: entry.contentRect.width })
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    onScaleChange?.(effectiveView.scale, isFit)
  }, [effectiveView.scale, isFit, onScaleChange])

  /** Zoom to `nextScale` with the point (px, py), relative to the center, held still. */
  const zoomTo = useCallback(
    (nextScale: number, px = 0, py = 0, withAnimation = true) => {
      if (!shown) {
        return
      }
      const next = zoomImageAt({
        current: effectiveRef.current,
        image: shown,
        nextScale,
        point: { x: px, y: py },
        viewport
      })
      setAnimate(withAnimation && !prefersReducedMotion())
      setView(next.view)
      setIsFit(next.isFit)
    },
    [shown, viewport]
  )

  const fit = useCallback(() => {
    setAnimate(!prefersReducedMotion())
    setIsFit(true)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      actualSize: () => zoomTo(1),
      fit,
      zoomIn: () => zoomTo(effectiveRef.current.scale * IMAGE_ZOOM_STEP),
      zoomOut: () => zoomTo(effectiveRef.current.scale / IMAGE_ZOOM_STEP)
    }),
    [fit, zoomTo]
  )

  // Wheel must be non-passive to stop the page from scrolling under the image.
  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      zoomTo(
        effectiveRef.current.scale * imageWheelFactor(event),
        event.clientX - rect.left - rect.width / 2,
        event.clientY - rect.top - rect.height / 2,
        false
      )
    }
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [zoomTo])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isFit) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      view: effectiveView
    }
    setDragging(true)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!(drag && shown) || drag.pointerId !== event.pointerId) {
      return
    }
    setView(
      clampImageView({
        image: shown,
        view: {
          scale: drag.view.scale,
          x: drag.view.x + event.clientX - drag.startX,
          y: drag.view.y + event.clientY - drag.startY
        },
        viewport
      })
    )
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null
      setDragging(false)
    }
  }

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!isFit) {
      fit()
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    zoomTo(
      imageDoubleClickScale(fitScale),
      event.clientX - rect.left - rect.width / 2,
      event.clientY - rect.top - rect.height / 2
    )
  }

  // The picture and its mark share one frame, so the mark stays on its place while zooming.
  const frame = shown && {
    height: shown.height,
    transform: `translate(-50%, -50%) translate(${effectiveView.x}px, ${effectiveView.y}px) scale(${effectiveView.scale})`,
    transition:
      animate && !dragging ? `transform ${ZOOM_ANIMATION_MS}ms cubic-bezier(0.2, 0, 0, 1)` : 'none',
    width: shown.width
  }
  const [left = 0, top = 0, width = 0, height = 0] = mark ?? []

  return (
    <div
      aria-describedby={describedBy}
      aria-label={label}
      className={cn(
        'relative h-full w-full touch-none select-none overflow-hidden',
        isFit ? 'cursor-zoom-in' : dragging ? 'cursor-grabbing' : 'cursor-grab',
        className
      )}
      data-testid="image-viewer-surface"
      onDoubleClick={handleDoubleClick}
      onPointerCancel={endDrag}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      ref={containerRef}
      role="application"
    >
      {placeholderSrc && !shown ? (
        <img
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full object-contain opacity-80 blur-[2px]"
          draggable={false}
          src={placeholderSrc}
        />
      ) : null}
      {shown && frame ? (
        <img
          alt={alt}
          className="absolute top-1/2 left-1/2 max-w-none origin-center will-change-transform"
          draggable={false}
          key={shown.src}
          src={shown.src}
          style={frame}
        />
      ) : null}
      {frame && mark ? (
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-1/2 origin-center"
          style={frame}
        >
          <div
            className="absolute rounded-[4%]"
            data-testid="image-viewer-mark"
            style={{
              height: `${height * 100}%`,
              left: `${left * 100}%`,
              // White with a dark edge stays visible on every picture. The width ignores the zoom.
              outline: `${3 / effectiveView.scale}px solid white`,
              boxShadow: `0 0 0 ${5 / effectiveView.scale}px black`,
              top: `${top * 100}%`,
              width: `${width * 100}%`
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
