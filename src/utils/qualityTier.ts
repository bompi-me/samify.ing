import type { QualityPreference, QualityTier } from '../../shared/skins'

export const QUALITY_STORAGE_KEY = 'samify:quality-pref'

const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|lavapipe|software|basic render|d3d11 warp/i

const LOW_POWER_RENDERER_RE =
  /intel\(r\) hd|intel\(r\) uhd|mali-t|mali-g3|mali-g5|adreno \(tm\) [345]|adreno \(tm\) 61/i

export function readStoredQualityPreference(): QualityPreference {
  if (typeof window === 'undefined') return 'auto'
  try {
    const raw = window.localStorage.getItem(QUALITY_STORAGE_KEY)
    if (raw === 'auto' || raw === 'lite' || raw === 'high') {
      return raw
    }
  } catch {
    // Ignore storage access errors (private browsing / sandboxed iframes).
  }
  return 'auto'
}

export function writeStoredQualityPreference(pref: QualityPreference): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(QUALITY_STORAGE_KEY, pref)
  } catch {
    // Ignore storage quota or permission errors.
  }
}

function probeWebGlRendererString(): string | null {
  if (typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const gl = (canvas.getContext('webgl2', { powerPreference: 'high-performance' }) ??
      canvas.getContext('webgl', { powerPreference: 'high-performance' }) ??
      canvas.getContext('experimental-webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null

    if (!gl) return null

    try {
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
      if (!debugInfo) return null
      const unmasked = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
      return typeof unmasked === 'string' ? unmasked : null
    } finally {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  } catch {
    return null
  }
}

export function detectRecommendedQualityTier(): {
  tier: QualityTier
  reason: string
  isSoftwareRenderer: boolean
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { tier: 'high', reason: 'desktop/high-capability GPU', isSoftwareRenderer: false }
  }

  const renderer = probeWebGlRendererString()
  if (renderer && SOFTWARE_RENDERER_RE.test(renderer)) {
    return { tier: 'lite', reason: 'software WebGL renderer', isSoftwareRenderer: true }
  }

  const nav = navigator as Navigator & { deviceMemory?: number }
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 && nav.deviceMemory <= 4) {
    return { tier: 'lite', reason: '<=4 GB device memory', isSoftwareRenderer: false }
  }

  if (
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0 &&
    navigator.hardwareConcurrency <= 4
  ) {
    return { tier: 'lite', reason: '<=4 CPU threads', isSoftwareRenderer: false }
  }

  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      window.screen &&
      Math.min(window.screen.width, window.screen.height) <= 900
    ) {
      return { tier: 'lite', reason: 'mobile/tablet GPU budget', isSoftwareRenderer: false }
    }
  } catch {
    // Ignore matchMedia quirks in non-standard environments.
  }

  if (renderer && LOW_POWER_RENDERER_RE.test(renderer)) {
    return { tier: 'lite', reason: 'integrated/low-power GPU', isSoftwareRenderer: false }
  }

  return { tier: 'high', reason: 'desktop/high-capability GPU', isSoftwareRenderer: false }
}

export function resolveQualityTier(pref: QualityPreference, detected: QualityTier): QualityTier {
  return pref === 'auto' ? detected : pref
}
