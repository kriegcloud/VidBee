import { chromium } from 'playwright-core'
import { homedir } from 'node:os'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const executablePath = process.env.CHROMIUM || '/usr/bin/chromium'
const args = process.env.WAYLAND_DISPLAY ? ['--ozone-platform=wayland'] : []

async function directory(account = 'default') {
  if (!/^[a-zA-Z0-9_-]+$/.test(account)) throw Error('Use a simple account alias')
  const root = join(homedir(), '.local/state/locked-offers', account)
  await mkdir(root, { recursive: true, mode: 0o700 })
  return root
}

export async function openBrowser(account) {
  const root = await directory(account)
  const context = await chromium.launchPersistentContext(join(root, 'browser'), {
    executablePath,
    headless: false, chromiumSandbox: true,
    ignoreDefaultArgs: ['--password-store=basic', '--use-mock-keychain'],
    args: [...args, '--disable-gpu'],
    viewport: null
  })
  const page = context.pages()[0] ?? await context.newPage()
  return { context, page, root }
}

if (import.meta.main) {
  const root = await directory(process.argv[2])
  console.log('Sign in directly and close the dedicated Chromium window when ready.')
  const browser = Bun.spawn([executablePath, ...args, '--no-first-run',
    '--user-data-dir=' + join(root, 'browser'), 'https://onlyfans.com/'],
    { stdout: 'ignore', stderr: 'ignore' })
  process.exitCode = await browser.exited
}
