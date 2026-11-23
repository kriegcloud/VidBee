import type { IncomingMessage, ServerResponse } from 'node:http'
import { VIDBEE_EXTENSION_ORIGIN } from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import {
  type ExtensionCookieHostDeps,
  type ExtensionHttpResult,
  makeExtensionCookieHost
} from '../ExtensionCookies.layer'

const readBody = async (req: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  if (chunks.length === 0) {
    return undefined
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    return null
  }
}

const acceptedOrigin = (value: string | undefined, devOrigin: string): string | null =>
  value === VIDBEE_EXTENSION_ORIGIN || value === devOrigin ? value : null

/**
 * Adapt one Node request onto the strict cookie bridge. Status text stays on the JSON body.
 */
export const createExtensionCookiesHttp = (deps: ExtensionCookieHostDeps) => {
  const host = makeExtensionCookieHost(deps)
  const write = (res: ServerResponse, result: ExtensionHttpResult) => {
    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value)
    }
    res.writeHead(result.status)
    res.end(result.body === undefined ? undefined : JSON.stringify(result.body))
  }
  const handle = async (
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string
  ): Promise<void> => {
    const header = req.headers.origin
    const origin = acceptedOrigin(typeof header === 'string' ? header : undefined, deps.devOrigin)
    const authorization =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
    const body = req.method === 'GET' || req.method === 'OPTIONS' ? undefined : await readBody(req)
    const result = await Effect.runPromise(
      host.dispatch({
        authorization,
        body,
        destroyed: req.destroyed,
        method: req.method ?? 'GET',
        origin,
        pathname
      })
    )
    write(res, result)
  }
  return { handle, layer: host.layer }
}
