import React from 'react'
import { nameError, nameMask, plate, supportsDriverName } from '../utils/driverName'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  BRAKE_CONTOUR_GAIN,
  TOPO_CONTOUR_WHITE,
  resolvePartEmissiveTrigger,
  resolveSkinTextureUrl,
} from '../../shared/skins'
import type {
  CameraPreset,
  FinishMode,
  GlassEmissiveMode,
  MapCameraPresetOverride,
  MapFogConfig,
  MapMetaConfig,
  PartEmissiveMode,
  ProjectionMode,
  QualityTier,
  SecondaryZoneMode,
  SkinGlassPartManifest,
  SkinManifest,
  SkinPbrPartManifest,
  SkinStudioConfig,
  StadiumMood,
} from '../types/studio'

interface StadiumViewportProps {
  skin: SkinManifest
  config: SkinStudioConfig
  cameraPreset: CameraPreset
  mood: StadiumMood
  qualityTier?: QualityTier
  mapMeta?: MapMetaConfig | null
  placingCar?: boolean
  onPlaceCar?: (spawn: [number, number, number]) => void
  resetCameraRef?: React.MutableRefObject<(() => void) | null>
  captureCameraRef?: React.MutableRefObject<(() => MapCameraPresetOverride | null) | null>
  prefetchSkinRef?: React.MutableRefObject<((skin: SkinManifest) => void) | null>
  onAutoDowngradeQuality?: () => void
  softwareRenderer?: boolean
  downloadingSkin: boolean
  onSoftwareRendererDetected?: () => void
}

interface SharedCarUniforms {
  uNameMask: { value: THREE.DataTexture | null }
  uNameEnabled: { value: number }
  uColor1Srgb: { value: THREE.Vector3 }
  uColor2Srgb: { value: THREE.Vector3 }
  uSecondaryColorLin: { value: THREE.Color }
  uValueRamp: { value: THREE.Vector2 }
  uIsSolid: { value: number }
  uAngleRad: { value: number }
  uProjection: { value: number }
  uSecondaryMode: { value: number }
  uFinishMode: { value: number }
  uGlowIntensity: { value: number }
  uMoodEmissiveBoost: { value: number }
  uVehicleLightsOn: { value: number }
  uTime: { value: number }
}

function moodVehicleLightsOn(mood: StadiumMood): number {
  if (mood === 'night') return 1.0
  if (mood === 'sunset') return 0.75
  if (mood === 'sunrise') return 0.15
  return 0.0
}

interface SearchlightBeamNode {
  mesh: THREE.Mesh
  baseQuat: THREE.Quaternion
  phase: number
}

interface SkinGpuResources {
  textures: THREE.Texture[]
  materials: THREE.Material[]
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  hero: { pos: [-3.85, 1.48, 4.25], target: [0, 0.46, 0.08] },
  top: { pos: [-0.65, 5.35, 1.65], target: [0, 0.35, 0] },
  rear: { pos: [0.85, 1.62, -2.95], target: [0, 0.78, -0.18] },
  underbody: { pos: [-2.65, 0.48, 0.42], target: [0.08, 1.18, -0.05] },
  wide: { pos: [-72.0, 32.0, 76.0], target: [0, 5.5, 0] },
  stadium: { pos: [-540.0, 178.0, 430.0], target: [290.0, 105.0, 115.0] },
}

// Exact world-relative positions of the 8 Lamp heads around the central pool in Map.Map.Gbx (origin = <784, 34.006, 784>)
const MAP_LAMP_HEAD_POSITIONS: ReadonlyArray<[number, number, number]> = [
  [-48.5, -0.8, -85.5],
  [-85.5, -0.8, -48.5],
  [-85.5, -0.8, 48.5],
  [-48.5, -0.8, 85.5],
  [48.5, -0.8, 85.5],
  [85.5, -0.8, 48.5],
  [85.5, -0.8, -48.5],
  [48.5, -0.8, -85.5],
]

interface MoodPresetConfig {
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
const MOOD_PRESETS: Record<StadiumMood, MoodPresetConfig> = {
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

function hexToSrgbVec3(hex: string): THREE.Vector3 {
  const c = new THREE.Color(hex)
  const clean = hex.replace('#', '')
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255
    const g = parseInt(clean.slice(2, 4), 16) / 255
    const b = parseInt(clean.slice(4, 6), 16) / 255
    return new THREE.Vector3(r, g, b)
  }
  return new THREE.Vector3(c.r, c.g, c.b)
}

function projectionToInt(p: ProjectionMode, supportsArtist: boolean): number {
  if (!supportsArtist) return 2
  return p === 'artist' ? 0 : p === 'hybrid' ? 1 : 2
}

function secondaryModeToInt(m: SecondaryZoneMode, enabled: boolean): number {
  if (!enabled) return 0
  return m === 'default' ? 0 : m === 'carbon' ? 1 : 2
}

function finishToInt(f: FinishMode): number {
  return f === 'authored' ? 0 : f === 'pearlescent' ? 1 : 2
}

function partEmissiveModeToInt(mode: PartEmissiveMode, hasTexture: boolean): number {
  if (!hasTexture || mode === 'none') return 0
  return mode === 'tint' ? 1 : mode === 'authored' ? 2 : 3
}

function glassEmissiveModeToInt(mode: GlassEmissiveMode, hasTexture: boolean): number {
  if (!hasTexture || mode === 'none') return 0
  return mode === 'tint' ? 1 : mode === 'authored' ? 2 : 3
}

function createSolid1x1Texture(r: number, g: number, b: number, a: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat)
  tex.colorSpace = THREE.NoColorSpace
  tex.minFilter = THREE.NearestFilter
  tex.magFilter = THREE.NearestFilter
  tex.needsUpdate = true
  return tex
}

function createFallbackEnvScene(mood: StadiumMood): THREE.Scene {
  const m = MOOD_PRESETS[mood]
  const envScene = new THREE.Scene()
  const domeGeo = new THREE.SphereGeometry(60, 24, 16)
  const domeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(m.skyFallbackHorizon),
    side: THREE.BackSide,
  })
  envScene.add(new THREE.Mesh(domeGeo, domeMat))
  return envScene
}

function getEffectiveCameraPreset(
  preset: CameraPreset,
  meta?: MapMetaConfig | null
): MapCameraPresetOverride {
  const override = meta?.cameraPresets?.[preset]
  if (override) return override
  const base = CAMERA_PRESETS[preset]
  const yawDeg = meta?.carYaw ?? 0
  if (yawDeg !== 0 && (preset === 'hero' || preset === 'top' || preset === 'rear' || preset === 'underbody')) {
    const rad = (yawDeg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const [px, py, pz] = base.pos
    const [tx, ty, tz] = base.target
    return {
      pos: [px * cos + pz * sin, py, -px * sin + pz * cos],
      target: [tx * cos + tz * sin, ty, -tx * sin + tz * cos],
    }
  }
  return base
}

function createCustomChasmSkyTexture(
  fog: MapFogConfig,
  chasmDir: [number, number, number] = [0.6784, 0, -0.7347]
): THREE.DataTexture {
  const w = 512
  const h = 256
  const data = new Uint8Array(w * h * 4)
  const cFog = new THREE.Color(fog.color)
  const cGlow = new THREE.Color(fog.horizonGlowColor ?? '#ff0055')
  const cZenith = new THREE.Color(fog.zenithColor ?? '#24020e')
  const cSlitCore = new THREE.Color('#ff2e73')

  const lenXZ = Math.hypot(chasmDir[0], chasmDir[2]) || 1
  const cx = chasmDir[0] / lenXZ
  const cz = chasmDir[2] / lenXZ

  const tmp = new THREE.Color()
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    const lat = (v - 0.5) * Math.PI
    const cosLat = Math.cos(lat)
    const dy = Math.sin(lat)

    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      const phi = (u - 0.5) * Math.PI * 2
      const dx = cosLat * Math.cos(phi)
      const dz = cosLat * Math.sin(phi)

      const dLenXZ = Math.hypot(dx, dz) || 1
      const horizDot = (dx / dLenXZ) * cx + (dz / dLenXZ) * cz

      const halo = Math.pow(Math.max(0, horizDot * 0.5 + 0.5), 2.4)
      const slit = Math.pow(Math.max(0, horizDot), 34.0)
      const slitCore = Math.pow(Math.max(0, horizDot), 120.0)

      const vertBand = Math.pow(Math.max(0, 1.0 - Math.abs(dy - 0.06) * 1.15), 1.35)
      const slitVert = Math.pow(Math.max(0, 1.0 - Math.abs(dy - 0.16) * 0.92), 1.1)

      tmp.copy(cZenith)
      tmp.lerp(cFog, THREE.MathUtils.clamp(vertBand * (0.42 + 0.58 * halo), 0, 1))
      tmp.lerp(cGlow, THREE.MathUtils.clamp(slit * slitVert * 0.96, 0, 1))
      tmp.lerp(cSlitCore, THREE.MathUtils.clamp(slitCore * slitVert * 0.88, 0, 1))

      const idx = (y * w + x) * 4
      data[idx] = Math.round(THREE.MathUtils.clamp(tmp.r, 0, 1) * 255)
      data[idx + 1] = Math.round(THREE.MathUtils.clamp(tmp.g, 0, 1) * 255)
      data[idx + 2] = Math.round(THREE.MathUtils.clamp(tmp.b, 0, 1) * 255)
      data[idx + 3] = 255
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

function createCarContactShadowTexture(): THREE.DataTexture {
  const w = 128
  const h = 256
  const data = new Uint8Array(w * h * 4)
  const tirePatches: ReadonlyArray<[number, number]> = [
    [-0.68, 0.57],
    [0.68, 0.57],
    [-0.68, -0.59],
    [0.68, -0.59],
  ]

  for (let y = 0; y < h; y++) {
    const ny = ((y + 0.5) / h) * 2 - 1
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w) * 2 - 1

      const bodyDist = Math.pow(Math.abs(nx / 0.76), 2.35) + Math.pow(Math.abs(ny / 0.85), 2.75)
      const bodyAo = Math.pow(THREE.MathUtils.clamp(1.0 - bodyDist * 0.72, 0, 1), 1.65) * 0.82

      let tireAo = 0
      for (const [tx, ty] of tirePatches) {
        const dx = (nx - tx) / 0.22
        const dy = (ny - ty) / 0.21
        const d2 = dx * dx + dy * dy
        if (d2 < 1.0) {
          const t = 1.0 - d2
          tireAo = Math.max(tireAo, t * t * 0.95)
        }
      }

      const alpha = THREE.MathUtils.clamp(Math.max(bodyAo, tireAo), 0, 1)
      const idx = (y * w + x) * 4
      data[idx] = 0
      data[idx + 1] = 0
      data[idx + 2] = 0
      data[idx + 3] = Math.round(alpha * 255)
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

function createWaterNormalTexture(): THREE.DataTexture {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2
      const v = (y / size) * Math.PI * 2
      const nx =
        Math.sin(u * 2 + v * 1) * 0.38 +
        Math.cos(u * 4 - v * 3) * 0.28 +
        Math.sin(u * 7 + v * 5) * 0.18 +
        Math.cos(u * 11 - v * 8) * 0.10
      const ny =
        Math.cos(v * 2 - u * 1) * 0.38 +
        Math.sin(v * 5 + u * 3) * 0.28 +
        Math.cos(v * 8 - u * 6) * 0.18 +
        Math.sin(v * 12 + u * 9) * 0.10
      const idx = (y * size + x) * 4
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255)
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      data[idx + 2] = 248
      data[idx + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.repeat.set(1, 1)
  tex.needsUpdate = true
  return tex
}

function registerStandardMaterialTextures(
  std: THREE.MeshStandardMaterial,
  maxAniso: number,
  seenTextures: Set<THREE.Texture>
): void {
  const slots: Array<THREE.Texture | null | undefined> = [
    std.map,
    std.normalMap,
    std.roughnessMap,
    std.metalnessMap,
    std.emissiveMap,
    std.aoMap,
  ]
  for (const t of slots) {
    if (t) {
      t.anisotropy = maxAniso
      seenTextures.add(t)
    }
  }
}

function getConflictLayerFromObject(obj: THREE.Object3D): number {
  let curr: THREE.Object3D | null = obj
  while (curr) {
    const nm = curr.name
    if (nm && nm.length === 2 && nm.charCodeAt(0) === 76) {
      const d = nm.charCodeAt(1) - 48
      if (d >= 1 && d <= 7) return d
    }
    curr = curr.parent
  }
  return 0
}

function applyMaterialDepthHierarchy(std: THREE.MeshStandardMaterial, lowName: string): void {
  let factor = 0
  let units = 0

  if (lowName === 'customconcretesheet' || lowName === 'customconcreteicesheet') {
    factor = 4
    units = 8
  } else if (
    lowName.startsWith('customconcrete') ||
    lowName === 'waterground' ||
    lowName === 'underwater'
  ) {
    factor = 2
    units = 4
  } else if (
    lowName === 'trackwallclips' ||
    lowName === 'structure' ||
    lowName === 'pylon' ||
    lowName === 'platformwall' ||
    lowName === 'decowall' ||
    lowName.startsWith('decohill')
  ) {
    factor = 1
    units = 2
  } else if (
    lowName === 'technicstrims' ||
    lowName === 'technics' ||
    lowName.startsWith('item')
  ) {
    factor = -1
    units = -2
  } else if (
    lowName.startsWith('trackborders') ||
    lowName === 'poolborders' ||
    lowName === 'waterborders'
  ) {
    factor = -2
    units = -4
  } else if (lowName.startsWith('decalspecial')) {
    factor = -3
    units = -6
  } else if (lowName.includes('decal') || lowName.includes('logo') || lowName.startsWith('sign')) {
    factor = -4
    units = -8
  }

  if (factor !== 0 || units !== 0) {
    std.polygonOffset = true
    std.polygonOffsetFactor = factor
    std.polygonOffsetUnits = units
  }
}

function sanitizeGeometryForBatching(mesh: THREE.Mesh): THREE.BufferGeometry | null {
  const g = mesh.geometry.clone()
  g.applyMatrix4(mesh.matrixWorld)

  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      g.deleteAttribute(attrName)
    }
  }
  const posAttr = g.getAttribute('position') as THREE.BufferAttribute | undefined
  if (!posAttr) {
    g.dispose()
    return null
  }
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals()
  }
  const nrmAttr = g.getAttribute('normal') as THREE.BufferAttribute | undefined
  const conflictLayer = getConflictLayerFromObject(mesh)
  if (conflictLayer > 0 && nrmAttr && nrmAttr.count === posAttr.count) {
    const offsetM = conflictLayer * 0.0018
    const posArr = posAttr.array as Float32Array
    const nrmArr = nrmAttr.array as Float32Array
    for (let i = 0, len = posAttr.count * 3; i < len; i += 3) {
      posArr[i] += nrmArr[i] * offsetM
      posArr[i + 1] += nrmArr[i + 1] * offsetM
      posArr[i + 2] += nrmArr[i + 2] * offsetM
    }
    posAttr.needsUpdate = true
  }
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2))
  }
  if (g.index && !(g.index.array instanceof Uint32Array)) {
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(g.index.array), 1))
  }
  return g
}

function createRedChevronSignTexture(): THREE.DataTexture {
  const w = 128
  const h = 128
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1)
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1)
      const dx = Math.abs(u - 0.5)
      // Two upward-pointing white chevrons stacked vertically
      const c1 = v - (0.20 + dx * 0.72)
      const c2 = v - (0.50 + dx * 0.72)
      const inChevron =
        dx < 0.34 && ((c1 >= 0.0 && c1 <= 0.14) || (c2 >= 0.0 && c2 <= 0.14))
      const idx = (y * w + x) * 4
      if (inChevron) {
        data[idx] = 255
        data[idx + 1] = 250
        data[idx + 2] = 248
        data[idx + 3] = 255
      } else {
        data[idx] = 255
        data[idx + 1] = 12
        data[idx + 2] = 18
        data[idx + 3] = 255
      }
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.needsUpdate = true
  return tex
}

function buildBatchedMapFromGltf(
  mapRoot: THREE.Object3D,
  waterMat: THREE.MeshPhysicalMaterial,
  maxAniso: number
): {
  group: THREE.Group
  lampMaterials: THREE.MeshStandardMaterial[]
  borderMaterials: THREE.MeshStandardMaterial[]
  dispose: () => void
} {
  mapRoot.updateMatrixWorld(true)

  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>()
  const seenMaterials = new Set<THREE.Material>()
  const seenTextures = new Set<THREE.Texture>()
  const srcGeometries = new Set<THREE.BufferGeometry>()
  const lampMaterials: THREE.MeshStandardMaterial[] = []
  const borderMaterials: THREE.MeshStandardMaterial[] = []

  mapRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return
    const mesh = obj as THREE.Mesh
    if (!mesh.geometry) return
    srcGeometries.add(mesh.geometry)

    let mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!mat) return

    const lowName = mat.name.toLowerCase()
    if (lowName === 'water') {
      seenMaterials.add(mat)
      mat = waterMat
    } else if (!seenMaterials.has(mat)) {
      seenMaterials.add(mat)
      const std = mat as THREE.MeshStandardMaterial
      registerStandardMaterialTextures(std, maxAniso, seenTextures)
      std.envMapIntensity = 0.94

      if (lowName === 'falltreeleaf') {
        std.envMapIntensity = 0.3
        std.roughness = 0.9
        std.metalness = 0.0
      }

      if (
        lowName === 'customconcretesheet' ||
        lowName === 'customconcreteicesheet' ||
        lowName.startsWith('customrgb_')
      ) {
        std.side = THREE.DoubleSide
      } else if (lowName.startsWith('customconcrete')) {
        std.side = THREE.FrontSide
      }

      applyMaterialDepthHierarchy(std, lowName)

      if (lowName.startsWith('decalspecial')) {
        std.emissiveMap = std.map
        std.emissive = new THREE.Color('#ffffff')
        std.emissiveIntensity = 0.48
        std.roughness = 0.35
        std.metalness = 0.08
        std.depthWrite = true
      } else if (lowName.includes('decal') || lowName.includes('logo')) {
        std.depthWrite = false
      }

      if (lowName === 'podiumscreen') {
        std.emissive = new THREE.Color('#48ff5a')
        std.emissiveIntensity = 2.6
        std.roughness = 0.2
        std.side = THREE.DoubleSide
      } else if (lowName === 'farukgreen') {
        std.color = new THREE.Color('#9effa6')
        std.emissive = new THREE.Color('#62ff72')
        std.emissiveIntensity = 1.65
        std.roughness = 0.35
        std.side = THREE.DoubleSide
      } else if (lowName === 'signredturbo') {
        const chevronTex = createRedChevronSignTexture()
        seenTextures.add(chevronTex)
        std.map = chevronTex
        std.emissiveMap = chevronTex
        std.color = new THREE.Color('#ffffff')
        std.emissive = new THREE.Color('#ffffff')
        std.emissiveIntensity = 0.72
        std.roughness = 0.25
        std.side = THREE.DoubleSide
      } else if (lowName === 'signyellowturbo') {
        std.emissive = new THREE.Color('#ffbe00')
        std.emissiveIntensity = 2.5
        std.roughness = 0.25
        std.side = THREE.DoubleSide
      } else if (lowName === 'customconcrete_ice' || lowName === 'customconcreteicesheet') {
        std.emissive = new THREE.Color('#00d8ff')
        std.emissiveIntensity = 0.45
      } else if (lowName === 'lightspot' || lowName === 'itemlamplight') {
        std.emissive = new THREE.Color('#fff6e5')
        lampMaterials.push(std)
      } else if (lowName === 'trackborders' || lowName === 'poolborders') {
        std.emissive = new THREE.Color('#d8f4ff')
        borderMaterials.push(std)
      }
    }

    const g = sanitizeGeometryForBatching(mesh)
    if (!g) return

    const list = buckets.get(mat)
    if (list) {
      list.push(g)
    } else {
      buckets.set(mat, [g])
    }
  })

  const group = new THREE.Group()
  group.name = 'WebsiteTemplate1To1Map'
  const mergedGeometries: THREE.BufferGeometry[] = []

  for (const [mat, geoms] of buckets.entries()) {
    const merged = mergeGeometries(geoms, false)
    for (const g of geoms) g.dispose()
    if (!merged) continue

    mergedGeometries.push(merged)
    const batchedMesh = new THREE.Mesh(merged, mat)
    const lowName = (mat.name || '').toLowerCase()
    const isOverlayDecal =
      (lowName.includes('decal') || lowName.includes('logo')) && !lowName.startsWith('decalspecial')
    const isTranslucentOrDecal = mat === waterMat || mat.transparent || isOverlayDecal
    batchedMesh.name = `MapBatch_${mat.name || 'mat'}`
    batchedMesh.castShadow = !isTranslucentOrDecal
    batchedMesh.receiveShadow = true
    if (isOverlayDecal) {
      batchedMesh.renderOrder = 2
    } else if ( mat === waterMat ) {
      batchedMesh.renderOrder = 3
    }
    group.add(batchedMesh)
  }

  for (const sg of srcGeometries) sg.dispose()

  const dispose = () => {
    for (const mg of mergedGeometries) mg.dispose()
    for (const m of seenMaterials) m.dispose()
    for (const t of seenTextures) t.dispose()
  }

  return { group, lampMaterials, borderMaterials, dispose }
}

function buildBatchedStadiumFromGltf(
  stadiumRoot: THREE.Object3D,
  maxAniso: number
): {
  group: THREE.Group
  screenMaterials: THREE.MeshStandardMaterial[]
  stadiumLightMaterials: THREE.MeshStandardMaterial[]
  beamMaterial: THREE.MeshBasicMaterial
  allBeamMeshes: THREE.Mesh[]
  dynamicBeams: SearchlightBeamNode[]
  dispose: () => void
} {
  stadiumRoot.updateMatrixWorld(true)

  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>()
  const seenMaterials = new Set<THREE.Material>()
  const seenTextures = new Set<THREE.Texture>()
  const srcGeometries = new Set<THREE.BufferGeometry>()

  const screenMaterials: THREE.MeshStandardMaterial[] = []
  const stadiumLightMaterials: THREE.MeshStandardMaterial[] = []
  const allBeamMeshes: THREE.Mesh[] = []
  const dynamicBeams: SearchlightBeamNode[] = []
  const extraGeometries: THREE.BufferGeometry[] = []

  const beamMaterial = new THREE.MeshBasicMaterial({
    name: 'TM_Stadium256_SearchlightBeam',
    color: new THREE.Color('#c2eeff'),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  })
  seenMaterials.add(beamMaterial)

  const group = new THREE.Group()
  group.name = 'Stadium256_Deco48x48_Screen155'

  const worldPos = new THREE.Vector3()
  const worldQuat = new THREE.Quaternion()
  const worldScale = new THREE.Vector3()

  stadiumRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return
    const mesh = obj as THREE.Mesh
    if (!mesh.geometry) return
    srcGeometries.add(mesh.geometry)

    const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!rawMat) return

    const std = rawMat as THREE.MeshStandardMaterial
    if (!seenMaterials.has(rawMat)) {
      seenMaterials.add(rawMat)
      registerStandardMaterialTextures(std, maxAniso, seenTextures)
    }

    const lowName = (rawMat.name || '').toLowerCase()
    const isGlowBeam = lowName === 'warpglow' || lowName === 'warpglow_dyna'

    if (isGlowBeam) {
      if (!beamMaterial.map && std.map) {
        beamMaterial.map = std.map
        beamMaterial.needsUpdate = true
      }

      let nodeName = obj.name || ''
      if (!nodeName.startsWith('FloodlightBeam_') && obj.parent?.name?.startsWith('FloodlightBeam_')) {
        nodeName = obj.parent.name
      }

      if (nodeName.startsWith('FloodlightBeam_')) {
        const phMatch = nodeName.match(/_ph(\d+)$/)
        const phase = phMatch ? parseInt(phMatch[1], 10) / 100 : 0.0
        mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale)

        const beamGeo = mesh.geometry.clone()
        extraGeometries.push(beamGeo)

        const beamMesh = new THREE.Mesh(beamGeo, beamMaterial)
        beamMesh.name = nodeName
        beamMesh.position.copy(worldPos)
        beamMesh.quaternion.copy(worldQuat)
        beamMesh.scale.copy(worldScale)
        beamMesh.castShadow = false
        beamMesh.receiveShadow = false
        beamMesh.renderOrder = 5
        beamMesh.visible = false
        group.add(beamMesh)

        allBeamMeshes.push(beamMesh)
        dynamicBeams.push({
          mesh: beamMesh,
          baseQuat: worldQuat.clone(),
          phase,
        })
        return
      }

      const g = sanitizeGeometryForBatching(mesh)
      if (!g) return
      const list = buckets.get(beamMaterial)
      if (list) list.push(g)
      else buckets.set(beamMaterial, [g])
      return
    }

    if (std.userData.__tmConfigured !== true) {
      std.userData.__tmConfigured = true
      std.envMapIntensity = 0.92

      if (lowName.startsWith('warpscreen')) {
        std.emissive = new THREE.Color('#ffffff')
        std.envMapIntensity = 0.52
        screenMaterials.push(std)
      } else if (lowName.startsWith('warplight')) {
        std.emissive = new THREE.Color('#eaf4ff')
        stadiumLightMaterials.push(std)
      } else if (lowName === 'warpglass') {
        std.transparent = true
        std.depthWrite = false
        std.opacity = 0.74
        std.roughness = 0.12
        std.metalness = 0.15
        std.envMapIntensity = 1.65
      }
    }

    const g = sanitizeGeometryForBatching(mesh)
    if (!g) return

    const list = buckets.get(rawMat)
    if (list) {
      list.push(g)
    } else {
      buckets.set(rawMat, [g])
    }
  })

  for (const [mat, geoms] of buckets.entries()) {
    const merged = mergeGeometries(geoms, false)
    for (const g of geoms) g.dispose()
    if (!merged) continue

    extraGeometries.push(merged)
    const batchedMesh = new THREE.Mesh(merged, mat)
    const lowName = (mat.name || '').toLowerCase()
    batchedMesh.name = `StadiumBatch_${mat.name || 'mat'}`
    batchedMesh.castShadow = false
    batchedMesh.receiveShadow = false

    if (mat === beamMaterial) {
      batchedMesh.renderOrder = 5
      batchedMesh.visible = false
      allBeamMeshes.push(batchedMesh)
    } else if (lowName === 'warpglass') {
      batchedMesh.renderOrder = 3
    }

    group.add(batchedMesh)
  }

  for (const sg of srcGeometries) sg.dispose()

  const dispose = () => {
    for (const eg of extraGeometries) eg.dispose()
    for (const m of seenMaterials) m.dispose()
    for (const t of seenTextures) t.dispose()
  }

  return {
    group,
    screenMaterials,
    stadiumLightMaterials,
    beamMaterial,
    allBeamMeshes,
    dynamicBeams,
    dispose,
  }
}

function buildAnimatedStadiumFlags(
  buffer: ArrayBuffer,
  flagsAtlasTex: THREE.Texture,
  shared: SharedCarUniforms
): {
  mesh: THREE.InstancedMesh
  dispose: () => void
} {
  const dv = new DataView(buffer)
  const magic = dv.getUint32(0, true)
  if (magic !== 0x47414c46) {
    throw new Error('Invalid stadium-flags.bin header')
  }
  const vertCount = dv.getUint32(4, true)
  const indexCount = dv.getUint32(8, true)
  const frameCount = dv.getUint32(12, true)
  const instanceCount = dv.getUint32(16, true)

  let off = 32
  const uvs = new Float32Array(buffer.slice(off, off + vertCount * 2 * 4))
  off += vertCount * 2 * 4

  const indices = new Uint16Array(buffer.slice(off, off + indexCount * 2))
  off += indexCount * 2
  if (off % 4 !== 0) {
    off += 4 - (off % 4)
  }

  const instFloats = new Float32Array(buffer, off, instanceCount * 10)
  off += instanceCount * 10 * 4

  const frameElemCount = frameCount * vertCount * 4
  const framePosF32 = new Float32Array(buffer, off, frameElemCount)
  off += frameElemCount * 4
  const frameNormF32 = new Float32Array(buffer, off, frameElemCount)

  const posHalf = new Uint16Array(frameElemCount)
  const normHalf = new Uint16Array(frameElemCount)
  for (let i = 0; i < frameElemCount; i++) {
    posHalf[i] = THREE.DataUtils.toHalfFloat(framePosF32[i])
    normHalf[i] = THREE.DataUtils.toHalfFloat(frameNormF32[i])
  }

  const posVatTex = new THREE.DataTexture(posHalf, vertCount, frameCount, THREE.RGBAFormat, THREE.HalfFloatType)
  posVatTex.colorSpace = THREE.NoColorSpace
  posVatTex.flipY = false
  posVatTex.generateMipmaps = false
  posVatTex.minFilter = THREE.NearestFilter
  posVatTex.magFilter = THREE.NearestFilter
  posVatTex.wrapS = THREE.ClampToEdgeWrapping
  posVatTex.wrapT = THREE.ClampToEdgeWrapping
  posVatTex.needsUpdate = true

  const normVatTex = new THREE.DataTexture(normHalf, vertCount, frameCount, THREE.RGBAFormat, THREE.HalfFloatType)
  normVatTex.colorSpace = THREE.NoColorSpace
  normVatTex.flipY = false
  normVatTex.generateMipmaps = false
  normVatTex.minFilter = THREE.NearestFilter
  normVatTex.magFilter = THREE.NearestFilter
  normVatTex.wrapS = THREE.ClampToEdgeWrapping
  normVatTex.wrapT = THREE.ClampToEdgeWrapping
  normVatTex.needsUpdate = true

  const basePos = new Float32Array(vertCount * 3)
  const baseNorm = new Float32Array(vertCount * 3)
  const vertexIds = new Float32Array(vertCount)
  for (let v = 0; v < vertCount; v++) {
    basePos[v * 3] = framePosF32[v * 4]
    basePos[v * 3 + 1] = framePosF32[v * 4 + 1]
    basePos[v * 3 + 2] = framePosF32[v * 4 + 2]
    baseNorm[v * 3] = frameNormF32[v * 4]
    baseNorm[v * 3 + 1] = frameNormF32[v * 4 + 1]
    baseNorm[v * 3 + 2] = frameNormF32[v * 4 + 2]
    vertexIds[v] = v
  }

  const flagMeta = new Float32Array(instanceCount * 3)
  for (let i = 0; i < instanceCount; i++) {
    const b = i * 10
    flagMeta[i * 3] = instFloats[b + 7]
    flagMeta[i * 3 + 1] = instFloats[b + 8]
    flagMeta[i * 3 + 2] = instFloats[b + 9]
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(basePos, 3))
  geom.setAttribute('normal', new THREE.BufferAttribute(baseNorm, 3))
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geom.setAttribute('aVertexId', new THREE.BufferAttribute(vertexIds, 1))
  geom.setAttribute('aFlagMeta', new THREE.InstancedBufferAttribute(flagMeta, 3))
  geom.setIndex(new THREE.BufferAttribute(indices, 1))

  const flagMat = new THREE.MeshStandardMaterial({
    name: 'TM_Stadium256_CountryFlags',
    map: flagsAtlasTex,
    roughness: 0.68,
    metalness: 0.04,
    side: THREE.DoubleSide,
    envMapIntensity: 0.92,
  })
  flagMat.customProgramCacheKey = () => 'tm-stadium-flags-vat-v1'

  flagMat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagPosTex = { value: posVatTex }
    shader.uniforms.uFlagNormTex = { value: normVatTex }
    shader.uniforms.uTime = shared.uTime

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aVertexId;
        attribute vec3 aFlagMeta;
        uniform sampler2D uFlagPosTex;
        uniform sampler2D uFlagNormTex;
        uniform float uTime;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        #ifdef USE_MAP
          float flagCol = mod(aFlagMeta.x, 8.0);
          float flagRow = floor(aFlagMeta.x / 8.0);
          float flagNormU = clamp(vMapUv.x, 0.005, 0.995);
          float flagNormV = clamp((vMapUv.y - 0.1288) / 0.7446, 0.006, 0.994);
          vMapUv = vec2((flagCol + flagNormU) / 8.0, (flagRow + flagNormV) / 6.0);
        #endif`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `float flagCycle = fract(uTime / max(aFlagMeta.y, 1.0) + aFlagMeta.z);
        float flagExact = flagCycle * ${frameCount}.0;
        float flagF0 = floor(flagExact);
        float flagF1 = mod(flagF0 + 1.0, ${frameCount}.0);
        float flagMix = fract(flagExact);
        float flagVatU = (aVertexId + 0.5) / ${vertCount}.0;
        float flagVatV0 = (flagF0 + 0.5) / ${frameCount}.0;
        float flagVatV1 = (flagF1 + 0.5) / ${frameCount}.0;
        vec3 objectNormal = normalize(mix(
          texture2D(uFlagNormTex, vec2(flagVatU, flagVatV0)).xyz,
          texture2D(uFlagNormTex, vec2(flagVatU, flagVatV1)).xyz,
          flagMix
        ));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif`
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = mix(
          texture2D(uFlagPosTex, vec2(flagVatU, flagVatV0)).xyz,
          texture2D(uFlagPosTex, vec2(flagVatU, flagVatV1)).xyz,
          flagMix
        );
        #ifdef USE_ALPHAHASH
          vPosition = transformed;
        #endif`
      )
  }

  const instMesh = new THREE.InstancedMesh(geom, flagMat, instanceCount)
  instMesh.name = 'Stadium256_CountryFlags_48'
  instMesh.castShadow = false
  instMesh.receiveShadow = false
  instMesh.frustumCulled = false

  const dummyPos = new THREE.Vector3()
  const dummyQuat = new THREE.Quaternion()
  const dummyScale = new THREE.Vector3(1, 1, 1)
  const dummyMat = new THREE.Matrix4()

  for (let i = 0; i < instanceCount; i++) {
    const b = i * 10
    dummyPos.set(instFloats[b], instFloats[b + 1], instFloats[b + 2])
    dummyQuat.set(instFloats[b + 3], instFloats[b + 4], instFloats[b + 5], instFloats[b + 6])
    dummyMat.compose(dummyPos, dummyQuat, dummyScale)
    instMesh.setMatrixAt(i, dummyMat)
  }
  instMesh.instanceMatrix.needsUpdate = true

  const dispose = () => {
    geom.dispose()
    flagMat.dispose()
    posVatTex.dispose()
    normVatTex.dispose()
    instMesh.dispose()
  }

  return { mesh: instMesh, dispose }
}

function buildSkyDecor(
  cloudsAtlasTex: THREE.Texture,
  moonTex: THREE.Texture
): {
  group: THREE.Group
  cloudMesh: THREE.Mesh
  cloudMat: THREE.MeshBasicMaterial
  moonMesh: THREE.Mesh
  moonMat: THREE.MeshBasicMaterial
  dispose: () => void
} {
  const group = new THREE.Group()
  group.name = 'TM_SkyDecor'

  const cloudCount = 34
  const quads: THREE.BufferGeometry[] = []
  const helperObj = new THREE.Object3D()

  for (let i = 0; i < cloudCount; i++) {
    const tier = i % 2
    const baseAz = (i / cloudCount) * Math.PI * 2
    const h1 = ((i * 73 + 19) % 97) / 97
    const h2 = ((i * 41 + 53) % 89) / 89
    const azimuth = baseAz + (h1 - 0.5) * 0.14
    const radius = 3350 + tier * 340 + h2 * 220
    const y = (tier === 0 ? 540 : 940) + h1 * 280
    const width = (tier === 0 ? 820 : 980) + h2 * 360
    const height = width * (0.58 + h1 * 0.14)

    const tileIdx = (i * 5 + 3) % 16
    const col = tileIdx % 4
    const row = Math.floor(tileIdx / 4)
    const u0 = (col + 0.02) / 4
    const u1 = (col + 0.98) / 4
    const vTop = 1.0 - (row + 0.02) / 4
    const vBot = 1.0 - (row + 0.98) / 4

    const plane = new THREE.PlaneGeometry(width, height)
    const uvAttr = plane.getAttribute('uv') as THREE.BufferAttribute
    uvAttr.setXY(0, u0, vTop)
    uvAttr.setXY(1, u1, vTop)
    uvAttr.setXY(2, u0, vBot)
    uvAttr.setXY(3, u1, vBot)
    uvAttr.needsUpdate = true

    helperObj.position.set(Math.cos(azimuth) * radius, y, Math.sin(azimuth) * radius)
    helperObj.lookAt(0, y * 0.35, 0)
    helperObj.updateMatrix()
    plane.applyMatrix4(helperObj.matrix)
    quads.push(plane)
  }

  const mergedCloudGeo = mergeGeometries(quads, false) ?? new THREE.BufferGeometry()
  for (const q of quads) q.dispose()

  const cloudMat = new THREE.MeshBasicMaterial({
    name: 'TM_SkyClouds_Mat',
    map: cloudsAtlasTex,
    color: new THREE.Color('#ffffff'),
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  })

  const cloudMesh = new THREE.Mesh(mergedCloudGeo, cloudMat)
  cloudMesh.name = 'TM_SkyClouds_Ring'
  cloudMesh.frustumCulled = false
  cloudMesh.renderOrder = -1
  group.add(cloudMesh)

  const moonDir = new THREE.Vector3(48.0, 54.1, -69.1).normalize()
  const moonGeo = new THREE.PlaneGeometry(215, 215)
  const moonMat = new THREE.MeshBasicMaterial({
    name: 'TM_NightMoon_Mat',
    map: moonTex,
    color: new THREE.Color('#eef4ff'),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    fog: false,
  })
  const moonMesh = new THREE.Mesh(moonGeo, moonMat)
  moonMesh.name = 'TM_NightMoon'
  moonMesh.position.copy(moonDir).multiplyScalar(3750)
  moonMesh.lookAt(0, 0, 0)
  moonMesh.renderOrder = -2
  moonMesh.visible = false
  group.add(moonMesh)

  const dispose = () => {
    mergedCloudGeo.dispose()
    cloudMat.dispose()
    moonGeo.dispose()
    moonMat.dispose()
  }

  return { group, cloudMesh, cloudMat, moonMesh, moonMat, dispose }
}

interface ResolvedPbrPartTextures {
  base: THREE.Texture
  pbr: THREE.Texture
  pbrMask: THREE.Texture
  colorMask: THREE.Texture
  coatAo: THREE.Texture
  emissive: THREE.Texture
  normal: THREE.Texture | null
}

function buildTrackmaniaPbrMaterial(
  partName: string,
  skinId: string,
  spec: SkinPbrPartManifest,
  textures: ResolvedPbrPartTextures,
  shared: SharedCarUniforms,
  partOffset: THREE.Vector3,
  skinAllowsSecondary: boolean,
  iridescenceActive: boolean
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name: `TM_${partName}`,
    map: textures.base,
    normalMap: textures.normal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 1.0,
    metalness: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.15,
    envMapIntensity: 1.25,
    iridescence: spec.finishApplies && iridescenceActive ? 0.85 : 0.0,
    iridescenceIOR: 1.45,
  })

  const usePbrTex = Boolean(spec.pbrUrl)
  const useColorMask = Boolean(spec.colorMaskUrl)
  const colorMaskHasSecondary = Boolean(spec.colorMaskUrl && spec.colorMaskHasSecondary)
  const emissiveModeInt = partEmissiveModeToInt(spec.emissiveMode, Boolean(spec.emissiveUrl))
  const partPrefix: 'Skin' | 'Details' | 'Wheels' = partName.includes('Details')
    ? 'Details'
    : partName.includes('Wheel')
      ? 'Wheels'
      : 'Skin'
  const emissiveTriggerBrake =
    resolvePartEmissiveTrigger(skinId, partPrefix, spec) === 'brake'

  mat.customProgramCacheKey = () => 'tm-pbr-manifest-v13'

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPbrTex = { value: textures.pbr }
    shader.uniforms.uMaskTex = { value: textures.pbrMask }
    shader.uniforms.uColorMaskTex = { value: textures.colorMask }
    shader.uniforms.uCoatAoTex = { value: textures.coatAo }
    shader.uniforms.uEmissiveTex = { value: textures.emissive }
    shader.uniforms.uPartOffset = { value: partOffset }

    shader.uniforms.uUsePbrTex = { value: usePbrTex ? 1.0 : 0.0 }
    shader.uniforms.uUseColorMask = { value: useColorMask ? 1.0 : 0.0 }
    shader.uniforms.uColorMaskHasSecondary = { value: colorMaskHasSecondary ? 1.0 : 0.0 }
    shader.uniforms.uPaintable = { value: spec.paintable ? 1.0 : 0.0 }
    shader.uniforms.uSecondaryPaintable = { value: spec.secondaryPaintable && skinAllowsSecondary ? 1.0 : 0.0 }
    shader.uniforms.uFinishApplies = { value: spec.finishApplies ? 1.0 : 0.0 }
    shader.uniforms.uPaintMetalnessScale = { value: spec.paintMetalnessScale ?? 0.52 }
    shader.uniforms.uEmissiveMode = { value: emissiveModeInt }
    shader.uniforms.uEmissiveTriggerBrake = { value: emissiveTriggerBrake ? 1.0 : 0.0 }
    shader.uniforms.uNameMask = shared.uNameMask
    shader.uniforms.uNameEnabled = partPrefix === 'Details' ? shared.uNameEnabled : { value: 0 }
    shader.uniforms.uTopoBody = { value: skinId === 'ltw-topo' && partPrefix === 'Skin' ? 1 : 0 }

    shader.uniforms.uColor1Srgb = shared.uColor1Srgb
    shader.uniforms.uColor2Srgb = shared.uColor2Srgb
    shader.uniforms.uSecondaryColorLin = shared.uSecondaryColorLin
    shader.uniforms.uValueRamp = shared.uValueRamp
    shader.uniforms.uIsSolid = shared.uIsSolid
    shader.uniforms.uAngleRad = shared.uAngleRad
    shader.uniforms.uProjection = shared.uProjection
    shader.uniforms.uSecondaryMode = shared.uSecondaryMode
    shader.uniforms.uFinishMode = shared.uFinishMode
    shader.uniforms.uGlowIntensity = shared.uGlowIntensity
    shader.uniforms.uMoodEmissiveBoost = shared.uMoodEmissiveBoost
    shader.uniforms.uVehicleLightsOn = shared.uVehicleLightsOn
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uPartOffset;
        varying vec3 vCarPos;
        varying vec2 vTmUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCarPos = position + uPartOffset;
        vTmUv = uv;`
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPbrTex;
        uniform sampler2D uMaskTex;
        uniform sampler2D uColorMaskTex;
        uniform sampler2D uCoatAoTex;
        uniform sampler2D uEmissiveTex;
        uniform vec3 uColor1Srgb;
        uniform vec3 uColor2Srgb;
        uniform vec3 uSecondaryColorLin;
        uniform vec2 uValueRamp;
        uniform float uIsSolid;
        uniform float uAngleRad;
        uniform float uProjection;
        uniform float uSecondaryMode;
        uniform float uFinishMode;
        uniform float uGlowIntensity;
        uniform float uMoodEmissiveBoost;
        uniform float uVehicleLightsOn;
        uniform float uUsePbrTex;
        uniform float uUseColorMask;
        uniform float uColorMaskHasSecondary;
        uniform float uPaintable;
        uniform float uSecondaryPaintable;
        uniform float uFinishApplies;
        uniform float uPaintMetalnessScale;
        uniform float uEmissiveMode;
        uniform float uEmissiveTriggerBrake;
        uniform sampler2D uNameMask;
        uniform float uNameEnabled;
        uniform float uTopoBody;
        varying vec3 vCarPos;
        varying vec2 vTmUv;

        vec3 tmSrgbToLinear(vec3 c) {
          return pow(max(c, vec3(0.0)), vec3(2.2));
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec4 tmMask = texture2D(uMaskTex, vTmUv);
        vec2 tmPbrRg = uUsePbrTex > 0.5 ? texture2D(uPbrTex, vTmUv).rg : tmMask.rg;
        vec4 tmColorMask = texture2D(uColorMaskTex, vTmUv);
        vec4 tmCoatAo = texture2D(uCoatAoTex, vTmUv);

        vec2 nameUv = (vTmUv * 4096.0 - vec2(${plate.x}.0, ${plate.y}.0)) / vec2(${plate.width}.0, ${plate.height}.0);
        bool onPlate = uNameEnabled > 0.5 && all(greaterThanEqual(nameUv, vec2(0.0))) && all(lessThan(nameUv, vec2(1.0)));
        vec2 inkUv = vec2(${plate.inkX}.5, ${plate.inkY}.5) / 4096.0;
        vec2 nameDx = dFdx(nameUv);
        vec2 nameDy = dFdy(nameUv);
        float coverage = 0.0;
        if (onPlate) {
          coverage = textureGrad(uNameMask, nameUv, nameDx, nameDy).r;
          vec4 ink = texelFetch(map, ivec2(inkUv * vec2(textureSize(map, 0))), 0);
          vec3 base = mix(vec3(49.0 / 255.0), sRGBTransferOETF(ink).rgb, coverage);
          diffuseColor.rgb = sRGBTransferEOTF(vec4(base, 1.0)).rgb;
          if (uUseColorMask > 0.5) {
            tmColorMask = texelFetch(uColorMaskTex, ivec2(inkUv * vec2(textureSize(uColorMaskTex, 0))), 0) * coverage;
          }
        }

        float rawPaintMask = uUseColorMask > 0.5 ? tmColorMask.r : tmMask.b;
        float rawSecondaryMask = uColorMaskHasSecondary > 0.5 ? tmColorMask.g : tmMask.a;
        float tmGradMask = rawPaintMask * uPaintable;
        float tmSecondaryMask = rawSecondaryMask * uSecondaryPaintable;
        float tmPreserveMask = tmCoatAo.b;

        float tmLinLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float tmRawT = pow(clamp(tmLinLum, 0.0, 1.0), 1.0 / 2.2);
        float tmRampLo = uValueRamp.x;
        float tmRampHi = max(uValueRamp.y, tmRampLo + 0.001);
        float tmArtistT = smoothstep(tmRampLo, tmRampHi, tmRawT);

        vec2 tmDir = vec2(cos(uAngleRad), sin(uAngleRad));
        vec2 tmSpatial = vec2(
          vCarPos.z / 2.15,
          (vCarPos.x / 1.25) * 0.78 + ((vCarPos.y - 0.52) / 0.52) * 0.32
        );
        float tmSpatialT = clamp(dot(tmSpatial, tmDir) * 0.5 + 0.5, 0.0, 1.0);

        float tmT = clamp(tmSpatialT + (tmArtistT - 0.5) * 0.22, 0.0, 1.0);
        if (uProjection >= 1.5) {
          tmT = clamp(tmSpatialT + (tmArtistT - 0.5) * 0.16, 0.0, 1.0);
        }

        vec3 tmGradSrgb = mix(uColor1Srgb, uColor2Srgb, tmT);
        vec3 tmPaintLin = tmSrgbToLinear(tmGradSrgb) * mix(0.68, 1.06, tmArtistT);
        if (uIsSolid > 0.5) {
          tmPaintLin = tmSrgbToLinear(uColor1Srgb) * mix(0.52, 1.08, tmArtistT);
        }

        float tmActiveFinish = uFinishMode * uFinishApplies;
        if (tmActiveFinish > 0.5 && tmActiveFinish < 1.5) {
          vec3 tmV = normalize(vViewPosition);
          float tmFresnel = pow(1.0 - clamp(abs(dot(normalize(vNormal), tmV)), 0.0, 1.0), 2.2);
          vec3 tmPearlShift = tmSrgbToLinear(mix(uColor2Srgb, uColor1Srgb, tmT));
          tmPaintLin = mix(tmPaintLin, tmPearlShift * 1.18, tmFresnel * 0.65);
        }

        vec3 tmSecondaryLin = diffuseColor.rgb;
        if (uSecondaryMode > 0.5 && uSecondaryMode < 1.5) {
          float weave = sin(vTmUv.x * 1100.0) * sin(vTmUv.y * 1100.0);
          tmSecondaryLin = vec3(0.021, 0.023, 0.026) * (1.0 + weave * 0.16) * (0.65 + 0.5 * tmArtistT);
        } else if (uSecondaryMode >= 1.5) {
          tmSecondaryLin = uSecondaryColorLin * (0.35 + 0.75 * tmArtistT);
        }

        float tmEffGradMask = tmGradMask;
        float tmEffSecMask = tmSecondaryMask;
        vec3 tmEffSecLin = tmSecondaryLin;
        if (uColorMaskHasSecondary > 0.5 && tmGradMask > 0.05 && tmSecondaryMask > 0.0) {
          tmEffGradMask = mix(tmGradMask, 1.0, tmArtistT);
          tmEffSecMask = tmSecondaryMask * (1.0 - tmArtistT);
          if (uSecondaryMode < 0.5) {
            tmEffSecLin = min(tmSecondaryLin, vec3(0.24));
          }
        }

        if (uTopoBody > 0.5 && uIsSolid > 0.5 && uSecondaryMode < 0.5 && tmSecondaryMask > 0.0) {
          float edge = smoothstep(0.45, 0.75, tmGradMask);
          tmEffGradMask = mix(tmGradMask, tmEffGradMask, edge);
          tmEffSecMask *= edge;
        } else if (uTopoBody > 0.5 && uSecondaryMode < 0.5 && tmSecondaryMask > 0.0) {
          float inset = 0.232 - 0.195 * vTmUv.y - abs(vTmUv.x - 0.5);
          float nose = smoothstep(-0.003, 0.003, inset) * smoothstep(0.60, 0.71, vTmUv.y);
          float blend = nose * (1.0 - smoothstep(0.05, 0.6, tmGradMask));
          float fade = max(tmGradMask, 1.0 - smoothstep(0.57, 0.98, vTmUv.y));
          tmEffGradMask = mix(tmEffGradMask, fade, blend);
          tmEffSecMask *= 1.0 - blend;
        }

        vec3 tmFinalAlbedo = diffuseColor.rgb;
        tmFinalAlbedo = mix(tmFinalAlbedo, tmEffSecLin, tmEffSecMask);
        tmFinalAlbedo = mix(tmFinalAlbedo, tmPaintLin, tmEffGradMask);
        vec4 tmEm = texture2D(uEmissiveTex, vTmUv);
        if (onPlate) {
          tmEm = texelFetch(uEmissiveTex, ivec2(inkUv * vec2(textureSize(uEmissiveTex, 0))), 0);
          tmEm.rgb *= coverage;
        }
        if (uTopoBody > 0.5 && tmEm.a <= 110.5 / 255.0) {
          tmFinalAlbedo = mix(tmFinalAlbedo, vec3(1.0), ${TOPO_CONTOUR_WHITE} * tmGradMask * tmEm.r);
        }
        tmFinalAlbedo = mix(tmFinalAlbedo, diffuseColor.rgb, tmPreserveMask);
        diffuseColor.rgb = tmFinalAlbedo;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = tmPbrRg.x;
        if (uSecondaryMode > 0.5 && uSecondaryMode < 1.5) {
          float cWeave = sin(vTmUv.x * 1100.0) * sin(vTmUv.y * 1100.0);
          roughnessFactor = mix(roughnessFactor, 0.34 + cWeave * 0.05, tmSecondaryMask);
        }
        if (tmActiveFinish > 0.5 && tmActiveFinish < 1.5) {
          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.62, tmGradMask);
        } else if (tmActiveFinish >= 1.5) {
          roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * 1.6 + 0.2, 0.28, 0.66), tmGradMask);
        }`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = mix(tmPbrRg.y, tmPbrRg.y * uPaintMetalnessScale, tmGradMask);
        if (uSecondaryMode > 0.5 && uSecondaryMode < 1.5) {
          metalnessFactor = mix(metalnessFactor, 0.28, tmSecondaryMask);
        }`
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoatRoughness = clamp(max(tmCoatAo.r, 0.0525) + geometryRoughness, 0.0525, 1.0);
          if (tmActiveFinish > 0.5 && tmActiveFinish < 1.5) {
            material.clearcoat = 1.0;
            material.clearcoatRoughness = clamp(max(tmCoatAo.r * 0.4, 0.0525) + geometryRoughness, 0.0525, 1.0);
          } else if (tmActiveFinish >= 1.5) {
            material.clearcoat = mix(1.0, 0.18, tmGradMask);
          }
        #endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `totalEmissiveRadiance = vec3(0.0);
        if (uEmissiveMode > 0.5) {
          // Fetch uninterpolated base-mip alpha so bilinear filtering never synthesizes brake codes.
          ivec2 emDim = textureSize(uEmissiveTex, 0);
          vec2 emCoord = clamp(vTmUv, vec2(0.0), vec2(1.0)) * vec2(emDim) - vec2(0.5);
          ivec2 emBase = ivec2(floor(emCoord));
          ivec2 emMax = max(emDim - ivec2(1), ivec2(0));
          float a00 = texelFetch(uEmissiveTex, clamp(emBase, ivec2(0), emMax), 0).a;
          float a10 = texelFetch(uEmissiveTex, clamp(emBase + ivec2(1, 0), ivec2(0), emMax), 0).a;
          float a01 = texelFetch(uEmissiveTex, clamp(emBase + ivec2(0, 1), ivec2(0), emMax), 0).a;
          float a11 = texelFetch(uEmissiveTex, clamp(emBase + ivec2(1, 1), ivec2(0), emMax), 0).a;
          float trigA = max(max(a00, a10), max(a01, a11));
          if (onPlate) trigA = tmEm.a;
          bool topoWing = uTopoBody > 0.5 && vTmUv.x >= 0.075 && vTmUv.x < 0.35
            && vTmUv.y >= 0.87 && vTmUv.y < 0.9 && trigA >= 149.5 / 255.0 && trigA <= 160.5 / 255.0;
          bool brakeContour = uEmissiveTriggerBrake > 0.5 && trigA > 0.002 && (trigA <= 110.5 / 255.0 || topoWing);
          if (brakeContour) {
            trigA = 3.0 / 255.0;
          }

          float tmTriggerGate = 0.0;
          if (trigA <= 0.002) {
            tmTriggerGate = 0.0;
          } else if (trigA < 0.08) {
            // Brake lights (code 3): off in Day, dim running tail in Sunset/Night.
            tmTriggerGate = 0.38 * 0.35 * uVehicleLightsOn;
          } else if (trigA < 0.20) {
            tmTriggerGate = 0.38;
          } else if (trigA < 0.31) {
            // Brake heat (code 64): off while parked.
            tmTriggerGate = 0.0;
          } else if (trigA < 0.44) {
            // Always-on self-illumination (code 97).
            tmTriggerGate = 0.38;
          } else if (trigA < 0.56) {
            // Headlights / front lights (code 128).
            tmTriggerGate = 0.38 * uVehicleLightsOn;
          } else if (trigA < 0.69) {
            // Rear speedometer / turbo LEDs (code 157).
            tmTriggerGate = 0.38;
          } else if (trigA < 0.94) {
            // Exhaust heat / boost (codes 192, 224): off while parked.
            tmTriggerGate = 0.0;
          } else {
            // Night self-illumination (code 255).
            tmTriggerGate = 0.38 * uVehicleLightsOn;
          }

          float tmEmLuma = dot(tmEm.rgb, vec3(0.2126, 0.7152, 0.0722));
          float tmEmStrength = tmEmLuma * tmTriggerGate;
          vec3 tmTintCol = uIsSolid > 0.5
            ? tmSrgbToLinear(uColor1Srgb)
            : tmSrgbToLinear(mix(uColor1Srgb, uColor2Srgb, clamp(tmT * 0.85 + 0.15, 0.0, 1.0)));
          bool topoContour = uTopoBody > 0.5 && brakeContour;
          // Show the contour's running light in dusk/night previews, separately from brake gain.
          if (topoContour) tmEmStrength = tmEmLuma * 0.38 * uVehicleLightsOn;
          tmTintCol = mix(tmTintCol, vec3(1.0), brakeContour && !topoContour ? 0.0 : 0.16) * tmEmStrength;
          vec3 tmAuthoredCol = tmSrgbToLinear(tmEm.rgb) * tmTriggerGate;
          float tmEmPaintWeight = uUseColorMask > 0.5
            ? smoothstep(0.01, 0.08, tmGradMask)
            : tmGradMask;
          vec3 tmMaskedTintCol = mix(tmAuthoredCol, tmTintCol, tmEmPaintWeight);

          vec3 tmOutEm = tmMaskedTintCol;
          if (uEmissiveMode > 1.5 && uEmissiveMode < 2.5) {
            tmOutEm = tmAuthoredCol;
          } else if (uEmissiveMode >= 2.5) {
            float emChroma = max(tmEm.r, max(tmEm.g, tmEm.b)) - min(tmEm.r, min(tmEm.g, tmEm.b));
            float keepAuthored = smoothstep(0.06, 0.20, emChroma);
            tmOutEm = mix(tmMaskedTintCol, tmAuthoredCol, keepAuthored);
          }
          if (brakeContour && !topoContour) tmOutEm *= pow(${BRAKE_CONTOUR_GAIN}, 2.2);
          totalEmissiveRadiance = tmOutEm * uGlowIntensity * uMoodEmissiveBoost * 2.35;


        }`
      )
      .replace(
        '#include <aomap_fragment>',
        `float ambientOcclusion = mix(1.0, tmCoatAo.g, 0.82);
        reflectedLight.indirectDiffuse *= ambientOcclusion;
        reflectedLight.indirectSpecular *= clamp(pow(ambientOcclusion, 1.35), 0.0, 1.0);`
      )
  }

  return mat
}

function buildGlassMaterial(
  spec: SkinGlassPartManifest | undefined,
  textures: { base: THREE.Texture | null; emissive: THREE.Texture },
  shared: SharedCarUniforms
): THREE.MeshPhysicalMaterial {
  const modeInt = glassEmissiveModeToInt(spec?.emissiveMode ?? 'none', Boolean(spec?.emissiveUrl))
  const tintHex = textures.base ? '#ffffff' : (spec?.tintColor ?? '#0a0f12')

  const mat = new THREE.MeshPhysicalMaterial({
    name: 'TM_Body_Glass',
    map: textures.base,
    color: new THREE.Color(tintHex),
    transparent: true,
    opacity: spec?.opacity ?? 0.64,
    roughness: 0.05,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.85,
    depthWrite: false,
  })
  mat.defines = { USE_UV: '' }
  mat.customProgramCacheKey = () => 'tm-glass-manifest-v2'

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlassEmissive = { value: textures.emissive }
    shader.uniforms.uGlassEmissiveMode = { value: modeInt }
    shader.uniforms.uColor1Srgb = shared.uColor1Srgb
    shader.uniforms.uColor2Srgb = shared.uColor2Srgb
    shader.uniforms.uIsSolid = shared.uIsSolid
    shader.uniforms.uGlowIntensity = shared.uGlowIntensity
    shader.uniforms.uMoodEmissiveBoost = shared.uMoodEmissiveBoost
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vGlassUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGlassUv = uv;`
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uGlassEmissive;
        uniform float uGlassEmissiveMode;
        uniform vec3 uColor1Srgb;
        uniform vec3 uColor2Srgb;
        uniform float uIsSolid;
        uniform float uGlowIntensity;
        uniform float uMoodEmissiveBoost;
        varying vec2 vGlassUv;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `if (uGlassEmissiveMode > 0.5) {
          vec4 gEm = texture2D(uGlassEmissive, vGlassUv);
          float gLuma = dot(gEm.rgb, vec3(0.2126, 0.7152, 0.0722));
          float gMask = gLuma * gEm.a;
          if (gMask > 0.01) {
            if (uGlassEmissiveMode >= 2.5) {
              float distC = abs(vGlassUv.x - 0.5);
              float segIdx = 6.0;
              if (distC >= 0.398) segIdx = 1.0;
              else if (distC >= 0.346) segIdx = 2.0;
              else if (distC >= 0.291) segIdx = 3.0;
              else if (distC >= 0.239) segIdx = 4.0;
              else if (distC >= 0.181) segIdx = 5.0;

              float segT = (segIdx - 1.0) / 5.0;
              vec3 baseHudSrgb = uIsSolid > 0.5 ? uColor1Srgb : mix(uColor1Srgb, uColor2Srgb, segT);
              vec3 hudCol = pow(max(baseHudSrgb, vec3(0.0)), vec3(2.2));
              if (segIdx > 5.5) {
                hudCol = mix(hudCol, vec3(1.0, 0.14, 0.08), 0.72);
              }

              totalEmissiveRadiance = hudCol * gMask * max(uGlowIntensity, 0.25) * uMoodEmissiveBoost * 3.1;
              diffuseColor.a = max(diffuseColor.a, clamp(gMask * 0.95, 0.0, 1.0));
            } else {
              vec3 glassEmLin = uGlassEmissiveMode > 1.5
                ? pow(max(gEm.rgb, vec3(0.0)), vec3(2.2)) * gEm.a
                : pow(max(uIsSolid > 0.5 ? uColor1Srgb : mix(uColor1Srgb, uColor2Srgb, vGlassUv.x), vec3(0.0)), vec3(2.2)) * gMask;
              totalEmissiveRadiance = glassEmLin * uGlowIntensity * uMoodEmissiveBoost * 2.5;
              diffuseColor.a = max(diffuseColor.a, clamp(gMask * 0.85, 0.0, 1.0));
            }
          }
        }`
      )
  }

  return mat
}

export const StadiumViewport: React.FC<StadiumViewportProps> = ({
  skin,
  config,
  cameraPreset,
  mood,
  qualityTier = 'high',
  mapMeta = null,
  placingCar = false,
  onPlaceCar,
  resetCameraRef,
  captureCameraRef,
  prefetchSkinRef,
  onAutoDowngradeQuality,
  softwareRenderer = false,
  downloadingSkin,
  onSoftwareRendererDetected,
}) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const [loadingCar, setLoadingCar] = React.useState(true)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  const sharedUniformsRef = React.useRef<SharedCarUniforms>({
    uNameMask: { value: null },
    uNameEnabled: { value: 0 },
    uColor1Srgb: { value: hexToSrgbVec3(config.colors[0]) },
    uColor2Srgb: { value: hexToSrgbVec3(config.colors[1]) },
    uSecondaryColorLin: { value: new THREE.Color(config.secondaryColor) },
    uValueRamp: { value: new THREE.Vector2(skin.studio.valueRamp[0], skin.studio.valueRamp[1]) },
    uIsSolid: { value: config.mode === 'solid' ? 1 : 0 },
    uAngleRad: { value: (config.angle * Math.PI) / 180 },
    uProjection: { value: projectionToInt(config.projection, skin.studio.supportsArtistProjection) },
    uSecondaryMode: { value: secondaryModeToInt(config.secondaryMode, Boolean(skin.studio.secondaryZone)) },
    uFinishMode: { value: finishToInt(config.finish) },
    uGlowIntensity: { value: skin.studio.supportsGlow ? config.glowIntensity : 1.0 },
    uMoodEmissiveBoost: { value: MOOD_PRESETS[mood].emissiveBoost },
    uVehicleLightsOn: { value: moodVehicleLightsOn(mood) },
    uTime: { value: 0 },
  })

  const finishMaterialsRef = React.useRef<THREE.MeshPhysicalMaterial[]>([])
  const cameraGoalRef = React.useRef<{
    active: boolean
    pos: THREE.Vector3
    target: THREE.Vector3
  }>({
    active: false,
    pos: new THREE.Vector3(...CAMERA_PRESETS.hero.pos),
    target: new THREE.Vector3(...CAMERA_PRESETS.hero.target),
  })

  const driverName = supportsDriverName(skin) ? config.driverName : undefined
  React.useEffect(() => {
    const u = sharedUniformsRef.current
    if (!driverName || nameError(driverName)) return
    const texture = new THREE.DataTexture(nameMask(driverName), plate.width, plate.height, THREE.RedFormat)
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.needsUpdate = true
    u.uNameMask.value = texture
    u.uNameEnabled.value = 1
    return () => {
      u.uNameEnabled.value = 0
      u.uNameMask.value = null
      texture.dispose()
    }
  }, [driverName])

  const skinRef = React.useRef<SkinManifest>(skin)
  const configRef = React.useRef<SkinStudioConfig>(config)
  const presetRef = React.useRef<CameraPreset>(cameraPreset)
  const moodRef = React.useRef<StadiumMood>(mood)
  const qualityTierRef = React.useRef<QualityTier>(qualityTier)
  const mapMetaRef = React.useRef<MapMetaConfig | null>(mapMeta)
  const placingCarRef = React.useRef<boolean>(placingCar)
  const onPlaceCarRef = React.useRef<((spawn: [number, number, number]) => void) | undefined>(onPlaceCar)
  const onAutoDowngradeRef = React.useRef<(() => void) | undefined>(onAutoDowngradeQuality)
  const softwareRendererRef = React.useRef<boolean>(softwareRenderer)
  const downloadingSkinRef = React.useRef(downloadingSkin)
  const onSoftwareDetectedRef = React.useRef<(() => void) | undefined>(onSoftwareRendererDetected)

  const runtimeHandlesRef = React.useRef<{
    applyMood: (m: StadiumMood) => void
    applySkin: (nextSkin: SkinManifest, targetTier?: QualityTier) => Promise<void>
    applyQualityTier: (nextTier: QualityTier) => void
    applyMapMeta: (nextMeta: MapMetaConfig | null) => void
    applyCameraFov: () => void
    ensureOuterArenaLoaded: () => void
    wakeRenderLoop: () => void
  } | null>(null)

  React.useEffect(() => {
    onAutoDowngradeRef.current = onAutoDowngradeQuality
  }, [onAutoDowngradeQuality])

  React.useEffect(() => {
    downloadingSkinRef.current = downloadingSkin
  }, [downloadingSkin])

  React.useEffect(() => {
    onSoftwareDetectedRef.current = onSoftwareRendererDetected
  }, [onSoftwareRendererDetected])

  React.useEffect(() => {
    if (softwareRenderer) {
      softwareRendererRef.current = true
      runtimeHandlesRef.current?.wakeRenderLoop()
    }
  }, [softwareRenderer])

  React.useEffect(() => {
    placingCarRef.current = placingCar
    onPlaceCarRef.current = onPlaceCar
  }, [placingCar, onPlaceCar])

  React.useEffect(() => {
    skinRef.current = skin
    configRef.current = config
    const u = sharedUniformsRef.current
    u.uColor1Srgb.value.copy(hexToSrgbVec3(config.colors[0]))
    u.uColor2Srgb.value.copy(hexToSrgbVec3(config.colors[1]))
    u.uSecondaryColorLin.value.set(config.secondaryColor)
    u.uValueRamp.value.set(skin.studio.valueRamp[0], skin.studio.valueRamp[1])
    u.uIsSolid.value = config.mode === 'solid' ? 1 : 0
    u.uAngleRad.value = (config.angle * Math.PI) / 180
    u.uProjection.value = projectionToInt(config.projection, skin.studio.supportsArtistProjection)
    u.uSecondaryMode.value = secondaryModeToInt(config.secondaryMode, Boolean(skin.studio.secondaryZone))
    u.uFinishMode.value = finishToInt(config.finish)
    u.uGlowIntensity.value = skin.studio.supportsGlow ? config.glowIntensity : 1.0

    const irid = config.finish === 'pearlescent' ? 0.85 : 0.0
    for (const mat of finishMaterialsRef.current) {
      if (mat.iridescence !== irid) {
        mat.iridescence = irid
        mat.iridescenceIOR = 1.45
        mat.needsUpdate = true
      }
    }
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [config, skin])

  React.useEffect(() => {
    runtimeHandlesRef.current?.applySkin(skin, qualityTierRef.current)
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [skin])

  React.useEffect(() => {
    presetRef.current = cameraPreset
    const goal = getEffectiveCameraPreset(cameraPreset, mapMetaRef.current)
    cameraGoalRef.current.pos.set(...goal.pos)
    cameraGoalRef.current.target.set(...goal.target)
    cameraGoalRef.current.active = true
    runtimeHandlesRef.current?.applyCameraFov()
    if (cameraPreset === 'stadium') {
      runtimeHandlesRef.current?.ensureOuterArenaLoaded()
    }
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [cameraPreset])

  React.useEffect(() => {
    if (mapMeta !== null) {
      mapMetaRef.current = mapMeta
      runtimeHandlesRef.current?.applyMapMeta(mapMeta)
    }
  }, [mapMeta])

  React.useEffect(() => {
    moodRef.current = mood
    runtimeHandlesRef.current?.applyMood(mood)
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [mood])

  React.useEffect(() => {
    qualityTierRef.current = qualityTier
    runtimeHandlesRef.current?.applyQualityTier(qualityTier)
  }, [qualityTier])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let disposed = false
    let viewportWidth = Math.max(container.clientWidth, 320)
    let viewportHeight = Math.max(container.clientHeight, 320)
    let activeRendererTier: QualityTier = qualityTierRef.current
    let isSceneLoading = true

    const FPS_WINDOW_SIZE = 45
    const FPS_DOWNGRADE_THRESHOLD_MS = 38
    const SW_FALLBACK_WINDOW = 10
    const SW_FALLBACK_THRESHOLD_MS = 135
    const fpsFrameMsBuffer = new Float32Array(FPS_WINDOW_SIZE)
    let fpsSampleCount = 0
    let fpsWriteIdx = 0
    let fpsRunningSumMs = 0
    let fpsWarmupFrames = 8
    let autoDowngradeTriggered = false
    let liteSlowFrameCount = 0
    let liteSlowRunningMs = 0

    const resetFpsWatchdog = (warmup = 8) => {
      fpsSampleCount = 0
      fpsWriteIdx = 0
      fpsRunningSumMs = 0
      fpsWarmupFrames = warmup
      liteSlowFrameCount = 0
      liteSlowRunningMs = 0
    }

    const updateLoadingCar = (nextLoading: boolean) => {
      isSceneLoading = nextLoading
      setLoadingCar(nextLoading)
      if (!nextLoading) {
        resetFpsWatchdog(8)
      }
    }

    let lastInteractionMs = performance.now()
    let lastLiteRenderMs = 0
    let isUserInteracting = false
    let softwareNeedsRender = true

    const wakeRenderLoop = () => {
      lastInteractionMs = performance.now()
      lastLiteRenderMs = 0
      softwareNeedsRender = true
    }

    const getTargetDpr = (tier: QualityTier) =>
      softwareRendererRef.current
        ? 1
        : Math.min(window.devicePixelRatio || 1, tier === 'lite' ? 1.25 : 2)

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(getTargetDpr(activeRendererTier))
    renderer.setSize(viewportWidth, viewportHeight)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = MOOD_PRESETS[moodRef.current].exposure
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.shadowMap.autoUpdate = false
    container.appendChild(renderer.domElement)

    const markShadowDirty = () => {
      renderer.shadowMap.needsUpdate = true
    }
    markShadowDirty()

    const maxHwAniso = renderer.capabilities.getMaxAnisotropy()
    const getTierAnisotropy = (tier: QualityTier) =>
      tier === 'lite' ? Math.min(maxHwAniso, 2) : Math.min(maxHwAniso, 16)

    const scene = new THREE.Scene()
    const sceneFog = new THREE.FogExp2(MOOD_PRESETS[moodRef.current].fogColor, MOOD_PRESETS[moodRef.current].fogDensity)
    scene.fog = sceneFog

    const computeResponsiveFov = (aspect: number) =>
      aspect < 1 ? Math.min(64, 38 / Math.pow(Math.max(aspect, 0.35), 0.5)) : 38

    const initialAspect = viewportWidth / viewportHeight
    const camera = new THREE.PerspectiveCamera(
      computeResponsiveFov(initialAspect),
      initialAspect,
      0.25,
      8500
    )
    camera.position.set(...CAMERA_PRESETS[presetRef.current].pos)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.065
    controls.target.set(...CAMERA_PRESETS[presetRef.current].target)
    controls.minDistance = 1.85
    controls.maxDistance = 1250
    controls.minPolarAngle = 0
    controls.maxPolarAngle = Math.PI
    controls.update()

    const handleControlStart = () => {
      cameraGoalRef.current.active = false
      isUserInteracting = true
      wakeRenderLoop()
    }
    const handleControlEnd = () => {
      isUserInteracting = false
      wakeRenderLoop()
    }
    controls.addEventListener('start', handleControlStart)
    controls.addEventListener('change', wakeRenderLoop)
    controls.addEventListener('end', handleControlEnd)

    const domCanvas = renderer.domElement
    const raycaster = new THREE.Raycaster()
    const pointerNdc = new THREE.Vector2()
    let pointerDownXY: [number, number] | null = null

    const handleCanvasPointerDown = (e: PointerEvent) => {
      wakeRenderLoop()
      if (e.button === 0 && placingCarRef.current) {
        pointerDownXY = [e.clientX, e.clientY]
      } else {
        pointerDownXY = null
      }
    }

    const handleCanvasPointerUp = (e: PointerEvent) => {
      if (!placingCarRef.current || !pointerDownXY || !batchedMapGroup) return
      const dx = e.clientX - pointerDownXY[0]
      const dy = e.clientY - pointerDownXY[1]
      pointerDownXY = null
      if (Math.hypot(dx, dy) > 6) return

      const rect = domCanvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1

      raycaster.setFromCamera(pointerNdc, camera)
      const hits = raycaster.intersectObjects(batchedMapGroup.children, true)
      if (hits.length === 0) return

      const hitPt = hits[0].point
      const localX = Math.round((hitPt.x - batchedMapGroup.position.x) * 100) / 100
      const localY = Math.round((hitPt.y - batchedMapGroup.position.y) * 100) / 100
      const localZ = Math.round((hitPt.z - batchedMapGroup.position.z) * 100) / 100

      // Shift camera & orbit target by -hitPt so the map stays motionless on screen while the car snaps to hitPt
      cameraGoalRef.current.active = false
      camera.position.sub(hitPt)
      controls.target.sub(hitPt)
      controls.update()

      onPlaceCarRef.current?.([localX, localY, localZ])
      wakeRenderLoop()
    }



    if (resetCameraRef) {
      resetCameraRef.current = () => {
        const goal = getEffectiveCameraPreset(presetRef.current, mapMetaRef.current)
        cameraGoalRef.current.pos.set(...goal.pos)
        cameraGoalRef.current.target.set(...goal.target)
        cameraGoalRef.current.active = true
        applyCameraFov()
        wakeRenderLoop()
      }
    }

    if (captureCameraRef) {
      captureCameraRef.current = () => ({
        pos: [
          Math.round(camera.position.x * 100) / 100,
          Math.round(camera.position.y * 100) / 100,
          Math.round(camera.position.z * 100) / 100,
        ],
        target: [
          Math.round(controls.target.x * 100) / 100,
          Math.round(controls.target.y * 100) / 100,
          Math.round(controls.target.z * 100) / 100,
        ],
        fov: Math.round(camera.fov * 10) / 10,
      })
    }

    domCanvas.addEventListener('pointerdown', handleCanvasPointerDown, { passive: true })
    domCanvas.addEventListener('pointerup', handleCanvasPointerUp, { passive: true })
    domCanvas.addEventListener('wheel', wakeRenderLoop, { passive: true })
    domCanvas.addEventListener('touchstart', wakeRenderLoop, { passive: true })

    const pmrem = new THREE.PMREMGenerator(renderer)
    pmrem.compileEquirectangularShader()
    const skyTextures = new Map<StadiumMood, THREE.DataTexture>()
    const envTargets = new Map<StadiumMood, THREE.WebGLRenderTarget>()
    const loadingMoods = new Set<StadiumMood>()
    let fallbackEnvRT: THREE.WebGLRenderTarget | null = null

    const evictInactiveMoodHdrs = (keepMood: StadiumMood) => {
      for (const [mId, rt] of envTargets.entries()) {
        if (mId !== keepMood) {
          rt.dispose()
          envTargets.delete(mId)
        }
      }
      for (const [mId, st] of skyTextures.entries()) {
        if (mId !== keepMood) {
          st.dispose()
          skyTextures.delete(mId)
        }
      }
    }

    let mapLampMaterials: THREE.MeshStandardMaterial[] = []
    let mapBorderMaterials: THREE.MeshStandardMaterial[] = []
    let stadiumScreenMaterials: THREE.MeshStandardMaterial[] = []
    let stadiumLightMaterials: THREE.MeshStandardMaterial[] = []
    let stadiumBeamMaterial: THREE.MeshBasicMaterial | null = null
    let stadiumAllBeamMeshes: THREE.Mesh[] = []
    let stadiumDynamicBeams: SearchlightBeamNode[] = []
    let skyCloudMesh: THREE.Mesh | null = null
    let skyCloudMat: THREE.MeshBasicMaterial | null = null
    let skyMoonMesh: THREE.Mesh | null = null
    let skyMoonMat: THREE.MeshBasicMaterial | null = null
    let contactShadowBaseOpacity = MOOD_PRESETS[moodRef.current].contactShadowOpacity

    const hemiLight = new THREE.HemisphereLight('#9cc0ec', '#5f7a48', 1.25)
    scene.add(hemiLight)

    const initialShadowSize = activeRendererTier === 'lite' ? 1024 : 2048
    const sunLight = new THREE.DirectionalLight('#ffeed4', 3.45)
    sunLight.castShadow = true
    sunLight.shadow.mapSize.set(initialShadowSize, initialShadowSize)
    sunLight.shadow.camera.near = 2
    sunLight.shadow.camera.far = 220
    const d = 52
    sunLight.shadow.camera.left = -d
    sunLight.shadow.camera.right = d
    sunLight.shadow.camera.top = d
    sunLight.shadow.camera.bottom = -d
    sunLight.shadow.bias = -0.00025
    scene.add(sunLight)

    const disposeSunShadowMap = () => {
      if (sunLight.shadow.map) {
        sunLight.shadow.map.depthTexture?.dispose()
        sunLight.shadow.map.dispose()
        sunLight.shadow.map = null
      }
    }

    const applyShadowMapResolution = (tier: QualityTier) => {
      const targetSize = tier === 'lite' ? 1024 : 2048
      if (sunLight.shadow.mapSize.x !== targetSize || sunLight.shadow.mapSize.y !== targetSize) {
        sunLight.shadow.mapSize.set(targetSize, targetSize)
        disposeSunShadowMap()
        markShadowDirty()
      }
    }

    const podiumSpot = new THREE.SpotLight('#eef5ff', 0.0, 48, Math.PI / 2.6, 0.62, 1.0)
    podiumSpot.position.set(-6, 15.5, 8)
    podiumSpot.target.position.set(0, 0, 0)
    scene.add(podiumSpot)
    scene.add(podiumSpot.target)

    const podiumFill = new THREE.SpotLight('#ffe9cc', 0.0, 46, Math.PI / 2.5, 0.7, 1.0)
    podiumFill.position.set(9, 13.0, -9)
    podiumFill.target.position.set(0, 0.3, 0)
    scene.add(podiumFill)
    scene.add(podiumFill.target)

    const streetLampLights: THREE.PointLight[] = MAP_LAMP_HEAD_POSITIONS.map(([lx, ly, lz]) => {
      const pl = new THREE.PointLight('#ffe4b5', 0.0, 52, 1.45)
      pl.position.set(lx, ly, lz)
      scene.add(pl)
      return pl
    })

    // Neutral studio white underbody uplight so any artist's underbody artwork renders without color cast
    const underLight = new THREE.PointLight('#eef4f8', 0.0, 12.0, 1.2)
    underLight.position.set(0, -1.8, 0)
    scene.add(underLight)

    const contactShadowTex = createCarContactShadowTexture()
    const contactShadowGeo = new THREE.PlaneGeometry(2.85, 4.95)
    const contactShadowMat = new THREE.MeshBasicMaterial({
      name: 'TM_CarContactAO',
      color: 0x000000,
      map: contactShadowTex,
      transparent: true,
      opacity: contactShadowBaseOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
    const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat)
    contactShadowMesh.rotation.x = -Math.PI / 2
    contactShadowMesh.position.set(0, 0.012, -0.02)
    contactShadowMesh.renderOrder = 1
    contactShadowMesh.visible = false
    scene.add(contactShadowMesh)

    const waterNormal = createWaterNormalTexture()
    const waterMat = new THREE.MeshPhysicalMaterial({
      name: 'TM_Map_Water',
      color: new THREE.Color(MOOD_PRESETS[moodRef.current].waterColor),
      roughness: 0.05,
      metalness: 0.04,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      side: THREE.DoubleSide,
      ior: 1.333,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      normalMap: waterNormal,
      normalScale: new THREE.Vector2(0.26, 0.26),
    })
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = sharedUniformsRef.current.uTime
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWaterWorldPos;
varying vec3 vWaterWorldNrm;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWaterWorldNrm = normalize(mat3(modelMatrix) * objectNormal);`
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uTime;
varying vec3 vWaterWorldPos;
varying vec3 vWaterWorldNrm;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
#ifdef USE_NORMALMAP
  if (abs(vWaterWorldNrm.y) >= 0.5) {
    vec2 wUv1 = vWaterWorldPos.xz * 0.10 + vec2(uTime * 0.042, uTime * 0.028);
    vec2 wUv2 = vWaterWorldPos.xz * 0.16 + vec2(-uTime * 0.034, uTime * 0.046);
    float crest = smoothstep(0.55, 0.80, texture2D(normalMap, wUv1).r * 0.5 + texture2D(normalMap, wUv2).g * 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.68, 0.95, 1.0), crest * 0.30);
  } else {
    float hCoord = vWaterWorldPos.x + vWaterWorldPos.z;
    vec2 fUv1 = vec2(hCoord * 0.15, vWaterWorldPos.y * 0.08 + uTime * 0.68);
    vec2 fUv2 = vec2(hCoord * 0.29, vWaterWorldPos.y * 0.16 + uTime * 1.12);
    float foam = smoothstep(0.50, 0.78, texture2D(normalMap, fUv1).r * 0.55 + texture2D(normalMap, fUv2).g * 0.45);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.96, 1.0), foam * 0.42);
  }
#endif`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#ifdef USE_NORMALMAP
  vec3 mapN;
  if (abs(vWaterWorldNrm.y) >= 0.5) {
    vec2 wUv1 = vWaterWorldPos.xz * 0.10 + vec2(uTime * 0.042, uTime * 0.028);
    vec2 wUv2 = vWaterWorldPos.xz * 0.16 + vec2(-uTime * 0.034, uTime * 0.046);
    vec3 n1 = texture2D(normalMap, wUv1).xyz * 2.0 - 1.0;
    vec3 n2 = texture2D(normalMap, wUv2).xyz * 2.0 - 1.0;
    mapN = normalize(n1 + n2);
  } else {
    float hCoord = vWaterWorldPos.x + vWaterWorldPos.z;
    vec2 fUv1 = vec2(hCoord * 0.15, vWaterWorldPos.y * 0.08 + uTime * 0.68);
    vec2 fUv2 = vec2(hCoord * 0.29, vWaterWorldPos.y * 0.16 + uTime * 1.12);
    vec3 n1 = texture2D(normalMap, fUv1).xyz * 2.0 - 1.0;
    vec3 n2 = texture2D(normalMap, fUv2).xyz * 2.0 - 1.0;
    mapN = normalize(n1 + n2);
  }
  mapN.xy *= normalScale;
  normal = normalize(tbn * mapN);
#endif`
        )
    }

    const texLoader = new THREE.TextureLoader()
    const hdrLoader = new HDRLoader()

    let customChasmSkyTex: THREE.DataTexture | null = null
    let customChasmEnvRT: THREE.WebGLRenderTarget | null = null
    let customMapLights: Array<{
      light: THREE.PointLight
      baseIntensity: number
      basePos: [number, number, number]
    }> = []
    let batchedMapGroup: THREE.Group | null = null
    let batchedStadiumGroup: THREE.Group | null = null
    let animatedFlagsMesh: THREE.InstancedMesh | null = null
    let loadedMapUrl = ''
    let appliedEnvSignature = ''
    let appliedHeroCameraSig = ''

    const disposeCustomChasmSky = () => {
      if (customChasmSkyTex) {
        customChasmSkyTex.dispose()
        customChasmSkyTex = null
      }
      if (customChasmEnvRT) {
        customChasmEnvRT.dispose()
        customChasmEnvRT = null
      }
    }

    const rebuildCustomMapLights = (meta: MapMetaConfig | null) => {
      for (const item of customMapLights) {
        scene.remove(item.light)
        item.light.dispose()
      }
      customMapLights = []
      if (!meta?.lights) return
      const spawn = meta.carSpawn ?? [0, 0, 0]
      for (const l of meta.lights) {
        const pl = new THREE.PointLight(l.color, l.intensity, l.distance, l.decay ?? 1.4)
        pl.position.set(l.pos[0] - spawn[0], l.pos[1] - spawn[1], l.pos[2] - spawn[2])
        scene.add(pl)
        customMapLights.push({ light: pl, baseIntensity: l.intensity, basePos: l.pos })
      }
    }

    const applyCameraFov = () => {
      const eff = getEffectiveCameraPreset(presetRef.current, mapMetaRef.current)
      camera.fov = eff.fov ?? computeResponsiveFov(camera.aspect)
      camera.updateProjectionMatrix()
    }

    const ensureMoodHdrLoaded = (targetMood: StadiumMood) => {
      if (skyTextures.has(targetMood) && envTargets.has(targetMood)) return
      if (loadingMoods.has(targetMood)) return
      loadingMoods.add(targetMood)

      const preset = MOOD_PRESETS[targetMood]
      Promise.all([hdrLoader.loadAsync(preset.envUrl), hdrLoader.loadAsync(preset.skyUrl)])
        .then(([envHdr, skyHdr]) => {
          loadingMoods.delete(targetMood)
          if (disposed) {
            envHdr.dispose()
            skyHdr.dispose()
            return
          }

          envHdr.mapping = THREE.EquirectangularReflectionMapping
          const rt = pmrem.fromEquirectangular(envHdr)
          envHdr.dispose()
          envTargets.set(targetMood, rt)

          skyHdr.mapping = THREE.EquirectangularReflectionMapping
          skyHdr.minFilter = THREE.LinearFilter
          skyHdr.magFilter = THREE.LinearFilter
          skyHdr.needsUpdate = true
          skyTextures.set(targetMood, skyHdr)

          if (moodRef.current === targetMood) {
            const meta = mapMetaRef.current
            const useCustomFogSky =
              Boolean(meta?.fog) &&
              (targetMood === (meta?.defaultMood ?? 'sunset') || targetMood === 'night')
            if (!useCustomFogSky) {
              scene.background = skyHdr
              scene.environment = rt.texture
              if (fallbackEnvRT) {
                fallbackEnvRT.dispose()
                fallbackEnvRT = null
              }
            }
          }

          if (qualityTierRef.current === 'lite') {
            evictInactiveMoodHdrs(moodRef.current)
          }

          wakeRenderLoop()
        })
        .catch(() => {
          loadingMoods.delete(targetMood)
        })
    }

    const applyDynamicMoodMaterials = (m: MoodPresetConfig) => {
      const meta = mapMetaRef.current
      for (const lm of mapLampMaterials) {
        lm.emissiveIntensity = m.mapLampEmissive
      }
      for (const bm of mapBorderMaterials) {
        bm.emissiveIntensity = meta?.noStadium ? 0.04 : m.trackBorderEmissive
      }
      for (const sm of stadiumScreenMaterials) {
        sm.emissiveIntensity = m.stadiumScreenEmissive
      }
      for (const slm of stadiumLightMaterials) {
        slm.emissiveIntensity = m.stadiumLightEmissive
      }
      if (stadiumBeamMaterial) {
        const hideStadium = Boolean(meta?.noStadium)
        stadiumBeamMaterial.opacity = hideStadium ? 0.0 : m.searchlightBeamOpacity
        stadiumBeamMaterial.color.set(m.searchlightBeamColor)
        const showBeams = !hideStadium && m.searchlightBeamOpacity > 0.005
        for (const beamMesh of stadiumAllBeamMeshes) {
          beamMesh.visible = showBeams
        }
      }
      if (batchedStadiumGroup) {
        batchedStadiumGroup.visible = !meta?.noStadium
      }
      if (animatedFlagsMesh) {
        animatedFlagsMesh.visible = !meta?.noStadium
      }
      const suppressClouds = Boolean(meta?.noStadium) || meta?.fog?.cloudsOpacity === 0
      if (skyCloudMat && skyCloudMesh) {
        skyCloudMat.color.set(m.cloudColor)
        skyCloudMat.opacity = suppressClouds ? 0 : m.cloudOpacity
        skyCloudMesh.visible = !suppressClouds && m.cloudOpacity > 0.01
      }
      if (skyMoonMat && skyMoonMesh) {
        skyMoonMat.opacity = suppressClouds ? 0 : m.moonOpacity
        skyMoonMesh.visible = !suppressClouds && m.moonOpacity > 0.01
      }
      contactShadowBaseOpacity = m.contactShadowOpacity
    }

    const applyMood = (nextMood: StadiumMood) => {
      const m = MOOD_PRESETS[nextMood]
      const meta = mapMetaRef.current
      const useCustomFogSky =
        Boolean(meta?.fog) &&
        (nextMood === (meta?.defaultMood ?? 'sunset') || nextMood === 'night')

      if (useCustomFogSky && meta?.fog) {
        if (!customChasmSkyTex || !customChasmEnvRT) {
          disposeCustomChasmSky()
          customChasmSkyTex = createCustomChasmSkyTexture(meta.fog, meta.chasmDir)
          customChasmEnvRT = pmrem.fromEquirectangular(customChasmSkyTex)
        }
        scene.background = customChasmSkyTex
        scene.environment = customChasmEnvRT.texture
        scene.backgroundIntensity = nextMood === 'night' ? 0.72 : (meta.fog.skyIntensity ?? 1.0)
        scene.environmentIntensity = nextMood === 'night' ? 0.14 : 0.18
        sceneFog.color.set(meta.fog.color)
        sceneFog.density = meta.fog.density
      } else {
        ensureMoodHdrLoaded(nextMood)
        const loadedSky = skyTextures.get(nextMood)
        const loadedEnv = envTargets.get(nextMood)
        if (loadedSky && loadedEnv) {
          scene.background = loadedSky
          scene.environment = loadedEnv.texture
          if (fallbackEnvRT) {
            fallbackEnvRT.dispose()
            fallbackEnvRT = null
          }
        } else {
          scene.background = new THREE.Color(m.skyFallbackTop)
          if (fallbackEnvRT) fallbackEnvRT.dispose()
          fallbackEnvRT = pmrem.fromScene(createFallbackEnvScene(nextMood), 0.04)
          scene.environment = fallbackEnvRT.texture
        }

        if (qualityTierRef.current === 'lite') {
          evictInactiveMoodHdrs(nextMood)
        }

        scene.backgroundIntensity = m.skyBgIntensity
        scene.environmentIntensity = m.envIntensity
        sceneFog.color.set(m.fogColor)
        sceneFog.density = m.fogDensity
      }

      const customLighting = useCustomFogSky ? meta?.lighting : undefined
      sunLight.color.set(customLighting?.sunColor ?? m.sunColor)
      sunLight.intensity = customLighting?.sunIntensity ?? m.sunIntensity
      sunLight.position.set(...m.sunPos)
      markShadowDirty()

      hemiLight.color.set(customLighting?.hemiSky ?? m.hemiSky)
      hemiLight.groundColor.set(customLighting?.hemiGround ?? m.hemiGround)
      hemiLight.intensity = customLighting?.hemiIntensity ?? m.hemiIntensity

      podiumSpot.intensity = m.podiumSpotIntensity
      podiumFill.intensity = m.podiumFillIntensity
      const hasCustomLights = customMapLights.length > 0
      for (const pl of streetLampLights) {
        pl.intensity = hasCustomLights ? 0.0 : m.lampPointIntensity
      }
      const lightScale = nextMood === 'day' || nextMood === 'sunrise' ? 0.65 : 1.0
      for (const item of customMapLights) {
        item.light.intensity = item.baseIntensity * lightScale
      }

      applyDynamicMoodMaterials(m)

      waterMat.color.set(m.waterColor)
      renderer.toneMappingExposure = customLighting?.exposure ?? m.exposure
      sharedUniformsRef.current.uMoodEmissiveBoost.value = m.emissiveBoost
      sharedUniformsRef.current.uVehicleLightsOn.value = moodVehicleLightsOn(nextMood)
      wakeRenderLoop()
    }

    if (mapMetaRef.current) {
      rebuildCustomMapLights(mapMetaRef.current)
    }
    applyMood(moodRef.current)

    const carRig = new THREE.Group()
    scene.add(carRig)
    let loadedCarModelUrl: string | null = null
    let loadedCarScene: THREE.Group | null = null
    let carOriginalMaterials: THREE.Material[] = []
    let carOriginalGeometries: THREE.BufferGeometry[] = []
    let activeSkinIdApplied: string | null = null
    let activeQualityApplied: QualityTier | null = null
    let activeSkinBaseUrlApplied: string | null = null
    let inFlightSkinKey: string | null = null
    let inFlightSkinPromise: Promise<void> | null = null
    let activeSkinResources: SkinGpuResources | null = null
    let skinLoadSeq = 0
    let mapReady = false
    let skyDecorState: 'idle' | 'loading' | 'loaded' = 'idle'
    let outerArenaState: 'idle' | 'loading' | 'loaded' = 'idle'
    let outerArenaPromise: Promise<void> | null = null
    let qualitySwitchSeq = 0

    const waitForNextPaint = () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve())
        })
      })

    let disposeMapResources: (() => void) | null = null
    let disposeStadiumResources: (() => void) | null = null
    let disposeFlagsResources: (() => void) | null = null
    let disposeSkyDecorResources: (() => void) | null = null

    const sceneTextures: THREE.Texture[] = []

    // Shared 1x1 neutral fallback textures for optional per-skin maps
    const blackFallbackTex = createSolid1x1Texture(0, 0, 0, 0)
    const coatAoFallbackTex = createSolid1x1Texture(38, 255, 0, 255)

    const disposeSkinGpuResources = (res: SkinGpuResources | null) => {
      if (!res) return
      for (const m of res.materials) m.dispose()
      for (const t of res.textures) t.dispose()
    }

    const disposeLoadedCarMesh = () => {
      if (loadedCarScene) {
        carRig.remove(loadedCarScene)
      }
      for (const g of carOriginalGeometries) g.dispose()
      for (const m of carOriginalMaterials) m.dispose()
      loadedCarScene = null
      loadedCarModelUrl = null
      carOriginalGeometries = []
      carOriginalMaterials = []
    }

    const loadRawTex = (
      url: string,
      isSrgb: boolean,
      flipY = false,
      anisotropy = getTierAnisotropy(qualityTierRef.current)
    ) =>
      new Promise<THREE.Texture>((resolve, reject) => {
        texLoader.load(
          url,
          (t) => {
            if (disposed) {
              t.dispose()
              return
            }
            t.flipY = flipY
            t.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
            t.anisotropy = anisotropy
            resolve(t)
          },
          undefined,
          reject
        )
      })

    const loadSceneTex = async (url: string, isSrgb: boolean, flipY = false): Promise<THREE.Texture> => {
      const t = await loadRawTex(url, isSrgb, flipY, getTierAnisotropy(qualityTierRef.current))
      sceneTextures.push(t)
      return t
    }

    const gltfLoader = new GLTFLoader()
    gltfLoader.setMeshoptDecoder(MeshoptDecoder)

    // Stage 1C: Lightweight 3D Cumulus Clouds & Night Moon (252 KB total; loads after Stage 1 on hardware GPUs)
    const ensureSkyDecorLoaded = () => {
      if (disposed || softwareRendererRef.current || skyDecorState !== 'idle') return
      skyDecorState = 'loading'

      Promise.all([
        loadSceneTex('/textures/moods/sky_clouds.webp', true, true),
        loadSceneTex('/textures/moods/moon.webp', true, true),
      ])
        .then(([cloudsTex, moonTex]) => {
          if (disposed) return
          skyDecorState = 'loaded'
          const skyDecor = buildSkyDecor(cloudsTex, moonTex)
          disposeSkyDecorResources = skyDecor.dispose
          skyCloudMesh = skyDecor.cloudMesh
          skyCloudMat = skyDecor.cloudMat
          skyMoonMesh = skyDecor.moonMesh
          skyMoonMat = skyDecor.moonMat
          scene.add(skyDecor.group)
          applyDynamicMoodMaterials(MOOD_PRESETS[moodRef.current])
          wakeRenderLoop()
        })
        .catch((err: unknown) => {
          skyDecorState = 'idle'
          if (!disposed) {
            console.error('Sky decor assets failed to load:', err)
          }
        })
    }

    // Stage 2: Outer Stadium256 Arena (11.82 MiB stadium.glb) & 48 Cloth-Animated Country Flags
    const ensureOuterArenaLoaded = (): Promise<void> => {
      if (
        disposed ||
        softwareRendererRef.current ||
        mapMetaRef.current?.noStadium ||
        outerArenaState === 'loaded'
      ) {
        return Promise.resolve()
      }
      if (outerArenaState === 'loading' && outerArenaPromise) {
        return outerArenaPromise
      }
      outerArenaState = 'loading'
      ensureSkyDecorLoaded()

      const p = Promise.all([
        gltfLoader.loadAsync('/models/stadium.glb'),
        fetch('/models/stadium-flags.bin').then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch stadium-flags.bin (${res.status})`)
          return res.arrayBuffer()
        }),
        loadSceneTex('/textures/stadium/flags_atlas.webp', true, false),
      ])
        .then(([stadiumGltf, flagsBuffer, flagsAtlasTex]) => {
          outerArenaPromise = null
          if (disposed) return
          outerArenaState = 'loaded'

          const batchedStadium = buildBatchedStadiumFromGltf(
            stadiumGltf.scene,
            getTierAnisotropy(qualityTierRef.current)
          )
          disposeStadiumResources = batchedStadium.dispose
          stadiumScreenMaterials = batchedStadium.screenMaterials
          stadiumLightMaterials = batchedStadium.stadiumLightMaterials
          stadiumBeamMaterial = batchedStadium.beamMaterial
          stadiumAllBeamMeshes = batchedStadium.allBeamMeshes
          stadiumDynamicBeams = batchedStadium.dynamicBeams
          batchedStadiumGroup = batchedStadium.group
          scene.add(batchedStadium.group)

          const animatedFlags = buildAnimatedStadiumFlags(flagsBuffer, flagsAtlasTex, sharedUniformsRef.current)
          disposeFlagsResources = animatedFlags.dispose
          animatedFlagsMesh = animatedFlags.mesh
          scene.add(animatedFlags.mesh)

          applyDynamicMoodMaterials(MOOD_PRESETS[moodRef.current])
          resetFpsWatchdog(5)
          wakeRenderLoop()
        })
        .catch((err: unknown) => {
          outerArenaPromise = null
          outerArenaState = 'idle'
          if (!disposed) {
            console.error('Outer stadium assets failed to load:', err)
          }
        })

      outerArenaPromise = p
      return p
    }

    let outerArenaTimer: ReturnType<typeof setTimeout> | null = null
    const onStage1ReadyIfComplete = () => {
      if (!mapReady || !activeSkinResources) return
      updateLoadingCar(false)
      ensureSkyDecorLoaded()
      if (!mapMetaRef.current?.noStadium && (qualityTierRef.current === 'high' || presetRef.current === 'stadium')) {
        if (presetRef.current === 'stadium') {
          ensureOuterArenaLoaded()
        } else if (!outerArenaTimer && outerArenaState === 'idle') {
          outerArenaTimer = setTimeout(() => {
            outerArenaTimer = null
            if (!disposed) {
              ensureOuterArenaLoaded()
            }
          }, 280)
        }
      }
    }

    const ensureCarModelLoaded = async (modelUrl: string): Promise<THREE.Group> => {
      if (loadedCarScene && loadedCarModelUrl === modelUrl) {
        return loadedCarScene
      }
      const gltf = await gltfLoader.loadAsync(modelUrl)
      if (disposed) {
        return gltf.scene
      }

      disposeLoadedCarMesh()

      const nextOrigGeos = new Set<THREE.BufferGeometry>()
      const nextOrigMats = new Set<THREE.Material>()

      gltf.scene.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return
        const mesh = obj as THREE.Mesh
        mesh.castShadow = mesh.name !== 'Body_Glass'
        mesh.receiveShadow = true
        if (mesh.geometry) {
          if (
            !mesh.geometry.attributes.tangent &&
            mesh.geometry.index &&
            mesh.geometry.attributes.position &&
            mesh.geometry.attributes.normal &&
            mesh.geometry.attributes.uv
          ) {
            mesh.geometry.computeTangents()
          }
          nextOrigGeos.add(mesh.geometry)
        }
        const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
        if (origMat) {
          mesh.userData.__origMaterial = origMat
          nextOrigMats.add(origMat)
        }
      })

      loadedCarModelUrl = modelUrl
      loadedCarScene = gltf.scene
      carOriginalGeometries = Array.from(nextOrigGeos)
      carOriginalMaterials = Array.from(nextOrigMats)
      carRig.add(gltf.scene)
      return gltf.scene
    }

    // Persistent LRU GPU texture cache across skin switches so shared chassis/wheel/mask maps
    // and recently visited skins switch in 0ms without re-decoding or re-uploading to WebGL.
    const MAX_SKIN_TEX_CACHE = 64
    const skinTexCache = new Map<string, { promise: Promise<THREE.Texture>; tex: THREE.Texture | null }>()
    let activeSkinTextureSet = new Set<THREE.Texture>()

    const getCachedOrLoadSkinTex = (
      rawUrl: string,
      isSrgb: boolean,
      targetTier: QualityTier,
      hasLowRes?: boolean,
      has4k?: boolean
    ): { promise: Promise<THREE.Texture>; alreadyLoaded: boolean } => {
      const resolvedUrl = resolveSkinTextureUrl(rawUrl, targetTier, hasLowRes, has4k)
      const key = `${resolvedUrl}|${isSrgb ? 'srgb' : 'lin'}`
      const existing = skinTexCache.get(key)
      if (existing) {
        // Refresh LRU order
        skinTexCache.delete(key)
        skinTexCache.set(key, existing)
        const tierAniso = getTierAnisotropy(targetTier)
        if (existing.tex && existing.tex.anisotropy !== tierAniso) {
          existing.tex.anisotropy = tierAniso
          existing.tex.needsUpdate = true
        }
        return { promise: existing.promise, alreadyLoaded: existing.tex !== null }
      }

      const tierAniso = getTierAnisotropy(targetTier)
      const entry: { promise: Promise<THREE.Texture>; tex: THREE.Texture | null } = {
        promise: null as unknown as Promise<THREE.Texture>,
        tex: null,
      }
      entry.promise = loadRawTex(resolvedUrl, isSrgb, false, tierAniso)
        .catch((err) => {
          if (resolvedUrl !== rawUrl) {
            return loadRawTex(rawUrl, isSrgb, false, tierAniso)
          }
          throw err
        })
        .then((tex) => {
          if (disposed) {
            tex.dispose()
            return tex
          }
          entry.tex = tex
          return tex
        })
        .catch((err) => {
          skinTexCache.delete(key)
          throw err
        })

      skinTexCache.set(key, entry)
      return { promise: entry.promise, alreadyLoaded: false }
    }

    const trimSkinTexCache = (keepSet: Set<THREE.Texture>) => {
      if (skinTexCache.size <= MAX_SKIN_TEX_CACHE) return
      for (const [k, entry] of skinTexCache) {
        if (skinTexCache.size <= MAX_SKIN_TEX_CACHE) break
        if (entry.tex && !keepSet.has(entry.tex)) {
          entry.tex.dispose()
          skinTexCache.delete(k)
        }
      }
    }

    const prefetchSkinAssets = (
      targetSkin: SkinManifest,
      targetTier: QualityTier = qualityTierRef.current
    ) => {
      if (disposed) return
      const hasLowRes = targetSkin.hasLowResTextures
      const has4k = targetSkin.has4kExportTextures
      const warmPart = (part?: SkinPbrPartManifest) => {
        if (!part) return
        void getCachedOrLoadSkinTex(part.baseUrl, true, targetTier, hasLowRes, has4k).promise.catch(() => {})
        if (part.pbrUrl) void getCachedOrLoadSkinTex(part.pbrUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
        if (part.pbrMaskUrl) void getCachedOrLoadSkinTex(part.pbrMaskUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
        if (part.colorMaskUrl) void getCachedOrLoadSkinTex(part.colorMaskUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
        if (part.coatAoUrl) void getCachedOrLoadSkinTex(part.coatAoUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
        if (part.emissiveUrl) void getCachedOrLoadSkinTex(part.emissiveUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
        if (part.normalUrl) void getCachedOrLoadSkinTex(part.normalUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
      }
      warmPart(targetSkin.parts.skin)
      warmPart(targetSkin.parts.details)
      warmPart(targetSkin.parts.wheels)
      if (targetSkin.parts.glass?.baseUrl) {
        void getCachedOrLoadSkinTex(targetSkin.parts.glass.baseUrl, true, targetTier, hasLowRes, has4k).promise.catch(() => {})
      }
      if (targetSkin.parts.glass?.emissiveUrl) {
        void getCachedOrLoadSkinTex(targetSkin.parts.glass.emissiveUrl, false, targetTier, hasLowRes, has4k).promise.catch(() => {})
      }
    }

    if (prefetchSkinRef) {
      prefetchSkinRef.current = (s: SkinManifest) => prefetchSkinAssets(s, qualityTierRef.current)
    }

    const applySkin = (
      targetSkin: SkinManifest,
      targetTier: QualityTier = qualityTierRef.current
    ): Promise<void> => {
      const requestKey = `${targetSkin.id}|${targetTier}|${targetSkin.parts.skin.baseUrl}`
      if (
        activeSkinIdApplied === targetSkin.id &&
        activeQualityApplied === targetTier &&
        activeSkinBaseUrlApplied === targetSkin.parts.skin.baseUrl &&
        activeSkinResources
      ) {
        return Promise.resolve()
      }
      if (inFlightSkinKey === requestKey && inFlightSkinPromise) {
        return inFlightSkinPromise
      }

      inFlightSkinKey = requestKey
      const seq = ++skinLoadSeq
      setLoadError(null)

      const hasLowRes = targetSkin.hasLowResTextures
      const has4k = targetSkin.has4kExportTextures
      const ephemeralTextures: THREE.Texture[] = []
      const usedCachedTextures = new Set<THREE.Texture>()
      const ownedMaterials: THREE.Material[] = []
      let anyPendingNetworkLoad = !(loadedCarScene && loadedCarModelUrl === targetSkin.modelUrl)

      const loadSkinTex = (rawUrl: string, isSrgb: boolean): Promise<THREE.Texture> => {
        const { promise, alreadyLoaded } = getCachedOrLoadSkinTex(
          rawUrl,
          isSrgb,
          targetTier,
          hasLowRes,
          has4k
        )
        if (!alreadyLoaded) {
          anyPendingNetworkLoad = true
        }
        return promise.then((tex) => {
          usedCachedTextures.add(tex)
          return tex
        })
      }

      const loadPartTextures = async (part: SkinPbrPartManifest): Promise<ResolvedPbrPartTextures> => {
        const [base, pbr, pbrMask, colorMask, coatAo, emissive, normal] = await Promise.all([
          loadSkinTex(part.baseUrl, true),
          part.pbrUrl ? loadSkinTex(part.pbrUrl, false) : Promise.resolve(blackFallbackTex),
          part.pbrMaskUrl
            ? loadSkinTex(part.pbrMaskUrl, false)
            : Promise.resolve(
                (() => {
                  const r = Math.round(THREE.MathUtils.clamp(part.defaultRoughness ?? 0.5, 0, 1) * 255)
                  const g = Math.round(THREE.MathUtils.clamp(part.defaultMetalness ?? 0.0, 0, 1) * 255)
                  const fallback = createSolid1x1Texture(r, g, 255, 0)
                  ephemeralTextures.push(fallback)
                  return fallback
                })()
              ),
          part.colorMaskUrl ? loadSkinTex(part.colorMaskUrl, false) : Promise.resolve(blackFallbackTex),
          part.coatAoUrl ? loadSkinTex(part.coatAoUrl, false) : Promise.resolve(coatAoFallbackTex),
          part.emissiveUrl ? loadSkinTex(part.emissiveUrl, false) : Promise.resolve(blackFallbackTex),
          part.normalUrl ? loadSkinTex(part.normalUrl, false, ) : Promise.resolve(null),
        ])
        return { base, pbr, pbrMask, colorMask, coatAo, emissive, normal }
      }

      const loadGlassTextures = async (
        glassSpec: SkinGlassPartManifest | undefined
      ): Promise<{ base: THREE.Texture | null; emissive: THREE.Texture }> => {
        const [base, emissive] = await Promise.all([
          glassSpec?.baseUrl ? loadSkinTex(glassSpec.baseUrl, true) : Promise.resolve(null),
          glassSpec?.emissiveUrl ? loadSkinTex(glassSpec.emissiveUrl, false) : Promise.resolve(blackFallbackTex),
        ])
        return { base, emissive }
      }

      // Kick off texture lookups synchronously so we know if everything is already in GPU cache
      const skinPartPromise = loadPartTextures(targetSkin.parts.skin)
      const detailsPartPromise = targetSkin.parts.details
        ? loadPartTextures(targetSkin.parts.details)
        : Promise.resolve(null)
      const wheelsPartPromise = targetSkin.parts.wheels
        ? loadPartTextures(targetSkin.parts.wheels)
        : Promise.resolve(null)
      const glassPartPromise = loadGlassTextures(targetSkin.parts.glass)

      if (anyPendingNetworkLoad || !mapReady) {
        updateLoadingCar(true)
      }

      const loadPromise = (async () => {
        if (anyPendingNetworkLoad && mapReady) {
          await waitForNextPaint()
        }
        return Promise.all([
          ensureCarModelLoaded(targetSkin.modelUrl),
          skinPartPromise,
          detailsPartPromise,
          wheelsPartPromise,
          glassPartPromise,
        ])
      })()
        .then(([carScene, skinTex, detailsTex, wheelsTex, glassTex]) => {
          if (disposed || seq !== skinLoadSeq) {
            disposeSkinGpuResources({ textures: ephemeralTextures, materials: ownedMaterials })
            return
          }
          inFlightSkinKey = null
          inFlightSkinPromise = null

          const shared = sharedUniformsRef.current
          const zeroOffset = new THREE.Vector3(0, 0, 0)
          const skinAllowsSecondary = Boolean(targetSkin.studio.secondaryZone)
          const iridescenceActive = configRef.current.finish === 'pearlescent'
          const nextFinishMaterials: THREE.MeshPhysicalMaterial[] = []

          const skinMat = buildTrackmaniaPbrMaterial(
            `${targetSkin.id}_Skin`,
            targetSkin.id,
            targetSkin.parts.skin,
            skinTex,
            shared,
            zeroOffset,
            skinAllowsSecondary,
            iridescenceActive
          )
          ownedMaterials.push(skinMat)
          if (targetSkin.parts.skin.finishApplies) {
            nextFinishMaterials.push(skinMat)
          }

          let detailsMat: THREE.MeshPhysicalMaterial | null = null
          if (targetSkin.parts.details && detailsTex) {
            detailsMat = buildTrackmaniaPbrMaterial(
              `${targetSkin.id}_Details`,
              targetSkin.id,
              targetSkin.parts.details,
              detailsTex,
              shared,
              zeroOffset,
              skinAllowsSecondary,
              iridescenceActive
            )
            ownedMaterials.push(detailsMat)
            if (targetSkin.parts.details.finishApplies) {
              nextFinishMaterials.push(detailsMat)
            }
          }

          const glassMat = buildGlassMaterial(targetSkin.parts.glass, glassTex, shared)
          ownedMaterials.push(glassMat)

          carScene.traverse((obj) => {
            if (!(obj as THREE.Mesh).isMesh) return
            const mesh = obj as THREE.Mesh
            const origMat = (mesh.userData.__origMaterial as THREE.Material | undefined) ?? mesh.material

            if (mesh.name === 'Body_Skin') {
              mesh.material = skinMat
            } else if (mesh.name === 'Body_Details') {
              mesh.material = detailsMat ?? origMat
            } else if (mesh.name === 'Body_Glass') {
              mesh.material = glassMat
              mesh.castShadow = false
            } else if (mesh.name.startsWith('Wheel_')) {
              if (targetSkin.parts.wheels && wheelsTex) {
                const wheelMat = buildTrackmaniaPbrMaterial(
                  `${targetSkin.id}_${mesh.name}`,
                  targetSkin.id,
                  targetSkin.parts.wheels,
                  wheelsTex,
                  shared,
                  mesh.position.clone(),
                  skinAllowsSecondary,
                  iridescenceActive
                )
                ownedMaterials.push(wheelMat)
                if (targetSkin.parts.wheels.finishApplies) {
                  nextFinishMaterials.push(wheelMat)
                }
                mesh.material = wheelMat
              } else {
                mesh.material = origMat
              }
            }
          })

          const prevResources = activeSkinResources
          // Only store ephemeral textures on activeSkinResources so cached GPU textures stay alive in skinTexCache
          activeSkinResources = { textures: ephemeralTextures, materials: ownedMaterials }
          activeSkinTextureSet = usedCachedTextures
          trimSkinTexCache(activeSkinTextureSet)
          activeSkinIdApplied = targetSkin.id
          activeQualityApplied = targetTier
          activeSkinBaseUrlApplied = targetSkin.parts.skin.baseUrl
          finishMaterialsRef.current = nextFinishMaterials
          contactShadowMesh.visible = true

          disposeSkinGpuResources(prevResources)
          markShadowDirty()
          if (mapReady) {
            renderer.render(scene, camera)
          }
          wakeRenderLoop()
          onStage1ReadyIfComplete()
        })
        .catch((err: unknown) => {
          disposeSkinGpuResources({ textures: ephemeralTextures, materials: ownedMaterials })
          if (disposed || seq !== skinLoadSeq) return
          inFlightSkinKey = null
          inFlightSkinPromise = null
          setLoadError(err instanceof Error ? err.message : 'Failed to load skin assets')
          updateLoadingCar(false)
        })

      inFlightSkinPromise = loadPromise
      return loadPromise
    }

    const applyQualityTier = (nextTier: QualityTier) => {
      if (nextTier === activeRendererTier && activeQualityApplied === nextTier) {
        return
      }
      const qSeq = ++qualitySwitchSeq
      updateLoadingCar(true)

      void (async () => {
        await waitForNextPaint()
        if (disposed || qSeq !== qualitySwitchSeq) return

        if (nextTier !== activeRendererTier) {
          activeRendererTier = nextTier
          const dpr = getTargetDpr(nextTier)
          renderer.setPixelRatio(dpr)
          renderer.setSize(viewportWidth, viewportHeight)
          applyShadowMapResolution(nextTier)

          if (nextTier === 'lite') {
            evictInactiveMoodHdrs(moodRef.current)
          } else {
            resetFpsWatchdog(8)
          }
        }

        const currentSkin = skinRef.current
        const needsSkinReload =
          Boolean(currentSkin.hasLowResTextures) ||
          activeSkinIdApplied !== currentSkin.id ||
          activeSkinBaseUrlApplied !== currentSkin.parts.skin.baseUrl ||
          !activeSkinResources

        if (needsSkinReload) {
          await applySkin(currentSkin, nextTier)
        } else if (activeSkinResources) {
          const nextAniso = getTierAnisotropy(nextTier)
          for (const tex of activeSkinTextureSet) {
            if (tex.anisotropy !== nextAniso) {
              tex.anisotropy = nextAniso
              tex.needsUpdate = true
            }
          }
          activeQualityApplied = nextTier
        }

        if (disposed || qSeq !== qualitySwitchSeq) return

        if (nextTier === 'high' && !mapMetaRef.current?.noStadium && mapReady && activeSkinResources) {
          await ensureOuterArenaLoaded()
        }

        if (disposed || qSeq !== qualitySwitchSeq) return
        if (mapReady && activeSkinResources) {
          markShadowDirty()
          renderer.render(scene, camera)
          updateLoadingCar(false)
        }
        wakeRenderLoop()
      })()
    }

    const loadMapFromUrl = (targetUrl: string) => {
      if (loadedMapUrl === targetUrl && mapReady) return
      loadedMapUrl = targetUrl
      gltfLoader
        .loadAsync(targetUrl)
        .then((mapGltf) => {
          if (disposed || loadedMapUrl !== targetUrl) return
          if (batchedMapGroup) {
            scene.remove(batchedMapGroup)
            batchedMapGroup = null
          }
          disposeMapResources?.()
          const batchedMap = buildBatchedMapFromGltf(
            mapGltf.scene,
            waterMat,
            getTierAnisotropy(qualityTierRef.current)
          )
          disposeMapResources = batchedMap.dispose
          mapLampMaterials = batchedMap.lampMaterials
          mapBorderMaterials = batchedMap.borderMaterials
          batchedMapGroup = batchedMap.group
          applyMapPlacement(mapMetaRef.current)
          applyDynamicMoodMaterials(MOOD_PRESETS[moodRef.current])
          scene.add(batchedMap.group)
          mapReady = true
          markShadowDirty()
          wakeRenderLoop()
          onStage1ReadyIfComplete()
        })
        .catch((err: unknown) => {
          if (disposed) return
          setLoadError(err instanceof Error ? err.message : 'Failed to load 3D track map')
          updateLoadingCar(false)
        })
    }

    const applyMapPlacement = (meta: MapMetaConfig | null) => {
      const spawn = meta?.carSpawn ?? [0, 0, 0]
      const ox = -spawn[0]
      const oy = -spawn[1]
      const oz = -spawn[2]
      if (batchedMapGroup) {
        batchedMapGroup.position.set(ox, oy, oz)
      }
      for (const item of customMapLights) {
        item.light.position.set(
          item.basePos[0] + ox,
          item.basePos[1] + oy,
          item.basePos[2] + oz
        )
      }
      const yawRad = ((meta?.carYaw ?? 0) * Math.PI) / 180
      const pitchRad = ((meta?.carPitch ?? 0) * Math.PI) / 180
      const rollRad = ((meta?.carRoll ?? 0) * Math.PI) / 180
      carRig.rotation.order = 'YXZ'
      carRig.rotation.y = yawRad
      carRig.rotation.x = pitchRad
      carRig.rotation.z = rollRad
      contactShadowMesh.rotation.order = 'YXZ'
      contactShadowMesh.rotation.y = yawRad
      contactShadowMesh.rotation.x = -Math.PI / 2 + pitchRad
      contactShadowMesh.rotation.z = rollRad
      contactShadowMesh.position.set(Math.sin(yawRad) * -0.02, 0.012, Math.cos(yawRad) * -0.02)
      markShadowDirty()
    }

    const applyMapMeta = (nextMeta: MapMetaConfig | null) => {
      const prevUrl = loadedMapUrl
      mapMetaRef.current = nextMeta
      applyMapPlacement(nextMeta)

      const nextEnvSig = JSON.stringify({
        id: nextMeta?.id,
        url: nextMeta?.mapUrl,
        noStadium: nextMeta?.noStadium,
        defaultMood: nextMeta?.defaultMood,
        fog: nextMeta?.fog,
        lighting: nextMeta?.lighting,
        lightsLen: nextMeta?.lights?.length ?? 0,
      })

      if (nextEnvSig !== appliedEnvSignature) {
        appliedEnvSignature = nextEnvSig
        disposeCustomChasmSky()
        rebuildCustomMapLights(nextMeta)
        applyMood(moodRef.current)
      }

      applyCameraFov()
      const nextMapUrl = nextMeta?.mapUrl ?? '/models/map.glb'
      const nextHeroCameraSig = JSON.stringify(nextMeta?.cameraPresets?.hero ?? null)
      if (nextMapUrl !== prevUrl || nextHeroCameraSig !== appliedHeroCameraSig) {
        appliedHeroCameraSig = nextHeroCameraSig
        const eff = getEffectiveCameraPreset(presetRef.current, nextMeta)
        cameraGoalRef.current.pos.set(...eff.pos)
        cameraGoalRef.current.target.set(...eff.target)
        cameraGoalRef.current.active = true
      }
      loadMapFromUrl(nextMapUrl)
      if (!nextMeta?.noStadium && (qualityTierRef.current === 'high' || presetRef.current === 'stadium')) {
        ensureOuterArenaLoaded()
      }
      wakeRenderLoop()
    }

    runtimeHandlesRef.current = {
      applyMood,
      applySkin,
      applyQualityTier,
      applyMapMeta,
      applyCameraFov,
      ensureOuterArenaLoaded,
      wakeRenderLoop,
    }

    // Stage 1A: Inner Track Map + optional /models/map.meta.json
    if (!mapMetaRef.current) {
      fetch('/models/map.meta.json')
        .then((res) => (res.ok ? (res.json() as Promise<MapMetaConfig>) : null))
        .then((fetchedMeta) => {
          if (disposed || !fetchedMeta || mapMetaRef.current) return
          applyMapMeta(fetchedMeta)
        })
        .catch(() => {
          // Ignore missing map.meta.json
        })
    }
    loadMapFromUrl(mapMetaRef.current?.mapUrl ?? '/models/map.glb')

    // Stage 1B: Initial Skin + Vehicle Mesh
    applySkin(skinRef.current, qualityTierRef.current)

    // If initial camera preset explicitly requests the full Stadium256 arena, begin streaming it
    if (presetRef.current === 'stadium') {
      ensureOuterArenaLoaded()
    }

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(Math.floor(entry.contentRect.width), 200)
        const h = Math.max(Math.floor(entry.contentRect.height), 200)
        viewportWidth = w
        viewportHeight = h
        const nextAspect = w / h
        camera.aspect = nextAspect
        const eff = getEffectiveCameraPreset(presetRef.current, mapMetaRef.current)
        camera.fov = eff.fov ?? computeResponsiveFov(nextAspect)
        camera.updateProjectionMatrix()
        const dpr = getTargetDpr(qualityTierRef.current)
        renderer.setPixelRatio(dpr)
        renderer.setSize(w, h)
        wakeRenderLoop()
      }
    })
    resizeObserver.observe(container)

    let rafId = 0
    let prevTime = performance.now()
    const sweepEuler = new THREE.Euler()
    const sweepQuat = new THREE.Quaternion()

    const handleVisibilityChange = () => {
      prevTime = performance.now()
      resetFpsWatchdog(4)
      if (!document.hidden) {
        wakeRenderLoop()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate)

      if (document.hidden) {
        prevTime = now
        return
      }

      const currentTier = qualityTierRef.current
      const isUnderbody = presetRef.current === 'underbody'
      const targetLiftY = isUnderbody ? 1.32 : 0.0
      const targetRollZ = isUnderbody ? -0.48 : 0.0
      const liftAnimating =
        Math.abs(carRig.position.y - targetLiftY) > 0.002 ||
        Math.abs(carRig.rotation.z - targetRollZ) > 0.002

      // On software WebGL (Graphics Acceleration off), render 0 FPS when idle so UI controls never freeze
      if (
        softwareRendererRef.current &&
        !isSceneLoading &&
        !softwareNeedsRender &&
        !cameraGoalRef.current.active &&
        !liftAnimating &&
        !isUserInteracting
      ) {
        prevTime = now
        return
      }

      // On 'lite' tier, throttle idle parked frames to ~12 FPS (83 ms) after 400 ms of inactivity
      if (
        !softwareRendererRef.current &&
        currentTier === 'lite' &&
        !isSceneLoading &&
        !cameraGoalRef.current.active &&
        !liftAnimating &&
        !isUserInteracting &&
        now - lastInteractionMs > 400
      ) {
        if (now - lastLiteRenderMs < 83) {
          return
        }
      }
      lastLiteRenderMs = now

      const rawDtSec = (now - prevTime) / 1000
      prevTime = now

      // Runtime FPS auto-downgrade watchdog on 'high' tier + masked software-WebGL detector (<7.4 FPS on 'lite')
      if (downloadingSkinRef.current) {
        // DDS encoding stalls the main thread independently of GPU performance.
        resetFpsWatchdog(4)
      } else if (!isSceneLoading && rawDtSec > 0 && rawDtSec < 2.0) {
        if (fpsWarmupFrames > 0) {
          fpsWarmupFrames--
        } else if (!autoDowngradeTriggered && currentTier === 'high') {
          const frameMs = rawDtSec * 1000
          if (fpsSampleCount === FPS_WINDOW_SIZE) {
            fpsRunningSumMs -= fpsFrameMsBuffer[fpsWriteIdx]
          } else {
            fpsSampleCount++
          }
          fpsFrameMsBuffer[fpsWriteIdx] = frameMs
          fpsRunningSumMs += frameMs
          fpsWriteIdx = (fpsWriteIdx + 1) % FPS_WINDOW_SIZE

          // Fast-path software/2-FPS stall after 8 frames (>150 ms avg), or normal 45-frame <26 FPS downgrade
          if (
            (fpsSampleCount >= 8 && fpsRunningSumMs / fpsSampleCount > 150) ||
            (fpsSampleCount === FPS_WINDOW_SIZE &&
              fpsRunningSumMs / FPS_WINDOW_SIZE > FPS_DOWNGRADE_THRESHOLD_MS)
          ) {
            autoDowngradeTriggered = true
            if (fpsRunningSumMs / fpsSampleCount > 150 && !softwareRendererRef.current) {
              softwareRendererRef.current = true
              renderer.setPixelRatio(1)
              renderer.setSize(viewportWidth, viewportHeight)
              onSoftwareDetectedRef.current?.()
            }
            onAutoDowngradeRef.current?.()
          }
        } else if (!softwareRendererRef.current && currentTier === 'lite') {
          const frameMs = rawDtSec * 1000
          liteSlowFrameCount++
          liteSlowRunningMs += frameMs
          if (liteSlowFrameCount >= SW_FALLBACK_WINDOW) {
            if (liteSlowRunningMs / liteSlowFrameCount > SW_FALLBACK_THRESHOLD_MS) {
              softwareRendererRef.current = true
              renderer.setPixelRatio(1)
              renderer.setSize(viewportWidth, viewportHeight)
              onSoftwareDetectedRef.current?.()
            }
            liteSlowFrameCount = 0
            liteSlowRunningMs = 0
          }
        }
      } else if (rawDtSec >= 2.0) {
        resetFpsWatchdog(4)
      }

      const dt = Math.min(Math.max(rawDtSec, 0), 0.05)

      const tSec = now * 0.001
      const u = sharedUniformsRef.current
      u.uTime.value = tSec

      waterNormal.offset.x = (now * 0.000018) % 1
      waterNormal.offset.y = (now * 0.000014) % 1

      if (skyCloudMesh && skyCloudMesh.visible) {
        skyCloudMesh.rotation.y = tSec * 0.009
      }

      if (stadiumBeamMaterial && stadiumBeamMaterial.opacity > 0.005 && stadiumDynamicBeams.length > 0) {
        for (const beam of stadiumDynamicBeams) {
          const ph = beam.phase * Math.PI * 2
          const tiltX = Math.sin(tSec * 0.36 + ph) * 0.055
          const tiltZ = Math.cos(tSec * 0.25 + ph + 1.2) * 0.038
          sweepEuler.set(tiltX, 0, tiltZ)
          sweepQuat.setFromEuler(sweepEuler)
          beam.mesh.quaternion.copy(beam.baseQuat).multiply(sweepQuat)
        }
      }

      if (liftAnimating) {
        const lerpAlpha = 1 - Math.exp(-dt * 6.5)
        carRig.position.y = THREE.MathUtils.lerp(carRig.position.y, targetLiftY, lerpAlpha)
        carRig.rotation.z = THREE.MathUtils.lerp(carRig.rotation.z, targetRollZ, lerpAlpha)
        if (
          Math.abs(carRig.position.y - targetLiftY) <= 0.002 &&
          Math.abs(carRig.rotation.z - targetRollZ) <= 0.002
        ) {
          carRig.position.setY(targetLiftY)
          carRig.rotation.z = targetRollZ
        }
        markShadowDirty()
      }

      if (cameraGoalRef.current.active) {
        const camAlpha = 1 - Math.exp(-dt * 5.8)
        camera.position.lerp(cameraGoalRef.current.pos, camAlpha)
        controls.target.lerp(cameraGoalRef.current.target, camAlpha)
        if (
          camera.position.distanceTo(cameraGoalRef.current.pos) < 0.025 &&
          controls.target.distanceTo(cameraGoalRef.current.target) < 0.025
        ) {
          cameraGoalRef.current.active = false
        }
      }

      if (
        softwareRendererRef.current &&
        !cameraGoalRef.current.active &&
        !liftAnimating &&
        !isUserInteracting
      ) {
        // OrbitControls damping may need a couple extra frames after pointer release to settle
        const prevCamX = camera.position.x
        const prevCamY = camera.position.y
        const prevCamZ = camera.position.z
        const prevTargetX = controls.target.x
        const prevTargetY = controls.target.y
        const prevTargetZ = controls.target.z
        controls.update()
        const stillSettling =
          Math.abs(camera.position.x - prevCamX) > 1e-4 ||
          Math.abs(camera.position.y - prevCamY) > 1e-4 ||
          Math.abs(camera.position.z - prevCamZ) > 1e-4 ||
          Math.abs(controls.target.x - prevTargetX) > 1e-4 ||
          Math.abs(controls.target.y - prevTargetY) > 1e-4 ||
          Math.abs(controls.target.z - prevTargetZ) > 1e-4
        softwareNeedsRender = stillSettling
      } else {
        controls.update()
      }

      const isBelowGround = camera.position.y < 0.02
      const underViewFactor = THREE.MathUtils.clamp((0.25 - camera.position.y) / 0.65, 0, 1)
      const liftRatio = Math.max(
        THREE.MathUtils.clamp(carRig.position.y / 1.32, 0, 1),
        underViewFactor
      )
      underLight.intensity = liftRatio * 4.2
      contactShadowMat.opacity = contactShadowBaseOpacity * (1.0 - liftRatio * 0.92)
      if (activeSkinResources) {
        contactShadowMesh.visible = !isBelowGround && contactShadowMat.opacity > 0.01
      }
      if (batchedMapGroup) {
        batchedMapGroup.visible = !isBelowGround
      }

      const camDist = camera.position.distanceTo(controls.target)
      const targetNear = THREE.MathUtils.clamp(camDist * 0.015, 0.25, 3.8)
      if (Math.abs(camera.near - targetNear) > 0.04) {
        camera.near = targetNear
        camera.updateProjectionMatrix()
      }

      renderer.render(scene, camera)
    }

    rafId = requestAnimationFrame(animate)

    return () => {
      disposed = true
      runtimeHandlesRef.current = null
      cancelAnimationFrame(rafId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      resizeObserver.disconnect()
      if (resetCameraRef) {
        resetCameraRef.current = null
      }
      if (captureCameraRef) {
        captureCameraRef.current = null
      }
      if (prefetchSkinRef) {
        prefetchSkinRef.current = null
      }
      if (outerArenaTimer) {
        clearTimeout(outerArenaTimer)
        outerArenaTimer = null
      }
      domCanvas.removeEventListener('pointerdown', handleCanvasPointerDown)
      domCanvas.removeEventListener('pointerup', handleCanvasPointerUp)
      domCanvas.removeEventListener('wheel', wakeRenderLoop)
      domCanvas.removeEventListener('touchstart', wakeRenderLoop)
      controls.removeEventListener('start', handleControlStart)
      controls.removeEventListener('change', wakeRenderLoop)
      controls.removeEventListener('end', handleControlEnd)
      controls.dispose()
      disposeCustomChasmSky()
      rebuildCustomMapLights(null)
      if (fallbackEnvRT) fallbackEnvRT.dispose()
      for (const rt of envTargets.values()) rt.dispose()
      for (const st of skyTextures.values()) st.dispose()
      pmrem.dispose()
      disposeMapResources?.()
      disposeStadiumResources?.()
      disposeFlagsResources?.()
      disposeSkyDecorResources?.()
      disposeSkinGpuResources(activeSkinResources)
      for (const entry of skinTexCache.values()) {
        if (entry.tex) entry.tex.dispose()
      }
      skinTexCache.clear()
      activeSkinTextureSet.clear()
      disposeLoadedCarMesh()
      blackFallbackTex.dispose()
      coatAoFallbackTex.dispose()
      contactShadowGeo.dispose()
      contactShadowMat.dispose()
      contactShadowTex.dispose()
      waterNormal.dispose()
      waterMat.dispose()
      for (const t of sceneTextures) t.dispose()
      disposeSunShadowMap()
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div
      ref={containerRef}
      className={`viewport-canvas-wrap ${placingCar ? 'cursor-crosshair' : ''}`}
      aria-label={`Interactive 3D ${skin.name} preview`}
    >
      {loadingCar && (
        <div
          className="viewport-loader"
          role="status"
          aria-live="polite"
          aria-label="Loading 3D scene"
        >
          <span className="ds-title rounded-sm border border-white/15 bg-carbon-chamber/95 px-md py-xs text-paddock-chalk shadow-lg">
            Loading...
          </span>
        </div>
      )}
      {loadError && (
        <div className="viewport-loader viewport-error" role="alert">
          <span>{loadError}</span>
        </div>
      )}
    </div>
  )
}
