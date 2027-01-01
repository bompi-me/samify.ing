import React from 'react'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Download, Pencil } from 'lucide-react'
import { computeConfigHash, type GarageEntry } from '../../shared/garage'
import { ShutterButton } from './ui/ShutterButton'

interface GarageProps {
  entries: GarageEntry[] | null
  index: number
  direction?: number
  name?: string
  local: boolean
  failed: boolean
  progress: string | null
  downloaded?: boolean
  error?: string
  onRetry: () => void
  onSelect: (index: number, dir?: number) => void
  onBack: () => void
  onEdit: () => void
  onDownload: () => void
  children: React.ReactNode
}

export function Garage({
  entries, index, direction = 0, name, local, failed, progress, downloaded, error, onRetry, onSelect, onBack, onEdit, onDownload, children,
}: GarageProps) {
  const count = entries?.length ?? 0
  const entry = entries?.[index]
  const selected = React.useRef<HTMLButtonElement>(null)
  const previous = index > 0 ? index - 1 : count - 1
  const next = index + 1 < count ? index + 1 : 0

  React.useEffect(() => {
    selected.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }, [index, entries])

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (progress || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'Escape') onBack()
      if (count < 2 || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
      e.preventDefault()
      onSelect(e.key === 'ArrowLeft' ? previous : next, e.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [progress, count, previous, next, onSelect, onBack])

  return (
    <section aria-label="My Garage" className="garage pointer-events-none fixed inset-0 z-20 flex flex-col justify-between">
      <header className="flex flex-wrap items-center justify-between gap-sm p-md sm:p-6">
        <div className="flex items-center gap-md">
          <button type="button" className="ds-icon-button pointer-events-auto" aria-label="Back to studio" title="Back to studio (Esc)" disabled={!!progress} onClick={onBack}>
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="ds-title m-0">My Garage</h1>
            {!local && <div className="ds-micro text-shiba-gold">Premium unlocks</div>}
          </div>
        </div>
        <div className="pointer-events-auto flex justify-end">{children}</div>
      </header>

      {count > 1 && <>
        <button className="garage-arrow left-2 sm:left-6" aria-label="Previous skin" disabled={!!progress} onClick={() => onSelect(previous, -1)}>
          <ChevronLeft size={32} />
        </button>
        <button className="garage-arrow right-2 sm:right-6" aria-label="Next skin" disabled={!!progress} onClick={() => onSelect(next, 1)}>
          <ChevronRight size={32} />
        </button>
      </>}

      <footer className="flex flex-col items-center gap-sm px-md pb-5 sm:pb-8">
        {failed ? (
          <ShutterButton className="pointer-events-auto" onClick={onRetry}>Couldn’t load garage · Retry</ShutterButton>
        ) : !entries ? <span role="status">Loading…</span> : !entry ? (
          <>
            <p className="ds-control">Your first Premium unlock will appear here.</p>
            <ShutterButton className="pointer-events-auto" onClick={onBack}>Back to studio</ShutterButton>
          </>
        ) : (
          <>
            <div
              key={computeConfigHash(entry.skinId, entry.config)}
              data-dir={direction < 0 ? 'left' : direction > 0 ? 'right' : 'none'}
              aria-live="polite"
              className="garage-meta pointer-events-auto text-center"
            >
              <h2 className="ds-title m-0">{name ?? 'Skin unavailable'}</h2>
              <div className="ds-telemetry select-text">
                {entry.config.colors[0].toUpperCase()}
                {entry.config.mode === 'gradient' && ` → ${entry.config.colors[1].toUpperCase()} · ${entry.config.angle}° · ${entry.config.gradientOffset ?? 0}%`}
              </div>
            </div>
            <div className="pointer-events-auto flex max-w-full gap-sm overflow-x-auto px-2 py-1">
              {entries.map(({ config, skinId }, i) => {
                const [a, b] = config.colors
                const offset = config.gradientOffset ?? 0
                return (
                  <button
                    key={computeConfigHash(skinId, config)}
                    ref={i === index ? selected : undefined}
                    className="garage-swatch"
                    aria-label={`Skin ${i + 1}, ${config.mode === 'solid' ? a : a + ' to ' + b}`}
                    aria-pressed={i === index}
                    disabled={!!progress}
                    onClick={() => onSelect(i)}
                    style={{ background: config.mode === 'solid' ? a : `linear-gradient(${config.angle + 90}deg, ${a} ${offset}%, ${b} ${100 + offset}%)` }}
                  />
                )
              })}
            </div>
            {error && <span role="alert" className="text-sm text-red-300">{error}</span>}
            {name && (
              <div className="pointer-events-auto flex max-w-full flex-wrap justify-center gap-sm">
                <ShutterButton variant="secondary" disabled={!!progress} onClick={onEdit}>
                  <Pencil size={14} /> Edit
                </ShutterButton>
                <ShutterButton
                  size="md"
                  className={downloaded ? 'ds-download-success' : undefined}
                  disabled={!!progress}
                  onClick={onDownload}
                >
                  {downloaded ? <Check size={15} className="ds-check-pop" /> : <Download size={15} />}
                  {progress ?? (downloaded ? 'Skin Saved!' : error ? 'Try Again' : 'Download')}
                </ShutterButton>
              </div>
            )}
          </>
        )}
      </footer>
    </section>
  )
}
