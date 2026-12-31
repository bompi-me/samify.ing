import React from 'react'

export function AutoFitSkinTitle({
  text,
  className = '',
  centered = false,
}: {
  text: string
  className?: string
  centered?: boolean
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const textRef = React.useRef<HTMLSpanElement | null>(null)
  const [scaleX, setScaleX] = React.useState(1)

  const measure = React.useCallback(() => {
    const container = containerRef.current
    const span = textRef.current
    if (!container || !span) return
    const availableWidth = container.clientWidth
    const naturalWidth = span.offsetWidth
    if (availableWidth <= 0 || naturalWidth <= 0) {
      setScaleX(1)
      return
    }
    if (naturalWidth > availableWidth) {
      const next = Math.max(0.55, Math.min(1, availableWidth / naturalWidth))
      setScaleX(Number(next.toFixed(3)))
    } else {
      setScaleX(1)
    }
  }, [])

  React.useLayoutEffect(() => {
    measure()
  }, [measure, text])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure())
      observer.observe(container)
    }
    if (typeof document !== 'undefined' && 'fonts' in document) {
      void document.fonts.ready.then(() => measure()).catch(() => {})
    }
    return () => {
      observer?.disconnect()
    }
  }, [measure])

  return (
    <div
      ref={containerRef}
      className={`min-w-0 flex-1 overflow-hidden ${centered ? 'flex justify-center text-center' : ''}`}
    >
      <span
        ref={textRef}
        className={`inline-block whitespace-nowrap ${centered ? '' : 'pr-1'} ${className}`}
        style={
          scaleX < 1
            ? {
                transform: `scaleX(${scaleX})`,
                transformOrigin: centered ? 'center center' : 'left center',
              }
            : undefined
        }
      >
        {text}
      </span>
    </div>
  )
}
