import React from 'react'
import { MOOD_PRESETS, type MoodPresetConfig } from '../utils/stadiumMoods'
import { buildBatchedMapFromGltf, buildBatchedStadiumFromGltf, type SearchlightBeamNode } from '../utils/stadiumGeometry'
import { createCarEffectsController, evaluateGarageArcPose, garagePairPose, type GarageTransitionMode } from '../utils/carEffects'
import { nameMask, plate, supportsDriverName } from '../utils/driverName'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  ALWAYS_ON_TRIGGER_ALPHA,
  BRAKE_CONTOUR_GAIN,
  BRAKE_TRIGGER_ALPHA,
  TOPO_CONTOUR_WHITE,
  TOPO_GLOW_SOFTENING,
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
  garageNeighbors?: readonly { skin: SkinManifest; config: SkinStudioConfig; index: number; offset: number }[]
  onGarageSelect?: (index: number, dir?: number) => void
  garageSwitch?: { seq: number; dir: number; mode: GarageTransitionMode }
  cameraPreset: CameraPreset
  studioFrame: React.RefObject<HTMLDivElement | null>
  braking: boolean
  driving?: boolean
  showcase: boolean
  photoMode?: boolean
  idleOrbit?: boolean
  mood: StadiumMood
  qualityTier?: QualityTier
  mapMeta?: MapMetaConfig | null
  placingCar?: boolean
  onPlaceCar?: (spawn: [number, number, number]) => void
  resetCameraRef?: React.MutableRefObject<(() => void) | null>
  captureCameraRef?: React.MutableRefObject<(() => MapCameraPresetOverride | null) | null>
  captureScreenshotRef?: React.MutableRefObject<(() => Promise<Blob | null>) | null>
  prefetchSkinRef?: React.MutableRefObject<((skin: SkinManifest, preferredTier?: QualityTier) => void) | null>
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
  uGradientOffset: { value: number }
  uProjection: { value: number }
  uSecondaryMode: { value: number }
  uFinishMode: { value: number }
  uGlowIntensity: { value: number }
  uMoodEmissiveBoost: { value: number }
  uVehicleLightsOn: { value: number }
  uBrake: { value: number }
  uNameplateAlwaysOn: { value: boolean }
  uPatternAlwaysOn: { value: boolean }
  uTime: { value: number }
}

function moodVehicleLightsOn(mood: StadiumMood): number {
  if (mood === 'night') return 1.0
  if (mood === 'sunset') return 0.75
  if (mood === 'sunrise') return 0.15
  return 0.0
}

interface SkinGpuResources {
  textures: THREE.Texture[]
  materials: THREE.Material[]
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  hero: { pos: [-3.85, 1.48, 4.25], target: [0, 0.46, 0.08] },
  front: { pos: [0, 1.25, 5.85], target: [0, 0.5, 0] },
  side: { pos: [-6.4, 1.1, 0], target: [0, 0.5, 0] },
  cockpit: { pos: [-1.6, 2.26, 0.9], target: [0, 0.82, -0.15] },
  garage: { pos: [-4.65, 1.95, 5.2], target: [0, 0.23, 0.12] },
  pair: { pos: [1.65, 3.6, 8.6], target: [1.65, 0.12, -0.3] },
  lineup: { pos: [0, 4.8, 11.6], target: [0, 0.08, -0.55] },
  top: { pos: [-0.65, 5.35, 1.65], target: [0, 0.35, 0] },
  rear: { pos: [0.65, 1.62, -5.2], target: [0, 0.62, -0.18] },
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
  if (yawDeg !== 0 && preset !== 'wide' && preset !== 'stadium') {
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

function createShowcase(camera: THREE.PerspectiveCamera, controls: OrbitControls, yaw: number) {
  const start = camera.position.clone()
  const target = controls.target.clone()
  const offset = new THREE.Spherical().setFromVector3(start.clone().sub(target))
  const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
  const startAngle = wrap(offset.theta - yaw)
  // Keep the lens on an orbit while independently tracking details on the car.
  const axis = new THREE.Vector3(0, 1, 0)
  const shot = (angle: number, polar: number, radius: number, x: number, y: number, z: number) => ({
    orbit: new THREE.Vector3(angle, polar, radius),
    aim: new THREE.Vector3(x, y, z).applyAxisAngle(axis, yaw),
  })
  const shots = [
    { orbit: new THREE.Vector3(startAngle, offset.phi, offset.radius), aim: target },
    shot(0.06, 1.48, 5.45, 0, 0.48, 0.4),
    shot(-0.64, 1.14, 2.55, -0.26, 0.53, 1.12),
    shot(-1.28, 1.4, 5.6, 0, 0.54, 0),
    shot(-1.46, 1.88, 3.6, 0, 1.43, 0.28),
    shot(-1.72, 1.94, 3.05, 0, 1.43, -0.36),
    shot(-1.94, 1.39, 5.6, 0, 0.54, 0),
    shot(-2.36, 0.59, 2.05, 0, 0.84, -0.16),
    shot(-3.04, 1.35, 5.25, 0, 0.6, -0.42),
    shot(-3.37, 1.52, 2.35, 0, 0.68, -1.62),
    shot(-4.5, 1.22, 6.2, 0, 0.55, 0),
    { orbit: new THREE.Vector3(-4.5 + wrap(startAngle + 4.5), offset.phi, offset.radius), aim: target },
  ]
  // Match tangents across the loop without interpolating a full turn at the seam.
  const segments = shots.length - 1
  const turn = shots[segments].orbit.x - startAngle
  const points = [shots[segments - 1], ...shots, shots[1]]
  const angles = points.map(s => s.orbit.clone())
  angles[0].x -= turn
  angles[angles.length - 1].x += turn
  const orbit = new THREE.CatmullRomCurve3(angles, false, 'catmullrom', 0.35)
  const aim = new THREE.CatmullRomCurve3(points.map(s => s.aim), false, 'catmullrom', 0.35)
  const point = new THREE.Vector3()
  const secondsPerShot = 4
  const { smoothstep } = THREE.MathUtils
  return {
    start,
    target,
    phase: 0,
    get lift() {
      return smoothstep(this.phase, 3, 4) * (1 - smoothstep(this.phase, 5, 6))
    },
    get brake() {
      return smoothstep(this.phase, 8, 8.1) * (1 - smoothstep(this.phase, 9.2, 9.4))
    },
    update(dt: number) {
      this.phase = (this.phase + dt / secondsPerShot) % segments
      const t = (1 + this.phase) / (points.length - 1)
      orbit.getPoint(t, point)
      aim.getPoint(t, controls.target)
      camera.position.setFromSphericalCoords(Math.max(controls.minDistance, point.z), point.y, yaw + point.x)
        .add(controls.target)
    },
  }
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

  mat.customProgramCacheKey = () => 'tm-pbr-manifest-v21'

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
    shader.uniforms.uContourAlwaysOn = partPrefix === 'Details' ? shared.uNameplateAlwaysOn : shared.uPatternAlwaysOn
    shader.uniforms.uNameMask = shared.uNameMask
    shader.uniforms.uNameEnabled = partPrefix === 'Details' ? shared.uNameEnabled : { value: 0 }
    shader.uniforms.uTopoBody = { value: skinId === 'ltw-topo' && partPrefix === 'Skin' ? 1 : 0 }
    shader.uniforms.uTopoDetails = { value: skinId === 'ltw-topo' && partPrefix === 'Details' ? 1 : 0 }

    shader.uniforms.uColor1Srgb = shared.uColor1Srgb
    shader.uniforms.uColor2Srgb = shared.uColor2Srgb
    shader.uniforms.uSecondaryColorLin = shared.uSecondaryColorLin
    shader.uniforms.uValueRamp = shared.uValueRamp
    shader.uniforms.uIsSolid = shared.uIsSolid
    shader.uniforms.uAngleRad = shared.uAngleRad
    shader.uniforms.uGradientOffset = shared.uGradientOffset
    shader.uniforms.uProjection = shared.uProjection
    shader.uniforms.uSecondaryMode = shared.uSecondaryMode
    shader.uniforms.uFinishMode = shared.uFinishMode
    shader.uniforms.uGlowIntensity = shared.uGlowIntensity
    shader.uniforms.uMoodEmissiveBoost = shared.uMoodEmissiveBoost
    shader.uniforms.uVehicleLightsOn = shared.uVehicleLightsOn
    shader.uniforms.uBrake = shared.uBrake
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
        uniform float uGradientOffset;
        uniform float uProjection;
        uniform float uSecondaryMode;
        uniform float uFinishMode;
        uniform float uGlowIntensity;
        uniform float uMoodEmissiveBoost;
        uniform float uVehicleLightsOn;
        uniform float uBrake;
        uniform float uUsePbrTex;
        uniform float uUseColorMask;
        uniform float uColorMaskHasSecondary;
        uniform float uPaintable;
        uniform float uSecondaryPaintable;
        uniform float uFinishApplies;
        uniform float uPaintMetalnessScale;
        uniform float uEmissiveMode;
        uniform float uEmissiveTriggerBrake;
        uniform bool uContourAlwaysOn;
        uniform sampler2D uNameMask;
        uniform float uNameEnabled;
        uniform float uTopoBody;
        uniform float uTopoDetails;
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
        bool topoName = onPlate && uTopoDetails > 0.5;
        vec2 inkUv = vec2(${plate.inkX}.5, ${plate.inkY}.5) / 4096.0;
        vec2 nameDx = dFdx(nameUv);
        vec2 nameDy = dFdy(nameUv);
        float coverage = 0.0;
        if (onPlate) {
          coverage = textureGrad(uNameMask, nameUv, nameDx, nameDy).r;
          vec4 ink = topoName ? vec4(1.0) : texelFetch(map, ivec2(inkUv * vec2(textureSize(map, 0))), 0);
          vec3 base = mix(vec3(49.0 / 255.0), sRGBTransferOETF(ink).rgb, coverage);
          diffuseColor.rgb = sRGBTransferEOTF(vec4(base, 1.0)).rgb;
          if (topoName) {
            tmColorMask = vec4(coverage, 0.0, 0.0, 1.0);
          } else if (uUseColorMask > 0.5) {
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
        float tmSpatialT = clamp(dot(tmSpatial, tmDir) * 0.5 + 0.5 - uGradientOffset, 0.0, 1.0);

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
        if (topoName) {
          tmEm = vec4(vec3(coverage), ${BRAKE_TRIGGER_ALPHA}.0 / 255.0);
        } else if (onPlate) {
          tmEm = texelFetch(uEmissiveTex, ivec2(inkUv * vec2(textureSize(uEmissiveTex, 0))), 0);
          tmEm.rgb *= coverage;
        }
        if (topoName || (uTopoBody > 0.5 && tmEm.a <= 110.5 / 255.0)) {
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
          bool contour = topoName || (uEmissiveTriggerBrake > 0.5 && trigA > 0.002 && (trigA <= 110.5 / 255.0 || topoWing));
          bool topoContour = topoName || (uTopoBody > 0.5 && contour);
          if (contour) {
            trigA = (topoContour && uContourAlwaysOn ? ${ALWAYS_ON_TRIGGER_ALPHA}.0 : ${BRAKE_TRIGGER_ALPHA}.0) / 255.0;
          }

          float tmTriggerGate = 0.0;
          if (trigA <= 0.002) {
            tmTriggerGate = 0.0;
          } else if (trigA < 0.08) {
            // Brake lights (code 3): off in Day, dim running tail in Sunset/Night.
            tmTriggerGate = mix(0.38 * 0.35 * uVehicleLightsOn, 1.0, uBrake);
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
          vec3 tmTintSrgb = uIsSolid > 0.5
            ? uColor1Srgb
            : mix(uColor1Srgb, uColor2Srgb, clamp(tmT * 0.85 + 0.15, 0.0, 1.0));
          if (topoContour) {
            float peak = max(max(tmTintSrgb.r, tmTintSrgb.g), tmTintSrgb.b);
            float chroma = peak - min(min(tmTintSrgb.r, tmTintSrgb.g), tmTintSrgb.b);
            tmTintSrgb = mix(tmTintSrgb, vec3(peak), ${TOPO_GLOW_SOFTENING} * smoothstep(0.1, 0.75, chroma));
            tmEmStrength = tmEmLuma * (uContourAlwaysOn ? 1.0 : mix(0.38 * uVehicleLightsOn, 1.0, uBrake));
          }
          vec3 tmTintCol = mix(tmSrgbToLinear(tmTintSrgb), vec3(1.0), contour ? 0.0 : 0.16) * tmEmStrength;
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
          if (contour && !topoContour) tmOutEm *= pow(${BRAKE_CONTOUR_GAIN}, 2.2);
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
  mat.customProgramCacheKey = () => 'tm-glass-manifest-v4'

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

function createCarUniforms(skin: SkinManifest, config: SkinStudioConfig, mood: StadiumMood): SharedCarUniforms {
  return {
    uNameMask: { value: null },
    uNameEnabled: { value: 0 },
    uColor1Srgb: { value: hexToSrgbVec3(config.colors[0]) },
    uColor2Srgb: { value: hexToSrgbVec3(config.colors[1]) },
    uSecondaryColorLin: { value: new THREE.Color(config.secondaryColor) },
    uValueRamp: { value: new THREE.Vector2(skin.studio.valueRamp[0], skin.studio.valueRamp[1]) },
    uIsSolid: { value: config.mode === 'solid' ? 1 : 0 },
    uAngleRad: { value: (config.angle * Math.PI) / 180 },
    uGradientOffset: { value: (config.gradientOffset ?? 0) / 100 },
    uProjection: { value: projectionToInt(config.projection, skin.studio.supportsArtistProjection) },
    uSecondaryMode: { value: secondaryModeToInt(config.secondaryMode, Boolean(skin.studio.secondaryZone)) },
    uFinishMode: { value: finishToInt(config.finish) },
    uGlowIntensity: { value: skin.studio.supportsGlow ? config.glowIntensity : 1.0 },
    uMoodEmissiveBoost: { value: MOOD_PRESETS[mood].emissiveBoost },
    uVehicleLightsOn: { value: moodVehicleLightsOn(mood) },
    uBrake: { value: 0 },
    uNameplateAlwaysOn: { value: !!config.nameplateAlwaysOn },
    uPatternAlwaysOn: { value: !!config.patternAlwaysOn },
    uTime: { value: 0 },
  }
}

function updateCarPaint(
  u: SharedCarUniforms,
  skin: SkinManifest,
  config: SkinStudioConfig,
  finishMaterials: THREE.MeshPhysicalMaterial[]
) {
  u.uColor1Srgb.value.copy(hexToSrgbVec3(config.colors[0]))
  u.uColor2Srgb.value.copy(hexToSrgbVec3(config.colors[1]))
  u.uSecondaryColorLin.value.set(config.secondaryColor)
  u.uValueRamp.value.set(skin.studio.valueRamp[0], skin.studio.valueRamp[1])
  u.uIsSolid.value = config.mode === 'solid' ? 1 : 0
  u.uAngleRad.value = (config.angle * Math.PI) / 180
  u.uGradientOffset.value = (config.gradientOffset ?? 0) / 100
  u.uProjection.value = projectionToInt(config.projection, skin.studio.supportsArtistProjection)
  u.uSecondaryMode.value = secondaryModeToInt(config.secondaryMode, Boolean(skin.studio.secondaryZone))
  u.uFinishMode.value = finishToInt(config.finish)
  u.uGlowIntensity.value = skin.studio.supportsGlow ? config.glowIntensity : 1.0
  u.uNameplateAlwaysOn.value = !!config.nameplateAlwaysOn
  u.uPatternAlwaysOn.value = !!config.patternAlwaysOn

  const irid = config.finish === 'pearlescent' ? 0.85 : 0.0
  for (const mat of finishMaterials) {
    if (mat.iridescence !== irid) {
      mat.iridescence = irid
      mat.iridescenceIOR = 1.45
      mat.needsUpdate = true
    }
  }
}

export const StadiumViewport: React.FC<StadiumViewportProps> = ({
  skin,
  config,
  garageNeighbors,
  onGarageSelect,
  garageSwitch,
  cameraPreset,
  studioFrame,
  braking,
  driving = false,
  showcase,
  photoMode = false,
  idleOrbit = false,
  mood,
  qualityTier = 'high',
  mapMeta = null,
  placingCar = false,
  onPlaceCar,
  resetCameraRef,
  captureCameraRef,
  captureScreenshotRef,
  prefetchSkinRef,
  onAutoDowngradeQuality,
  softwareRenderer = false,
  downloadingSkin,
  onSoftwareRendererDetected,
}) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const [loadingCar, setLoadingCar] = React.useState(true)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  const sharedUniformsRef = React.useRef(createCarUniforms(skin, config, mood))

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
    const mask = nameMask(driverName ?? '')
    if (!mask) return
    const texture = new THREE.DataTexture(mask, plate.width, plate.height, THREE.RedFormat)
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
  const neighborsRef = React.useRef(garageNeighbors)
  const onGarageSelectRef = React.useRef(onGarageSelect)
  const configRef = React.useRef<SkinStudioConfig>(config)
  const presetRef = React.useRef<CameraPreset>(cameraPreset)
  const moodRef = React.useRef<StadiumMood>(mood)
  const brakingRef = React.useRef<boolean>(braking)
  const photoModeRef = React.useRef<boolean>(photoMode)
  const idleOrbitRef = React.useRef<boolean>(idleOrbit)
  const qualityTierRef = React.useRef<QualityTier>(qualityTier)
  const mapMetaRef = React.useRef<MapMetaConfig | null>(mapMeta)
  const placingCarRef = React.useRef<boolean>(placingCar)
  const onPlaceCarRef = React.useRef<((spawn: [number, number, number]) => void) | undefined>(onPlaceCar)
  const onAutoDowngradeRef = React.useRef<(() => void) | undefined>(onAutoDowngradeQuality)
  const softwareRendererRef = React.useRef<boolean>(softwareRenderer)
  const downloadingSkinRef = React.useRef(downloadingSkin)
  const onSoftwareDetectedRef = React.useRef<(() => void) | undefined>(onSoftwareRendererDetected)
  const prevSkinIdRef = React.useRef<string>(skin.id)

  const runtimeHandlesRef = React.useRef<{
    applyMood: (m: StadiumMood, instant?: boolean) => void
    applySkin: (nextSkin: SkinManifest, targetTier?: QualityTier) => Promise<void>
    applyQualityTier: (nextTier: QualityTier) => void
    applyMapMeta: (nextMeta: MapMetaConfig | null) => void
    applyCameraFov: () => void
    setShowcase: (active: boolean) => void
    setDriving: (active: boolean) => void
    triggerTaillightFlash: () => void
    triggerGarageTransition: (dir: number, mode: GarageTransitionMode) => void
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
    updateCarPaint(sharedUniformsRef.current, skin, config, finishMaterialsRef.current)
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [config, skin])

  React.useEffect(() => {
    neighborsRef.current = garageNeighbors
    onGarageSelectRef.current = onGarageSelect
    runtimeHandlesRef.current?.applySkin(skin, qualityTierRef.current)
    if (prevSkinIdRef.current !== skin.id) {
      prevSkinIdRef.current = skin.id
      if (!garageNeighbors) {
        runtimeHandlesRef.current?.triggerTaillightFlash()
      }
    }
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [skin, garageNeighbors, onGarageSelect])

  React.useEffect(() => {
    brakingRef.current = braking
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [braking])

  React.useEffect(() => {
    runtimeHandlesRef.current?.setDriving(driving)
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [driving])

  React.useEffect(() => {
    if (garageSwitch && garageSwitch.seq > 0) {
      runtimeHandlesRef.current?.triggerGarageTransition(garageSwitch.dir, garageSwitch.mode)
      runtimeHandlesRef.current?.triggerTaillightFlash()
      runtimeHandlesRef.current?.wakeRenderLoop()
    }
  }, [garageSwitch])

  React.useEffect(() => {
    photoModeRef.current = photoMode
    runtimeHandlesRef.current?.applyCameraFov()
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [photoMode])

  React.useEffect(() => {
    idleOrbitRef.current = idleOrbit
    runtimeHandlesRef.current?.wakeRenderLoop()
  }, [idleOrbit])

  React.useEffect(() => {
    runtimeHandlesRef.current?.setShowcase(showcase)
  }, [showcase])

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
    let lastUserOrbitMs = performance.now()
    let idleOrbitSpeed = 0
    let lastLiteRenderMs = 0
    let isUserInteracting = false
    let softwareNeedsRender = true
    const reducedMotionQuery =
      typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    const allowMotion = () => !reducedMotionQuery?.matches

    const wakeRenderLoop = () => {
      lastInteractionMs = performance.now()
      lastLiteRenderMs = 0
      softwareNeedsRender = true
    }
    reducedMotionQuery?.addEventListener('change', wakeRenderLoop)

    const markUserOrbitActivity = () => {
      lastUserOrbitMs = performance.now()
      idleOrbitSpeed = 0
      wakeRenderLoop()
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

    const computeResponsiveFov = (aspect: number) => {
      // Leave space for the garage arrows on narrow screens.
      if (['garage', 'pair', 'lineup'].includes(presetRef.current)) {
        const width = presetRef.current === 'lineup' ? 0.49 : 0.46
        return Math.max(32, THREE.MathUtils.radToDeg(2 * Math.atan(width / aspect)))
      }
      return Math.max(38, THREE.MathUtils.radToDeg(2 * Math.atan(0.52 / aspect)))
    }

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

    let tour: ReturnType<typeof createShowcase> | null = null
    const setShowcase = (active: boolean) => {
      controls.enabled = !active
      if (active) {
        cameraGoalRef.current.active = false
        tour = createShowcase(camera, controls, THREE.MathUtils.degToRad(mapMetaRef.current?.carYaw ?? 0))
      } else if (tour) {
        camera.position.copy(tour.start)
        controls.target.copy(tour.target)
        tour = null
        sharedUniformsRef.current.uBrake.value = 0
      }
      applyCameraFov()
      wakeRenderLoop()
    }

    const handleControlStart = () => {
      cameraGoalRef.current.active = false
      isUserInteracting = true
      markUserOrbitActivity()
    }
    const handleControlEnd = () => {
      isUserInteracting = false
      markUserOrbitActivity()
    }
    controls.addEventListener('start', handleControlStart)
    controls.addEventListener('change', wakeRenderLoop)
    controls.addEventListener('end', handleControlEnd)

    const domCanvas = renderer.domElement
    const raycaster = new THREE.Raycaster()
    const pointerNdc = new THREE.Vector2()
    let pointerDownXY: [number, number] | null = null

    const handleCanvasPointerDown = (e: PointerEvent) => {
      markUserOrbitActivity()
      if (e.button === 0 && (placingCarRef.current || garageSlots.length)) {
        pointerDownXY = [e.clientX, e.clientY]
      } else {
        pointerDownXY = null
      }
    }

    const handleCanvasPointerUp = (e: PointerEvent) => {
      if (!pointerDownXY) return
      const dx = e.clientX - pointerDownXY[0]
      const dy = e.clientY - pointerDownXY[1]
      pointerDownXY = null
      if (Math.hypot(dx, dy) > 6) return

      const rect = domCanvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1

      raycaster.setFromCamera(pointerNdc, camera)
      if (garageSlots.length && loadedCarScene && !downloadingSkinRef.current) {
        const clickableSlots = garageSlots.filter(slot => Math.abs(slot.offset) <= 1)
        const hit = raycaster.intersectObjects([loadedCarScene, ...clickableSlots.map(slot => slot.group)], true)[0]
        let obj: THREE.Object3D | null = hit?.object
        while (obj && obj.parent !== carRig) obj = obj.parent
        const slot = clickableSlots.find(slot => slot.group === obj)
        if (slot) onGarageSelectRef.current?.(slot.index, slot.offset)
        return
      }
      if (!placingCarRef.current || !batchedMapGroup) return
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

    if (captureScreenshotRef) {
      captureScreenshotRef.current = () =>
        new Promise<Blob | null>((resolve) => {
          renderer.render(scene, camera)
          renderer.domElement.toBlob((blob) => resolve(blob), 'image/png')
        })
    }

    domCanvas.addEventListener('pointerdown', handleCanvasPointerDown, { passive: true })
    domCanvas.addEventListener('pointerup', handleCanvasPointerUp, { passive: true })
    domCanvas.addEventListener('wheel', markUserOrbitActivity, { passive: true })
    domCanvas.addEventListener('touchstart', markUserOrbitActivity, { passive: true })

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
      // Frame the car inside the unobstructed area while drawing the stadium edge to edge.
      const frameEl = studioFrame.current
      const isLayoutHidden = Boolean(
        photoModeRef.current ||
        tour ||
        frameEl?.closest('[data-hidden="true"]')
      )
      const frame = isLayoutHidden ? null : frameEl?.getBoundingClientRect()
      const width = frame?.width || viewportWidth
      const height = frame?.height || viewportHeight
      camera.fov = eff.fov ?? computeResponsiveFov(width / height)
      camera.setViewOffset(width, height, -(frame?.left ?? 0), -(frame?.top ?? 0), viewportWidth, viewportHeight)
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

          if (moodRef.current === targetMood && !(moodTransition?.active && !moodTransition.swappedSky)) {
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

    interface MoodVisualState {
      bgIntensity: number
      envIntensity: number
      fogColor: THREE.Color
      fogDensity: number
      sunColor: THREE.Color
      sunIntensity: number
      sunPos: THREE.Vector3
      hemiSky: THREE.Color
      hemiGround: THREE.Color
      hemiIntensity: number
      podiumSpot: number
      podiumFill: number
      lampPoint: number
      customLightScale: number
      mapLampEmissive: number
      trackBorderEmissive: number
      stadiumScreenEmissive: number
      stadiumLightEmissive: number
      searchlightBeamOpacity: number
      searchlightBeamColor: THREE.Color
      cloudColor: THREE.Color
      cloudOpacity: number
      moonOpacity: number
      contactShadowOpacity: number
      waterColor: THREE.Color
      exposure: number
      emissiveBoost: number
      vehicleLightsOn: number
    }

    const buildMoodTargetState = (targetMood: StadiumMood): MoodVisualState => {
      const m = MOOD_PRESETS[targetMood]
      const meta = mapMetaRef.current
      const useCustomFogSky =
        Boolean(meta?.fog) &&
        (targetMood === (meta?.defaultMood ?? 'sunset') || targetMood === 'night')
      const customLighting = useCustomFogSky ? meta?.lighting : undefined
      return {
        bgIntensity: useCustomFogSky && meta?.fog
          ? (targetMood === 'night' ? 0.72 : (meta.fog.skyIntensity ?? 1.0))
          : m.skyBgIntensity,
        envIntensity: useCustomFogSky ? (targetMood === 'night' ? 0.14 : 0.18) : m.envIntensity,
        fogColor: new THREE.Color(useCustomFogSky && meta?.fog ? meta.fog.color : m.fogColor),
        fogDensity: useCustomFogSky && meta?.fog ? meta.fog.density : m.fogDensity,
        sunColor: new THREE.Color(customLighting?.sunColor ?? m.sunColor),
        sunIntensity: customLighting?.sunIntensity ?? m.sunIntensity,
        sunPos: new THREE.Vector3(...m.sunPos),
        hemiSky: new THREE.Color(customLighting?.hemiSky ?? m.hemiSky),
        hemiGround: new THREE.Color(customLighting?.hemiGround ?? m.hemiGround),
        hemiIntensity: customLighting?.hemiIntensity ?? m.hemiIntensity,
        podiumSpot: m.podiumSpotIntensity,
        podiumFill: m.podiumFillIntensity,
        lampPoint: m.lampPointIntensity,
        customLightScale: targetMood === 'day' || targetMood === 'sunrise' ? 0.65 : 1.0,
        mapLampEmissive: m.mapLampEmissive,
        trackBorderEmissive: m.trackBorderEmissive,
        stadiumScreenEmissive: m.stadiumScreenEmissive,
        stadiumLightEmissive: m.stadiumLightEmissive,
        searchlightBeamOpacity: m.searchlightBeamOpacity,
        searchlightBeamColor: new THREE.Color(m.searchlightBeamColor),
        cloudColor: new THREE.Color(m.cloudColor),
        cloudOpacity: m.cloudOpacity,
        moonOpacity: m.moonOpacity,
        contactShadowOpacity: m.contactShadowOpacity,
        waterColor: new THREE.Color(m.waterColor),
        exposure: customLighting?.exposure ?? m.exposure,
        emissiveBoost: m.emissiveBoost,
        vehicleLightsOn: moodVehicleLightsOn(targetMood),
      }
    }

    const cloneMoodState = (s: MoodVisualState): MoodVisualState => ({
      ...s,
      fogColor: s.fogColor.clone(),
      sunColor: s.sunColor.clone(),
      sunPos: s.sunPos.clone(),
      hemiSky: s.hemiSky.clone(),
      hemiGround: s.hemiGround.clone(),
      searchlightBeamColor: s.searchlightBeamColor.clone(),
      cloudColor: s.cloudColor.clone(),
      waterColor: s.waterColor.clone(),
    })

    const currentMoodState = buildMoodTargetState(moodRef.current)
    let moodTransition: {
      active: boolean
      elapsed: number
      duration: number
      swappedSky: boolean
      targetMood: StadiumMood
      from: MoodVisualState
      to: MoodVisualState
    } | null = null

    const applyMoodSkyAndEnv = (targetMood: StadiumMood) => {
      const m = MOOD_PRESETS[targetMood]
      const meta = mapMetaRef.current
      const useCustomFogSky =
        Boolean(meta?.fog) &&
        (targetMood === (meta?.defaultMood ?? 'sunset') || targetMood === 'night')

      if (useCustomFogSky && meta?.fog) {
        if (!customChasmSkyTex || !customChasmEnvRT) {
          disposeCustomChasmSky()
          customChasmSkyTex = createCustomChasmSkyTexture(meta.fog, meta.chasmDir)
          customChasmEnvRT = pmrem.fromEquirectangular(customChasmSkyTex)
        }
        scene.background = customChasmSkyTex
        scene.environment = customChasmEnvRT.texture
      } else {
        ensureMoodHdrLoaded(targetMood)
        const loadedSky = skyTextures.get(targetMood)
        const loadedEnv = envTargets.get(targetMood)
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
          fallbackEnvRT = pmrem.fromScene(createFallbackEnvScene(targetMood), 0.04)
          scene.environment = fallbackEnvRT.texture
        }
        if (qualityTierRef.current === 'lite') {
          evictInactiveMoodHdrs(targetMood)
        }
      }
    }

    const applyMoodVisualState = (s: MoodVisualState, skyDip = 1) => {
      const meta = mapMetaRef.current
      scene.backgroundIntensity = s.bgIntensity * skyDip
      scene.environmentIntensity = s.envIntensity * THREE.MathUtils.lerp(0.88, 1.0, skyDip)
      sceneFog.color.copy(s.fogColor)
      sceneFog.density = s.fogDensity

      sunLight.color.copy(s.sunColor)
      sunLight.intensity = s.sunIntensity
      sunLight.position.copy(s.sunPos)

      hemiLight.color.copy(s.hemiSky)
      hemiLight.groundColor.copy(s.hemiGround)
      hemiLight.intensity = s.hemiIntensity

      podiumSpot.intensity = s.podiumSpot
      podiumFill.intensity = s.podiumFill
      const hasCustomLights = customMapLights.length > 0
      for (const pl of streetLampLights) {
        pl.intensity = hasCustomLights ? 0.0 : s.lampPoint
      }
      for (const item of customMapLights) {
        item.light.intensity = item.baseIntensity * s.customLightScale
      }

      for (const lm of mapLampMaterials) lm.emissiveIntensity = s.mapLampEmissive
      for (const bm of mapBorderMaterials) bm.emissiveIntensity = meta?.noStadium ? 0.04 : s.trackBorderEmissive
      for (const sm of stadiumScreenMaterials) sm.emissiveIntensity = s.stadiumScreenEmissive
      for (const slm of stadiumLightMaterials) slm.emissiveIntensity = s.stadiumLightEmissive

      if (stadiumBeamMaterial) {
        const hideStadium = Boolean(meta?.noStadium)
        stadiumBeamMaterial.opacity = hideStadium ? 0.0 : s.searchlightBeamOpacity
        stadiumBeamMaterial.color.copy(s.searchlightBeamColor)
        const showBeams = !hideStadium && s.searchlightBeamOpacity > 0.005
        for (const beamMesh of stadiumAllBeamMeshes) beamMesh.visible = showBeams
      }
      if (batchedStadiumGroup) batchedStadiumGroup.visible = !meta?.noStadium
      if (animatedFlagsMesh) animatedFlagsMesh.visible = !meta?.noStadium

      const suppressClouds = Boolean(meta?.noStadium) || meta?.fog?.cloudsOpacity === 0
      if (skyCloudMat && skyCloudMesh) {
        skyCloudMat.color.copy(s.cloudColor)
        skyCloudMat.opacity = suppressClouds ? 0 : s.cloudOpacity
        skyCloudMesh.visible = !suppressClouds && s.cloudOpacity > 0.01
      }
      if (skyMoonMat && skyMoonMesh) {
        skyMoonMat.opacity = suppressClouds ? 0 : s.moonOpacity
        skyMoonMesh.visible = !suppressClouds && s.moonOpacity > 0.01
      }

      contactShadowBaseOpacity = s.contactShadowOpacity
      waterMat.color.copy(s.waterColor)
      renderer.toneMappingExposure = s.exposure
      sharedUniformsRef.current.uMoodEmissiveBoost.value = s.emissiveBoost
      sharedUniformsRef.current.uVehicleLightsOn.value = s.vehicleLightsOn
    }

    const applyMood = (nextMood: StadiumMood, instant = false) => {
      const target = buildMoodTargetState(nextMood)
      const meta = mapMetaRef.current
      const useCustomFogSky =
        Boolean(meta?.fog) &&
        (nextMood === (meta?.defaultMood ?? 'sunset') || nextMood === 'night')
      if (!useCustomFogSky) {
        ensureMoodHdrLoaded(nextMood)
      }

      if (instant || softwareRendererRef.current || !allowMotion()) {
        moodTransition = null
        Object.assign(currentMoodState, cloneMoodState(target))
        applyMoodSkyAndEnv(nextMood)
        applyMoodVisualState(currentMoodState, 1)
        markShadowDirty()
        wakeRenderLoop()
        return
      }

      moodTransition = {
        active: true,
        elapsed: 0,
        duration: 0.85,
        swappedSky: false,
        targetMood: nextMood,
        from: cloneMoodState(currentMoodState),
        to: target,
      }
      wakeRenderLoop()
    }

    const carRig = new THREE.Group()
    scene.add(carRig)
    const carEffects = createCarEffectsController()

    if (mapMetaRef.current) {
      rebuildCustomMapLights(mapMetaRef.current)
    }
    applyMood(moodRef.current, true)

    const garageSlots: {
      group: THREE.Group
      shadow: THREE.Mesh
      offset: number
      basePos: THREE.Vector3
      baseRotY: number
      index: number
      skin: SkinManifest
      uniforms: SharedCarUniforms
      finishMaterials: THREE.MeshPhysicalMaterial[]
    }[] = []
    const originalMaterials = new WeakMap<THREE.Mesh, THREE.Material>()
    let carTemplate: THREE.Group | null = null
    let loadedCarModelUrl: string | null = null
    let loadedCarScene: THREE.Group | null = null
    let carOriginalMaterials: THREE.Material[] = []
    let carOriginalGeometries: THREE.BufferGeometry[] = []
    let activeSkinIdApplied: string | null = null
    let activeQualityApplied: QualityTier | null = null
    let activeSkinBaseUrlApplied: string | null = null
    let inFlightSkinKey: string | null = null
    let inFlightNeighbors: StadiumViewportProps['garageNeighbors']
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
      carEffects.bindCar(null)
      if (loadedCarScene) {
        carRig.remove(loadedCarScene)
      }
      for (const g of carOriginalGeometries) g.dispose()
      for (const m of carOriginalMaterials) m.dispose()
      loadedCarScene = null
      carTemplate = null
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
          originalMaterials.set(mesh, origMat)
          nextOrigMats.add(origMat)
        }
      })

      loadedCarModelUrl = modelUrl
      loadedCarScene = gltf.scene
      carTemplate = gltf.scene.clone()
      carOriginalGeometries = Array.from(nextOrigGeos)
      carOriginalMaterials = Array.from(nextOrigMats)
      carRig.add(gltf.scene)
      carEffects.bindCar(gltf.scene)
      return gltf.scene
    }

    // Persistent LRU GPU texture cache across skin switches so shared chassis/wheel/mask maps
    // and recently visited skins switch in 0ms without re-decoding or re-uploading to WebGL.
    const getMaxSkinTexCache = () => (qualityTierRef.current === 'high' ? 144 : 64)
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
          // A superseded request can finish after the active skin has already been trimmed.
          if (!inFlightSkinKey) trimSkinTexCache(activeSkinTextureSet)
          return tex
        })
        .catch((err) => {
          skinTexCache.delete(key)
          throw err
        })

      skinTexCache.set(key, entry)
      return { promise: entry.promise, alreadyLoaded: false }
    }

    const areSkinTexturesCached = (targetSkin: SkinManifest, targetTier: QualityTier): boolean => {
      const hasLowRes = targetSkin.hasLowResTextures
      const has4k = targetSkin.has4kExportTextures
      const isUrlReady = (rawUrl: string | undefined, isSrgb: boolean) => {
        if (!rawUrl) return true
        const resolvedUrl = resolveSkinTextureUrl(rawUrl, targetTier, hasLowRes, has4k)
        const entry = skinTexCache.get(`${resolvedUrl}|${isSrgb ? 'srgb' : 'lin'}`)
        return Boolean(entry && entry.tex !== null)
      }
      const isPartReady = (part?: SkinPbrPartManifest) =>
        !part ||
        (isUrlReady(part.baseUrl, true) &&
          isUrlReady(part.pbrUrl, false) &&
          isUrlReady(part.pbrMaskUrl, false) &&
          isUrlReady(part.colorMaskUrl, false) &&
          isUrlReady(part.coatAoUrl, false) &&
          isUrlReady(part.emissiveUrl, false) &&
          isUrlReady(part.normalUrl, false))
      return (
        isPartReady(targetSkin.parts.skin) &&
        isPartReady(targetSkin.parts.details) &&
        isPartReady(targetSkin.parts.wheels) &&
        isUrlReady(targetSkin.parts.glass?.baseUrl, true) &&
        isUrlReady(targetSkin.parts.glass?.emissiveUrl, false)
      )
    }

    const trimSkinTexCache = (keepSet: Set<THREE.Texture>) => {
      const limit = getMaxSkinTexCache()
      if (skinTexCache.size <= limit) return
      for (const [k, entry] of skinTexCache) {
        if (skinTexCache.size <= limit) break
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
      const warm = (url?: string, isSrgb = false) => {
        // Pending loads already count toward the budget. Reserve eviction for explicit skin changes.
        if (!url || skinTexCache.size >= getMaxSkinTexCache()) return
        void getCachedOrLoadSkinTex(url, isSrgb, targetTier, hasLowRes, has4k).promise.catch(() => {})
      }
      const warmPart = (part?: SkinPbrPartManifest) => {
        if (!part) return
        warm(part.baseUrl, true)
        warm(part.pbrUrl)
        warm(part.pbrMaskUrl)
        warm(part.colorMaskUrl)
        warm(part.coatAoUrl)
        warm(part.emissiveUrl)
        warm(part.normalUrl)
      }
      warmPart(targetSkin.parts.skin)
      warmPart(targetSkin.parts.details)
      warmPart(targetSkin.parts.wheels)
      warm(targetSkin.parts.glass?.baseUrl, true)
      warm(targetSkin.parts.glass?.emissiveUrl)
    }

    if (prefetchSkinRef) {
      prefetchSkinRef.current = (s: SkinManifest, preferredTier?: QualityTier) =>
        prefetchSkinAssets(s, preferredTier ?? qualityTierRef.current)
    }

    const applySkin = (
      targetSkin: SkinManifest,
      targetTier: QualityTier = qualityTierRef.current,
      isBackgroundUpgrade = false
    ): Promise<void> => {
      const neighbors = neighborsRef.current
      // On high tier, if 2K isn't cached yet but 1K exists, display 1K immediately and upgrade to 2K in background.
      if (
        !isBackgroundUpgrade &&
        targetTier === 'high' &&
        targetSkin.hasLowResTextures &&
        !neighbors?.length &&
        !areSkinTexturesCached(targetSkin, 'high')
      ) {
        const fastPath = applySkin(targetSkin, 'lite', false)
        void fastPath.then(() => {
          if (
            disposed ||
            skinRef.current.id !== targetSkin.id ||
            qualityTierRef.current !== 'high' ||
            neighborsRef.current?.length
          ) {
            return
          }
          void applySkin(targetSkin, 'high', true)
        })
        return fastPath
      }

      const requestKey = `${targetSkin.id}|${targetTier}|${targetSkin.parts.skin.baseUrl}`
      // Going back while another skin loads must invalidate that pending request.
      if (
        !inFlightSkinKey &&
        garageSlots.length === (neighbors?.length ?? 0) &&
        garageSlots.every((slot, i) => slot.skin === neighbors?.[i].skin && slot.offset === neighbors?.[i].offset) &&
        activeSkinIdApplied === targetSkin.id &&
        activeQualityApplied === targetTier &&
        activeSkinBaseUrlApplied === targetSkin.parts.skin.baseUrl &&
        activeSkinResources
      ) {
        // Most garage switches only change paint on the same chassis.
        neighbors?.forEach(({ config, index }, i) => {
          const slot = garageSlots[i]
          slot.index = index
          updateCarPaint(slot.uniforms, slot.skin, config, slot.finishMaterials)
        })
        setLoadError(null)
        return Promise.resolve()
      }
      if (inFlightNeighbors === neighbors && inFlightSkinKey === requestKey && inFlightSkinPromise) {
        return inFlightSkinPromise
      }

      inFlightNeighbors = neighbors
      inFlightSkinKey = requestKey
      const seq = ++skinLoadSeq
      setLoadError(null)

      const ephemeralTextures: THREE.Texture[] = []
      const usedCachedTextures = new Set<THREE.Texture>()
      const ownedMaterials: THREE.Material[] = []
      let anyPendingNetworkLoad = !(loadedCarScene && loadedCarModelUrl === targetSkin.modelUrl)

      const loadTextures = (targetSkin: SkinManifest) => {
        const loadSkinTex = (rawUrl: string, isSrgb: boolean): Promise<THREE.Texture> => {
          const { promise, alreadyLoaded } = getCachedOrLoadSkinTex(
            rawUrl,
            isSrgb,
            targetTier,
            targetSkin.hasLowResTextures,
            targetSkin.has4kExportTextures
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
            part.normalUrl ? loadSkinTex(part.normalUrl, false) : Promise.resolve(null),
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

        return Promise.all([
          loadPartTextures(targetSkin.parts.skin),
          targetSkin.parts.details ? loadPartTextures(targetSkin.parts.details) : null,
          targetSkin.parts.wheels ? loadPartTextures(targetSkin.parts.wheels) : null,
          loadGlassTextures(targetSkin.parts.glass),
        ])
      }

      const paintCar = (
        carScene: THREE.Group,
        targetSkin: SkinManifest,
        setup: SkinStudioConfig,
        shared: SharedCarUniforms,
        [skinTex, detailsTex, wheelsTex, glassTex]: Awaited<ReturnType<typeof loadTextures>>
      ) => {
        const zeroOffset = new THREE.Vector3(0, 0, 0)
        const skinAllowsSecondary = Boolean(targetSkin.studio.secondaryZone)
        const iridescenceActive = setup.finish === 'pearlescent'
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
          const origMat = originalMaterials.get(mesh) ?? mesh.material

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
        return nextFinishMaterials
      }

      const textures = loadTextures(targetSkin)
      const sideTextures = (neighbors ?? []).map(({ skin }) => skin === targetSkin ? textures : loadTextures(skin))
      if (!isBackgroundUpgrade && (anyPendingNetworkLoad || !mapReady)) {
        updateLoadingCar(true)
      }

      const loadPromise = Promise.all([
        ensureCarModelLoaded(targetSkin.modelUrl),
        textures,
        Promise.all(sideTextures),
        !isBackgroundUpgrade && anyPendingNetworkLoad && mapReady ? waitForNextPaint() : null,
      ])
        .then(([carScene, mainTextures, otherTextures]) => {
          if (disposed || seq !== skinLoadSeq) {
            disposeSkinGpuResources({ textures: ephemeralTextures, materials: ownedMaterials })
            return
          }
          inFlightSkinKey = null
          inFlightSkinPromise = null

          const shared = sharedUniformsRef.current
          const nextFinishMaterials = paintCar(carScene, targetSkin, configRef.current, shared, mainTextures)
          for (const slot of garageSlots) carRig.remove(slot.group)
          garageSlots.length = 0

          const isPair = (neighbors?.length ?? 0) === 1
          neighbors?.forEach(({ skin, config, index, offset }, i) => {
            const slot = new THREE.Group()
            const pose = isPair ? garagePairPose(index, 0) : evaluateGarageArcPose(offset)
            const basePos = new THREE.Vector3(pose.x, 0, pose.z)
            const baseRotY = pose.rotY
            slot.position.copy(basePos)
            slot.rotation.y = baseRotY
            slot.visible = Math.abs(offset) <= 1
            const model = carTemplate!.clone()
            const shadow = contactShadowMesh.clone()
            shadow.rotation.set(-Math.PI / 2, 0, 0)
            shadow.position.set(0, 0.012, -0.02)
            const uniforms = createCarUniforms(skin, config, moodRef.current)
            uniforms.uTime = shared.uTime
            uniforms.uVehicleLightsOn = shared.uVehicleLightsOn
            uniforms.uMoodEmissiveBoost = shared.uMoodEmissiveBoost
            const finishMaterials = paintCar(model, skin, config, uniforms, otherTextures[i])
            slot.add(model, shadow)
            carRig.add(slot)
            garageSlots.push({ group: slot, shadow, offset, basePos, baseRotY, index, skin, uniforms, finishMaterials })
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
          // Place both cars in their lanes on the next animation frame before drawing the pair.
          if (mapReady && !isPair) {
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
          trimSkinTexCache(activeSkinTextureSet)
          if (!isBackgroundUpgrade) {
            setLoadError(err instanceof Error ? err.message : 'Failed to load skin assets')
          }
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
          Boolean(currentSkin.hasLowResTextures || neighborsRef.current?.length) ||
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
          if (!inFlightSkinKey) trimSkinTexCache(activeSkinTextureSet)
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
        applyMood(moodRef.current, true)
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
      setShowcase,
      setDriving: carEffects.setDriving,
      triggerTaillightFlash: carEffects.triggerTaillightFlash,
      triggerGarageTransition: carEffects.triggerGarageTransition,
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

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth, 200)
      const h = Math.max(container.clientHeight, 200)
      if (w !== viewportWidth || h !== viewportHeight) {
        viewportWidth = w
        viewportHeight = h
        renderer.setPixelRatio(getTargetDpr(qualityTierRef.current))
        renderer.setSize(w, h)
      }
      applyCameraFov()
      wakeRenderLoop()
    })
    resizeObserver.observe(container)
    if (studioFrame.current) resizeObserver.observe(studioFrame.current)

    let rafId = 0
    let prevTime = performance.now()
    let effectsAnimating = false
    const sweepEuler = new THREE.Euler()
    const sweepQuat = new THREE.Quaternion()
    const idleOffset = new THREE.Vector3()
    const idleSpherical = new THREE.Spherical()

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
      const targetLiftY = isUnderbody ? 1.32 : (tour?.lift ?? 0) * 1.32
      const targetRollZ = isUnderbody ? -0.48 : (tour?.lift ?? 0) * -0.86
      const liftAnimating =
        Math.abs(carRig.position.y - targetLiftY) > 0.002 ||
        Math.abs(carRig.rotation.z - targetRollZ) > 0.002
      const moodAnimating = Boolean(moodTransition?.active)
      const idleOrbitActive =
        idleOrbitRef.current &&
        allowMotion() &&
        !softwareRendererRef.current &&
        !tour &&
        !photoModeRef.current &&
        !placingCarRef.current &&
        !downloadingSkinRef.current &&
        !isSceneLoading &&
        !cameraGoalRef.current.active &&
        !isUserInteracting &&
        now - lastUserOrbitMs > 9000

      // On software WebGL (Graphics Acceleration off), render 0 FPS when idle so UI controls never freeze
      if (
        softwareRendererRef.current &&
        !tour &&
        !isSceneLoading &&
        !softwareNeedsRender &&
        !cameraGoalRef.current.active &&
        !liftAnimating &&
        !moodAnimating &&
        !effectsAnimating &&
        !isUserInteracting
      ) {
        prevTime = now
        return
      }

      // On 'lite' tier, throttle idle parked frames to ~12 FPS (83 ms) after 400 ms of inactivity
      if (
        !softwareRendererRef.current &&
        !tour &&
        !idleOrbitActive &&
        !moodAnimating &&
        !effectsAnimating &&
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

      if (moodTransition?.active) {
        moodTransition.elapsed += dt
        const rawT = Math.min(1, moodTransition.elapsed / moodTransition.duration)
        const t = THREE.MathUtils.smoothstep(rawT, 0, 1)
        const { from, to } = moodTransition

        currentMoodState.bgIntensity = THREE.MathUtils.lerp(from.bgIntensity, to.bgIntensity, t)
        currentMoodState.envIntensity = THREE.MathUtils.lerp(from.envIntensity, to.envIntensity, t)
        currentMoodState.fogColor.copy(from.fogColor).lerp(to.fogColor, t)
        currentMoodState.fogDensity = THREE.MathUtils.lerp(from.fogDensity, to.fogDensity, t)
        currentMoodState.sunColor.copy(from.sunColor).lerp(to.sunColor, t)
        currentMoodState.sunIntensity = THREE.MathUtils.lerp(from.sunIntensity, to.sunIntensity, t)
        currentMoodState.sunPos.copy(from.sunPos).lerp(to.sunPos, t)
        currentMoodState.hemiSky.copy(from.hemiSky).lerp(to.hemiSky, t)
        currentMoodState.hemiGround.copy(from.hemiGround).lerp(to.hemiGround, t)
        currentMoodState.hemiIntensity = THREE.MathUtils.lerp(from.hemiIntensity, to.hemiIntensity, t)
        currentMoodState.podiumSpot = THREE.MathUtils.lerp(from.podiumSpot, to.podiumSpot, t)
        currentMoodState.podiumFill = THREE.MathUtils.lerp(from.podiumFill, to.podiumFill, t)
        currentMoodState.lampPoint = THREE.MathUtils.lerp(from.lampPoint, to.lampPoint, t)
        currentMoodState.customLightScale = THREE.MathUtils.lerp(from.customLightScale, to.customLightScale, t)
        currentMoodState.mapLampEmissive = THREE.MathUtils.lerp(from.mapLampEmissive, to.mapLampEmissive, t)
        currentMoodState.trackBorderEmissive = THREE.MathUtils.lerp(from.trackBorderEmissive, to.trackBorderEmissive, t)
        currentMoodState.stadiumScreenEmissive = THREE.MathUtils.lerp(from.stadiumScreenEmissive, to.stadiumScreenEmissive, t)
        currentMoodState.stadiumLightEmissive = THREE.MathUtils.lerp(from.stadiumLightEmissive, to.stadiumLightEmissive, t)
        currentMoodState.searchlightBeamOpacity = THREE.MathUtils.lerp(from.searchlightBeamOpacity, to.searchlightBeamOpacity, t)
        currentMoodState.searchlightBeamColor.copy(from.searchlightBeamColor).lerp(to.searchlightBeamColor, t)
        currentMoodState.cloudColor.copy(from.cloudColor).lerp(to.cloudColor, t)
        currentMoodState.cloudOpacity = THREE.MathUtils.lerp(from.cloudOpacity, to.cloudOpacity, t)
        currentMoodState.moonOpacity = THREE.MathUtils.lerp(from.moonOpacity, to.moonOpacity, t)
        currentMoodState.contactShadowOpacity = THREE.MathUtils.lerp(from.contactShadowOpacity, to.contactShadowOpacity, t)
        currentMoodState.waterColor.copy(from.waterColor).lerp(to.waterColor, t)
        currentMoodState.exposure = THREE.MathUtils.lerp(from.exposure, to.exposure, t)
        currentMoodState.emissiveBoost = THREE.MathUtils.lerp(from.emissiveBoost, to.emissiveBoost, t)
        currentMoodState.vehicleLightsOn = THREE.MathUtils.lerp(from.vehicleLightsOn, to.vehicleLightsOn, t)

        if (!moodTransition.swappedSky && rawT >= 0.45) {
          moodTransition.swappedSky = true
          applyMoodSkyAndEnv(moodTransition.targetMood)
        }
        // Subtle exposure-matched dip around the HDR sky swap so transitions feel seamless
        const swapDist = Math.abs(rawT - 0.45)
        const skyDip = 1.0 - 0.22 * Math.exp(-swapDist * swapDist * 42)
        applyMoodVisualState(currentMoodState, skyDip)
        markShadowDirty()

        if (rawT >= 1) {
          applyMoodVisualState(currentMoodState, 1)
          moodTransition = null
        }
      }

      const effectsResult = carEffects.update(
        isSceneLoading ? 0 : dt,
        garageSlots,
        allowMotion()
      )
      effectsAnimating = effectsResult.isAnimating

      const yawRad = carRig.rotation.y
      const cosY = Math.cos(yawRad)
      const sinY = Math.sin(yawRad)
      const localX = effectsResult.carOffsetX
      const localZ = effectsResult.carOffsetZ - 0.02
      const shadowX = localX * cosY + localZ * sinY
      const shadowZ = -localX * sinY + localZ * cosY
      const shadowYaw = yawRad + effectsResult.carOffsetYaw
      if (contactShadowMesh.position.x !== shadowX || contactShadowMesh.position.z !== shadowZ ||
          contactShadowMesh.rotation.y !== shadowYaw) {
        contactShadowMesh.position.set(shadowX, 0.012, shadowZ)
        contactShadowMesh.rotation.y = shadowYaw
        markShadowDirty()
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

      if (tour) {
        tour.update(isSceneLoading ? 0 : rawDtSec)
        u.uBrake.value = Math.max(tour.brake, effectsResult.brake)
      } else {
        u.uBrake.value = Math.max(brakingRef.current ? 1 : 0, effectsResult.brake)
        if (cameraGoalRef.current.active) {
          lastUserOrbitMs = now
          idleOrbitSpeed = 0
          const camAlpha = 1 - Math.exp(-dt * 5.8)
          const goal = cameraGoalRef.current
          const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
          const to = new THREE.Spherical().setFromVector3(goal.pos.clone().sub(goal.target))
          const turn = to.theta - from.theta
          controls.target.lerp(goal.target, camAlpha)
          camera.position.setFromSphericalCoords(
            THREE.MathUtils.lerp(from.radius, to.radius, camAlpha),
            THREE.MathUtils.lerp(from.phi, to.phi, camAlpha),
            from.theta + Math.atan2(Math.sin(turn), Math.cos(turn)) * camAlpha
          ).add(controls.target)
          if (
            camera.position.distanceTo(cameraGoalRef.current.pos) < 0.025 &&
            controls.target.distanceTo(cameraGoalRef.current.target) < 0.025
          ) {
            cameraGoalRef.current.active = false
          }
        } else if (idleOrbitActive) {
          idleOrbitSpeed = THREE.MathUtils.lerp(idleOrbitSpeed, 0.11, 1 - Math.exp(-dt * 1.4))
          idleOffset.copy(camera.position).sub(controls.target)
          idleSpherical.setFromVector3(idleOffset)
          idleSpherical.theta += idleOrbitSpeed * dt
          idleOffset.setFromSpherical(idleSpherical)
          camera.position.copy(controls.target).add(idleOffset)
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
        for (const slot of garageSlots) slot.shadow.visible = contactShadowMesh.visible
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
      reducedMotionQuery?.removeEventListener('change', wakeRenderLoop)
      resizeObserver.disconnect()
      if (resetCameraRef) {
        resetCameraRef.current = null
      }
      if (captureCameraRef) {
        captureCameraRef.current = null
      }
      if (captureScreenshotRef) {
        captureScreenshotRef.current = null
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
      domCanvas.removeEventListener('wheel', markUserOrbitActivity)
      domCanvas.removeEventListener('touchstart', markUserOrbitActivity)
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
