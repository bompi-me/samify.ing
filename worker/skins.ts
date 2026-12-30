import {
  SKIN_CATALOG,
  STANDARD_SKIN_FAMILIES,
  STADIUM_CAR_MODEL_URL,
  isStandardSkin,
  type ColorMode,
  type FinishMode,
  type GlassEmissiveMode,
  type PartEmissiveMode,
  type PartEmissiveTrigger,
  type ProjectionMode,
  type SecondaryZoneCapability,
  type SecondaryZoneMode,
  type SkinColorPreset,
  type SkinExportLayerRule,
  type SkinExportSpec,
  type SkinGlassPartManifest,
  type SkinManifest,
  type SkinPbrPartManifest,
  type SkinStudioCapabilities,
  type SkinStudioConfig,
  type StandardSkinFamily,
} from '../shared/skins'
import { getAuthSession } from './auth'
import { jsonResponse, type WorkerEnv } from './types'

export const SKIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/
export const TEXTURE_FILE_PATTERN = /^[A-Za-z0-9_]+\.(webp|png)$/
const BARE_TEXTURE_STEM_PATTERN = /^[A-Za-z0-9_]+$/
const EXPORT_LAYER_FILE_PATTERN = /^(?!\.)(?!.*\.\.)[A-Za-z0-9_.-]+\.(webp|png)$/i

const MAX_PREVIEW_TEXTURE_BYTES = 25 * 1024 * 1024 // 25 MiB per WebP/PNG preview texture
const MERGED_SKINS_CACHE_TTL_MS = 30_000
const R2_CATALOG_KEY = 'catalog/ltw-catalog.json'
const INTERNAL_EDGE_CACHE_ORIGIN = 'https://edge-cache.samify.internal'
const SHARED_4K_SUB_FILES: ReadonlySet<string> = new Set([
  'Skin_Mask.webp',
  'Details_Mask.webp',
  'Details_N.webp',
])

interface R2CatalogPayload {
  defaultSkinId?: string
  skins?: SkinManifest[]
  standardFamilies?: StandardSkinFamily[]
}

let cachedMergedCatalog: {
  skins: SkinManifest[]
  standardFamilies: StandardSkinFamily[]
  expiresAt: number
} | null = null

export function invalidateMergedSkinsCache(): void {
  cachedMergedCatalog = null
}

const VALID_PART_EMISSIVE_MODES: ReadonlySet<PartEmissiveMode> = new Set([
  'none',
  'tint',
  'authored',
  'hybrid',
])
const VALID_PART_EMISSIVE_TRIGGERS: ReadonlySet<PartEmissiveTrigger> = new Set([
  'authored',
  'brake',
])
const VALID_GLASS_EMISSIVE_MODES: ReadonlySet<GlassEmissiveMode> = new Set([
  'none',
  'tint',
  'authored',
  'gear-hud-6seg',
])
const VALID_COLOR_MODES: ReadonlySet<ColorMode> = new Set(['gradient', 'solid'])
const VALID_PROJECTION_MODES: ReadonlySet<ProjectionMode> = new Set([
  'artist',
  'hybrid',
  'spatial3d',
])
const VALID_SECONDARY_MODES: ReadonlySet<SecondaryZoneMode> = new Set([
  'default',
  'carbon',
  'custom',
])
const VALID_FINISH_MODES: ReadonlySet<FinishMode> = new Set([
  'authored',
  'pearlescent',
  'satin',
])
const VALID_LAYER_TRANSFORMS: ReadonlySet<SkinExportLayerRule['transform']> = new Set([
  'static',
  'paint-albedo',
  'emissive-tint',
])

export function isValidSkinId(skinId: string): boolean {
  return SKIN_ID_PATTERN.test(skinId)
}

export function isValidTextureFileName(fileName: string): boolean {
  return TEXTURE_FILE_PATTERN.test(fileName)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isColorTuple(value: unknown): value is [string, string] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    value[0].trim().length > 0 &&
    typeof value[1] === 'string' &&
    value[1].trim().length > 0
  )
}

export async function listMergedCatalog(env: WorkerEnv): Promise<{
  skins: SkinManifest[]
  standardFamilies: StandardSkinFamily[]
}> {
  const now = Date.now()
  if (cachedMergedCatalog && cachedMergedCatalog.expiresAt > now) {
    return {
      skins: cachedMergedCatalog.skins,
      standardFamilies: cachedMergedCatalog.standardFamilies,
    }
  }

  let r2Skins: ReadonlyArray<SkinManifest> = SKIN_CATALOG
  let standardFamilies: StandardSkinFamily[] = [...STANDARD_SKIN_FAMILIES]

  if (env.SKIN_TEMPLATES) {
    try {
      const catObj = await env.SKIN_TEMPLATES.get(R2_CATALOG_KEY)
      if (catObj) {
        const parsedCat = (await catObj.json()) as R2CatalogPayload
        if (Array.isArray(parsedCat.skins) && parsedCat.skins.length > 0) {
          r2Skins = parsedCat.skins
        }
        if (Array.isArray(parsedCat.standardFamilies)) {
          standardFamilies = parsedCat.standardFamilies
        }
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          message: 'failed reading R2 skin catalog; falling back to demo catalog',
          error: err instanceof Error ? err.message : String(err),
        })
      )
    }
  }

  const merged: SkinManifest[] = []
  const seenIds = new Set<string>()

  if (env.DB) {
    try {
      const result = await env.DB
        .prepare(
          'SELECT manifest_json FROM skins WHERE published = 1 ORDER BY updated_at DESC, created_at DESC'
        )
        .all<{ manifest_json: string }>()

      for (const row of result.results ?? []) {
        if (typeof row?.manifest_json !== 'string') continue
        try {
          const parsed = JSON.parse(row.manifest_json) as SkinManifest
          if (!parsed || typeof parsed.id !== 'string' || !isValidSkinId(parsed.id)) {
            continue
          }
          if (!seenIds.has(parsed.id)) {
            seenIds.add(parsed.id)
            merged.push(parsed)
          }
        } catch (parseErr) {
          console.error(
            JSON.stringify({
              message: 'failed to parse skin manifest_json from D1',
              error: parseErr instanceof Error ? parseErr.message : String(parseErr),
            })
          )
        }
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          message: 'D1 skins query skipped or failed; serving catalog',
          error: err instanceof Error ? err.message : String(err),
        })
      )
    }
  }

  for (const baseSkin of r2Skins) {
    if (!seenIds.has(baseSkin.id)) {
      seenIds.add(baseSkin.id)
      merged.push(baseSkin)
    }
  }

  cachedMergedCatalog = {
    skins: merged,
    standardFamilies,
    expiresAt: Date.now() + MERGED_SKINS_CACHE_TTL_MS,
  }
  return { skins: merged, standardFamilies }
}

export async function listMergedSkins(env: WorkerEnv): Promise<SkinManifest[]> {
  const { skins } = await listMergedCatalog(env)
  return skins
}

async function fetchEdgeCachedR2Object(
  bucket: R2Bucket,
  ctx: ExecutionContext,
  primaryKey: string,
  fallbackKey: string | undefined,
  defaultContentType: string
): Promise<Response | null> {
  const cache = caches.default
  const cacheKey = new Request(`${INTERNAL_EDGE_CACHE_ORIGIN}/${primaryKey}`, { method: 'GET' })
  const cached = await cache.match(cacheKey)
  if (cached) {
    const clientHeaders = new Headers(cached.headers)
    clientHeaders.set('Cache-Control', 'private, max-age=86400')
    clientHeaders.set('Vary', 'Cookie')
    return new Response(cached.body, { status: 200, headers: clientHeaders })
  }

  let obj = await bucket.get(primaryKey)
  if (!obj && fallbackKey) {
    obj = await bucket.get(fallbackKey)
  }
  if (!obj) {
    return null
  }

  const contentType = obj.httpMetadata?.contentType || defaultContentType
  const baseHeaders = {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    ETag: obj.httpEtag,
    'Content-Length': String(obj.size),
  }

  const edgeResponse = new Response(obj.body, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
  const toCache = edgeResponse.clone()
  ctx.waitUntil(cache.put(cacheKey, toCache).catch(() => undefined))

  const clientHeaders = new Headers(edgeResponse.headers)
  clientHeaders.set('Cache-Control', 'private, max-age=86400')
  clientHeaders.set('Vary', 'Cookie')
  return new Response(edgeResponse.body, { status: 200, headers: clientHeaders })
}

export async function handleServeSharedHorn(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext
): Promise<Response> {
  const bucket = env.SKIN_TEMPLATES
  if (!bucket) {
    return jsonResponse({ error: 'R2 skin storage is not configured.' }, 503)
  }

  const url = new URL(request.url)
  const isLocalDev = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (!isLocalDev) {
    const session = await getAuthSession(request, env)
    if (session.configured && session.siteUnlocked === false) {
      return jsonResponse({ error: 'Access restricted.' }, 403)
    }
  }

  const served = await fetchEdgeCachedR2Object(
    bucket,
    ctx,
    'public-skins/std-shared/horn.wav',
    undefined,
    'audio/wav'
  )
  return served ?? jsonResponse({ error: 'Horn audio not found.' }, 404)
}

export async function handleServeSkinTexture(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext,
  skinId: string,
  tierPrefix: '' | '1k/' | '4k/',
  fileName: string
): Promise<Response> {
  if (!isValidSkinId(skinId) || !isValidTextureFileName(fileName)) {
    return jsonResponse({ error: 'Invalid skin ID or texture filename.' }, 400)
  }

  const bucket = env.SKIN_TEMPLATES
  if (!bucket) {
    return jsonResponse({ error: 'R2 skin storage is not configured.' }, 503)
  }

  const url = new URL(request.url)
  const isLocalDev = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (!isLocalDev) {
    const session = await getAuthSession(request, env)
    if (session.configured && session.siteUnlocked === false) {
      return jsonResponse({ error: 'Access restricted.' }, 403)
    }

    // 4K lossless masters and Icon_tga.webp are export-only: enforce sub/credit unlock
    const isExportOnlyAsset = tierPrefix === '4k/' || fileName === 'Icon_tga.webp'
    if (session.configured && isExportOnlyAsset) {
      if (!session.authenticated || !session.user) {
        return jsonResponse({ error: 'Sign in with Twitch to download skins.' }, 401)
      }
      const isStaff = Boolean(session.isAdmin || session.isArtist)
      if (!isStaff) {
        if (skinId === 'std-black' || SHARED_4K_SUB_FILES.has(fileName)) {
          if (!session.isSubscriber) {
            return jsonResponse({ error: 'Active Twitch subscription required.' }, 403)
          }
        } else {
          const skins = await listMergedSkins(env)
          const targetSkin = skins.find((s) => s.id === skinId)
          if (targetSkin && isStandardSkin(targetSkin)) {
            if (!session.isSubscriber) {
              return jsonResponse({ error: 'Active Twitch subscription required.' }, 403)
            }
          } else if (env.DB) {
            const unlockedRow = await env.DB
              .prepare(
                'SELECT id FROM skin_exports WHERE twitch_id = ?1 AND skin_id = ?2 LIMIT 1'
              )
              .bind(session.user.id, skinId)
              .first<{ id: string }>()
            if (!unlockedRow?.id) {
              return jsonResponse(
                { error: 'Unlock this skin before downloading 4K export textures.' },
                403
              )
            }
          }
        }
      }
    }
  }

  const primaryKey = `public-skins/${skinId}/${tierPrefix}${fileName}`
  const fallbackKey = tierPrefix === '1k/' ? `public-skins/${skinId}/${fileName}` : undefined
  const inferredContentType = fileName.toLowerCase().endsWith('.png')
    ? 'image/png'
    : 'image/webp'

  const served = await fetchEdgeCachedR2Object(
    bucket,
    ctx,
    primaryKey,
    fallbackKey,
    inferredContentType
  )
  return served ?? jsonResponse({ error: 'Texture not found.' }, 404)
}

function rewriteTextureUrl(
  skinId: string,
  rawUrl: unknown,
  fieldPath: string,
  uploaded2kNames: ReadonlySet<string>
): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error(`Missing texture URL at '${fieldPath}'.`)
  }
  const trimmed = rawUrl.trim()
  const cleanNoQuery = trimmed.split('?')[0].split('#')[0]
  const slashIdx = cleanNoQuery.lastIndexOf('/')
  const rawBaseName = slashIdx >= 0 ? cleanNoQuery.slice(slashIdx + 1) : cleanNoQuery

  if (!isValidTextureFileName(rawBaseName)) {
    throw new Error(
      `Invalid texture URL '${trimmed}' at '${fieldPath}' (expected <File>.webp filename).`
    )
  }

  const dotIdx = rawBaseName.lastIndexOf('.')
  const stem = rawBaseName.slice(0, dotIdx)
  const resolvedName =
    rawBaseName.endsWith('.png') && uploaded2kNames.has(`${stem}.png`)
      ? `${stem}.png`
      : `${stem}.webp`

  return `/api/skins/${skinId}/textures/${resolvedName}`
}

function rewriteOptionalTextureUrl(
  skinId: string,
  rawUrl: unknown,
  fieldPath: string,
  uploaded2kNames: ReadonlySet<string>
): string | undefined {
  if (rawUrl === undefined || rawUrl === null || rawUrl === '') {
    return undefined
  }
  return rewriteTextureUrl(skinId, rawUrl, fieldPath, uploaded2kNames)
}

function validateAndRewritePbrPart(
  skinId: string,
  raw: unknown,
  fieldPath: string,
  uploaded2kNames: ReadonlySet<string>
): SkinPbrPartManifest {
  if (!isPlainObject(raw)) {
    throw new Error(`Expected object at '${fieldPath}'.`)
  }

  const baseUrl = rewriteTextureUrl(skinId, raw.baseUrl, `${fieldPath}.baseUrl`, uploaded2kNames)
  const pbrUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.pbrUrl,
    `${fieldPath}.pbrUrl`,
    uploaded2kNames
  )
  const pbrMaskUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.pbrMaskUrl,
    `${fieldPath}.pbrMaskUrl`,
    uploaded2kNames
  )
  const colorMaskUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.colorMaskUrl,
    `${fieldPath}.colorMaskUrl`,
    uploaded2kNames
  )
  const coatAoUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.coatAoUrl,
    `${fieldPath}.coatAoUrl`,
    uploaded2kNames
  )
  const emissiveUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.emissiveUrl,
    `${fieldPath}.emissiveUrl`,
    uploaded2kNames
  )
  const normalUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.normalUrl,
    `${fieldPath}.normalUrl`,
    uploaded2kNames
  )

  if (
    typeof raw.paintable !== 'boolean' ||
    typeof raw.secondaryPaintable !== 'boolean' ||
    typeof raw.finishApplies !== 'boolean'
  ) {
    throw new Error(
      `Fields paintable, secondaryPaintable, and finishApplies must be booleans at '${fieldPath}'.`
    )
  }

  if (
    typeof raw.emissiveMode !== 'string' ||
    !VALID_PART_EMISSIVE_MODES.has(raw.emissiveMode as PartEmissiveMode)
  ) {
    throw new Error(`Invalid emissiveMode at '${fieldPath}.emissiveMode'.`)
  }

  let emissiveTrigger: PartEmissiveTrigger | undefined
  if (raw.emissiveTrigger !== undefined) {
    if (
      typeof raw.emissiveTrigger !== 'string' ||
      !VALID_PART_EMISSIVE_TRIGGERS.has(raw.emissiveTrigger as PartEmissiveTrigger)
    ) {
      throw new Error(`Invalid emissiveTrigger at '${fieldPath}.emissiveTrigger'.`)
    }
    emissiveTrigger = raw.emissiveTrigger as PartEmissiveTrigger
  }

  const part: SkinPbrPartManifest = {
    baseUrl,
    ...(pbrUrl ? { pbrUrl } : {}),
    ...(pbrMaskUrl ? { pbrMaskUrl } : {}),
    ...(colorMaskUrl ? { colorMaskUrl } : {}),
    ...(typeof raw.colorMaskHasSecondary === 'boolean'
      ? { colorMaskHasSecondary: raw.colorMaskHasSecondary }
      : {}),
    ...(coatAoUrl ? { coatAoUrl } : {}),
    ...(emissiveUrl ? { emissiveUrl } : {}),
    ...(normalUrl ? { normalUrl } : {}),
    ...(isFiniteNumber(raw.defaultRoughness) ? { defaultRoughness: raw.defaultRoughness } : {}),
    ...(isFiniteNumber(raw.defaultMetalness) ? { defaultMetalness: raw.defaultMetalness } : {}),
    ...(isFiniteNumber(raw.paintMetalnessScale)
      ? { paintMetalnessScale: raw.paintMetalnessScale }
      : {}),
    paintable: raw.paintable,
    secondaryPaintable: raw.secondaryPaintable,
    finishApplies: raw.finishApplies,
    emissiveMode: raw.emissiveMode as PartEmissiveMode,
    ...(emissiveTrigger ? { emissiveTrigger } : {}),
  }


  return part
}

function validateAndRewriteGlassPart(
  skinId: string,
  raw: unknown,
  fieldPath: string,
  uploaded2kNames: ReadonlySet<string>
): SkinGlassPartManifest {
  if (!isPlainObject(raw)) {
    throw new Error(`Expected object at '${fieldPath}'.`)
  }

  if (
    typeof raw.emissiveMode !== 'string' ||
    !VALID_GLASS_EMISSIVE_MODES.has(raw.emissiveMode as GlassEmissiveMode)
  ) {
    throw new Error(`Invalid emissiveMode at '${fieldPath}.emissiveMode'.`)
  }

  const baseUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.baseUrl,
    `${fieldPath}.baseUrl`,
    uploaded2kNames
  )
  const emissiveUrl = rewriteOptionalTextureUrl(
    skinId,
    raw.emissiveUrl,
    `${fieldPath}.emissiveUrl`,
    uploaded2kNames
  )

  return {
    ...(baseUrl ? { baseUrl } : {}),
    ...(emissiveUrl ? { emissiveUrl } : {}),
    emissiveMode: raw.emissiveMode as GlassEmissiveMode,
    ...(typeof raw.tintColor === 'string' && raw.tintColor.trim()
      ? { tintColor: raw.tintColor.trim() }
      : {}),
    ...(isFiniteNumber(raw.opacity) ? { opacity: raw.opacity } : {}),
  }
}

function validateStudioDefaults(raw: unknown): SkinStudioConfig {
  if (!isPlainObject(raw)) {
    throw new Error('Expected studio.defaults object.')
  }
  if (!isColorTuple(raw.colors)) {
    throw new Error('Invalid studio.defaults.colors tuple.')
  }
  if (typeof raw.mode !== 'string' || !VALID_COLOR_MODES.has(raw.mode as ColorMode)) {
    throw new Error('Invalid studio.defaults.mode.')
  }
  if (!isFiniteNumber(raw.angle)) {
    throw new Error('Invalid studio.defaults.angle.')
  }
  if (
    typeof raw.projection !== 'string' ||
    !VALID_PROJECTION_MODES.has(raw.projection as ProjectionMode)
  ) {
    throw new Error('Invalid studio.defaults.projection.')
  }
  if (
    typeof raw.secondaryMode !== 'string' ||
    !VALID_SECONDARY_MODES.has(raw.secondaryMode as SecondaryZoneMode)
  ) {
    throw new Error('Invalid studio.defaults.secondaryMode.')
  }
  if (typeof raw.secondaryColor !== 'string' || !raw.secondaryColor.trim()) {
    throw new Error('Invalid studio.defaults.secondaryColor.')
  }
  if (typeof raw.finish !== 'string' || !VALID_FINISH_MODES.has(raw.finish as FinishMode)) {
    throw new Error('Invalid studio.defaults.finish.')
  }
  if (!isFiniteNumber(raw.glowIntensity)) {
    throw new Error('Invalid studio.defaults.glowIntensity.')
  }

  return {
    colors: [raw.colors[0].trim(), raw.colors[1].trim()],
    mode: raw.mode as ColorMode,
    angle: raw.angle,
    projection: raw.projection as ProjectionMode,
    secondaryMode: raw.secondaryMode as SecondaryZoneMode,
    secondaryColor: raw.secondaryColor.trim(),
    finish: raw.finish as FinishMode,
    glowIntensity: raw.glowIntensity,
  }
}

function validateStudioCapabilities(raw: unknown): SkinStudioCapabilities {
  if (!isPlainObject(raw)) {
    throw new Error('Expected studio capabilities object.')
  }
  if (
    !Array.isArray(raw.valueRamp) ||
    raw.valueRamp.length !== 2 ||
    !isFiniteNumber(raw.valueRamp[0]) ||
    !isFiniteNumber(raw.valueRamp[1])
  ) {
    throw new Error('Invalid studio.valueRamp.')
  }
  if (typeof raw.supportsArtistProjection !== 'boolean') {
    throw new Error('Invalid studio.supportsArtistProjection.')
  }
  if (typeof raw.supportsGlow !== 'boolean') {
    throw new Error('Invalid studio.supportsGlow.')
  }

  let secondaryZone: SecondaryZoneCapability | null = null
  if (raw.secondaryZone !== null && raw.secondaryZone !== undefined) {
    if (!isPlainObject(raw.secondaryZone)) {
      throw new Error('Invalid studio.secondaryZone.')
    }
    const label = typeof raw.secondaryZone.label === 'string' ? raw.secondaryZone.label.trim() : ''
    if (!label || !Array.isArray(raw.secondaryZone.modes) || raw.secondaryZone.modes.length === 0) {
      throw new Error('studio.secondaryZone requires a label and non-empty modes array.')
    }
    const modes: SecondaryZoneMode[] = []
    for (const mode of raw.secondaryZone.modes) {
      if (typeof mode !== 'string' || !VALID_SECONDARY_MODES.has(mode as SecondaryZoneMode)) {
        throw new Error(`Invalid secondary zone mode '${String(mode)}'.`)
      }
      modes.push(mode as SecondaryZoneMode)
    }

    let modeLabels: Partial<Record<SecondaryZoneMode, string>> | undefined
    if (isPlainObject(raw.secondaryZone.modeLabels)) {
      modeLabels = {}
      for (const [k, v] of Object.entries(raw.secondaryZone.modeLabels)) {
        if (VALID_SECONDARY_MODES.has(k as SecondaryZoneMode) && typeof v === 'string' && v.trim()) {
          modeLabels[k as SecondaryZoneMode] = v.trim()
        }
      }
    }

    secondaryZone = {
      label,
      modes,
      ...(modeLabels ? { modeLabels } : {}),
    }
  }

  if (!Array.isArray(raw.allowedFinishes) || raw.allowedFinishes.length === 0) {
    throw new Error('studio.allowedFinishes must be a non-empty array.')
  }
  const allowedFinishes: FinishMode[] = []
  for (const finish of raw.allowedFinishes) {
    if (typeof finish !== 'string' || !VALID_FINISH_MODES.has(finish as FinishMode)) {
      throw new Error(`Invalid finish mode '${String(finish)}' in studio.allowedFinishes.`)
    }
    allowedFinishes.push(finish as FinishMode)
  }

  let finishLabels: Partial<Record<FinishMode, string>> | undefined
  if (isPlainObject(raw.finishLabels)) {
    finishLabels = {}
    for (const [k, v] of Object.entries(raw.finishLabels)) {
      if (VALID_FINISH_MODES.has(k as FinishMode) && typeof v === 'string' && v.trim()) {
        finishLabels[k as FinishMode] = v.trim()
      }
    }
  }

  return {
    valueRamp: [raw.valueRamp[0], raw.valueRamp[1]],
    supportsArtistProjection: raw.supportsArtistProjection,
    secondaryZone,
    allowedFinishes,
    ...(finishLabels ? { finishLabels } : {}),
    supportsGlow: raw.supportsGlow,
    defaults: validateStudioDefaults(raw.defaults),
  }
}

function validatePresets(raw: unknown): SkinColorPreset[] {
  if (!Array.isArray(raw)) {
    throw new Error('manifest.presets must be an array.')
  }
  const presets: SkinColorPreset[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (
      !isPlainObject(item) ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      !isColorTuple(item.colors)
    ) {
      throw new Error(`Invalid color preset at presets[${i}].`)
    }
    presets.push({
      name: item.name.trim(),
      colors: [item.colors[0].trim(), item.colors[1].trim()],
    })
  }
  return presets
}

function isValidExportLayerFileName(fileName: string): boolean {
  return EXPORT_LAYER_FILE_PATTERN.test(fileName)
}

function validateExportSpec(skinId: string, raw: unknown): SkinExportSpec {
  if (!isPlainObject(raw) || !Array.isArray(raw.layers) || raw.layers.length === 0) {
    throw new Error('manifest.exportSpec.layers must be a non-empty array.')
  }

  const layers: SkinExportLayerRule[] = []
  for (let i = 0; i < raw.layers.length; i++) {
    const item = raw.layers[i]
    if (!isPlainObject(item)) {
      throw new Error(`Invalid export layer at exportSpec.layers[${i}].`)
    }
    if (typeof item.fileName !== 'string' || !isValidExportLayerFileName(item.fileName)) {
      throw new Error(`Invalid export layer fileName at exportSpec.layers[${i}].`)
    }
    if (
      typeof item.transform !== 'string' ||
      !VALID_LAYER_TRANSFORMS.has(item.transform as SkinExportLayerRule['transform'])
    ) {
      throw new Error(`Invalid export layer transform at exportSpec.layers[${i}].`)
    }

    let maskFileName: string | undefined
    if (item.maskFileName !== undefined && item.maskFileName !== null && item.maskFileName !== '') {
      if (typeof item.maskFileName !== 'string' || !isValidExportLayerFileName(item.maskFileName)) {
        throw new Error(`Invalid maskFileName at exportSpec.layers[${i}].`)
      }
      maskFileName = item.maskFileName
    }

    let secondaryMaskFileName: string | undefined
    if (
      item.secondaryMaskFileName !== undefined &&
      item.secondaryMaskFileName !== null &&
      item.secondaryMaskFileName !== ''
    ) {
      if (
        typeof item.secondaryMaskFileName !== 'string' ||
        !isValidExportLayerFileName(item.secondaryMaskFileName)
      ) {
        throw new Error(`Invalid secondaryMaskFileName at exportSpec.layers[${i}].`)
      }
      secondaryMaskFileName = item.secondaryMaskFileName
    }

    layers.push({
      fileName: item.fileName,
      transform: item.transform as SkinExportLayerRule['transform'],
      ...(maskFileName ? { maskFileName } : {}),
      ...(secondaryMaskFileName ? { secondaryMaskFileName } : {}),
    })
  }

  return {
    r2TemplateKey: `templates/${skinId}/master.zip`,
    layers,
  }
}

function validateAndFinalizeManifest(
  rawJson: string,
  uploaded2kNames: ReadonlySet<string>
): SkinManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new Error('manifest field is not valid JSON.')
  }

  if (!isPlainObject(parsed)) {
    throw new Error('manifest must be a JSON object.')
  }

  const id = typeof parsed.id === 'string' ? parsed.id.trim() : ''
  if (!isValidSkinId(id)) {
    throw new Error(
      "Invalid skin id (must be 3-48 lowercase alphanumeric characters or hyphens, matching '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$')."
    )
  }

  const name = typeof parsed.name === 'string' ? parsed.name.trim() : ''
  if (!name || name.length > 80) {
    throw new Error('manifest.name must be a non-empty string up to 80 characters.')
  }

  const artist = typeof parsed.artist === 'string' ? parsed.artist.trim() : ''
  if (!artist || artist.length > 80) {
    throw new Error('manifest.artist must be a non-empty string up to 80 characters.')
  }

  let modelUrl = STADIUM_CAR_MODEL_URL
  if (typeof parsed.modelUrl === 'string' && parsed.modelUrl.trim()) {
    const candidateModelUrl = parsed.modelUrl.trim()
    if (!candidateModelUrl.startsWith('/models/') || candidateModelUrl.includes('..')) {
      throw new Error("manifest.modelUrl must be a local '/models/...' asset path.")
    }
    modelUrl = candidateModelUrl
  }

  if (!isPlainObject(parsed.parts)) {
    throw new Error('manifest.parts is required.')
  }

  const skinPart = validateAndRewritePbrPart(id, parsed.parts.skin, 'parts.skin', uploaded2kNames)
  const detailsPart =
    parsed.parts.details !== undefined && parsed.parts.details !== null
      ? validateAndRewritePbrPart(id, parsed.parts.details, 'parts.details', uploaded2kNames)
      : undefined
  const wheelsPart =
    parsed.parts.wheels !== undefined && parsed.parts.wheels !== null
      ? validateAndRewritePbrPart(id, parsed.parts.wheels, 'parts.wheels', uploaded2kNames)
      : undefined
  const glassPart =
    parsed.parts.glass !== undefined && parsed.parts.glass !== null
      ? validateAndRewriteGlassPart(id, parsed.parts.glass, 'parts.glass', uploaded2kNames)
      : undefined

  const studio = validateStudioCapabilities(parsed.studio)
  const presets = validatePresets(parsed.presets)
  const exportSpec = validateExportSpec(id, parsed.exportSpec)
  const thumbnailUrl = rewriteOptionalTextureUrl(
    id,
    parsed.thumbnailUrl,
    'thumbnailUrl',
    uploaded2kNames
  )

  const finalized: SkinManifest = {
    id,
    name,
    artist,
    modelUrl,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    hasLowResTextures: true,
    isLocalPreview: undefined,
    parts: {
      skin: skinPart,
      ...(detailsPart ? { details: detailsPart } : {}),
      ...(wheelsPart ? { wheels: wheelsPart } : {}),
      ...(glassPart ? { glass: glassPart } : {}),
    },
    studio,
    presets,
    exportSpec,
  }

  // Delete undefined key so serialized manifest JSON stays clean
  delete finalized.isLocalPreview
  return finalized
}

function normalizeFormTextureFileName(rawSuffix: string, uploadedFile: File): string {
  if (isValidTextureFileName(rawSuffix)) {
    return rawSuffix
  }
  if (BARE_TEXTURE_STEM_PATTERN.test(rawSuffix)) {
    const ext = uploadedFile.name?.toLowerCase().endsWith('.png') ? '.png' : '.webp'
    const candidate = `${rawSuffix}${ext}`
    if (isValidTextureFileName(candidate)) {
      return candidate
    }
  }
  throw new Error(
    `Invalid texture field filename '${rawSuffix}' (expected <Name>.webp or <Name>.png).`
  )
}

export async function handleAdminUploadSkin(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const session = await getAuthSession(request, env)
  if (!session.authenticated) {
    return jsonResponse({ error: 'Authentication required.' }, 401)
  }
  if (!session.isAdmin) {
    return jsonResponse({ error: 'Admin privileges required.' }, 403)
  }

  const db = env.DB
  const bucket = env.SKIN_TEMPLATES
  if (!db || !bucket) {
    return jsonResponse(
      { error: 'Cloudflare D1 and R2 storage bindings are not configured yet.' },
      503
    )
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return jsonResponse({ error: 'Expected multipart/form-data upload payload.' }, 400)
  }

  const rawManifest = formData.get('manifest')
  if (typeof rawManifest !== 'string' || !rawManifest.trim()) {
    return jsonResponse({ error: "Missing required 'manifest' JSON string field." }, 400)
  }

  const tex2kFiles = new Map<string, File>()
  const tex1kFiles = new Map<string, File>()

  try {
    for (const [fieldName, value] of formData.entries()) {
      if (fieldName === 'manifest' || fieldName === 'templateZip') {
        continue
      }
      if (fieldName.startsWith('tex2k_')) {
        if (!(value instanceof File)) {
          return jsonResponse({ error: `Field '${fieldName}' must be a File.` }, 400)
        }
        if (value.size <= 0 || value.size > MAX_PREVIEW_TEXTURE_BYTES) {
          return jsonResponse(
            { error: `Texture '${fieldName}' must be non-empty and <= 25 MiB.` },
            400
          )
        }
        const fileName = normalizeFormTextureFileName(fieldName.slice('tex2k_'.length), value)
        tex2kFiles.set(fileName, value)
      } else if (fieldName.startsWith('tex1k_')) {
        if (!(value instanceof File)) {
          return jsonResponse({ error: `Field '${fieldName}' must be a File.` }, 400)
        }
        if (value.size <= 0 || value.size > MAX_PREVIEW_TEXTURE_BYTES) {
          return jsonResponse(
            { error: `Texture '${fieldName}' must be non-empty and <= 25 MiB.` },
            400
          )
        }
        const fileName = normalizeFormTextureFileName(fieldName.slice('tex1k_'.length), value)
        tex1kFiles.set(fileName, value)
      }
    }
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Invalid texture upload field.' },
      400
    )
  }

  if (tex2kFiles.size === 0) {
    return jsonResponse(
      { error: "At least one 'tex2k_<FileName>' preview texture is required." },
      400
    )
  }

  let finalizedManifest: SkinManifest
  try {
    finalizedManifest = validateAndFinalizeManifest(rawManifest, new Set(tex2kFiles.keys()))
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Invalid skin manifest.' },
      400
    )
  }

  const skinId = finalizedManifest.id

  const cache = caches.default

  try {
    for (const [fileName, file] of tex2kFiles.entries()) {
      const contentType = fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/webp'
      const r2Key = `public-skins/${skinId}/${fileName}`
      await bucket.put(r2Key, file.stream(), {
        httpMetadata: { contentType },
      })
      await cache
        .delete(new Request(`${INTERNAL_EDGE_CACHE_ORIGIN}/${r2Key}`, { method: 'GET' }))
        .catch(() => false)
    }

    for (const [fileName, file] of tex1kFiles.entries()) {
      const contentType = fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/webp'
      const r2Key = `public-skins/${skinId}/1k/${fileName}`
      await bucket.put(r2Key, file.stream(), {
        httpMetadata: { contentType },
      })
      await cache
        .delete(new Request(`${INTERNAL_EDGE_CACHE_ORIGIN}/${r2Key}`, { method: 'GET' }))
        .catch(() => false)
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        message: 'failed storing skin preview textures in R2',
        skinId,
        error: err instanceof Error ? err.message : String(err),
      })
    )
    return jsonResponse({ error: 'Failed to store skin textures in R2.' }, 500)
  }

  const nowIso = new Date().toISOString()
  const manifestJson = JSON.stringify(finalizedManifest)

  try {
    await db
      .prepare(
        `INSERT INTO skins (id, name, artist, manifest_json, published, created_by_twitch_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           artist = excluded.artist,
           manifest_json = excluded.manifest_json,
           published = 1,
           updated_at = excluded.updated_at`
      )
      .bind(
        finalizedManifest.id,
        finalizedManifest.name,
        finalizedManifest.artist,
        manifestJson,
        session.user?.id ?? null,
        nowIso
      )
      .run()
  } catch (err) {
    console.error(
      JSON.stringify({
        message: 'failed upserting skin manifest in D1',
        skinId,
        error: err instanceof Error ? err.message : String(err),
      })
    )
    return jsonResponse(
      {
        error:
          'Failed to save skin manifest in D1. Ensure database migrations (0001_init.sql) have been applied.',
      },
      500
    )
  }

  invalidateMergedSkinsCache()
  return jsonResponse({
    ok: true,
    skin: finalizedManifest,
  })
}

export async function handleAdminDeleteSkin(
  request: Request,
  env: WorkerEnv,
  skinId: string
): Promise<Response> {
  const session = await getAuthSession(request, env)
  const url = new URL(request.url)
  const isLocalDevUnconfigured =
    !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
    return jsonResponse({ error: 'Admin privileges required.' }, 403)
  }
  if (!isValidSkinId(skinId)) {
    return jsonResponse({ error: 'Invalid skin ID.' }, 400)
  }

  if (env.DB) {
    try {
      await env.DB.prepare('DELETE FROM skins WHERE id = ?1').bind(skinId).run()
    } catch (err) {
      console.error(
        JSON.stringify({
          message: 'failed deleting skin from D1',
          skinId,
          error: err instanceof Error ? err.message : String(err),
        })
      )
      return jsonResponse({ error: 'Failed to delete skin from database.' }, 500)
    }
  }

  invalidateMergedSkinsCache()

  if (env.SKIN_TEMPLATES) {
    try {
      await env.SKIN_TEMPLATES.delete(`templates/${skinId}/master.zip`)
      const listed = await env.SKIN_TEMPLATES.list({ prefix: `public-skins/${skinId}/` })
      if (listed.objects.length > 0) {
        await env.SKIN_TEMPLATES.delete(listed.objects.map((o) => o.key))
      }
    } catch {
      // Non-fatal cleanup error
    }
  }

  return jsonResponse({ ok: true, deletedId: skinId })
}
