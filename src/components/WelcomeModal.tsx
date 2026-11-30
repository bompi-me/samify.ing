import React from 'react'
import samifyingLogo from '../../assets/Samifying.jpg'
import { ChamferFrame } from './ui/ChamferFrame'
import { ShutterButton } from './ui/ShutterButton'

export interface WelcomeModalProps {
  open: boolean
  onClose: () => void
}

export const WelcomeModal: React.FC<WelcomeModalProps> = ({ open, onClose }) => {
  React.useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-md backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
      role="presentation"
    >
      <ChamferFrame
        size="lg"
        tone="amber"
        className="ds-modal"
        bodyClassName="flex flex-col gap-md p-md text-paddock-chalk"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-modal-title"
      >
        {/* Picture + Header */}
        <div className="flex items-center gap-md rounded-md border border-white/10 bg-carbon-well p-md">
          <img
            src={samifyingLogo}
            alt="Samifying"
            className="h-14 w-14 shrink-0 rounded-sm border border-shiba-amber/40 object-cover"
          />
          <div className="flex min-w-0 flex-col gap-xs">
            <h2 id="welcome-modal-title" className="ds-title text-lg m-0 text-paddock-chalk">
              samify.ing
            </h2>
            <p className="ds-control m-0 font-normal text-paddock-chalk/90">
              Twitch subscribers to <strong className="font-semibold text-shiba-gold">Samifying</strong>{' '}
              can customize and download their Trackmania car skins here.
            </p>
          </div>
        </div>

        {/* Per-Sub-Month Twitch Credits */}
        <div className="flex flex-col gap-xs">
          <div className="flex items-center justify-between gap-xs">
            <span className="ds-label text-paddock-sand">Twitch Sub Credits</span>
            <span className="ds-micro text-telemetry-emerald">Unused credits stack</span>
          </div>
          <div className="grid grid-cols-3 gap-xs">
            <div className="flex flex-col items-center gap-1 rounded-md border border-white/10 bg-carbon-well py-2.5 px-sm">
              <span className="ds-label text-paddock-chalk">Tier 1</span>
              <span className="ds-telemetry text-sm text-shiba-gold">+1 CR / sub mo</span>
            </div>
            <div className="flex flex-col items-center gap-1 rounded-md border border-white/10 bg-carbon-well py-2.5 px-sm">
              <span className="ds-label text-paddock-chalk">Tier 2</span>
              <span className="ds-telemetry text-sm text-shiba-gold">+2 CR / sub mo</span>
            </div>
            <div className="flex flex-col items-center gap-1 rounded-md border border-white/10 bg-carbon-well py-2.5 px-sm">
              <span className="ds-label text-paddock-chalk">Tier 3</span>
              <span className="ds-telemetry text-sm text-shiba-gold">+5 CR / sub mo</span>
            </div>
          </div>
        </div>

        {/* How Credits & Standard Skins Work */}
        <div className="flex flex-col gap-xs">
          <span className="ds-label text-paddock-sand">Skin Downloads</span>
          <div className="ds-input-well justify-between gap-sm">
            <span className="ds-control text-paddock-chalk">Standard skins</span>
            <span className="ds-telemetry shrink-0 text-telemetry-emerald">Free with Sub</span>
          </div>
          <div className="ds-input-well justify-between gap-sm">
            <span className="ds-control text-paddock-chalk">New Premium color setup</span>
            <span className="ds-telemetry shrink-0 text-shiba-gold">1 CR</span>
          </div>
          <div className="ds-input-well justify-between gap-sm">
            <span className="ds-control text-paddock-chalk">Re-download unlocked setup</span>
            <span className="ds-telemetry shrink-0 text-telemetry-emerald">Free</span>
          </div>
        </div>

        <ShutterButton
          variant="primary"
          size="lg"
          fullWidth
          onClick={onClose}
        >
          <span>OK</span>
        </ShutterButton>
      </ChamferFrame>
    </div>
  )
}

export default WelcomeModal
