const PROXY_ADDRESS = /^(?:https?|socks4|socks5h?):\/\/\S+$/i

/** Accept no proxy, or an address with a scheme and host that the downloaders understand. */
export const isProxyAddress = (value: string): boolean =>
  value === '' ||
  (PROXY_ADDRESS.test(value) && URL.canParse(value) && new URL(value).hostname !== '')
