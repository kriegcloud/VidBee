import { type ChildProcess, type StdioOptions, spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { resolveBrowserExecutable } from '@vidbee/browser-capture-legacy'
import {
  type DedicatedSessionPlatform,
  isDedicatedSessionPlatform
} from '@vidbee/downloader-core/mapped-profile-source'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { app } from 'electron'
import { resolveSocialSessionKeyring } from './social-session-keyring'

type SocialSessionSite = DedicatedSessionPlatform

const site = (url: string): SocialSessionSite | null => {
  const platform = resolveSocialSource(url)?.platform
  return isDedicatedSessionPlatform(platform) ? platform : null
}

class SocialSessionManager {
  private readonly loginBrowsers = new Map<SocialSessionSite, ChildProcess>()
  private kwalletAvailable: boolean | undefined

  private linuxKeyring(): 'kwallet' | null {
    if (process.platform !== 'linux') {
      return null
    }
    const desktop = [
      process.env.XDG_CURRENT_DESKTOP,
      process.env.XDG_SESSION_DESKTOP,
      process.env.DESKTOP_SESSION,
      process.env.KDE_FULL_SESSION
    ]
      .filter(Boolean)
      .join(':')
    if (desktop.trim()) {
      return resolveSocialSessionKeyring(desktop, false)
    }
    // spawnSync blocks the whole app, so ask only without a desktop name, and only once.
    this.kwalletAvailable ??=
      spawnSync('which', ['kwallet-query'], { stdio: 'ignore' }).status === 0
    return resolveSocialSessionKeyring(desktop, this.kwalletAvailable)
  }

  private directory(platform: SocialSessionSite): string {
    return path.join(app.getPath('userData'), 'social-sessions', platform, 'browser-session')
  }

  async open(url: string): Promise<void> {
    const platform = site(url)
    if (!platform) {
      throw new Error('A dedicated browser session is available for X and TikTok profiles.')
    }
    await this.launch(
      platform,
      [platform === 'x' ? 'https://x.com/home' : 'https://www.tiktok.com/'],
      'ignore'
    )
  }

  private async launch(
    platform: SocialSessionSite,
    target: readonly string[],
    stdio: StdioOptions
  ): Promise<ChildProcess> {
    const executable = resolveBrowserExecutable('chrome')
    if (!executable) {
      throw new Error('Install Chrome or Chromium to sign in to this profile.')
    }
    const directory = this.directory(platform)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const previous = this.loginBrowsers.get(platform)
    if (previous && previous.exitCode === null && previous.signalCode === null) {
      throw new Error('The dedicated login window is already open.')
    }
    const child = spawn(
      executable,
      [
        `--user-data-dir=${directory}`,
        '--no-first-run',
        ...(this.linuxKeyring() === 'kwallet' ? ['--password-store=kwallet'] : []),
        ...target
      ],
      { stdio }
    )
    // Reserve the site before awaiting spawn. A second request in this
    // turn must not displace the window that owns a sign-in attempt.
    this.loginBrowsers.set(platform, child)
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve)
        child.once('error', reject)
      })
    } catch (error) {
      if (this.loginBrowsers.get(platform) === child) {
        this.loginBrowsers.delete(platform)
      }
      throw error
    }
    return child
  }

  /**
   * Open the same profile in a short-lived window of the app, to ask the site whether it is signed in.
   * File descriptors 3 and 4 are the private DevTools pipe. No other program can reach it. The sign-in
   * window itself never gets one. The caller has to close this browser.
   */
  openCheck(url: string): Promise<ChildProcess> {
    const platform = site(url)
    if (!platform) {
      return Promise.reject(new Error('This site has no dedicated browser session.'))
    }
    return this.launch(
      platform,
      ['--remote-debugging-pipe', 'about:blank'],
      ['ignore', 'ignore', 'ignore', 'pipe', 'pipe']
    )
  }

  /** The window that this app started last for the site, also after it closed. */
  browser(url: string): ChildProcess | undefined {
    const platform = site(url)
    return platform ? this.loginBrowsers.get(platform) : undefined
  }

  hasSession(url: string): boolean {
    const platform = site(url)
    return platform !== null && existsSync(this.directory(platform))
  }

  /** No window of this app uses the profile and Chrome holds no lock on it, also from an earlier run. */
  isReleased(url: string): boolean {
    const platform = site(url)
    if (!platform) {
      return false
    }
    const child = this.loginBrowsers.get(platform)
    if (child && child.exitCode === null && child.signalCode === null) {
      return false
    }
    // SingletonLock is a dangling link on Linux and macOS. Windows uses lockfile.
    return ['SingletonLock', 'lockfile'].every(
      (name) =>
        lstatSync(path.join(this.directory(platform), name), { throwIfNoEntry: false }) ===
        undefined
    )
  }

  cookieArgs(url: string): readonly string[] | null {
    const platform = site(url)
    if (!platform) {
      return null
    }
    const directory = this.directory(platform)
    if (!existsSync(directory)) {
      return null
    }
    const child = this.loginBrowsers.get(platform)
    if (child && child.exitCode === null && child.signalCode === null) {
      throw new Error('Close the dedicated login window before mapping or downloading.')
    }
    const keyring = this.linuxKeyring() === 'kwallet' ? '+kwallet' : ''
    return ['--cookies-from-browser', `chrome${keyring}:${directory}`]
  }
}

export const socialSessionManager = new SocialSessionManager()
