export type {
  AuthSessionResponse,
  AuthUserSummary,
  BroadcasterSyncStatus,
  ColorMode,
  ExportStatusResponse,
  FinishMode,
  GlassEmissiveMode,
  PartEmissiveMode,
  ProjectionMode,
  QualityPreference,
  QualityTier,
  SecondaryZoneCapability,
  SecondaryZoneMode,
  SiteAccessMode,
  SkinCatalogTier,
  SkinColorPreset,
  SkinGlassPartManifest,
  SkinManifest,
  SkinPbrPartManifest,
  SkinsApiResponse,
  SkinStudioCapabilities,
  SkinStudioConfig,
  StaffRoleMember,
  StandardSkinFamily,
  StandardSkinVariant,
  UserRole,
} from '../../shared/skins'

export type CameraPreset = 'hero' | 'garage' | 'pair' | 'lineup' | 'front' | 'side' | 'cockpit' | 'top' | 'rear' | 'underbody' | 'wide' | 'stadium'

export type StadiumMood = 'sunrise' | 'day' | 'sunset' | 'night'

export interface MapCameraPresetOverride {
  pos: [number, number, number]
  target: [number, number, number]
  fov?: number
}

export interface MapPointLightConfig {
  pos: [number, number, number]
  color: string
  intensity: number
  distance: number
  decay?: number
}

export interface MapFogConfig {
  color: string
  horizonGlowColor?: string
  zenithColor?: string
  density: number
  skyIntensity?: number
  cloudsOpacity?: number
}

export interface MapLightingConfig {
  sunColor?: string
  sunIntensity?: number
  hemiSky?: string
  hemiGround?: string
  hemiIntensity?: number
  bloomStrength?: number
  exposure?: number
}

export interface MapMetaConfig {
  id: string
  name: string
  uid?: string
  author?: string
  decoration?: string
  noStadium?: boolean
  defaultMood?: StadiumMood
  carSpawn?: [number, number, number]
  carYaw?: number
  carPitch?: number
  carRoll?: number
  chasmDir?: [number, number, number]
  fog?: MapFogConfig
  lighting?: MapLightingConfig
  cameraPresets?: Partial<Record<CameraPreset, MapCameraPresetOverride>>
  lights?: MapPointLightConfig[]
  mapUrl?: string
}

