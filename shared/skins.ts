export type ColorMode = 'gradient' | 'solid'

export type ProjectionMode = 'artist' | 'hybrid' | 'spatial3d'

export type SecondaryZoneMode = 'default' | 'carbon' | 'custom'

export type FinishMode = 'authored' | 'pearlescent' | 'satin'

export type PartEmissiveMode = 'none' | 'tint' | 'authored' | 'hybrid'

export type PartEmissiveTrigger = 'authored' | 'brake'

export type GlassEmissiveMode = 'none' | 'tint' | 'authored' | 'gear-hud-6seg'

export type QualityTier = 'lite' | 'high'

export type QualityPreference = 'auto' | QualityTier

export type SkinCatalogTier = 'custom' | 'standard'

export type StandardSkinVariant = 'black' | 'white'

export interface StandardSkinFamily {
  id: string
  name: string
  artist: string
  colors: [string, string]
  extraColor?: string
  /** Set when a Standard family has a single fixed finish rather than Black/White variants. */
  singleSkinId?: string
  blackSkinId: string
  whiteSkinId: string
  blackPreviewUrl: string
  whitePreviewUrl: string
}

export interface SkinStudioConfig {
  driverName?: string
  colors: [string, string]
  mode: ColorMode
  angle: number
  projection: ProjectionMode
  secondaryMode: SecondaryZoneMode
  secondaryColor: string
  finish: FinishMode
  glowIntensity: number
}

export interface SkinColorPreset {
  name: string
  colors: [string, string]
}



export interface SkinPbrPartManifest {
  /** Base albedo or grayscale artist value-ramp texture (*_B.webp). */
  baseUrl: string
  /**
   * Optional standard Trackmania opaque RGB roughness/metallic map (*_R.webp):
   * R = roughness, G = metalness. Avoids RGBA alpha=0 WebP RGB-discard quirks when paired with colorMaskUrl.
   */
  pbrUrl?: string
  /**
   * Optional packed PBR + zone mask (*_Mask.webp):
   * R = roughness, G = metalness, B = fallback paintMask, A = fallback secondaryMask.
   */
  pbrMaskUrl?: string
  /**
   * Optional dedicated artist color mask (*_ColorMask.webp):
   * R = primary/gradient paintMask (overrides pbrMask.B when supplied),
   * G = optional secondary zone mask (overrides pbrMask.A when colorMaskHasSecondary is true).
   */
  colorMaskUrl?: string
  colorMaskHasSecondary?: boolean
  /**
   * Optional clearcoat roughness + AO + preserve mask (*_CoatAO.webp):
   * R = clearcoatRoughness, G = ambientOcclusion, B = preserveMask (locks authored base albedo).
   */
  coatAoUrl?: string
  /** Optional illumination texture (*_I.webp). */
  emissiveUrl?: string
  /** Optional OpenGL tangent-space normal map (*_N.webp). */
  normalUrl?: string
  /** Optional grayscale dirt mask (*_DirtMask.webp) packed into exported .zip archives. */
  dirtMaskUrl?: string
  /** Scalar fallback roughness when pbrMaskUrl and pbrUrl are omitted (default 0.5). */
  defaultRoughness?: number
  /** Scalar fallback metalness when pbrMaskUrl and pbrUrl are omitted (default 0.0). */
  defaultMetalness?: number
  /** Metalness multiplier applied inside painted regions (default 0.52; 1.0 preserves full artist metalness). */
  paintMetalnessScale?: number
  /** Whether user primary/gradient paint applies to this part's paintMask. */
  paintable: boolean
  /** Whether secondary zone customization (carbon/custom color) applies to this part's secondaryMask. */
  secondaryPaintable: boolean
  /** Whether finish modes (pearlescent/satin/iridescence) modify this part. */
  finishApplies: boolean
  /** How *_I illumination is colored on this part. */
  emissiveMode: PartEmissiveMode
  /** Optional override controlling when *_I lights up ('brake' maps body pattern glow to code 3). */
  emissiveTrigger?: PartEmissiveTrigger
}

export interface SkinGlassPartManifest {
  /** Optional glass base/decal texture (Glass_B.webp / Glass_D.webp). */
  baseUrl?: string
  /** Optional glass illumination texture (Glass_I.webp). */
  emissiveUrl?: string
  emissiveMode: GlassEmissiveMode
  /** Base glass tint hex color when baseUrl is omitted (default '#0a0f12'). */
  tintColor?: string
  /** Base glass opacity (default 0.64). */
  opacity?: number
}

export interface SecondaryZoneCapability {
  label: string
  modes: ReadonlyArray<SecondaryZoneMode>
  modeLabels?: Partial<Record<SecondaryZoneMode, string>>
}

export interface SkinStudioCapabilities {
  /**
   * [low, high] sRGB luminance ramp mapping an artist's B&W base texture into [0..1] gradient t.
   * Standard full-range templates use [0.0, 1.0].
   */
  valueRamp: [number, number]
  /** Whether the base texture carries an artist-painted grayscale gradient suitable for 'artist'/'hybrid' projection. */
  supportsArtistProjection: boolean
  /** Optional secondary recolorable zone (null when the skin has no secondary customizable zone). */
  secondaryZone: SecondaryZoneCapability | null
  /** Allowed finish modes for painted areas (hide picker when <= 1). */
  allowedFinishes: ReadonlyArray<FinishMode>
  /** Optional per-skin display labels for finish buttons (e.g. 'Flake' vs 'Original'). */
  finishLabels?: Partial<Record<FinishMode, string>>
  /** Whether the skin has customizable illumination controlled by the Glow slider. */
  supportsGlow: boolean
  /** Initial studio controls when selecting or resetting this skin. */
  defaults: SkinStudioConfig
}

export interface SkinExportLayerRule {
  /** Entry filename inside the private 4K master template ZIP in R2 (e.g. 'Skin_B.png'). */
  fileName: string
  /** 'static' copies compressed ZIP bytes verbatim without decoding 4K RGBA in the Worker. */
  transform: 'static' | 'paint-albedo' | 'emissive-tint'
  /** Optional 4K artist color mask filename inside the template ZIP constraining 'paint-albedo'. */
  maskFileName?: string
  /** Optional 4K secondary zone mask filename inside the template ZIP. */
  secondaryMaskFileName?: string
}

export interface SkinExportSpec {
  /** Object key inside the private SKIN_TEMPLATES R2 bucket. */
  r2TemplateKey: string
  /** Declarative per-file export rules for server-side Trackmania .zip generation. */
  layers: ReadonlyArray<SkinExportLayerRule>
}

export interface SkinManifest {
  id: string
  name: string
  artist: string
  /** glTF vehicle mesh path (defaults to '/models/stadium-car.glb'). */
  modelUrl: string
  /** Optional preview thumbnail URL. */
  thumbnailUrl?: string
  /** Whether 1024x1024 '/1k/' texture variants exist alongside the default 2048x2048 preview maps. */
  hasLowResTextures?: boolean
  /** Whether lossless 4096x4096 '/4k/' master export textures exist for Skin and Details. */
  has4kExportTextures?: boolean
  /** True when loaded temporarily in the browser from a local .zip file before publishing. */
  isLocalPreview?: boolean
  /** Catalog tier: 'custom' (credit-unlocked studio customizer) or 'standard' (subscriber-included preset). */
  tier?: SkinCatalogTier
  /** Standard skin family ID when tier === 'standard'. */
  standardFamilyId?: string
  /** Standard skin chassis variant ('black' | 'white') when tier === 'standard'. */
  standardVariant?: StandardSkinVariant
  /** Exact .zip download filename for pre-authored Standard skins. */
  downloadFileName?: string
  /** Lossless 500x500 WebP URL used to reconstruct LTW's original Icon.tga in .zip downloads. */
  iconTgaWebpUrl?: string
  /** Optional custom horn audio URL (e.g. '/textures/skins/std-shared/horn.wav') packed into .zip downloads. */
  hornUrl?: string
  parts: {
    skin: SkinPbrPartManifest
    details?: SkinPbrPartManifest
    wheels?: SkinPbrPartManifest
    glass?: SkinGlassPartManifest
  }
  studio: SkinStudioCapabilities
  presets: ReadonlyArray<SkinColorPreset>
  exportSpec: SkinExportSpec
}

export interface AuthUserSummary {
  id: string
  login: string
  displayName: string
  avatarUrl?: string
}

export type UserRole = 'admin' | 'artist' | 'user'

export type SiteAccessMode = 'staff' | 'subscribers' | 'public'

export function isSiteAccessMode(value: unknown): value is SiteAccessMode {
  return value === 'staff' || value === 'subscribers' || value === 'public'
}

export interface StaffRoleMember {
  twitchKey: string
  login: string
  displayName?: string
  role: 'admin' | 'artist'
  hardcoded?: boolean
  updatedAt?: string
}

export interface AuthSessionResponse {
  configured: boolean
  authenticated: boolean
  user: AuthUserSummary | null
  role?: UserRole
  isSubscriber: boolean
  subTier?: string | null
  credits?: number
  isAdmin: boolean
  isArtist?: boolean
  accessMode?: SiteAccessMode
  siteUnlocked?: boolean
  storageConfigured: boolean
}

export interface SkinsApiResponse {
  defaultSkinId: string
  skins: SkinManifest[]
  standardFamilies?: StandardSkinFamily[]
}

export interface ExportStatusResponse {
  enabled: boolean
  skinId: string
  skinName: string
  artist: string
  authenticated: boolean
  isSubscriber: boolean
  credits: number
  alreadyUnlocked: boolean
  isAdmin: boolean
  isArtist?: boolean
  storageConfigured: boolean
  templateAvailable: boolean
  reason?: string
}

export interface BroadcasterSyncStatus {
  connected: boolean
  broadcasterLogin: string | null
  linkedAt: string | null
  lastSyncedAt: string | null
  activeSubCount: number | null
}

export const STADIUM_CAR_MODEL_URL = '/models/stadium-car.glb'



export const DEFAULT_STUDIO_PRESETS: ReadonlyArray<SkinColorPreset> = [
  { name: 'Sami classic', colors: ['#D9F99D', '#39D98A'] },
  { name: 'After hours', colors: ['#B8A4FF', '#5A6CFF'] },
  { name: 'Heatwave', colors: ['#FFCB74', '#FF705E'] },
  { name: 'Glacier', colors: ['#A6F5ED', '#4B9DEB'] },
  { name: 'Neon dusk', colors: ['#F472B6', '#38BDF8'] },
]

export const STANDARD_SKIN_FAMILIES: ReadonlyArray<StandardSkinFamily> = []

export function isStandardSkin(skin: SkinManifest | null | undefined): boolean {
  return skin?.tier === 'standard'
}

// The game amplifies brake RGB much more than the original continuous glow.
export const BRAKE_CONTOUR_GAIN = 0.4
// Pale ink keeps Topo Flow readable even when the brake layer is off.
export const TOPO_CONTOUR_WHITE = 0.23

export function resolvePartEmissiveTrigger(
  skinId: string,
  partPrefix: 'Skin' | 'Details' | 'Wheels',
  part: SkinPbrPartManifest
): PartEmissiveTrigger {
  if (part.emissiveTrigger) return part.emissiveTrigger
  if (skinId === 'ltw-topo' && partPrefix === 'Skin') return 'brake'
  return 'authored'
}

export function getStandardFamilyById(
  familyId: string | null | undefined,
  families: ReadonlyArray<StandardSkinFamily> = STANDARD_SKIN_FAMILIES
): StandardSkinFamily | undefined {
  if (!familyId) return undefined
  return families.find((fam) => fam.id === familyId)
}

export function resolveStandardFamilySkinId(
  family: StandardSkinFamily,
  variant: StandardSkinVariant
): string {
  return family.singleSkinId ?? (variant === 'black' ? family.blackSkinId : family.whiteSkinId)
}

/**
 * Open-source procedural demo skin shipped in public/textures/skins/apex-demo/ so contributors
 * can run `npm run dev` locally without private subscriber skin archives.
 * Production loads Samifying's full artist catalog from Cloudflare R2 (`catalog/ltw-catalog.json`).
 */
export const SKIN_CATALOG: ReadonlyArray<SkinManifest> = [
  {
    id: 'apex-demo',
    name: 'Apex Demo',
    artist: 'Demo Template',
    modelUrl: STADIUM_CAR_MODEL_URL,
    hasLowResTextures: true,
    has4kExportTextures: false,
    tier: 'custom',
    parts: {
      skin: {
        baseUrl: '/textures/skins/apex-demo/Skin_B.webp',
        pbrMaskUrl: '/textures/skins/apex-demo/Skin_Mask.webp',
        colorMaskUrl: '/textures/skins/apex-demo/Skin_ColorMask.webp',
        emissiveUrl: '/textures/skins/apex-demo/Skin_I.webp',
        paintMetalnessScale: 0.52,
        paintable: true,
        secondaryPaintable: false,
        finishApplies: true,
        emissiveMode: 'tint',
      },
    },
    studio: {
      valueRamp: [0.45, 0.96],
      supportsArtistProjection: true,
      secondaryZone: null,
      allowedFinishes: ['authored', 'pearlescent', 'satin'],
      supportsGlow: true,
      defaults: {
        colors: ['#D9F99D', '#39D98A'],
        mode: 'gradient',
        angle: 135,
        projection: 'hybrid',
        secondaryMode: 'default',
        secondaryColor: '#232A27',
        finish: 'authored',
        glowIntensity: 1.0,
      },
    },
    presets: DEFAULT_STUDIO_PRESETS,
    exportSpec: {
      r2TemplateKey: 'templates/apex-demo/master.zip',
      layers: [
        { fileName: 'Skin_B.png', transform: 'paint-albedo', maskFileName: 'Skin_ColorMask.png' },
        { fileName: 'Skin_I.png', transform: 'emissive-tint' },
        { fileName: 'Skin_R.png', transform: 'static' },
      ],
    },
  },
]

export const DEFAULT_SKIN_ID = SKIN_CATALOG[0].id

export function getSkinById(
  id: string | null | undefined,
  catalog: ReadonlyArray<SkinManifest> = SKIN_CATALOG
): SkinManifest | undefined {
  if (!id) return undefined
  return catalog.find((skin) => skin.id === id)
}

export function resolveSkinOrDefault(
  id: string | null | undefined,
  catalog: ReadonlyArray<SkinManifest> = SKIN_CATALOG
): SkinManifest {
  return getSkinById(id, catalog) ?? catalog[0] ?? SKIN_CATALOG[0]
}

export function slugifyPresetName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function findPresetBySlug(
  skin: SkinManifest,
  presetSlug: string | null | undefined
): SkinColorPreset | undefined {
  if (!presetSlug) return undefined
  const normalized = slugifyPresetName(presetSlug)
  return skin.presets.find((preset) => slugifyPresetName(preset.name) === normalized)
}

const SKIN_TEXTURE_CACHE_REV = '4k5'

const HAS_4K_VARIANT_RE = /^(Skin_(B|ColorMask|I|Mask)|Details_(B|ColorMask|I|Mask|N))\.webp$/

function withTextureCacheRev(url: string): string {
  if (url.startsWith('blob:') || url.startsWith('data:') || url.includes('?')) return url
  return `${url}?v=${SKIN_TEXTURE_CACHE_REV}`
}

/**
 * Resolves a 2K skin texture URL to its '/1k/' counterpart on 'lite' or keeps 2K on 'high'
 * (4K lossless masters are reserved strictly for unlocked .zip exports via resolve4kExportTextureUrl).
 * Leaves blob:/data: URLs (local in-browser .zip previews) untouched.
 */
export function resolveSkinTextureUrl(
  url: string,
  tier: QualityTier,
  hasLowRes?: boolean,
  _has4k?: boolean
): string {
  if (url.startsWith('blob:') || url.startsWith('data:')) return url
  const slashIdx = url.lastIndexOf('/')
  if (slashIdx < 0) return withTextureCacheRev(url)
  if (tier === 'lite' && hasLowRes) {
    return withTextureCacheRev(`${url.slice(0, slashIdx)}/1k${url.slice(slashIdx)}`)
  }
  return withTextureCacheRev(url)
}

export function resolve4kExportTextureUrl(url: string, has4k?: boolean): string {
  if (url.startsWith('blob:') || url.startsWith('data:')) return url
  if (!has4k) return withTextureCacheRev(url)
  const slashIdx = url.lastIndexOf('/')
  if (slashIdx < 0) return withTextureCacheRev(url)
  const fileName = url.slice(slashIdx + 1).split('?')[0]
  if (!HAS_4K_VARIANT_RE.test(fileName)) return withTextureCacheRev(url)
  return withTextureCacheRev(`${url.slice(0, slashIdx)}/4k${url.slice(slashIdx)}`)
}

/**
 * Clamp/adapt an existing user config when switching between skins with different capabilities.
 */
export function adaptConfigToSkin(current: SkinStudioConfig, targetSkin: SkinManifest): SkinStudioConfig {
  const { studio } = targetSkin

  let projection = current.projection
  if (!studio.supportsArtistProjection && (projection === 'artist' || projection === 'hybrid')) {
    projection = 'spatial3d'
  }

  let secondaryMode: SecondaryZoneMode = 'default'
  if (studio.secondaryZone && studio.secondaryZone.modes.includes(current.secondaryMode)) {
    secondaryMode = current.secondaryMode
  }

  const finish = studio.allowedFinishes.includes(current.finish)
    ? current.finish
    : (studio.allowedFinishes[0] ?? 'authored')

  const glowIntensity = studio.supportsGlow ? current.glowIntensity : 1.0

  return {
    ...current,
    projection,
    secondaryMode,
    finish,
    glowIntensity,
  }
}
