import {
  DEFAULT_STUDIO_PRESETS,
  STADIUM_CAR_MODEL_URL,
  type ProjectionMode,
  type SkinColorPreset,
  type SkinExportLayerRule,
  type SkinGlassPartManifest,
  type SkinManifest,
  type SkinPbrPartManifest,
} from '../../shared/skins'
import { extractZipEntry, parseZipEntries, type ZipEntryMeta } from '../../shared/zip'

export type SimpleGlowStyle = 'tint' | 'authored'

export type SimpleGradientStyle = Extract<ProjectionMode, 'artist' | 'spatial3d'>

export interface PngDimensions {
  width: number
  height: number
}

export interface SkinZipInspection {
  fileName: string
  fileSizeBytes: number
  skinId: string
  skinName: string
  primaryDimensions: PngDimensions
  pngLayerCount: number
  warnings: string[]
  hasGlow: boolean
  hasSecondaryZone: boolean
  detailsPaintable: boolean
}

export interface CompileSkinOptions {
  skinId?: string
  skinName: string
  artistName: string
  glowStyle: SimpleGlowStyle
  gradientStyle: SimpleGradientStyle
  defaultColors: [string, string]
  presets?: ReadonlyArray<SkinColorPreset>
  secondaryLabel?: string
}

export interface CompiledSkinAssets {
  slug: string
  localManifest: SkinManifest
  serverManifest: SkinManifest
  textures2k: Map<string, Blob>
  textures1k: Map<string, Blob>
  revokePreviewUrls: () => void
}

type LayerKey =
  | 'skin_b'
  | 'skin_colormask'
  | 'skin_secondarymask'
  | 'skin_r'
  | 'skin_coatr'
  | 'skin_ao'
  | 'skin_i'
  | 'skin_n'
  | 'details_b'
  | 'details_colormask'
  | 'details_secondarymask'
  | 'details_r'
  | 'details_coatr'
  | 'details_ao'
  | 'details_i'
  | 'details_n'
  | 'wheels_b'
  | 'wheels_r'
  | 'wheels_coatr'
  | 'wheels_ao'
  | 'wheels_i'
  | 'wheels_n'
  | 'wheels_dirtmask'
  | 'glass_d'
  | 'glass_i'

interface MatchedZipLayers {
  layers: Partial<Record<LayerKey, ZipEntryMeta>>
  allPngEntries: ZipEntryMeta[]
  ddsEntries: ZipEntryMeta[]
  duplicateNames: string[]
}

const CANONICAL_BASENAME_TO_KEY: Readonly<Record<string, LayerKey>> = {
  'skin_b.png': 'skin_b',
  'skin_colormask.png': 'skin_colormask',
  'skin_secondarymask.png': 'skin_secondarymask',
  'skin_r.png': 'skin_r',
  'skin_coatr.png': 'skin_coatr',
  'skin_ao.png': 'skin_ao',
  'skin_i.png': 'skin_i',
  'skin_n.png': 'skin_n',
  'details_b.png': 'details_b',
  'details_colormask.png': 'details_colormask',
  'details_secondarymask.png': 'details_secondarymask',
  'details_r.png': 'details_r',
  'details_coatr.png': 'details_coatr',
  'details_ao.png': 'details_ao',
  'details_i.png': 'details_i',
  'details_n.png': 'details_n',
  'wheels_b.png': 'wheels_b',
  'wheels_r.png': 'wheels_r',
  'wheels_coatr.png': 'wheels_coatr',
  'wheels_ao.png': 'wheels_ao',
  'wheels_i.png': 'wheels_i',
  'wheels_n.png': 'wheels_n',
  'wheels_dirtmask.png': 'wheels_dirtmask',
  'glass_d.png': 'glass_d',
  'glass_b.png': 'glass_d',
  'glass_i.png': 'glass_i',
}

const STUDIO_ONLY_MASK_BASENAMES = new Set<string>([
  'skin_colormask.png',
  'skin_secondarymask.png',
  'details_colormask.png',
  'details_secondarymask.png',
])

const ILLUMINATION_BASENAMES = new Set<string>([
  'skin_i.png',
  'details_i.png',
  'wheels_i.png',
  'glass_i.png',
])

const SIZE_2K = 2048
const SIZE_1K = 1024
const WEBP_QUALITY = 0.92

export function slugifySkinId(raw: string): string {
  const cleaned = raw
    .replace(/\.zip$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  if (!cleaned) return 'custom-skin'
  return cleaned.length >= 3 ? cleaned : `skin-${cleaned}`
}

export function deriveSkinNameFromFilename(fileName: string): string {
  const stem = fileName
    .replace(/\.zip$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()

  if (!stem) return 'Custom Skin'

  return stem
    .split(' ')
    .map((word) => (word.length <= 3 && /^[A-Z0-9]+$/.test(word) ? word : word[0].toUpperCase() + word.slice(1)))
    .join(' ')
}

function entryDepth(entry: ZipEntryMeta): number {
  let slashes = 0
  for (let i = 0; i < entry.path.length; i++) {
    if (entry.path.charCodeAt(i) === 47) slashes++
  }
  return slashes
}

function matchSkinZipEntries(entries: ReadonlyArray<ZipEntryMeta>): MatchedZipLayers {
  const sorted = [...entries].sort((a, b) => entryDepth(a) - entryDepth(b))
  const layers: Partial<Record<LayerKey, ZipEntryMeta>> = {}
  const seenPngByLower = new Map<string, ZipEntryMeta>()
  const duplicateSet = new Set<string>()
  const ddsEntries: ZipEntryMeta[] = []

  for (const entry of sorted) {
    const lower = entry.baseName.toLowerCase()
    if (lower.endsWith('.dds')) {
      ddsEntries.push(entry)
      continue
    }
    if (!lower.endsWith('.png')) continue

    if (seenPngByLower.has(lower)) {
      duplicateSet.add(entry.baseName)
      continue
    }
    seenPngByLower.set(lower, entry)

    const key = CANONICAL_BASENAME_TO_KEY[lower]
    if (key && !layers[key]) {
      layers[key] = entry
    }
  }

  return {
    layers,
    allPngEntries: Array.from(seenPngByLower.values()),
    ddsEntries,
    duplicateNames: Array.from(duplicateSet),
  }
}

function readPngDimensions(bytes: Uint8Array, label: string): PngDimensions {
  if (bytes.byteLength < 24) {
    throw new Error(`'${label}' is too small to be a valid PNG texture.`)
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const sigHi = view.getUint32(0, false)
  const sigLo = view.getUint32(4, false)
  const ihdrTag = view.getUint32(12, false)
  if (sigHi !== 0x89504e47 || sigLo !== 0x0d0a1a0a || ihdrTag !== 0x49484452) {
    throw new Error(`'${label}' is not a valid PNG image (make sure it was exported as .png, not renamed .dds).`)
  }
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  if (width < 1 || height < 1 || width > 16384 || height > 16384) {
    throw new Error(`'${label}' reports invalid dimensions (${width}×${height}).`)
  }
  return { width, height }
}

function toPngBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Blob([copy], { type: 'image/png' })
}

function canvasToWebpBlob(canvas: HTMLCanvasElement, quality = WEBP_QUALITY): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Browser failed to encode WebP preview texture.'))
          return
        }
        resolve(blob)
      },
      'image/webp',
      quality
    )
  })
}

function createCanvas2d(
  size: number,
  options: { opaque: boolean; willReadFrequently?: boolean }
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx =
    canvas.getContext('2d', {
      alpha: !options.opaque,
      willReadFrequently: options.willReadFrequently ?? false,
    }) ?? canvas.getContext('2d')

  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for texture preparation.')
  }
  return { canvas, ctx }
}

async function decodeZipPngBitmap(buffer: ArrayBuffer, entry: ZipEntryMeta): Promise<ImageBitmap> {
  const pngBytes = await extractZipEntry(buffer, entry)
  readPngDimensions(pngBytes, entry.baseName)
  return createImageBitmap(toPngBlob(pngBytes))
}

async function renderResizedWebpPair(
  buffer: ArrayBuffer,
  entry: ZipEntryMeta,
  options: { opaque: boolean; backdropHex?: string }
): Promise<{ blob2k: Blob; blob1k: Blob }> {
  const bitmap = await decodeZipPngBitmap(buffer, entry)
  try {
    const { canvas: c2k, ctx: ctx2k } = createCanvas2d(SIZE_2K, { opaque: options.opaque })
    if (options.opaque) {
      ctx2k.fillStyle = options.backdropHex ?? '#000000'
      ctx2k.fillRect(0, 0, SIZE_2K, SIZE_2K)
    } else {
      ctx2k.clearRect(0, 0, SIZE_2K, SIZE_2K)
    }
    ctx2k.imageSmoothingEnabled = true
    ctx2k.imageSmoothingQuality = 'high'
    ctx2k.drawImage(bitmap, 0, 0, SIZE_2K, SIZE_2K)

    const { canvas: c1k, ctx: ctx1k } = createCanvas2d(SIZE_1K, { opaque: options.opaque })
    if (options.opaque) {
      ctx1k.fillStyle = options.backdropHex ?? '#000000'
      ctx1k.fillRect(0, 0, SIZE_1K, SIZE_1K)
    } else {
      ctx1k.clearRect(0, 0, SIZE_1K, SIZE_1K)
    }
    ctx1k.imageSmoothingEnabled = true
    ctx1k.imageSmoothingQuality = 'high'
    ctx1k.drawImage(c2k, 0, 0, SIZE_1K, SIZE_1K)

    const [blob2k, blob1k] = await Promise.all([canvasToWebpBlob(c2k), canvasToWebpBlob(c1k)])
    c2k.width = 0
    c1k.width = 0
    return { blob2k, blob1k }
  } finally {
    bitmap.close()
  }
}

async function extract2kLuminanceChannel(
  buffer: ArrayBuffer,
  entry: ZipEntryMeta,
  scratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }
): Promise<Uint8Array> {
  const bitmap = await decodeZipPngBitmap(buffer, entry)
  try {
    const { ctx } = scratch
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, SIZE_2K, SIZE_2K)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, SIZE_2K, SIZE_2K)
  } finally {
    bitmap.close()
  }

  const { data } = scratch.ctx.getImageData(0, 0, SIZE_2K, SIZE_2K)
  const pixelCount = SIZE_2K * SIZE_2K
  const out = new Uint8Array(pixelCount)
  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    out[p] = (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19 + 128) >> 8
  }
  return out
}

async function packTwoChannelOpaqueWebpPair(
  rChannel: Uint8Array | null,
  rDefault: number,
  gChannel: Uint8Array | null,
  gDefault: number
): Promise<{ blob2k: Blob; blob1k: Blob }> {
  const { canvas: c2k, ctx: ctx2k } = createCanvas2d(SIZE_2K, { opaque: true })
  const imgData = ctx2k.createImageData(SIZE_2K, SIZE_2K)
  const dst = imgData.data
  const pixelCount = SIZE_2K * SIZE_2K

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    dst[i] = rChannel ? rChannel[p] : rDefault
    dst[i + 1] = gChannel ? gChannel[p] : gDefault
    dst[i + 2] = 0
    dst[i + 3] = 255
  }
  ctx2k.putImageData(imgData, 0, 0)

  const { canvas: c1k, ctx: ctx1k } = createCanvas2d(SIZE_1K, { opaque: true })
  ctx1k.fillStyle = '#000000'
  ctx1k.fillRect(0, 0, SIZE_1K, SIZE_1K)
  ctx1k.imageSmoothingEnabled = true
  ctx1k.imageSmoothingQuality = 'high'
  ctx1k.drawImage(c2k, 0, 0, SIZE_1K, SIZE_1K)

  const [blob2k, blob1k] = await Promise.all([canvasToWebpBlob(c2k), canvasToWebpBlob(c1k)])
  c2k.width = 0
  c1k.width = 0
  return { blob2k, blob1k }
}

/**
  * Inspects a dropped Trackmania 2020 StadiumCar `.zip` file without decoding 4K RGBA bitmaps.
  */
export async function inspectSkinZip(file: File): Promise<SkinZipInspection> {
  if (!file.name.toLowerCase().endsWith('.zip') && file.type !== 'application/zip') {
    throw new Error("Drop a .zip archive containing the artist's .png skin textures.")
  }

  const buffer = await file.arrayBuffer()
  const rawEntries = parseZipEntries(buffer)
  const { layers, allPngEntries, ddsEntries, duplicateNames } = matchSkinZipEntries(rawEntries)

  if (!layers.skin_b) {
    if (ddsEntries.length > 0) {
      throw new Error(
        'Found .dds textures. Ask the artist to export 4096×4096 .png files from Substance Painter or Photoshop.'
      )
    }
    throw new Error('Missing Skin_B.png. Every Trackmania StadiumCar skin .zip needs a Skin_B.png file.')
  }

  const warnings: string[] = []

  if (ddsEntries.length > 0) {
    warnings.push(
      'Found .dds textures (.dds files were ignored). Ask the artist to export 4096×4096 .png files instead.'
    )
  }

  if (duplicateNames.length > 0) {
    warnings.push(
      `Found duplicate filenames in subfolders (${duplicateNames.slice(0, 3).join(', ')}). Using the top-level copy.`
    )
  }

  const skinBBytes = await extractZipEntry(buffer, layers.skin_b)
  const primaryDimensions = readPngDimensions(skinBBytes, layers.skin_b.baseName)

  const nonSquareFiles: string[] = []
  const lowResFiles: string[] = []

  if (primaryDimensions.width !== primaryDimensions.height) {
    nonSquareFiles.push(`${layers.skin_b.baseName} (${primaryDimensions.width}×${primaryDimensions.height})`)
  } else if (primaryDimensions.width < 2048) {
    lowResFiles.push(`${layers.skin_b.baseName} (${primaryDimensions.width}×${primaryDimensions.height})`)
  }

  for (const [, entry] of Object.entries(layers) as Array<[LayerKey, ZipEntryMeta | undefined]>) {
    if (!entry || entry === layers.skin_b) continue
    const bytes = await extractZipEntry(buffer, entry)
    const dims = readPngDimensions(bytes, entry.baseName)
    if (dims.width !== dims.height) {
      nonSquareFiles.push(`${entry.baseName} (${dims.width}×${dims.height})`)
    } else if (dims.width < 2048) {
      lowResFiles.push(`${entry.baseName} (${dims.width}×${dims.height})`)
    }
  }

  if (!layers.skin_colormask) {
    warnings.push(
      'No Skin_ColorMask.png found. All of Skin_B.png will receive user colors, including wheel rims if drawn on Skin_B.'
    )
  }

  if (!layers.details_b && (layers.details_colormask || layers.details_r || layers.details_i || layers.details_n)) {
    warnings.push(
      'Found Details_* maps without Details_B.png. Add Details_B.png if custom chassis details are supposed to show.'
    )
  }

  if (!layers.wheels_b && (layers.wheels_r || layers.wheels_i || layers.wheels_n || layers.wheels_coatr)) {
    warnings.push('Found Wheels_* maps without Wheels_B.png. Add Wheels_B.png if custom tires are supposed to show.')
  }

  if (nonSquareFiles.length > 0) {
    warnings.push(
      `Non-square texture dimensions on ${nonSquareFiles.slice(0, 2).join(', ')}. Trackmania StadiumCar maps must be square (4096×4096 recommended).`
    )
  }

  if (lowResFiles.length > 0) {
    warnings.push(
      `Low resolution on ${lowResFiles.slice(0, 2).join(', ')}. Export 4096×4096 .png files for sharp 4K downloads.`
    )
  }

  const hasBodyGlow = Boolean(layers.skin_i || (layers.details_b && layers.details_i) || (layers.wheels_b && layers.wheels_i))
  const hasGlassGlow = Boolean(layers.glass_i)
  const hasGlow = hasBodyGlow || hasGlassGlow
  const hasSecondaryZone = Boolean(
    layers.skin_secondarymask || (layers.details_b && layers.details_secondarymask)
  )
  const detailsPaintable = Boolean(
    layers.details_b && (layers.details_colormask || layers.details_secondarymask)
  )

  return {
    fileName: file.name,
    fileSizeBytes: file.size,
    skinId: slugifySkinId(file.name),
    skinName: deriveSkinNameFromFilename(file.name),
    primaryDimensions,
    pngLayerCount: allPngEntries.length,
    warnings,
    hasGlow,
    hasSecondaryZone,
    detailsPaintable,
  }
}

function buildPresetsWithDefault(
  skinName: string,
  defaultColors: [string, string],
  basePresets: ReadonlyArray<SkinColorPreset>
): SkinColorPreset[] {
  const norm0 = defaultColors[0].toUpperCase()
  const norm1 = defaultColors[1].toUpperCase()
  const source = basePresets.length > 0 ? basePresets : DEFAULT_STUDIO_PRESETS

  const alreadyIncluded = source.some(
    (p) => p.colors[0].toUpperCase() === norm0 && p.colors[1].toUpperCase() === norm1
  )

  if (alreadyIncluded) {
    return source.slice(0, 5).map((p) => ({ name: p.name, colors: [p.colors[0], p.colors[1]] }))
  }

  return [
    { name: `${skinName} default`, colors: [defaultColors[0], defaultColors[1]] },
    ...source.slice(0, 4).map((p) => ({ name: p.name, colors: [p.colors[0], p.colors[1]] as [string, string] })),
  ]
}

function buildExportLayers(
  layers: Partial<Record<LayerKey, ZipEntryMeta>>,
  allPngEntries: ReadonlyArray<ZipEntryMeta>,
  detailsPaintable: boolean,
  glowStyle: SimpleGlowStyle
): SkinExportLayerRule[] {
  const rules: SkinExportLayerRule[] = []

  for (const entry of allPngEntries) {
    const lower = entry.baseName.toLowerCase()
    if (STUDIO_ONLY_MASK_BASENAMES.has(lower)) {
      continue
    }

    if (lower === 'skin_b.png') {
      const rule: SkinExportLayerRule = {
        fileName: entry.baseName,
        transform: 'paint-albedo',
      }
      if (layers.skin_colormask) {
        rule.maskFileName = layers.skin_colormask.baseName
      }
      if (layers.skin_secondarymask) {
        rule.secondaryMaskFileName = layers.skin_secondarymask.baseName
      }
      rules.push(rule)
      continue
    }

    if (lower === 'details_b.png' && detailsPaintable) {
      const rule: SkinExportLayerRule = {
        fileName: entry.baseName,
        transform: 'paint-albedo',
      }
      if (layers.details_colormask) {
        rule.maskFileName = layers.details_colormask.baseName
      }
      if (layers.details_secondarymask) {
        rule.secondaryMaskFileName = layers.details_secondarymask.baseName
      }
      rules.push(rule)
      continue
    }

    if (ILLUMINATION_BASENAMES.has(lower) && lower !== 'wheels_i.png') {
      rules.push({
        fileName: entry.baseName,
        transform: glowStyle === 'tint' ? 'emissive-tint' : 'static',
      })
      continue
    }

    rules.push({
      fileName: entry.baseName,
      transform: 'static',
    })
  }

  return rules
}

/**
  * Compiles 2048×2048 (`2k`) and 1024×1024 (`1k`) WebP textures in-browser with opaque RGB channel packing,
  * returning both a zero-backend `localManifest` (`blob:` URLs) and a publish-ready `serverManifest`.
  */
export async function compileSkinZipAssets(
  file: File,
  options: CompileSkinOptions,
  onProgress?: (step: string) => void
): Promise<CompiledSkinAssets> {
  onProgress?.('Reading .zip…')
  const buffer = await file.arrayBuffer()
  const rawEntries = parseZipEntries(buffer)
  const { layers, allPngEntries, ddsEntries } = matchSkinZipEntries(rawEntries)

  if (!layers.skin_b) {
    if (ddsEntries.length > 0) {
      throw new Error(
        'Found .dds textures. Ask the artist to export 4096×4096 .png files from Substance Painter or Photoshop.'
      )
    }
    throw new Error('Missing Skin_B.png in the .zip archive.')
  }

  const slug = slugifySkinId(options.skinId || options.skinName || file.name)
  const skinName = options.skinName.trim() || deriveSkinNameFromFilename(file.name)
  const artistName = options.artistName.trim() || 'Commissioned Artist'

  const textures2k = new Map<string, Blob>()
  const textures1k = new Map<string, Blob>()
  const previewBlobUrls = new Map<string, string>()

  const registerPair = (webpName: string, pair: { blob2k: Blob; blob1k: Blob }) => {
    textures2k.set(webpName, pair.blob2k)
    textures1k.set(webpName, pair.blob1k)
    previewBlobUrls.set(webpName, URL.createObjectURL(pair.blob2k))
  }

  let revoked = false
  const revokePreviewUrls = () => {
    if (revoked) return
    revoked = true
    for (const url of previewBlobUrls.values()) {
      URL.revokeObjectURL(url)
    }
    previewBlobUrls.clear()
  }

  let lumaScratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null
  const getLumaScratch = () => {
    if (!lumaScratch) {
      lumaScratch = createCanvas2d(SIZE_2K, { opaque: true, willReadFrequently: true })
    }
    return lumaScratch
  }
  const disposeLumaScratch = () => {
    if (lumaScratch) {
      lumaScratch.canvas.width = 0
      lumaScratch = null
    }
  }

  try {
    const compilePbrPart = async (
      prefix: 'Skin' | 'Details' | 'Wheels',
      partEntries: {
        base: ZipEntryMeta
        colorMask?: ZipEntryMeta
        secondaryMask?: ZipEntryMeta
        pbr?: ZipEntryMeta
        coatR?: ZipEntryMeta
        ao?: ZipEntryMeta
        emissive?: ZipEntryMeta
        normal?: ZipEntryMeta
      },
      flags: {
        isSkinPart: boolean
        paintable: boolean
        secondaryPaintable: boolean
        finishApplies: boolean
      }
    ): Promise<{ local: SkinPbrPartManifest; server: SkinPbrPartManifest }> => {
      onProgress?.(`Preparing ${prefix} base…`)
      const baseFile = `${prefix}_B.webp`
      registerPair(baseFile, await renderResizedWebpPair(buffer, partEntries.base, { opaque: true }))

      let pbrFile: string | undefined
      if (partEntries.pbr) {
        onProgress?.(`Packing ${prefix} PBR…`)
        pbrFile = `${prefix}_R.webp`
        registerPair(pbrFile, await renderResizedWebpPair(buffer, partEntries.pbr, { opaque: true }))
      }

      let colorMaskFile: string | undefined
      const hasColorOrSecondary = Boolean(partEntries.colorMask || partEntries.secondaryMask)
      if (hasColorOrSecondary) {
        onProgress?.(`Packing ${prefix} masks…`)
        const rLuma = partEntries.colorMask
          ? await extract2kLuminanceChannel(buffer, partEntries.colorMask, getLumaScratch())
          : null
        const gLuma = partEntries.secondaryMask
          ? await extract2kLuminanceChannel(buffer, partEntries.secondaryMask, getLumaScratch())
          : null
        const rDefault = flags.isSkinPart ? 255 : 0
        colorMaskFile = `${prefix}_ColorMask.webp`
        registerPair(colorMaskFile, await packTwoChannelOpaqueWebpPair(rLuma, rDefault, gLuma, 0))
      }

      let coatAoFile: string | undefined
      if (partEntries.coatR || partEntries.ao) {
        onProgress?.(`Packing ${prefix} coat & AO…`)
        const coatLuma = partEntries.coatR
          ? await extract2kLuminanceChannel(buffer, partEntries.coatR, getLumaScratch())
          : null
        const aoLuma = partEntries.ao
          ? await extract2kLuminanceChannel(buffer, partEntries.ao, getLumaScratch())
          : null
        coatAoFile = `${prefix}_CoatAO.webp`
        registerPair(coatAoFile, await packTwoChannelOpaqueWebpPair(coatLuma, 38, aoLuma, 255))
      }

      let emissiveFile: string | undefined
      if (partEntries.emissive) {
        onProgress?.(`Preparing ${prefix} glow…`)
        emissiveFile = `${prefix}_I.webp`
        registerPair(emissiveFile, await renderResizedWebpPair(buffer, partEntries.emissive, { opaque: false }))
      }

      let normalFile: string | undefined
      if (partEntries.normal) {
        onProgress?.(`Preparing ${prefix} normals…`)
        normalFile = `${prefix}_N.webp`
        registerPair(
          normalFile,
          await renderResizedWebpPair(buffer, partEntries.normal, { opaque: true, backdropHex: '#8080ff' })
        )
      }

      const serverUrl = (f: string) => `/api/skins/${slug}/textures/${f}`
      const localUrl = (f: string) => previewBlobUrls.get(f)!

      const buildSpec = (resolveUrl: (f: string) => string): SkinPbrPartManifest => ({
        baseUrl: resolveUrl(baseFile),
        ...(pbrFile ? { pbrUrl: resolveUrl(pbrFile) } : { defaultRoughness: 0.42, defaultMetalness: 0.08 }),
        ...(colorMaskFile
          ? {
              colorMaskUrl: resolveUrl(colorMaskFile),
              colorMaskHasSecondary: Boolean(partEntries.secondaryMask),
            }
          : {}),
        ...(coatAoFile ? { coatAoUrl: resolveUrl(coatAoFile) } : {}),
        ...(emissiveFile ? { emissiveUrl: resolveUrl(emissiveFile) } : {}),
        ...(normalFile ? { normalUrl: resolveUrl(normalFile) } : {}),
        ...(flags.isSkinPart ? { paintMetalnessScale: 0.52 } : {}),
        paintable: flags.paintable,
        secondaryPaintable: flags.secondaryPaintable,
        finishApplies: flags.finishApplies,
        emissiveMode: emissiveFile ? (prefix === 'Wheels' ? 'authored' : options.glowStyle) : 'none',
      })

      return {
        local: buildSpec(localUrl),
        server: buildSpec(serverUrl),
      }
    }

    const skinPart = await compilePbrPart(
      'Skin',
      {
        base: layers.skin_b,
        colorMask: layers.skin_colormask,
        secondaryMask: layers.skin_secondarymask,
        pbr: layers.skin_r,
        coatR: layers.skin_coatr,
        ao: layers.skin_ao,
        emissive: layers.skin_i,
        normal: layers.skin_n,
      },
      {
        isSkinPart: true,
        paintable: true,
        secondaryPaintable: Boolean(layers.skin_secondarymask),
        finishApplies: true,
      }
    )

    const detailsPaintable = Boolean(
      layers.details_b && (layers.details_colormask || layers.details_secondarymask)
    )

    const detailsPart = layers.details_b
      ? await compilePbrPart(
          'Details',
          {
            base: layers.details_b,
            colorMask: layers.details_colormask,
            secondaryMask: layers.details_secondarymask,
            pbr: layers.details_r,
            coatR: layers.details_coatr,
            ao: layers.details_ao,
            emissive: layers.details_i,
            normal: layers.details_n,
          },
          {
            isSkinPart: false,
            paintable: Boolean(layers.details_colormask),
            secondaryPaintable: Boolean(layers.details_secondarymask),
            finishApplies: false,
          }
        )
      : undefined

    const wheelsPart = layers.wheels_b
      ? await compilePbrPart(
          'Wheels',
          {
            base: layers.wheels_b,
            pbr: layers.wheels_r,
            coatR: layers.wheels_coatr,
            ao: layers.wheels_ao,
            emissive: layers.wheels_i,
            normal: layers.wheels_n,
          },
          {
            isSkinPart: false,
            paintable: false,
            secondaryPaintable: false,
            finishApplies: false,
          }
        )
      : undefined

    let glassPart: { local: SkinGlassPartManifest; server: SkinGlassPartManifest } | undefined
    if (layers.glass_d || layers.glass_i) {
      let glassBaseFile: string | undefined
      if (layers.glass_d) {
        onProgress?.('Preparing Glass decal…')
        glassBaseFile = 'Glass_B.webp'
        registerPair(glassBaseFile, await renderResizedWebpPair(buffer, layers.glass_d, { opaque: false }))
      }

      let glassEmissiveFile: string | undefined
      if (layers.glass_i) {
        onProgress?.('Preparing Glass glow…')
        glassEmissiveFile = 'Glass_I.webp'
        registerPair(glassEmissiveFile, await renderResizedWebpPair(buffer, layers.glass_i, { opaque: false }))
      }

      const buildGlass = (resolveUrl: (f: string) => string): SkinGlassPartManifest => ({
        ...(glassBaseFile ? { baseUrl: resolveUrl(glassBaseFile) } : {}),
        ...(glassEmissiveFile ? { emissiveUrl: resolveUrl(glassEmissiveFile) } : {}),
        emissiveMode: glassEmissiveFile ? options.glowStyle : 'none',
      })

      glassPart = {
        local: buildGlass((f) => previewBlobUrls.get(f)!),
        server: buildGlass((f) => `/api/skins/${slug}/textures/${f}`),
      }
    }

    disposeLumaScratch()

    const hasGlow = Boolean(
      layers.skin_i ||
        (layers.details_b && layers.details_i) ||
        (layers.wheels_b && layers.wheels_i) ||
        layers.glass_i
    )
    const hasSecondaryZone = Boolean(
      layers.skin_secondarymask || (layers.details_b && layers.details_secondarymask)
    )

    const studioCapabilities = {
      valueRamp: [0.0, 1.0] as [number, number],
      supportsArtistProjection: true,
      secondaryZone: hasSecondaryZone
        ? {
            label: options.secondaryLabel?.trim() || 'Accent',
            modes: ['default', 'carbon', 'custom'] as const,
            modeLabels: {
              default: 'Original',
              carbon: 'Carbon',
              custom: 'Custom',
            },
          }
        : null,
      allowedFinishes: ['authored', 'pearlescent', 'satin'] as const,
      finishLabels: {
        authored: 'Original',
        pearlescent: 'Pearl',
        satin: 'Satin',
      },
      supportsGlow: hasGlow,
      defaults: {
        colors: [options.defaultColors[0], options.defaultColors[1]] as [string, string],
        mode: 'gradient' as const,
        angle: 135,
        projection: options.gradientStyle,
        secondaryMode: 'default' as const,
        secondaryColor: '#232A27',
        finish: 'authored' as const,
        glowIntensity: 1.0,
      },
    }

    const presets = buildPresetsWithDefault(
      skinName,
      options.defaultColors,
      options.presets ?? DEFAULT_STUDIO_PRESETS
    )

    const exportSpec = {
      r2TemplateKey: `templates/${slug}/master.zip`,
      layers: buildExportLayers(layers, allPngEntries, detailsPaintable, options.glowStyle),
    }

    const localPreviewId = `local-${slug}-${Date.now().toString(36)}`

    const localManifest: SkinManifest = {
      id: localPreviewId,
      name: skinName,
      artist: artistName,
      modelUrl: STADIUM_CAR_MODEL_URL,
      hasLowResTextures: false,
      isLocalPreview: true,
      parts: {
        skin: skinPart.local,
        ...(detailsPart ? { details: detailsPart.local } : {}),
        ...(wheelsPart ? { wheels: wheelsPart.local } : {}),
        ...(glassPart ? { glass: glassPart.local } : {}),
      },
      studio: studioCapabilities,
      presets,
      exportSpec,
    }

    const serverManifest: SkinManifest = {
      id: slug,
      name: skinName,
      artist: artistName,
      modelUrl: STADIUM_CAR_MODEL_URL,
      hasLowResTextures: true,
      parts: {
        skin: skinPart.server,
        ...(detailsPart ? { details: detailsPart.server } : {}),
        ...(wheelsPart ? { wheels: wheelsPart.server } : {}),
        ...(glassPart ? { glass: glassPart.server } : {}),
      },
      studio: studioCapabilities,
      presets,
      exportSpec,
    }

    onProgress?.('Ready')
    return {
      slug,
      localManifest,
      serverManifest,
      textures2k,
      textures1k,
      revokePreviewUrls,
    }
  } catch (err) {
    disposeLumaScratch()
    revokePreviewUrls()
    throw err
  }
}

/**
  * Builds the multipart `FormData` payload expected by `POST /api/admin/skins`.
  * Uploads only the compiled 2K/1K WebP textures (not the raw 50-100 MB source .zip) to stay well within R2 free-tier storage and Worker memory limits.
  */
export function buildAdminSkinFormData(
  _templateZipFile: File,
  compiled: CompiledSkinAssets
): FormData {
  const formData = new FormData()
  formData.append('manifest', JSON.stringify(compiled.serverManifest))

  for (const [fileName, blob] of compiled.textures2k.entries()) {
    formData.append(`tex2k_${fileName}`, blob, fileName)
  }

  for (const [fileName, blob] of compiled.textures1k.entries()) {
    formData.append(`tex1k_${fileName}`, blob, fileName)
  }

  return formData
}
