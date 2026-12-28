import { createHash, timingSafeEqual } from 'node:crypto'

const digest = (value) => createHash('sha256').update(value).digest()

// Fly terminates TLS. Only the explicitly configured public host is accepted.
export function hostedAccess({
  FLY_APP_NAME: app,
  KC_PASSWORD: password,
  KC_MCP_TOKENS: list,
}) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(app ?? ''))
    throw Error('Set FLY_APP_NAME')
  const tokens = list?.split(',') ?? []
  const secrets = [password, ...tokens]
  if (
    !tokens.length ||
    secrets.some((s) => !/^[A-Za-z0-9_-]{32,128}$/.test(s ?? '')) ||
    new Set(secrets).size !== secrets.length
  )
    throw Error(
      'Set distinct random KC_PASSWORD and comma-separated KC_MCP_TOKENS (32–128 URL-safe characters each)',
    )
  const host = app + '.fly.dev'
  const browser = digest(
    'Basic ' + Buffer.from('admin:' + password).toString('base64'),
  )
  const devices = tokens.map((t) => digest('Bearer ' + t))
  return (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.set('Strict-Transport-Security', 'max-age=31536000')
    res.set('X-Content-Type-Options', 'nosniff')
    const origin = 'https://' + host
    if (
      req.headers.host !== host ||
      req.get('X-Forwarded-Proto') !== 'https' ||
      (req.headers.origin !== undefined && req.headers.origin !== origin)
    )
      return res.sendStatus(403)
    const mcp = req.path === '/mcp'
    const credential = digest(req.get('Authorization') ?? '')
    const valid = mcp
      ? devices.some((d) => timingSafeEqual(credential, d))
      : timingSafeEqual(credential, browser)
    if (!valid)
      return res
        .set(
          'WWW-Authenticate',
          (mcp ? 'Bearer' : 'Basic') + ' realm="Kommandcenter"',
        )
        .sendStatus(401)
    if (!mcp && req.method === 'POST' && req.headers.origin !== origin)
      return res.sendStatus(403)
    next()
  }
}
