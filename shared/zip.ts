/**
 * Dependency-free ZIP archive reader and writer compatible with both browser Web APIs
 * and Cloudflare Workers (workerd) using standard DecompressionStream / CompressionStream.
 */

export interface ZipEntryMeta {
  /** Full normalized path inside the archive (forward slashes, no leading slash). */
  path: string
  /** Basename without directory prefix (e.g. 'Skin_B.png'). */
  baseName: string
  /** ZIP compression method: 0 = Store, 8 = Deflate. */
  compressionMethod: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  /** Byte offset of the Local File Header inside the archive ArrayBuffer. */
  localHeaderOffset: number
}

export interface ZipBuildInput {
  name: string
  /** Uncompressed payload when creating or re-encoding a file. */
  data?: Uint8Array
  /**
   * Zero-decode passthrough payload copied verbatim from an existing ZIP entry
   * (used by Cloudflare Worker exports for static 4K layers).
   */
  rawPassthrough?: {
    compressionMethod: 0 | 8
    crc32: number
    uncompressedSize: number
    compressedBytes: Uint8Array
  }
}

const EOCD_SIG = 0x06054b50
const CENTRAL_FILE_SIG = 0x02014b50
const LOCAL_FILE_SIG = 0x04034b50

const MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES = 128 * 1024 * 1024 // 128 MiB safety guard
const MAX_ENTRY_COUNT = 256

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function sanitizeEntryPath(rawPath: string): string | null {
  const normalized = rawPath.replaceAll('\\', '/').replace(/^\/+/, '').trim()
  if (!normalized || normalized.endsWith('/')) return null
  const segments = normalized.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return null
  if (segments.some((seg) => seg === '__MACOSX' || seg.startsWith('._'))) return null
  return normalized
}

export function parseZipEntries(buffer: ArrayBuffer): ZipEntryMeta[] {
  const view = new DataView(buffer)
  const byteLen = buffer.byteLength
  if (byteLen < 22) {
    throw new Error('File is too small to be a valid .zip archive.')
  }

  const minSearchOffset = Math.max(0, byteLen - 65557)
  let eocdOffset = -1
  for (let pos = byteLen - 22; pos >= minSearchOffset; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIG) {
      eocdOffset = pos
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Could not find ZIP directory header (corrupt or unsupported .zip).')
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const centralDirSize = view.getUint32(eocdOffset + 12, true)
  const centralDirOffset = view.getUint32(eocdOffset + 16, true)

  if (totalEntries > MAX_ENTRY_COUNT) {
    throw new Error(`ZIP archive has too many files (${totalEntries}; max ${MAX_ENTRY_COUNT}).`)
  }
  if (centralDirOffset + centralDirSize > byteLen) {
    throw new Error('ZIP central directory extends past end of file.')
  }

  const decoder = new TextDecoder('utf-8')
  const entries: ZipEntryMeta[] = []
  let ptr = centralDirOffset

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > byteLen || view.getUint32(ptr, true) !== CENTRAL_FILE_SIG) {
      throw new Error('Invalid ZIP central directory entry signature.')
    }

    const flags = view.getUint16(ptr + 8, true)
    if ((flags & 0x01) !== 0) {
      throw new Error('Password-encrypted ZIP archives are not supported.')
    }

    const compressionMethod = view.getUint16(ptr + 10, true)
    const crc32 = view.getUint32(ptr + 16, true)
    const compressedSize = view.getUint32(ptr + 20, true)
    const uncompressedSize = view.getUint32(ptr + 24, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    const localHeaderOffset = view.getUint32(ptr + 42, true)

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error('ZIP64 archives over 4 GiB are not supported.')
    }

    const nameStart = ptr + 46
    if (nameStart + nameLen + extraLen + commentLen > byteLen) {
      throw new Error('Truncated ZIP central directory entry.')
    }

    const rawName = decoder.decode(new Uint8Array(buffer, nameStart, nameLen))
    ptr = nameStart + nameLen + extraLen + commentLen

    const cleanPath = sanitizeEntryPath(rawName)
    if (!cleanPath) continue

    const slashIdx = cleanPath.lastIndexOf('/')
    const baseName = slashIdx >= 0 ? cleanPath.slice(slashIdx + 1) : cleanPath

    entries.push({
      path: cleanPath,
      baseName,
      compressionMethod,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    })
  }

  return entries
}

export function sliceRawCompressedZipEntry(buffer: ArrayBuffer, entry: ZipEntryMeta): Uint8Array {
  const view = new DataView(buffer)
  const off = entry.localHeaderOffset
  if (off + 30 > buffer.byteLength || view.getUint32(off, true) !== LOCAL_FILE_SIG) {
    throw new Error(`Invalid ZIP local header for '${entry.path}'.`)
  }
  const nameLen = view.getUint16(off + 26, true)
  const extraLen = view.getUint16(off + 28, true)
  const dataOffset = off + 30 + nameLen + extraLen
  if (dataOffset + entry.compressedSize > buffer.byteLength) {
    throw new Error(`ZIP entry '${entry.path}' payload is truncated.`)
  }
  return new Uint8Array(buffer, dataOffset, entry.compressedSize)
}

async function collectStreamBytes(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.byteLength > 0) {
        total += value.byteLength
        if (total > maxBytes) {
          throw new Error(`Decompressed ZIP entry exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB safety limit.`)
        }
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

export async function extractZipEntry(buffer: ArrayBuffer, entry: ZipEntryMeta): Promise<Uint8Array> {
  if (entry.uncompressedSize > MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES) {
    throw new Error(`Entry '${entry.baseName}' exceeds maximum allowed uncompressed size.`)
  }

  const rawCompressed = sliceRawCompressedZipEntry(buffer, entry)
  if (entry.compressionMethod === 0) {
    return rawCompressed.slice()
  }
  if (entry.compressionMethod !== 8) {
    throw new Error(`Unsupported ZIP compression method ${entry.compressionMethod} on '${entry.baseName}'.`)
  }

  const ds = new DecompressionStream('deflate-raw')
  const compressedCopy = new Uint8Array(rawCompressed.byteLength)
  compressedCopy.set(rawCompressed)
  const decompressedStream = new Blob([compressedCopy]).stream().pipeThrough(ds)
  const out = await collectStreamBytes(decompressedStream, MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES)
  if (out.byteLength !== entry.uncompressedSize) {
    throw new Error(`Size mismatch while extracting '${entry.baseName}'.`)
  }
  return out
}

async function deflateRawBytes(uncompressed: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw')
  const copy = new Uint8Array(uncompressed.byteLength)
  copy.set(uncompressed)
  const compressedStream = new Blob([copy]).stream().pipeThrough(cs)
  return collectStreamBytes(compressedStream, uncompressed.byteLength + 65536)
}

export async function buildZipArchive(files: ReadonlyArray<ZipBuildInput>): Promise<Uint8Array> {
  const encoder = new TextEncoder()
  const localChunks: Uint8Array[] = []
  const centralChunks: Uint8Array[] = []
  let localOffset = 0

  for (const file of files) {
    const cleanName = sanitizeEntryPath(file.name)
    if (!cleanName) {
      throw new Error(`Invalid output ZIP entry filename '${file.name}'.`)
    }
    const nameBytes = encoder.encode(cleanName)

    let method: 0 | 8
    let crc: number
    let uncompressedSize: number
    let payload: Uint8Array

    if (file.rawPassthrough) {
      method = file.rawPassthrough.compressionMethod
      crc = file.rawPassthrough.crc32 >>> 0
      uncompressedSize = file.rawPassthrough.uncompressedSize
      payload = file.rawPassthrough.compressedBytes
    } else if (file.data) {
      uncompressedSize = file.data.byteLength
      crc = computeCrc32(file.data)
      // PNGs are already zlib-compressed; storing when deflate doesn't shrink avoids CPU waste
      if (cleanName.toLowerCase().endsWith('.png') || cleanName.toLowerCase().endsWith('.webp')) {
        method = 0
        payload = file.data
      } else {
        const deflated = await deflateRawBytes(file.data)
        if (deflated.byteLength < file.data.byteLength) {
          method = 8
          payload = deflated
        } else {
          method = 0
          payload = file.data
        }
      }
    } else {
      throw new Error(`ZIP entry '${cleanName}' provided neither data nor rawPassthrough.`)
    }

    const localHeader = new Uint8Array(30 + nameBytes.byteLength)
    const lv = new DataView(localHeader.buffer)
    lv.setUint32(0, LOCAL_FILE_SIG, true)
    lv.setUint16(4, 20, true) // version needed 2.0
    lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
    lv.setUint16(8, method, true)
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0x0021, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, payload.byteLength, true)
    lv.setUint32(22, uncompressedSize, true)
    lv.setUint16(26, nameBytes.byteLength, true)
    lv.setUint16(28, 0, true)
    localHeader.set(nameBytes, 30)

    const centralHeader = new Uint8Array(46 + nameBytes.byteLength)
    const cv = new DataView(centralHeader.buffer)
    cv.setUint32(0, CENTRAL_FILE_SIG, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, method, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x0021, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, payload.byteLength, true)
    cv.setUint32(24, uncompressedSize, true)
    cv.setUint16(28, nameBytes.byteLength, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, localOffset, true)
    centralHeader.set(nameBytes, 46)

    localChunks.push(localHeader, payload)
    centralChunks.push(centralHeader)
    localOffset += localHeader.byteLength + payload.byteLength
  }

  let centralSize = 0
  for (const c of centralChunks) centralSize += c.byteLength

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, EOCD_SIG, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, localOffset, true)
  ev.setUint16(20, 0, true)

  const out = new Uint8Array(localOffset + centralSize + 22)
  let ptr = 0
  for (const chunk of localChunks) {
    out.set(chunk, ptr)
    ptr += chunk.byteLength
  }
  for (const chunk of centralChunks) {
    out.set(chunk, ptr)
    ptr += chunk.byteLength
  }
  out.set(eocd, ptr)
  return out
}

