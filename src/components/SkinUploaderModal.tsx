import React from 'react'
import { AlertTriangle, Eye, FileArchive, Trash2, Upload, X } from 'lucide-react'
import { DEFAULT_SKIN_ID } from '../../shared/skins'
import type { AuthSessionResponse, SkinColorPreset, SkinManifest } from '../types/studio'
import {
  buildAdminSkinFormData,
  compileSkinZipAssets,
  inspectSkinZip,
  type SkinZipInspection,
} from '../utils/skinZipImporter'
import { ChamferFrame } from './ui/ChamferFrame'
import { ShutterButton } from './ui/ShutterButton'

export interface SkinUploaderModalProps {
  open: boolean
  initialFile?: File | null
  onClose: () => void
  currentColors: [string, string]
  currentPresets: ReadonlyArray<SkinColorPreset>
  session: AuthSessionResponse | null
  skins: ReadonlyArray<SkinManifest>
  activeSkinId: string
  onSelectSkin: (skinId: string) => void
  onDeleteSkin: (skinId: string) => void | Promise<void>
  onLoadLocalPreview: (skin: SkinManifest, revokeUrls: () => void) => void
  onSkinPublished: (skin: SkinManifest) => void
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const SkinUploaderModal: React.FC<SkinUploaderModalProps> = ({
  open,
  initialFile = null,
  onClose,
  currentColors,
  currentPresets,
  session,
  skins,
  activeSkinId,
  onSelectSkin,
  onDeleteSkin,
  onLoadLocalPreview,
  onSkinPublished,
}) => {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const inspectSeqRef = React.useRef(0)

  const [dragActive, setDragActive] = React.useState(false)
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null)
  const [inspecting, setInspecting] = React.useState(false)
  const [inspection, setInspection] = React.useState<SkinZipInspection | null>(null)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)

  const [skinName, setSkinName] = React.useState('')
  const [artistName, setArtistName] = React.useState('')

  const [busyAction, setBusyAction] = React.useState<'preview' | 'publish' | null>(null)
  const [deletingId, setDeletingId] = React.useState<string | null>(null)
  const [progressStep, setProgressStep] = React.useState<string | null>(null)

  const isBusy = inspecting || busyAction !== null || deletingId !== null
  const canPublish = Boolean(session?.isAdmin && session?.storageConfigured)

  const handleSelectedZip = React.useCallback(async (file: File) => {
    const seq = ++inspectSeqRef.current
    setSelectedFile(file)
    setInspecting(true)
    setErrorMessage(null)
    setProgressStep(null)

    try {
      const result = await inspectSkinZip(file)
      if (seq !== inspectSeqRef.current) return
      setInspection(result)
      setSkinName(result.skinName)
    } catch (err) {
      if (seq !== inspectSeqRef.current) return
      setInspection(null)
      setErrorMessage(err instanceof Error ? err.message : 'Could not read that .zip file.')
    } finally {
      if (seq === inspectSeqRef.current) {
        setInspecting(false)
      }
    }
  }, [])

  React.useEffect(() => {
    if (open && initialFile) {
      void handleSelectedZip(initialFile)
    }
  }, [open, initialFile, handleSelectedZip])

  React.useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, isBusy, onClose])

  if (!open) return null

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) {
      void handleSelectedZip(file)
    }
  }

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setDragActive(false)
    if (isBusy) return
    const file = event.dataTransfer.files?.[0]
    if (file) {
      void handleSelectedZip(file)
    }
  }

  const handleTestInStudio = async () => {
    if (!selectedFile || !inspection || isBusy) return
    setBusyAction('preview')
    setErrorMessage(null)
    setProgressStep('Compiling preview…')

    try {
      const compiled = await compileSkinZipAssets(
        selectedFile,
        {
          skinId: inspection.skinId,
          skinName: skinName.trim() || inspection.skinName,
          artistName: artistName.trim() || 'Samifying',
          glowStyle: 'tint',
          gradientStyle: 'artist',
          defaultColors: [currentColors[0], currentColors[1]],
          presets: currentPresets,
        },
        setProgressStep
      )
      onLoadLocalPreview(compiled.localManifest, compiled.revokePreviewUrls)
      onClose()
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load .zip preview.')
    } finally {
      setBusyAction(null)
      setProgressStep(null)
    }
  }

  const handlePublishSkin = async () => {
    if (!selectedFile || !inspection || !canPublish || isBusy) return
    setBusyAction('publish')
    setErrorMessage(null)
    setProgressStep('Compiling textures…')

    try {
      const compiled = await compileSkinZipAssets(
        selectedFile,
        {
          skinName: skinName.trim() || inspection.skinName,
          artistName: artistName.trim() || 'Samifying',
          glowStyle: 'tint',
          gradientStyle: 'artist',
          defaultColors: [currentColors[0], currentColors[1]],
          presets: currentPresets,
        },
        setProgressStep
      )

      compiled.revokePreviewUrls()

      setProgressStep('Uploading…')
      const formData = buildAdminSkinFormData(selectedFile, compiled)
      const response = await fetch('/api/admin/skins', {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
      })

      let payload: { skin?: SkinManifest; error?: string } | null = null
      try {
        payload = (await response.json()) as { skin?: SkinManifest; error?: string }
      } catch {
        payload = null
      }

      if (!response.ok) {
        throw new Error(payload?.error || `Upload failed (${response.status}).`)
      }

      const publishedSkin = payload?.skin ?? compiled.serverManifest
      onSkinPublished(publishedSkin)
      onClose()
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to publish skin.')
    } finally {
      setBusyAction(null)
      setProgressStep(null)
    }
  }

  const handleDeleteClick = async (skinId: string) => {
    if (isBusy) return
    setDeletingId(skinId)
    setErrorMessage(null)
    try {
      await onDeleteSkin(skinId)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to delete skin.')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-md backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) {
          onClose()
        }
      }}
      role="presentation"
    >
      <ChamferFrame
        size="lg"
        tone="amber"
        className="ds-modal"
        bodyClassName="ds-drawer-body flex flex-col gap-md overflow-y-auto p-md text-paddock-chalk"
        role="dialog"
        aria-modal="true"
        aria-labelledby="uploader-modal-title"
      >
        <div className="flex items-center justify-between gap-sm">
          <h2 id="uploader-modal-title" className="ds-title m-0 text-paddock-chalk">
            Skins
          </h2>

          <button
            type="button"
            className="ds-icon-button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close"
            title="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Upload new skin .zip */}
        <div
          className={`relative flex cursor-pointer flex-col items-center justify-center gap-xs rounded-md border border-dashed p-md text-center transition-colors ${
            dragActive
              ? 'border-shiba-gold bg-shiba-amber/12'
              : 'border-white/20 bg-carbon-well hover:border-shiba-amber/55'
          }`}
          onDragOver={(e) => {
            e.preventDefault()
            e.stopPropagation()
            if (!isBusy) setDragActive(true)
          }}
          onDragLeave={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setDragActive(false)
          }}
          onDrop={handleDrop}
          onClick={() => {
            if (!isBusy) fileInputRef.current?.click()
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
              e.preventDefault()
              fileInputRef.current?.click()
            }
          }}
          role="button"
          tabIndex={0}
          aria-label="Drop a Trackmania skin .zip file or click to browse"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={handleFileInputChange}
            disabled={isBusy}
          />

          {selectedFile && inspection ? (
            <>
              <FileArchive size={18} className="text-shiba-gold" />
              <div className="ds-telemetry text-paddock-chalk">{inspection.fileName}</div>
              <div className="ds-telemetry text-paddock-sand">
                {formatFileSize(inspection.fileSizeBytes)} · {inspection.pngLayerCount} PNG
              </div>
            </>
          ) : (
            <>
              <Upload size={18} className="text-shiba-gold" />
              <div className="ds-label text-paddock-chalk">
                Drop skin <code className="ds-telemetry text-shiba-gold">.zip</code> or browse
              </div>
            </>
          )}
        </div>

        {errorMessage && (
          <div
            className="ds-label flex items-start gap-sm rounded-md border border-telemetry-rose/40 bg-telemetry-rose/12 p-sm text-paddock-chalk"
            role="alert"
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-telemetry-rose" />
            <span>{errorMessage}</span>
          </div>
        )}

        {inspection && (
          <div className="flex flex-col gap-sm">
            <div className="grid grid-cols-2 gap-xs">
              <label className="ds-input-well">
                <input
                  type="text"
                  aria-label="Skin name"
                  className="ds-control w-full bg-transparent text-paddock-chalk placeholder:text-paddock-ash focus:outline-none"
                  value={skinName}
                  onChange={(e) => setSkinName(e.target.value)}
                  placeholder="Skin name"
                  disabled={isBusy}
                />
              </label>
              <label className="ds-input-well">
                <input
                  type="text"
                  aria-label="Artist name"
                  className="ds-control w-full bg-transparent text-paddock-chalk placeholder:text-paddock-ash focus:outline-none"
                  value={artistName}
                  onChange={(e) => setArtistName(e.target.value)}
                  placeholder="Artist"
                  disabled={isBusy}
                />
              </label>
            </div>

            {canPublish ? (
              <div className="grid grid-cols-2 gap-xs">
                <ShutterButton
                  variant="secondary"
                  size="md"
                  onClick={() => void handleTestInStudio()}
                  disabled={isBusy}
                >
                  <Eye size={14} />
                  <span>Preview</span>
                </ShutterButton>

                <ShutterButton
                  variant="primary"
                  size="md"
                  onClick={() => void handlePublishSkin()}
                  disabled={isBusy}
                >
                  <Upload size={14} />
                  <span>Publish</span>
                </ShutterButton>
              </div>
            ) : (
              <ShutterButton
                variant="primary"
                size="md"
                fullWidth
                onClick={() => void handleTestInStudio()}
                disabled={isBusy}
              >
                <Eye size={14} />
                <span>Preview</span>
              </ShutterButton>
            )}
          </div>
        )}

        {(inspecting || progressStep) && (
          <div
            className="ds-label flex items-center gap-sm rounded-md border border-white/10 bg-carbon-well p-sm text-paddock-chalk"
            role="status"
          >
            <span className="loading loading-ring loading-xs text-primary shrink-0" />
            <span>{inspecting ? 'Checking .zip…' : progressStep}</span>
          </div>
        )}

        {/* Existing Skins List */}
        {skins.length > 0 && (
          <div className="flex flex-col gap-xs border-t border-white/10 pt-sm">
            <span className="ds-label text-paddock-sand">Catalog</span>
            <div className="flex flex-col gap-xs">
              {skins.map((item) => {
                const isActive = item.id === activeSkinId
                const canDelete =
                  skins.length > 1 &&
                  (Boolean(item.isLocalPreview) ||
                    (Boolean(session?.isAdmin) && item.id !== DEFAULT_SKIN_ID))
                return (
                  <div
                    key={item.id}
                    className={`ds-input-well justify-between gap-sm ${
                      isActive ? 'border-shiba-amber/55' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectSkin(item.id)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-xs text-left"
                    >
                      <span className="ds-title truncate text-paddock-chalk">{item.name}</span>
                      <span className="ds-micro shrink-0 text-paddock-ash">
                        by {item.artist}
                      </span>
                    </button>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteClick(item.id)}
                        disabled={isBusy}
                        aria-label={`Delete ${item.name}`}
                        title={`Delete ${item.name}`}
                        className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-xs text-paddock-ash hover:bg-carbon-elevated hover:text-telemetry-rose transition-colors disabled:opacity-50"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </ChamferFrame>
    </div>
  )
}

export default SkinUploaderModal
