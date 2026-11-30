# Assets and runtime layout

Cloudflare Workers Static Assets serves the compiled 3D scene and UI assets under `public/`, each kept below Cloudflare's `25 MiB` per-file limit. Subscriber and artist skin catalogs live in Cloudflare R2 (`samify-skin-templates`) and are served through authenticated, edge-cached Worker routes (`/api/skins/...`).

## Compiled runtime assets (`public/`)

| Path | Size | Source and role |
| --- | ---: | --- |
| `public/models/stadium-car.glb` | 11.91 MiB | `StadiumCar` mesh (`Body_Skin`, `Body_Details`, `Body_Glass`, `Wheel_*`). |
| `public/models/stadium.glb` | 11.82 MiB | Outer `Stadium256` arena (`Stade1536v2`, `Grass1536`, `Stade4096`, `Grass4096`, `WarpRace155` jumbotrons, and 40 `LightRay` roof floodlights + sky-tracker cones). |
| `public/models/map.glb` | 5.35 MiB | Compiled 3D `"Stadium Showcase"` environment with central water pool, podium, and 8 street lamps. Custom maps follow [`docs/map-pipeline.md`](map-pipeline.md). |
| `public/models/map.meta.json` | 4 KB | Runtime map metadata (`noStadium`, `defaultMood`, optional fog/sky, custom point lights, and camera preset overrides). |
| `public/models/stadium-flags.bin` | 387 KB | Binary 85-frame cloth VAT (`144` verts, `242` tris) plus 48 stadium-rim flag transforms, `PeriodSc`, and `Phase01`. |
| `public/textures/stadium/flags_atlas.webp` | 70 KB | `8×6` (`2048×768`) country flag atlas in `StadiumWarpFlagArray_B` index order (`0..47`). |
| `public/textures/moods/{sunrise,day,sunset,night}_{env,sky}.hdr` | 0.58 to 1.36 MiB each | 16-bit HDR IBL cubemaps and symmetric `SkyColor` skies (`Sunrise`, `Day`, `Sunset`, `Night`). |
| `public/textures/moods/{sky_clouds,moon}.webp` | 240 KB / 12 KB | `4×4` cumulus puff sprite atlas and `Night` moon billboard texture. |
| `public/textures/skins/apex-demo/{1k/,}*.webp` | ~60 KB | Procedural open-source demo skin (`Apex Demo`) used in local contributor development (`npm run dev`) when R2 storage is not bound. |
