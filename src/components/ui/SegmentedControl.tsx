import React from 'react'

export type SegmentedControlTone = 'amber' | 'studio' | 'utility'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  icon?: React.ReactNode
  activeClassName?: string
  inactiveClassName?: string
  activeStyle?: React.CSSProperties
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T
  onChange: (next: T) => void
  ariaLabel: string
  accentActive?: boolean
  tone?: SegmentedControlTone
  disabled?: boolean
  className?: string
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  accentActive = false,
  tone,
  disabled = false,
  className = '',
}: SegmentedControlProps<T>): React.ReactElement {
  const resolvedTone: SegmentedControlTone = tone ?? (accentActive ? 'amber' : 'studio')
  const count = Math.max(1, options.length)
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value))
  const activeOption = options[activeIndex]

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-tone={resolvedTone}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      className={`ds-seg ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className="ds-seg-thumb"
        style={{
          width: `calc((100% - 8px) / ${count})`,
          transform: `translateX(${activeIndex * 100}%)`,
          ...(activeOption?.activeStyle ?? {}),
        }}
      />
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className="ds-seg-btn ds-label"
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
