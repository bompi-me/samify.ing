# Trackmania 2020 `.Map.Gbx` to WebGL (`map.glb` + `map.meta.json`) Pipeline

This document records the Trackmania 2020 `.Map.Gbx` geometry, material, rotation, water, and lighting specifications used to compile `assets/Map.Map.Gbx` (`"Stadium Showcase"`, `48x40x48` `Stadium2020`) into `public/models/map.glb` (`5.35 MiB`) and `public/models/map.meta.json`, plus how the in-drawer **Scene** admin tool updates the 3D environment.

---

## 1. Archive & Hash Resolution (`Stadium.pak` + `EmbeddedZipData`)

Trackmania 2020 stores official Stadium block and item definitions inside Nadeo packfiles (`Trackmania\Packs\Stadium.pak` and `Core.pak`) and custom mapper items inside `CGameCtnChallenge.EmbeddedZipData` (chunk `0x03043054`).

1. **`MD5.Compute136` Packfile Hash Dictionary:**
   - `Stadium.pak` and `Core.pak` index every internal file by a 16-byte `MD5.Compute136` hash of its normalized relative path (`GameData\Stadium\GameCtnBlockInfo\GameCtnBlockInfoClassic\<BlockName>.EDClassic.Gbx`, `GameData\Stadium\Items\<ItemPath>.Item.Gbx`, `.Mesh.Gbx`, `.Prefab.Gbx`, `.Crystal.Gbx`, `.Material.Gbx`, `.Shape.Gbx`).
2. **Embedded Custom Items (`EmbeddedZipData`):**
   - Custom blocks and items placed by the mapper are stored in `map.EmbeddedZipData` (a standard PKZIP archive).
   - An `.Item.Gbx` (`CGameItemModel`) resolves its mesh through one of four paths:
     - `EntityModel` as `CPlugPrefab` (`Ents[i].Model` -> `CPlugStaticObjectModel.Mesh` or nested `CPlugPrefab`).
     - `EntityModel` as `CPlugStaticObjectModel` (`.Mesh` -> `CPlugSolid2Model`).
     - `EntityModelEdition` as `CGameCommonItemEntityModelEdition` (`.MeshCrystal` -> `CPlugCrystal`, triangulated from crystal faces/layers).
     - `PhyModelCustom` / `VisModelCustom` (`CPlugSurface` / `CPlugSolid2Model`).

---

## 2. Trackmania 2020 Rotation & Coordinate Conventions

### 2.1 Grid vs. Free-Block vs. AnchoredObject Coordinates
- **Grid Blocks (`IsFree == false`):**
  - Grid unit is `(32, 8, 32)` meters with a base Y offset of `-56` meters (`BaseYOffset = -56f`):
    $$\text{pos}_{\text{grid}} = \langle \text{Coord.X} \times 32,\; \text{Coord.Y} \times 8 - 56,\; \text{Coord.Z} \times 32 \rangle$$
  - Multi-cell footprint blocks (`Size.X > 1` or `Size.Z > 1`) rotate around their rotated footprint bounding corner (`North = 0`, `East = -\pi/2`, `South = \pi`, `West = +\pi/2`).
- **Free-Mode Blocks (`IsFree == true`):**
  - `CGameCtnBlock.AbsolutePositionInMap` (`Vec3`) and `PitchYawRoll` (`Vec3`, stored as `(Yaw, Pitch, Roll)` in radians) give the exact world transform.
- **Anchored Objects (`CGameCtnAnchoredObject`):**
  - `AbsolutePositionInMap` is in meters.
  - `PivotPosition` is a local pivot offset applied *before* rotation:
    $$M_{\text{item}} = T(-\text{PivotPosition}) \cdot R(\text{Pitch}, \text{Yaw}, \text{Roll}) \cdot S(\text{Scale}) \cdot T(\text{AbsolutePositionInMap})$$

### 2.2 Euler Rotation Order (`Rx(Pitch) * Rz(Roll) * Ry(Yaw)`)
- Do **not** use `.NET`'s `Matrix4x4.CreateFromYawPitchRoll(yaw, pitch, roll)` (`Rz * Rx * Ry`), which rotates meshes by $90^\circ$ around the wrong axis whenever both `Pitch` and `Roll` are non-zero.
- Trackmania's exact row-vector rotation matrix (`v' = v * M`) is:
  ```csharp
  Matrix4x4 TmRotation(Vec3 ypr) =>
      Matrix4x4.CreateRotationX(ypr.Y) *
      Matrix4x4.CreateRotationZ(ypr.Z) *
      Matrix4x4.CreateRotationY(ypr.X);
  ```

---

## 3. Block Variants, `BakedBlocks`, & Material Resolution

1. **`HasValidMobil(v)` Check:**
   - `GBX.NET` instantiates both `bi.VariantBaseGround` and `bi.VariantBaseAir` as non-null objects even when one has an empty `Mobils` array (`Mobils.Length == 0`). Always verify `HasValidMobil(v)` when falling back between `VariantBaseAir` and `VariantBaseGround`.
2. **Additional Variants vs. `variant.Mobils[b.Variant]`:**
   - Standard multi-variant blocks store alternate variants in `AdditionalVariantsAir[b.Variant - 1]` / `AdditionalVariantsGround[b.Variant - 1]`.
   - Free Clips and Vertical Free Clips (`*VFC`, `*HFC*`) have empty `AdditionalVariants*` and store each variant's mesh at `variant.Mobils[b.Variant]`.
3. **`map.BakedBlocks` Must Be Emitted:**
   - Trackmania stores auto-generated structural skirts, cliff clips, water walls, and pillars (`3,635` baked blocks in `assets/Map.Map.Gbx`) in `map.BakedBlocks`.
4. **Water Pool Floors & Surface Waves:**
   - `Waterground` uses `Underwater_D.dds` so horizontal pool floors display Trackmania's swimming-pool tile grid underneath the animated water surface.
   - Water meshes in `map.glb` use world-meter triplanar UVs (`1 UV unit = 8m`); `createWaterNormalTexture()` in `src/components/StadiumViewport.tsx` keeps `tex.repeat.set(1, 1)` and blends two counter-scrolling wave normal layers in `waterMat.onBeforeCompile`.

---

## 4. Coplanar Z-Fighting & Depth Hierarchy (`StadiumViewport.tsx`)

Trackmania maps frequently overlap or abut blocks and decals in the same plane. `src/components/StadiumViewport.tsx` prevents coplanar flickering via:
1. **`THREE.FrontSide` on 3D Solid Blocks vs. `THREE.DoubleSide` on 2D Filler Sheets:**
   - 3D solid blocks use `THREE.FrontSide` so back-facing interior walls never fight front-facing exterior walls of adjacent blocks.
2. **Cross-Material `polygonOffset` Hierarchy (`applyMaterialDepthHierarchy`):**
   - `+4 / +8`: `CustomConcreteSheet`, `CustomConcreteIceSheet`
   - `+2 / +4`: `CustomConcrete*`, `Waterground`, `Underwater`
   - `+1 / +2`: `TrackWallClips`, `Structure`, `Pylon`, `PlatformWall`, `DecoWall`, `DecoHill*`
   - `0 / 0`: `RoadTech`, `RoadDirt`, `RoadIce`, `RoadBump`, `Platform*`, `TrackWall`
   - `-1 / -2`: `TechnicsTrims`, `Technics`, `Item*`
   - `-2 / -4`: `TrackBorders*`, `PoolBorders`, `WaterBorders`
   - `-3 / -6`: `DecalSpecial*` (booster surface pads, `depthWrite: true`)
   - `-4 / -8`: `Decal*`, `Logo*`, `Sign*` (thin overlay markings, `depthWrite: false`)
3. **Dynamic Camera `near` Plane Scaling:**
   - In the render loop, `camera.near` scales with orbit distance (`THREE.MathUtils.clamp(camDist * 0.015, 0.25, 3.8)`), boosting 24-bit depth buffer precision at medium and far viewing distances.

---

## 5. Updating the 3D Scene in Studio (`Scene` Admin Panel)

When signed in as an admin (or in local dev Admin mode), open **Scene** in the left studio drawer (`src/main.tsx`):
- **Upload `.GLB`:** Preview a custom `map.glb` immediately in the browser via a `Blob` URL, and publish it to `POST /api/admin/map` (`maps/<id>/map.glb` in Cloudflare R2).
- **Bowl On / Bowl Off:** Toggle the outer `Stadium256` arena (`public/models/stadium.glb` + 48 animated country flags) via `noStadium` in `MapMetaConfig`.
- **Mood (`Sunrise` / `Day` / `Sunset` / `Night`):** Set the active and default 16-bit HDR Stadium sky and IBL environment (`defaultMood`).
- **Place Car & Yaw / Pitch / Roll:** Click **Place Car** to raycast-click any surface on the map to set `carSpawn: [x, y, z]`, and fine-tune `carYaw`, `carPitch`, and `carRoll`.
- **Set Default View & Save Scene:** Capture the current orbit camera position and target (`cameraPresets.hero`) and persist `maps/active.json` to Cloudflare R2 via `POST /api/admin/map/meta`.
