import React from 'react'
import { LogOut } from 'lucide-react'
import type { AuthSessionResponse } from '../../types/studio'
import { ShutterButton } from './ShutterButton'

export interface AccountPillProps {
  session: AuthSessionResponse | null
  onLogout: () => void | Promise<void>
  returnTo?: string
  className?: string
}

export const TwitchGlyph: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className="shrink-0"
  >
    <path d="M4.265 3 3 6.236v13.223h4.502V22h2.531l2.53-2.541h3.797L21 14.8V3H4.265Zm14.9 10.952-2.847 2.859h-4.43l-2.53 2.54v-2.54H5.531V4.906h13.634v9.046Zm-2.847-5.717v5.08h-1.898v-5.08h1.898Zm-5.063 0v5.08H9.357v-5.08h1.898Z" />
  </svg>
)

export const AccountPill: React.FC<AccountPillProps> = ({
  session,
  onLogout,
  returnTo,
  className = '',
}) => {
  const currentPath =
    returnTo ??
    (typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}`
      : '/')

  const loginHref = `/api/auth/twitch/login?returnTo=${encodeURIComponent(currentPath)}`

  if (session?.authenticated && session.user) {
    const { user, isAdmin, isArtist, credits = 0 } = session
    const isStaff = Boolean(isAdmin || isArtist)
    return (
      <div className={`ds-input-well justify-between gap-sm ${className}`.trim()}>
        <div className="flex min-w-0 items-center gap-sm">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt=""
              width={22}
              height={22}
              className="h-5.5 w-5.5 shrink-0 rounded-xs border border-white/15 object-cover"
            />
          ) : (
            <span className="inline-grid h-5.5 w-5.5 shrink-0 place-items-center rounded-xs bg-twitch-violet/25 text-twitch-ice">
              <TwitchGlyph size={12} />
            </span>
          )}

          <span className="ds-control truncate text-paddock-chalk">
            {user.displayName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-xs">
          <span
            className={`ds-telemetry inline-flex items-center gap-1 ${
              isStaff || credits > 0 ? 'text-shiba-gold' : 'text-paddock-ash'
            }`}
            title={
              isAdmin
                ? 'Unlimited admin downloads'
                : isArtist
                  ? 'Unlimited artist downloads'
                  : `${credits} download credit${credits === 1 ? '' : 's'} remaining`
            }
          >
            {isStaff ? (
              <>
                <span className="font-sans text-xl font-bold leading-none">∞</span>
                <span>CR</span>
              </>
            ) : (
              `${credits} CR`
            )}
          </span>

          <button
            type="button"
            onClick={() => void onLogout()}
            aria-label="Sign out"
            title="Sign out"
            className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-xs text-paddock-sand hover:bg-carbon-elevated hover:text-paddock-chalk transition-colors"
          >
            <LogOut size={13} />
          </button>
        </div>
      </div>
    )
  }

  const isOAuthConfigured = session === null || Boolean(session.configured)

  if (!isOAuthConfigured) {
    return (
      <ShutterButton variant="twitch" size="lg" fullWidth disabled className={className}>
        <TwitchGlyph size={15} />
        <span>Login with Twitch</span>
      </ShutterButton>
    )
  }

  return (
    <ShutterButton href={loginHref} variant="twitch" size="lg" fullWidth className={className}>
      <TwitchGlyph size={15} />
      <span>Login with Twitch</span>
    </ShutterButton>
  )
}
