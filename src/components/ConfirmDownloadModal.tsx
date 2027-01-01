import React from 'react'
import { Download } from 'lucide-react'
import type { SkinStudioConfig } from '../types/studio'
import { ChamferFrame } from './ui/ChamferFrame'
import { ShutterButton } from './ui/ShutterButton'
import { SkewTag } from './ui/SkewTag'

interface ConfirmDownloadModalProps {
  skinName: string
  config: SkinStudioConfig
  activeCredits: number
  onClose: () => void
  onConfirm: () => void
}

export function ConfirmDownloadModal({
  skinName, config, activeCredits, onClose, onConfirm,
}: ConfirmDownloadModalProps) {
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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
        aria-labelledby="confirm-download-title"
      >
        <div className="flex items-center justify-between gap-sm">
          <h2 id="confirm-download-title" className="ds-title m-0 text-paddock-chalk">
            Unlock &amp; Download Skin
          </h2>
          <SkewTag tone="amber">1 Credit</SkewTag>
        </div>

        <div className="flex flex-col gap-xs rounded-md border border-white/10 bg-carbon-well p-sm">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <span className="ds-control text-paddock-chalk">{skinName}</span>
            <span className="ds-telemetry text-paddock-sand">
              {config.mode === 'solid'
                ? config.colors[0].toUpperCase()
                : `${config.colors[0].toUpperCase()} → ${config.colors[1].toUpperCase()} · ${config.angle}° · ${config.gradientOffset ?? 0}%`}
            </span>
          </div>
          <div
            aria-hidden="true"
            className="h-2.5 w-full rounded-xs border border-white/20"
            style={{
              background:
                config.mode === 'solid'
                  ? config.colors[0]
                  : `linear-gradient(90deg, ${config.colors[0]} ${config.gradientOffset ?? 0}%, ${config.colors[1]} ${100 + (config.gradientOffset ?? 0)}%)`,
            }}
          />
        </div>

        <div className="flex flex-col gap-xs">
          <div className="ds-input-well justify-between gap-sm">
            <span className="ds-control text-paddock-chalk">Credits after download</span>
            <span className="ds-telemetry shrink-0 text-shiba-gold">
              {activeCredits} CR → {Math.max(0, activeCredits - 1)} CR
            </span>
          </div>
          <p className="ds-micro m-0 font-normal text-paddock-sand">
            Re-downloading with the same colors, angle and position is free.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-xs">
          <ShutterButton
            variant="secondary"
            size="lg"
            fullWidth
            onClick={onClose}
          >
            <span>Cancel</span>
          </ShutterButton>
          <ShutterButton
            variant="primary"
            size="lg"
            fullWidth
            onClick={() => {
              onClose()
              onConfirm()
            }}
          >
            <Download size={15} />
            <span>Spend 1 CR</span>
          </ShutterButton>
        </div>
      </ChamferFrame>
    </div>
  )
}
