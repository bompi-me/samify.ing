import React from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/chakra-petch/600.css'
import '@fontsource/chakra-petch/700.css'
import '@fontsource/chakra-petch/600-italic.css'
import '@fontsource/chakra-petch/700-italic.css'
import '@fontsource-variable/figtree'
import '@fontsource-variable/jetbrains-mono'
import './style.css'

import {
  AlertTriangle,
  Aperture,
  ArrowLeftRight,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crosshair,
  Dices,
  Download,
  ExternalLink,
  Warehouse,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  SlidersHorizontal,
  Square,
  Upload,
  X,
} from 'lucide-react'
import {
  DEFAULT_HARDCODED_STAFF,
  DEFAULT_SKIN_ID,
  SKIN_CATALOG,
  STANDARD_SKIN_FAMILIES,
  adaptConfigToSkin,
  findPresetBySlug,
  getSkinById,
  getStandardFamilyById,
  isHardcodedAdminLogin,
  isSiteAccessMode,
  isStandardSkin,
  resolveSkinOrDefault,
  resolveStandardFamilySkinId,
  type SkinCatalogTier,
  type StandardSkinVariant,
} from '../shared/skins'
import { AutoFitSkinTitle } from './components/ui/AutoFitSkinTitle'
import { ConfirmDownloadModal } from './components/ConfirmDownloadModal'
import { Garage } from './components/Garage'
import { computeConfigHash, type GarageEntry } from '../shared/garage'
import { LegalModal } from './components/LegalModal'
import { SkinUploaderModal } from './components/SkinUploaderModal'
import { WelcomeModal } from './components/WelcomeModal'
import { CAMERA_VIEW_OPTIONS, PreviewControls } from './components/PreviewControls'
import { MoodIsland } from './components/MoodIsland'
import { StadiumViewport } from './components/StadiumViewport'
import { AccountPill } from './components/ui/AccountPill'
import { ChamferFrame } from './components/ui/ChamferFrame'
import { ColorWell } from './components/ui/ColorWell'
import { SegmentedControl, type SegmentedOption } from './components/ui/SegmentedControl'
import { ShutterButton } from './components/ui/ShutterButton'
import { SkewTag } from './components/ui/SkewTag'
import { TelemetrySlider } from './components/ui/TelemetrySlider'
import type {
  AuthSessionResponse,
  BroadcasterSyncStatus,
  CameraPreset,
  ColorMode,
  ExportStatusResponse,
  MapCameraPresetOverride,
  MapMetaConfig,
  QualityPreference,
  QualityTier,
  SiteAccessMode,
  SkinManifest,
  SkinsApiResponse,
  SkinStudioConfig,
  StadiumMood,
  StaffRoleMember,
  StandardSkinFamily,
  UserRole,
} from './types/studio'
import {
  detectRecommendedQualityTier,
  readStoredQualityPreference,
  resolveQualityTier,
  writeStoredQualityPreference,
} from './utils/qualityTier'
import { NAME_LIMIT, nameError, supportsDriverName } from './utils/driverName'
import { exportTrackmaniaSkinZip } from './utils/skinZipExporter'

type DevViewMode = 'admin' | 'artist' | 'user'
type DevSubMock = 'sub' | 'non-sub' | 'guest'
type BowlOption = 'show' | 'hide'

const DEV_VIEW_OPTIONS: ReadonlyArray<SegmentedOption<DevViewMode>> = [
  { value: 'admin', label: 'Admin' },
  { value: 'artist', label: 'Artist' },
  { value: 'user', label: 'User' },
]

const ACCESS_MODE_OPTIONS: ReadonlyArray<SegmentedOption<SiteAccessMode>> = [
  { value: 'staff', label: 'Staff' },
  { value: 'subscribers', label: 'Subs' },
  { value: 'public', label: 'Public' },
]

const DEV_SUB_OPTIONS: ReadonlyArray<SegmentedOption<DevSubMock>> = [
  { value: 'sub', label: 'Sub' },
  { value: 'non-sub', label: 'Non-Sub' },
  { value: 'guest', label: 'Guest' },
]

const QUALITY_OPTIONS: ReadonlyArray<SegmentedOption<QualityTier>> = [
  { value: 'lite', label: 'Low' },
  { value: 'high', label: 'High' },
]

const IDLE_ORBIT_OPTIONS: ReadonlyArray<SegmentedOption<'off' | 'on'>> = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
]

const IDLE_ORBIT_KEY = 'samify_idle_orbit_v1'

const STUDIO_TIER_OPTIONS: ReadonlyArray<SegmentedOption<SkinCatalogTier>> = [
  { value: 'custom', label: 'Premium' },
  { value: 'standard', label: 'Standard' },
]

const STANDARD_VARIANT_OPTIONS: ReadonlyArray<SegmentedOption<StandardSkinVariant>> = [
  {
    value: 'black',
    label: 'Black',
    icon: (
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/35 bg-[#16161c]"
      />
    ),
    activeClassName:
      'bg-[#08080c] text-paddock-chalk border border-white/30 shadow-[inset_0_1px_3px_rgba(0,0,0,0.85)]',
  },
  {
    value: 'white',
    label: 'White',
    icon: (
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/45 bg-[#f4f2ec]"
      />
    ),
    activeClassName:
      'bg-white/16 text-white border border-white/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]',
  },
]

const MOOD_OPTIONS: ReadonlyArray<SegmentedOption<StadiumMood>> = [
  { value: 'sunrise', label: 'Sunrise' },
  { value: 'day', label: 'Day' },
  { value: 'sunset', label: 'Sunset' },
  { value: 'night', label: 'Night' },
]

const BOWL_OPTIONS: ReadonlyArray<SegmentedOption<BowlOption>> = [
  { value: 'show', label: 'Bowl On' },
  { value: 'hide', label: 'Bowl Off' },
]

const WELCOME_SEEN_KEY = 'samify_welcome_seen_v1'

const DEFAULT_STADIUM_META: MapMetaConfig = {
  id: 'stadium-showcase',
  name: 'Stadium Showcase',
  author: 'Samifying',
  decoration: 'Stadium',
  noStadium: false,
  defaultMood: 'sunset',
  carSpawn: [0, 0, 0],
  carYaw: 0,
  carPitch: 0,
  carRoll: 0,
  mapUrl: '/models/map.glb',
}

function readInitialQualityPreference(search: string): QualityPreference {
  const param = new URLSearchParams(search).get('quality')
  if (param === 'lite' || param === 'high' || param === 'auto') {
    return param
  }
  return readStoredQualityPreference()
}

function buildInitialConfig(
  skin: SkinManifest,
  presetSlug: string | null
): SkinStudioConfig {
  const matchedPreset = findPresetBySlug(skin, presetSlug)
  if (!matchedPreset) {
    return { ...skin.studio.defaults }
  }
  return {
    ...skin.studio.defaults,
    colors: [matchedPreset.colors[0], matchedPreset.colors[1]],
    mode: 'gradient',
  }
}

function syncStudioQueryParams(skinId: string, isLocalPreview?: boolean): void {
  if (typeof window === 'undefined' || isLocalPreview) return
  const url = new URL(window.location.href)
  url.pathname = '/'
  url.searchParams.delete('preset')
  url.searchParams.delete('upload')
  if (skinId === DEFAULT_SKIN_ID) {
    url.searchParams.delete('skin')
  } else {
    url.searchParams.set('skin', skinId)
  }
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

const IS_LOCAL_DEV =
  import.meta.env.DEV ||
  (typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'))

let initialSessionPromise: Promise<AuthSessionResponse | null> | null =
  typeof window !== 'undefined'
    ? fetch('/api/auth/session', { credentials: 'same-origin' })
        .then((res) => (res.ok ? (res.json() as Promise<AuthSessionResponse>) : null))
        .catch(() => null)
    : null

function App() {
  const [remoteSkins, setRemoteSkins] = React.useState<ReadonlyArray<SkinManifest>>(SKIN_CATALOG)
  const [standardFamilies, setStandardFamilies] =
    React.useState<ReadonlyArray<StandardSkinFamily>>(STANDARD_SKIN_FAMILIES)
  const [localPreviewSkin, setLocalPreviewSkin] = React.useState<SkinManifest | null>(null)
  const revokePreviewUrlsRef = React.useRef<(() => void) | null>(null)
  const [session, setSession] = React.useState<AuthSessionResponse | null>(null)
  const [sessionLoaded, setSessionLoaded] = React.useState<boolean>(() => IS_LOCAL_DEV)

  const catalog = React.useMemo<ReadonlyArray<SkinManifest>>(
    () => (localPreviewSkin ? [localPreviewSkin, ...remoteSkins] : remoteSkins),
    [localPreviewSkin, remoteSkins]
  )

  const initialSearch = typeof window !== 'undefined' ? window.location.search : ''
  const initialParams = React.useMemo(() => new URLSearchParams(initialSearch), [initialSearch])
  const initialSkin = React.useMemo(
    () => resolveSkinOrDefault(initialParams.get('skin'), catalog),
    [catalog, initialParams]
  )

  const [skinId, setSkinId] = React.useState<string>(() => initialSkin.id)
  const activeSkin = React.useMemo(() => resolveSkinOrDefault(skinId, catalog), [skinId, catalog])
  const customCatalog = React.useMemo(
    () => catalog.filter((s) => !isStandardSkin(s)),
    [catalog]
  )

  const [studioTier, setStudioTier] = React.useState<SkinCatalogTier>(() =>
    isStandardSkin(initialSkin) ? 'standard' : 'custom'
  )
  const [customSkinId, setCustomSkinId] = React.useState<string>(() =>
    isStandardSkin(initialSkin) ? DEFAULT_SKIN_ID : initialSkin.id
  )
  const [standardFamilyId, setStandardFamilyId] = React.useState<string>(
    () => initialSkin.standardFamilyId ?? STANDARD_SKIN_FAMILIES[0]?.id ?? ''
  )
  const [standardVariant, setStandardVariant] = React.useState<StandardSkinVariant>(() =>
    initialSkin.standardVariant ?? 'black'
  )
  const activeStandardFamily = React.useMemo(
    () => getStandardFamilyById(standardFamilyId, standardFamilies) ?? standardFamilies[0] ?? null,
    [standardFamilyId, standardFamilies]
  )

  const [config, setConfig] = React.useState<SkinStudioConfig>(() =>
    buildInitialConfig(initialSkin, initialParams.get('preset'))
  )

  const [detectedQuality] = React.useState(() => detectRecommendedQualityTier())
  const initialSoftwareWebGl = detectedQuality.isSoftwareRenderer
  const [softwareWebGl, setSoftwareWebGl] = React.useState<boolean>(
    () => detectedQuality.isSoftwareRenderer
  )
  const [hwAccelBannerDismissed, setHwAccelBannerDismissed] = React.useState(false)
  const [qualityPref, setQualityPref] = React.useState<QualityPreference>(() =>
    readInitialQualityPreference(initialSearch)
  )
  const [autoDowngraded, setAutoDowngraded] = React.useState(false)

  const qualityTier: QualityTier =
    autoDowngraded && qualityPref === 'auto'
      ? 'lite'
      : resolveQualityTier(qualityPref, detectedQuality.tier)

  const [welcomeOpen, setWelcomeOpen] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    try {
      return window.localStorage.getItem(WELCOME_SEEN_KEY) !== '1'
    } catch {
      return true
    }
  })

  const handleCloseWelcome = React.useCallback(() => {
    setWelcomeOpen(false)
    try {
      window.localStorage.setItem(WELCOME_SEEN_KEY, '1')
    } catch {
      // Ignore storage errors
    }
  }, [])

  const [legalOpen, setLegalOpen] = React.useState(false)

  const [panelOpen, setPanelOpen] = React.useState(true)
  const [cameraView, setCameraView] = React.useState<CameraPreset>('hero')
  const [braking, setBraking] = React.useState(false)
  const [driving, setDriving] = React.useState(false)
  const [showcase, setShowcase] = React.useState(false)
  const [photoMode, setPhotoMode] = React.useState(false)
  const [photoFlash, setPhotoFlash] = React.useState(false)
  const [photoSaved, setPhotoSaved] = React.useState(false)
  const [diceTick, setDiceTick] = React.useState(0)
  const [swapTick, setSwapTick] = React.useState(0)
  const [resetTick, setResetTick] = React.useState(0)
  const [idleOrbit, setIdleOrbit] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    try {
      return window.localStorage.getItem(IDLE_ORBIT_KEY) !== '0'
    } catch {
      return true
    }
  })
  const studioFrame = React.useRef<HTMLDivElement>(null)
  const settings = React.useRef<HTMLDivElement>(null)
  const photoViewsRef = React.useRef<HTMLDivElement>(null)
  const stopShowcase = React.useCallback(() => setShowcase(false), [])
  const exitPhotoMode = React.useCallback(() => setPhotoMode(false), [])

  const handleSetIdleOrbit = React.useCallback((next: 'off' | 'on') => {
    const enabled = next === 'on'
    setIdleOrbit(enabled)
    try {
      window.localStorage.setItem(IDLE_ORBIT_KEY, enabled ? '1' : '0')
    } catch {
      // Ignore storage errors
    }
  }, [])

  React.useEffect(() => {
    if (!showcase) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stopShowcase()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [showcase, stopShowcase])
  const [sceneAdminOpen, setSceneAdminOpen] = React.useState<boolean>(
    () => initialParams.get('map') === '1'
  )
  const [creditsAdminOpen, setCreditsAdminOpen] = React.useState(false)
  const [creditTargetLogin, setCreditTargetLogin] = React.useState('')
  const [creditGrantStatus, setCreditGrantStatus] = React.useState<string | null>(null)
  const [broadcasterSync, setBroadcasterSync] = React.useState<BroadcasterSyncStatus | null>(null)
  const [syncingSubs, setSyncingSubs] = React.useState(false)

  const [accessAdminOpen, setAccessAdminOpen] = React.useState(false)
  const [accessMode, setAccessMode] = React.useState<SiteAccessMode>('subscribers')
  const [staffMembers, setStaffMembers] =
    React.useState<ReadonlyArray<StaffRoleMember>>(DEFAULT_HARDCODED_STAFF)
  const [roleTargetLogin, setRoleTargetLogin] = React.useState('')
  const [accessStatus, setAccessStatus] = React.useState<string | null>(null)

  const [placingCar, setPlacingCar] = React.useState(false)
  const [pendingGlbFile, setPendingGlbFile] = React.useState<File | null>(null)
  const [sceneSaveStatus, setSceneSaveStatus] = React.useState<string | null>(null)
  const [devViewMode, setDevViewMode] = React.useState<DevViewMode>('admin')
  const [devSubMock, setDevSubMock] = React.useState<DevSubMock>('sub')
  const [devCredits, setDevCredits] = React.useState<number>(1)
  const [unlockedHashes, setUnlockedHashes] = React.useState<ReadonlySet<string>>(() => new Set())
  const [downloadingSkin, setDownloadingSkin] = React.useState(false)
  const [downloadStep, setDownloadStep] = React.useState<string | null>(null)
  const [confirmDownloadOpen, setConfirmDownloadOpen] = React.useState(false)
  const [garageOpen, setGarageOpen] = React.useState(false)
  const [garageIndex, setGarageIndex] = React.useState(0)
  const [garageSwitch, setGarageSwitch] = React.useState<{ seq: number; dir: number; mode: 'slide' | 'jump' }>({ seq: 0, dir: 0, mode: 'slide' })
  const [remoteEntries, setGarageEntries] = React.useState<GarageEntry[] | null>(null)
  const [garageFailed, setGarageFailed] = React.useState(false)
  const [localEntries, setLocalEntries] = React.useState<GarageEntry[]>([])
  const [downloadError, setDownloadError] = React.useState<{ hash: string; message: string } | null>(null)
  const [downloadSuccess, setDownloadSuccess] = React.useState<{ hash: string; skinName: string } | null>(null)

  React.useEffect(() => {
    if (!downloadSuccess) return
    const timer = window.setTimeout(() => setDownloadSuccess(null), 2800)
    return () => window.clearTimeout(timer)
  }, [downloadSuccess])

  React.useEffect(() => {
    if (!photoFlash) return
    const timer = window.setTimeout(() => setPhotoFlash(false), 260)
    return () => window.clearTimeout(timer)
  }, [photoFlash])

  React.useEffect(() => {
    if (!photoSaved) return
    const timer = window.setTimeout(() => setPhotoSaved(false), 1800)
    return () => window.clearTimeout(timer)
  }, [photoSaved])

  React.useEffect(() => {
    setUnlockedHashes(new Set())
    setGarageEntries(null)
    setGarageOpen(false)
    setDownloadError(null)
  }, [session?.user?.id])

  const resetCameraRef = React.useRef<(() => void) | null>(null)
  const captureCameraRef = React.useRef<(() => MapCameraPresetOverride | null) | null>(null)
  const captureScreenshotRef = React.useRef<(() => Promise<Blob | null>) | null>(null)
  const prefetchSkinRef = React.useRef<((skin: SkinManifest, preferredTier?: QualityTier) => void) | null>(null)
  const mapGlbInputRef = React.useRef<HTMLInputElement | null>(null)

  const [uploaderOpen, setUploaderOpen] = React.useState<boolean>(
    () => initialParams.get('upload') === '1'
  )
  const [droppedZipFile, setDroppedZipFile] = React.useState<File | null>(null)
  const [mapMeta, setMapMeta] = React.useState<MapMetaConfig | null>(null)
  const revokeMapPreviewUrlRef = React.useRef<(() => void) | null>(null)

  const [mood, setMood] = React.useState<StadiumMood>('sunset')

  const [lastStatus, setExportStatus] = React.useState<(ExportStatusResponse & { hash: string }) | null>(null)

  const configHash = React.useMemo(
    () => computeConfigHash(activeSkin.id, config),
    [activeSkin.id, config]
  )
  const exportStatus = lastStatus?.hash === configHash ? lastStatus : null

  React.useEffect(() => {
    return () => {
      revokePreviewUrlsRef.current?.()
      revokePreviewUrlsRef.current = null
      revokeMapPreviewUrlRef.current?.()
      revokeMapPreviewUrlRef.current = null
    }
  }, [])

  // Redirect *.workers.dev to canonical https://samify.ing, normalize /studio path, and clean upload param
  React.useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (url.hostname.endsWith('.workers.dev')) {
      window.location.replace(`https://samify.ing${url.pathname}${url.search}${url.hash}`)
      return
    }
    let changed = false
    if (url.pathname !== '/') {
      url.pathname = '/'
      changed = true
    }
    if (url.searchParams.has('upload')) {
      url.searchParams.delete('upload')
      changed = true
    }
    if (changed) {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [])

  // 1. Hydrate Twitch session & site access gate first so the studio never flashes or unlocks on aborted loads
  React.useEffect(() => {
    let cancelled = false
    const p =
      initialSessionPromise ??
      fetch('/api/auth/session', { credentials: 'same-origin' })
        .then((res) => (res.ok ? (res.json() as Promise<AuthSessionResponse>) : null))
        .catch(() => null)
    initialSessionPromise = null

    p.then((sess) => {
      if (cancelled) return
      if (sess) {
        setSession(sess)
        if (typeof sess.credits === 'number') {
          setDevCredits(sess.credits)
        }
        if (isSiteAccessMode(sess.accessMode)) {
          setAccessMode(sess.accessMode)
        }
      }
      setSessionLoaded(true)
    })

    return () => {
      cancelled = true
    }
  }, [])

  // Automatically re-sync Twitch subscription & credits when returning to the tab
  React.useEffect(() => {
    if (!session?.authenticated) return
    let lastRecheckMs = 0
    let activeController: AbortController | null = null

    const triggerRecheck = () => {
      if (document.visibilityState === 'hidden') return
      const now = Date.now()
      if (now - lastRecheckMs < 10_000) return
      lastRecheckMs = now

      activeController?.abort()
      const controller = new AbortController()
      activeController = controller

      fetch('/api/auth/session?recheck=1', {
        signal: controller.signal,
        credentials: 'same-origin',
      })
        .then((res) => (res.ok ? (res.json() as Promise<AuthSessionResponse>) : null))
        .then((sess) => {
          if (!sess) return
          setSession(sess)
          if (typeof sess.credits === 'number') {
            setDevCredits(sess.credits)
          }
          if (isSiteAccessMode(sess.accessMode)) {
            setAccessMode(sess.accessMode)
          }
        })
        .catch(() => {
          // Ignore network errors on background recheck
        })
    }

    window.addEventListener('focus', triggerRecheck)
    document.addEventListener('visibilitychange', triggerRecheck)
    return () => {
      window.removeEventListener('focus', triggerRecheck)
      document.removeEventListener('visibilitychange', triggerRecheck)
      activeController?.abort()
    }
  }, [session?.authenticated])

  // Fetch /api/export/status for authenticated users on Custom skins (debounced during slider/color drags)
  React.useEffect(() => {
    if (
      activeSkin.isLocalPreview ||
      isStandardSkin(activeSkin) ||
      !session?.authenticated ||
      unlockedHashes.has(configHash)
    ) {
      if (activeSkin.isLocalPreview) {
        setExportStatus(null)
      }
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetch(
        `/api/export/status?skin=${encodeURIComponent(activeSkin.id)}&configHash=${encodeURIComponent(configHash)}`,
        {
          signal: controller.signal,
          credentials: 'same-origin',
        }
      )
        .then((res) => (res.ok ? (res.json() as Promise<ExportStatusResponse>) : null))
        .then((status) => {
          if (status && !controller.signal.aborted) {
            setExportStatus({ ...status, hash: configHash })
            if (status.alreadyUnlocked) {
              setUnlockedHashes((prev) => {
                if (prev.has(configHash)) return prev
                const next = new Set(prev)
                next.add(configHash)
                return next
              })
            }
          }
        })
        .catch(() => {
          // Static preview fallback when Worker API is offline
        })
    }, 220)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [activeSkin, configHash, session?.authenticated, session?.user?.id, session?.isSubscriber, unlockedHashes])

  React.useEffect(() => {
    if (!sceneSaveStatus) return
    const timer = window.setTimeout(() => setSceneSaveStatus(null), 2800)
    return () => window.clearTimeout(timer)
  }, [sceneSaveStatus])

  React.useEffect(() => {
    if (!creditGrantStatus) return
    const timer = window.setTimeout(() => setCreditGrantStatus(null), 2800)
    return () => window.clearTimeout(timer)
  }, [creditGrantStatus])

  React.useEffect(() => {
    if (!accessStatus) return
    const timer = window.setTimeout(() => setAccessStatus(null), 2800)
    return () => window.clearTimeout(timer)
  }, [accessStatus])

  const selectSkin = (nextId: string) => {
    const nextSkin = resolveSkinOrDefault(nextId, catalog)
    setSkinId(nextSkin.id)
    if (isStandardSkin(nextSkin)) {
      setStudioTier('standard')
      if (nextSkin.standardFamilyId) setStandardFamilyId(nextSkin.standardFamilyId)
      if (nextSkin.standardVariant) setStandardVariant(nextSkin.standardVariant)
    } else {
      setStudioTier('custom')
      setCustomSkinId(nextSkin.id)
      setConfig((prev) => adaptConfigToSkin(prev, nextSkin))
    }
    syncStudioQueryParams(nextSkin.id, nextSkin.isLocalPreview)
  }

  const handleSwitchTier = (nextTier: SkinCatalogTier) => {
    if (nextTier === 'standard' && !activeStandardFamily) return
    setStudioTier(nextTier)
    if (nextTier === 'standard' && activeStandardFamily) {
      const nextStdId = resolveStandardFamilySkinId(activeStandardFamily, standardVariant)
      setSkinId(nextStdId)
      syncStudioQueryParams(nextStdId, false)
    } else {
      const nextCustom = resolveSkinOrDefault(customSkinId, customCatalog)
      setSkinId(nextCustom.id)
      syncStudioQueryParams(nextCustom.id, nextCustom.isLocalPreview)
    }
  }

  const handleSelectStandardFamily = (nextFamilyId: string) => {
    setStandardFamilyId(nextFamilyId)
    const nextFam =
      getStandardFamilyById(nextFamilyId, standardFamilies) ?? standardFamilies[0]
    if (!nextFam) return
    const nextStdId = resolveStandardFamilySkinId(nextFam, standardVariant)
    setSkinId(nextStdId)
    syncStudioQueryParams(nextStdId, false)
  }

  const handleSelectStandardVariant = (nextVariant: StandardSkinVariant) => {
    setStandardVariant(nextVariant)
    if (!activeStandardFamily) return
    const nextStdId = resolveStandardFamilySkinId(activeStandardFamily, nextVariant)
    if (nextStdId !== skinId) {
      setSkinId(nextStdId)
      syncStudioQueryParams(nextStdId, false)
    }
  }

  const handleLocalPreviewLoaded = (previewSkin: SkinManifest, revokeUrls: () => void) => {
    revokePreviewUrlsRef.current?.()
    revokePreviewUrlsRef.current = revokeUrls
    setLocalPreviewSkin(previewSkin)
    setStudioTier('custom')
    setCustomSkinId(previewSkin.id)
    setSkinId(previewSkin.id)
    setConfig({ ...previewSkin.studio.defaults })
  }

  const handlePublished = (publishedSkin: SkinManifest) => {
    revokePreviewUrlsRef.current?.()
    revokePreviewUrlsRef.current = null
    setLocalPreviewSkin(null)
    setRemoteSkins((prev) => {
      const filtered = prev.filter((s) => s.id !== publishedSkin.id)
      return [publishedSkin, ...filtered]
    })
    setStudioTier('custom')
    setCustomSkinId(publishedSkin.id)
    setSkinId(publishedSkin.id)
    setConfig({ ...publishedSkin.studio.defaults })
    syncStudioQueryParams(publishedSkin.id, false)
  }

  const handleDeleteSkin = async (targetId: string) => {
    if (localPreviewSkin?.id === targetId) {
      revokePreviewUrlsRef.current?.()
      revokePreviewUrlsRef.current = null
      setLocalPreviewSkin(null)
      const fallback = remoteSkins[0] ?? SKIN_CATALOG[0]
      setSkinId(fallback.id)
      setConfig({ ...fallback.studio.defaults })
      syncStudioQueryParams(fallback.id, false)
      return
    }

    try {
      await fetch(`/api/admin/skins/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      })
    } catch {
      // Allow local state cleanup even when offline
    }

    setRemoteSkins((prev) => {
      const next = prev.filter((s) => s.id !== targetId)
      return next.length > 0 ? next : SKIN_CATALOG
    })

    if (skinId === targetId) {
      const remaining = remoteSkins.filter((s) => s.id !== targetId)
      const fallback = remaining[0] ?? SKIN_CATALOG[0]
      setSkinId(fallback.id)
      setConfig({ ...fallback.studio.defaults })
      syncStudioQueryParams(fallback.id, false)
    }
  }

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
    } catch {
      // Ignore network errors on logout
    }
    setSession((prev) =>
      prev
        ? {
            ...prev,
            authenticated: false,
            user: null,
            isSubscriber: false,
            credits: 0,
            isAdmin: false,
          }
        : null
    )
  }

  const setQualityTier = (nextTier: QualityTier) => {
    setQualityPref(nextTier)
    setAutoDowngraded(false)
    writeStoredQualityPreference(nextTier)
  }

  const handleAutoDowngradeQuality = React.useCallback(() => {
    if (qualityPref !== 'auto') return
    setAutoDowngraded(true)
  }, [qualityPref])

  const handleSoftwareRendererDetected = React.useCallback(() => {
    setSoftwareWebGl(true)
  }, [])

  const updateColor = (index: 0 | 1, value: string) => {
    setConfig((prev) => ({
      ...prev,
      colors: index === 0 ? [value, prev.colors[1]] : [prev.colors[0], value],
    }))
  }

  const swapColors = () => {
    setSwapTick((n) => n + 1)
    setConfig((prev) => ({
      ...prev,
      colors: [prev.colors[1], prev.colors[0]],
    }))
  }

  const randomizeColors = () => {
    setDiceTick((n) => n + 1)
    const hslToHex = (h: number, s: number, l: number): string => {
      const sNorm = s / 100
      const lNorm = l / 100
      const k = (n: number) => (n + h / 30) % 12
      const a = sNorm * Math.min(lNorm, 1 - lNorm)
      const f = (n: number) =>
        Math.round(255 * (lNorm - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
      const toHex = (v: number) => v.toString(16).padStart(2, '0')
      return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`
    }
    const h1 = Math.floor(Math.random() * 360)
    const h2 = (h1 + 35 + Math.floor(Math.random() * 290)) % 360
    const c1 = hslToHex(h1, 55 + Math.floor(Math.random() * 45), 28 + Math.floor(Math.random() * 48))
    const c2 = hslToHex(h2, 55 + Math.floor(Math.random() * 45), 28 + Math.floor(Math.random() * 48))
    setConfig((prev) => ({
      ...prev,
      colors: [c1, c2],
    }))
  }

  const setMode = (mode: ColorMode) => {
    setConfig((prev) => ({ ...prev, mode }))
  }

  const handleAngleChange = (nextAngle: number) => {
    const clampedAngle = Math.max(0, Math.min(180, nextAngle))
    setConfig((prev) => ({
      ...prev,
      angle: clampedAngle,
      projection:
        prev.projection === 'artist'
          ? activeSkin.studio.supportsArtistProjection
            ? 'hybrid'
            : 'spatial3d'
          : prev.projection,
    }))
  }

  const resetAll = () => {
    setResetTick((n) => n + 1)
    setConfig({ ...activeSkin.studio.defaults })
  }

  const selectCamera = (view: CameraPreset) => {
    if (view === cameraView) resetCameraRef.current?.()
    else setCameraView(view)
  }

  const showDevTools =
    IS_LOCAL_DEV ||
    (typeof window !== 'undefined' &&
      Boolean(session?.authenticated && session?.isAdmin) &&
      new URLSearchParams(window.location.search).get('dev') === '1')

  const effectiveSession = React.useMemo<AuthSessionResponse | null>(() => {
    if (!showDevTools) return session
    const storageConfigured = session?.storageConfigured ?? true
    const isAdm = devViewMode === 'admin'
    const isArt = devViewMode === 'artist'

    if (devSubMock === 'guest') {
      return {
        configured: true,
        authenticated: false,
        user: null,
        role: 'user',
        isSubscriber: false,
        credits: 0,
        isAdmin: false,
        isArtist: false,
        accessMode,
        siteUnlocked: accessMode === 'public',
        storageConfigured,
      }
    }
    const isSub = devSubMock === 'sub'
    const siteUnlocked =
      accessMode === 'public' ||
      isAdm ||
      isArt ||
      (accessMode === 'subscribers' && isSub)
    return {
      configured: true,
      authenticated: true,
      user: session?.user ?? {
        id: isAdm ? 'samifying-dev' : isArt ? 'artist-dev' : 'viewer-dev',
        login: isAdm ? 'samifying' : isArt ? 'ltw_artist' : isSub ? 'tm_subscriber' : 'tm_viewer',
        displayName: isAdm
          ? 'Samifying'
          : isArt
            ? 'LTW (Artist)'
            : isSub
              ? 'TM_Subscriber'
              : 'TM_Viewer',
        ...(isAdm ? { avatarUrl: '/Samifying.jpg' } : {}),
      },
      role: devViewMode,
      isSubscriber: isSub,
      credits: devCredits,
      isAdmin: isAdm,
      isArtist: isArt,
      accessMode,
      siteUnlocked,
      storageConfigured,
    }
  }, [showDevTools, session, devViewMode, devSubMock, devCredits, accessMode])

  const isAdmin = Boolean(effectiveSession?.isAdmin)
  const isArtist = Boolean(effectiveSession?.isArtist)
  const isStaff = isAdmin || isArtist
  const isSiteUnlocked = effectiveSession ? effectiveSession.siteUnlocked === true : false

  // 2. Hydrate remote skins and map metadata only once the site is unlocked
  React.useEffect(() => {
    if (!isSiteUnlocked) return
    const controller = new AbortController()

    fetch('/api/skins', { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<SkinsApiResponse>) : null))
      .then((payload) => {
        if (!payload || !Array.isArray(payload.skins) || payload.skins.length === 0) return
        setRemoteSkins(payload.skins)
        if (Array.isArray(payload.standardFamilies)) {
          setStandardFamilies(payload.standardFamilies)
          if (payload.standardFamilies.length > 0) {
            setStandardFamilyId((prev) =>
              prev && payload.standardFamilies!.some((f) => f.id === prev)
                ? prev
                : payload.standardFamilies![0].id
            )
          }
        }
        const reqSkinId = new URLSearchParams(window.location.search).get('skin')
        const reqPreset = new URLSearchParams(window.location.search).get('preset')
        const targetId = reqSkinId ?? payload.defaultSkinId ?? payload.skins[0]?.id
        if (targetId) {
          const matched = getSkinById(targetId, payload.skins) ?? payload.skins[0]
          if (matched) {
            setSkinId(matched.id)
            if (isStandardSkin(matched)) {
              setStudioTier('standard')
              if (matched.standardFamilyId) setStandardFamilyId(matched.standardFamilyId)
              if (matched.standardVariant) setStandardVariant(matched.standardVariant)
            } else {
              setStudioTier('custom')
              setCustomSkinId(matched.id)
              setConfig(buildInitialConfig(matched, reqPreset))
            }
          }
        }
      })
      .catch(() => {
        // Offline or static-only preview falls back to built-in SKIN_CATALOG.
      })

    Promise.all([
      fetch('/models/map.meta.json', { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<MapMetaConfig>) : null))
        .catch(() => null),
      fetch('/api/maps', { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<{ activeMap?: MapMetaConfig | null }>) : null))
        .catch(() => null),
    ]).then(([staticMeta, apiPayload]) => {
      const resolved = apiPayload?.activeMap ?? staticMeta
      if (resolved) {
        setMapMeta(resolved)
        if (resolved.defaultMood) {
          setMood(resolved.defaultMood)
        }
      }
    })

    return () => controller.abort()
  }, [isSiteUnlocked])

  // 3. Hydrate staff member list and broadcaster sub-sync status only when authenticated as admin
  React.useEffect(() => {
    if (!isAdmin) return
    const controller = new AbortController()

    fetch('/api/admin/access', { signal: controller.signal, credentials: 'same-origin' })
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{
              accessMode?: SiteAccessMode
              members?: StaffRoleMember[]
            }>)
          : null
      )
      .then((payload) => {
        if (!payload) return
        if (isSiteAccessMode(payload.accessMode)) {
          setAccessMode(payload.accessMode)
        }
        if (Array.isArray(payload.members) && payload.members.length > 0) {
          setStaffMembers(payload.members)
        }
      })
      .catch(() => {
        // Ignore when offline
      })

    fetch('/api/admin/credits', { signal: controller.signal, credentials: 'same-origin' })
      .then((res) =>
        res.ok ? (res.json() as Promise<{ broadcasterSync?: BroadcasterSyncStatus }>) : null
      )
      .then((payload) => {
        if (payload?.broadcasterSync) {
          setBroadcasterSync(payload.broadcasterSync)
        }
      })
      .catch(() => {
        // Ignore when offline
      })

    return () => controller.abort()
  }, [isAdmin])

  const activeCredits = effectiveSession?.credits ?? exportStatus?.credits ?? 0
  const showDriverName = supportsDriverName(activeSkin)
  const driverName = config.driverName ?? ''
  const driverNameError = React.useMemo(
    () => showDriverName ? nameError(driverName) : '',
    [showDriverName, driverName]
  )
  const activeSkinIsStandard = isStandardSkin(activeSkin)
  const isConfigUnlocked = activeSkinIsStandard
    ? Boolean(effectiveSession?.authenticated && (isStaff || effectiveSession?.isSubscriber))
    : unlockedHashes.has(configHash)
  const requiresCreditSpend = !activeSkinIsStandard && !isConfigUnlocked && !isStaff

  const localGarage = IS_LOCAL_DEV && !session?.configured
  const localGarageSeedSkin = React.useMemo(
    () => getSkinById('ltw-topo', remoteSkins) ?? remoteSkins.find((s) => !isStandardSkin(s)),
    [remoteSkins]
  )
  React.useEffect(() => {
    // Wait for the local API catalog so the bundled demo doesn't seed duplicate cars.
    if (!localGarage || remoteSkins === SKIN_CATALOG || !localGarageSeedSkin) return
    const defaults = localGarageSeedSkin.studio.defaults
    const setups: SkinStudioConfig[] = [
      { ...defaults, colors: ['#00E5FF', '#102451'], angle: 45 },
      { ...defaults, colors: ['#FF4C12', '#FFCA45'], angle: 135, gradientOffset: 15 },
      { ...defaults, colors: ['#A14CFF', '#FF2585'], angle: 90, gradientOffset: -10 },
      { ...defaults, colors: ['#001EFF', '#000000'], angle: 45 },
      { ...defaults, colors: ['#C6FF00', '#005842'], angle: 0, gradientOffset: 25 },
      { ...defaults, colors: ['#FF173D', '#FF173D'], mode: 'solid' },
      { ...defaults, colors: ['#FAFAFA', '#22252B'], angle: 180 },
      { ...defaults, colors: ['#22FFC2', '#6222FF'], angle: 110, gradientOffset: -25 },
      { ...defaults, colors: ['#FFB000', '#FFB000'], mode: 'solid' },
      { ...defaults, colors: ['#ED2478', '#39112C'], angle: 60, gradientOffset: 10 },
      { ...defaults, colors: ['#38BDF8', '#1E3A8A'], angle: 120, gradientOffset: -15 },
      { ...defaults, colors: ['#F43F5E', '#FB923C'], angle: 35, gradientOffset: 5 },
      { ...defaults, colors: ['#34D399', '#064E3B'], angle: 150, gradientOffset: 20 },
      { ...defaults, colors: ['#FDE047', '#DC2626'], angle: 75 },
      { ...defaults, colors: ['#E879F9', '#4C1D95'], angle: 20, gradientOffset: -20 },
      { ...defaults, colors: ['#0EA5E9', '#0EA5E9'], mode: 'solid' },
      { ...defaults, colors: ['#FB7185', '#1F2937'], angle: 165, gradientOffset: 10 },
      { ...defaults, colors: ['#A3E635', '#14B8A6'], angle: 55, gradientOffset: -5 },
      { ...defaults, colors: ['#F59E0B', '#451A03'], angle: 140, gradientOffset: 15 },
      { ...defaults, colors: ['#818CF8', '#EC4899'], angle: 85, gradientOffset: -15 },
      { ...defaults, colors: ['#14B8A6', '#0F172A'], angle: 10 },
      { ...defaults, colors: ['#F97316', '#F97316'], mode: 'solid' },
      { ...defaults, colors: ['#67E8F9', '#C084FC'], angle: 100, gradientOffset: 25 },
      { ...defaults, colors: ['#FACC15', '#16A34A'], angle: 40, gradientOffset: -10 },
      { ...defaults, colors: ['#F87171', '#7F1D1D'], angle: 170 },
      { ...defaults, colors: ['#C084FC', '#1E1B4B'], angle: 65, gradientOffset: 20 },
      { ...defaults, colors: ['#2DD4BF', '#2563EB'], angle: 125, gradientOffset: -20 },
      { ...defaults, colors: ['#E2E8F0', '#E2E8F0'], mode: 'solid' },
      { ...defaults, colors: ['#FB923C', '#9333EA'], angle: 50, gradientOffset: 5 },
      { ...defaults, colors: ['#4ADE80', '#052E16'], angle: 155, gradientOffset: -5 },
    ]
    const createdAt = new Date().toISOString()
    const entries = setups.map(config => ({ skinId: localGarageSeedSkin.id, config, createdAt }))
    const hashes = new Set(setups.map(config => computeConfigHash(localGarageSeedSkin.id, config)))
    setLocalEntries(prev => [...prev.filter(e => !hashes.has(computeConfigHash(e.skinId, e.config))), ...entries])
    setUnlockedHashes(prev => new Set([...prev, ...hashes]))
  }, [localGarage, localGarageSeedSkin, remoteSkins])

  const garageEntries = localGarage ? localEntries : remoteEntries
  const garageEntry = garageOpen ? garageEntries?.[garageIndex] : undefined
  const garageSkin = getSkinById(garageEntry?.skinId, customCatalog)
  const garageHash = garageEntry && computeConfigHash(garageEntry.skinId, garageEntry.config)
  const garageNeighbors = React.useMemo(() => {
    if (!garageSkin || !garageEntries || garageEntries.length < 2) return
    const count = garageEntries.length
    const offsets = count === 2 ? [1] : [-2, -1, 1, 2]
    return offsets.flatMap(offset => {
      const index = (garageIndex + offset + count) % count
      const { skinId, config } = garageEntries[index]
      const skin = getSkinById(skinId, customCatalog)
      return skin && skin.modelUrl === garageSkin.modelUrl ? [{ skin, config, index, offset }] : []
    })
  }, [garageSkin, garageEntries, garageIndex, customCatalog])

  // Stagger-prefetch 1K previews for Standard skins so clicking any colorway or toggling Black/White feels instant
  React.useEffect(() => {
    if (!isSiteUnlocked || studioTier !== 'standard' || standardFamilies.length === 0) return
    const queue: SkinManifest[] = []
    const seen = new Set<string>([skinId])

    // First priority: opposite Black/White variant of the currently active Standard family
    if (activeStandardFamily) {
      const oppVariant: StandardSkinVariant = standardVariant === 'black' ? 'white' : 'black'
      const oppId = resolveStandardFamilySkinId(activeStandardFamily, oppVariant)
      const oppSkin = catalog.find((s) => s.id === oppId)
      if (oppSkin && !seen.has(oppSkin.id)) {
        seen.add(oppSkin.id)
        queue.push(oppSkin)
      }
    }

    // Next: all other families for the currently selected variant
    for (const fam of standardFamilies) {
      const id = resolveStandardFamilySkinId(fam, standardVariant)
      if (seen.has(id)) continue
      const target = catalog.find((s) => s.id === id)
      if (target) {
        seen.add(id)
        queue.push(target)
      }
    }

    if (queue.length === 0) return
    let idx = 0
    let timer = 0
    const pump = () => {
      const batchEnd = Math.min(queue.length, idx + 2)
      for (; idx < batchEnd; idx++) {
        const s = queue[idx]
        prefetchSkinRef.current?.(s, s.hasLowResTextures ? 'lite' : qualityTier)
      }
      if (idx < queue.length) {
        timer = window.setTimeout(pump, 140)
      }
    }
    timer = window.setTimeout(pump, 90)
    return () => window.clearTimeout(timer)
  }, [isSiteUnlocked, studioTier, standardFamilies, standardVariant, activeStandardFamily, catalog, skinId, qualityTier])

  const openGarage = () => {
    setBraking(false)
    setDriving(false)
    setPhotoMode(false)
    setShowcase(false)
    setGarageIndex(0)
    setGarageSwitch({ seq: 0, dir: 0, mode: 'slide' })
    setGarageEntries(null)
    setGarageFailed(false)
    setGarageOpen(true)
  }

  const handleSelectGarage = React.useCallback((nextIndex: number, explicitDir?: number) => {
    const count = garageEntries?.length ?? 0
    if (nextIndex === garageIndex || count < 2) {
      setGarageIndex(nextIndex)
      return
    }
    const forward = (nextIndex - garageIndex + count) % count
    const backward = (garageIndex - nextIndex + count) % count
    const isAdjacent = forward === 1 || backward === 1
    let dir = explicitDir ?? 0
    if (dir === 0) {
      dir = forward <= backward ? 1 : -1
    }
    const mode: 'slide' | 'jump' = isAdjacent ? 'slide' : 'jump'
    setGarageIndex(nextIndex)
    setGarageSwitch(prev => ({ seq: prev.seq + 1, dir, mode }))
  }, [garageEntries?.length, garageIndex])

  const handleCapturePhoto = React.useCallback(async () => {
    const blob = await captureScreenshotRef.current?.()
    if (!blob) return
    setPhotoFlash(true)
    setPhotoSaved(true)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `samify-${activeSkin.id}-${mood}.png`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, [activeSkin.id, mood])

  React.useEffect(() => {
    if (!photoMode) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        exitPhotoMode()
      } else if (event.key === 'p' || event.key === 'P') {
        event.preventDefault()
        void handleCapturePhoto()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [photoMode, exitPhotoMode, handleCapturePhoto])

  React.useEffect(() => {
    if (!garageOpen || localGarage || garageFailed) return
    const controller = new AbortController()
    fetch('/api/export/history', { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error()
        const { entries } = await res.json() as { entries: GarageEntry[] }
        if (!controller.signal.aborted) setGarageEntries(entries)
      })
      .catch(() => { if (!controller.signal.aborted) setGarageFailed(true) })
    return () => controller.abort()
  }, [garageOpen, localGarage, garageFailed])

  const handleDownloadSkin = async (skin = activeSkin, setup = config, spendConfirmed = false) => {
    if (!effectiveSession?.authenticated || downloadingSkin || (setup === config && driverNameError)) return
    const standard = isStandardSkin(skin)
    const hash = computeConfigHash(skin.id, setup)
    const savedConfig = { ...setup, driverName: undefined }
    let permitted = false
    setDownloadError(null)
    setDownloadingSkin(true)
    setDownloadStep(standard ? 'Preparing…' : 'Unlocking…')
    try {
      if (localGarage) {
        if (!standard && !skin.isLocalPreview && !unlockedHashes.has(hash)) {
          if (!isStaff && (!spendConfirmed || activeCredits <= 0)) throw new Error()
          if (!isStaff) setDevCredits(c => Math.max(0, c - 1))
          setLocalEntries(prev => [{ skinId: skin.id, config: savedConfig, createdAt: new Date().toISOString() }, ...prev])
        } else if (skin.id === 'ltw-topo' && !garageOpen) {
          setLocalEntries(prev => prev.map(entry => computeConfigHash(entry.skinId, entry.config) === hash
            ? { ...entry, config: savedConfig }
            : entry))
        }
      } else {
        const res = await fetch('/api/export/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            skinId: skin.id,
            configHash: hash,
            config: savedConfig,
            onlyIfUnlocked: !spendConfirmed,
          }),
        })
        const data = (await res.json()) as { ok?: boolean; credits?: number; error?: string }
        if (!res.ok || !data.ok) {
          setDownloadError({ hash, message: data.error ?? 'Could not verify access. Try again.' })
          return
        }
        if (typeof data.credits === 'number') {
          setDevCredits(data.credits)
          setSession(prev => prev ? { ...prev, credits: data.credits } : prev)
        }
      }

      permitted = true
      if (!standard) setUnlockedHashes(prev => new Set(prev).add(hash))
      await exportTrackmaniaSkinZip(skin, setup, setDownloadStep)
      setDownloadSuccess({ hash, skinName: skin.name })
    } catch (err) {
      console.error('Skin export failed:', err)
      const message = !permitted
        ? 'Could not confirm access. Check your connection and try again.'
        : standard || isStaff
          ? 'Skin export failed. Please try again.'
          : 'Skin export failed. This setup is unlocked. Retrying is free.'
      setDownloadError({ hash, message })
    } finally {
      setDownloadStep(null)
      setDownloadingSkin(false)
    }
  }

  const handleTriggerBroadcasterSync = async () => {
    if (syncingSubs) return
    setSyncingSubs(true)
    setCreditGrantStatus('Syncing Twitch subs…')
    try {
      const res = await fetch('/api/admin/credits/sync', {
        method: 'POST',
        credentials: 'same-origin',
      })
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean
        activeSubCount?: number
        mintedCreditsTotal?: number
        status?: BroadcasterSyncStatus
        error?: string
      } | null
      if (data?.status) {
        setBroadcasterSync(data.status)
      }
      if (res.ok && data?.ok) {
        const minted = data.mintedCreditsTotal ?? 0
        setCreditGrantStatus(
          `${data.activeSubCount ?? 0} subs${minted > 0 ? ` (+${minted} CR)` : ' synced'}`
        )
      } else {
        setCreditGrantStatus(data?.error ?? 'Sub sync failed')
      }
    } catch {
      setCreditGrantStatus('Sub sync offline')
    } finally {
      setSyncingSubs(false)
    }
  }

  const handleAdminAdjustCredits = async (delta: number) => {
    const target = creditTargetLogin.trim()
    if (!target) {
      setCreditGrantStatus('Enter a Twitch username')
      return
    }
    setCreditGrantStatus('Updating...')
    try {
      const res = await fetch('/api/admin/credits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ login: target, delta }),
      })
      if (res.ok) {
        const data = (await res.json()) as { login?: string; credits?: number }
        setCreditGrantStatus(`${data.login ?? target}: ${data.credits ?? 0} CR`)
        if (
          effectiveSession?.user?.login &&
          effectiveSession.user.login.toLowerCase() === target.toLowerCase() &&
          typeof data.credits === 'number'
        ) {
          setDevCredits(data.credits)
          setSession((prev) => (prev ? { ...prev, credits: data.credits } : prev))
        }
        return
      }
    } catch {
      // Fallback for local dev
    }
    setDevCredits((c) => Math.max(0, c + delta))
    setCreditGrantStatus(`${target}: ${delta > 0 ? `+${delta}` : delta} CR`)
  }

  const handleUpdateAccessMode = async (nextMode: SiteAccessMode) => {
    setAccessMode(nextMode)
    setSession((prev) =>
      prev
        ? {
            ...prev,
            accessMode: nextMode,
            siteUnlocked:
              nextMode === 'public' ||
              prev.isAdmin ||
              Boolean(prev.isArtist) ||
              (nextMode === 'subscribers' && prev.isSubscriber),
          }
        : prev
    )
    setAccessStatus(
      nextMode === 'staff'
        ? 'Gate: Staff Only'
        : nextMode === 'subscribers'
          ? 'Gate: Subs Only'
          : 'Gate: Public'
    )
    try {
      const res = await fetch('/api/admin/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ accessMode: nextMode }),
      })
      if (res.ok) {
        const data = (await res.json()) as {
          accessMode?: SiteAccessMode
          members?: StaffRoleMember[]
        }
        if (data.accessMode) setAccessMode(data.accessMode)
        if (Array.isArray(data.members)) setStaffMembers(data.members)
      }
    } catch {
      // Local dev fallback
    }
  }

  const handleAssignStaffRole = async (rawLogin: string, role: UserRole) => {
    const clean = rawLogin.trim().toLowerCase().replace(/^@/, '')
    if (!clean) {
      setAccessStatus('Enter a Twitch username')
      return
    }
    if (isHardcodedAdminLogin(clean) && role !== 'admin') {
      setAccessStatus(`${clean} is a permanent admin`)
      return
    }
    setAccessStatus('Saving role…')
    try {
      const res = await fetch('/api/admin/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ login: clean, role }),
      })
      if (res.ok) {
        const data = (await res.json()) as {
          members?: StaffRoleMember[]
        }
        if (Array.isArray(data.members)) {
          setStaffMembers(data.members)
        }
        if (role !== 'user') {
          setRoleTargetLogin('')
        }
        setAccessStatus(role === 'user' ? `Removed ${clean}` : `${clean} → ${role.toUpperCase()}`)
        return
      }
      const errData = (await res.json().catch(() => null)) as { error?: string } | null
      if (errData?.error) {
        setAccessStatus(errData.error)
        return
      }
    } catch {
      // Local fallback below
    }

    setStaffMembers((prev) => {
      const filtered = prev.filter((m) => m.login.toLowerCase() !== clean)
      if (role === 'user') return filtered
      return [...filtered, { twitchKey: `login:${clean}`, login: clean, role }]
    })
    if (role !== 'user') {
      setRoleTargetLogin('')
    }
    setAccessStatus(role === 'user' ? `Removed ${clean}` : `${clean} → ${role.toUpperCase()}`)
  }

  const handleSelectMapGlbFile = (file: File) => {
    revokeMapPreviewUrlRef.current?.()
    const blobUrl = URL.createObjectURL(file)
    revokeMapPreviewUrlRef.current = () => URL.revokeObjectURL(blobUrl)
    setPendingGlbFile(file)
    const cleanName = file.name.replace(/\.glb$/i, '') || 'Custom Map'
    const slugId =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom-map'
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      id: slugId,
      name: cleanName,
      mapUrl: blobUrl,
    }))
    setSceneAdminOpen(true)
    setSceneSaveStatus(`Loaded ${file.name}`)
  }

  const handleResetToDefaultMap = () => {
    revokeMapPreviewUrlRef.current?.()
    revokeMapPreviewUrlRef.current = null
    setPendingGlbFile(null)
    setPlacingCar(false)
    setMood('sunset')
    setMapMeta({ ...DEFAULT_STADIUM_META })
    setSceneSaveStatus('Restored default map')
  }

  const handleStageDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!isStaff) return
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault()
    }
  }

  const handleStageDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!isStaff) return
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    const lowName = file.name.toLowerCase()
    if (lowName.endsWith('.zip') || file.type === 'application/zip') {
      event.preventDefault()
      setDroppedZipFile(file)
      setUploaderOpen(true)
    } else if (isAdmin && lowName.endsWith('.glb')) {
      event.preventDefault()
      handleSelectMapGlbFile(file)
    }
  }

  const handlePlaceCar = React.useCallback((spawn: [number, number, number]) => {
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      carSpawn: spawn,
    }))
    setSceneSaveStatus(`Car @ ${spawn[0]}, ${spawn[1]}, ${spawn[2]}`)
  }, [])

  const handleCarYawChange = (nextYaw: number) => {
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      carYaw: nextYaw,
    }))
  }

  const handleCarPitchChange = (nextPitch: number) => {
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      carPitch: nextPitch,
    }))
  }

  const handleCarRollChange = (nextRoll: number) => {
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      carRoll: nextRoll,
    }))
  }

  const handleNudgeCarY = (deltaY: number) => {
    setMapMeta((prev) => {
      const base = prev ?? DEFAULT_STADIUM_META
      const cur = base.carSpawn ?? [0, 0, 0]
      const nextY = Math.round((cur[1] + deltaY) * 100) / 100
      return {
        ...base,
        carSpawn: [cur[0], nextY, cur[2]],
      }
    })
  }

  const handleResetCarSpawn = () => {
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      carSpawn: [0, 0, 0],
      carYaw: 0,
      carPitch: 0,
      carRoll: 0,
    }))
    setSceneSaveStatus('Car reset')
  }

  const handleMoodChange = (nextMood: StadiumMood) => {
    setMood(nextMood)
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      defaultMood: nextMood,
    }))
  }

  const handleBowlChange = (opt: BowlOption) => {
    const nextNoStadium = opt === 'hide'
    setMapMeta((prev) => ({
      ...(prev ?? DEFAULT_STADIUM_META),
      noStadium: nextNoStadium,
    }))
  }

  const handleSetDefaultCamera = () => {
    const captured = captureCameraRef.current?.()
    if (!captured) return
    setMapMeta((prev) => {
      const base = prev ?? DEFAULT_STADIUM_META
      return {
        ...base,
        cameraPresets: {
          ...(base.cameraPresets ?? {}),
          hero: captured,
        },
      }
    })
    setSceneSaveStatus('Default camera set')
  }

  const handleSaveSceneMeta = async () => {
    const currentMeta = mapMeta ?? DEFAULT_STADIUM_META
    const nextMeta: MapMetaConfig = {
      ...currentMeta,
      defaultMood: mood,
    }
    setMapMeta(nextMeta)
    setSceneSaveStatus('Saving...')

    let savedOk = false
    try {
      if (pendingGlbFile) {
        const formData = new FormData()
        formData.append('glb', pendingGlbFile)
        formData.append('meta', JSON.stringify(nextMeta))
        const apiRes = await fetch('/api/admin/map', {
          method: 'POST',
          credentials: 'same-origin',
          body: formData,
        })
        if (apiRes.ok) {
          const payload = (await apiRes.json()) as { map?: MapMetaConfig }
          if (payload?.map) {
            revokeMapPreviewUrlRef.current?.()
            revokeMapPreviewUrlRef.current = null
            setPendingGlbFile(null)
            setMapMeta(payload.map)
          }
          savedOk = true
        }
      } else {
        const apiRes = await fetch('/api/admin/map/meta', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ meta: nextMeta }),
        })
        if (apiRes.ok) savedOk = true
      }
    } catch {
      // Ignore when R2 is not bound locally
    }

    setSceneSaveStatus(savedOk ? 'Scene saved' : 'Applied locally')
  }

  const canDownloadNow = Boolean(
    effectiveSession?.authenticated &&
      isSiteUnlocked &&
      (activeSkinIsStandard
        ? isStaff || effectiveSession?.isSubscriber
        : isStaff || isConfigUnlocked || activeCredits > 0)
  )
  const isSubRequiredForStandard = Boolean(
    activeSkinIsStandard &&
      effectiveSession?.authenticated &&
      !isStaff &&
      !effectiveSession?.isSubscriber
  )
  const isOutOfCreditsAuthenticated = Boolean(
    !activeSkinIsStandard &&
      !activeSkin.isLocalPreview &&
      effectiveSession?.authenticated &&
      !isStaff &&
      !isConfigUnlocked &&
      activeCredits <= 0
  )

  const returnToPath =
    activeSkin.id === DEFAULT_SKIN_ID || activeSkin.isLocalPreview
      ? '/'
      : `/?skin=${encodeURIComponent(activeSkin.id)}`

  const carSpawn = mapMeta?.carSpawn ?? [0, 0, 0]
  const carYaw = mapMeta?.carYaw ?? 0
  const carPitch = mapMeta?.carPitch ?? 0
  const carRoll = mapMeta?.carRoll ?? 0
  const bowlValue: BowlOption = mapMeta?.noStadium ? 'hide' : 'show'

  return (
    <main
      className="studio-fullscreen-stage text-paddock-chalk"
      onDragOver={handleStageDragOver}
      onDrop={handleStageDrop}
    >
      {!sessionLoaded && !showDevTools ? (
        <div
          className="fixed inset-0 z-20 flex items-center justify-center bg-paddock-canvas p-md"
          role="status"
          aria-live="polite"
        >
          <span className="ds-title text-paddock-chalk">Loading...</span>
        </div>
      ) : !isSiteUnlocked ? (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-paddock-canvas p-md">
          <ChamferFrame
            size="lg"
            tone="amber"
            className="ds-modal"
            bodyClassName="flex flex-col gap-md p-md text-paddock-chalk"
          >
            <div className="flex items-center justify-between gap-sm">
              <div className="flex items-center gap-sm">
                <img
                  src="/Samifying.jpg"
                  alt="Samifying"
                  className="h-11 w-11 shrink-0 rounded-sm border border-shiba-amber/40 object-cover"
                />
                <h1 className="ds-title m-0 text-paddock-chalk">samify.ing</h1>
              </div>
              <SkewTag tone={accessMode === 'staff' ? 'amber' : 'twitch'}>
                {accessMode === 'staff' ? 'Staff Preview' : 'Subscribers Only'}
              </SkewTag>
            </div>

            <p className="ds-control m-0 font-normal text-paddock-chalk/90">
              {accessMode === 'staff' ? (
                effectiveSession?.authenticated ? (
                  'Your Twitch account does not have staff or artist access yet.'
                ) : (
                  'Sign in with an authorized staff or artist Twitch account.'
                )
              ) : effectiveSession?.authenticated ? (
                <>
                  An active Twitch subscription to{' '}
                  <strong className="font-semibold text-shiba-gold">Samifying</strong> is required
                  to enter the skin studio.
                </>
              ) : (
                <>
                  Trackmania car skin studio for{' '}
                  <strong className="font-semibold text-shiba-gold">Samifying</strong> Twitch
                  subscribers.
                </>
              )}
            </p>

            <AccountPill
              session={effectiveSession}
              onLogout={handleLogout}
              returnTo={returnToPath}
            />

            {effectiveSession?.authenticated && accessMode === 'subscribers' && (
              <ShutterButton
                href="https://www.twitch.tv/subs/samifying"
                external
                variant="twitch"
                size="lg"
                fullWidth
              >
                <span>Subscribe on Twitch</span>
                <ExternalLink size={14} />
              </ShutterButton>
            )}

            <p className="m-0 border-t border-white/10 pt-sm text-xs leading-snug text-paddock-ash">
              Unofficial community project — not affiliated with Ubisoft, Nadeo, or Twitch.
            </p>
          </ChamferFrame>
        </div>
      ) : (
        <>
          <StadiumViewport
            skin={garageSkin ?? activeSkin}
            config={garageSkin && garageEntry ? garageEntry.config : config}
            studioFrame={studioFrame}
            braking={braking}
            driving={driving && !garageOpen && !showcase}
            showcase={showcase}
            photoMode={photoMode}
            idleOrbit={idleOrbit && !garageOpen}
            cameraPreset={!garageOpen ? cameraView : (garageNeighbors?.length ?? 0) >= 2 ? 'lineup' : garageNeighbors?.length ? 'pair' : 'garage'}
            garageNeighbors={garageNeighbors}
            onGarageSelect={handleSelectGarage}
            garageSwitch={garageSwitch}
            mood={mood}
            qualityTier={qualityTier}
            mapMeta={mapMeta}
            placingCar={placingCar && !garageOpen && !photoMode}
            onPlaceCar={handlePlaceCar}
            resetCameraRef={resetCameraRef}
            captureCameraRef={captureCameraRef}
            captureScreenshotRef={captureScreenshotRef}
            prefetchSkinRef={prefetchSkinRef}
            onAutoDowngradeQuality={handleAutoDowngradeQuality}
            downloadingSkin={downloadingSkin}
            softwareRenderer={softwareWebGl}
            onSoftwareRendererDetected={handleSoftwareRendererDetected}
          />

          {photoFlash && <div className="photo-flash" aria-hidden="true" />}

          {downloadSuccess && !showcase && !photoMode && (
            <div role="status" aria-live="polite" className="ds-download-toast">
              <Check size={15} className="ds-check-pop text-telemetry-emerald" />
              <span>
                <strong className="text-paddock-chalk">{downloadSuccess.skinName}</strong> exported (.zip)
              </span>
            </div>
          )}

          {!garageOpen && !showcase && !photoMode && initialSoftwareWebGl && !hwAccelBannerDismissed && (
            <div
              role="alert"
              className="pointer-events-none fixed top-28 right-3 left-3 z-30 flex justify-center lg:top-20 lg:left-84"
            >
              <ChamferFrame
                size="sm"
                tone="amber"
                className="pointer-events-auto w-full max-w-[36rem]"
                bodyClassName="flex items-center gap-sm px-3 py-2 text-paddock-chalk"
              >
                <AlertTriangle size={15} className="shrink-0 text-shiba-amber" />
                <span className="ds-micro min-w-0 font-normal text-paddock-chalk/95">
                  <strong className="font-semibold text-shiba-gold">
                    Your browser is using software rendering.
                  </strong>{' '}
                  Check your browser’s hardware acceleration settings for smoother 3D.
                </span>
                <button
                  type="button"
                  onClick={() => setHwAccelBannerDismissed(true)}
                  aria-label="Dismiss graphics acceleration warning"
                  title="Dismiss"
                  className="inline-grid h-5 w-5 shrink-0 place-items-center rounded-xs text-paddock-sand hover:bg-carbon-elevated hover:text-paddock-chalk transition-colors"
                >
                  <X size={13} />
                </button>
              </ChamferFrame>
            </div>
          )}

          {garageOpen && (
            <Garage
              entries={garageEntries}
              index={garageIndex}
              direction={garageSwitch.dir}
              name={garageSkin?.name}
              local={localGarage}
              failed={garageFailed}
              progress={downloadStep}
              downloaded={Boolean(garageHash && downloadSuccess?.hash === garageHash)}
              error={downloadError?.hash === garageHash ? downloadError?.message : undefined}
              onRetry={() => setGarageFailed(false)}
              onBack={() => setGarageOpen(false)}
              onSelect={handleSelectGarage}
              onEdit={() => {
                if (!garageSkin || !garageEntry || !garageHash) return
                selectSkin(garageSkin.id)
                setConfig(garageEntry.config)
                setUnlockedHashes(prev => new Set(prev).add(garageHash))
                setGarageOpen(false)
              }}
              onDownload={() => {
                if (garageSkin && garageEntry) void handleDownloadSkin(garageSkin, garageEntry.config)
              }}
            >
              <MoodIsland mood={mood} onChange={setMood} />
            </Garage>
          )}

          <div
            className="samify-island stop-showcase"
            data-open={showcase}
            aria-hidden={!showcase}
            inert={!showcase}
          >
            <button
              type="button"
              className="samify-island-body ds-control stop-showcase-btn"
              onClick={stopShowcase}
              aria-label="Stop showcase"
            >
              <Square size={13} fill="currentColor" /> Stop
            </button>
          </div>

          <div
            className="samify-island photo-hud"
            data-open={photoMode && !garageOpen && !showcase}
            aria-hidden={!(photoMode && !garageOpen && !showcase)}
            inert={!(photoMode && !garageOpen && !showcase)}
            role="toolbar"
            aria-label="Photo mode controls"
          >
            <div className="samify-island-body">
              <button
                type="button"
                className="island-pill-btn island-morph"
                aria-label="Camera views"
                data-tip="Views"
                data-tip-pos="top"
                popoverTarget="photo-camera-views"
                onClick={e => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const menu = photoViewsRef.current
                  if (!menu) return
                  const idealLeft = rect.left + rect.width / 2 - 128
                  menu.style.left = `${Math.max(8, Math.min(idealLeft, window.innerWidth - 264))}px`
                  menu.style.bottom = `${window.innerHeight - rect.top + 14}px`
                }}
              >
                <span className="island-pill-icon"><Camera size={16} /></span>
                <span className="island-pill-label-wrap">
                  <span className="island-pill-label">Views</span>
                </span>
              </button>
              <div ref={photoViewsRef} id="photo-camera-views" popover="auto" className="studio-popover">
                <div className="grid grid-cols-2 gap-xs">
                  {CAMERA_VIEW_OPTIONS.map(([key, label]) => (
                    <button
                      type="button"
                      className="ds-control island-popover-option"
                      key={key}
                      onClick={() => { photoViewsRef.current?.hidePopover(); selectCamera(key) }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className={`island-pill-btn island-cta ${photoSaved ? 'ds-download-success' : ''}`}
                onClick={() => void handleCapturePhoto()}
              >
                <span className="island-pill-icon">
                  {photoSaved ? <Check size={15} className="ds-check-pop" /> : <Aperture size={15} />}
                </span>
                <span className="island-pill-label-always">{photoSaved ? 'Saved!' : 'Screenshot'}</span>
              </button>
              <button
                type="button"
                className="island-pill-btn island-morph"
                aria-label="Exit photo mode"
                data-tip="Exit (Esc)"
                data-tip-pos="top"
                onClick={exitPhotoMode}
              >
                <span className="island-pill-icon"><X size={16} /></span>
                <span className="island-pill-label-wrap">
                  <span className="island-pill-label">Exit</span>
                </span>
              </button>
            </div>
          </div>

          <div
            data-hidden={garageOpen || showcase || photoMode}
            aria-hidden={garageOpen || showcase || photoMode}
            inert={garageOpen || showcase || photoMode}
            className="studio-layout"
          >
            <div className="samify-island studio-profile">
              <div className="samify-island-body">
                {effectiveSession?.authenticated && (
                  <button
                    type="button"
                    className="island-pill-btn island-morph"
                    aria-label="My Garage"
                    data-tip="My Garage"
                    data-tip-pos="bottom"
                    disabled={downloadingSkin}
                    onClick={openGarage}
                  >
                    <span className="island-pill-icon"><Warehouse size={16} /></span>
                    <span className="island-pill-label-wrap">
                      <span className="island-pill-label">Garage</span>
                    </span>
                  </button>
                )}
                <AccountPill session={effectiveSession} onLogout={handleLogout} returnTo={returnToPath} className="studio-account" />
                <button
                  type="button"
                  className="island-pill-btn island-morph island-settings-btn"
                  popoverTarget="studio-settings"
                  aria-label="Settings"
                  data-tip="Settings"
                  data-tip-pos="bottom"
                >
                  <span className="island-pill-icon"><SlidersHorizontal size={16} /></span>
                  <span className="island-pill-label-wrap">
                    <span className="island-pill-label">Settings</span>
                  </span>
                </button>
              </div>
            </div>
            <MoodIsland mood={mood} onChange={setMood} className="studio-mood" />
            <div ref={studioFrame} className="studio-frame" />
            <PreviewControls
              onView={selectCamera}
              onShowcase={() => {
                setBraking(false)
                setDriving(false)
                setPhotoMode(false)
                setShowcase(true)
              }}
              driving={driving}
              onToggleDriving={() => setDriving(v => !v)}
              braking={braking}
              onBrake={setBraking}
              onPhotoMode={() => {
                setShowcase(false)
                setPhotoMode(true)
              }}
              disabled={downloadingSkin || placingCar}
            />

          <div className="studio-editor" data-open={panelOpen}>
            <div className="studio-editor-reopen" aria-hidden={panelOpen} inert={panelOpen}>
              <ChamferFrame size="sm" tone="amber">
                <button
                  type="button"
                  onClick={() => setPanelOpen(true)}
                  aria-label="Open studio controls"
                  title="Show panel"
                  className="studio-controls-island ds-label inline-flex h-10 items-center gap-xs pr-3 pl-1.5 text-paddock-chalk hover:text-white transition-colors"
                >
                  <span className="island-controls-dot" aria-hidden="true">
                    <ChevronRight size={15} />
                  </span>
                  <span>Controls</span>
                </button>
              </ChamferFrame>
            </div>
            <div className="studio-editor-drawer" aria-hidden={!panelOpen} inert={!panelOpen}>
              <ChamferFrame
                as="aside"
                size="md"
                tone="amber"
                aria-label="Studio controls"
                className="ds-drawer"
                bodyClassName="ds-drawer-body flex flex-col gap-md overflow-y-auto p-md"
              >
                {/* 0. Top-Left Collapse Button & Catalog Tier Switcher (Premium Custom vs Standard) */}
                <div className="flex items-center gap-xs">
                  <button
                    type="button"
                    onClick={() => setPanelOpen(false)}
                    aria-label="Collapse controls"
                    title="Hide panel"
                    className="ds-icon-button"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {standardFamilies.length > 0 ? (
                    <SegmentedControl
                      options={STUDIO_TIER_OPTIONS}
                      value={studioTier}
                      onChange={handleSwitchTier}
                      ariaLabel="Skin catalog tier"
                      tone="amber"
                      className="min-w-0 flex-1"
                    />
                  ) : (
                    <span className="ds-title px-xs text-paddock-chalk">Skin Studio</span>
                  )}
                </div>

                <div
                  key={studioTier}
                  data-dir={studioTier === 'standard' ? 'right' : 'left'}
                  className="ds-tier-pane flex flex-col gap-md"
                >
                {studioTier === 'custom' || !activeStandardFamily ? (
                  <>
                    {/* 1. Custom skin and paint reset */}
                    <div className="flex items-center gap-xs">
                      {customCatalog.length > 1 ? (
                        <label className="ds-input-well relative min-w-0 flex-1 cursor-pointer justify-between gap-xs">
                          <AutoFitSkinTitle
                            text={activeSkin.name}
                            className="ds-title text-paddock-chalk"
                          />
                          <span className="ds-micro shrink-0 text-paddock-ash">
                            by {activeSkin.artist}
                          </span>
                          <select
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            value={activeSkin.id}
                            onChange={(e) => selectSkin(e.target.value)}
                            aria-label="Select skin"
                          >
                            {customCatalog.map((item) => (
                              <option
                                key={item.id}
                                value={item.id}
                                className="bg-carbon-chamber font-sans not-italic text-paddock-chalk"
                              >
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <div className="ds-input-well min-w-0 flex-1 justify-between gap-xs">
                          <AutoFitSkinTitle
                            text={activeSkin.name}
                            className="ds-title text-paddock-chalk"
                          />
                          <span className="ds-micro shrink-0 text-paddock-ash">
                            by {activeSkin.artist}
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={resetAll}
                        aria-label="Reset skin settings"
                        title="Reset paint"
                        className="ds-icon-button"
                      >
                        <RotateCcw key={resetTick} size={15} className={resetTick > 0 ? 'ds-reset-spin' : undefined} />
                      </button>
                    </div>

                    {/* 2. Core Paint Studio Controls */}
                    <div className="flex flex-col gap-sm">
                      <SegmentedControl
                        options={[
                          {
                            value: 'gradient',
                            label: 'Gradient',
                            icon: (
                              <span
                                aria-hidden="true"
                                className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/35"
                                style={{
                                  background: `linear-gradient(135deg, ${config.colors[0]} 0%, ${config.colors[1]} 100%)`,
                                }}
                              />
                            ),
                            activeClassName:
                              'text-paddock-chalk border border-white/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]',
                            activeStyle: {
                              background: `linear-gradient(110deg, ${config.colors[0]}2E 0%, ${config.colors[1]}2E 100%)`,
                            },
                          },
                          {
                            value: 'solid',
                            label: 'Solid',
                            icon: (
                              <span
                                aria-hidden="true"
                                className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/35"
                                style={{ backgroundColor: config.colors[0] }}
                              />
                            ),
                            activeClassName:
                              'bg-carbon-elevated text-paddock-chalk border border-white/28 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]',
                          },
                        ]}
                        value={config.mode}
                        onChange={setMode}
                        ariaLabel="Color mode"
                        tone="studio"
                      />

                      <div className="flex items-center gap-xs">
                        <ColorWell
                          value={config.colors[0]}
                          onChange={(hex) => updateColor(0, hex)}
                          ariaLabel="Primary color"
                        />
                        {config.mode === 'gradient' && (
                          <>
                            <button
                              type="button"
                              onClick={swapColors}
                              aria-label="Swap colors"
                              title="Swap colors"
                              className="ds-icon-button"
                            >
                              <ArrowLeftRight key={swapTick} size={14} className={swapTick > 0 ? 'ds-swap-flip' : undefined} />
                            </button>
                            <ColorWell
                              value={config.colors[1]}
                              onChange={(hex) => updateColor(1, hex)}
                              ariaLabel="Secondary color"
                            />
                          </>
                        )}
                        <button
                          type="button"
                          onClick={randomizeColors}
                          aria-label="Randomize colors"
                          title="Randomize colors"
                          className="ds-icon-button"
                        >
                          <Dices key={diceTick} size={15} className={diceTick > 0 ? 'ds-dice-spin' : undefined} />
                        </button>
                      </div>

                      {config.mode === 'gradient' && (
                        <TelemetrySlider
                          id="studio-angle"
                          label="Angle"
                          valueDisplay={`${Math.min(180, Math.max(0, config.angle))}°`}
                          min={0}
                          max={180}
                          value={Math.min(180, Math.max(0, config.angle))}
                          onChange={handleAngleChange}
                        />
                      )}
                      {config.mode === 'gradient' && (
                        <TelemetrySlider
                          id="studio-position"
                          label="Position"
                          valueDisplay={`${(config.gradientOffset ?? 0) > 0 ? '+' : ''}${config.gradientOffset ?? 0}%`}
                          min={-50}
                          max={50}
                          value={config.gradientOffset ?? 0}
                          onChange={gradientOffset => setConfig(prev => ({ ...prev, gradientOffset }))}
                        />
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    {/* 1. Standard skin */}
                    <div className="flex items-center gap-xs">
                      <div className="ds-input-well min-w-0 flex-1 justify-between gap-xs">
                        <AutoFitSkinTitle
                          text={activeStandardFamily.name}
                          className="ds-title text-paddock-chalk"
                        />
                      </div>

                    </div>

                    {/* 2. Standard Chassis Toggle & Visual Showcase Grid */}
                    <div className="flex flex-col gap-sm">
                      <SegmentedControl
                        options={STANDARD_VARIANT_OPTIONS}
                        value={standardVariant}
                        onChange={handleSelectStandardVariant}
                        ariaLabel="Chassis variant"
                        tone="studio"
                      />

                      <div
                        key={standardVariant}
                        className="ds-variant-grid grid grid-cols-2 gap-xs"
                        role="radiogroup"
                        aria-label="Standard skin colorway"
                      >
                        {standardFamilies.map((fam) => {
                          const isSelected = fam.id === standardFamilyId
                          const thumbUrl =
                            standardVariant === 'black'
                              ? fam.blackPreviewUrl
                              : fam.whitePreviewUrl
                          const barGradient = fam.extraColor
                            ? `linear-gradient(90deg, ${fam.colors[0]} 0%, ${fam.colors[1]} 50%, ${fam.extraColor} 100%)`
                            : `linear-gradient(90deg, ${fam.colors[0]} 0%, ${fam.colors[1]} 100%)`
                          return (
                            <button
                              key={fam.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onPointerEnter={() => {
                                const targetSkinId = resolveStandardFamilySkinId(
                                  fam,
                                  standardVariant
                                )
                                const targetManifest = catalog.find((s) => s.id === targetSkinId)
                                if (targetManifest) {
                                  if (targetManifest.hasLowResTextures) {
                                    prefetchSkinRef.current?.(targetManifest, 'lite')
                                  }
                                  prefetchSkinRef.current?.(targetManifest, qualityTier)
                                }
                              }}
                              onClick={() => handleSelectStandardFamily(fam.id)}
                              className={`ds-std-card group relative flex flex-col overflow-hidden text-left ${
                                isSelected ? 'ds-std-card-active' : ''
                              }`}
                            >
                              <div className="relative flex h-12 w-full items-center justify-center px-1.5 pt-1">
                                <img
                                  src={thumbUrl}
                                  alt={
                                    fam.singleSkinId
                                      ? fam.name
                                      : `${fam.name} (${standardVariant})`
                                  }
                                  loading="lazy"
                                  className="h-11 w-full object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.82)] transition-transform duration-150 group-hover:scale-[1.05]"
                                />
                              </div>
                              <div className="flex items-center justify-center px-2 pt-0.5 pb-1">
                                <AutoFitSkinTitle
                                  text={fam.name}
                                  centered
                                  className={`ds-micro ${
                                    isSelected ? 'text-shiba-gold' : 'text-paddock-chalk'
                                  }`}
                                />
                              </div>
                              <span
                                className="h-[3px] w-full shrink-0"
                                style={{ background: barGradient }}
                              />
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </>
                )}
                </div>

                {showDriverName && (
                  <label className="flex flex-col gap-xs border-t border-white/10 pt-sm">
                    <span className="ds-label flex justify-between text-paddock-sand">
                      Nameplate <span>{driverName.length}/{NAME_LIMIT}</span>
                    </span>
                    <input
                      className="ds-input-well ds-control w-full bg-transparent text-paddock-chalk placeholder:text-paddock-ash focus:outline-none"
                      placeholder="SAMIFYING"
                      maxLength={NAME_LIMIT}
                      value={driverName}
                      disabled={downloadingSkin}
                      spellCheck={false}
                      autoComplete="off"
                      aria-invalid={!!driverNameError}
                      onChange={event => {
                        const driverName = event.target.value.replace(/[a-z]/g, c => c.toUpperCase())
                        setConfig(prev => ({ ...prev, driverName }))
                      }}
                    />
                    {driverNameError && <span role="alert" className="text-xs text-red-300">{driverNameError}</span>}
                  </label>
                )}

                {activeSkin.id === 'ltw-topo' && (
                  <fieldset disabled={downloadingSkin} aria-labelledby="studio-glow" className="flex items-center justify-between gap-xs">
                    <span id="studio-glow" className="ds-label text-paddock-sand">Always glow</span>
                    {([['nameplateAlwaysOn', 'Name'], ['patternAlwaysOn', 'Lines']] as const).map(([field, label]) => (
                      <label key={field} className="ds-control inline-flex cursor-pointer items-center gap-xs py-xs text-paddock-chalk"
                        title={field === 'nameplateAlwaysOn' ? 'Keep your custom name lit without braking' : 'Keep pattern lines lit without braking'}>
                        <input type="checkbox" className="size-4 cursor-pointer accent-shiba-gold"
                          checked={!!config[field]} onChange={event => {
                            const checked = event.currentTarget.checked
                            setConfig(prev => ({ ...prev, [field]: checked }))
                          }} />
                        {label}
                      </label>
                    ))}
                  </fieldset>
                )}

                {/* 4a. Artist Tools: Preview Custom Skin .ZIP */}
                {isArtist && !isAdmin && (
                  <div className="flex flex-col gap-sm border-t border-white/10 pt-sm">
                    <ShutterButton
                      variant="secondary"
                      size="sm"
                      fullWidth
                      onClick={() => {
                        setDroppedZipFile(null)
                        setUploaderOpen(true)
                      }}
                    >
                      <Upload size={13} />
                      <span>Test Skin .ZIP</span>
                    </ShutterButton>
                  </div>
                )}

                {/* 4b. Admin-Only Tools (Samifying & Bompi): Skins, Scene, Credits & Access */}
                {isAdmin && (
                  <details open={sceneAdminOpen || creditsAdminOpen || accessAdminOpen} className="studio-admin">
                    <summary className="ds-label cursor-pointer text-paddock-sand">Admin tools</summary>
                    <div className="mt-sm grid grid-cols-2 gap-xs">
                      <ShutterButton
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setDroppedZipFile(null)
                          setUploaderOpen(true)
                        }}
                      >
                        <Upload size={13} />
                        <span>Skins</span>
                      </ShutterButton>

                      <ShutterButton
                        variant="secondary"
                        size="sm"
                        aria-pressed={sceneAdminOpen}
                        onClick={() => {
                          setSceneAdminOpen((v) => {
                            if (v) setPlacingCar(false)
                            return !v
                          })
                          setCreditsAdminOpen(false)
                          setAccessAdminOpen(false)
                        }}
                      >
                        <Crosshair size={13} className={sceneAdminOpen || placingCar ? 'text-shiba-gold' : ''} />
                        <span className={sceneAdminOpen || placingCar ? 'text-shiba-gold' : ''}>Scene</span>
                      </ShutterButton>

                      <ShutterButton
                        variant="secondary"
                        size="sm"
                        aria-pressed={creditsAdminOpen}
                        onClick={() => {
                          setCreditsAdminOpen((v) => !v)
                          setSceneAdminOpen(false)
                          setAccessAdminOpen(false)
                          setPlacingCar(false)
                        }}
                      >
                        <Coins size={13} className={creditsAdminOpen ? 'text-shiba-gold' : ''} />
                        <span className={creditsAdminOpen ? 'text-shiba-gold' : ''}>Credits</span>
                      </ShutterButton>

                      <ShutterButton
                        variant="secondary"
                        size="sm"
                        aria-pressed={accessAdminOpen}
                        onClick={() => {
                          setAccessAdminOpen((v) => !v)
                          setSceneAdminOpen(false)
                          setCreditsAdminOpen(false)
                          setPlacingCar(false)
                        }}
                      >
                        <Shield size={13} className={accessAdminOpen ? 'text-shiba-gold' : ''} />
                        <span className={accessAdminOpen ? 'text-shiba-gold' : ''}>Access</span>
                      </ShutterButton>
                    </div>

                    {accessAdminOpen && (
                      <div className="flex flex-col gap-xs rounded-md border border-shiba-amber/30 bg-carbon-well p-sm">
                        <div className="flex items-center justify-between gap-xs">
                          <span className="ds-micro text-paddock-sand">Site Visibility</span>
                          <SkewTag
                            tone={
                              accessMode === 'public'
                                ? 'success'
                                : accessMode === 'subscribers'
                                  ? 'twitch'
                                  : 'amber'
                            }
                          >
                            {accessMode === 'public'
                              ? 'Public'
                              : accessMode === 'subscribers'
                                ? 'Subs Only'
                                : 'Staff Only'}
                          </SkewTag>
                        </div>

                        <SegmentedControl
                          options={ACCESS_MODE_OPTIONS}
                          value={accessMode}
                          onChange={(m) => void handleUpdateAccessMode(m)}
                          ariaLabel="Site access mode"
                          accentActive
                        />

                        <label className="ds-input-well mt-xs">
                          <input
                            type="text"
                            aria-label="Twitch username for role"
                            className="ds-control w-full bg-transparent text-paddock-chalk placeholder:text-paddock-ash focus:outline-none"
                            value={roleTargetLogin}
                            onChange={(e) => setRoleTargetLogin(e.target.value)}
                            placeholder="Twitch username"
                          />
                        </label>

                        <div className="grid grid-cols-2 gap-xs">
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAssignStaffRole(roleTargetLogin, 'artist')}
                          >
                            <span>+ Artist</span>
                          </ShutterButton>
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAssignStaffRole(roleTargetLogin, 'admin')}
                          >
                            <span>+ Admin</span>
                          </ShutterButton>
                        </div>

                        {accessStatus && (
                          <div className="ds-telemetry text-center text-shiba-gold">
                            {accessStatus}
                          </div>
                        )}

                        <div className="mt-xs flex flex-col gap-xs border-t border-white/10 pt-xs">
                          {staffMembers.map((member) => (
                            <div
                              key={member.twitchKey}
                              className="flex items-center justify-between gap-xs rounded-xs bg-carbon-chamber px-2 py-1"
                            >
                              <span className="ds-telemetry truncate text-paddock-chalk">
                                {member.login}
                              </span>
                              <div className="flex shrink-0 items-center gap-xs">
                                <SkewTag tone={member.role === 'admin' ? 'amber' : 'carbon'}>
                                  {member.role}
                                </SkewTag>
                                {!member.hardcoded && (
                                  <button
                                    type="button"
                                    onClick={() => void handleAssignStaffRole(member.login, 'user')}
                                    aria-label={`Remove ${member.login}`}
                                    title={`Remove ${member.login}`}
                                    className="inline-grid h-5 w-5 place-items-center rounded-xs text-paddock-ash hover:bg-carbon-elevated hover:text-telemetry-rose transition-colors"
                                  >
                                    <X size={12} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {creditsAdminOpen && (
                      <div className="flex flex-col gap-xs rounded-md border border-shiba-amber/30 bg-carbon-well p-sm">
                        <div className="flex items-center justify-between gap-xs">
                          <span className="ds-micro text-paddock-sand">Auto Sub Sync</span>
                          <SkewTag tone={broadcasterSync?.connected ? 'success' : 'amber'}>
                            {broadcasterSync?.connected
                              ? broadcasterSync.activeSubCount !== null
                                ? `${broadcasterSync.activeSubCount} Subs`
                                : 'Linked'
                              : 'Not Linked'}
                          </SkewTag>
                        </div>

                        <div className="grid grid-cols-2 gap-xs pb-xs border-b border-white/10">
                          <ShutterButton
                            href="/api/auth/twitch/login?broadcaster=1&returnTo=%2F"
                            variant="secondary"
                            size="sm"
                            title="Authorize Samifying broadcaster subscription list for daily 30-day cycle sync"
                          >
                            <span>{broadcasterSync?.connected ? 'Re-link Sami' : 'Link Sami'}</span>
                          </ShutterButton>
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            disabled={!broadcasterSync?.connected || syncingSubs}
                            onClick={() => void handleTriggerBroadcasterSync()}
                          >
                            <RefreshCw size={12} className={syncingSubs ? 'animate-spin' : ''} />
                            <span>{syncingSubs ? 'Syncing…' : 'Sync Subs'}</span>
                          </ShutterButton>
                        </div>

                        <label className="ds-input-well">
                          <input
                            type="text"
                            aria-label="Twitch username"
                            className="ds-control w-full bg-transparent text-paddock-chalk placeholder:text-paddock-ash focus:outline-none"
                            value={creditTargetLogin}
                            onChange={(e) => setCreditTargetLogin(e.target.value)}
                            placeholder="Twitch username"
                          />
                        </label>

                        <div className="grid grid-cols-3 gap-xs">
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAdminAdjustCredits(-1)}
                          >
                            <span>-1 CR</span>
                          </ShutterButton>
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAdminAdjustCredits(1)}
                          >
                            <span>+1 CR</span>
                          </ShutterButton>
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAdminAdjustCredits(5)}
                          >
                            <span>+5 CR</span>
                          </ShutterButton>
                        </div>

                        {creditGrantStatus && (
                          <div className="ds-telemetry text-center text-shiba-gold">
                            {creditGrantStatus}
                          </div>
                        )}
                      </div>
                    )}

                    {sceneAdminOpen && (
                      <div className="flex flex-col gap-sm rounded-md border border-shiba-amber/30 bg-carbon-well p-sm">
                        {/* Map GLB Upload & Default Map Reset */}
                        <input
                          ref={mapGlbInputRef}
                          type="file"
                          accept=".glb"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (file) {
                              handleSelectMapGlbFile(file)
                            }
                          }}
                        />

                        <div className="grid grid-cols-2 gap-xs">
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => mapGlbInputRef.current?.click()}
                          >
                            <Upload size={13} />
                            <span>Upload .GLB</span>
                          </ShutterButton>

                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={handleResetToDefaultMap}
                            title="Restore built-in Stadium Showcase map"
                          >
                            <RotateCcw size={13} />
                            <span>Default Map</span>
                          </ShutterButton>
                        </div>

                        {/* Mood & Stadium Bowl */}
                        <SegmentedControl
                          options={MOOD_OPTIONS}
                          value={mood}
                          onChange={handleMoodChange}
                          ariaLabel="Scene mood"
                          accentActive
                        />

                        <SegmentedControl
                          options={BOWL_OPTIONS}
                          value={bowlValue}
                          onChange={handleBowlChange}
                          ariaLabel="Outer stadium bowl"
                          accentActive
                        />

                        {/* Interactive Car Placement */}
                        <ShutterButton
                          variant={placingCar ? 'primary' : 'secondary'}
                          size="sm"
                          fullWidth
                          aria-pressed={placingCar}
                          onClick={() => setPlacingCar((v) => !v)}
                        >
                          <Crosshair size={13} />
                          <span>{placingCar ? 'Click Map Surface...' : 'Place Car on Map'}</span>
                        </ShutterButton>

                        <div className="flex items-center justify-between gap-xs">
                          <span className="ds-telemetry truncate text-paddock-sand">
                            {carSpawn[0]}, {carSpawn[1]}, {carSpawn[2]}
                          </span>
                          <div className="flex items-center gap-xs">
                            <button
                              type="button"
                              onClick={() => handleNudgeCarY(-0.1)}
                              title="Lower car by 0.1m"
                              className="ds-chip-capability ds-telemetry"
                            >
                              -Y
                            </button>
                            <button
                              type="button"
                              onClick={() => handleNudgeCarY(0.1)}
                              title="Raise car by 0.1m"
                              className="ds-chip-capability ds-telemetry"
                            >
                              +Y
                            </button>
                            <button
                              type="button"
                              onClick={handleResetCarSpawn}
                              title="Reset car position and rotation"
                              className="ds-chip-capability ds-telemetry"
                            >
                              0,0
                            </button>
                          </div>
                        </div>

                        {/* Car Yaw / Pitch / Roll */}
                        <TelemetrySlider
                          id="admin-car-yaw"
                          label="Yaw"
                          valueDisplay={`${carYaw}°`}
                          min={0}
                          max={360}
                          value={carYaw}
                          onChange={handleCarYawChange}
                        />

                        <TelemetrySlider
                          id="admin-car-pitch"
                          label="Pitch"
                          valueDisplay={`${carPitch}°`}
                          min={-45}
                          max={45}
                          value={carPitch}
                          onChange={handleCarPitchChange}
                        />

                        <TelemetrySlider
                          id="admin-car-roll"
                          label="Roll"
                          valueDisplay={`${carRoll}°`}
                          min={-45}
                          max={45}
                          value={carRoll}
                          onChange={handleCarRollChange}
                        />

                        {/* Default Camera & Save Scene */}
                        <div className="grid grid-cols-2 gap-xs">
                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={handleSetDefaultCamera}
                            title="Save current 3D camera angle as the default view"
                          >
                            <Camera size={13} />
                            <span>Set Camera</span>
                          </ShutterButton>

                          <ShutterButton
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleSaveSceneMeta()}
                          >
                            <Save size={13} className="text-shiba-gold" />
                            <span>Save Scene</span>
                          </ShutterButton>
                        </div>

                        {sceneSaveStatus && (
                          <div className="ds-telemetry text-center text-shiba-gold">
                            {sceneSaveStatus}
                          </div>
                        )}
                      </div>
                    )}
                  </details>
                )}

                {/* Credit-gated download */}
                <div className="flex flex-col gap-sm border-t border-white/10 pt-sm">

                  {downloadError?.hash === configHash && (
                    <p role="alert" className="ds-control m-0 text-red-300">{downloadError.message}</p>
                  )}

                  {isSubRequiredForStandard ? (
                    <ShutterButton
                      href="https://www.twitch.tv/subs/samifying"
                      external
                      variant="twitch"
                      size="lg"
                      fullWidth
                    >
                      <span>Subscribe to Unlock</span>
                      <ExternalLink size={14} />
                    </ShutterButton>
                  ) : isOutOfCreditsAuthenticated ? (
                    effectiveSession?.isSubscriber ? (
                      <ShutterButton
                        variant="primary"
                        size="lg"
                        fullWidth
                        disabled
                        title="You have used all your download credits."
                      >
                        <LockKeyhole size={15} />
                        <span>0 Credits Left</span>
                      </ShutterButton>
                    ) : (
                      <ShutterButton
                        href="https://www.twitch.tv/subs/samifying"
                        external
                        variant="twitch"
                        size="lg"
                        fullWidth
                      >
                        <span>Subscribe for Credits</span>
                        <ExternalLink size={14} />
                      </ShutterButton>
                    )
                  ) : (
                    <ShutterButton
                      variant="primary"
                      size="lg"
                      fullWidth
                      className={downloadSuccess?.hash === configHash ? 'ds-download-success' : undefined}
                      disabled={!canDownloadNow || downloadingSkin || !!driverNameError}
                      onClick={() => {
                        if (requiresCreditSpend) {
                          setConfirmDownloadOpen(true)
                        } else {
                          void handleDownloadSkin()
                        }
                      }}
                      title={exportStatus?.reason}
                    >
                      {downloadSuccess?.hash === configHash ? (
                        <Check size={16} className="ds-check-pop" />
                      ) : canDownloadNow ? (
                        !activeSkinIsStandard && isConfigUnlocked && !isStaff ? (
                          <Check size={16} />
                        ) : (
                          <Download size={16} />
                        )
                      ) : (
                        <LockKeyhole size={15} />
                      )}
                      <span>
                        {downloadingSkin
                          ? (downloadStep ?? 'Building Skin…')
                          : downloadSuccess?.hash === configHash
                            ? 'Skin Saved!'
                            : downloadError?.hash === configHash
                              ? 'Try Again'
                              : !activeSkinIsStandard && isConfigUnlocked && !isStaff
                                ? 'Download Again'
                                : 'Download Skin'}
                      </span>
                    </ShutterButton>
                  )}
                </div>
              </ChamferFrame>
            </div>
          </div>
          </div>
        </>
      )}

      {!isSiteUnlocked && showDevTools && (
        <button className="ds-icon-button fixed right-3 top-3 z-30" popoverTarget="studio-settings" aria-label="Settings">
          <SlidersHorizontal size={17} />
        </button>
      )}
      <div id="studio-settings" className="studio-popover" popover="auto" ref={settings}>
        <div className="flex flex-col gap-sm">
          <div className="flex items-center justify-between gap-md">
            <span className="ds-label text-paddock-sand">Quality</span>
            <SegmentedControl options={QUALITY_OPTIONS} value={qualityTier} onChange={setQualityTier}
              ariaLabel="Graphics quality" tone="utility" className="w-36" />
          </div>
          <div className="flex items-center justify-between gap-md">
            <span className="ds-label text-paddock-sand">Idle Orbit</span>
            <SegmentedControl options={IDLE_ORBIT_OPTIONS} value={idleOrbit ? 'on' : 'off'} onChange={handleSetIdleOrbit}
              ariaLabel="Slow camera rotation when idle" tone="utility" className="w-36" />
          </div>
        </div>
        {showDevTools && (
          <div className="my-sm">
          <ChamferFrame
            size="sm"
            tone="hud"
            dock="tr"
            aria-label="Developer view and Twitch subscription mock"
            className="ds-drawer"
            bodyClassName="flex flex-col gap-xs p-sm"
          >
            <div className="flex items-center gap-sm">
              <span className="ds-telemetry w-13 shrink-0 uppercase text-shiba-amber">
                Role
              </span>
              <SegmentedControl
                options={DEV_VIEW_OPTIONS}
                value={devViewMode}
                onChange={(nextMode) => {
                  setDevViewMode(nextMode)
                  if (nextMode !== 'admin') {
                    setPlacingCar(false)
                    setSceneAdminOpen(false)
                    setCreditsAdminOpen(false)
                    setAccessAdminOpen(false)
                  }
                  if (nextMode === 'user') {
                    setUploaderOpen(false)
                  }
                }}
                ariaLabel="Toggle Admin, Artist, or User view"
                accentActive
                className="flex-1"
              />
            </div>

            <div className="flex items-center gap-sm">
              <span className="ds-telemetry w-13 shrink-0 uppercase text-paddock-sand">
                Gate
              </span>
              <SegmentedControl
                options={ACCESS_MODE_OPTIONS}
                value={accessMode}
                onChange={(m) => void handleUpdateAccessMode(m)}
                ariaLabel="Site gate mode"
                accentActive
                className="flex-1"
              />
            </div>

            <div className="flex items-center gap-sm">
              <span className="ds-telemetry w-13 shrink-0 uppercase text-paddock-sand">
                Twitch
              </span>
              <SegmentedControl
                options={DEV_SUB_OPTIONS}
                value={devSubMock}
                onChange={(nextSub) => {
                  setDevSubMock(nextSub)
                  if (nextSub === 'sub' && devCredits === 0) {
                    setDevCredits(1)
                  } else if (nextSub === 'non-sub') {
                    setDevCredits(0)
                  }
                }}
                ariaLabel="Mock Twitch subscription status"
                accentActive
                className="flex-1"
              />
            </div>

            {devSubMock !== 'guest' && (
              <div className="flex items-center justify-between gap-sm">
                <span className="ds-telemetry w-13 shrink-0 uppercase text-paddock-sand">
                  Credits
                </span>
                <div className="flex flex-1 items-center justify-between gap-xs">
                  <span className="ds-telemetry inline-flex items-center gap-1 text-shiba-gold">
                    {devViewMode !== 'user' ? (
                      <>
                        <span className="font-sans text-xl font-bold leading-none">∞</span>
                        <span>CR</span>
                      </>
                    ) : (
                      `${devCredits} CR`
                    )}
                  </span>
                  <div className="flex items-center gap-xs">
                    <button
                      type="button"
                      onClick={() => setDevCredits(0)}
                      className="ds-chip-capability ds-telemetry"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => setDevCredits((c) => c + 1)}
                      className="ds-chip-capability ds-telemetry"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => { setUnlockedHashes(new Set()); setLocalEntries([]) }}
                      title="Reset unlocked skins in this session"
                      className="ds-chip-capability ds-telemetry"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => { settings.current?.hidePopover(); setWelcomeOpen(true) }}
                      title="Open welcome info popup"
                      className="ds-chip-capability ds-telemetry"
                    >
                      Info
                    </button>
                  </div>
                </div>
              </div>
            )}
          </ChamferFrame>
          </div>
        )}
        <button type="button" className="ds-control mt-sm text-paddock-sand hover:text-white"
          onClick={() => { settings.current?.hidePopover(); setLegalOpen(true) }}>
          Legal &amp; Privacy
        </button>
      </div>
      {!isSiteUnlocked && (
        <button className="ds-micro fixed bottom-2 right-3 z-30" onClick={() => setLegalOpen(true)}>Legal &amp; Privacy</button>
      )}

      {isSiteUnlocked && <WelcomeModal open={welcomeOpen} onClose={handleCloseWelcome} />}
      {isSiteUnlocked && confirmDownloadOpen && (
        <ConfirmDownloadModal
          skinName={activeSkin.name}
          config={config}
          activeCredits={activeCredits}
          onClose={() => setConfirmDownloadOpen(false)}
          onConfirm={() => void handleDownloadSkin(activeSkin, config, true)}
        />
      )}
      <LegalModal open={legalOpen} onClose={() => setLegalOpen(false)} />

      {isStaff && isSiteUnlocked && (
        <SkinUploaderModal
          open={uploaderOpen}
          initialFile={droppedZipFile}
          onClose={() => {
            setUploaderOpen(false)
            setDroppedZipFile(null)
          }}
          currentColors={config.colors}
          currentPresets={activeSkin.presets}
          session={effectiveSession}
          skins={catalog}
          activeSkinId={activeSkin.id}
          onSelectSkin={selectSkin}
          onDeleteSkin={handleDeleteSkin}
          onLoadLocalPreview={handleLocalPreviewLoaded}
          onSkinPublished={handlePublished}
        />
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
