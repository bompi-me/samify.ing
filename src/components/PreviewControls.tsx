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
    <div className="samify-island preview-controls">
      <div className="samify-island-body">
        <button
          type="button"
          className="island-pill-btn island-morph"
          aria-label="Camera views"
          data-tip="Views"
          data-tip-pos="top"
          popoverTarget="camera-views"
          onClick={e => {
            const rect = e.currentTarget.getBoundingClientRect()
            const menu = viewsRef.current
            if (!menu) return
            const idealLeft = rect.left + rect.width / 2 - 128
            menu.style.left = `${Math.max(8, Math.min(idealLeft, window.innerWidth - 264))}px`
            menu.style.bottom = `${window.innerHeight - rect.top + 14}px`
          }}
        >
          <span className="island-pill-icon"><Camera size={16} /></span>
          <span className="island-pill-label-wrap">
            <span className="island-pill-label">Views</span>
          </span>
        </button>
        <div ref={viewsRef} id="camera-views" popover="auto" className="studio-popover">
          <div className="grid grid-cols-2 gap-xs">
            {CAMERA_VIEW_OPTIONS.map(([key, label]) => (
              <button
                type="button"
                className="ds-control island-popover-option"
                key={key}
                onClick={() => { viewsRef.current?.hidePopover(); onView(key) }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="island-pill-btn island-showcase"
          onClick={onShowcase}
          disabled={disabled}
          title="Cinematic showcase"
        >
          <span className="island-pill-icon"><Play size={15} /></span>
          <span className="island-pill-label-always">Showcase</span>
        </button>

        <button
          type="button"
          className="island-pill-btn island-morph preview-drive"
          aria-label="Toggle rolling wheels"
          aria-pressed={driving}
          data-tip="Drive"
          data-tip-pos="top"
          disabled={disabled}
          onClick={onToggleDriving}
        >
          <span className="island-pill-icon"><Gauge size={16} /></span>
          <span className="island-pill-label-wrap">
            <span className="island-pill-label">Drive</span>
          </span>
        </button>

        <button
          type="button"
          className="island-pill-btn island-morph touch-none select-none preview-brake"
          data-tip="Brake (hold)"
          data-tip-pos="top"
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
          <span className="island-pill-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="7" />
              <path d="M4 5Q-1 12 4 19M20 5Q25 12 20 19M12 9v4m0 2v.1" />
            </svg>
          </span>
          <span className="island-pill-label-wrap">
            <span className="island-pill-label">Brake</span>
          </span>
        </button>

        <button
          type="button"
          className="island-pill-btn island-morph preview-photo"
          aria-label="Photo mode"
          data-tip="Photo Mode"
          data-tip-pos="top"
          disabled={disabled}
          onClick={onPhotoMode}
        >
          <span className="island-pill-icon"><Aperture size={16} /></span>
          <span className="island-pill-label-wrap">
            <span className="island-pill-label">Photo</span>
          </span>
        </button>
      </div>
    </div>
  )
}
