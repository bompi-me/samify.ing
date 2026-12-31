import type { StadiumMood } from '../types/studio'

export interface MoodPresetConfig {
  envUrl: string
  skyUrl: string
  skyFallbackTop: string
  skyFallbackHorizon: string
  skyBgIntensity: number
  envIntensity: number
  fogColor: string
  fogDensity: number
  sunColor: string
  sunIntensity: number
  sunPos: [number, number, number]
  hemiSky: string
  hemiGround: string
  hemiIntensity: number
  bloomStrength: number
  exposure: number
  emissiveBoost: number
  waterColor: string
  podiumSpotIntensity: number
  podiumFillIntensity: number
  lampPointIntensity: number
  mapLampEmissive: number
  trackBorderEmissive: number
  stadiumScreenEmissive: number
  stadiumLightEmissive: number
  searchlightBeamOpacity: number
  searchlightBeamColor: string
  cloudColor: string
  cloudOpacity: number
  moonOpacity: number
  contactShadowOpacity: number
}

// Calibrated directly from Nadeo's Trackmania 2020 GameData\Stadium\Media\Moods\{Sunrise,Day,Sunset,Night}\Mood.MoodSetting.xml
// and exact BC6H_UF16 EnvCubicHdr.dds / SkyColor.dds sun vectors
export const MOOD_PRESETS: Record<StadiumMood, MoodPresetConfig> = {
  sunrise: {
    envUrl: '/textures/moods/sunrise_env.hdr',
    skyUrl: '/textures/moods/sunrise_sky.hdr',
    skyFallbackTop: '#4f6d9a',
    skyFallbackHorizon: '#e5be90',
    skyBgIntensity: 1.0,
    envIntensity: 1.08,
    fogColor: '#98a6ba',
    fogDensity: 0.00013,
    sunColor: '#ffd28e',
    sunIntensity: 3.05,
    sunPos: [-1.7, 24.4, 97.0],
    hemiSky: '#9db6da',
    hemiGround: '#4e5948',
    hemiIntensity: 1.06,
    bloomStrength: 0.21,
    exposure: 1.04,
    emissiveBoost: 1.05,
    waterColor: '#218eb8',
    podiumSpotIntensity: 0.0,
    podiumFillIntensity: 0.0,
    lampPointIntensity: 2.0,
    mapLampEmissive: 0.55,
    trackBorderEmissive: 0.65,
    stadiumScreenEmissive: 0.86,
    stadiumLightEmissive: 0.55,
    searchlightBeamOpacity: 0.0,
    searchlightBeamColor: '#ffe7c8',
    cloudColor: '#fff2df',
    cloudOpacity: 0.68,
    moonOpacity: 0.0,
    contactShadowOpacity: 0.45,
  },
  day: {
    envUrl: '/textures/moods/day_env.hdr',
    skyUrl: '/textures/moods/day_sky.hdr',
    skyFallbackTop: '#3a6eb8',
    skyFallbackHorizon: '#9ec8f2',
    skyBgIntensity: 1.0,
    envIntensity: 1.12,
    fogColor: '#bed9f5',
    fogDensity: 0.00005,
    sunColor: '#ffeed4',
    sunIntensity: 3.45,
    sunPos: [-37.5, 65.5, -65.6],
    hemiSky: '#9cc0ec',
    hemiGround: '#5f7a48',
    hemiIntensity: 1.25,
    bloomStrength: 0.16,
    exposure: 1.05,
    emissiveBoost: 0.85,
    waterColor: '#1baae3',
    podiumSpotIntensity: 0.0,
    podiumFillIntensity: 0.0,
    lampPointIntensity: 0.0,
    mapLampEmissive: 0.15,
    trackBorderEmissive: 0.3,
    stadiumScreenEmissive: 0.74,
    stadiumLightEmissive: 0.18,
    searchlightBeamOpacity: 0.0,
    searchlightBeamColor: '#d4f2ff',
    cloudColor: '#ffffff',
    cloudOpacity: 0.82,
    moonOpacity: 0.0,
    contactShadowOpacity: 0.48,
  },
  sunset: {
    envUrl: '/textures/moods/sunset_env.hdr',
    skyUrl: '/textures/moods/sunset_sky.hdr',
    skyFallbackTop: '#364156',
    skyFallbackHorizon: '#d98b6c',
    skyBgIntensity: 1.02,
    envIntensity: 1.28,
    fogColor: '#725f76',
    fogDensity: 0.00018,
    sunColor: '#ff832c',
    sunIntensity: 3.35,
    sunPos: [-27.5, 34.9, 89.6],
    hemiSky: '#c6aebf',
    hemiGround: '#4a3d49',
    hemiIntensity: 1.08,
    bloomStrength: 0.3,
    exposure: 1.05,
    emissiveBoost: 1.48,
    waterColor: '#1979a4',
    podiumSpotIntensity: 7.5,
    podiumFillIntensity: 5.5,
    lampPointIntensity: 10.5,
    mapLampEmissive: 1.65,
    trackBorderEmissive: 1.45,
    stadiumScreenEmissive: 1.12,
    stadiumLightEmissive: 1.45,
    searchlightBeamOpacity: 0.055,
    searchlightBeamColor: '#ffdcc2',
    cloudColor: '#ffb596',
    cloudOpacity: 0.64,
    moonOpacity: 0.22,
    contactShadowOpacity: 0.48,
  },
  night: {
    envUrl: '/textures/moods/night_env.hdr',
    skyUrl: '/textures/moods/night_sky.hdr',
    skyFallbackTop: '#080c14',
    skyFallbackHorizon: '#141e2e',
    skyBgIntensity: 0.92,
    envIntensity: 0.34,
    fogColor: '#101522',
    fogDensity: 0.00021,
    sunColor: '#79a2e8',
    sunIntensity: 0.24,
    sunPos: [48.0, 54.1, -69.1],
    hemiSky: '#2d446e',
    hemiGround: '#111926',
    hemiIntensity: 0.28,
    bloomStrength: 0.62,
    exposure: 1.0,
    emissiveBoost: 2.85,
    waterColor: '#0c5c85',
    podiumSpotIntensity: 6.5,
    podiumFillIntensity: 3.2,
    lampPointIntensity: 12.0,
    mapLampEmissive: 4.2,
    trackBorderEmissive: 2.65,
    stadiumScreenEmissive: 1.45,
    stadiumLightEmissive: 2.85,
    searchlightBeamOpacity: 0.14,
    searchlightBeamColor: '#bce8ff',
    cloudColor: '#2a3959',
    cloudOpacity: 0.34,
    moonOpacity: 0.96,
    contactShadowOpacity: 0.68,
  },
}
