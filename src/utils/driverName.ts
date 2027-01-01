import { Profanity, profaneWords } from '@2toad/profanity'
import type { SkinManifest } from '../../shared/skins'
import { avega } from './avega.ts'

export const NAME_LIMIT = 12

const languages = ['de', 'en']
const words = new Profanity({ languages })
const embedded = new Profanity({ languages, wholeWord: false })
// Short fragments such as "ass" and "tit" occur in ordinary player names.
const shortWords = languages.flatMap(lang => profaneWords.get(lang) ?? []).filter(word => word.length <= 3)
embedded.removeWords([...shortWords, 'mist', 'flat', 'spac'])
embedded.whitelist.addWords(['scrapie', 'butter', 'cockpit', 'dickens', 'scunthorpe', 'analog', 'kanal'])
// Preserve the previous rules missing from the dictionaries in ASCII spelling.
embedded.addWords(['scheiss', 'hitler'])

const substitutions: Record<string, string> = { 0: 'O', 1: 'I', 3: 'E', 4: 'A', 5: 'S', 7: 'T' }

export function supportsDriverName(skin: SkinManifest) {
  return !skin.isLocalPreview && !!skin.parts.details &&
    (skin.id === 'ltw-topo' || (skin.tier === 'standard' && skin.id.startsWith('std-')))
}

export function nameError(name: string) {
  if (!name) return ''
  if (name.length > NAME_LIMIT || !/^[A-Z0-9_-]+$/.test(name) || !/[A-Z0-9]/.test(name)) {
    return 'Use letters A–Z, digits, - or _ and include a letter or digit.'
  }
  const folded = name.replace(/[-_]/g, '').replace(/[013457]/g, c => substitutions[c])
  const squeezed = folded.replace(/(.)\1+/g, '$1')
  if (words.exists(name) || (folded !== name && words.exists(folded)) || embedded.exists(folded) ||
      (squeezed !== folded && embedded.exists(squeezed))) {
    return 'Please choose another driver name.'
  }
  return ''
}

// Details UVs in the artist’s 4096 px layout. Text runs down the texture.
export const plate = { x: 1452, y: 2950, width: 48, height: 208, inkX: 1475, inkY: 2980 }

export function onNamePlate(x: number, y: number, size: number) {
  const scale = 4096 / size
  return x * scale >= plate.x && x * scale < plate.x + plate.width &&
    y * scale >= plate.y && y * scale < plate.y + plate.height
}

export function nameMask(name: string) {
  if (!name || nameError(name)) return null
  const mask = new Uint8Array(plate.width * plate.height)
  const glyphs = Array.from(name, c => atob(avega[c]))
  const width = glyphs.reduce((sum, g) => sum + g.length / 12 + 3, -3)
  const scale = Math.min(1.5, 180 / width)
  const heightScale = Math.max(1, scale)
  let start = (plate.height - width * scale) / 2
  for (const glyph of glyphs) {
    const w = glyph.length / 12
    for (let x = 0; x < w; x++) {
      const left = start + x * scale
      for (let y = 0; y < 24; y++) {
        const i = y * w + x
        const coverage = ((glyph.charCodeAt(i >> 1) >> (i % 2 ? 0 : 4)) & 15) * 17
        for (let row = Math.floor(left); row < left + scale; row++) {
          const weight = Math.min(row + 1, left + scale) - Math.max(row, left)
          const right = plate.width / 2 + (12 - y) * heightScale
          const leftEdge = right - heightScale
          for (let col = Math.floor(leftEdge); col < right; col++) {
            const overlap = Math.min(col + 1, right) - Math.max(col, leftEdge)
            const index = row * plate.width + col
            mask[index] = Math.min(255, mask[index] + Math.round(coverage * weight * overlap))
          }
        }
      }
    }
    start += (w + 3) * scale
  }
  return mask
}

// Match the white albedo and red paint mask of a fully covered Topo contour.
const contourInk = { base: [255, 255, 255], paint: [255, 0, 0], glow: [255, 255, 255, 3] }

export function stampName(
  data: Uint8Array, size: number, mask: Uint8Array, layer: 'base' | 'paint' | 'glow', topo = false
) {
  const step = 4096 / size
  const offset = (x: number, y: number) => 4 * (Math.floor(y / step) * size + Math.floor(x / step))
  const ink = topo ? contourInk[layer] : data.slice(offset(plate.inkX, plate.inkY), offset(plate.inkX, plate.inkY) + 4)
  const background = layer === 'base' ? 49 : 0
  for (let y = 0; y < plate.height; y += step) {
    for (let x = 0; x < plate.width; x += step) {
      let sum = 0
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) sum += mask[(y + dy) * plate.width + x + dx]
      }
      const coverage = sum / (255 * step * step)
      const i = offset(plate.x + x, plate.y + y)
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(background + (ink[c] - background) * coverage)
      // Keep trigger alpha constant across the dark padding for bilinear filtering.
      if (layer === 'glow') data[i + 3] = ink[3]
    }
  }
}
