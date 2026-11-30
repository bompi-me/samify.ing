import React from 'react'

export interface ColorWellProps {
  value: string
  onChange: (hex: string) => void
  ariaLabel: string
  className?: string
}

export const ColorWell: React.FC<ColorWellProps> = ({
  value,
  onChange,
  ariaLabel,
  className = '',
}) => {
  return (
    <label className={`ds-input-well flex-1 min-w-0 gap-1.5 !px-2 cursor-pointer ${className}`.trim()}>
      <input
        type="color"
        className="ds-color-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
      />
      <strong className="ds-telemetry truncate text-paddock-chalk">
        {value.toUpperCase()}
      </strong>
    </label>
  )
}
