import {
  isSiteAccessMode,
  type AuthSessionResponse,
  type AuthUserSummary,
  type BroadcasterSyncStatus,
  type SiteAccessMode,
  type StaffRoleMember,
  type UserRole,
} from '../shared/skins'
import { API_SECURITY_HEADERS, jsonResponse, type WorkerEnv } from './types'

export const HARDCODED_ADMIN_LOGINS: ReadonlyArray<string> = ['samifying', 'bompi_me']

const SESSION_COOKIE_NAME = 'samify_session'
const OAUTH_STATE_COOKIE_NAME = 'samify_oauth_state'

const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60 // 7 days
const OAUTH_STATE_MAX_AGE_SECONDS = 10 * 60 // 10 minutes
const SESSION_SUB_RECHECK_SECONDS = 15 * 60 // 15 minutes
const MIN_SUB_CYCLE_MS = 30 * 24 * 60 * 60 * 1000 // 30 days minimum per subscriber month

const TWITCH_AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize'
const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const TWITCH_USERS_URL = 'https://api.twitch.tv/helix/users'
const TWITCH_USER_SUB_URL = 'https://api.twitch.tv/helix/subscriptions/user'
const TWITCH_BROADCASTER_SUBS_URL = 'https://api.twitch.tv/helix/subscriptions'

const BROADCASTER_AUTH_SETTING_KEY = 'broadcaster_twitch_auth'
const BROADCASTER_SYNC_META_KEY = 'broadcaster_sub_sync_meta'

interface ResolvedTwitchConfig {
  clientId: string
  clientSecret: string
  broadcasterId: string
  sessionSecret: string
}

interface OAuthStatePayload {
  v: 1
  state: string
  exp: number
  returnTo?: string
  broadcaster?: boolean
}

function sanitizeReturnToPath(raw: string | null | undefined): string {
  if (!raw) return '/'
  const trimmed = raw.trim()
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('/api/') ||
    trimmed.length > 512
  ) {
    return '/'
  }
  return trimmed
}

interface SessionTokenPayload {
  v: 1
  user: AuthUserSummary
  isSubscriber: boolean
  subTier: string | null
  iat: number
  exp: number
  checkedAt?: number
  accessToken?: string
  refreshToken?: string
  tokenExp?: number
}

interface TwitchTokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  token_type?: string
}

interface TwitchHelixUser {
  id?: string
  login?: string
  display_name?: string
  profile_image_url?: string
}

interface TwitchUsersResponse {
  data?: TwitchHelixUser[]
}

interface TwitchSubscriptionResponse {
  data?: Array<{
    tier?: string
    is_gift?: boolean
  }>
}

interface TwitchBroadcasterSubscriptionsResponse {
  data?: Array<{
    user_id?: string
    user_login?: string
    user_name?: string
    tier?: string
    is_gift?: boolean
  }>
  pagination?: {
    cursor?: string
  }
}

interface StoredBroadcasterAuthSecret {
  broadcasterId: string
  login: string
  accessToken: string
  refreshToken: string
  tokenExp: number
  linkedAt: string
}

interface StoredBroadcasterAuthEnvelope {
  v: 1
  iv: string
  ct: string
  login: string
  linkedAt: string
}

interface StoredBroadcasterSyncMeta {
  lastSyncedAt: string
  activeSubCount: number
  mintedCreditsTotal?: number
}

interface SubCreditCycleRow {
  twitch_id: string
  login: string | null
  cycle_number: number
  cycle_ref_id: string
  cycle_started_at: string
  next_cycle_due_at: string
  is_currently_sub: number
  last_sub_tier: string | null
  updated_at: string
}

function resolveTwitchConfig(env: WorkerEnv): ResolvedTwitchConfig | null {
  const clientId = env.TWITCH_CLIENT_ID?.trim() ?? ''
  const clientSecret = env.TWITCH_CLIENT_SECRET?.trim() ?? ''
  const broadcasterId = env.TWITCH_BROADCASTER_ID?.trim() ?? ''
  const sessionSecret = env.SESSION_SECRET?.trim() ?? ''

  if (!clientId || !clientSecret || !sessionSecret) {
    return null
  }

  return {
    clientId,
    clientSecret,
    broadcasterId,
    sessionSecret,
  }
}

export function isHardcodedAdminLogin(twitchLogin?: string | null): boolean {
  if (!twitchLogin) return false
  const normalized = twitchLogin.trim().toLowerCase()
  return HARDCODED_ADMIN_LOGINS.includes(normalized)
}

export function isTwitchUserAdmin(
  twitchUserId: string,
  env: WorkerEnv,
  twitchLogin?: string
): boolean {
  if (isHardcodedAdminLogin(twitchLogin)) {
    return true
  }

  const normalizedId = twitchUserId.trim()
  if (!normalizedId) return false

  const broadcasterId = env.TWITCH_BROADCASTER_ID?.trim()
  if (broadcasterId && normalizedId === broadcasterId) {
    return true
  }

  const rawAdmins = env.ADMIN_TWITCH_IDS?.trim()
  if (!rawAdmins) return false

  const adminIds = rawAdmins
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)

  return adminIds.includes(normalizedId)
}

const ACCESS_MODE_CACHE_TTL_MS = 10_000
let cachedAccessMode: { mode: SiteAccessMode; expiresAt: number } | null = null
let cachedBroadcasterId: string | null = null

export async function claimPreAssignedUserRecords(
  db: D1Database | undefined,
  twitchUserId: string,
  twitchLogin: string
): Promise<void> {
  if (!db) return
  const normalizedLogin = twitchLogin.trim().toLowerCase()
  const loginKey = `login:${normalizedLogin}`
  try {
    await db.batch([
      db
        .prepare('UPDATE user_roles SET twitch_key = ?1, login = ?2 WHERE twitch_key = ?3')
        .bind(twitchUserId, normalizedLogin, loginKey),
      db
        .prepare('UPDATE credit_ledger SET twitch_id = ?1 WHERE twitch_id = ?2')
        .bind(twitchUserId, loginKey),
    ])
  } catch {
    // Ignore before migrations run
  }
}

export async function resolveUserRole(
  db: D1Database | undefined,
  twitchUserId: string,
  twitchLogin: string,
  env: WorkerEnv
): Promise<UserRole> {
  if (isTwitchUserAdmin(twitchUserId, env, twitchLogin)) {
    return 'admin'
  }
  if (!db) {
    return 'user'
  }

  const normalizedLogin = twitchLogin.trim().toLowerCase()
  const loginKey = `login:${normalizedLogin}`

  try {
    const row = await db
      .prepare(
        'SELECT role FROM user_roles WHERE twitch_key = ?1 OR twitch_key = ?2 OR LOWER(login) = ?3 LIMIT 1'
      )
      .bind(twitchUserId, loginKey, normalizedLogin)
      .first<{ role: string }>()

    if (row?.role === 'admin' || row?.role === 'artist') {
      return row.role
    }
  } catch {
    // Table may not exist yet before migrations run
  }

  return 'user'
}

export async function getSiteAccessMode(
  db: D1Database | undefined,
  configured: boolean
): Promise<SiteAccessMode> {
  const fallback: SiteAccessMode = configured ? 'subscribers' : 'public'
  if (!db) {
    return fallback
  }

  const now = Date.now()
  if (cachedAccessMode && cachedAccessMode.expiresAt > now) {
    return cachedAccessMode.mode
  }

  try {
    const row = await db
      .prepare("SELECT value FROM site_settings WHERE key = 'access_mode' LIMIT 1")
      .first<{ value: string }>()
    if (isSiteAccessMode(row?.value)) {
      cachedAccessMode = { mode: row.value, expiresAt: now + ACCESS_MODE_CACHE_TTL_MS }
      return row.value
    }
  } catch {
    // Ignore when migrations have not run yet
  }

  return fallback
}

export async function setSiteAccessMode(
  db: D1Database | undefined,
  mode: SiteAccessMode
): Promise<SiteAccessMode> {
  cachedAccessMode = { mode, expiresAt: Date.now() + ACCESS_MODE_CACHE_TTL_MS }
  if (!db) {
    return mode
  }
  const nowIso = new Date().toISOString()
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)'
    ),
    db
      .prepare(
        `INSERT INTO site_settings (key, value, updated_at)
         VALUES ('access_mode', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(mode, nowIso),
  ])
  return mode
}

export async function listStaffRoleMembers(
  db: D1Database | undefined
): Promise<StaffRoleMember[]> {
  const members: StaffRoleMember[] = HARDCODED_ADMIN_LOGINS.map((login) => ({
    twitchKey: `hardcoded:${login}`,
    login,
    role: 'admin',
    hardcoded: true,
  }))

  if (!db) {
    return members
  }

  try {
    const rows = await db
      .prepare(
        `SELECT r.twitch_key, r.login, r.role, r.updated_at, u.display_name
         FROM user_roles r
         LEFT JOIN users u ON u.twitch_id = r.twitch_key OR LOWER(u.login) = LOWER(r.login)
         ORDER BY r.role ASC, r.login ASC`
      )
      .all<{
        twitch_key: string
        login: string
        role: 'admin' | 'artist'
        updated_at: string
        display_name?: string | null
      }>()

    const seenLogins = new Set(HARDCODED_ADMIN_LOGINS)
    for (const row of rows.results ?? []) {
      const cleanLogin = row.login.trim().toLowerCase()
      if (!cleanLogin || seenLogins.has(cleanLogin)) continue
      seenLogins.add(cleanLogin)
      members.push({
        twitchKey: row.twitch_key,
        login: cleanLogin,
        ...(row.display_name ? { displayName: row.display_name } : {}),
        role: row.role === 'admin' ? 'admin' : 'artist',
        updatedAt: row.updated_at,
      })
    }
  } catch {
    // Ignore if user_roles table is not migrated yet
  }

  return members
}

export async function updateStaffRoleMember(
  db: D1Database | undefined,
  rawLogin: string,
  role: UserRole
): Promise<void> {
  const cleanLogin = rawLogin.trim().toLowerCase().replace(/^@/, '')
  if (!cleanLogin) {
    throw new Error('Provide a Twitch username.')
  }
  if (isHardcodedAdminLogin(cleanLogin) && role !== 'admin') {
    throw new Error(`'${cleanLogin}' is a permanent hardcoded admin and cannot be modified.`)
  }
  if (!db) {
    return
  }

  const loginKey = `login:${cleanLogin}`
  if (role === 'user') {
    await db
      .prepare('DELETE FROM user_roles WHERE LOWER(login) = ?1 OR twitch_key = ?2')
      .bind(cleanLogin, loginKey)
      .run()
    return
  }

  const matchedUser = await db
    .prepare('SELECT twitch_id, login FROM users WHERE LOWER(login) = ?1 OR twitch_id = ?1 LIMIT 1')
    .bind(cleanLogin)
    .first<{ twitch_id: string; login: string }>()

  const targetKey = matchedUser?.twitch_id ?? loginKey
  const canonicalLogin = (matchedUser?.login ?? cleanLogin).toLowerCase()
  const nowIso = new Date().toISOString()

  await db
    .prepare('DELETE FROM user_roles WHERE LOWER(login) = ?1 AND twitch_key != ?2')
    .bind(canonicalLogin, targetKey)
    .run()

  await db
    .prepare(
      `INSERT INTO user_roles (twitch_key, login, role, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(twitch_key) DO UPDATE SET
         login = excluded.login,
         role = excluded.role,
         updated_at = excluded.updated_at`
    )
    .bind(targetKey, canonicalLogin, role, nowIso)
    .run()
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null
  }
  const padLen = (4 - (input.length % 4)) % 4
  if (padLen === 3) {
    return null
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen)
  try {
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

function generateOAuthState(): string {
  const randomBytes = new Uint8Array(32)
  crypto.getRandomValues(randomBytes)
  return base64UrlEncode(randomBytes)
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const secretBytes = new TextEncoder().encode(secret)
  return crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
}

async function signPayload(payload: unknown, secret: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await importHmacKey(secret)
  const payloadBytes = encoder.encode(JSON.stringify(payload))
  const payloadB64 = base64UrlEncode(payloadBytes)
  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64))
  const signatureB64 = base64UrlEncode(new Uint8Array(signatureBuffer))
  return `${payloadB64}.${signatureB64}`
}

async function verifySignedPayload<T>(token: string, secret: string): Promise<T | null> {
  const dotIdx = token.indexOf('.')
  if (dotIdx <= 0 || token.indexOf('.', dotIdx + 1) !== -1) {
    return null
  }

  const payloadB64 = token.slice(0, dotIdx)
  const signatureB64 = token.slice(dotIdx + 1)
  const signatureBytes = base64UrlDecode(signatureB64)
  if (!signatureBytes || signatureBytes.byteLength !== 32) {
    return null
  }

  const encoder = new TextEncoder()
  const key = await importHmacKey(secret)
  const isValid = await crypto.subtle.verify(
    'HMAC',
    key,
    signatureBytes,
    encoder.encode(payloadB64)
  )
  if (!isValid) {
    return null
  }

  const payloadBytes = base64UrlDecode(payloadB64)
  if (!payloadBytes) {
    return null
  }

  try {
    const json = new TextDecoder().decode(payloadBytes)
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

async function timingSafeEqualStrings(provided: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ])
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash)
}

function parseCookies(cookieHeader: string | null): Map<string, string> {
  const cookies = new Map<string, string>()
  if (!cookieHeader) return cookies

  for (const segment of cookieHeader.split(';')) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx <= 0) continue
    const key = trimmed.slice(0, eqIdx).trim()
    const value = trimmed.slice(eqIdx + 1).trim()
    if (key) {
      cookies.set(key, value)
    }
  }
  return cookies
}

function serializeCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isSecure: boolean
): string {
  const parts = [
    `${name}=${value}`,
    `Max-Age=${maxAgeSeconds}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (isSecure) {
    parts.push('Secure')
  }
  return parts.join('; ')
}

function isValidSessionPayload(value: unknown, nowSeconds: number): value is SessionTokenPayload {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<SessionTokenPayload>
  if (candidate.v !== 1) return false
  if (typeof candidate.exp !== 'number' || !Number.isFinite(candidate.exp) || candidate.exp <= nowSeconds) {
    return false
  }
  if (typeof candidate.isSubscriber !== 'boolean') return false
  const user = candidate.user
  if (!user || typeof user !== 'object') return false
  if (
    typeof user.id !== 'string' ||
    !user.id.trim() ||
    typeof user.login !== 'string' ||
    !user.login.trim() ||
    typeof user.displayName !== 'string' ||
    !user.displayName.trim()
  ) {
    return false
  }
  if (user.avatarUrl !== undefined && typeof user.avatarUrl !== 'string') {
    return false
  }
  return true
}

function isValidOAuthStatePayload(value: unknown, nowSeconds: number): value is OAuthStatePayload {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<OAuthStatePayload>
  return (
    candidate.v === 1 &&
    typeof candidate.state === 'string' &&
    candidate.state.length >= 16 &&
    typeof candidate.exp === 'number' &&
    Number.isFinite(candidate.exp) &&
    candidate.exp > nowSeconds
  )
}


export function resolveSubTierCredits(
  subTier: string | null | undefined,
  isSubscriber: boolean
): number {
  if (!isSubscriber) return 0
  if (subTier === '3000') return 5
  if (subTier === '2000') return 2
  return 1
}

export function computeNextSubCycleDueMs(cycleStartedMs: number): number {
  const d = new Date(cycleStartedMs)
  const targetYear = d.getUTCFullYear() + (d.getUTCMonth() === 11 ? 1 : 0)
  const targetMonth = (d.getUTCMonth() + 1) % 12
  const maxDayInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const clampedDay = Math.min(d.getUTCDate(), maxDayInTargetMonth)
  const calendarNextMs = Date.UTC(
    targetYear,
    targetMonth,
    clampedDay,
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
    d.getUTCMilliseconds()
  )
  return Math.max(calendarNextMs, cycleStartedMs + MIN_SUB_CYCLE_MS)
}

let subCycleSchemaReady = false

async function ensureSubCreditCyclesSchema(db: D1Database): Promise<void> {
  if (subCycleSchemaReady) return
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)'
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS sub_credit_cycles (
         twitch_id TEXT PRIMARY KEY,
         login TEXT,
         cycle_number INTEGER NOT NULL DEFAULT 1,
         cycle_ref_id TEXT NOT NULL,
         cycle_started_at TEXT NOT NULL,
         next_cycle_due_at TEXT NOT NULL,
         is_currently_sub INTEGER NOT NULL DEFAULT 1,
         last_sub_tier TEXT,
         updated_at TEXT NOT NULL
       )`
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_sub_credit_cycles_due ON sub_credit_cycles (is_currently_sub, next_cycle_due_at)'
    ),
  ])
  subCycleSchemaReady = true
}

export async function syncSubCycleCredits(
  db: D1Database | undefined,
  twitchId: string,
  isSubscriber: boolean,
  subTier: string | null | undefined,
  login?: string,
  nowMs = Date.now()
): Promise<number> {
  if (!db || !twitchId) return 0

  const nowIso = new Date(nowMs).toISOString()
  const cleanLogin = login?.trim().toLowerCase() || null

  try {
    await ensureSubCreditCyclesSchema(db)

    if (!isSubscriber) {
      await db
        .prepare(
          'UPDATE sub_credit_cycles SET is_currently_sub = 0, updated_at = ?1 WHERE twitch_id = ?2 AND is_currently_sub = 1'
        )
        .bind(nowIso, twitchId)
        .run()
      return 0
    }

    const tierCode = subTier && subTier !== 'broadcaster' ? subTier : '1000'
    const grantAmount = resolveSubTierCredits(tierCode, true)

    let cycleRow = await db
      .prepare(
        `SELECT twitch_id, login, cycle_number, cycle_ref_id, cycle_started_at, next_cycle_due_at, is_currently_sub, last_sub_tier, updated_at
         FROM sub_credit_cycles
         WHERE twitch_id = ?1
         LIMIT 1`
      )
      .bind(twitchId)
      .first<SubCreditCycleRow>()

    if (!cycleRow) {
      // Backfill from existing legacy sub_monthly:<id>:YYYY-MM grants so pre-December subs don't double-mint on Dec 1.
      const legacyRow = await db
        .prepare(
          `SELECT reference_id, created_at
           FROM credit_ledger
           WHERE twitch_id = ?1
             AND (reference_id LIKE 'sub_monthly:%' OR reference_id LIKE 'sub_cycle:%')
             AND reference_id NOT LIKE '%:upgrade_%'
           ORDER BY created_at DESC
           LIMIT 1`
        )
        .bind(twitchId)
        .first<{ reference_id: string; created_at: string }>()

      if (legacyRow) {
        const countRow = await db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM credit_ledger
             WHERE twitch_id = ?1
               AND (reference_id LIKE 'sub_monthly:%' OR reference_id LIKE 'sub_cycle:%')
               AND reference_id NOT LIKE '%:upgrade_%'`
          )
          .bind(twitchId)
          .first<{ cnt: number }>()

        const parsedStartMs = Date.parse(legacyRow.created_at)
        const startMs = Number.isFinite(parsedStartMs) ? parsedStartMs : nowMs
        const dueIso = new Date(computeNextSubCycleDueMs(startMs)).toISOString()
        const cycleNumber = Math.max(1, Number(countRow?.cnt ?? 1))

        await db
          .prepare(
            `INSERT OR IGNORE INTO sub_credit_cycles (
               twitch_id, login, cycle_number, cycle_ref_id, cycle_started_at, next_cycle_due_at, is_currently_sub, last_sub_tier, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8)`
          )
          .bind(
            twitchId,
            cleanLogin,
            cycleNumber,
            legacyRow.reference_id,
            legacyRow.created_at,
            dueIso,
            tierCode,
            nowIso
          )
          .run()

        cycleRow = {
          twitch_id: twitchId,
          login: cleanLogin,
          cycle_number: cycleNumber,
          cycle_ref_id: legacyRow.reference_id,
          cycle_started_at: legacyRow.created_at,
          next_cycle_due_at: dueIso,
          is_currently_sub: 1,
          last_sub_tier: tierCode,
          updated_at: nowIso,
        }
      } else {
        const refId = `sub_cycle:${twitchId}:1`
        const dueIso = new Date(computeNextSubCycleDueMs(nowMs)).toISOString()
        const ledgerRes = await db
          .prepare(
            `INSERT OR IGNORE INTO credit_ledger (id, twitch_id, delta, reason, reference_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
          )
          .bind(
            crypto.randomUUID(),
            twitchId,
            grantAmount,
            `twitch_sub_${tierCode}_cycle_1`,
            refId,
            nowIso
          )
          .run()

        await db
          .prepare(
            `INSERT INTO sub_credit_cycles (
               twitch_id, login, cycle_number, cycle_ref_id, cycle_started_at, next_cycle_due_at, is_currently_sub, last_sub_tier, updated_at
             ) VALUES (?1, ?2, 1, ?3, ?4, ?5, 1, ?6, ?7)
             ON CONFLICT(twitch_id) DO UPDATE SET
               login = COALESCE(excluded.login, sub_credit_cycles.login),
               is_currently_sub = 1,
               last_sub_tier = excluded.last_sub_tier,
               updated_at = excluded.updated_at`
          )
          .bind(twitchId, cleanLogin, refId, nowIso, dueIso, tierCode, nowIso)
          .run()

        return Number(ledgerRes.meta?.changes ?? 0) > 0 ? grantAmount : 0
      }
    }

    const parsedDueMs = Date.parse(cycleRow.next_cycle_due_at)
    const dueMs = Number.isFinite(parsedDueMs) ? parsedDueMs : computeNextSubCycleDueMs(nowMs)

    if (nowMs >= dueMs) {
      const nextCycleNumber = cycleRow.cycle_number + 1
      const nextRefId = `sub_cycle:${twitchId}:${nextCycleNumber}`
      // Keep steady anniversary date for continuous subscribers; re-anchor to now after a lapse.
      const keepAnniversary =
        cycleRow.is_currently_sub === 1 && nowMs < computeNextSubCycleDueMs(dueMs)
      const nextStartMs = keepAnniversary ? dueMs : nowMs
      const nextStartIso = new Date(nextStartMs).toISOString()
      const nextDueIso = new Date(computeNextSubCycleDueMs(nextStartMs)).toISOString()

      const ledgerRes = await db
        .prepare(
          `INSERT OR IGNORE INTO credit_ledger (id, twitch_id, delta, reason, reference_id, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
        )
        .bind(
          crypto.randomUUID(),
          twitchId,
          grantAmount,
          `twitch_sub_${tierCode}_cycle_${nextCycleNumber}`,
          nextRefId,
          nowIso
        )
        .run()

      await db
        .prepare(
          `UPDATE sub_credit_cycles
           SET login = COALESCE(?1, login),
               cycle_number = ?2,
               cycle_ref_id = ?3,
               cycle_started_at = ?4,
               next_cycle_due_at = ?5,
               is_currently_sub = 1,
               last_sub_tier = ?6,
               updated_at = ?7
           WHERE twitch_id = ?8`
        )
        .bind(
          cleanLogin,
          nextCycleNumber,
          nextRefId,
          nextStartIso,
          nextDueIso,
          tierCode,
          nowIso,
          twitchId
        )
        .run()

      return Number(ledgerRes.meta?.changes ?? 0) > 0 ? grantAmount : 0
    }

    if (
      cycleRow.is_currently_sub !== 1 ||
      cycleRow.last_sub_tier !== tierCode ||
      (cleanLogin && cycleRow.login !== cleanLogin)
    ) {
      await db
        .prepare(
          `UPDATE sub_credit_cycles
           SET login = COALESCE(?1, login),
               is_currently_sub = 1,
               last_sub_tier = ?2,
               updated_at = ?3
           WHERE twitch_id = ?4`
        )
        .bind(cleanLogin, tierCode, nowIso, twitchId)
        .run()
    }

    // Grant the difference if the subscriber upgraded their Twitch tier mid-cycle
    if (grantAmount > 1) {
      const mintedRow = await db
        .prepare(
          'SELECT COALESCE(SUM(delta), 0) AS minted FROM credit_ledger WHERE twitch_id = ?1 AND reference_id LIKE ?2'
        )
        .bind(twitchId, `${cycleRow.cycle_ref_id}%`)
        .first<{ minted: number }>()

      const alreadyMinted = Number(mintedRow?.minted ?? 0)
      if (alreadyMinted > 0 && alreadyMinted < grantAmount) {
        const upgradeDelta = grantAmount - alreadyMinted
        const upgradeRefId = `${cycleRow.cycle_ref_id}:upgrade_${tierCode}`
        const upgRes = await db
          .prepare(
            `INSERT OR IGNORE INTO credit_ledger (id, twitch_id, delta, reason, reference_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
          )
          .bind(
            crypto.randomUUID(),
            twitchId,
            upgradeDelta,
            `twitch_sub_upgrade_${tierCode}_cycle_${cycleRow.cycle_number}`,
            upgradeRefId,
            nowIso
          )
          .run()
        return Number(upgRes.meta?.changes ?? 0) > 0 ? upgradeDelta : 0
      }
    }

    return 0
  } catch {
    // Ignore when migrations have not run yet
    return 0
  }
}

export async function syncMonthlySubCredits(
  db: D1Database | undefined,
  twitchId: string,
  isSubscriber: boolean,
  subTier: string | null | undefined,
  login?: string
): Promise<void> {
  await syncSubCycleCredits(db, twitchId, isSubscriber, subTier, login)
}

export async function readCreditBalance(
  db: D1Database | undefined,
  twitchId: string,
  login: string,
  isSubscriber: boolean,
  subTier: string | null | undefined
): Promise<number> {
  if (!db) {
    return resolveSubTierCredits(subTier, isSubscriber)
  }

  const normalizedLoginKey = `login:${login.trim().toLowerCase()}`
  try {
    const row = await db
      .prepare(
        'SELECT COALESCE(SUM(delta), 0) AS balance FROM credit_ledger WHERE twitch_id = ?1 OR twitch_id = ?2'
      )
      .bind(twitchId, normalizedLoginKey)
      .first<{ balance: number }>()

    return Math.max(0, Number(row?.balance ?? 0))
  } catch {
    return resolveSubTierCredits(subTier, isSubscriber)
  }
}

async function resolveBroadcasterId(
  config: ResolvedTwitchConfig,
  accessToken: string
): Promise<string> {
  if (config.broadcasterId) return config.broadcasterId
  if (cachedBroadcasterId) return cachedBroadcasterId

  const broadcasterLookupUrl = new URL(TWITCH_USERS_URL)
  broadcasterLookupUrl.searchParams.set('login', 'samifying')
  const bRes = await fetch(broadcasterLookupUrl.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Client-Id': config.clientId,
    },
  })
  if (bRes.ok) {
    const bData = (await bRes.json()) as TwitchUsersResponse
    const resolved = bData.data?.[0]?.id?.trim() ?? ''
    if (resolved) {
      cachedBroadcasterId = resolved
      return resolved
    }
  }
  return ''
}

async function queryTwitchSubscriptionStatus(
  config: ResolvedTwitchConfig,
  accessToken: string,
  twitchUserId: string
): Promise<{ status: number; isSubscribed: boolean; subTier: string | null }> {
  const targetBroadcasterId = await resolveBroadcasterId(config, accessToken)
  if (!targetBroadcasterId) {
    return { status: 200, isSubscribed: false, subTier: null }
  }

  const subUrl = new URL(TWITCH_USER_SUB_URL)
  subUrl.searchParams.set('broadcaster_id', targetBroadcasterId)
  subUrl.searchParams.set('user_id', twitchUserId)

  const subRes = await fetch(subUrl.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Client-Id': config.clientId,
    },
  })

  if (subRes.status === 200) {
    const subData = (await subRes.json()) as TwitchSubscriptionResponse
    if (Array.isArray(subData.data) && subData.data.length > 0) {
      const subTier = typeof subData.data[0]?.tier === 'string' ? subData.data[0].tier : null
      return { status: 200, isSubscribed: true, subTier }
    }
    return { status: 200, isSubscribed: false, subTier: null }
  }

  if (subRes.status === 404) {
    return { status: 404, isSubscribed: false, subTier: null }
  }

  return { status: subRes.status, isSubscribed: false, subTier: null }
}

async function refreshTwitchAccessToken(
  config: ResolvedTwitchConfig,
  refreshToken: string
): Promise<{ accessToken: string; refreshToken: string; tokenExp: number } | null> {
  const params = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })
  try {
    const res = await fetch(TWITCH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    if (!res.ok) return null
    const data = (await res.json()) as TwitchTokenResponse
    const nextAccess = data.access_token?.trim() ?? ''
    if (!nextAccess) return null
    const nextRefresh = data.refresh_token?.trim() || refreshToken
    const expiresIn =
      typeof data.expires_in === 'number' && Number.isFinite(data.expires_in)
        ? data.expires_in
        : 14_400
    return {
      accessToken: nextAccess,
      refreshToken: nextRefresh,
      tokenExp: Math.floor(Date.now() / 1000) + expiresIn,
    }
  } catch {
    return null
  }
}

async function deriveBroadcasterAesKey(sessionSecret: string): Promise<CryptoKey> {
  const material = new TextEncoder().encode(`samify-broadcaster-v1:${sessionSecret}`)
  const digest = await crypto.subtle.digest('SHA-256', material)
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

async function saveBroadcasterTwitchAuth(
  db: D1Database,
  sessionSecret: string,
  secret: StoredBroadcasterAuthSecret
): Promise<void> {
  await ensureSubCreditCyclesSchema(db)
  const key = await deriveBroadcasterAesKey(sessionSecret)
  const iv = new Uint8Array(12)
  crypto.getRandomValues(iv)
  const plainBytes = new TextEncoder().encode(JSON.stringify(secret))
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes)
  const envelope: StoredBroadcasterAuthEnvelope = {
    v: 1,
    iv: base64UrlEncode(iv),
    ct: base64UrlEncode(new Uint8Array(cipherBuffer)),
    login: secret.login,
    linkedAt: secret.linkedAt,
  }
  const nowIso = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(BROADCASTER_AUTH_SETTING_KEY, JSON.stringify(envelope), nowIso)
    .run()
}

async function loadBroadcasterTwitchAuth(
  db: D1Database,
  sessionSecret: string
): Promise<StoredBroadcasterAuthSecret | null> {
  try {
    const row = await db
      .prepare('SELECT value FROM site_settings WHERE key = ?1 LIMIT 1')
      .bind(BROADCASTER_AUTH_SETTING_KEY)
      .first<{ value: string }>()
    if (!row?.value) return null
    const envObj = JSON.parse(row.value) as Partial<StoredBroadcasterAuthEnvelope>
    if (envObj.v !== 1 || typeof envObj.iv !== 'string' || typeof envObj.ct !== 'string') {
      return null
    }
    const ivBytes = base64UrlDecode(envObj.iv)
    const ctBytes = base64UrlDecode(envObj.ct)
    if (!ivBytes || ivBytes.byteLength !== 12 || !ctBytes) return null
    const key = await deriveBroadcasterAesKey(sessionSecret)
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, key, ctBytes)
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as StoredBroadcasterAuthSecret
    if (!parsed?.broadcasterId || !parsed?.refreshToken) return null
    return parsed
  } catch {
    return null
  }
}

export async function getBroadcasterSyncStatus(
  db: D1Database | undefined
): Promise<BroadcasterSyncStatus> {
  if (!db) {
    return {
      connected: false,
      broadcasterLogin: null,
      linkedAt: null,
      lastSyncedAt: null,
      activeSubCount: null,
    }
  }
  try {
    const [authRow, metaRow] = await Promise.all([
      db
        .prepare('SELECT value FROM site_settings WHERE key = ?1 LIMIT 1')
        .bind(BROADCASTER_AUTH_SETTING_KEY)
        .first<{ value: string }>(),
      db
        .prepare('SELECT value FROM site_settings WHERE key = ?1 LIMIT 1')
        .bind(BROADCASTER_SYNC_META_KEY)
        .first<{ value: string }>(),
    ])

    let broadcasterLogin: string | null = null
    let linkedAt: string | null = null
    let connected = false
    if (authRow?.value) {
      const parsed = JSON.parse(authRow.value) as Partial<StoredBroadcasterAuthEnvelope>
      if (parsed.v === 1 && typeof parsed.ct === 'string') {
        connected = true
        broadcasterLogin = typeof parsed.login === 'string' ? parsed.login : 'samifying'
        linkedAt = typeof parsed.linkedAt === 'string' ? parsed.linkedAt : null
      }
    }

    let lastSyncedAt: string | null = null
    let activeSubCount: number | null = null
    if (metaRow?.value) {
      const meta = JSON.parse(metaRow.value) as Partial<StoredBroadcasterSyncMeta>
      if (typeof meta.lastSyncedAt === 'string') lastSyncedAt = meta.lastSyncedAt
      if (typeof meta.activeSubCount === 'number') activeSubCount = meta.activeSubCount
    }

    return {
      connected,
      broadcasterLogin,
      linkedAt,
      lastSyncedAt,
      activeSubCount,
    }
  } catch {
    return {
      connected: false,
      broadcasterLogin: null,
      linkedAt: null,
      lastSyncedAt: null,
      activeSubCount: null,
    }
  }
}

export async function runBroadcasterSubSync(env: WorkerEnv): Promise<{
  ok: boolean
  activeSubCount: number
  mintedCreditsTotal: number
  status: BroadcasterSyncStatus
  error?: string
}> {
  const config = resolveTwitchConfig(env)
  const db = env.DB
  if (!config || !db) {
    return {
      ok: false,
      activeSubCount: 0,
      mintedCreditsTotal: 0,
      status: await getBroadcasterSyncStatus(db),
      error: 'Twitch OAuth or D1 storage is not configured.',
    }
  }

  await ensureSubCreditCyclesSchema(db)
  const stored = await loadBroadcasterTwitchAuth(db, config.sessionSecret)
  if (!stored) {
    return {
      ok: false,
      activeSubCount: 0,
      mintedCreditsTotal: 0,
      status: await getBroadcasterSyncStatus(db),
      error: 'Broadcaster Twitch account is not linked yet.',
    }
  }

  const nowSeconds = Math.floor(Date.now() / 1000)
  let accessToken = stored.accessToken
  let refreshToken = stored.refreshToken
  let tokenExp = stored.tokenExp

  if (!accessToken || nowSeconds >= tokenExp - 120) {
    const refreshed = await refreshTwitchAccessToken(config, refreshToken)
    if (!refreshed) {
      return {
        ok: false,
        activeSubCount: 0,
        mintedCreditsTotal: 0,
        status: await getBroadcasterSyncStatus(db),
        error: 'Broadcaster Twitch token expired; please re-link Samifying.',
      }
    }
    accessToken = refreshed.accessToken
    refreshToken = refreshed.refreshToken
    tokenExp = refreshed.tokenExp
    await saveBroadcasterTwitchAuth(db, config.sessionSecret, {
      ...stored,
      accessToken,
      refreshToken,
      tokenExp,
    })
  }

  const fetchSubsPage = async (cursor?: string): Promise<Response> => {
    const subUrl = new URL(TWITCH_BROADCASTER_SUBS_URL)
    subUrl.searchParams.set('broadcaster_id', stored.broadcasterId)
    subUrl.searchParams.set('first', '100')
    if (cursor) subUrl.searchParams.set('after', cursor)
    return fetch(subUrl.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Client-Id': config.clientId,
      },
    })
  }

  let firstRes = await fetchSubsPage()
  if (firstRes.status === 401) {
    const refreshed = await refreshTwitchAccessToken(config, refreshToken)
    if (!refreshed) {
      return {
        ok: false,
        activeSubCount: 0,
        mintedCreditsTotal: 0,
        status: await getBroadcasterSyncStatus(db),
        error: 'Broadcaster Twitch authorization revoked; please re-link Samifying.',
      }
    }
    accessToken = refreshed.accessToken
    refreshToken = refreshed.refreshToken
    tokenExp = refreshed.tokenExp
    await saveBroadcasterTwitchAuth(db, config.sessionSecret, {
      ...stored,
      accessToken,
      refreshToken,
      tokenExp,
    })
    firstRes = await fetchSubsPage()
  }

  if (!firstRes.ok) {
    return {
      ok: false,
      activeSubCount: 0,
      mintedCreditsTotal: 0,
      status: await getBroadcasterSyncStatus(db),
      error: `Twitch Helix subscriptions returned HTTP ${firstRes.status}.`,
    }
  }

  const activeSubs = new Map<string, { login: string; tier: string }>()
  let pageRes: Response | null = firstRes
  let pageCount = 0

  while (pageRes && pageCount < 50) {
    pageCount++
    const body = (await pageRes.json()) as TwitchBroadcasterSubscriptionsResponse
    for (const item of body.data ?? []) {
      const uid = item.user_id?.trim() ?? ''
      const ulogin = item.user_login?.trim().toLowerCase() ?? ''
      if (!uid) continue
      if (isTwitchUserAdmin(uid, env, ulogin)) continue
      activeSubs.set(uid, {
        login: ulogin,
        tier: typeof item.tier === 'string' ? item.tier : '1000',
      })
    }
    const nextCursor = body.pagination?.cursor?.trim()
    if (!nextCursor || (body.data?.length ?? 0) === 0) {
      break
    }
    const nextRes = await fetchSubsPage(nextCursor)
    if (!nextRes.ok) break
    pageRes = nextRes
  }

  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  let mintedCreditsTotal = 0

  for (const [uid, info] of activeSubs) {
    const minted = await syncSubCycleCredits(db, uid, true, info.tier, info.login, nowMs)
    mintedCreditsTotal += minted
  }

  // Mark any previously active cycle rows that disappeared from Sami's active sub list as lapsed
  const prevActiveRows = await db
    .prepare('SELECT twitch_id FROM sub_credit_cycles WHERE is_currently_sub = 1')
    .all<{ twitch_id: string }>()

  const lapsedStatements: D1PreparedStatement[] = []
  for (const row of prevActiveRows.results ?? []) {
    if (!activeSubs.has(row.twitch_id)) {
      lapsedStatements.push(
        db
          .prepare(
            'UPDATE sub_credit_cycles SET is_currently_sub = 0, updated_at = ?1 WHERE twitch_id = ?2'
          )
          .bind(nowIso, row.twitch_id)
      )
    }
  }
  for (let i = 0; i < lapsedStatements.length; i += 50) {
    await db.batch(lapsedStatements.slice(i, i + 50))
  }

  const meta: StoredBroadcasterSyncMeta = {
    lastSyncedAt: nowIso,
    activeSubCount: activeSubs.size,
    mintedCreditsTotal,
  }
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(BROADCASTER_SYNC_META_KEY, JSON.stringify(meta), nowIso)
    .run()

  return {
    ok: true,
    activeSubCount: activeSubs.size,
    mintedCreditsTotal,
    status: await getBroadcasterSyncStatus(db),
  }
}

async function maybeAutoSyncTwitchSubscription(
  request: Request,
  env: WorkerEnv,
  decoded: SessionTokenPayload,
  nowSeconds: number
): Promise<{ payload: SessionTokenPayload; setCookieHeader?: string }> {
  const config = resolveTwitchConfig(env)
  if (!config || isTwitchUserAdmin(decoded.user.id, env, decoded.user.login)) {
    return { payload: decoded }
  }

  const lastChecked = decoded.checkedAt ?? decoded.iat
  const url = new URL(request.url)
  const explicitRecheck = url.searchParams.get('recheck') === '1'
  const shouldRecheck =
    nowSeconds - lastChecked >= SESSION_SUB_RECHECK_SECONDS ||
    (explicitRecheck && nowSeconds - lastChecked >= 10) ||
    (!decoded.isSubscriber && nowSeconds - lastChecked >= 120)

  if (!shouldRecheck) {
    return { payload: decoded }
  }

  let accessToken = decoded.accessToken?.trim() ?? ''
  let refreshToken = decoded.refreshToken?.trim() ?? ''
  let tokenExp = decoded.tokenExp

  if (!accessToken && !refreshToken) {
    return { payload: decoded }
  }

  if ((!accessToken || (typeof tokenExp === 'number' && nowSeconds >= tokenExp - 60)) && refreshToken) {
    const refreshed = await refreshTwitchAccessToken(config, refreshToken)
    if (refreshed) {
      accessToken = refreshed.accessToken
      refreshToken = refreshed.refreshToken
      tokenExp = refreshed.tokenExp
    }
  }

  if (!accessToken) {
    return { payload: decoded }
  }

  let check = await queryTwitchSubscriptionStatus(config, accessToken, decoded.user.id)
  if (check.status === 401 && refreshToken) {
    const refreshed = await refreshTwitchAccessToken(config, refreshToken)
    if (refreshed) {
      accessToken = refreshed.accessToken
      refreshToken = refreshed.refreshToken
      tokenExp = refreshed.tokenExp
      check = await queryTwitchSubscriptionStatus(config, accessToken, decoded.user.id)
    }
  }

  if (check.status !== 200 && check.status !== 404) {
    return { payload: decoded }
  }

  await syncSubCycleCredits(
    env.DB,
    decoded.user.id,
    check.isSubscribed,
    check.subTier,
    decoded.user.login
  )

  if (
    env.DB &&
    (check.isSubscribed !== decoded.isSubscriber || check.subTier !== decoded.subTier)
  ) {
    try {
      await env.DB
        .prepare(
          'UPDATE users SET last_sub_tier = ?1, is_subscribed = ?2, updated_at = ?3 WHERE twitch_id = ?4'
        )
        .bind(check.subTier, check.isSubscribed ? 1 : 0, new Date().toISOString(), decoded.user.id)
        .run()
    } catch {
      // Ignore D1 update error
    }
  }

  const nextPayload: SessionTokenPayload = {
    ...decoded,
    isSubscriber: check.isSubscribed,
    subTier: check.subTier,
    checkedAt: nowSeconds,
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(typeof tokenExp === 'number' ? { tokenExp } : {}),
  }

  const remainingTtl = Math.max(60, nextPayload.exp - nowSeconds)
  const signedToken = await signPayload(nextPayload, config.sessionSecret)
  const isSecure = url.protocol === 'https:'
  const setCookieHeader = serializeCookie(SESSION_COOKIE_NAME, signedToken, remainingTtl, isSecure)

  return { payload: nextPayload, setCookieHeader }
}

export async function getAuthSessionWithCookie(
  request: Request,
  env: WorkerEnv,
  allowAutoSync = false
): Promise<{ session: AuthSessionResponse; setCookieHeader?: string }> {
  const configured = Boolean(resolveTwitchConfig(env))
  const storageConfigured = Boolean(env.DB && env.SKIN_TEMPLATES)
  const sessionSecret = env.SESSION_SECRET?.trim() ?? ''
  const accessMode = await getSiteAccessMode(env.DB, configured)

  const unauthenticated: AuthSessionResponse = {
    configured,
    authenticated: false,
    user: null,
    role: 'user',
    isSubscriber: false,
    subTier: null,
    credits: 0,
    isAdmin: false,
    isArtist: false,
    accessMode,
    siteUnlocked: accessMode === 'public',
    storageConfigured,
  }

  if (!sessionSecret) {
    return { session: unauthenticated }
  }

  const cookies = parseCookies(request.headers.get('Cookie'))
  const rawToken = cookies.get(SESSION_COOKIE_NAME)
  if (!rawToken) {
    return { session: unauthenticated }
  }

  const nowSeconds = Math.floor(Date.now() / 1000)
  const decoded = await verifySignedPayload<unknown>(rawToken, sessionSecret)
  if (!isValidSessionPayload(decoded, nowSeconds)) {
    return { session: unauthenticated }
  }

  let activePayload = decoded
  let setCookieHeader: string | undefined
  if (allowAutoSync) {
    const synced = await maybeAutoSyncTwitchSubscription(request, env, decoded, nowSeconds)
    activePayload = synced.payload
    setCookieHeader = synced.setCookieHeader
  }

  const role = await resolveUserRole(env.DB, activePayload.user.id, activePayload.user.login, env)
  const isAdmin = role === 'admin'
  const isArtist = role === 'artist'
  const isHardcodedStaff = isTwitchUserAdmin(activePayload.user.id, env, activePayload.user.login)
  const effectiveSub = activePayload.isSubscriber || isHardcodedStaff
  const credits = await readCreditBalance(
    env.DB,
    activePayload.user.id,
    activePayload.user.login,
    effectiveSub,
    activePayload.subTier
  )
  const siteUnlocked =
    accessMode === 'public' ||
    isAdmin ||
    isArtist ||
    (accessMode === 'subscribers' && effectiveSub)

  return {
    session: {
      configured,
      authenticated: true,
      user: activePayload.user,
      role,
      isSubscriber: effectiveSub,
      subTier: activePayload.subTier,
      credits,
      isAdmin,
      isArtist,
      accessMode,
      siteUnlocked,
      storageConfigured,
    },
    ...(setCookieHeader ? { setCookieHeader } : {}),
  }
}

export async function getAuthSession(
  request: Request,
  env: WorkerEnv
): Promise<AuthSessionResponse> {
  const { session } = await getAuthSessionWithCookie(request, env, false)
  return session
}

export async function handleTwitchLogin(request: Request, env: WorkerEnv): Promise<Response> {
  const config = resolveTwitchConfig(env)
  if (!config) {
    return jsonResponse(
      {
        error:
          'Twitch OAuth is not configured yet. Set TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET, TWITCH_BROADCASTER_ID, and SESSION_SECRET.',
      },
      503
    )
  }

  const url = new URL(request.url)
  if (url.hostname.endsWith('.workers.dev')) {
    const headers = new Headers(API_SECURITY_HEADERS)
    headers.set('Location', `https://samify.ing${url.pathname}${url.search}`)
    return new Response(null, { status: 302, headers })
  }
  const isSecure = url.protocol === 'https:'
  const redirectUri = `${url.origin}/api/auth/twitch/callback`
  const returnTo = sanitizeReturnToPath(url.searchParams.get('returnTo'))
  const wantBroadcaster = url.searchParams.get('broadcaster') === '1'
  const state = generateOAuthState()
  const nowSeconds = Math.floor(Date.now() / 1000)

  const statePayload: OAuthStatePayload = {
    v: 1,
    state,
    exp: nowSeconds + OAUTH_STATE_MAX_AGE_SECONDS,
    returnTo,
    ...(wantBroadcaster ? { broadcaster: true } : {}),
  }
  const signedStateToken = await signPayload(statePayload, config.sessionSecret)

  const authorizeUrl = new URL(TWITCH_AUTHORIZE_URL)
  authorizeUrl.searchParams.set('response_type', 'code')
  authorizeUrl.searchParams.set('client_id', config.clientId)
  authorizeUrl.searchParams.set('redirect_uri', redirectUri)
  authorizeUrl.searchParams.set(
    'scope',
    wantBroadcaster
      ? 'user:read:subscriptions channel:read:subscriptions'
      : 'user:read:subscriptions'
  )
  authorizeUrl.searchParams.set('state', state)

  const headers = new Headers(API_SECURITY_HEADERS)
  headers.set('Location', authorizeUrl.toString())
  headers.append(
    'Set-Cookie',
    serializeCookie(OAUTH_STATE_COOKIE_NAME, signedStateToken, OAUTH_STATE_MAX_AGE_SECONDS, isSecure)
  )

  return new Response(null, { status: 302, headers })
}

export async function handleTwitchCallback(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext
): Promise<Response> {
  const config = resolveTwitchConfig(env)
  if (!config) {
    return jsonResponse(
      {
        error:
          'Twitch OAuth is not configured yet. Set TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET, TWITCH_BROADCASTER_ID, and SESSION_SECRET.',
      },
      503
    )
  }

  const url = new URL(request.url)
  const isSecure = url.protocol === 'https:'
  const clearStateCookie = serializeCookie(OAUTH_STATE_COOKIE_NAME, '', 0, isSecure)

  // User declined or cancelled OAuth authorization on Twitch
  const oauthError = url.searchParams.get('error')
  if (oauthError) {
    const headers = new Headers(API_SECURITY_HEADERS)
    headers.set('Location', '/')
    headers.append('Set-Cookie', clearStateCookie)
    return new Response(null, { status: 302, headers })
  }

  const code = url.searchParams.get('code')?.trim() ?? ''
  const stateParam = url.searchParams.get('state')?.trim() ?? ''
  if (!code || !stateParam) {
    return jsonResponse(
      { error: 'Missing OAuth code or state parameter.' },
      400,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const cookies = parseCookies(request.headers.get('Cookie'))
  const rawStateCookie = cookies.get(OAUTH_STATE_COOKIE_NAME)
  if (!rawStateCookie) {
    return jsonResponse(
      { error: 'Missing OAuth state cookie. Please try signing in again.' },
      400,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const nowSeconds = Math.floor(Date.now() / 1000)
  const verifiedState = await verifySignedPayload<unknown>(rawStateCookie, config.sessionSecret)
  if (!isValidOAuthStatePayload(verifiedState, nowSeconds)) {
    return jsonResponse(
      { error: 'Invalid or expired OAuth state cookie. Please try signing in again.' },
      400,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const stateMatches = await timingSafeEqualStrings(stateParam, verifiedState.state)
  if (!stateMatches) {
    return jsonResponse(
      { error: 'OAuth CSRF state mismatch.' },
      400,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const redirectUri = `${url.origin}/api/auth/twitch/callback`
  const tokenParams = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  })

  const tokenRes = await fetch(TWITCH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenParams.toString(),
  })

  if (!tokenRes.ok) {
    console.error(
      JSON.stringify({
        message: 'twitch oauth token exchange failed',
        status: tokenRes.status,
      })
    )
    return jsonResponse(
      { error: 'Failed to exchange Twitch authorization code.' },
      502,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const tokenData = (await tokenRes.json()) as TwitchTokenResponse
  const accessToken = tokenData.access_token?.trim() ?? ''
  const refreshToken = tokenData.refresh_token?.trim() ?? ''
  const tokenExp =
    typeof tokenData.expires_in === 'number' && Number.isFinite(tokenData.expires_in)
      ? nowSeconds + tokenData.expires_in
      : nowSeconds + 14_400
  if (!accessToken) {
    return jsonResponse(
      { error: 'Twitch token response did not include an access token.' },
      502,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const helixHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Client-Id': config.clientId,
  }

  const userRes = await fetch(TWITCH_USERS_URL, { headers: helixHeaders })
  if (!userRes.ok) {
    console.error(
      JSON.stringify({
        message: 'twitch helix users fetch failed',
        status: userRes.status,
      })
    )
    return jsonResponse(
      { error: 'Failed to load Twitch user profile.' },
      502,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  const userData = (await userRes.json()) as TwitchUsersResponse
  const twitchUser = userData.data?.[0]
  const twitchId = twitchUser?.id?.trim() ?? ''
  const login = twitchUser?.login?.trim() ?? ''
  const displayName = twitchUser?.display_name?.trim() || login
  const avatarUrl = twitchUser?.profile_image_url?.trim() || undefined

  if (!twitchId || !login) {
    return jsonResponse(
      { error: 'Twitch returned an incomplete user profile.' },
      502,
      { 'Set-Cookie': clearStateCookie }
    )
  }

  let isSubscribed = false
  let subTier: string | null = null

  if (isTwitchUserAdmin(twitchId, env, login)) {
    // Hardcoded admins (samifying, bompi_me, broadcaster) always have full access
    isSubscribed = true
    subTier = 'broadcaster'
  } else {
    const check = await queryTwitchSubscriptionStatus(config, accessToken, twitchId)
    if (check.status === 200 || check.status === 404) {
      isSubscribed = check.isSubscribed
      subTier = check.subTier
    } else {
      console.error(
        JSON.stringify({
          message: 'twitch helix subscription check failed',
          status: check.status,
          twitchId,
        })
      )
      return jsonResponse(
        { error: 'Unable to verify Twitch channel subscription status right now.' },
        check.status === 429 || check.status >= 500 ? 503 : 502,
        { 'Set-Cookie': clearStateCookie }
      )
    }
  }

  const db = env.DB
  if (db) {
    await claimPreAssignedUserRecords(db, twitchId, login)
    if (!isTwitchUserAdmin(twitchId, env, login)) {
      await syncSubCycleCredits(db, twitchId, isSubscribed, subTier, login)
    }

    const isBroadcasterOwner =
      login.toLowerCase() === 'samifying' ||
      Boolean(config.broadcasterId && twitchId === config.broadcasterId)
    if (verifiedState.broadcaster && isBroadcasterOwner && refreshToken) {
      await saveBroadcasterTwitchAuth(db, config.sessionSecret, {
        broadcasterId: twitchId,
        login: login.toLowerCase(),
        accessToken,
        refreshToken,
        tokenExp,
        linkedAt: new Date().toISOString(),
      })
      ctx.waitUntil(runBroadcasterSubSync(env).catch(() => undefined))
    }

    const updatedAt = new Date().toISOString()
    ctx.waitUntil(
      (async () => {
        try {
          await db
            .prepare(
              `INSERT INTO users (twitch_id, login, display_name, avatar_url, last_sub_tier, is_subscribed, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
               ON CONFLICT(twitch_id) DO UPDATE SET
                 login = excluded.login,
                 display_name = excluded.display_name,
                 avatar_url = excluded.avatar_url,
                 last_sub_tier = excluded.last_sub_tier,
                 is_subscribed = excluded.is_subscribed,
                 updated_at = excluded.updated_at`
            )
            .bind(
              twitchId,
              login,
              displayName,
              avatarUrl ?? null,
              subTier,
              isSubscribed ? 1 : 0,
              updatedAt
            )
            .run()
        } catch (err) {
          console.error(
            JSON.stringify({
              message: 'failed to upsert twitch user in D1',
              twitchId,
              error: err instanceof Error ? err.message : String(err),
            })
          )
        }
      })()
    )
  }

  const sessionUser: AuthUserSummary = {
    id: twitchId,
    login,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
  }

  const sessionPayload: SessionTokenPayload = {
    v: 1,
    user: sessionUser,
    isSubscriber: isSubscribed,
    subTier,
    iat: nowSeconds,
    exp: nowSeconds + SESSION_MAX_AGE_SECONDS,
    checkedAt: nowSeconds,
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    tokenExp,
  }
  const signedSessionToken = await signPayload(sessionPayload, config.sessionSecret)

  const safeDestination = sanitizeReturnToPath(verifiedState.returnTo)
  const headers = new Headers(API_SECURITY_HEADERS)
  headers.set('Location', safeDestination)
  headers.append('Set-Cookie', clearStateCookie)
  headers.append(
    'Set-Cookie',
    serializeCookie(SESSION_COOKIE_NAME, signedSessionToken, SESSION_MAX_AGE_SECONDS, isSecure)
  )

  return new Response(null, { status: 302, headers })
}

export function handleLogout(request: Request): Response {
  const url = new URL(request.url)
  const isSecure = url.protocol === 'https:'
  const clearSessionCookie = serializeCookie(SESSION_COOKIE_NAME, '', 0, isSecure)
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie })
}
