import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const callback = new URL('http://127.0.0.1:42819/parties/discord')
const random = () => randomBytes(32).toString('base64url')
const failed = () => new Error('Discord connection unavailable')

/** Only the browser sees the authorize URL. The caller exchanges this one-use code in main. */
export function discordCode(
  clientId: string,
  open: (url: string) => Promise<void>,
  signal: AbortSignal
): Promise<URLSearchParams | null> {
  signal.throwIfAborted()
  if (!/^[0-9]{15,24}$/.test(clientId)) {
    throw failed()
  }
  const state = random()
  const verifier = random()
  const authorize = new URL('https://discord.com/oauth2/authorize')
  authorize.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callback.href,
    response_type: 'code',
    scope: 'identify connections',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url')
  }).toString()
  return new Promise((resolve, reject) => {
    const finish = (result?: URLSearchParams | null) => {
      signal.removeEventListener('abort', abort)
      clearTimeout(timer)
      server.close()
      server.closeAllConnections()
      if (result === undefined) {
        reject(failed())
      } else {
        resolve(result)
      }
    }
    const abort = () => finish(null)
    const timer = setTimeout(abort, 140_000)
    const server = createServer(
      { requestTimeout: 5000, maxHeaderSize: 8192 },
      (request, response) => {
        response.setHeader('Cache-Control', 'no-store')
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.setHeader('Referrer-Policy', 'no-referrer')
        response.setHeader('Content-Security-Policy', "default-src 'none'")
        const raw = request.url ?? ''
        const params = new URLSearchParams(raw.slice(callback.pathname.length))
        if (
          request.method !== 'GET' ||
          request.headers.host !== callback.host ||
          !raw.startsWith(`${callback.pathname}?`) ||
          params.getAll('state').length !== 1 ||
          params.get('state') !== state
        ) {
          response.writeHead(400).end('Invalid callback.')
          return
        }
        const code = params.get('code')
        const form =
          code && code.length <= 1024 && params.getAll('code').length === 1 && !params.has('error')
            ? new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: clientId,
                redirect_uri: callback.href,
                code,
                code_verifier: verifier
              })
            : null
        response.setHeader('Connection', 'close')
        response.end('Return to VidBeep to see the result.', () => finish(form))
      }
    )
    server.maxConnections = 4
    server.once('error', () => finish())
    signal.addEventListener('abort', abort, { once: true })
    server.listen({ port: Number(callback.port), host: callback.hostname, exclusive: true }, () => {
      if (signal.aborted) {
        abort()
        return
      }
      void open(authorize.href).catch(() => finish())
    })
  })
}
