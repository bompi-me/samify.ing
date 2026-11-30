import React from 'react'

export type SkewTagTone = 'amber' | 'carbon' | 'twitch' | 'success'

export interface SkewTagProps {
  tone?: SkewTagTone
  mono?: boolean
  className?: string
  children: React.ReactNode
}

const TONE_STYLES: Record<SkewTagTone, string> = {
  amber: 'bg-shiba-amber/16 border border-shiba-amber/45 text-shiba-gold',
  carbon: 'bg-white/[0.06] border border-white/12 text-paddock-chalk',
  twitch: 'bg-twitch-violet/22 border border-twitch-violet/50 text-twitch-ice',
  success: 'bg-emerald-500/18 border border-emerald-400/45 text-emerald-200',
}

export const SkewTag: React.FC<SkewTagProps> = ({
  tone = 'carbon',
  mono = false,
  className = '',
  children,
}) => {
  return (
    <span
      className={`ds-skew-tag px-2 py-0.5 text-xs leading-tight ${
        mono ? 'ds-telemetry font-semibold' : 'font-display italic font-semibold uppercase tracking-wide'
      } ${TONE_STYLES[tone]} ${className}`.trim()}
    >
      <span className="ds-skew-unskew">{children}</span>
    </span>
  )
}

