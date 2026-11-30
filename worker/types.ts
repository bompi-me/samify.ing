export type WorkerEnv = Env & {
  DB?: D1Database
  SKIN_TEMPLATES?: R2Bucket
  TWITCH_CLIENT_ID?: string
  TWITCH_CLIENT_SECRET?: string
  TWITCH_BROADCASTER_ID?: string
  ADMIN_TWITCH_IDS?: string
  SESSION_SECRET?: string
}

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Readonly<Record<string, string>>
): Response {
  const headers = new Headers(API_SECURITY_HEADERS)
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers.set(key, value)
    }
  }
  return Response.json(body, { status, headers })
}
