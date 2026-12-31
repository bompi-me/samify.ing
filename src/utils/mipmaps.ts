export const SRGB_TO_LIN = (() => {
  const table = new Float32Array(256)
  for (let i = 0; i < 256; i++) {
    table[i] = Math.pow(i / 255, 2.2)
  }
  return table
})()

const LIN_TO_SRGB_BYTE = (() => {
  const table = new Uint8Array(4097)
  for (let i = 0; i <= 4096; i++) {
    table[i] = Math.min(255, Math.max(0, Math.round(Math.pow(i / 4096, 1 / 2.2) * 255)))
  }
  return table
})()

export function linearToSrgbByte(lin: number): number {
  if (lin <= 0) return 0
  if (lin >= 1) return 255
  return LIN_TO_SRGB_BYTE[(lin * 4096 + 0.5) | 0]
}

/**
 * Downsamples Trackmania illumination maps by 2x while preserving discrete alpha trigger codes
 * (averaging RGB against zero for unlit neighbors and selecting the brightest active texel's alpha).
 */
export function downsampleEmissiveRgba2x(src: Uint8Array, size: number): Uint8Array {
  const next = Math.max(1, size >> 1)
  const dst = new Uint8Array(next * next * 4)
  if (size === 1) {
    if (src[3] > 0 && (src[0] | src[1] | src[2]) > 0) {
      dst[0] = src[0]
      dst[1] = src[1]
      dst[2] = src[2]
      dst[3] = src[3]
    }
    return dst
  }

  for (let y = 0; y < next; y++) {
    const sy0 = (y << 1) * size
    const sy1 = sy0 + size
    const dyOff = y * next
    for (let x = 0; x < next; x++) {
      const sx0 = x << 1
      const p00 = (sy0 + sx0) << 2
      const p10 = p00 + 4
      const p01 = (sy1 + sx0) << 2
      const p11 = p01 + 4

      let sumLinR = 0
      let sumLinG = 0
      let sumLinB = 0
      let bestWeight = -1
      let bestAlpha = 0

      for (let q = 0; q < 4; q++) {
        const p = q === 0 ? p00 : q === 1 ? p10 : q === 2 ? p01 : p11
        const a = src[p + 3]
        const r = src[p]
        const g = src[p + 1]
        const b = src[p + 2]
        if (a === 0 || (r | g | b) === 0) continue
        sumLinR += SRGB_TO_LIN[r]
        sumLinG += SRGB_TO_LIN[g]
        sumLinB += SRGB_TO_LIN[b]
        const weight = r + (g << 1) + b
        if (weight > bestWeight) {
          bestWeight = weight
          bestAlpha = a
        }
      }

      if (bestWeight < 0) continue
      // Average in linear light so thin 1-2 px contours keep physical radiance across mips.
      const r = linearToSrgbByte(sumLinR * 0.25)
      const g = linearToSrgbByte(sumLinG * 0.25)
      const b = linearToSrgbByte(sumLinB * 0.25)
      if ((r | g | b) === 0) continue

      const dIdx = (dyOff + x) << 2
      dst[dIdx] = r
      dst[dIdx + 1] = g
      dst[dIdx + 2] = b
      dst[dIdx + 3] = bestAlpha
    }
  }

  return dst
}
