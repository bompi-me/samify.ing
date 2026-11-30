import React from 'react'

export type ShutterButtonVariant = 'primary' | 'secondary' | 'twitch' | 'ghost'
export type ShutterButtonSize = 'sm' | 'md' | 'lg'

interface BaseShutterProps {
  variant?: ShutterButtonVariant
  size?: ShutterButtonSize
  fullWidth?: boolean
  className?: string
  children: React.ReactNode
}

type ButtonElementProps = BaseShutterProps &
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, keyof BaseShutterProps> & {
    href?: undefined
    external?: undefined
  }

type AnchorElementProps = BaseShutterProps &
  Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, keyof BaseShutterProps> & {
    href: string
    external?: boolean
  }

export type ShutterButtonProps = ButtonElementProps | AnchorElementProps

const VARIANT_CLASSES: Record<ShutterButtonVariant, string> = {
  primary:
    'ds-shutter ds-title bg-shiba-amber text-sunglass-ink hover:bg-shiba-gold disabled:bg-carbon-elevated disabled:text-paddock-ash disabled:cursor-not-allowed',
  secondary:
    'ds-shutter ds-shutter-secondary ds-label text-paddock-chalk hover:text-white disabled:opacity-50 disabled:cursor-not-allowed',
  twitch:
    'ds-shutter ds-title bg-twitch-violet text-white hover:bg-twitch-violet-deep disabled:opacity-50 disabled:cursor-not-allowed',
  ghost:
    'rounded-sm ds-label bg-transparent text-paddock-sand hover:text-paddock-chalk hover:bg-carbon-elevated transition-colors disabled:opacity-45 disabled:cursor-not-allowed',
}

const SIZE_OUTER_CLASSES: Record<ShutterButtonSize, string> = {
  sm: 'h-9',
  md: 'h-9',
  lg: 'h-11',
}

const SIZE_CONTENT_CLASSES: Record<ShutterButtonSize, string> = {
  sm: 'px-sm gap-xs',
  md: 'px-md gap-sm',
  lg: 'px-lg gap-sm',
}

export const ShutterButton: React.FC<ShutterButtonProps> = (props) => {
  const {
    variant = 'primary',
    size = variant === 'primary' || variant === 'twitch' ? 'lg' : 'md',
    fullWidth = false,
    className = '',
    children,
  } = props

  const hasCustomDisplay = /\b(hidden|flex|inline-flex|block|inline-block|grid|inline-grid)\b/.test(
    className
  )

  const isSecondary = variant === 'secondary'

  const classes = [
    hasCustomDisplay ? '' : 'inline-flex',
    'items-center justify-center select-none whitespace-nowrap no-underline',
    VARIANT_CLASSES[variant],
    SIZE_OUTER_CLASSES[size],
    isSecondary ? '' : SIZE_CONTENT_CLASSES[size],
    fullWidth ? 'w-full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const innerContent = isSecondary ? (
    <span
      className={`ds-shutter-secondary-inner flex h-full w-full items-center justify-center bg-carbon-elevated ${SIZE_CONTENT_CLASSES[size]}`}
    >
      {children}
    </span>
  ) : (
    children
  )

  if ('href' in props && typeof props.href === 'string') {
    const {
      href,
      external,
      variant: _v,
      size: _s,
      fullWidth: _fw,
      className: _cn,
      children: _ch,
      ...anchorRest
    } = props

    return (
      <a
        href={href}
        className={classes}
        {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
        {...anchorRest}
      >
        {innerContent}
      </a>
    )
  }

  const {
    variant: _v,
    size: _s,
    fullWidth: _fw,
    className: _cn,
    children: _ch,
    type = 'button',
    ...buttonRest
  } = props as ButtonElementProps

  return (
    <button type={type} className={classes} {...buttonRest}>
      {innerContent}
    </button>
  )
}
