import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import { shell } from 'electron'
import { electronLog as log } from '../logging/ElectronLog.driver'

const MAIL_ADDRESS = /^mailto:/i

/**
 * Open a link that the page wanted to open in a new window.
 *
 * Feeds and chat answers can link to any address. A middle click brings that address here without
 * a check in the page, so only web pages and mail addresses reach the system.
 */
export const openWindowLink = (url: string): void => {
  if (!(isBrowserOpenableUrl(url) || MAIL_ADDRESS.test(url))) {
    // The rest of the address can hold a file path or private data, so only its kind is logged.
    const kind = URL.canParse(url) ? new URL(url).protocol : 'no scheme'
    log.warn('Refused to open a link that is neither a web page nor a mail address:', kind)
    return
  }
  shell.openExternal(url).catch((error: unknown) => {
    log.warn('Failed to open a link:', error)
  })
}
