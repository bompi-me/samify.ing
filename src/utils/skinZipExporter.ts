import { linearToSrgbByte, SRGB_TO_LIN } from './mipmaps'
import {
  downsampleChannel2x,
  encodeDxt1DdsWithMips,
  encodeDxt5DdsWithMips,
  encodeEmissiveDxt5DdsWithMips,
  encodeBc4DdsWithMips,
  encodeBc5DdsWithMips,
  encodeNormalBc5DdsWithMips,
  alignTopoWingTrigger,
} from './dds'
import { nameError, nameMask, onNamePlate, stampName, supportsDriverName } from './driverName'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import {
  ALWAYS_ON_TRIGGER_ALPHA,
  BRAKE_CONTOUR_GAIN,
  BRAKE_TRIGGER_ALPHA,
  STADIUM_CAR_MODEL_URL,
  TOPO_CONTOUR_WHITE,
  TOPO_GLOW_SOFTENING,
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

const OPTIMIZER_VERSION_TEXT =
  'exe: date=2024-02-26_10_00 git=126849-3443b5a56e0 GameVersion=3.3.0\n'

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
      const t = Math.max(0, Math.min(1, (nx * dirX + ny * dirY) * 0.5 + 0.5 - (config.gradientOffset ?? 0) / 100))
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
  offset: number,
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
    const rawT = linearToSrgbByte(linLum) / 255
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
        finalT[p] = Math.max(0, Math.min(1, aT - offset))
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
        const spT = Math.max(0, Math.min(1, (spX * dirX + spY * dirY) * 0.5 + 0.5 - offset))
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
  emissiveTrigger: PartEmissiveTrigger = 'authored',
  topoName = false,
  topoBody = false
): Uint8Array {
  const pixelCount = size * size
  const outRgba = new Uint8Array(pixelCount * 4)
  const [c1r, c1g, c1b] = parseHexToSrgb01(config.colors[0])
  const [c2r, c2g, c2b] = parseHexToSrgb01(config.colors[1])
  const isSolid = config.mode === 'solid'
  const glowScale = Math.max(0, Math.min(2, config.glowIntensity))
  const alwaysOn = (topoBody && config.patternAlwaysOn) || (topoName && config.nameplateAlwaysOn)
  const contourAlpha = alwaysOn ? ALWAYS_ON_TRIGGER_ALPHA : BRAKE_TRIGGER_ALPHA
  const contourGain = alwaysOn ? 1 : BRAKE_CONTOUR_GAIN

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
    const contour = (emissiveTrigger === 'brake' && ea <= 110) ||
      (topoName && onNamePlate(p % size, Math.floor(p / size), size))
    const outAlpha = contour ? contourAlpha : ea
    const intensity = contour ? glowScale * contourGain : glowScale

    if (emissiveMode === 'authored') {
      outRgba[i] = Math.min(255, Math.max(0, Math.round(er * intensity)))
      outRgba[i + 1] = Math.min(255, Math.max(0, Math.round(eg * intensity)))
      outRgba[i + 2] = Math.min(255, Math.max(0, Math.round(eb * intensity)))
      outRgba[i + 3] = outAlpha
      continue
    }

    const luma01 = (er * 54 + eg * 183 + eb * 19) / (255 * 256)
    const t = isSolid ? 0 : Math.max(0, Math.min(1, finalT[p] * 0.85 + 0.15))
    let tr = c1r + (c2r - c1r) * t
    let tg = c1g + (c2g - c1g) * t
    let tb = c1b + (c2b - c1b) * t
    if (contour && (topoBody || topoName)) {
      const peak = Math.max(tr, tg, tb)
      const soften = TOPO_GLOW_SOFTENING * smoothstep(0.1, 0.75, peak - Math.min(tr, tg, tb))
      tr += (peak - tr) * soften
      tg += (peak - tg) * soften
      tb += (peak - tb) * soften
    }
    const white = contour ? 0 : 0.16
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
  const topoName = !!lettering && skin.id === 'ltw-topo'
  if (lettering) {
    stampName(baseRgba, size, lettering, 'base', topoName)
    if (colorMaskRgba) stampName(colorMaskRgba, size, lettering, 'paint', topoName)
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
    (config.gradientOffset ?? 0) / 100,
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

        const contour = contours && contours[i + 3] <= 110 ? contours[i] / 255
          : topoName && onNamePlate(x, y, size) ? gMask : 0
        if (contour > 0) {
          const ink = TOPO_CONTOUR_WHITE * gMask * contour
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
    if (lettering) stampName(emissiveRgba, size, lettering, 'glow', topoName)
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
        trigger,
        topoName,
        topoBody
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
}
