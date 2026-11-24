import { randomBytes } from 'node:crypto'
import { unlink, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { VIDBEE_EXTENSION_ORIGIN } from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import {
  type ExtensionCookieHostDeps,
  type ExtensionHttpResult,
  makeExtensionCookieHost
} from '../ExtensionCookies.layer'
import { extensionRequestOrigin } from '../extension-origin'

/** Connect JSON cap from the frozen cookie bridge. */
export const EXTENSION_CONNECT_BODY_MAX_BYTES = 16_384
/** Cookie JSON cap from the frozen cookie bridge. */
export const EXTENSION_COOKIE_BODY_MAX_BYTES = 2_000_000
/** Netscape cookie file mode from the frozen cookie bridge. */
export const EXTENSION_COOKIE_FILE_MODE = 0o600
/** Netscape cookie file lifetime from the frozen cookie bridge. */
export const EXTENSION_COOKIE_FILE_TTL_MS = 60 * 60 * 1000
const WAIT_PATH = '/extension/v1/wait'
const COOKIES_PATH = '/extension/v1/cookies'

const readBody = async (req: IncomingMessage, maxBytes: number): Promise<unknown> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.byteLength
    if (size > maxBytes) {
      return null
    }
    chunks.push(buffer)
  }
  if (chunks.length === 0) {
    return undefined
  }
  const decoded = S.decodeUnknownResult(S.fromJsonString(S.Unknown))(
    Buffer.concat(chunks).toString('utf8')
  )
  return Result.isFailure(decoded) ? null : decoded.success
}

/**
 * Write one Netscape cookie file and unlink it after one hour.
 * The mode is the frozen bridge's private file mode.
 */
export const writeExtensionCookieFile = (
  directory: string,
  netscape: string,
  schedule: (callback: () => void, delayMs: number) => void = (callback, delayMs) => {
    setTimeout(callback, delayMs)
  }
): string => {
  const filePath = path.join(directory, `vidbee-ext-cookies-${randomBytes(8).toString('hex')}.txt`)
  writeFileSync(filePath, netscape, { encoding: 'utf8', mode: EXTENSION_COOKIE_FILE_MODE })
  schedule(() => {
    unlink(filePath, () => undefined)
  }, EXTENSION_COOKIE_FILE_TTL_MS)
  return filePath
}

const bodyCap = (pathname: string): number =>
  pathname === COOKIES_PATH ? EXTENSION_COOKIE_BODY_MAX_BYTES : EXTENSION_CONNECT_BODY_MAX_BYTES

/**
 * Adapt one Node request onto the single cookie host. This module is not mounted from local-api.ts.
 * Lane I mounts that pair. Origin policy is extension-origin.ts, including X-VidBee-Extension.
 */
export const createExtensionCookiesHttp = (
  deps: ExtensionCookieHostDeps & {
    readonly cookieDirectory?: string
    readonly schedule?: (callback: () => void, delayMs: number) => void
  }
) => {
  const schedule = deps.schedule
  const host = makeExtensionCookieHost({
    ...deps,
    writeNetscape: (text) =>
      deps.cookieDirectory === undefined
        ? deps.writeNetscape(text)
        : writeExtensionCookieFile(deps.cookieDirectory, text, schedule)
  })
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
    const origin = extensionRequestOrigin(req)
    const authorization =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
    const body =
      req.method === 'GET' || req.method === 'OPTIONS'
        ? undefined
        : await readBody(req, bodyCap(pathname))
    const token = authorization.replace(/^Bearer /i, '').trim()
    let closed = false
    const onClose = (): void => {
      closed = true
      if (pathname === WAIT_PATH && token.length > 0) {
        void Effect.runPromise(host.dropSession(token))
      }
    }
    req.on('close', onClose)
    const state = {
      authorization,
      body,
      get destroyed(): boolean {
        return closed || req.destroyed
      },
      method: req.method ?? 'GET',
      origin,
      pathname
    }
    try {
      const result = await Effect.runPromise(host.dispatch(state))
      if (res.writableEnded || req.destroyed) {
        return
      }
      write(res, result)
    } finally {
      req.off('close', onClose)
    }
  }
  return { handle, host, layer: host.layer, storeOrigin: VIDBEE_EXTENSION_ORIGIN }
}
