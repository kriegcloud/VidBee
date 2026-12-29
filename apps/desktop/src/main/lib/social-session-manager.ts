import { type ChildProcess, type StdioOptions, spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { resolveBrowserExecutable } from '@vidbee/browser-capture-legacy'
import {
  type DedicatedSessionPlatform,
  isDedicatedSessionPlatform,
  isMappedProfilePostUrl,
  resolveMappedProfileSource
} from '@vidbee/downloader-core/mapped-profile-source'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { app } from 'electron'
import { type BrowserContext, chromium } from 'playwright-core'
import { resolveSocialSessionKeyring } from './social-session-keyring'

type SocialSessionSite = DedicatedSessionPlatform

const site = (url: string): SocialSessionSite | null => {
  const platform = resolveSocialSource(url)?.platform ?? resolveMappedProfileSource(url)?.platform
  return isDedicatedSessionPlatform(platform) ? platform : null
}

class SocialSessionManager {
  private readonly loginBrowsers = new Map<SocialSessionSite, ChildProcess>()
  // Chrome takes an exclusive lock on the persistent profile.
  private creatorQueue: Promise<void> = Promise.resolve()
  private creatorBusy = false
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

  async withCreatorBrowser<A>(
    url: string,
    signal: AbortSignal,
    work: (browser: BrowserContext) => Promise<A>
  ): Promise<A> {
    signal.throwIfAborted()
    const run = this.creatorQueue.then(async () => {
      signal.throwIfAborted()
      this.creatorBusy = true
      try {
        return await this.runCreatorBrowser(url, signal, work)
      } finally {
        this.creatorBusy = false
      }
    })
    this.creatorQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async runCreatorBrowser<A>(
    url: string,
    signal: AbortSignal,
    work: (browser: BrowserContext) => Promise<A>
  ): Promise<A> {
    const executablePath = resolveBrowserExecutable('chrome')
    if (!executablePath) {
      throw new Error('Install Chrome or Chromium to open PimpBunny.')
    }
    signal.throwIfAborted()
    const { directory, args } = this.creatorSession(url)
    const browser = await chromium.launchPersistentContext(directory, {
      executablePath,
      headless: false,
      args: [...args, '--start-minimized'],
      acceptDownloads: false,
      serviceWorkers: 'block'
    })
    const close = () => void browser.close().catch(() => {})
    signal.addEventListener('abort', close, { once: true })
    try {
      signal.throwIfAborted()
      return await work(browser)
    } finally {
      signal.removeEventListener('abort', close)
      await browser.close()
    }
  }

  private creatorSession(url: string) {
    const directory = this.directory('pimpbunny')
    if (site(url) !== 'pimpbunny' && !isMappedProfilePostUrl('pimpbunny', url)) {
      throw new Error('Invalid PimpBunny URL.')
    }
    this.checkLoginClosed('pimpbunny')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    return {
      directory,
      args: this.linuxKeyring() === 'kwallet' ? ['--password-store=kwallet'] : []
    }
  }

  async open(url: string): Promise<void> {
    const platform = site(url)
    if (!platform) {
      throw new Error('A dedicated browser session is available for X and TikTok profiles.')
    }
    if (platform === 'pimpbunny' && this.creatorBusy) {
      throw new Error('Wait for the PimpBunny browser to finish before signing in.')
    }
    const targetUrl =
      platform === 'reddit'
        ? 'https://www.reddit.com/'
        : platform === 'pimpbunny'
          ? (resolveMappedProfileSource(url)?.profileUrl ?? 'https://pimpbunny.com/')
          : platform === 'x'
            ? 'https://x.com/home'
            : 'https://www.tiktok.com/'
    await this.launch(platform, [targetUrl], 'ignore')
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

  private checkLoginClosed(platform: SocialSessionSite) {
    const child = this.loginBrowsers.get(platform)
    if (child && child.exitCode === null && child.signalCode === null) {
      throw new Error('Close the dedicated login window before mapping or downloading.')
    }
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
    this.checkLoginClosed(platform)
    const keyring = this.linuxKeyring() === 'kwallet' ? '+kwallet' : ''
    return ['--cookies-from-browser', `chrome${keyring}:${directory}`]
  }
}

export const socialSessionManager = new SocialSessionManager()
