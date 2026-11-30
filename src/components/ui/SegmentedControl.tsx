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

const ACTIVE_TONE_CLASSES: Record<SegmentedControlTone, string> = {
  amber:
    'bg-shiba-amber/18 text-shiba-gold border border-shiba-amber/60 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)]',
  studio:
    'bg-carbon-elevated text-paddock-chalk border border-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]',
  utility:
    'bg-white/[0.09] text-paddock-chalk border border-white/22',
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
  const isUtility = resolvedTone === 'utility'
  const isPrimaryTier = resolvedTone === 'amber'

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` }}
      className={`grid gap-xs rounded-md border border-white/10 bg-carbon-well p-xs ${className}`.trim()}
    >
      {options.map((option) => {
        const selected = option.value === value
        const stateClasses = selected
          ? (option.activeClassName ?? ACTIVE_TONE_CLASSES[resolvedTone])
          : (option.inactiveClassName ??
            'border border-transparent text-paddock-sand hover:bg-carbon-elevated/60 hover:text-paddock-chalk')

        const heightAndFont = isUtility
          ? 'ds-label h-8'
          : isPrimaryTier
            ? 'ds-control h-8 tracking-wide'
            : 'ds-label h-8'

        return (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            style={selected ? option.activeStyle : undefined}
            className={`${heightAndFont} inline-flex items-center justify-center gap-1.5 rounded-xs px-sm transition-all truncate disabled:opacity-50 ${stateClasses}`}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
