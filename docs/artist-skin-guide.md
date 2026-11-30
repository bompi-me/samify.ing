# Artist skin specification (`samify.ing`)

This 1-page guide covers what to include when delivering a customizable Trackmania 2020 `StadiumCar` skin for `samify.ing`. Viewers pick their own two-color gradient (with adjustable angle) or solid paint in the live 3D studio and download a game-ready Trackmania `.zip`.

## 1. Delivery format

- **Archive:** Pack all textures into one `.zip` file with no password.
- **File format:** Export `4096×4096` square **`.png`** files from Substance 3D Painter, Blender, or Photoshop. Do **not** export `.dds`. `samify.ing` builds both the web previews (`2048×2048` and `1024×1024` WebP) and the final game-ready `.dds` downloads from your lossless `.png` masters.
- **UV layout:** Standard Trackmania 2020 `StadiumCar` UVs.
  - **Wheel rims vs. tires:** On Nadeo's `StadiumCar` UV map, the **metal wheel rims** sit in the top corners of `Skin_*`, while `Wheels_*` covers only the **rubber tires**. Keep the wheel rims black (`#000000`) in `Skin_ColorMask.png` so user colors never paint over the rims.

## 2. Files in the `.zip`

File names match case-insensitively. Include only the optional files your skin actually uses.

| File | Required? | Purpose and channel layout |
| --- | --- | --- |
| `Skin_B.png` | **Required** | Main car body base texture (grayscale on paintable zones, full RGB on fixed areas). |
| `Skin_ColorMask.png` | **Recommended** | Paint mask for `Skin_B.png` (**White** = user paint, **Black** = keep original `Skin_B.png` colors). Alternatively, you can supply a separate grayscale `Skin_B.png` mask where only paintable areas are non-black (`1..255`) and non-paintable areas are pure black (`#000000`). |
| `Skin_R.png` | Optional | Body PBR surface map (**Red** = Roughness, **Green** = Metalness). |
| `Skin_CoatR.png` | Optional | Body clearcoat roughness (grayscale: black = glossy coat, white = rough coat). |
| `Skin_AO.png` | Optional | Body ambient occlusion (grayscale: white = open, dark = cavity shadow). |
| `Skin_I.png` | Optional | Body glow and LEDs (preserves Trackmania alpha trigger codes `3`, `97`, `157`, `255`). |
| `Skin_N.png` | Optional | Body tangent-space normal map (OpenGL `+Y`). |
| `Details_B.png` | Optional | Chassis, cockpit interior, side-pods, surfboard/trim, suspension, and rear light housing base texture. |
| `Details_ColorMask.png` | Optional | Paint mask for `Details_B.png` (**White** = user paint, **Black** = keep original `Details_B.png`). Leave out if `Details` stays 100% fixed. |
| `Details_R.png`, `Details_CoatR.png`, `Details_AO.png`, `Details_I.png`, `Details_N.png` | Optional | PBR, clearcoat, AO, glow, and OpenGL normal maps for `Details`. |
| `Wheels_B.png`, `Wheels_R.png`, `Wheels_CoatR.png`, `Wheels_AO.png`, `Wheels_I.png`, `Wheels_N.png`, `Wheels_DirtMask.png` | Optional | Custom rubber tire textures (always static: never recolored by user paint, and tire lights in `Wheels_I.png` always stay white). |
| `Glass_D.png` *(or `Glass_B.png`)* | Optional | Canopy and windshield RGBA decal texture. |
| `Glass_I.png` | Optional | Canopy and windshield glowing HUD or neon lines. |

## 3. Two color-mask rules

1. **White paints, black protects (`Skin_ColorMask.png` and `Details_ColorMask.png`):**
   - Pure **white (`#FFFFFF`)** takes 100% of the viewer's chosen gradient or solid paint.
   - Pure **black (`#000000`)** keeps your original `*_B.png` artwork untouched. Use black on wheel rims, sponsor logos, carbon weave, headlights, taillights, and fixed color accents.
   - Mid **grays (`#010101` to `#FEFEFE`)** blend smoothly between your original art and the viewer's paint along anti-aliased edges.
2. **Grayscale shading on paintable `*_B.png` areas:**
   - Inside white-masked areas of `Skin_B.png` and `Details_B.png`, shade in **neutral grayscale** instead of tinted color.
   - The studio sweeps **Color 1 → Color 2** across the car at the viewer's chosen **Angle** while multiplying by your grayscale luminance ramp (`0.68×` to `1.06×` in Gradient mode, `0.52×` to `1.08×` in Solid mode), keeping topographic lines, panel shading, and decal linework crisp with any color pair.
   - Inside black-masked areas (fixed decals, rims, trim), paint in **full RGB color** right on `Skin_B.png` or `Details_B.png`.

> **Glow note (`*_I.png`):** Glow regions inside the paint mask (`Skin_ColorMask` / `Details_ColorMask`) tint automatically to match the viewer's gradient, while unmasked lights (headlights, taillights, rear `888` display, and `Wheels_I` tire lights) stay in their authored colors.

## 4. Test your `.zip` in 3D before sending

You can test your `.zip` on the live 3D car before sending anything to Sami. No login is needed, and your files stay in your own browser:

1. Open **`samify.ing`** in Chrome, Edge, or Firefox and drag your `.zip` file directly onto the 3D viewport (or open **Skins** in the left studio drawer).
2. Enter a skin name and artist name, check any texture warnings, and click **Test in 3D**.
3. Pick **Gradient** or **Solid**, test different **Color 1** and **Color 2** combinations, drag the **Angle** slider, and orbit the car to inspect masks, linework contrast, and glow.
