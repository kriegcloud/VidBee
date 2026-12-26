import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it } from '@effect/vitest'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { aiFailureCause } from '../src/shared/ai-run'

const folders = vi.hoisted(() => ({ home: '', userData: '' }))
const store = vi.hoisted(() => ({ get: vi.fn() }))
const media = vi.hoisted(() => vi.fn())
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => folders.home
}))
vi.mock('electron', () => ({
  app: { getPath: () => folders.userData },
  BrowserWindow: {},
  dialog: {},
  nativeImage: {},
  net: {},
  protocol: {}
}))
vi.mock('../src/main/lib/agent-chat-store', () => ({ getAgentChatStore: () => store }))
vi.mock('../src/main/lib/agent-media', () => ({ agentMediaDirectory: media }))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))

import { copyAgentArtifact } from '../src/main/lib/agent-artifacts'
import { resolveAgentImageFile } from '../src/main/lib/agent-image-attachments'

let root: string
describe('Files of a conversation', () => {
  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'agent-files-')))
    folders.home = root
    folders.userData = path.join(root, 'profile')
    await Promise.all(
      ['.ssh', 'profile', 'pictures', 'run'].map((name) => mkdir(path.join(root, name)))
    )
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('takes a regular image outside the private folders', async () => {
    const file = path.join(root, 'pictures', 'cat.PNG')
    await writeFile(file, 'x')
    expect(await resolveAgentImageFile(file)).toBe(file)
  })

  it('refuses links, folders, other file types and private folders', async () => {
    const secret = path.join(root, '.ssh', 'key.png')
    const profile = path.join(root, 'profile', 'a.png')
    const text = path.join(root, 'pictures', 'notes.txt')
    await Promise.all([secret, profile, text].map((file) => writeFile(file, 'x')))
    const link = path.join(root, 'pictures', 'link.png')
    await symlink(secret, link)
    // A linked folder on the way must not hide the private one.
    await symlink(path.join(root, '.ssh'), path.join(root, 'pictures', 'album'))
    await mkdir(path.join(root, 'folder.png'))
    for (const file of [
      secret,
      profile,
      text,
      link,
      path.join(root, 'pictures', 'album', 'key.png'),
      path.join(root, 'folder.png'),
      path.join(root, 'missing.png')
    ]) {
      await expect(resolveAgentImageFile(file), file).rejects.toThrow()
    }
  })

  it('copies a file of the Agent under a new name each time', async () => {
    const source = path.join(root, 'run', 'clip.mp4')
    await writeFile(source, 'video')
    media.mockReturnValue(path.join(root, 'run'))
    store.get.mockReturnValue({
      artifacts: [{ id: 'file-1', threadId: 'thread-1', runId: 'run-1', path: source }]
    })
    const target = path.join(root, 'new', 'folder')
    const first = await copyAgentArtifact('thread-1', 'file-1', target)
    await copyAgentArtifact('thread-1', 'file-1', target)
    expect(await readdir(target)).toHaveLength(2)
    expect(path.extname(first)).toBe('.mp4')
    expect(await readFile(first, 'utf8')).toBe('video')
    await expect(copyAgentArtifact('thread-1', 'other', target)).rejects.toThrow('does not belong')
  })

  it('reads the cause of a failure from the message before the saved code', () => {
    const cloud = 'The configured Cloud AI model is unavailable'
    expect(aiFailureCause({ error: cloud, usingCloud: true })).toBe('cloud-service')
    expect(aiFailureCause({ error: cloud, usingCloud: false })).not.toBe('cloud-service')
    expect(
      aiFailureCause({
        error: 'Stream ended without finish_reason',
        errorCode: 'network',
        usingCloud: false
      })
    ).toBe('interrupted')
    expect(aiFailureCause({ error: 'x', errorCode: 'auth', usingCloud: true })).toBe('auth')
  })
})
