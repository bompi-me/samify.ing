import React from 'react'
import { ExternalLink, X } from 'lucide-react'
import { ChamferFrame } from './ui/ChamferFrame'
import { ShutterButton } from './ui/ShutterButton'

// shortcut: operator uses Twitch handle only until Sami books an Austrian-valid c/o Impressumsservice; set VITE_IMPRINT_OPERATOR and VITE_IMPRINT_ADDRESS once booked to satisfy § 5 ECG / Art. 13 GDPR.
const IMPRINT_OPERATOR =
  (import.meta.env.VITE_IMPRINT_OPERATOR as string | undefined)?.trim() || 'Samifying'
const IMPRINT_ADDRESS =
  (import.meta.env.VITE_IMPRINT_ADDRESS as string | undefined)?.trim() || ''
const IMPRINT_EMAIL =
  (import.meta.env.VITE_IMPRINT_EMAIL as string | undefined)?.trim() ||
  'Samifyingbusiness@gmail.com'

export interface LegalModalProps {
  open: boolean
  onClose: () => void
}

export const LegalModal: React.FC<LegalModalProps> = ({ open, onClose }) => {
  React.useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  const addressLines = IMPRINT_ADDRESS
    ? IMPRINT_ADDRESS.split(/\r?\n|\\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : []

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-md backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
      role="presentation"
    >
      <ChamferFrame
        size="lg"
        tone="amber"
        className="ds-modal"
        bodyClassName="flex max-h-[calc(100dvh-32px)] flex-col gap-md overflow-y-auto p-md text-paddock-chalk"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-modal-title"
      >
        <div className="flex items-center justify-between gap-sm border-b border-white/10 pb-sm">
          <h2 id="legal-modal-title" className="ds-title m-0 text-paddock-chalk">
            Legal &amp; Privacy
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal and privacy notice"
            className="ds-icon-button h-8 w-8"
          >
            <X size={15} />
          </button>
        </div>

        {/* 1. Imprint / Contact */}
        <section className="flex flex-col gap-xs">
          <h3 className="ds-label m-0 uppercase tracking-wide text-shiba-gold">
            Contact &amp; Imprint
          </h3>
          <div className="flex flex-col gap-1 rounded-md border border-white/10 bg-carbon-well p-sm text-xs leading-relaxed text-paddock-chalk/90">
            <div className="font-semibold text-paddock-chalk">{IMPRINT_OPERATOR}</div>
            {addressLines.map((line, idx) => (
              <div key={idx} className="text-paddock-sand">
                {line}
              </div>
            ))}
            <div>
              Email:{' '}
              <a
                href={`mailto:${IMPRINT_EMAIL}`}
                className="text-shiba-gold underline decoration-shiba-amber/40 hover:text-paddock-chalk"
              >
                {IMPRINT_EMAIL}
              </a>
            </div>
            <div className="inline-flex items-center gap-1">
              <span>Twitch:</span>
              <a
                href="https://www.twitch.tv/samifying"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-shiba-gold underline decoration-shiba-amber/40 hover:text-paddock-chalk"
              >
                <span>twitch.tv/samifying</span>
                <ExternalLink size={11} />
              </a>
            </div>
          </div>
        </section>

        {/* 2. Privacy Notice (GDPR Art. 13) */}
        <section className="flex flex-col gap-xs">
          <h3 className="ds-label m-0 uppercase tracking-wide text-shiba-gold">
            Privacy Notice (GDPR)
          </h3>
          <div className="flex flex-col gap-2 rounded-md border border-white/10 bg-carbon-well p-sm text-xs leading-relaxed text-paddock-sand">
            <p className="m-0">
              <strong className="text-paddock-chalk">Hosting &amp; Security:</strong> Hosted on
              Cloudflare Workers. Your IP address and HTTP request metadata are processed
              transiently at the edge to deliver the site and protect against abuse (Art. 6(1)(f)
              GDPR).
            </p>
            <p className="m-0">
              <strong className="text-paddock-chalk">Twitch Sign-In &amp; Credits:</strong> Signing
              in with Twitch OAuth (<code className="text-paddock-chalk">user:read:subscriptions</code>)
              verifies your subscription to <strong className="text-paddock-chalk">Samifying</strong>{' '}
              and stores your Twitch user ID, username, display name, avatar URL, subscription tier,
              credit ledger, and unlocked skin settings (excluding driver names) in Cloudflare D1 to provide subscriber skin
              access (Art. 6(1)(b) GDPR). Skin <code className="text-paddock-chalk">.zip</code>{' '}
              files are generated locally in your browser.
            </p>
            <p className="m-0">
              <strong className="text-paddock-chalk">Cookies &amp; Storage:</strong> Uses only
              strictly necessary <code className="text-paddock-chalk">HttpOnly</code> authentication
              cookies (<code className="text-paddock-chalk">samify_oauth_state</code> for 10 min
              during login; <code className="text-paddock-chalk">samify_session</code> for 7 days
              while signed in) and browser <code className="text-paddock-chalk">localStorage</code>{' '}
              for graphics and UI preferences. No analytics, tracking, or advertising cookies are
              used.
            </p>
            <p className="m-0">
              <strong className="text-paddock-chalk">Your Rights:</strong> Request access to,
              correction of, or deletion of your stored account data at any time via{' '}
              <a
                href={`mailto:${IMPRINT_EMAIL}`}
                className="text-shiba-gold underline decoration-shiba-amber/40 hover:text-paddock-chalk"
              >
                {IMPRINT_EMAIL}
              </a>{' '}
              (signing out clears your session cookie immediately). You may also lodge a complaint
              with your data protection authority (e.g. Austrian Datenschutzbehörde,{' '}
              <code className="text-paddock-chalk">dsb.gv.at</code>).
            </p>
          </div>
        </section>

        {/* 3. Non-Affiliation Disclaimer */}
        <section className="flex flex-col gap-xs">
          <h3 className="ds-label m-0 uppercase tracking-wide text-shiba-gold">Disclaimer</h3>
          <p className="m-0 rounded-md border border-white/10 bg-carbon-well p-sm text-xs leading-relaxed text-paddock-sand">
            <strong className="text-paddock-chalk">samify.ing</strong> is an independent community
            project created for Samifying&apos;s Twitch subscribers. It is not affiliated with,
            endorsed, sponsored, or approved by Ubisoft Entertainment, Ubisoft Nadeo (Trackmania),
            or Twitch Interactive, Inc. All trademarks and game assets belong to their respective
            owners.
          </p>
        </section>

        <ShutterButton variant="primary" size="lg" fullWidth onClick={onClose}>
          <span>Close</span>
        </ShutterButton>
      </ChamferFrame>
    </div>
  )
}

export default LegalModal
