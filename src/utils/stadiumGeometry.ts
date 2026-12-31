import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export interface SearchlightBeamNode {
  mesh: THREE.Mesh
  baseQuat: THREE.Quaternion
  phase: number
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

export function buildBatchedMapFromGltf(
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

export function buildBatchedStadiumFromGltf(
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
