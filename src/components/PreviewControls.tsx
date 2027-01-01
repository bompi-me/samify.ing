import React from 'react'
import { Aperture, Camera, Gauge, Play } from 'lucide-react'
import type { CameraPreset } from '../types/studio'

export const CAMERA_VIEW_OPTIONS = [
  ['hero', 'Default'], ['front', 'Front'], ['side', 'Side'],
  ['rear', 'Rear'], ['top', 'Top'], ['cockpit', 'Cockpit'],
] as const satisfies ReadonlyArray<readonly [CameraPreset, string]>

interface PreviewControlsProps {
  onView: (view: CameraPreset) => void
  onShowcase: () => void
  driving: boolean
  onToggleDriving: () => void
  braking: boolean
  onBrake: (pressed: boolean) => void
  onPhotoMode: () => void
  disabled: boolean
}

export function PreviewControls({
  onView,
  onShowcase,
  driving,
  onToggleDriving,
  braking,
  onBrake,
  onPhotoMode,
  disabled,
}: PreviewControlsProps) {
  const viewsRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const release = () => onBrake(false)
    window.addEventListener('blur', release)
    return () => window.removeEventListener('blur', release)
  }, [onBrake])

  return (
    <div className="studio-strip preview-controls">
      <button
        type="button" className="ds-icon-button" aria-label="Camera views" title="Camera views"
        popoverTarget="camera-views"
        onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect()
          const menu = viewsRef.current
          if (!menu) return
          menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 266))}px`
          menu.style.bottom = `${window.innerHeight - rect.top + 12}px`
        }}
      >
        <Camera size={17} />
      </button>
      <div ref={viewsRef} id="camera-views" popover="auto" className="studio-popover">
        <div className="grid grid-cols-2 gap-xs">
          {CAMERA_VIEW_OPTIONS.map(([key, label]) => (
            <button type="button" className="ds-control rounded-sm bg-carbon-elevated py-2 hover:text-shiba-gold"
              key={key} onClick={() => { viewsRef.current?.hidePopover(); onView(key) }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <button type="button" className="showcase-play" onClick={onShowcase} disabled={disabled} title="Cinematic showcase">
        <Play size={16} />
        <span className="preview-btn-label">Showcase</span>
      </button>

      <button
        type="button"
        className="preview-drive"
        aria-label="Toggle rolling wheels"
        aria-pressed={driving}
        title="Drive (roll wheels)"
        disabled={disabled}
        onClick={onToggleDriving}
      >
        <Gauge size={16} />
        <span className="preview-btn-label">Drive</span>
      </button>

      <button
        type="button" className="touch-none select-none preview-brake" title="Hold to preview brake lights"
        aria-label="Brake lights (hold)"
        aria-pressed={braking}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          onBrake(true)
        }}
        onLostPointerCapture={() => onBrake(false)}
        onContextMenu={e => e.preventDefault()}
        onBlur={() => onBrake(false)}
        onKeyDown={e => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault()
            onBrake(true)
          }
        }}
        onKeyUp={() => onBrake(false)}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
          <path d="M4 5Q-1 12 4 19M20 5Q25 12 20 19M12 9v4m0 2v.1" />
        </svg>
        <span className="preview-btn-label">Brake</span>
      </button>

      <button
        type="button"
        className="preview-photo"
        aria-label="Photo mode"
        title="Photo mode (hide UI & screenshot)"
        disabled={disabled}
        onClick={onPhotoMode}
      >
        <Aperture size={16} />
        <span className="preview-btn-label">Photo</span>
      </button>
    </div>
  )
}
