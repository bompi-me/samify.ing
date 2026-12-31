import { nameError, nameMask, stampName, supportsDriverName } from './driverName'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import {
  BRAKE_CONTOUR_GAIN,
  STADIUM_CAR_MODEL_URL,
  TOPO_CONTOUR_WHITE,
  resolve4kExportTextureUrl,
  resolvePartEmissiveTrigger,
  type GlassEmissiveMode,
  type PartEmissiveMode,
  type PartEmissiveTrigger,
  type SkinGlassPartManifest,
  type SkinManifest,
  type SkinPbrPartManifest,
  type SkinStudioConfig,
} from '../../shared/skins'
import { buildZipArchive, type ZipBuildInput } from '../../shared/zip'
import {
  decodeImageRgba,
  resizeRgbaStandard,
  sanitizeAndResizeIlluminationRgba,
} from './rawImageCodec'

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

const OPTIMIZER_VERSION_TEXT =
  'exe: date=2024-02-26_10_00 git=126849-3443b5a56e0 GameVersion=3.3.0\n'

const SRGB_TO_LIN = (() => {
  const table = new Float32Array(256)
  for (let i = 0; i < 256; i++) {
    table[i] = Math.pow(i / 255, 2.2)
  }
  return table
})()

const LIN_TO_SRGB_BYTE = (() => {
  const table = new Uint8Array(4097)
  for (let i = 0; i <= 4096; i++) {
    const lin = i / 4096
    const srgb = Math.pow(lin, 1 / 2.2)
    table[i] = Math.min(255, Math.max(0, Math.round(srgb * 255)))
  }
  return table
})()

function linearToSrgbByte(lin: number): number {
  if (lin <= 0) return 0
  if (lin >= 1) return 255
  return LIN_TO_SRGB_BYTE[(lin * 4096 + 0.5) | 0]
}

function parseHexToSrgb01(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '').trim()
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) || 0
    const g = parseInt(clean[1] + clean[1], 16) || 0
    const b = parseInt(clean[2] + clean[2], 16) || 0
    return [r / 255, g / 255, b / 255]
  }
  const r = parseInt(clean.slice(0, 2), 16) || 0
  const g = parseInt(clean.slice(2, 4), 16) || 0
  const b = parseInt(clean.slice(4, 6), 16) || 0
  return [r / 255, g / 255, b / 255]
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(0.0001, edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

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

// Standalone copy kept inside the DDS slice so test_dds_alpha.py runs without Three.js imports.
function downsampleEmissiveRgba2x(src: Uint8Array, size: number): Uint8Array {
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

function downsampleChannel2x(src: Uint8Array, size: number): Uint8Array {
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

/**
 * Decodes PNG and WebP bytes with deterministic WASM/pure-JS decoders (zero Canvas 2D or WebGL
 * readback) so output RGBA is identical across Chromium, Firefox, and Safari regardless of privacy noise.
 */
class RawTextureReader {
  private async fetchBytes(url: string): Promise<Uint8Array> {
    const res = await fetch(url, { credentials: 'same-origin' })
    if (!res.ok) {
      throw new Error(`Failed to fetch texture '${url}' (${res.status})`)
    }
    return new Uint8Array(await res.arrayBuffer())
  }

  async readTextureRgba(url: string, targetSize: number): Promise<Uint8Array> {
    const bytes = await this.fetchBytes(url)
    const decoded = await decodeImageRgba(bytes)
    if (targetSize > 0) {
      return resizeRgbaStandard(decoded.data, decoded.width, decoded.height, targetSize, targetSize)
    }
    return decoded.data
  }

  async readIlluminationRgba(url: string, targetSize: number): Promise<Uint8Array> {
    const bytes = await this.fetchBytes(url)
    const decoded = await decodeImageRgba(bytes)
    const dstSize = targetSize > 0 ? targetSize : decoded.width
    return sanitizeAndResizeIlluminationRgba(decoded.data, decoded.width, decoded.height, dstSize)
  }

  dispose(): void {
    // No GPU or DOM resources allocated.
  }
}

interface UvSpatialGrid {
  size: number
  sx: Float32Array
  sy: Float32Array
}

interface CarUvSpatialMaps {
  skin: UvSpatialGrid
  details: UvSpatialGrid
}

const UV_GRID_SIZE = 512
let cachedSpatialMapsPromise: Promise<CarUvSpatialMaps | null> | null = null

function rasterizeMeshUvSpatialGrid(mesh: THREE.Mesh): UvSpatialGrid {
  const N = UV_GRID_SIZE
  const sx = new Float32Array(N * N)
  const sy = new Float32Array(N * N)
  const valid = new Uint8Array(N * N)

  const geo = mesh.geometry
  const posAttr = geo.getAttribute('position')
  const uvAttr = geo.getAttribute('uv')
  if (!posAttr || !uvAttr) {
    return { size: N, sx, sy }
  }

  const indexAttr = geo.getIndex()
  const triCount = indexAttr ? (indexAttr.count / 3) | 0 : (posAttr.count / 3) | 0

  const evalSpatial = (vi: number): [number, number] => {
    const px = posAttr.getX(vi)
    const py = posAttr.getY(vi)
    const pz = posAttr.getZ(vi)
    return [pz / 2.15, (px / 1.25) * 0.78 + ((py - 0.52) / 0.52) * 0.32]
  }

  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2

    const u0 = uvAttr.getX(i0) * (N - 1)
    const v0 = uvAttr.getY(i0) * (N - 1)
    const u1 = uvAttr.getX(i1) * (N - 1)
    const v1 = uvAttr.getY(i1) * (N - 1)
    const u2 = uvAttr.getX(i2) * (N - 1)
    const v2 = uvAttr.getY(i2) * (N - 1)

    const minX = Math.max(0, Math.floor(Math.min(u0, u1, u2)))
    const maxX = Math.min(N - 1, Math.ceil(Math.max(u0, u1, u2)))
    const minY = Math.max(0, Math.floor(Math.min(v0, v1, v2)))
    const maxY = Math.min(N - 1, Math.ceil(Math.max(v0, v1, v2)))

    const denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2)
    if (Math.abs(denom) < 1e-6) continue
    const invDenom = 1 / denom

    const [sx0, sy0] = evalSpatial(i0)
    const [sx1, sy1] = evalSpatial(i1)
    const [sx2, sy2] = evalSpatial(i2)

    for (let gy = minY; gy <= maxY; gy++) {
      for (let gx = minX; gx <= maxX; gx++) {
        const w0 = ((v1 - v2) * (gx - u2) + (u2 - u1) * (gy - v2)) * invDenom
        const w1 = ((v2 - v0) * (gx - u2) + (u0 - u2) * (gy - v2)) * invDenom
        const w2 = 1 - w0 - w1
        if (w0 >= -0.002 && w1 >= -0.002 && w2 >= -0.002) {
          const idx = gy * N + gx
          sx[idx] = w0 * sx0 + w1 * sx1 + w2 * sx2
          sy[idx] = w0 * sy0 + w1 * sy1 + w2 * sy2
          valid[idx] = 1
        }
      }
    }
  }

  // Dilate 12 texels outward so UV island borders have smooth spatial coordinates
  for (let pass = 0; pass < 12; pass++) {
    const nextValid = valid.slice()
    for (let y = 0; y < N; y++) {
      const row = y * N
      for (let x = 0; x < N; x++) {
        const idx = row + x
        if (valid[idx]) continue
        let sumX = 0
        let sumY = 0
        let count = 0
        if (x > 0 && valid[idx - 1]) {
          sumX += sx[idx - 1]
          sumY += sy[idx - 1]
          count++
        }
        if (x + 1 < N && valid[idx + 1]) {
          sumX += sx[idx + 1]
          sumY += sy[idx + 1]
          count++
        }
        if (y > 0 && valid[idx - N]) {
          sumX += sx[idx - N]
          sumY += sy[idx - N]
          count++
        }
        if (y + 1 < N && valid[idx + N]) {
          sumX += sx[idx + N]
          sumY += sy[idx + N]
          count++
        }
        if (count > 0) {
          sx[idx] = sumX / count
          sy[idx] = sumY / count
          nextValid[idx] = 1
        }
      }
    }
    valid.set(nextValid)
  }

  return { size: N, sx, sy }
}

function getCarUvSpatialMaps(modelUrl = STADIUM_CAR_MODEL_URL): Promise<CarUvSpatialMaps | null> {
  if (cachedSpatialMapsPromise) return cachedSpatialMapsPromise
  cachedSpatialMapsPromise = (async () => {
    try {
      const loader = new GLTFLoader()
      loader.setMeshoptDecoder(MeshoptDecoder)
      const gltf = await loader.loadAsync(modelUrl)
      let skinGrid: UvSpatialGrid | null = null
      let detailsGrid: UvSpatialGrid | null = null
      gltf.scene.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return
        const mesh = obj as THREE.Mesh
        if (mesh.name === 'Body_Skin') {
          skinGrid = rasterizeMeshUvSpatialGrid(mesh)
        } else if (mesh.name === 'Body_Details') {
          detailsGrid = rasterizeMeshUvSpatialGrid(mesh)
        }
      })
      const empty = (): UvSpatialGrid => ({
        size: UV_GRID_SIZE,
        sx: new Float32Array(UV_GRID_SIZE * UV_GRID_SIZE),
        sy: new Float32Array(UV_GRID_SIZE * UV_GRID_SIZE),
      })
      return {
        skin: skinGrid ?? empty(),
        details: detailsGrid ?? empty(),
      }
    } catch {
      return null
    }
  })()
  return cachedSpatialMapsPromise
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

function buildIconDds(config: SkinStudioConfig): Uint8Array {
  const size = 256
  const rgba = new Uint8Array(size * size * 4)
  const [c1r, c1g, c1b] = parseHexToSrgb01(config.colors[0])
  const [c2r, c2g, c2b] =
    config.mode === 'solid' ? [c1r, c1g, c1b] : parseHexToSrgb01(config.colors[1])
  const angleRad = (config.angle * Math.PI) / 180
  const dirX = Math.cos(angleRad)
  const dirY = Math.sin(angleRad)
  const center = (size - 1) * 0.5
  const radius = size * 0.44

  for (let y = 0; y < size; y++) {
    const ny = (y - center) / radius
    for (let x = 0; x < size; x++) {
      const nx = (x - center) / radius
      const dist = Math.hypot(nx, ny)
      const pIdx = (y * size + x) << 2
      if (dist > 1.02) {
        rgba[pIdx + 3] = 0
        continue
      }
      const edgeAlpha = dist > 0.96 ? Math.max(0, (1.02 - dist) / 0.06) : 1
      const t = Math.max(0, Math.min(1, (nx * dirX + ny * dirY) * 0.5 + 0.5))
      const rim = dist > 0.88 && dist <= 0.96 ? 0.22 : 0
      const r = Math.min(1, c1r + (c2r - c1r) * t + rim)
      const g = Math.min(1, c1g + (c2g - c1g) * t + rim)
      const b = Math.min(1, c1b + (c2b - c1b) * t + rim)
      rgba[pIdx] = Math.round(r * 255)
      rgba[pIdx + 1] = Math.round(g * 255)
      rgba[pIdx + 2] = Math.round(b * 255)
      rgba[pIdx + 3] = Math.round(edgeAlpha * 255)
    }
  }

  return encodeDxt5DdsWithMips(rgba, size, true)
}

function computeGradientTArray(
  baseRgba: Uint8Array,
  _paintMask: Float32Array,
  size: number,
  valueRamp: [number, number],
  projectionMode: number,
  angleRad: number,
  spatialGrid: UvSpatialGrid | null
): { artistT: Float32Array; finalT: Float32Array } {
  const pixelCount = size * size
  const artistT = new Float32Array(pixelCount)
  const finalT = new Float32Array(pixelCount)

  const rampLo = valueRamp[0]
  const rampHi = Math.max(valueRamp[1], rampLo + 0.001)
  const dirX = Math.cos(angleRad)
  const dirY = Math.sin(angleRad)
  const gridMax = UV_GRID_SIZE - 1
  const gridScale = gridMax / Math.max(1, size - 1)

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const rLin = SRGB_TO_LIN[baseRgba[i]]
    const gLin = SRGB_TO_LIN[baseRgba[i + 1]]
    const bLin = SRGB_TO_LIN[baseRgba[i + 2]]
    const linLum = rLin * 0.2126 + gLin * 0.7152 + bLin * 0.0722
    const rawT = LIN_TO_SRGB_BYTE[Math.min(4096, Math.max(0, (linLum * 4096 + 0.5) | 0))] / 255
    artistT[p] = smoothstep(rampLo, rampHi, rawT)
  }

  for (let y = 0; y < size; y++) {
    const fy = y * gridScale
    const gy0 = Math.min(gridMax, fy | 0)
    const gy1 = Math.min(gridMax, gy0 + 1)
    const ty = fy - gy0
    const gRow0 = gy0 * UV_GRID_SIZE
    const gRow1 = gy1 * UV_GRID_SIZE
    const rowOff = y * size
    for (let x = 0; x < size; x++) {
      const p = rowOff + x
      const aT = artistT[p]
      if (!spatialGrid) {
        finalT[p] = aT
      } else {
        const fx = x * gridScale
        const gx0 = Math.min(gridMax, fx | 0)
        const gx1 = Math.min(gridMax, gx0 + 1)
        const tx = fx - gx0
        const w00 = (1 - tx) * (1 - ty)
        const w10 = tx * (1 - ty)
        const w01 = (1 - tx) * ty
        const w11 = tx * ty
        const i00 = gRow0 + gx0
        const i10 = gRow0 + gx1
        const i01 = gRow1 + gx0
        const i11 = gRow1 + gx1
        const spX =
          spatialGrid.sx[i00] * w00 +
          spatialGrid.sx[i10] * w10 +
          spatialGrid.sx[i01] * w01 +
          spatialGrid.sx[i11] * w11
        const spY =
          spatialGrid.sy[i00] * w00 +
          spatialGrid.sy[i10] * w10 +
          spatialGrid.sy[i01] * w01 +
          spatialGrid.sy[i11] * w11
        const spT = Math.max(0, Math.min(1, (spX * dirX + spY * dirY) * 0.5 + 0.5))
        if (projectionMode >= 1.5) {
          finalT[p] = Math.max(0, Math.min(1, spT + (aT - 0.5) * 0.16))
        } else {
          finalT[p] = Math.max(0, Math.min(1, spT + (aT - 0.5) * 0.22))
        }
      }
    }
  }

  return { artistT, finalT }
}

function buildPartEmissiveDds(
  emissiveRgba: Uint8Array,
  size: number,
  emissiveMode: PartEmissiveMode,
  config: SkinStudioConfig,
  finalT: Float32Array,
  paintMask: Float32Array,
  hasDedicatedColorMask: boolean,
  isStaticPart = false,
  emissiveTrigger: PartEmissiveTrigger = 'authored'
): Uint8Array {
  const pixelCount = size * size
  const outRgba = new Uint8Array(pixelCount * 4)
  const [c1r, c1g, c1b] = parseHexToSrgb01(config.colors[0])
  const [c2r, c2g, c2b] = parseHexToSrgb01(config.colors[1])
  const isSolid = config.mode === 'solid'
  const glowScale = Math.max(0, Math.min(2, config.glowIntensity))

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const er = emissiveRgba[i]
    const eg = emissiveRgba[i + 1]
    const eb = emissiveRgba[i + 2]
    const ea = emissiveRgba[i + 3]

    if (ea === 0 || (er === 0 && eg === 0 && eb === 0)) {
      continue
    }

    if (isStaticPart || emissiveMode === 'none') {
      outRgba[i] = er
      outRgba[i + 1] = eg
      outRgba[i + 2] = eb
      outRgba[i + 3] = ea
      continue
    }

    if (glowScale <= 0.001) continue

    const rawMask = paintMask[p]
    // Include feathered contour edges below 97. Paint coverage must never override higher light codes.
    const brakeContour = emissiveTrigger === 'brake' && ea <= 110
    const outAlpha = brakeContour ? 3 : ea
    const intensity = brakeContour ? glowScale * BRAKE_CONTOUR_GAIN : glowScale

    if (emissiveMode === 'authored') {
      outRgba[i] = Math.min(255, Math.max(0, Math.round(er * intensity)))
      outRgba[i + 1] = Math.min(255, Math.max(0, Math.round(eg * intensity)))
      outRgba[i + 2] = Math.min(255, Math.max(0, Math.round(eb * intensity)))
      // Preserve Trackmania discrete alpha trigger code (or remap body pattern to brake code 3).
      outRgba[i + 3] = outAlpha
      continue
    }

    const luma01 = (er * 54 + eg * 183 + eb * 19) / (255 * 256)
    const t = isSolid ? 0 : Math.max(0, Math.min(1, finalT[p] * 0.85 + 0.15))
    let tr = c1r + (c2r - c1r) * t
    let tg = c1g + (c2g - c1g) * t
    let tb = c1b + (c2b - c1b) * t
    const white = brakeContour ? 0 : 0.16
    tr = (tr * (1 - white) + white) * luma01
    tg = (tg * (1 - white) + white) * luma01
    tb = (tb * (1 - white) + white) * luma01

    // Only tint emissive regions inside the color mask; unmasked lights (e.g. rear 888 speedometer, tail lights) stay authored white
    const emPaintWeight = hasDedicatedColorMask ? smoothstep(0.01, 0.08, rawMask) : rawMask
    tr = (er / 255) * (1 - emPaintWeight) + tr * emPaintWeight
    tg = (eg / 255) * (1 - emPaintWeight) + tg * emPaintWeight
    tb = (eb / 255) * (1 - emPaintWeight) + tb * emPaintWeight

    if (emissiveMode === 'hybrid') {
      const maxC = Math.max(er, eg, eb)
      const minC = Math.min(er, eg, eb)
      const chroma = (maxC - minC) / 255
      const keep = smoothstep(0.06, 0.2, chroma)
      tr = tr * (1 - keep) + (er / 255) * keep
      tg = tg * (1 - keep) + (eg / 255) * keep
      tb = tb * (1 - keep) + (eb / 255) * keep
    }

    const rr = Math.min(255, Math.max(0, Math.round(tr * intensity * 255)))
    const rg = Math.min(255, Math.max(0, Math.round(tg * intensity * 255)))
    const rb = Math.min(255, Math.max(0, Math.round(tb * intensity * 255)))
    if ((rr | rg | rb) === 0) continue

    outRgba[i] = rr
    outRgba[i + 1] = rg
    outRgba[i + 2] = rb
    // Preserve Trackmania discrete alpha trigger code (or remap body pattern to brake code 3).
    outRgba[i + 3] = outAlpha
  }

  return encodeEmissiveDxt5DdsWithMips(outRgba, size, true)
}

function buildGlassEmissiveDds(
  emissiveRgba: Uint8Array,
  size: number,
  emissiveMode: GlassEmissiveMode,
  config: SkinStudioConfig
): Uint8Array {
  const pixelCount = size * size
  const outRgba = new Uint8Array(pixelCount * 4)
  const [c1r, c1g, c1b] = parseHexToSrgb01(config.colors[0])
  const [c2r, c2g, c2b] = parseHexToSrgb01(config.colors[1])
  const isSolid = config.mode === 'solid'
  const glowScale = Math.max(0, Math.min(2, config.glowIntensity))

  for (let y = 0; y < size; y++) {
    const rowOff = y * size
    for (let x = 0; x < size; x++) {
      const p = rowOff + x
      const i = p << 2
      const er = emissiveRgba[i]
      const eg = emissiveRgba[i + 1]
      const eb = emissiveRgba[i + 2]
      const ea = emissiveRgba[i + 3]

      if (ea === 0 || (er === 0 && eg === 0 && eb === 0)) continue

      if (emissiveMode === 'none') {
        outRgba[i] = er
        outRgba[i + 1] = eg
        outRgba[i + 2] = eb
        outRgba[i + 3] = ea
        continue
      }

      if (glowScale <= 0.001) continue

      const u = x / (size - 1)
      const luma01 = (er * 54 + eg * 183 + eb * 19) / (255 * 256)

      if (emissiveMode === 'authored') {
        const rr = Math.min(255, Math.round(er * glowScale))
        const rg = Math.min(255, Math.round(eg * glowScale))
        const rb = Math.min(255, Math.round(eb * glowScale))
        if ((rr | rg | rb) === 0) continue
        outRgba[i] = rr
        outRgba[i + 1] = rg
        outRgba[i + 2] = rb
        outRgba[i + 3] = ea
        continue
      }

      if (emissiveMode === 'gear-hud-6seg') {
        const distC = Math.abs(u - 0.5)
        let segIdx = 6
        if (distC >= 0.398) segIdx = 1
        else if (distC >= 0.346) segIdx = 2
        else if (distC >= 0.291) segIdx = 3
        else if (distC >= 0.239) segIdx = 4
        else if (distC >= 0.181) segIdx = 5

        const segT = (segIdx - 1) / 5
        let hr = isSolid ? c1r : c1r + (c2r - c1r) * segT
        let hg = isSolid ? c1g : c1g + (c2g - c1g) * segT
        let hb = isSolid ? c1b : c1b + (c2b - c1b) * segT
        if (segIdx === 6) {
          hr = hr * 0.28 + 1.0 * 0.72
          hg = hg * 0.28 + 0.38 * 0.72
          hb = hb * 0.28 + 0.3 * 0.72
        }
        const scale = Math.max(glowScale, 0.25)
        const rr = Math.min(255, Math.round(hr * luma01 * scale * 255))
        const rg = Math.min(255, Math.round(hg * luma01 * scale * 255))
        const rb = Math.min(255, Math.round(hb * luma01 * scale * 255))
        if ((rr | rg | rb) === 0) continue
        outRgba[i] = rr
        outRgba[i + 1] = rg
        outRgba[i + 2] = rb
        outRgba[i + 3] = ea
        continue
      }

      const t = isSolid ? 0 : u
      const tr = (c1r + (c2r - c1r) * t) * luma01 * glowScale
      const tg = (c1g + (c2g - c1g) * t) * luma01 * glowScale
      const tb = (c1b + (c2b - c1b) * t) * luma01 * glowScale
      const rr = Math.min(255, Math.round(tr * 255))
      const rg = Math.min(255, Math.round(tg * 255))
      const rb = Math.min(255, Math.round(tb * 255))
      if ((rr | rg | rb) === 0) continue
      outRgba[i] = rr
      outRgba[i + 1] = rg
      outRgba[i + 2] = rb
      outRgba[i + 3] = ea
    }
  }

  return encodeEmissiveDxt5DdsWithMips(outRgba, size, true)
}

async function compilePbrPartDdsFiles(
  prefix: 'Skin' | 'Details' | 'Wheels',
  part: SkinPbrPartManifest,
  skin: SkinManifest,
  config: SkinStudioConfig,
  reader: RawTextureReader,
  spatialGrid: UvSpatialGrid | null,
  onProgress?: (label: string) => void
): Promise<ZipBuildInput[]> {
  const use4k = Boolean(skin.has4kExportTextures && (prefix === 'Skin' || prefix === 'Details'))
  const size = use4k ? 4096 : 2048
  const coatAoSize = 2048
  const coatAoShift = size === 4096 ? 1 : 0
  const pixelCount = size * size
  const coatAoPixelCount = coatAoSize * coatAoSize
  const entries: ZipBuildInput[] = []

  onProgress?.(`Encoding ${prefix} base…`)
  await yieldToUi()

  const resolveUrl = (u?: string) => (u ? resolve4kExportTextureUrl(u, use4k) : undefined)

  const [baseRgba, pbrRgba, pbrMaskRgba, colorMaskRgba, coatAoRgba] = await Promise.all([
    reader.readTextureRgba(resolveUrl(part.baseUrl)!, size),
    part.pbrUrl ? reader.readTextureRgba(resolveUrl(part.pbrUrl)!, size) : Promise.resolve(null),
    part.pbrMaskUrl
      ? reader.readTextureRgba(resolveUrl(part.pbrMaskUrl)!, size)
      : Promise.resolve(null),
    part.colorMaskUrl
      ? reader.readTextureRgba(resolveUrl(part.colorMaskUrl)!, size)
      : Promise.resolve(null),
    part.coatAoUrl ? reader.readTextureRgba(part.coatAoUrl, coatAoSize) : Promise.resolve(null),
  ])

  const lettering = prefix === 'Details' && config.driverName && supportsDriverName(skin)
    ? nameMask(config.driverName) : null
  if (lettering) {
    stampName(baseRgba, size, lettering, 'base')
    if (colorMaskRgba) stampName(colorMaskRgba, size, lettering, 'paint')
  }

  const defaultR = Math.round(Math.max(0, Math.min(1, part.defaultRoughness ?? 0.42)) * 255)
  const defaultM = Math.round(Math.max(0, Math.min(1, part.defaultMetalness ?? 0.08)) * 255)

  const roughness = new Uint8Array(pixelCount)
  const metalness = new Uint8Array(pixelCount)
  const paintMask = new Float32Array(pixelCount)
  const secondaryMask = new Float32Array(pixelCount)
  const coatR = new Uint8Array(coatAoPixelCount)
  const ao = new Uint8Array(coatAoPixelCount)
  const preserveMask = new Float32Array(coatAoPixelCount)

  const skinAllowsSecondary = Boolean(skin.studio.secondaryZone)
  const partPaintable = part.paintable
  const partSecondaryPaintable = part.secondaryPaintable && skinAllowsSecondary
  const hasDedicatedColorMask = Boolean(colorMaskRgba)
  const colorMaskHasSec = Boolean(colorMaskRgba && part.colorMaskHasSecondary)

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    if (pbrRgba) {
      roughness[p] = pbrRgba[i]
      metalness[p] = pbrRgba[i + 1]
    } else if (pbrMaskRgba) {
      roughness[p] = pbrMaskRgba[i]
      metalness[p] = pbrMaskRgba[i + 1]
    } else {
      roughness[p] = defaultR
      metalness[p] = defaultM
    }

    if (partPaintable) {
      if (hasDedicatedColorMask && colorMaskRgba) {
        paintMask[p] = colorMaskRgba[i] / 255
      } else if (pbrMaskRgba) {
        paintMask[p] = pbrMaskRgba[i + 2] / 255
      } else {
        paintMask[p] = prefix === 'Skin' ? 1 : 0
      }
    }

    if (partSecondaryPaintable) {
      if (colorMaskHasSec && colorMaskRgba) {
        secondaryMask[p] = colorMaskRgba[i + 1] / 255
      } else if (pbrMaskRgba) {
        secondaryMask[p] = pbrMaskRgba[i + 3] / 255
      }
    }
  }

  for (let p = 0, i = 0; p < coatAoPixelCount; p++, i += 4) {
    if (coatAoRgba) {
      coatR[p] = coatAoRgba[i]
      ao[p] = coatAoRgba[i + 1]
      preserveMask[p] = coatAoRgba[i + 2] / 255
    } else {
      coatR[p] = 38
      ao[p] = 255
      preserveMask[p] = 0
    }
  }

  let projInt = 0
  if (config.projection === 'hybrid') {
    projInt = skin.studio.supportsArtistProjection ? 1 : 2
  } else if (config.projection === 'spatial3d' || !skin.studio.supportsArtistProjection) {
    projInt = 2
  }
  const angleRad = (config.angle * Math.PI) / 180

  const { artistT, finalT } = computeGradientTArray(
    baseRgba,
    paintMask,
    size,
    skin.studio.valueRamp,
    projInt,
    angleRad,
    spatialGrid
  )

  const [c1r, c1g, c1b] = parseHexToSrgb01(config.colors[0])
  const [c2r, c2g, c2b] = parseHexToSrgb01(config.colors[1])
  const [secR, secG, secB] = parseHexToSrgb01(config.secondaryColor)
  const secLinR = Math.pow(secR, 2.2)
  const secLinG = Math.pow(secG, 2.2)
  const secLinB = Math.pow(secB, 2.2)

  const isSolid = config.mode === 'solid'
  const secMode = !skinAllowsSecondary
    ? 0
    : config.secondaryMode === 'carbon'
      ? 1
      : config.secondaryMode === 'custom'
        ? 2
        : 0
  const finishMode = !part.finishApplies
    ? 0
    : config.finish === 'pearlescent'
      ? 1
      : config.finish === 'satin'
        ? 2
        : 0
  const metalScale = part.paintMetalnessScale ?? 0.52
  const topoBody = skin.id === 'ltw-topo' && prefix === 'Skin'
  const contours = topoBody && part.emissiveUrl
    ? await reader.readIlluminationRgba(resolveUrl(part.emissiveUrl)!, size)
    : null

  const outBaseRgba = new Uint8Array(pixelCount * 4)

  for (let y = 0; y < size; y++) {
    const vUv = y / size
    const sinV = Math.sin(vUv * 1100)
    const rowOff = y * size
    const coatRowOff = (y >> coatAoShift) * coatAoSize

    for (let x = 0; x < size; x++) {
      const p = rowOff + x
      const coatP = coatRowOff + (x >> coatAoShift)
      const i = p << 2

      const origR = baseRgba[i]
      const origG = baseRgba[i + 1]
      const origB = baseRgba[i + 2]

      const gMask = paintMask[p]
      const sMask = secondaryMask[p]
      const pMask = preserveMask[coatP]

      if (gMask <= 0.001 && sMask <= 0.001) {
        outBaseRgba[i] = origR
        outBaseRgba[i + 1] = origG
        outBaseRgba[i + 2] = origB
        outBaseRgba[i + 3] = 255
      } else {
        const baseLinR = SRGB_TO_LIN[origR]
        const baseLinG = SRGB_TO_LIN[origG]
        const baseLinB = SRGB_TO_LIN[origB]

        const aT = artistT[p]
        const t = finalT[p]

        let paintLinR: number
        let paintLinG: number
        let paintLinB: number

        if (isSolid) {
          const shade = 0.52 + (1.08 - 0.52) * aT
          paintLinR = Math.pow(c1r, 2.2) * shade
          paintLinG = Math.pow(c1g, 2.2) * shade
          paintLinB = Math.pow(c1b, 2.2) * shade
        } else {
          const shade = 0.68 + (1.06 - 0.68) * aT
          const gr = c1r + (c2r - c1r) * t
          const gg = c1g + (c2g - c1g) * t
          const gb = c1b + (c2b - c1b) * t
          paintLinR = Math.pow(Math.max(0, gr), 2.2) * shade
          paintLinG = Math.pow(Math.max(0, gg), 2.2) * shade
          paintLinB = Math.pow(Math.max(0, gb), 2.2) * shade
        }

        let secOutLinR = baseLinR
        let secOutLinG = baseLinG
        let secOutLinB = baseLinB

        if (secMode === 1 && sMask > 0) {
          const uUv = x / size
          const weave = Math.sin(uUv * 1100) * sinV
          const factor = (1 + weave * 0.16) * (0.65 + 0.5 * aT)
          secOutLinR = 0.021 * factor
          secOutLinG = 0.023 * factor
          secOutLinB = 0.026 * factor
        } else if (secMode === 2 && sMask > 0) {
          const factor = 0.35 + 0.75 * aT
          secOutLinR = secLinR * factor
          secOutLinG = secLinG * factor
          secOutLinB = secLinB * factor
        }

        // Prevent white anti-aliased contour spikes from leaking through armor overlap as 1px halos.
        let effGMask = gMask
        let effSMask = sMask
        if (colorMaskHasSec && gMask > 0.05 && sMask > 0) {
          effGMask = gMask + (1 - gMask) * aT
          effSMask = sMask * (1 - aT)
          if (secMode === 0) {
            const armorCap = 0.24
            secOutLinR = Math.min(baseLinR, armorCap)
            secOutLinG = Math.min(baseLinG, armorCap)
            secOutLinB = Math.min(baseLinB, armorCap)
          }
        }

        // The Topo mask ends abruptly at v=0.78. Continue the fade inside the tapered
        // nose stripe only, retaining the existing edge treatment on painted lines.
        if (topoBody && secMode === 0 && isSolid && sMask > 0) {
          // Keep the artist's armor fade outside the high-coverage contour edges.
          const edge = smoothstep(0.45, 0.75, gMask)
          effGMask = gMask + (effGMask - gMask) * edge
          effSMask *= edge
        } else if (topoBody && secMode === 0 && vUv > 0.60 && sMask > 0) {
          const inset = 0.232 - 0.195 * vUv - Math.abs(x / size - 0.5)
          const nose = smoothstep(-0.003, 0.003, inset) * smoothstep(0.60, 0.71, vUv)
          const blend = nose * (1 - smoothstep(0.05, 0.6, gMask))
          const fade = Math.max(gMask, 1 - smoothstep(0.57, 0.98, vUv))
          effGMask += (fade - effGMask) * blend
          effSMask *= 1 - blend
        }

        let finLinR = baseLinR + (secOutLinR - baseLinR) * effSMask
        let finLinG = baseLinG + (secOutLinG - baseLinG) * effSMask
        let finLinB = baseLinB + (secOutLinB - baseLinB) * effSMask

        finLinR = finLinR + (paintLinR - finLinR) * effGMask
        finLinG = finLinG + (paintLinG - finLinG) * effGMask
        finLinB = finLinB + (paintLinB - finLinB) * effGMask

        if (contours && contours[i + 3] <= 110) {
          const ink = TOPO_CONTOUR_WHITE * gMask * (contours[i] / 255)
          finLinR += (1 - finLinR) * ink
          finLinG += (1 - finLinG) * ink
          finLinB += (1 - finLinB) * ink
        }

        if (pMask > 0) {
          finLinR = finLinR + (baseLinR - finLinR) * pMask
          finLinG = finLinG + (baseLinG - finLinG) * pMask
          finLinB = finLinB + (baseLinB - finLinB) * pMask
        }

        outBaseRgba[i] = linearToSrgbByte(finLinR)
        outBaseRgba[i + 1] = linearToSrgbByte(finLinG)
        outBaseRgba[i + 2] = linearToSrgbByte(finLinB)
        outBaseRgba[i + 3] = 255
      }

      // Adjust PBR roughness/metalness/clearcoat to match viewport finish & secondary modes
      let rVal = roughness[p] / 255
      let mVal = metalness[p] / 255

      if (secMode === 1 && sMask > 0) {
        const uUv = x / size
        const weave = Math.sin(uUv * 1100) * sinV
        rVal = rVal + (0.34 + weave * 0.05 - rVal) * sMask
        mVal = mVal + (0.28 - mVal) * sMask
      }

      if (gMask > 0 && finishMode !== 0) {
        mVal = mVal * (1 - gMask) + mVal * metalScale * gMask
        const isEvenTexel = ((x | y) & coatAoShift) === 0
        if (finishMode === 1) {
          rVal = rVal * (1 - gMask) + rVal * 0.62 * gMask
          if (isEvenTexel) {
            coatR[coatP] = Math.round(coatR[coatP] * (1 - gMask) + coatR[coatP] * 0.4 * gMask)
          }
        } else if (finishMode === 2) {
          const satinR = Math.max(0.28, Math.min(0.66, rVal * 1.6 + 0.2))
          rVal = rVal * (1 - gMask) + satinR * gMask
          if (isEvenTexel) {
            coatR[coatP] = Math.round(coatR[coatP] * (1 - gMask) + 215 * gMask)
          }
        }
      }

      roughness[p] = Math.min(255, Math.max(0, Math.round(rVal * 255)))
      metalness[p] = Math.min(255, Math.max(0, Math.round(mVal * 255)))
    }
  }

  entries.push({
    name: `${prefix}_B.dds`,
    data: encodeDxt1DdsWithMips(outBaseRgba, size, true),
  })

  onProgress?.(`Encoding ${prefix} PBR…`)
  await yieldToUi()

  // Cap *_R.dds at 2K so full-mipmapped exports stay under Trackmania's upload size limit (~23 MB vs ~33 MB).
  const pbrSize = 2048
  const pbrRoughness = size === 4096 ? downsampleChannel2x(roughness, 4096) : roughness
  const pbrMetalness = size === 4096 ? downsampleChannel2x(metalness, 4096) : metalness
  entries.push({
    name: `${prefix}_R.dds`,
    data: encodeBc5DdsWithMips(pbrRoughness, pbrMetalness, pbrSize, true),
  })

  if (coatAoRgba || prefix === 'Skin' || prefix === 'Details' || prefix === 'Wheels') {
    entries.push({
      name: `${prefix}_CoatR.dds`,
      data: encodeBc4DdsWithMips(coatR, coatAoSize, true),
    })
    entries.push({
      name: `${prefix}_AO.dds`,
      data: encodeBc4DdsWithMips(ao, coatAoSize, true),
    })
  }

  if (part.emissiveUrl) {
    onProgress?.(`Encoding ${prefix} glow…`)
    await yieldToUi()
    const emissiveRgba = contours ?? await reader.readIlluminationRgba(resolveUrl(part.emissiveUrl)!, size)
    if (lettering && skin.tier === 'standard') stampName(emissiveRgba, size, lettering, 'glow')
    const trigger = resolvePartEmissiveTrigger(skin.id, prefix, part)
    if (topoBody && trigger === 'brake') alignTopoWingTrigger(emissiveRgba, size)
    entries.push({
      name: `${prefix}_I.dds`,
      data: buildPartEmissiveDds(
        emissiveRgba,
        size,
        part.emissiveMode,
        config,
        finalT,
        paintMask,
        hasDedicatedColorMask,
        !part.paintable,
        trigger
      ),
    })
  }

  if (part.normalUrl) {
    onProgress?.(`Encoding ${prefix} normals…`)
    await yieldToUi()
    const normRgba = await reader.readTextureRgba(resolveUrl(part.normalUrl)!, size)
    const normX = new Uint8Array(pixelCount)
    const normY = new Uint8Array(pixelCount)
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      normX[p] = normRgba[i]
      normY[p] = normRgba[i + 1]
    }
    entries.push({
      name: `${prefix}_N.dds`,
      data: encodeNormalBc5DdsWithMips(normX, normY, size, true),
    })
  }

  if (prefix === 'Wheels' && part.dirtMaskUrl) {
    let dirtR: Uint8Array | null = null
    try {
      const dirtRgba = await reader.readTextureRgba(part.dirtMaskUrl, size)
      dirtR = new Uint8Array(pixelCount)
      for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
        dirtR[p] = dirtRgba[i]
      }
    } catch {
      dirtR = null
    }
    if (dirtR) {
      entries.push({
        name: 'Wheels_DirtMask.dds',
        data: encodeBc4DdsWithMips(dirtR, size, true),
      })
    }
  }

  return entries
}

async function compileGlassPartDdsFiles(
  glass: SkinGlassPartManifest,
  config: SkinStudioConfig,
  reader: RawTextureReader,
  onProgress?: (label: string) => void
): Promise<ZipBuildInput[]> {
  const size = 2048
  const entries: ZipBuildInput[] = []

  if (glass.baseUrl) {
    onProgress?.('Encoding Glass decal…')
    await yieldToUi()
    const baseRgba = await reader.readTextureRgba(glass.baseUrl, size)
    let hasTransparency = false
    for (let p = 3; p < baseRgba.length; p += 4) {
      if (baseRgba[p] < 255) {
        hasTransparency = true
        break
      }
    }
    entries.push({
      name: 'Glass_B.dds',
      data: hasTransparency
        ? encodeDxt5DdsWithMips(baseRgba, size, true)
        : encodeDxt1DdsWithMips(baseRgba, size, true),
    })
  }

  if (glass.emissiveUrl) {
    onProgress?.('Encoding Glass glow…')
    await yieldToUi()
    const emRgba = await reader.readIlluminationRgba(glass.emissiveUrl, size)
    entries.push({
      name: 'Glass_I.dds',
      data: buildGlassEmissiveDds(emRgba, size, glass.emissiveMode, config),
    })
  }

  return entries
}

function buildTgaFromRgba(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const pixelBytes = width * height * 4
  const footerText = 'TRUEVISION-XFILE.\0'
  const out = new Uint8Array(18 + pixelBytes + 26)
  // 18-byte TGA header (uncompressed 32-bit BGRA, bottom-to-top origin, 8 alpha bits)
  out[2] = 2
  out[12] = width & 0xff
  out[13] = (width >>> 8) & 0xff
  out[14] = height & 0xff
  out[15] = (height >>> 8) & 0xff
  out[16] = 32
  out[17] = 8

  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y
    const srcRow = srcY * width * 4
    const dstRow = 18 + y * width * 4
    for (let x = 0; x < width; x++) {
      const s = srcRow + (x << 2)
      const d = dstRow + (x << 2)
      out[d] = rgba[s + 2]
      out[d + 1] = rgba[s + 1]
      out[d + 2] = rgba[s]
      out[d + 3] = rgba[s + 3]
    }
  }

  const footerOff = 18 + pixelBytes + 8
  for (let i = 0; i < footerText.length; i++) {
    out[footerOff + i] = footerText.charCodeAt(i)
  }
  return out
}

/**
 * Generates a Trackmania 2020 `CarSport` `.zip` archive in-browser with mipmapped `.dds` textures
 * (`DXT1`, `DXT5`, `BC4U`, `BC5U`), `Icon.tga` / `Icon.dds`, `horn.wav`, and `optimizer_version.txt`, and triggers a file download.
 */
export async function exportTrackmaniaSkinZip(
  skin: SkinManifest,
  config: SkinStudioConfig,
  onProgress?: (step: string) => void
): Promise<string> {
  const error = supportsDriverName(skin) && nameError(config.driverName ?? '')
  if (error) throw new Error(error)
  const reader = new RawTextureReader()
  try {
    onProgress?.('Preparing 3D UV map…')
    const spatialMaps =
      skin.tier === 'standard' ? null : await getCarUvSpatialMaps(skin.modelUrl)

    const zipFiles: ZipBuildInput[] = []

    const skinEntries = await compilePbrPartDdsFiles(
      'Skin',
      skin.parts.skin,
      skin,
      config,
      reader,
      spatialMaps?.skin ?? null,
      onProgress
    )
    zipFiles.push(...skinEntries)

    if (skin.parts.details) {
      const detailsEntries = await compilePbrPartDdsFiles(
        'Details',
        skin.parts.details,
        skin,
        config,
        reader,
        spatialMaps?.details ?? null,
        onProgress
      )
      zipFiles.push(...detailsEntries)
    }

    if (skin.parts.wheels) {
      const wheelsEntries = await compilePbrPartDdsFiles(
        'Wheels',
        skin.parts.wheels,
        skin,
        config,
        reader,
        null,
        onProgress
      )
      zipFiles.push(...wheelsEntries)
    }

    if (skin.parts.glass) {
      const glassEntries = await compileGlassPartDdsFiles(
        skin.parts.glass,
        config,
        reader,
        onProgress
      )
      zipFiles.push(...glassEntries)
    }

    onProgress?.('Packing archive…')
    await yieldToUi()

    let iconAdded = false
    if (skin.iconTgaWebpUrl) {
      try {
        const iconRgba = await reader.readTextureRgba(skin.iconTgaWebpUrl, 500)
        zipFiles.push({
          name: 'Icon.tga',
          data: buildTgaFromRgba(iconRgba, 500, 500),
        })
        iconAdded = true
      } catch {
        iconAdded = false
      }
    }

    if (!iconAdded) {
      zipFiles.push({
        name: 'Icon.dds',
        data: buildIconDds(config),
      })
    }

    if (skin.hornUrl) {
      try {
        const hornRes = await fetch(skin.hornUrl, { credentials: 'same-origin' })
        if (hornRes.ok) {
          const hornBuf = await hornRes.arrayBuffer()
          zipFiles.push({
            name: 'horn.wav',
            data: new Uint8Array(hornBuf),
          })
        }
      } catch {
        // Proceed without horn.wav if offline
      }
    }

    zipFiles.push({
      name: 'optimizer_version.txt',
      data: new TextEncoder().encode(OPTIMIZER_VERSION_TEXT),
    })

    const zipBytes = await buildZipArchive(zipFiles)

    let fileName: string
    if (skin.downloadFileName) {
      fileName = skin.downloadFileName
    } else {
      const cleanSlug = skin.id.replace(/^local-/, '').replace(/[^a-z0-9-_]+/gi, '-')
      const c1 = config.colors[0].replace('#', '').toUpperCase()
      const c2 = config.colors[1].replace('#', '').toUpperCase()
      const colorSuffix = config.mode === 'solid' ? c1 : `${c1}-${c2}`
      fileName = `${cleanSlug}_${colorSuffix}.zip`
    }

    const copy = new Uint8Array(zipBytes.byteLength)
    copy.set(zipBytes)
    const blob = new Blob([copy], { type: 'application/zip' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10000)

    return fileName
  } finally {
    reader.dispose()
  }
}

