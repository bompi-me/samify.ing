import type { SkinStudioConfig } from './skins'

export interface GarageEntry {
  skinId: string
  config: SkinStudioConfig
  createdAt: string
}

export function computeConfigHash(skinId: string, cfg: SkinStudioConfig): string {
  // Names and lighting can change freely on an existing unlock.
  const c0 = cfg.colors[0].toUpperCase()
  if (cfg.mode === 'solid') return `${skinId}:solid:${c0}`
  const c1 = cfg.colors[1].toUpperCase()
  // Keep the original key for every centered gradient.
  const offset = cfg.gradientOffset ? `:${cfg.gradientOffset}` : ''
  return `${skinId}:gradient:${c0}:${c1}:${cfg.angle}${offset}`
}

export function readGarageConfig(value: unknown): SkinStudioConfig | null {
  if (!value || typeof value !== 'object') return null
  const { colors, mode, angle, gradientOffset = 0, projection, secondaryMode, secondaryColor, finish, glowIntensity,
    nameplateAlwaysOn = false, patternAlwaysOn = false } =
    value as SkinStudioConfig
  const hex = (color: unknown) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
  if (!Array.isArray(colors) || colors.length !== 2 || !colors.every(hex) || !hex(secondaryColor) ||
      !['gradient', 'solid'].includes(mode) || !Number.isFinite(angle) ||
      !Number.isInteger(gradientOffset) || Math.abs(gradientOffset) > 50 ||
      !['artist', 'hybrid', 'spatial3d'].includes(projection) ||
      !['default', 'carbon', 'custom'].includes(secondaryMode) ||
      !['authored', 'pearlescent', 'satin'].includes(finish) || !Number.isFinite(glowIntensity) ||
      typeof nameplateAlwaysOn !== 'boolean' || typeof patternAlwaysOn !== 'boolean') {
    return null
  }
  return { colors, mode, angle, gradientOffset, projection, secondaryMode, secondaryColor, finish, glowIntensity,
    nameplateAlwaysOn, patternAlwaysOn }
}
