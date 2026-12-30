import decodeWebp, { init as initWebpDecode } from '@jsquash/webp/decode'
import encodeWebp, { init as initWebpEncode } from '@jsquash/webp/encode'

export interface RawRgbaImage {
  width: number
  height: number
  data: Uint8Array
}

export interface WebpEncodeOptions {
  lossless: boolean
  quality?: number
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const ADAM7_X0 = [0, 4, 0, 2, 0, 1, 0]
const ADAM7_Y0 = [0, 0, 4, 0, 2, 0, 1]
const ADAM7_DX = [8, 8, 4, 4, 2, 2, 1]
const ADAM7_DY = [8, 8, 8, 4, 4, 2, 2]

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
    table[i] = Math.min(255, Math.max(0, Math.round(Math.pow(i / 4096, 1 / 2.2) * 255)))
  }
  return table
})()

function linearToSrgbByte(lin: number): number {
  if (lin <= 0) return 0
  if (lin >= 1) return 255
  return LIN_TO_SRGB_BYTE[(lin * 4096 + 0.5) | 0]
}

/** Allows non-browser runtimes (e.g. Node tests) to supply a precompiled WebAssembly.Module. */
export async function initWebpDecodeModule(wasmModule: WebAssembly.Module): Promise<void> {
  await (initWebpDecode as unknown as (module: WebAssembly.Module) => Promise<void>)(wasmModule)
}

/** Allows non-browser runtimes (e.g. Node tests) to supply a precompiled WebAssembly.Module. */
export async function initWebpEncodeModule(wasmModule: WebAssembly.Module): Promise<void> {
  await (initWebpEncode as unknown as (module: WebAssembly.Module) => Promise<void>)(wasmModule)
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function collectDecompressedBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.byteLength > 0) {
        total += value.byteLength
        chunks.push(value)
      }
    }
  } finally {
    reader.releaseLock()
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function unfilterScanline(
  filterType: number,
  row: Uint8Array,
  prevRow: Uint8Array,
  rowBytes: number,
  bpp: number
): void {
  switch (filterType) {
    case 0:
      return
    case 1:
      for (let i = bpp; i < rowBytes; i++) {
        row[i] = (row[i] + row[i - bpp]) & 0xff
      }
      return
    case 2:
      for (let i = 0; i < rowBytes; i++) {
        row[i] = (row[i] + prevRow[i]) & 0xff
      }
      return
    case 3:
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? row[i - bpp] : 0
        row[i] = (row[i] + ((left + prevRow[i]) >> 1)) & 0xff
      }
      return
    case 4:
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? row[i - bpp] : 0
        const up = prevRow[i]
        const upLeft = i >= bpp ? prevRow[i - bpp] : 0
        row[i] = (row[i] + paethPredictor(left, up, upLeft)) & 0xff
      }
      return
    default:
      throw new Error(`Unsupported PNG scanline filter type ${filterType}.`)
  }
}

function sample16To8(v16: number): number {
  return (v16 * 255 + 32895) >>> 16
}

function decodePngPassRows(
  src: Uint8Array,
  srcOffset: number,
  passW: number,
  passH: number,
  bitDepth: number,
  colorType: number,
  channels: number,
  plte: Uint8Array | null,
  trns: Uint8Array | null,
  out: Uint8Array,
  outWidth: number,
  x0: number,
  y0: number,
  dx: number,
  dy: number
): number {
  const rowBytes = Math.ceil((passW * channels * bitDepth) / 8)
  const bpp = Math.max(1, (channels * bitDepth) >> 3)
  const row = new Uint8Array(rowBytes)
  const prevRow = new Uint8Array(rowBytes)

  const hasTrnsGray = colorType === 0 && trns !== null && trns.byteLength >= 2
  const trnsGrayVal = hasTrnsGray ? (trns[0] << 8) | trns[1] : -1
  const hasTrnsRgb = colorType === 2 && trns !== null && trns.byteLength >= 6
  const trnsR = hasTrnsRgb ? (trns[0] << 8) | trns[1] : -1
  const trnsG = hasTrnsRgb ? (trns[2] << 8) | trns[3] : -1
  const trnsB = hasTrnsRgb ? (trns[4] << 8) | trns[5] : -1
  const subByteScale = bitDepth < 8 ? (255 / ((1 << bitDepth) - 1)) | 0 : 1
  const subByteMask = (1 << bitDepth) - 1

  let ptr = srcOffset
  for (let py = 0; py < passH; py++) {
    if (ptr + 1 + rowBytes > src.byteLength) {
      throw new Error('Truncated PNG image data stream.')
    }
    const filterType = src[ptr++]
    row.set(src.subarray(ptr, ptr + rowBytes))
    ptr += rowBytes

    unfilterScanline(filterType, row, prevRow, rowBytes, bpp)

    const outY = y0 + py * dy
    const outRowOff = outY * outWidth

    for (let px = 0; px < passW; px++) {
      const outIdx = (outRowOff + x0 + px * dx) << 2

      if (colorType === 6) {
        if (bitDepth === 8) {
          const s = px << 2
          out[outIdx] = row[s]
          out[outIdx + 1] = row[s + 1]
          out[outIdx + 2] = row[s + 2]
          out[outIdx + 3] = row[s + 3]
        } else {
          const s = px << 3
          out[outIdx] = sample16To8((row[s] << 8) | row[s + 1])
          out[outIdx + 1] = sample16To8((row[s + 2] << 8) | row[s + 3])
          out[outIdx + 2] = sample16To8((row[s + 4] << 8) | row[s + 5])
          out[outIdx + 3] = sample16To8((row[s + 6] << 8) | row[s + 7])
        }
      } else if (colorType === 2) {
        if (bitDepth === 8) {
          const s = px * 3
          const r = row[s]
          const g = row[s + 1]
          const b = row[s + 2]
          out[outIdx] = r
          out[outIdx + 1] = g
          out[outIdx + 2] = b
          out[outIdx + 3] = hasTrnsRgb && r === trnsR && g === trnsG && b === trnsB ? 0 : 255
        } else {
          const s = px * 6
          const r16 = (row[s] << 8) | row[s + 1]
          const g16 = (row[s + 2] << 8) | row[s + 3]
          const b16 = (row[s + 4] << 8) | row[s + 5]
          out[outIdx] = sample16To8(r16)
          out[outIdx + 1] = sample16To8(g16)
          out[outIdx + 2] = sample16To8(b16)
          out[outIdx + 3] =
            hasTrnsRgb && r16 === trnsR && g16 === trnsG && b16 === trnsB ? 0 : 255
        }
      } else if (colorType === 4) {
        if (bitDepth === 8) {
          const s = px << 1
          const g = row[s]
          out[outIdx] = g
          out[outIdx + 1] = g
          out[outIdx + 2] = g
          out[outIdx + 3] = row[s + 1]
        } else {
          const s = px << 2
          const g = sample16To8((row[s] << 8) | row[s + 1])
          out[outIdx] = g
          out[outIdx + 1] = g
          out[outIdx + 2] = g
          out[outIdx + 3] = sample16To8((row[s + 2] << 8) | row[s + 3])
        }
      } else if (colorType === 0) {
        if (bitDepth === 16) {
          const s = px << 1
          const g16 = (row[s] << 8) | row[s + 1]
          const g = sample16To8(g16)
          out[outIdx] = g
          out[outIdx + 1] = g
          out[outIdx + 2] = g
          out[outIdx + 3] = hasTrnsGray && g16 === trnsGrayVal ? 0 : 255
        } else if (bitDepth === 8) {
          const g = row[px]
          out[outIdx] = g
          out[outIdx + 1] = g
          out[outIdx + 2] = g
          out[outIdx + 3] = hasTrnsGray && g === trnsGrayVal ? 0 : 255
        } else {
          const bitOffset = px * bitDepth
          const byteVal = row[bitOffset >> 3]
          const shift = 8 - bitDepth - (bitOffset & 7)
          const rawVal = (byteVal >>> shift) & subByteMask
          const g = rawVal * subByteScale
          out[outIdx] = g
          out[outIdx + 1] = g
          out[outIdx + 2] = g
          out[outIdx + 3] = hasTrnsGray && rawVal === trnsGrayVal ? 0 : 255
        }
      } else if (colorType === 3) {
        if (!plte) {
          throw new Error('Indexed PNG is missing PLTE palette chunk.')
        }
        let idx: number
        if (bitDepth === 8) {
          idx = row[px]
        } else {
          const bitOffset = px * bitDepth
          const byteVal = row[bitOffset >> 3]
          const shift = 8 - bitDepth - (bitOffset & 7)
          idx = (byteVal >>> shift) & subByteMask
        }
        const pOff = idx * 3
        if (pOff + 2 >= plte.byteLength) {
          throw new Error(`PNG palette index ${idx} out of range.`)
        }
        out[outIdx] = plte[pOff]
        out[outIdx + 1] = plte[pOff + 1]
        out[outIdx + 2] = plte[pOff + 2]
        out[outIdx + 3] = trns && idx < trns.byteLength ? trns[idx] : 255
      }
    }

    prevRow.set(row)
  }

  return ptr
}

function getPngChannels(colorType: number, bitDepth: number): number {
  switch (colorType) {
    case 0:
      if (bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16) {
        return 1
      }
      break
    case 2:
      if (bitDepth === 8 || bitDepth === 16) return 3
      break
    case 3:
      if (bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8) return 1
      break
    case 4:
      if (bitDepth === 8 || bitDepth === 16) return 2
      break
    case 6:
      if (bitDepth === 8 || bitDepth === 16) return 4
      break
  }
  throw new Error(`Unsupported PNG colorType=${colorType} bitDepth=${bitDepth}.`)
}

/**
 * Pure TypeScript PNG decoder using DecompressionStream('deflate') so decoding
 * is byte-identical across browsers, Workers, and Node without Canvas premultiplication.
 */
export async function decodePngRgba(bytes: Uint8Array): Promise<RawRgbaImage> {
  if (bytes.byteLength < 8) {
    throw new Error('PNG data is too short.')
  }
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) {
      throw new Error('Invalid PNG signature.')
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let hasIhdr = false
  let plte: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idatChunks: Uint8Array[] = []
  let idatTotal = 0

  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false)
    const type0 = bytes[offset + 4]
    const type1 = bytes[offset + 5]
    const type2 = bytes[offset + 6]
    const type3 = bytes[offset + 7]
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.byteLength) {
      throw new Error('Truncated PNG chunk.')
    }

    const type = String.fromCharCode(type0, type1, type2, type3)
    if (type === 'IHDR') {
      if (length !== 13) {
        throw new Error('Invalid PNG IHDR chunk length.')
      }
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      bitDepth = bytes[dataStart + 8]
      colorType = bytes[dataStart + 9]
      const compression = bytes[dataStart + 10]
      const filter = bytes[dataStart + 11]
      interlace = bytes[dataStart + 12]
      if (width < 1 || height < 1 || width > 16384 || height > 16384) {
        throw new Error(`Invalid PNG dimensions (${width}×${height}).`)
      }
      if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) {
        throw new Error('Unsupported PNG compression, filter, or interlace method.')
      }
      hasIhdr = true
    } else if (type === 'PLTE') {
      plte = bytes.subarray(dataStart, dataEnd)
    } else if (type === 'tRNS') {
      trns = bytes.subarray(dataStart, dataEnd)
    } else if (type === 'IDAT') {
      const chunk = bytes.subarray(dataStart, dataEnd)
      idatChunks.push(chunk)
      idatTotal += chunk.byteLength
    } else if (type === 'IEND') {
      break
    }

    offset = dataEnd + 4
  }

  if (!hasIhdr || idatTotal === 0) {
    throw new Error('PNG is missing required IHDR or IDAT chunks.')
  }

  const channels = getPngChannels(colorType, bitDepth)
  const idat = new Uint8Array(idatTotal)
  let idatOff = 0
  for (const chunk of idatChunks) {
    idat.set(chunk, idatOff)
    idatOff += chunk.byteLength
  }

  const inflated = await collectDecompressedBytes(
    new Blob([idat]).stream().pipeThrough(new DecompressionStream('deflate'))
  )

  const out = new Uint8Array(width * height * 4)
  if (interlace === 0) {
    decodePngPassRows(
      inflated,
      0,
      width,
      height,
      bitDepth,
      colorType,
      channels,
      plte,
      trns,
      out,
      width,
      0,
      0,
      1,
      1
    )
  } else {
    let ptr = 0
    for (let pass = 0; pass < 7; pass++) {
      const x0 = ADAM7_X0[pass]
      const y0 = ADAM7_Y0[pass]
      const dx = ADAM7_DX[pass]
      const dy = ADAM7_DY[pass]
      const passW = width > x0 ? Math.floor((width - x0 + dx - 1) / dx) : 0
      const passH = height > y0 ? Math.floor((height - y0 + dy - 1) / dy) : 0
      if (passW === 0 || passH === 0) continue
      ptr = decodePngPassRows(
        inflated,
        ptr,
        passW,
        passH,
        bitDepth,
        colorType,
        channels,
        plte,
        trns,
        out,
        width,
        x0,
        y0,
        dx,
        dy
      )
    }
  }

  return { width, height, data: out }
}

/** Decodes WebP via libwebp WASM so straight-alpha RGB is never premultiplied or perturbed. */
export async function decodeWebpRgba(bytes: Uint8Array): Promise<RawRgbaImage> {
  const imageData = await decodeWebp(toExactArrayBuffer(bytes))
  return {
    width: imageData.width,
    height: imageData.height,
    data: new Uint8Array(
      imageData.data.buffer,
      imageData.data.byteOffset,
      imageData.data.byteLength
    ).slice(),
  }
}

/** Encodes raw straight-alpha RGBA8 bytes to WebP via libwebp WASM. */
export async function encodeWebpRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  options: WebpEncodeOptions
): Promise<Uint8Array> {
  const pixelCopy = new Uint8ClampedArray(rgba.byteLength)
  pixelCopy.set(rgba)
  const imageDataLike = {
    data: pixelCopy,
    width,
    height,
    colorSpace: 'srgb' as const,
  } as ImageData

  const buffer = await encodeWebp(
    imageDataLike,
    options.lossless
      ? { lossless: 1, exact: 1, quality: 100 }
      : {
          lossless: 0,
          quality: Math.round((options.quality ?? 0.92) * 100),
          alpha_quality: 100,
        }
  )
  return new Uint8Array(buffer)
}

function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false
  }
  return true
}

function isWebpBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  )
}

export async function decodeImageRgba(bytes: Uint8Array): Promise<RawRgbaImage> {
  if (isPngBytes(bytes)) {
    return decodePngRgba(bytes)
  }
  if (isWebpBytes(bytes)) {
    return decodeWebpRgba(bytes)
  }
  throw new Error('Unsupported image format (expected PNG or WebP).')
}

function boxDownsampleRgba2x(src: Uint8Array, srcW: number, srcH: number): Uint8Array {
  const dstW = Math.max(1, srcW >> 1)
  const dstH = Math.max(1, srcH >> 1)
  const dst = new Uint8Array(dstW * dstH * 4)
  for (let y = 0; y < dstH; y++) {
    const sy0 = (y << 1) * srcW
    const sy1 = sy0 + srcW
    const dyOff = y * dstW
    for (let x = 0; x < dstW; x++) {
      const sx0 = x << 1
      const p00 = (sy0 + sx0) << 2
      const p10 = p00 + 4
      const p01 = (sy1 + sx0) << 2
      const p11 = p01 + 4
      const dIdx = (dyOff + x) << 2
      dst[dIdx] = (src[p00] + src[p10] + src[p01] + src[p11] + 2) >> 2
      dst[dIdx + 1] = (src[p00 + 1] + src[p10 + 1] + src[p01 + 1] + src[p11 + 1] + 2) >> 2
      dst[dIdx + 2] = (src[p00 + 2] + src[p10 + 2] + src[p01 + 2] + src[p11 + 2] + 2) >> 2
      dst[dIdx + 3] = (src[p00 + 3] + src[p10 + 3] + src[p01 + 3] + src[p11 + 3] + 2) >> 2
    }
  }
  return dst
}

/** Deterministic unpremultiplied resizer identical across all browser engines. */
export function resizeRgbaStandard(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  if (srcW === dstW && srcH === dstH) {
    return src
  }

  let cur = src
  let curW = srcW
  let curH = srcH

  while (
    curW > dstW &&
    curH > dstH &&
    (curW & 1) === 0 &&
    (curH & 1) === 0 &&
    (curW >> 1) >= dstW &&
    (curH >> 1) >= dstH
  ) {
    cur = boxDownsampleRgba2x(cur, curW, curH)
    curW >>= 1
    curH >>= 1
  }

  if (curW === dstW && curH === dstH) {
    return cur
  }

  const dst = new Uint8Array(dstW * dstH * 4)
  const scaleX = curW / dstW
  const scaleY = curH / dstH
  const maxX = curW - 1
  const maxY = curH - 1

  for (let dy = 0; dy < dstH; dy++) {
    const fy = Math.max(0, Math.min(maxY, (dy + 0.5) * scaleY - 0.5))
    const y0 = fy | 0
    const y1 = Math.min(maxY, y0 + 1)
    const ty = fy - y0
    const row0 = y0 * curW
    const row1 = y1 * curW
    const dstRow = dy * dstW

    for (let dx = 0; dx < dstW; dx++) {
      const fx = Math.max(0, Math.min(maxX, (dx + 0.5) * scaleX - 0.5))
      const x0 = fx | 0
      const x1 = Math.min(maxX, x0 + 1)
      const tx = fx - x0

      const w00 = (1 - tx) * (1 - ty)
      const w10 = tx * (1 - ty)
      const w01 = (1 - tx) * ty
      const w11 = tx * ty

      const i00 = (row0 + x0) << 2
      const i10 = (row0 + x1) << 2
      const i01 = (row1 + x0) << 2
      const i11 = (row1 + x1) << 2
      const dIdx = (dstRow + dx) << 2

      dst[dIdx] = Math.round(cur[i00] * w00 + cur[i10] * w10 + cur[i01] * w01 + cur[i11] * w11)
      dst[dIdx + 1] = Math.round(
        cur[i00 + 1] * w00 + cur[i10 + 1] * w10 + cur[i01 + 1] * w01 + cur[i11 + 1] * w11
      )
      dst[dIdx + 2] = Math.round(
        cur[i00 + 2] * w00 + cur[i10 + 2] * w10 + cur[i01 + 2] * w01 + cur[i11 + 2] * w11
      )
      dst[dIdx + 3] = Math.round(
        cur[i00 + 3] * w00 + cur[i10 + 3] * w10 + cur[i01 + 3] * w01 + cur[i11 + 3] * w11
      )
    }
  }

  return dst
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

function isCanonicalTriggerCode(a: number): boolean {
  return (
    a === 3 ||
    a === 64 ||
    (a >= 96 && a <= 99) ||
    a === 128 ||
    (a >= 157 && a <= 160) ||
    a === 192 ||
    a === 224 ||
    a === 255
  )
}

function slidingMax1d(
  src: Uint8Array,
  dst: Uint8Array,
  len: number,
  stride: number,
  baseOff: number,
  rad: number,
  dequeIdx: Int32Array
): void {
  let head = 0
  let tail = 0
  const primeEnd = rad < len - 1 ? rad : len - 1
  for (let i = 0; i <= primeEnd; i++) {
    const val = src[baseOff + i * stride]
    while (tail > head && src[baseOff + dequeIdx[tail - 1] * stride] <= val) {
      tail--
    }
    dequeIdx[tail++] = i
  }

  for (let i = 0; i < len; i++) {
    const winStart = i - rad
    if (dequeIdx[head] < winStart) {
      head++
    }
    dst[baseOff + i * stride] = src[baseOff + dequeIdx[head] * stride]

    const nextIdx = i + rad + 1
    if (nextIdx < len) {
      const val = src[baseOff + nextIdx * stride]
      while (tail > head && src[baseOff + dequeIdx[tail - 1] * stride] <= val) {
        tail--
      }
      dequeIdx[tail++] = nextIdx
    }
  }
}

/**
 * Converts anti-aliased or lossy-WebP-ringed straight-alpha fringes on Trackmania *_I maps into
 * coverage-attenuated RGB with discrete trigger alpha so pattern borders never activate brake lights.
 */
export function sanitizeIlluminationRgba(
  src: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const pixelCount = width * height
  const out = new Uint8Array(pixelCount * 4)
  const maxDim = Math.max(width, height)
  const rad = maxDim >= 4096 ? 12 : maxDim >= 1024 ? 6 : 2

  const activeA = new Uint8Array(pixelCount)
  const activeMaxC = new Uint8Array(pixelCount)
  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const ea = src[i + 3]
    const maxC = Math.max(src[i], src[i + 1], src[i + 2])
    if (ea > 0 && maxC > 0) {
      activeA[p] = ea
      activeMaxC[p] = maxC
    }
  }

  const horizMax = new Uint8Array(pixelCount)
  const localMaxArr = new Uint8Array(pixelCount)
  const localMaxCArr = new Uint8Array(pixelCount)
  const dequeIdx = new Int32Array(maxDim)

  for (let y = 0; y < height; y++) {
    slidingMax1d(activeA, horizMax, width, 1, y * width, rad, dequeIdx)
  }
  for (let x = 0; x < width; x++) {
    slidingMax1d(horizMax, localMaxArr, height, width, x, rad, dequeIdx)
  }
  for (let y = 0; y < height; y++) {
    slidingMax1d(activeMaxC, horizMax, width, 1, y * width, rad, dequeIdx)
  }
  for (let x = 0; x < width; x++) {
    slidingMax1d(horizMax, localMaxCArr, height, width, x, rad, dequeIdx)
  }

  for (let y = 0; y < height; y++) {
    const rowOff = y * width
    const yMin = y > 0 ? y - 1 : 0
    const yMax = y + 1 < height ? y + 1 : height - 1

    for (let x = 0; x < width; x++) {
      const p = rowOff + x
      const ea = activeA[p]
      if (ea === 0) continue

      const localMaxA = localMaxArr[p]
      if (localMaxA < 3) continue

      const i = p << 2
      const er = src[i]
      const eg = src[i + 1]
      const eb = src[i + 2]

      const isCanon = isCanonicalTriggerCode(ea)
      let samePlateauCount = 0
      if (isCanon) {
        const xMin = x > 0 ? x - 1 : 0
        const xMax = x + 1 < width ? x + 1 : width - 1
        for (let ny = yMin; ny <= yMax; ny++) {
          const nRowOff = ny * width
          for (let nx = xMin; nx <= xMax; nx++) {
            if (nx === x && ny === y) continue
            const na = activeA[nRowOff + nx]
            if (na === ea) {
              samePlateauCount++
            }
          }
        }
      }

      if (ea < localMaxA && !(isCanon && samePlateauCount >= 3)) {
        const cov = ea / localMaxA
        const maxC = Math.max(er, eg, eb)
        const localMaxC = Math.max(maxC, localMaxCArr[p])
        // Avoid double-attenuating pre-multiplied edge RGB already present in deployed WebP masters.
        const scale = maxC > 0 ? Math.min(1, (localMaxC * cov) / maxC) : 0
        const nr = Math.min(255, Math.round(er * scale))
        const ng = Math.min(255, Math.round(eg * scale))
        const nb = Math.min(255, Math.round(eb * scale))
        if ((nr | ng | nb) === 0) continue
        out[i] = nr
        out[i + 1] = ng
        out[i + 2] = nb
        out[i + 3] = localMaxA
      } else if (ea < 3) {
        const cov = ea / 3
        const maxC = Math.max(er, eg, eb)
        const localMaxC = Math.max(maxC, localMaxCArr[p])
        const scale = maxC > 0 ? Math.min(1, (localMaxC * cov) / maxC) : 0
        const nr = Math.min(255, Math.round(er * scale))
        const ng = Math.min(255, Math.round(eg * scale))
        const nb = Math.min(255, Math.round(eb * scale))
        if ((nr | ng | nb) === 0) continue
        out[i] = nr
        out[i + 1] = ng
        out[i + 2] = nb
        out[i + 3] = 3
      } else {
        out[i] = er
        out[i + 1] = eg
        out[i + 2] = eb
        out[i + 3] = ea
      }
    }
  }

  return out
}

export function sanitizeAndResizeIlluminationRgba(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  dstSize: number
): Uint8Array {
  let cur = sanitizeIlluminationRgba(src, srcW, srcH)
  let curW = srcW
  let curH = srcH

  if (curW === dstSize && curH === dstSize) {
    return cur
  }

  while (curW === curH && curW > dstSize && (curW & 1) === 0 && (curW >> 1) >= dstSize) {
    cur = downsampleEmissiveRgba2x(cur, curW)
    curW >>= 1
    curH >>= 1
  }

  if (curW === dstSize && curH === dstSize) {
    return cur
  }

  const dst = new Uint8Array(dstSize * dstSize * 4)
  const scaleX = curW / dstSize
  const scaleY = curH / dstSize
  const maxX = curW - 1
  const maxY = curH - 1

  for (let dy = 0; dy < dstSize; dy++) {
    const fy = Math.max(0, Math.min(maxY, (dy + 0.5) * scaleY - 0.5))
    const y0 = fy | 0
    const y1 = Math.min(maxY, y0 + 1)
    const ty = fy - y0
    const row0 = y0 * curW
    const row1 = y1 * curW
    const dstRow = dy * dstSize

    for (let dx = 0; dx < dstSize; dx++) {
      const fx = Math.max(0, Math.min(maxX, (dx + 0.5) * scaleX - 0.5))
      const x0 = fx | 0
      const x1 = Math.min(maxX, x0 + 1)
      const tx = fx - x0

      const w00 = (1 - tx) * (1 - ty)
      const w10 = tx * (1 - ty)
      const w01 = (1 - tx) * ty
      const w11 = tx * ty

      let sumR = 0
      let sumG = 0
      let sumB = 0
      let bestScore = -1
      let bestAlpha = 0

      for (let q = 0; q < 4; q++) {
        const idx =
          q === 0
            ? (row0 + x0) << 2
            : q === 1
              ? (row0 + x1) << 2
              : q === 2
                ? (row1 + x0) << 2
                : (row1 + x1) << 2
        const w = q === 0 ? w00 : q === 1 ? w10 : q === 2 ? w01 : w11
        const na = cur[idx + 3]
        const nr = cur[idx]
        const ng = cur[idx + 1]
        const nb = cur[idx + 2]
        if (na === 0 || (nr | ng | nb) === 0) continue
        sumR += nr * w
        sumG += ng * w
        sumB += nb * w
        const score = w * (nr + (ng << 1) + nb)
        if (score > bestScore) {
          bestScore = score
          bestAlpha = na
        }
      }

      if (bestScore < 0) continue
      const r = Math.min(255, Math.round(sumR))
      const g = Math.min(255, Math.round(sumG))
      const b = Math.min(255, Math.round(sumB))
      if ((r | g | b) === 0) continue

      const dIdx = (dstRow + dx) << 2
      dst[dIdx] = r
      dst[dIdx + 1] = g
      dst[dIdx + 2] = b
      dst[dIdx + 3] = bestAlpha
    }
  }

  return dst
}
