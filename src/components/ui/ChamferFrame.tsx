import React from 'react'

export type ChamferSize = 'sm' | 'md' | 'lg'
export type ChamferTone = 'carbon' | 'amber' | 'twitch' | 'hud'
export type ChamferDock = 'tl' | 'tr' | 'br'

export interface ChamferFrameProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'article' | 'section' | 'aside'
  size?: ChamferSize
  tone?: ChamferTone
  dock?: ChamferDock
  bodyClassName?: string
  children: React.ReactNode
}

const SIZE_CLASS: Record<ChamferSize, string> = {
  sm: 'ds-chamfer-sm',
  md: 'ds-chamfer-md',
  lg: 'ds-chamfer-lg',
}

const TONE_CLASS: Record<ChamferTone, string> = {
  carbon: 'ds-frame-carbon',
  amber: 'ds-frame-amber',
  twitch: 'ds-frame-twitch',
  hud: 'ds-frame-hud',
}

const DOCK_CLASS: Record<ChamferDock, string> = {
  tl: 'ds-dock-tl',
  tr: 'ds-dock-tr',
  br: 'ds-dock-br',
}

export const ChamferFrame: React.FC<ChamferFrameProps> = ({
  as: Tag = 'div',
  size = 'md',
  tone = 'carbon',
  dock,
  className = '',
  bodyClassName = '',
  children,
  ...rest
}) => {
  const defaultBodyBg =
    tone === 'hud'
      ? 'ds-chamber-hud'
      : 'bg-carbon-chamber'
  const dockClass = dock ? DOCK_CLASS[dock] : ''

  return (
    <Tag
      className={`${SIZE_CLASS[size]} ${dockClass} ${TONE_CLASS[tone]} ${className}`
        .replace(/\s+/g, ' ')
        .trim()}
      {...rest}
    >
      <div className={`ds-chamfer-body ${defaultBodyBg} ${bodyClassName}`.trim()}>{children}</div>
    </Tag>
  )
}
