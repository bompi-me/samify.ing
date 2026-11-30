---
name: samify.ing
description: Trackmania 2020 StadiumCar 3D Paint Studio
colors:
  shiba-amber: "#f59e0b"
  shiba-gold: "#fbbf24"
  sunglass-ink: "#140d02"
  twitch-violet: "#9146ff"
  twitch-violet-deep: "#772ce8"
  twitch-ice: "#ede4ff"
  paddock-canvas: "#09090c"
  carbon-well: "#0c0c10"
  carbon-chamber: "#131317"
  carbon-elevated: "#1b1b22"
  paddock-chalk: "#f4f2ec"
  paddock-sand: "#b8b3a6"
  paddock-ash: "#9d988b"
  telemetry-sky: "#38bdf8"
  telemetry-emerald: "#34d399"
  telemetry-rose: "#fb7185"
typography:
  display:
    fontFamily: "Chakra Petch, sans-serif"
    fontSize: "clamp(1.875rem, 3.4vw, 2.65rem)"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "0.03em"
  headline:
    fontFamily: "Chakra Petch, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "0.03em"
  title:
    fontFamily: "Chakra Petch, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.03em"
  body:
    fontFamily: "Figtree Variable, Figtree, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.6
  control:
    fontFamily: "Figtree Variable, Figtree, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.35
  label:
    fontFamily: "Figtree Variable, Figtree, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.35
  micro:
    fontFamily: "Figtree Variable, Figtree, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.3
  telemetry:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.35
    fontFeature: "tnum"
rounded:
  xs: "3px"
  sm: "4px"
  md: "5px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "14px"
  lg: "20px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.shiba-amber}"
    textColor: "{colors.sunglass-ink}"
    typography: "{typography.title}"
    rounded: "{rounded.sm}"
    padding: "0 20px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.shiba-gold}"
    textColor: "{colors.sunglass-ink}"
  button-secondary:
    backgroundColor: "{colors.carbon-elevated}"
    textColor: "{colors.paddock-chalk}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "36px"
  button-twitch:
    backgroundColor: "{colors.twitch-violet}"
    textColor: "#ffffff"
    typography: "{typography.title}"
    rounded: "{rounded.sm}"
    padding: "0 20px"
    height: "44px"
  button-twitch-hover:
    backgroundColor: "{colors.twitch-violet-deep}"
    textColor: "#ffffff"
  input-well:
    backgroundColor: "{colors.carbon-well}"
    textColor: "{colors.paddock-chalk}"
    typography: "{typography.telemetry}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
    height: "36px"
  chip-capability:
    backgroundColor: "{colors.carbon-elevated}"
    textColor: "{colors.paddock-chalk}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    padding: "2px 8px"
---

# Design System: samify.ing

## Overview

`samify.ing` opens directly into the fullscreen 3D `StadiumCar` paint studio at `/`. There is no marketing landing page, no tagline, and no helper text. Every background stays dark, neutral carbon so two-color car gradients—from lime-emerald to coral or ultraviolet—render without competing UI tint.

Italic condensed motorsport titles, `1px` double-layer 45° cut-corner frames (`ChamferFrame`), angled tags (`SkewTag`), and `140ms` light-sweep buttons (`ShutterButton`) frame the outer HUD. Inside the paint drawer, controls use upright sans-serif labels (`Figtree Variable`) and tabular monospace numbers (`JetBrains Mono Variable`).

## Colors

### Primary
- **Shiba Amber** (`#f59e0b`): Primary buttons (`Download Skin`, `Test in 3D`, `Publish`), modal frame highlights, and active slider tracks.
- **Shiba Gold** (`#fbbf24`): Primary button hover and focus states, `:focus-visible` keyboard rings (`2px` solid), and active HUD readouts (`135°`).
- **Sunglass Ink** (`#140d02`): Dark warm espresso text and icons printed on Shiba Amber and Shiba Gold fills (`10.3:1` contrast).

### Secondary
- **Twitch Ultraviolet** (`#9146ff`): Reserved strictly for `Login with Twitch` and `Subscribe for 4K .ZIP` actions.
- **Twitch Deep Violet** (`#772ce8`): Hover and active state for Twitch buttons.
- **Twitch Ice** (`#ede4ff`): Pale lavender tint inside translucent violet status badges.

### Neutral
- **Paddock Canvas** (`#09090c`): Root page background behind the WebGL stage.
- **Carbon Well** (`#0c0c10`): Recessed troughs for `SegmentedControl` tracks, `ColorWell` inputs, `.zip` dropzones, and `AccountPill` containers.
- **Carbon Chamber** (`#131317`): Standard fill for `ChamferFrame` modals (`rgba(18, 18, 22, 0.88)` with `backdrop-filter: blur(12px)` on floating HUD bars).
- **Carbon Elevated** (`#1b1b22`): Active segment pills inside `SegmentedControl` and secondary chamfered button interiors.
- **Paddock Chalk** (`#f4f2ec`): Warm bone-white primary title and active control text.
- **Paddock Sand** (`#b8b3a6`): Secondary labels and inactive HUD button text.
- **Paddock Ash** (`#9d988b`): Input placeholders and quiet chevrons.

### Color Rules
- **Neutral Chamber:** Every container around the car preview or color picker stays neutral warm carbon (`#09090c` to `#1b1b22`).
- **Twitch Isolation:** Twitch Ultraviolet (`#9146ff` and `#772ce8`) never appears in page backgrounds, decorative gradients, or non-Twitch buttons.

## Typography

- **Display / Title Font:** `Chakra Petch` (self-hosted WOFF2 weights `600`, `700`, `600-italic`, `700-italic`, `font-synthesis: none`)
- **UI Font:** `Figtree Variable` (self-hosted WOFF2 variable weight)
- **Telemetry Font:** `JetBrains Mono Variable` (self-hosted WOFF2 variable weight with `font-variant-numeric: tabular-nums`)

### Typography Rules
- **Broadcast vs. Cockpit Split:** Slanted italic uppercase `Chakra Petch` belongs only on skin titles, modal titles, `SkewTag` chips, and primary `ShutterButton` actions. Dense interactive controls (`SegmentedControl`, quality controls and form inputs) stay upright in `Figtree Variable` or `JetBrains Mono Variable`.
- **Self-Evident Layout (No Helper Text):** Never add taglines, instructional subtitles, or explanatory captions under buttons. If a state requires explanation (e.g., a signed-in user who isn't subscribed yet, or a guest testing a local `.zip`), change the controls and primary CTA directly to match that role.

## Layout & Single-Screen Studio (`/`)

The entire app runs as a fixed fullscreen viewport (`100vw × 100dvh`, `overflow: hidden`) at `/`:
- **Left Studio Drawer:** A `308px` chamfered, scrollable drawer groups quality, paint, and export controls. Below `640px`, it starts collapsed behind a `Controls` button so the car remains unobstructed on load.
- **Direct `.zip` Drop:** Dragging and dropping a Trackmania skin `.zip` anywhere onto the viewport opens `SkinUploaderModal` with that archive pre-inspected.

## Shapes & Elevation

The core container shape is an **asymmetric 6-vertex 45° chamfered rectangle** cutting the top-left and bottom-right corners while leaving top-right and bottom-left at 90°:
- **Large Chamfer (`14px` cut / `13.5px` inner):** `SkinUploaderModal` dialog.
- **Medium Chamfer (`10px` cut / `9.5px` inner):** Left studio drawer.
- **Small Chamfer (`7px` cut / `6.5px` inner):** `ShutterButton` actions and compact HUD bars.
- **Angled Tag (`skewX(-10deg)` with `skewX(10deg)` inner counter-skew):** `SkewTag` role chips (`ADMIN`, `SUB`).
- **Interior Controls (`3px` to `5px` border-radius):** `SegmentedControl` tracks, `ColorWell` swatches, and preset buttons.

**Unclipped Elevation Rule:** Never put CSS `box-shadow` or `border` directly on an element clipped with `clip-path: var(--chamfer-*)`. Build every chamfered border from a `1px`-padded outer polygon wrapping an inner polygon fill (`ChamferFrame` and `.ds-shutter-secondary`).
