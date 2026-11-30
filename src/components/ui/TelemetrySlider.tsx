import React from 'react'

export interface TelemetrySliderProps {
  id: string
  label: string
  valueDisplay: string
  min: number
  max: number
  step?: number
  value: number
  onChange: (next: number) => void
  className?: string
}

export const TelemetrySlider: React.FC<TelemetrySliderProps> = ({
  id,
  label,
  valueDisplay,
  min,
  max,
  step = 1,
  value,
  onChange,
  className = '',
}) => {
  return (
    <div className={`flex flex-col gap-xs ${className}`.trim()}>
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="ds-label text-paddock-sand">
          {label}
        </label>
        <span className="ds-telemetry text-shiba-gold">{valueDisplay}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="range range-primary range-xs w-full"
      />
    </div>
  )
}
