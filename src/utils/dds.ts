import { downsampleEmissiveRgba2x, linearToSrgbByte, SRGB_TO_LIN } from './mipmaps.ts'

const DDS_MAGIC = 0x20534444 // 'DDS '
const DDSD_CAPS = 0x00000001
const DDSD_HEIGHT = 0x00000002
const DDSD_WIDTH = 0x00000004
const DDSD_PIXELFORMAT = 0x00001000
const DDSD_MIPMAPCOUNT = 0x00020000
const DDSD_LINEARSIZE = 0x00080000
const DDS_HEADER_FLAGS =
  DDSD_CAPS | DDSD_HEIGHT | DDSD_WIDTH | DDSD_PIXELFORMAT | DDSD_MIPMAPCOUNT | DDSD_LINEARSIZE

const DDPF_FOURCC = 0x00000004
const DDSCAPS_COMPLEX = 0x00000008
const DDSCAPS_TEXTURE = 0x00001000
const DDSCAPS_MIPMAP = 0x00400000
const DDS_CAPS_MIPMAPPED = DDSCAPS_COMPLEX | DDSCAPS_TEXTURE | DDSCAPS_MIPMAP

const FOURCC_DXT1 = 0x31545844 // 'DXT1'
const FOURCC_DXT5 = 0x35545844 // 'DXT5'
const FOURCC_BC4U = 0x55344342 // 'BC4U'
const FOURCC_BC5U = 0x55354342 // 'BC5U'

function writeDdsHeader(
  dst: Uint8Array,
  width: number,
  height: number,
  mipCount: number,
  fourCC: number,
  blockBytes: number
): void {
  const view = new DataView(dst.buffer, dst.byteOffset, 128)
  const blocksW = Math.max(1, width >> 2)
  const blocksH = Math.max(1, height >> 2)
  const topLinearSize = blocksW * blocksH * blockBytes
  const hasMips = mipCount > 1

  view.setUint32(0, DDS_MAGIC, true)
  view.setUint32(4, 124, true)
  view.setUint32(
    8,
    hasMips
      ? DDS_HEADER_FLAGS
      : DDSD_CAPS | DDSD_HEIGHT | DDSD_WIDTH | DDSD_PIXELFORMAT | DDSD_LINEARSIZE,
    true
  )
  view.setUint32(12, height, true)
  view.setUint32(16, width, true)
  view.setUint32(20, topLinearSize, true)
  view.setUint32(24, hasMips ? 1 : 0, true)
  view.setUint32(28, mipCount, true)
  view.setUint32(76, 32, true)
  view.setUint32(80, DDPF_FOURCC, true)
  view.setUint32(84, fourCC, true)
  view.setUint32(108, hasMips ? DDS_CAPS_MIPMAPPED : DDSCAPS_TEXTURE, true)
}

function computeTotalBlocksAcrossMips(size: number): { mipCount: number; totalBlocks: number } {
  let mipCount = 0
  let totalBlocks = 0
  let dim = size
  while (dim >= 1) {
    mipCount++
    const bw = Math.max(1, dim >> 2)
    totalBlocks += bw * bw
    if (dim === 1) break
    dim >>= 1
  }
  return { mipCount, totalBlocks }
}

function evaluateBc4Candidate(
  vals: Uint8Array,
  a0: number,
  a1: number,
  pal: Uint8Array,
  codes: Uint8Array
): [number, number] {
  pal[0] = a0
  pal[1] = a1
  if (a0 > a1) {
    for (let k = 1; k <= 6; k++) {
      pal[k + 1] = (((7 - k) * a0 + k * a1 + 3) / 7) | 0
    }
  } else {
    for (let k = 1; k <= 4; k++) {
      pal[k + 1] = (((5 - k) * a0 + k * a1 + 2) / 5) | 0
    }
    pal[6] = 0
    pal[7] = 255
  }

  let maxErr = 0
  let sumSqErr = 0
  for (let i = 0; i < 16; i++) {
    const v = vals[i]
    let bestCode = 0
    let bestDiff = Math.abs(v - pal[0])
    for (let c = 1; c < 8; c++) {
      const diff = Math.abs(v - pal[c])
      if (diff < bestDiff) {
        bestDiff = diff
        bestCode = c
      }
    }
    codes[i] = bestCode
    if (bestDiff > maxErr) maxErr = bestDiff
    sumSqErr += bestDiff * bestDiff
  }

  return [maxErr, sumSqErr]
}

function encodeBc4Block(
  src: Uint8Array,
  width: number,
  height: number,
  bx: number,
  by: number,
  dst: Uint8Array,
  dstOff: number
): void {
  let minVal = 255
  let maxVal = 0
  let minMid = 255
  let maxMid = 0
  let m0 = -1
  let m1 = -1
  let m2 = -1
  let m3 = -1
  let midOverflow = false
  let hasMid = false
  const vals = new Uint8Array(16)
  const x0 = bx << 2
  const y0 = by << 2

  for (let py = 0; py < 4; py++) {
    const sy = y0 + py < height ? y0 + py : height - 1
    const rowOff = sy * width
    for (let px = 0; px < 4; px++) {
      const sx = x0 + px < width ? x0 + px : width - 1
      const v = src[rowOff + sx]
      vals[(py << 2) + px] = v
      if (v < minVal) minVal = v
      if (v > maxVal) maxVal = v
      if (v > 0 && v < 255) {
        hasMid = true
        if (v < minMid) minMid = v
        if (v > maxMid) maxMid = v
        if (!midOverflow) {
          if (m0 === -1 || m0 === v) m0 = v
          else if (m1 === -1 || m1 === v) m1 = v
          else if (m2 === -1 || m2 === v) m2 = v
          else if (m3 === -1 || m3 === v) m3 = v
          else midOverflow = true
        }
      }
    }
  }

  if (minVal === maxVal) {
    dst[dstOff] = maxVal
    dst[dstOff + 1] = minVal
    dst[dstOff + 2] = 0
    dst[dstOff + 3] = 0
    dst[dstOff + 4] = 0
    dst[dstOff + 5] = 0
    dst[dstOff + 6] = 0
    dst[dstOff + 7] = 0
    return
  }

  const pal = new Uint8Array(8)
  const candCodes = new Uint8Array(16)
  const bestCodes = new Uint8Array(16)
  let bestA0 = maxVal
  let bestA1 = minVal
  let bestMaxErr = 256
  let bestSumSq = 0x7fffffff

  const tryPair = (a0: number, a1: number): boolean => {
    const [maxErr, sumSq] = evaluateBc4Candidate(vals, a0, a1, pal, candCodes)
    if (maxErr < bestMaxErr || (maxErr === bestMaxErr && sumSq < bestSumSq)) {
      bestMaxErr = maxErr
      bestSumSq = sumSq
      bestA0 = a0
      bestA1 = a1
      bestCodes.set(candCodes)
    }
    return bestMaxErr === 0
  }

  // Evaluate Mode A first, then Mode B (exact 0 and 255) for sparse discrete trigger blocks
  // without slowing down continuous 4K roughness/AO/normal gradients.
  if (!tryPair(maxVal, minVal) && hasMid && !midOverflow) {
    if (!tryPair(minMid, maxMid)) {
      for (let d0 = -3; d0 <= 3; d0++) {
        const a0 = Math.max(0, Math.min(255, minMid + d0))
        for (let d1 = -3; d1 <= 3; d1++) {
          const a1 = Math.max(0, Math.min(255, maxMid + d1))
          if (a0 <= a1 && tryPair(a0, a1)) break
        }
        if (bestMaxErr === 0) break
      }
      if (bestMaxErr > 0) {
        for (let d0 = -3; d0 <= 3; d0++) {
          const a0 = Math.max(0, Math.min(255, maxVal + d0))
          for (let d1 = -3; d1 <= 3; d1++) {
            const a1 = Math.max(0, Math.min(255, minVal + d1))
            if (a0 > a1 && tryPair(a0, a1)) break
          }
          if (bestMaxErr === 0) break
        }
      }
    }
  }

  dst[dstOff] = bestA0
  dst[dstOff + 1] = bestA1

  let bits0 = 0
  for (let i = 0; i < 8; i++) {
    bits0 |= bestCodes[i] << (i * 3)
  }
  dst[dstOff + 2] = bits0 & 0xff
  dst[dstOff + 3] = (bits0 >>> 8) & 0xff
  dst[dstOff + 4] = (bits0 >>> 16) & 0xff

  let bits1 = 0
  for (let i = 0; i < 8; i++) {
    bits1 |= bestCodes[i + 8] << (i * 3)
  }
  dst[dstOff + 5] = bits1 & 0xff
  dst[dstOff + 6] = (bits1 >>> 8) & 0xff
  dst[dstOff + 7] = (bits1 >>> 16) & 0xff
}

function packRgb565(r: number, g: number, b: number): number {
  const r5 = ((r * 31 + 127) / 255) | 0
  const g6 = ((g * 63 + 127) / 255) | 0
  const b5 = ((b * 31 + 127) / 255) | 0
  return (r5 << 11) | (g6 << 5) | b5
}

function unpackRgb565(c: number): [number, number, number] {
  const r5 = (c >>> 11) & 31
  const g6 = (c >>> 5) & 63
  const b5 = c & 31
  return [(r5 << 3) | (r5 >>> 2), (g6 << 2) | (g6 >>> 4), (b5 << 3) | (b5 >>> 2)]
}

function evalDxt1BlockError(
  blockR: Uint8Array,
  blockG: Uint8Array,
  blockB: Uint8Array,
  c0: number,
  c1: number
): [number, number] {
  const [r0, g0, b0] = unpackRgb565(c0)
  const [r1, g1, b1] = unpackRgb565(c1)
  const r2 = ((2 * r0 + r1 + 1) / 3) | 0
  const g2 = ((2 * g0 + g1 + 1) / 3) | 0
  const b2 = ((2 * b0 + b1 + 1) / 3) | 0
  const r3 = ((r0 + 2 * r1 + 1) / 3) | 0
  const g3 = ((g0 + 2 * g1 + 1) / 3) | 0
  const b3 = ((b0 + 2 * b1 + 1) / 3) | 0

  let totalErr = 0
  let indices = 0
  for (let k = 0; k < 16; k++) {
    const r = blockR[k]
    const g = blockG[k]
    const b = blockB[k]

    const dr0 = r - r0
    const dg0 = g - g0
    const db0 = b - b0
    let bestDist = 2 * dr0 * dr0 + 4 * dg0 * dg0 + db0 * db0
    let bestCode = 0

    const dr1 = r - r1
    const dg1 = g - g1
    const db1 = b - b1
    const d1 = 2 * dr1 * dr1 + 4 * dg1 * dg1 + db1 * db1
    if (d1 < bestDist) {
      bestDist = d1
      bestCode = 1
    }

    const dr2 = r - r2
    const dg2 = g - g2
    const db2 = b - b2
    const d2 = 2 * dr2 * dr2 + 4 * dg2 * dg2 + db2 * db2
    if (d2 < bestDist) {
      bestDist = d2
      bestCode = 2
    }

    const dr3 = r - r3
    const dg3 = g - g3
    const db3 = b - b3
    const d3 = 2 * dr3 * dr3 + 4 * dg3 * dg3 + db3 * db3
    if (d3 < bestDist) {
      bestDist = d3
      bestCode = 3
    }

    totalErr += bestDist
    indices |= bestCode << (k << 1)
  }

  return [totalErr, indices]
}

function encodeDxt1ColorBlock(
  rgba: Uint8Array,
  width: number,
  height: number,
  bx: number,
  by: number,
  dst: Uint8Array,
  dstOff: number
): void {
  const blockR = new Uint8Array(16)
  const blockG = new Uint8Array(16)
  const blockB = new Uint8Array(16)
  const x0 = bx << 2
  const y0 = by << 2

  for (let py = 0; py < 4; py++) {
    const sy = y0 + py < height ? y0 + py : height - 1
    const rowOff = sy * width
    for (let px = 0; px < 4; px++) {
      const sx = x0 + px < width ? x0 + px : width - 1
      const pIdx = (rowOff + sx) << 2
      const k = (py << 2) + px
      blockR[k] = rgba[pIdx]
      blockG[k] = rgba[pIdx + 1]
      blockB[k] = rgba[pIdx + 2]
    }
  }

  // Select true farthest pixel pair as endpoints so opposing channel gradients
  // (e.g. White Armor (216,216,216) meeting Green (0,255,4) or Red (255,0,0))
  // never cross-contaminate channels into mint/pink/yellow 4x4 squares.
  let bestA = 0
  let bestB = 0
  let maxDistSq = -1
  for (let i = 0; i < 16; i++) {
    const ri = blockR[i]
    const gi = blockG[i]
    const bi = blockB[i]
    for (let j = i + 1; j < 16; j++) {
      const dr = ri - blockR[j]
      const dg = gi - blockG[j]
      const db = bi - blockB[j]
      const dSq = 2 * dr * dr + 4 * dg * dg + db * db
      if (dSq > maxDistSq) {
        maxDistSq = dSq
        bestA = i
        bestB = j
      }
    }
  }

  let bestC0 = packRgb565(blockR[bestA], blockG[bestA], blockB[bestA])
  let bestC1 = packRgb565(blockR[bestB], blockG[bestB], blockB[bestB])

  if (bestC0 < bestC1) {
    const tmp = bestC0
    bestC0 = bestC1
    bestC1 = tmp
  }

  if (bestC0 === bestC1) {
    dst[dstOff] = bestC0 & 0xff
    dst[dstOff + 1] = (bestC0 >>> 8) & 0xff
    dst[dstOff + 2] = bestC1 & 0xff
    dst[dstOff + 3] = (bestC1 >>> 8) & 0xff
    dst[dstOff + 4] = 0
    dst[dstOff + 5] = 0
    dst[dstOff + 6] = 0
    dst[dstOff + 7] = 0
    return
  }

  let [bestErr, bestIndices] = evalDxt1BlockError(blockR, blockG, blockB, bestC0, bestC1)

  // Refine endpoints with up to 2 least-squares cluster-fit steps to reduce 4x4 contour stepping.
  const weights = [1, 0, 2 / 3, 1 / 3]
  for (let iter = 0; iter < 2 && bestErr > 0; iter++) {
    let sww = 0
    let sw1 = 0
    let s11 = 0
    let swR = 0
    let swG = 0
    let swB = 0
    let s1R = 0
    let s1G = 0
    let s1B = 0
    for (let k = 0; k < 16; k++) {
      const code = (bestIndices >>> (k << 1)) & 3
      const w = weights[code]
      const invW = 1 - w
      const r = blockR[k]
      const g = blockG[k]
      const b = blockB[k]
      sww += w * w
      sw1 += w * invW
      s11 += invW * invW
      swR += w * r
      swG += w * g
      swB += w * b
      s1R += invW * r
      s1G += invW * g
      s1B += invW * b
    }
    const det = sww * s11 - sw1 * sw1
    if (Math.abs(det) <= 1e-3) break
    const invDet = 1 / det
    const e0r = Math.max(0, Math.min(255, Math.round((s11 * swR - sw1 * s1R) * invDet)))
    const e0g = Math.max(0, Math.min(255, Math.round((s11 * swG - sw1 * s1G) * invDet)))
    const e0b = Math.max(0, Math.min(255, Math.round((s11 * swB - sw1 * s1B) * invDet)))
    const e1r = Math.max(0, Math.min(255, Math.round((sww * s1R - sw1 * swR) * invDet)))
    const e1g = Math.max(0, Math.min(255, Math.round((sww * s1G - sw1 * swG) * invDet)))
    const e1b = Math.max(0, Math.min(255, Math.round((sww * s1B - sw1 * swB) * invDet)))
    let rc0 = packRgb565(e0r, e0g, e0b)
    let rc1 = packRgb565(e1r, e1g, e1b)
    if (rc0 < rc1) {
      const tmp = rc0
      rc0 = rc1
      rc1 = tmp
    }
    if (rc0 === rc1 || (rc0 === bestC0 && rc1 === bestC1)) break
    const [err, indices] = evalDxt1BlockError(blockR, blockG, blockB, rc0, rc1)
    if (err < bestErr) {
      bestErr = err
      bestC0 = rc0
      bestC1 = rc1
      bestIndices = indices
    } else {
      break
    }
  }

  dst[dstOff] = bestC0 & 0xff
  dst[dstOff + 1] = (bestC0 >>> 8) & 0xff
  dst[dstOff + 2] = bestC1 & 0xff
  dst[dstOff + 3] = (bestC1 >>> 8) & 0xff
  dst[dstOff + 4] = bestIndices & 0xff
  dst[dstOff + 5] = (bestIndices >>> 8) & 0xff
  dst[dstOff + 6] = (bestIndices >>> 16) & 0xff
  dst[dstOff + 7] = (bestIndices >>> 24) & 0xff
}

function encodeEmissiveDxt1ColorBlock(
  rgba: Uint8Array,
  width: number,
  height: number,
  bx: number,
  by: number,
  dst: Uint8Array,
  dstOff: number
): void {
  const blockR = new Uint8Array(16)
  const blockG = new Uint8Array(16)
  const blockB = new Uint8Array(16)
  const lit = new Uint8Array(16)
  let litCount = 0
  const x0 = bx << 2
  const y0 = by << 2

  for (let py = 0; py < 4; py++) {
    const sy = y0 + py < height ? y0 + py : height - 1
    const rowOff = sy * width
    for (let px = 0; px < 4; px++) {
      const sx = x0 + px < width ? x0 + px : width - 1
      const pIdx = (rowOff + sx) << 2
      const k = (py << 2) + px
      const a = rgba[pIdx + 3]
      const r = rgba[pIdx]
      const g = rgba[pIdx + 1]
      const b = rgba[pIdx + 2]
      if (a > 0 && (r | g | b) > 0) {
        blockR[k] = r
        blockG[k] = g
        blockB[k] = b
        lit[k] = 1
        litCount++
      }
    }
  }

  if (litCount === 0) {
    dst[dstOff] = 0
    dst[dstOff + 1] = 0
    dst[dstOff + 2] = 0
    dst[dstOff + 3] = 0
    dst[dstOff + 4] = 0
    dst[dstOff + 5] = 0
    dst[dstOff + 6] = 0
    dst[dstOff + 7] = 0
    return
  }

  if (litCount === 16) {
    encodeDxt1ColorBlock(rgba, width, height, bx, by, dst, dstOff)
    return
  }

  // Fix c1 = 0x0000 (code 1 = exact black) with c0 > 0 so unlit pixels in mixed 4x4 blocks
  // never receive non-zero RGB that Trackmania would illuminate under braking.
  const cands = new Uint16Array(32)
  let candCount = 0
  const addCand = (c: number) => {
    if (c <= 0) return
    for (let i = 0; i < candCount; i++) {
      if (cands[i] === c) return
    }
    if (candCount < 32) {
      cands[candCount++] = c
    }
  }

  for (let k = 0; k < 16; k++) {
    if (!lit[k]) continue
    const r = blockR[k]
    const g = blockG[k]
    const b = blockB[k]
    let p565 = packRgb565(r, g, b)
    if (p565 === 0) {
      p565 = g >= r && g >= b ? 0x0020 : r >= b ? 0x0800 : 0x0001
    }
    addCand(p565)
    addCand(
      packRgb565(
        Math.min(255, (r * 3 + 1) >> 1),
        Math.min(255, (g * 3 + 1) >> 1),
        Math.min(255, (b * 3 + 1) >> 1)
      )
    )
  }

  let bestC0 = cands[0] || 0x0821
  let bestErr = Number.POSITIVE_INFINITY
  let bestIndices = 0

  const evalEmissiveC0 = (c0: number) => {
    if (c0 <= 0) return
    const [r0, g0, b0] = unpackRgb565(c0)
    const r2 = ((2 * r0 + 1) / 3) | 0
    const g2 = ((2 * g0 + 1) / 3) | 0
    const b2 = ((2 * b0 + 1) / 3) | 0
    const r3 = ((r0 + 1) / 3) | 0
    const g3 = ((g0 + 1) / 3) | 0
    const b3 = ((b0 + 1) / 3) | 0

    let totalErr = 0
    let indices = 0

    for (let k = 0; k < 16; k++) {
      if (!lit[k]) {
        indices |= 1 << (k << 1)
        continue
      }
      const r = blockR[k]
      const g = blockG[k]
      const b = blockB[k]

      const dr0 = r - r0
      const dg0 = g - g0
      const db0 = b - b0
      let bestDist = 2 * dr0 * dr0 + 4 * dg0 * dg0 + db0 * db0
      let bestCode = 0

      const d1 = 2 * r * r + 4 * g * g + b * b
      if (d1 < bestDist) {
        bestDist = d1
        bestCode = 1
      }

      const dr2 = r - r2
      const dg2 = g - g2
      const db2 = b - b2
      const d2 = 2 * dr2 * dr2 + 4 * dg2 * dg2 + db2 * db2
      if (d2 < bestDist) {
        bestDist = d2
        bestCode = 2
      }

      const dr3 = r - r3
      const dg3 = g - g3
      const db3 = b - b3
      const d3 = 2 * dr3 * dr3 + 4 * dg3 * dg3 + db3 * db3
      if (d3 < bestDist) {
        bestDist = d3
        bestCode = 3
      }

      totalErr += bestDist
      indices |= bestCode << (k << 1)
      if (totalErr >= bestErr) return
    }

    bestErr = totalErr
    bestC0 = c0
    bestIndices = indices
  }

  for (let ci = 0; ci < candCount; ci++) {
    evalEmissiveC0(cands[ci])
    if (bestErr === 0) break
  }

  if (bestErr > 0) {
    // One least-squares c0 refinement over lit pixels (with c1 pinned to exact black).
    const emWeights = [1, 1 / 6, 2 / 3, 1 / 3]
    let sww = 0
    let swR = 0
    let swG = 0
    let swB = 0
    for (let k = 0; k < 16; k++) {
      if (!lit[k]) continue
      const w = emWeights[(bestIndices >>> (k << 1)) & 3]
      sww += w * w
      swR += w * blockR[k]
      swG += w * blockG[k]
      swB += w * blockB[k]
    }
    if (sww > 0) {
      const optC0 = packRgb565(
        Math.max(0, Math.min(255, Math.round(swR / sww))),
        Math.max(0, Math.min(255, Math.round(swG / sww))),
        Math.max(0, Math.min(255, Math.round(swB / sww)))
      )
      const r5 = (optC0 >>> 11) & 31
      const g6 = (optC0 >>> 5) & 63
      const b5 = optC0 & 31
      const refinedCands = [
        optC0,
        r5 > 0 ? ((r5 - 1) << 11) | (g6 << 5) | b5 : 0,
        r5 < 31 ? ((r5 + 1) << 11) | (g6 << 5) | b5 : 0,
        g6 > 0 ? (r5 << 11) | ((g6 - 1) << 5) | b5 : 0,
        g6 < 63 ? (r5 << 11) | ((g6 + 1) << 5) | b5 : 0,
        b5 > 0 ? (r5 << 11) | (g6 << 5) | (b5 - 1) : 0,
        b5 < 31 ? (r5 << 11) | (g6 << 5) | (b5 + 1) : 0,
      ]
      for (let i = 0; i < refinedCands.length && bestErr > 0; i++) {
        evalEmissiveC0(refinedCands[i])
      }
    }
  }

  dst[dstOff] = bestC0 & 0xff
  dst[dstOff + 1] = (bestC0 >>> 8) & 0xff
  dst[dstOff + 2] = 0
  dst[dstOff + 3] = 0
  dst[dstOff + 4] = bestIndices & 0xff
  dst[dstOff + 5] = (bestIndices >>> 8) & 0xff
  dst[dstOff + 6] = (bestIndices >>> 16) & 0xff
  dst[dstOff + 7] = (bestIndices >>> 24) & 0xff
}

function downsampleNormals2x(
  srcX: Uint8Array,
  srcY: Uint8Array,
  size: number
): { x: Uint8Array; y: Uint8Array } {
  const next = Math.max(1, size >> 1)
  const dstX = new Uint8Array(next * next)
  const dstY = new Uint8Array(next * next)
  if (size === 1) {
    dstX[0] = srcX[0]
    dstY[0] = srcY[0]
    return { x: dstX, y: dstY }
  }

  for (let y = 0; y < next; y++) {
    const sy0 = (y << 1) * size
    const sy1 = sy0 + size
    const dyOff = y * next
    for (let x = 0; x < next; x++) {
      const sx0 = x << 1
      let ax = 0
      let ay = 0
      let az = 0
      for (let q = 0; q < 4; q++) {
        const idx = q === 0 ? sy0 + sx0 : q === 1 ? sy0 + sx0 + 1 : q === 2 ? sy1 + sx0 : sy1 + sx0 + 1
        const nx = (srcX[idx] / 255) * 2 - 1
        const ny = (srcY[idx] / 255) * 2 - 1
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))
        ax += nx
        ay += ny
        az += nz
      }
      const len = Math.hypot(ax, ay, az) || 1
      dstX[dyOff + x] = Math.min(255, Math.max(0, Math.round((ax / len * 0.5 + 0.5) * 255)))
      dstY[dyOff + x] = Math.min(255, Math.max(0, Math.round((ay / len * 0.5 + 0.5) * 255)))
    }
  }

  return { x: dstX, y: dstY }
}

function downsampleRgba2x(src: Uint8Array, size: number): Uint8Array {
  const next = Math.max(1, size >> 1)
  const dst = new Uint8Array(next * next * 4)
  if (size === 1) {
    dst.set(src.subarray(0, 4))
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
      const dIdx = (dyOff + x) << 2
      dst[dIdx] = linearToSrgbByte(
        (SRGB_TO_LIN[src[p00]] + SRGB_TO_LIN[src[p10]] + SRGB_TO_LIN[src[p01]] + SRGB_TO_LIN[src[p11]]) * 0.25
      )
      dst[dIdx + 1] = linearToSrgbByte(
        (SRGB_TO_LIN[src[p00 + 1]] + SRGB_TO_LIN[src[p10 + 1]] + SRGB_TO_LIN[src[p01 + 1]] + SRGB_TO_LIN[src[p11 + 1]]) * 0.25
      )
      dst[dIdx + 2] = linearToSrgbByte(
        (SRGB_TO_LIN[src[p00 + 2]] + SRGB_TO_LIN[src[p10 + 2]] + SRGB_TO_LIN[src[p01 + 2]] + SRGB_TO_LIN[src[p11 + 2]]) * 0.25
      )
      dst[dIdx + 3] = (src[p00 + 3] + src[p10 + 3] + src[p01 + 3] + src[p11 + 3] + 2) >> 2
    }
  }
  return dst
}

export function downsampleChannel2x(src: Uint8Array, size: number): Uint8Array {
  const next = Math.max(1, size >> 1)
  const dst = new Uint8Array(next * next)
  if (size === 1) {
    dst[0] = src[0]
    return dst
  }
  for (let y = 0; y < next; y++) {
    const sy0 = (y << 1) * size
    const sy1 = sy0 + size
    const dyOff = y * next
    for (let x = 0; x < next; x++) {
      const sx0 = x << 1
      const p00 = sy0 + sx0
      const p01 = sy1 + sx0
      dst[dyOff + x] = (src[p00] + src[p00 + 1] + src[p01] + src[p01 + 1] + 2) >> 2
    }
  }
  return dst
}

export function encodeDxt1DdsWithMips(rgba: Uint8Array, size: number, includeMips = false): Uint8Array {
  const { mipCount, totalBlocks } = includeMips
    ? computeTotalBlocksAcrossMips(size)
    : { mipCount: 1, totalBlocks: Math.max(1, size >> 2) * Math.max(1, size >> 2) }
  const out = new Uint8Array(128 + totalBlocks * 8)
  writeDdsHeader(out, size, size, mipCount, FOURCC_DXT1, 8)

  let ptr = 128
  let curRgba = rgba
  let dim = size

  while (dim >= 1) {
    const blocks = Math.max(1, dim >> 2)
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        encodeDxt1ColorBlock(curRgba, dim, dim, bx, by, out, ptr)
        ptr += 8
      }
    }
    if (!includeMips || dim === 1) break
    curRgba = downsampleRgba2x(curRgba, dim)
    dim >>= 1
  }

  return out
}

export function encodeDxt5DdsWithMips(rgba: Uint8Array, size: number, includeMips = false): Uint8Array {
  const { mipCount, totalBlocks } = includeMips
    ? computeTotalBlocksAcrossMips(size)
    : { mipCount: 1, totalBlocks: Math.max(1, size >> 2) * Math.max(1, size >> 2) }
  const out = new Uint8Array(128 + totalBlocks * 16)
  writeDdsHeader(out, size, size, mipCount, FOURCC_DXT5, 16)

  let ptr = 128
  let curRgba = rgba
  let dim = size

  while (dim >= 1) {
    const pixelCount = dim * dim
    const alpha = new Uint8Array(pixelCount)
    for (let i = 0, p = 3; i < pixelCount; i++, p += 4) {
      alpha[i] = curRgba[p]
    }

    const blocks = Math.max(1, dim >> 2)
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        encodeBc4Block(alpha, dim, dim, bx, by, out, ptr)
        encodeDxt1ColorBlock(curRgba, dim, dim, bx, by, out, ptr + 8)
        ptr += 16
      }
    }
    if (!includeMips || dim === 1) break
    curRgba = downsampleRgba2x(curRgba, dim)
    dim >>= 1
  }

  return out
}

export function encodeEmissiveDxt5DdsWithMips(
  rgba: Uint8Array,
  size: number,
  includeMips = true
): Uint8Array {
  const { mipCount, totalBlocks } = includeMips
    ? computeTotalBlocksAcrossMips(size)
    : { mipCount: 1, totalBlocks: Math.max(1, size >> 2) * Math.max(1, size >> 2) }
  const out = new Uint8Array(128 + totalBlocks * 16)
  writeDdsHeader(out, size, size, mipCount, FOURCC_DXT5, 16)

  let ptr = 128
  let curRgba = rgba.slice()
  let dim = size

  while (dim >= 1) {
    const pixelCount = dim * dim
    const alpha = new Uint8Array(pixelCount)
    let firstLitAlpha = -1
    let uniformLitAlpha = true
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const a = curRgba[p + 3]
      if (a === 0 || (curRgba[p] | curRgba[p + 1] | curRgba[p + 2]) === 0) {
        curRgba[p] = 0
        curRgba[p + 1] = 0
        curRgba[p + 2] = 0
        curRgba[p + 3] = 0
        alpha[i] = 0
      } else {
        alpha[i] = a
        if (firstLitAlpha === -1) {
          firstLitAlpha = a
        } else if (a !== firstLitAlpha) {
          uniformLitAlpha = false
        }
      }
    }

    // Pad trigger alpha onto unlit RGB=(0,0,0) neighbors so GPU bilinear filtering never
    // interpolates across Alpha=0 through brake-heat/brake codes along contour edges.
    if (firstLitAlpha > 0 && uniformLitAlpha) {
      alpha.fill(firstLitAlpha)
    } else if (firstLitAlpha > 0) {
      const padRadius = dim >= 1024 ? 4 : dim >= 128 ? 2 : 1
      const queue = new Int32Array(pixelCount)
      const dist = new Uint8Array(pixelCount)
      let tail = 0
      for (let i = 0; i < pixelCount; i++) {
        if (alpha[i] > 0) queue[tail++] = i
      }
      for (let head = 0; head < tail; head++) {
        const idx = queue[head]
        const curDist = dist[idx]
        if (curDist >= padRadius) continue
        const aVal = alpha[idx]
        const cx = idx % dim
        const cy = (idx / dim) | 0
        const yMin = cy > 0 ? cy - 1 : 0
        const yMax = cy + 1 < dim ? cy + 1 : dim - 1
        const xMin = cx > 0 ? cx - 1 : 0
        const xMax = cx + 1 < dim ? cx + 1 : dim - 1
        const nextDist = curDist + 1
        for (let ny = yMin; ny <= yMax; ny++) {
          const rowOff = ny * dim
          for (let nx = xMin; nx <= xMax; nx++) {
            const nIdx = rowOff + nx
            if (alpha[nIdx] === 0) {
              alpha[nIdx] = aVal
              dist[nIdx] = nextDist
              queue[tail++] = nIdx
            }
          }
        }
      }
    }

    const blocks = Math.max(1, dim >> 2)
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        encodeBc4Block(alpha, dim, dim, bx, by, out, ptr)
        encodeEmissiveDxt1ColorBlock(curRgba, dim, dim, bx, by, out, ptr + 8)
        ptr += 16
      }
    }
    if (!includeMips || dim === 1) break
    curRgba = downsampleEmissiveRgba2x(curRgba, dim)
    dim >>= 1
  }

  return out
}

export function encodeBc4DdsWithMips(rChannel: Uint8Array, size: number, includeMips = false): Uint8Array {
  const { mipCount, totalBlocks } = includeMips
    ? computeTotalBlocksAcrossMips(size)
    : { mipCount: 1, totalBlocks: Math.max(1, size >> 2) * Math.max(1, size >> 2) }
  const out = new Uint8Array(128 + totalBlocks * 8)
  writeDdsHeader(out, size, size, mipCount, FOURCC_BC4U, 8)

  let ptr = 128
  let curR = rChannel
  let dim = size

  while (dim >= 1) {
    const blocks = Math.max(1, dim >> 2)
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        encodeBc4Block(curR, dim, dim, bx, by, out, ptr)
        ptr += 8
      }
    }
    if (!includeMips || dim === 1) break
    curR = downsampleChannel2x(curR, dim)
    dim >>= 1
  }

  return out
}

export function encodeBc5DdsWithMips(
  rChannel: Uint8Array,
  gChannel: Uint8Array,
  size: number,
  includeMips = false
): Uint8Array {
  const { mipCount, totalBlocks } = includeMips
    ? computeTotalBlocksAcrossMips(size)
    : { mipCount: 1, totalBlocks: Math.max(1, size >> 2) * Math.max(1, size >> 2) }
  const out = new Uint8Array(128 + totalBlocks * 16)
  writeDdsHeader(out, size, size, mipCount, FOURCC_BC5U, 16)

  let ptr = 128
  let curR = rChannel
  let curG = gChannel
  let dim = size

  while (dim >= 1) {
    const blocks = Math.max(1, dim >> 2)
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        encodeBc4Block(curR, dim, dim, bx, by, out, ptr)
        encodeBc4Block(curG, dim, dim, bx, by, out, ptr + 8)
        ptr += 16
      }
    }
    if (!includeMips || dim === 1) break
    curR = downsampleChannel2x(curR, dim)
    curG = downsampleChannel2x(curG, dim)
    dim >>= 1
  }

  return out
}

export function encodeNormalBc5DdsWithMips(
  xChannel: Uint8Array,
  yChannel: Uint8Array,
  size: number,
  includeMips = true
): Uint8Array {
  const { mipCount, totalBlocks } = includeMips
    ? computeTotalBlocksAcrossMips(size)
    : { mipCount: 1, totalBlocks: Math.max(1, size >> 2) * Math.max(1, size >> 2) }
  const out = new Uint8Array(128 + totalBlocks * 16)
  writeDdsHeader(out, size, size, mipCount, FOURCC_BC5U, 16)

  let ptr = 128
  let curX = xChannel
  let curY = yChannel
  let dim = size

  while (dim >= 1) {
    const blocks = Math.max(1, dim >> 2)
    for (let by = 0; by < blocks; by++) {
      for (let bx = 0; bx < blocks; bx++) {
        encodeBc4Block(curX, dim, dim, bx, by, out, ptr)
        encodeBc4Block(curY, dim, dim, bx, by, out, ptr + 8)
        ptr += 16
      }
    }
    if (!includeMips || dim === 1) break
    const next = downsampleNormals2x(curX, curY, dim)
    curX = next.x
    curY = next.y
    dim >>= 1
  }

  return out
}

// The Topo template has a thin 157 stripe inside the rear lip's continuous light.
// Filtering across 3/157 creates unrelated light codes. Keep other UV islands intact.
export function alignTopoWingTrigger(rgba: Uint8Array, size: number): Uint8Array {
  const left = Math.floor(size * 0.075)
  const right = Math.ceil(size * 0.35)
  const bottom = Math.ceil(size * 0.9)
  for (let y = Math.floor(size * 0.87); y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * size + x) * 4 + 3
      if (rgba[i] >= 150 && rgba[i] <= 160) rgba[i] = 3
    }
  }
  return rgba
}
