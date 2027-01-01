import {
  DEFAULT_SKIN_ID,
  getSkinById,
  isSiteAccessMode,
  isStandardSkin,
  type SiteAccessMode,
  type SkinsApiResponse,
  type UserRole,
} from '../shared/skins'
import {
  getAuthSession,
  getAuthSessionWithCookie,
  getBroadcasterSyncStatus,
  getSiteAccessMode,
  handleLogout,
  handleTwitchCallback,
  handleTwitchLogin,
  listStaffRoleMembers,
  runBroadcasterSubSync,
  setSiteAccessMode,
  updateStaffRoleMember,
} from './auth'
import {
  handleAdminDeleteSkin,
  handleAdminUploadSkin,
  handleServeSharedHorn,
  handleServeSkinTexture,
  listMergedCatalog,
  listMergedSkins,
} from './skins'
import { jsonResponse, type WorkerEnv } from './types'
import { computeConfigHash, readGarageConfig, type GarageEntry } from '../shared/garage'

const SKIN_TEXTURE_4K_ROUTE = /^\/api\/skins\/([^/]+)\/textures\/4k\/([^/]+)$/
const SKIN_TEXTURE_1K_ROUTE = /^\/api\/skins\/([^/]+)\/textures\/1k\/([^/]+)$/
const SKIN_TEXTURE_2K_ROUTE = /^\/api\/skins\/([^/]+)\/textures\/([^/]+)$/
const ACTIVE_MAP_CACHE_TTL_MS = 30_000

let cachedActiveMap: { value: unknown; expiresAt: number } | null = null

async function readActiveMapMeta(env: WorkerEnv): Promise<unknown> {
  const now = Date.now()
  if (cachedActiveMap && cachedActiveMap.expiresAt > now) {
    return cachedActiveMap.value
  }

  if (env.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT value FROM site_settings WHERE key = 'active_map_meta' LIMIT 1")
        .first<{ value: string }>()
      if (row?.value) {
        const parsed = JSON.parse(row.value) as unknown
        cachedActiveMap = { value: parsed, expiresAt: now + ACTIVE_MAP_CACHE_TTL_MS }
        return parsed
      }
    } catch {
      // Fall back to R2 below
    }
  }

  if (env.SKIN_TEMPLATES) {
    try {
      const obj = await env.SKIN_TEMPLATES.get('maps/active.json')
      if (obj) {
        const activeMap = await obj.json()
        cachedActiveMap = { value: activeMap, expiresAt: now + ACTIVE_MAP_CACHE_TTL_MS }
        return activeMap
      }
    } catch {
      // Ignore R2 errors
    }
  }

  cachedActiveMap = { value: null, expiresAt: now + ACTIVE_MAP_CACHE_TTL_MS }
  return null
}

async function writeActiveMapMeta(
  env: WorkerEnv,
  savedMeta: Record<string, unknown>
): Promise<void> {
  const serialized = JSON.stringify(savedMeta, null, 2)
  const nowIso = new Date().toISOString()

  if (env.DB) {
    await env.DB
      .prepare(
        `INSERT INTO site_settings (key, value, updated_at)
         VALUES ('active_map_meta', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(serialized, nowIso)
      .run()
  }

  if (env.SKIN_TEMPLATES) {
    await env.SKIN_TEMPLATES.put('maps/active.json', serialized, {
      httpMetadata: { contentType: 'application/json' },
    })
  }

  cachedActiveMap = { value: savedMeta, expiresAt: Date.now() + ACTIVE_MAP_CACHE_TTL_MS }
}

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

async function handleApiRequest(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext,
  url: URL
): Promise<Response> {
  const { method } = request
  const { pathname } = url

  if (method === 'GET' && pathname === '/api/health') {
    const skins = await listMergedSkins(env)
    return jsonResponse({
      status: 'ok',
      service: 'samify-ing',
      runtime: 'cloudflare-workers',
      skinCount: skins.length,
      storageConfigured: Boolean(env.DB && env.SKIN_TEMPLATES),
    })
  }

  if (method === 'GET' && pathname === '/api/auth/session') {
    const { session, setCookieHeader } = await getAuthSessionWithCookie(request, env, true)
    return jsonResponse(
      session,
      200,
      setCookieHeader ? { 'Set-Cookie': setCookieHeader } : undefined
    )
  }

  if (method === 'GET' && pathname === '/api/auth/twitch/login') {
    return handleTwitchLogin(request, env)
  }

  if (method === 'GET' && pathname === '/api/auth/twitch/callback') {
    return handleTwitchCallback(request, env, ctx)
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    return handleLogout(request)
  }

  if (method === 'GET' && pathname === '/api/skins') {
    const isLocalDev = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    if (!isLocalDev) {
      const session = await getAuthSession(request, env)
      if (session.configured && session.siteUnlocked === false) {
        return jsonResponse({ error: 'Access restricted.' }, 403)
      }
    }
    const { skins, standardFamilies } = await listMergedCatalog(env)
    const defaultSkinId = skins[0]?.id ?? DEFAULT_SKIN_ID
    const responseBody: SkinsApiResponse = {
      defaultSkinId,
      skins,
      standardFamilies,
    }
    return jsonResponse(responseBody)
  }

  if (method === 'GET') {
    if (pathname === '/api/skins/std-shared/horn.wav') {
      return handleServeSharedHorn(request, env, ctx)
    }

    const match4k = SKIN_TEXTURE_4K_ROUTE.exec(pathname)
    if (match4k) {
      const skinId = safeDecodeSegment(match4k[1])
      const fileName = safeDecodeSegment(match4k[2])
      if (!skinId || !fileName) {
        return jsonResponse({ error: 'Malformed texture path.' }, 400)
      }
      return handleServeSkinTexture(request, env, ctx, skinId, '4k/', fileName)
    }

    const match1k = SKIN_TEXTURE_1K_ROUTE.exec(pathname)
    if (match1k) {
      const skinId = safeDecodeSegment(match1k[1])
      const fileName = safeDecodeSegment(match1k[2])
      if (!skinId || !fileName) {
        return jsonResponse({ error: 'Malformed texture path.' }, 400)
      }
      return handleServeSkinTexture(request, env, ctx, skinId, '1k/', fileName)
    }

    const match2k = SKIN_TEXTURE_2K_ROUTE.exec(pathname)
    if (match2k) {
      const skinId = safeDecodeSegment(match2k[1])
      const fileName = safeDecodeSegment(match2k[2])
      if (!skinId || !fileName) {
        return jsonResponse({ error: 'Malformed texture path.' }, 400)
      }
      return handleServeSkinTexture(request, env, ctx, skinId, '', fileName)
    }
  }

  if (method === 'POST' && pathname === '/api/admin/skins') {
    return handleAdminUploadSkin(request, env)
  }

  if (method === 'DELETE' && pathname.startsWith('/api/admin/skins/')) {
    const rawId = pathname.slice('/api/admin/skins/'.length)
    const skinId = safeDecodeSegment(rawId)
    if (!skinId) {
      return jsonResponse({ error: 'Invalid skin ID.' }, 400)
    }
    return handleAdminDeleteSkin(request, env, skinId)
  }

  if (method === 'GET' && pathname === '/api/maps') {
    const isLocalDev = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    if (!isLocalDev) {
      const session = await getAuthSession(request, env)
      if (session.configured && session.siteUnlocked === false) {
        return jsonResponse({ error: 'Access restricted.' }, 403)
      }
    }
    const activeMap = await readActiveMapMeta(env)
    return jsonResponse({ activeMap })
  }

  if (method === 'GET' && pathname.startsWith('/api/maps/') && pathname.endsWith('/map.glb')) {
    if (!env.SKIN_TEMPLATES) {
      return jsonResponse({ error: 'R2 storage not configured.' }, 404)
    }
    const parts = pathname.split('/')
    const mapId = safeDecodeSegment(parts[3] ?? '')
    if (!mapId) {
      return jsonResponse({ error: 'Invalid map ID.' }, 400)
    }

    const cache = caches.default
    const cacheKey = new Request(request.url, { method: 'GET' })
    const cached = await cache.match(cacheKey)
    if (cached) {
      return cached
    }

    const obj = await env.SKIN_TEMPLATES.get(`maps/${mapId}/map.glb`)
    if (!obj) {
      return jsonResponse({ error: 'Map GLB not found.' }, 404)
    }
    const response = new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': 'model/gltf-binary',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        ETag: obj.httpEtag,
        'Content-Length': String(obj.size),
      },
    })
    ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => undefined))
    return response
  }

  if (method === 'POST' && pathname === '/api/admin/map') {
    const session = await getAuthSession(request, env)
    if (!session.authenticated || !session.isAdmin) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }
    if (!env.SKIN_TEMPLATES) {
      return jsonResponse({ error: 'R2 storage is not configured.' }, 503)
    }
    const formData = await request.formData()
    const glbFile = formData.get('glb')
    const metaRaw = formData.get('meta')
    if (!(glbFile instanceof File) || typeof metaRaw !== 'string') {
      return jsonResponse({ error: 'Expected glb file and meta JSON.' }, 400)
    }
    let meta: Record<string, unknown>
    try {
      meta = JSON.parse(metaRaw) as Record<string, unknown>
    } catch {
      return jsonResponse({ error: 'Invalid meta JSON.' }, 400)
    }
    const rawId = typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : `map-${Date.now()}`
    const safeId = rawId.toLowerCase().replace(/[^a-z0-9-_]/g, '-')
    const glbKey = `maps/${safeId}/map.glb`
    await env.SKIN_TEMPLATES.put(glbKey, glbFile.stream(), {
      httpMetadata: { contentType: 'model/gltf-binary' },
    })
    const mapUrl = `/api/maps/${encodeURIComponent(safeId)}/map.glb`
    await caches.default
      .delete(new Request(`${url.origin}${mapUrl}`, { method: 'GET' }))
      .catch(() => false)

    const savedMeta = {
      ...meta,
      id: safeId,
      mapUrl,
    }
    await writeActiveMapMeta(env, savedMeta)
    return jsonResponse({ map: savedMeta })
  }

  if (method === 'POST' && pathname === '/api/admin/map/meta') {
    const session = await getAuthSession(request, env)
    const isLocalDevUnconfigured =
      !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }
    if (!env.DB && !env.SKIN_TEMPLATES) {
      return jsonResponse({ error: 'Storage is not configured.' }, 503)
    }
    let body: { meta?: Record<string, unknown> }
    try {
      body = (await request.json()) as { meta?: Record<string, unknown> }
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400)
    }
    if (!body?.meta || typeof body.meta !== 'object') {
      return jsonResponse({ error: 'Expected meta object.' }, 400)
    }
    const savedMeta = {
      ...body.meta,
    }
    await writeActiveMapMeta(env, savedMeta)
    return jsonResponse({ map: savedMeta })
  }

  if (method === 'GET' && pathname === '/api/export/status') {
    const requestedSkinId = url.searchParams.get('skin') ?? DEFAULT_SKIN_ID
    const configHash = url.searchParams.get('configHash')?.trim() ?? ''
    const builtinSkin = getSkinById(requestedSkinId)
    const [skin, session] = await Promise.all([
      builtinSkin
        ? Promise.resolve(builtinSkin)
        : listMergedSkins(env).then((skins) => getSkinById(requestedSkinId, skins)),
      getAuthSession(request, env),
    ])

    if (!skin) {
      return jsonResponse({ error: `Unknown skin '${requestedSkinId}'` }, 404)
    }

    const templateAvailable = true
    const skinIsStandard = isStandardSkin(skin)
    const credits = session.credits ?? 0
    const isStaff = Boolean(session.isAdmin || session.isArtist)

    let alreadyUnlocked = false
    if (skinIsStandard) {
      alreadyUnlocked = Boolean(session.authenticated && (isStaff || session.isSubscriber))
    } else if (env.DB && session.authenticated && session.user && configHash) {
      try {
        const unlockedRow = await env.DB
          .prepare(
            'SELECT id FROM skin_exports WHERE twitch_id = ?1 AND skin_id = ?2 AND config_hash = ?3 LIMIT 1'
          )
          .bind(session.user.id, skin.id, configHash)
          .first<{ id: string }>()
        alreadyUnlocked = Boolean(unlockedRow?.id)
      } catch {
        alreadyUnlocked = false
      }
    }

    let enabled = false
    let reason: string | undefined

    if (!session.configured) {
      reason = "Twitch login isn't configured on this server yet."
    } else if (session.siteUnlocked === false) {
      reason =
        session.accessMode === 'subscribers'
          ? 'Subscribe to Samifying on Twitch to access samify.ing.'
          : 'Private preview — only admins and artists have access right now.'
    } else if (!session.authenticated) {
      reason = 'Sign in with Twitch to download skins.'
    } else if (skinIsStandard) {
      if (!isStaff && !session.isSubscriber) {
        reason = 'Subscribe to Samifying on Twitch to unlock Standard skins.'
      } else {
        enabled = true
      }
    } else if (!isStaff && !alreadyUnlocked && credits <= 0) {
      reason = session.isSubscriber
        ? 'You have 0 download credits remaining.'
        : 'Subscribe to Samifying on Twitch to earn download credits.'
    } else {
      enabled = true
    }

    return jsonResponse({
      enabled,
      skinId: skin.id,
      skinName: skin.name,
      artist: skin.artist,
      authenticated: session.authenticated,
      isSubscriber: session.isSubscriber,
      credits,
      alreadyUnlocked,
      isAdmin: session.isAdmin,
      isArtist: Boolean(session.isArtist),
      storageConfigured: session.storageConfigured,
      templateAvailable,
      ...(reason ? { reason } : {}),
    })
  }

  if (method === 'GET' && pathname === '/api/export/history') {
    const session = await getAuthSession(request, env)
    if (!session.authenticated || !session.user) return jsonResponse({ error: 'Sign in with Twitch.' }, 401)
    if (!session.siteUnlocked) return jsonResponse({ error: 'Studio access required.' }, 403)
    if (!env.DB) return jsonResponse({ error: 'Garage unavailable.' }, 503)

    const { results } = await env.DB.prepare(
      'SELECT skin_id, config_hash, config_json, created_at FROM skin_exports WHERE twitch_id = ?1 ORDER BY created_at DESC'
    ).bind(session.user.id).all<{ skin_id: string; config_hash: string; config_json: string; created_at: string }>()
    const entries: GarageEntry[] = []
    for (const row of results) {
      try {
        const config = readGarageConfig(JSON.parse(row.config_json))
        if (config && computeConfigHash(row.skin_id, config) === row.config_hash) {
          entries.push({ skinId: row.skin_id, config, createdAt: row.created_at })
        }
      } catch {
        // A malformed legacy entry must not hide the rest of the garage.
      }
    }
    return jsonResponse({ entries })
  }

  if (method === 'POST' && pathname === '/api/export/unlock') {
    const session = await getAuthSession(request, env)
    if (!session.authenticated || !session.user) {
      return jsonResponse({ error: 'Sign in with Twitch to download skins.' }, 401)
    }
    if (session.configured && session.siteUnlocked === false) {
      return jsonResponse(
        {
          error:
            session.accessMode === 'subscribers'
              ? 'Subscribe to Samifying on Twitch to access samify.ing.'
              : 'Private preview — only admins and artists have access right now.',
        },
        403
      )
    }

    let body: { skinId?: string; configHash?: string; config?: unknown; onlyIfUnlocked?: boolean }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400)
    }

    const skinId = body.skinId?.trim() ?? ''
    const configHash = body.configHash?.trim() ?? ''
    if (!skinId || !configHash) {
      return jsonResponse({ error: 'Missing skinId or configHash.' }, 400)
    }

    const isStaff = Boolean(session.isAdmin || session.isArtist)
    const targetSkin =
      getSkinById(skinId) ?? getSkinById(skinId, await listMergedSkins(env))

    if (targetSkin && isStandardSkin(targetSkin)) {
      if (!isStaff && !session.isSubscriber) {
        return jsonResponse(
          { error: 'Subscribe to Samifying on Twitch to unlock Standard skins.' },
          403
        )
      }
      return jsonResponse({
        ok: true,
        credits: session.credits ?? 0,
        alreadyUnlocked: true,
      })
    }

    if (!env.DB) {
      if (!isStaff) return jsonResponse({ error: 'Could not verify unlocks. Please try again later.' }, 503)
      return jsonResponse({ ok: true, credits: session.credits ?? 0, alreadyUnlocked: true })
    }

    const twitchId = session.user.id
    const existing = await env.DB
      .prepare(
        'SELECT id FROM skin_exports WHERE twitch_id = ?1 AND skin_id = ?2 AND config_hash = ?3 LIMIT 1'
      )
      .bind(twitchId, skinId, configHash)
      .first<{ id: string }>()

    const config = readGarageConfig(body.config)
    if (existing?.id || isStaff) {
      if (existing?.id && skinId === 'ltw-topo' && config && computeConfigHash(skinId, config) === configHash) {
        const { nameplateAlwaysOn, patternAlwaysOn } = config
        await env.DB.prepare(
          'UPDATE skin_exports SET config_json = json_patch(config_json, ?1) WHERE id = ?2 AND json_valid(config_json)'
        ).bind(JSON.stringify({ nameplateAlwaysOn, patternAlwaysOn }), existing.id).run()
      }
      return jsonResponse({
        ok: true,
        credits: session.credits ?? 0,
        alreadyUnlocked: true,
      })
    }

    if (body.onlyIfUnlocked) {
      return jsonResponse({ error: 'This setup is no longer unlocked. Refresh My Garage.' }, 409)
    }
    if (!targetSkin || !config || computeConfigHash(skinId, config) !== configHash) {
      return jsonResponse({ error: 'Invalid skin setup. Reload the studio and try again.' }, 400)
    }
    const currentCredits = session.credits ?? 0
    if (currentCredits <= 0) {
      return jsonResponse({ error: 'Not enough download credits.' }, 403)
    }

    const nowIso = new Date().toISOString()
    const exportRef = `export:${twitchId}:${skinId}:${configHash}`

    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO credit_ledger (id, twitch_id, delta, reason, reference_id, created_at)
           VALUES (?1, ?2, -1, ?3, ?4, ?5)`
        )
        .bind(crypto.randomUUID(), twitchId, `export_${skinId}`, exportRef, nowIso),
      env.DB
        .prepare(
          `INSERT INTO skin_exports (id, twitch_id, skin_id, config_hash, config_json, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
        )
        .bind(
          crypto.randomUUID(),
          twitchId,
          skinId,
          configHash,
          JSON.stringify(config),
          nowIso
        ),
    ])

    return jsonResponse({
      ok: true,
      credits: Math.max(0, currentCredits - 1),
      alreadyUnlocked: true,
    })
  }

  if (method === 'GET' && pathname === '/api/admin/credits') {
    const session = await getAuthSession(request, env)
    const isLocalDevUnconfigured =
      !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }
    const broadcasterSync = await getBroadcasterSyncStatus(env.DB)
    return jsonResponse({ broadcasterSync })
  }

  if (method === 'POST' && pathname === '/api/admin/credits/sync') {
    const session = await getAuthSession(request, env)
    const isLocalDevUnconfigured =
      !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }
    const result = await runBroadcasterSubSync(env)
    return jsonResponse(result, result.ok ? 200 : 400)
  }

  if (method === 'POST' && pathname === '/api/admin/credits') {
    const session = await getAuthSession(request, env)
    const isLocalDevUnconfigured =
      !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }

    let body: { login?: string; delta?: number }
    try {
      body = (await request.json()) as { login?: string; delta?: number }
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400)
    }

    const rawLogin = body.login?.trim().toLowerCase() ?? ''
    const delta = Number(body.delta ?? 0)
    if (!rawLogin || !Number.isInteger(delta) || delta === 0) {
      return jsonResponse({ error: 'Provide a Twitch username and non-zero credit delta.' }, 400)
    }

    if (!env.DB) {
      return jsonResponse({ ok: true, login: rawLogin, delta, credits: Math.max(0, delta) })
    }

    const matchedUser = await env.DB
      .prepare('SELECT twitch_id, login FROM users WHERE LOWER(login) = ?1 OR twitch_id = ?1 LIMIT 1')
      .bind(rawLogin)
      .first<{ twitch_id: string; login: string }>()

    const targetTwitchKey = matchedUser?.twitch_id ?? `login:${rawLogin}`
    const nowIso = new Date().toISOString()

    await env.DB
      .prepare(
        `INSERT INTO credit_ledger (id, twitch_id, delta, reason, reference_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
      )
      .bind(
        crypto.randomUUID(),
        targetTwitchKey,
        delta,
        'admin_adjustment',
        `admin:${crypto.randomUUID()}`,
        nowIso
      )
      .run()

    const row = await env.DB
      .prepare('SELECT COALESCE(SUM(delta), 0) AS balance FROM credit_ledger WHERE twitch_id = ?1')
      .bind(targetTwitchKey)
      .first<{ balance: number }>()

    return jsonResponse({
      ok: true,
      login: matchedUser?.login ?? rawLogin,
      credits: Math.max(0, Number(row?.balance ?? 0)),
    })
  }

  if (method === 'GET' && pathname === '/api/admin/access') {
    const session = await getAuthSession(request, env)
    const isLocalDevUnconfigured =
      !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }
    const [accessMode, members] = await Promise.all([
      getSiteAccessMode(env.DB, session.configured),
      listStaffRoleMembers(env.DB),
    ])
    return jsonResponse({ accessMode, members })
  }

  if (method === 'POST' && pathname === '/api/admin/access') {
    const session = await getAuthSession(request, env)
    const isLocalDevUnconfigured =
      !session.configured && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    if ((!session.authenticated || !session.isAdmin) && !isLocalDevUnconfigured) {
      return jsonResponse({ error: 'Admin access required.' }, 403)
    }

    let body: { accessMode?: SiteAccessMode; login?: string; role?: UserRole }
    try {
      body = (await request.json()) as {
        accessMode?: SiteAccessMode
        login?: string
        role?: UserRole
      }
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400)
    }

    try {
      if (isSiteAccessMode(body.accessMode)) {
        await setSiteAccessMode(env.DB, body.accessMode)
      }
      if (
        typeof body.login === 'string' &&
        body.login.trim() &&
        (body.role === 'admin' || body.role === 'artist' || body.role === 'user')
      ) {
        await updateStaffRoleMember(env.DB, body.login, body.role)
      }
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to update access settings.' },
        400
      )
    }

    const [accessMode, members] = await Promise.all([
      getSiteAccessMode(env.DB, session.configured),
      listStaffRoleMembers(env.DB),
    ])
    return jsonResponse({ ok: true, accessMode, members })
  }

  return jsonResponse({ error: 'Not found' }, 404)
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApiRequest(request, env, ctx, url)
      } catch (err) {
        console.error(
          JSON.stringify({
            message: 'unhandled worker api error',
            method: request.method,
            path: url.pathname,
            error: err instanceof Error ? err.message : String(err),
          })
        )
        return jsonResponse({ error: 'Internal server error' }, 500)
      }
    }

    return env.ASSETS.fetch(request)
  },

  async scheduled(_controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runBroadcasterSubSync(env).catch((err) => {
        console.error(
          JSON.stringify({
            message: 'scheduled broadcaster sub sync failed',
            error: err instanceof Error ? err.message : String(err),
          })
        )
      })
    )
  },
} satisfies ExportedHandler<WorkerEnv>
