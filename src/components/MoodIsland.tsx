import React from 'react'
import { Moon, Sun, Sunrise, Sunset } from 'lucide-react'
import type { StadiumMood } from '../types/studio'

const MOODS: ReadonlyArray<{
  value: StadiumMood
  label: string
  icon: React.ReactNode
}> = [
  { value: 'sunrise', label: 'Sunrise', icon: <Sunrise size={15} /> },
  { value: 'day', label: 'Day', icon: <Sun size={15} /> },
  { value: 'sunset', label: 'Sunset', icon: <Sunset size={15} /> },
  { value: 'night', label: 'Night', icon: <Moon size={15} /> },
]

interface MoodIslandProps {
  mood: StadiumMood
  onChange: (mood: StadiumMood) => void
  className?: string
}

export function MoodIsland({ mood, onChange, className = '' }: MoodIslandProps) {
  return (
    <div className={`samify-island mood-island ${className}`.trim()}>
      <div className="samify-island-body" role="radiogroup" aria-label="Lighting mood">
        {MOODS.map((m) => {
          const active = mood === m.value
          return (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={m.label}
              data-tip={m.label}
              data-tip-pos="bottom"
              className="island-pill-btn island-morph"
              onClick={() => onChange(m.value)}
            >
              <span className="island-pill-icon">{m.icon}</span>
              <span className="island-pill-label-wrap">
                <span className="island-pill-label">{m.label}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
