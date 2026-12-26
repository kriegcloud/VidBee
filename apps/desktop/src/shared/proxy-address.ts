import * as Str from 'effect/String'

const PROXY_ADDRESS = /^(?:https?|socks4|socks5h?):\/\/\S+$/i
/** An unescaped "/", "\", "?" or "#" in a password ends the address there, so that its first part would be the host. */
const CUT_PASSWORD = /^\w+:\/\/[^/\\?#]*[/\\?#].*@/
const HOST_AND_PORT = /^[^\s/]+:\d{1,5}\/?$/

/**
 * Accept no proxy, or an address with a scheme and host that the downloaders understand.
 *
 * @param value Proxy setting to check.
 *
 * **Example** (Check a proxy address)
 *
 * ```ts
 * import { isProxyAddress } from './proxy-address.js'
 * void isProxyAddress
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function isProxyAddress(value: string): boolean {
  return (
    Str.isEmpty(value) ||
    (PROXY_ADDRESS.test(value) &&
      !CUT_PASSWORD.test(value) &&
      URL.canParse(value) &&
      Str.isNonEmpty(new URL(value).hostname))
  )
}

/**
 * Read a bare `host:port` as an HTTP proxy, the way the downloaders do.
 *
 * @param value Proxy setting as typed.
 *
 * **Example** (Complete a proxy address)
 *
 * ```ts
 * import { completeProxyAddress } from './proxy-address.js'
 * void completeProxyAddress
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function completeProxyAddress(value: string): string {
  return HOST_AND_PORT.test(value) ? `http://${value}` : value
}
