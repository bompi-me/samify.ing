import React from 'react'
import { Color, SRGBColorSpace } from 'three'
import { Check, Copy, X } from 'lucide-react'

const hexPattern = /^#?[0-9a-f]{6}$/i

function readHsl(hex: string) {
  const { h, s, l } = new Color(hex).getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace)
  return { h: h * 360, s: s * 100, l: l * 100 }
}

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
  const [draft, setDraft] = React.useState<string | null>(null)
  const pickerId = React.useId()
  const picker = React.useRef<HTMLDivElement>(null)
  const hexInput = React.useRef<HTMLInputElement>(null)
  const [copied, setCopied] = React.useState(false)
  const [hsl, setHsl] = React.useState(() => readHsl(value))
  const { h, s, l } = hsl
  const channels = [
    { key: 'h', label: 'Hue', background: 'linear-gradient(90deg, red, yellow, lime, cyan, blue, magenta, red)' },
    { key: 's', label: 'Saturation', background: `linear-gradient(90deg, hsl(${h} 0% ${l}%), hsl(${h} 100% ${l}%))` },
    { key: 'l', label: 'Lightness', background: `linear-gradient(90deg, black, hsl(${h} ${s}% 50%), white)` },
  ] as const

  return (
    <div className={`ds-input-well flex-1 min-w-0 gap-1 !px-1.5 ${className}`.trim()}>
      <button
        type="button"
        className="size-[22px] shrink-0 cursor-pointer rounded-xs border border-white/25"
        style={{ backgroundColor: value }}
        aria-label={ariaLabel}
        popoverTarget={pickerId}
        onClick={e => {
          setHsl(readHsl(value))
          setCopied(false)
          const rect = e.currentTarget.getBoundingClientRect()
          picker.current!.style.top = `${Math.max(8, Math.min(rect.bottom + 12, window.innerHeight - 246))}px`
        }}
      />
      <input
        ref={hexInput}
        className="ds-telemetry min-w-0 flex-1 bg-transparent uppercase outline-none aria-invalid:text-red-300"
        aria-label={`${ariaLabel} hex`}
        aria-invalid={draft !== null && !hexPattern.test(draft.trim())}
        title="Enter six hex digits, with or without #"
        spellCheck={false}
        autoComplete="off"
        value={draft ?? value.toUpperCase()}
        onFocus={e => e.currentTarget.select()}
        onChange={e => {
          const next = e.target.value
          setDraft(next)
          if (hexPattern.test(next.trim())) {
            onChange('#' + next.trim().replace(/^#/, '').toUpperCase())
          }
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
        }}
      />
      <div id={pickerId} ref={picker} popover="auto"
        className="fixed inset-auto left-3 m-0 w-72 max-w-[94vw] rounded-md border border-white/20 bg-carbon-chamber p-sm text-paddock-chalk shadow-xl">
        <div className="flex items-center gap-xs">
          <span className="size-6 rounded-xs border border-white/25" style={{ backgroundColor: value }} />
          <strong className="ds-telemetry select-text">{value.toUpperCase()}</strong>
          <button type="button" className="ds-icon-button ml-auto" aria-label="Copy hex" onClick={async () => {
            try {
              await navigator.clipboard.writeText(value.toUpperCase())
              setCopied(true)
            } catch {
              picker.current?.hidePopover()
              hexInput.current?.focus()
              hexInput.current?.select()
            }
          }}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          <button type="button" className="ds-icon-button" aria-label="Close picker" popoverTarget={pickerId} popoverTargetAction="hide">
            <X size={15} />
          </button>
        </div>
        {channels.map(({ key, label, background }) => (
          <label key={key} className="ds-label mt-sm flex flex-wrap items-center justify-between gap-xs">
            {label}
            <span className="ds-telemetry text-shiba-gold">{Math.round(hsl[key])}{key === 'h' ? '°' : '%'}</span>
            <input type="range" min={0} max={key === 'h' ? 360 : 100} aria-label={label}
              className="ds-color-slider" style={{ background }} value={Math.round(hsl[key])}
              onChange={e => {
                const next = { ...hsl, [key]: Number(e.target.value) }
                setHsl(next)
                setCopied(false)
                const color = new Color().setHSL(next.h / 360, next.s / 100, next.l / 100, SRGBColorSpace)
                onChange('#' + color.getHexString())
              }}
            />
          </label>
        ))}
      </div>
    </div>
  )
}
