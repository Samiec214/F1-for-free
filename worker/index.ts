/**
 * Cloudflare Worker „app”: statyczna strona (assets) + serwer powiadomień push.
 * /api/push/* obsługuje ten kod; wszystko inne idzie prosto do plików strony.
 * Cron (wrangler.jsonc → triggers) co minutę sprawdza harmonogram i wysyła przypomnienia.
 */
import { handleApi, runCron, type Env } from './push'

interface Ctx {
  waitUntil(p: Promise<unknown>): void
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname.startsWith('/api/push')) {
      try {
        return await handleApi(req, env)
      } catch {
        return new Response(JSON.stringify({ error: 'Błąd serwera' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
      }
    }
    if (!env.ASSETS) return new Response('Not found', { status: 404 })
    return env.ASSETS.fetch(req)
  },
  async scheduled(_event: unknown, env: Env, ctx: Ctx) {
    ctx.waitUntil(runCron(env))
  },
}
