import { existsSync } from 'node:fs'
import { mkdir, symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it } from '@effect/vitest'
import AdmZip from 'adm-zip'
import { afterAll, afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { AgentSkillFiles } from '../src/main/lib/agent-skill-files'
import { requiredApproval } from '../src/main/lib/agent-tool-approval'
import { aiStore } from '../src/main/lib/ai-store'
import { createMcpSettingsTools } from '../src/main/mcp/settings-tools'
import { aiHost } from './mcp-ai-fixtures'

vi.mock('electron', async () => (await import('./mcp-ai-fixtures')).electronMock)
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../src/main/lib/settings-host', () => ({}))
vi.mock('../src/main/lib/agent-capability-host', () => ({
  getAgentSettings: vi.fn(),
  manageAgentAi: vi.fn(),
  updateAgentSettings: vi.fn()
}))
vi.mock('../src/main/lib/extension-cookies', () => ({}))
vi.mock('../src/main/lib/database', () => ({}))
vi.mock('../src/main/utils/logger', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { scopedLoggers: new Proxy({}, { get: () => logger }) }
})

interface Skill {
  autoRun: boolean
  builtIn: boolean
  name: string
  showInSidebar: boolean
}

const tools = createMcpSettingsTools()
const call = async (input: Record<string, unknown>, signal = new AbortController().signal) => {
  const tool = tools.find((candidate) => candidate.definition.name === 'manage_ai_skills')
  if (!tool) {
    throw new Error('Missing tool')
  }
  return (await tool.execute(input, signal)) as Record<string, unknown>
}
const skills = async () => (await call({ action: 'list' })).skills as Skill[]
const builtIn = async () => {
  const skill = (await skills()).find((candidate) => candidate.builtIn)
  if (!skill) {
    throw new Error('No built-in skill')
  }
  return skill
}
const document = (name: string) =>
  `---\nname: ${name}\ndescription: An invented skill\n---\nAnswer briefly.\n`
const upload = join(aiHost.root, 'uploads')

beforeEach(async () => {
  aiHost.sent.length = 0
  await mkdir(upload, { recursive: true })
})
afterEach(() => vi.unstubAllGlobals())
afterAll(() => aiHost.remove())

describe('MCP skill library', () => {
  it('installs a document and reports what was installed', async () => {
    const file = join(upload, 'plain.md')
    await writeFile(file, document('invented-plain'))
    const { installed } = (await call({ action: 'install_file', path: file })) as {
      installed: { folder: string }
    }
    expect(installed).toMatchObject({
      name: 'invented-plain',
      description: 'An invented skill',
      autoRun: false,
      builtIn: false,
      files: [{ path: 'SKILL.md', bytes: expect.any(Number), executable: false }]
    })
    expect(existsSync(join(installed.folder, 'SKILL.md'))).toBe(true)
    expect(aiHost.sent).toContain('ai:settings-changed')
    expect(await call({ action: 'folder', name: 'invented-plain' })).toEqual({
      folder: installed.folder
    })
    await expect(call({ action: 'install_file', path: file })).rejects.toThrow('already exists')
  })

  it('resolves all skill folders for one chat turn from one read of the library', async () => {
    const names = (await skills()).map((skill) => skill.name)
    expect(names.length).toBeGreaterThan(2)
    const folders = names.map((name) => aiStore.getSkillDirectory(name))
    const reads = vi.spyOn(AgentSkillFiles.prototype, 'synchronize')
    expect(aiStore.getSkillDirectories(names)).toEqual(folders)
    expect(reads).toHaveBeenCalledTimes(1)
    reads.mockRestore()
    expect(() => aiStore.getSkillDirectories([...names, 'invented-missing'])).toThrow(
      'Unknown skill'
    )
  })

  it('installs a ZIP with all its files', async () => {
    const zip = new AdmZip()
    zip.addFile('invented-zip/SKILL.md', Buffer.from(document('invented-zip')))
    zip.addFile('invented-zip/scripts/run.sh', Buffer.from('echo hello\n'))
    const file = join(upload, 'skill.zip')
    zip.writeZip(file)
    const { installed } = await call({ action: 'install_file', path: file })
    expect(installed).toMatchObject({
      name: 'invented-zip',
      files: expect.arrayContaining([expect.objectContaining({ path: 'scripts/run.sh' })])
    })
  })

  it('refuses unsuitable paths and installs nothing', async () => {
    const before = await skills()
    const big = join(upload, 'big.zip')
    await writeFile(big, '')
    await truncate(big, 11 * 1024 * 1024)
    const link = join(upload, 'link.md')
    await writeFile(join(upload, 'target.md'), document('invented-link'))
    await symlink(join(upload, 'target.md'), link)
    await writeFile(join(upload, 'notes.txt'), document('invented-text'))
    await writeFile(join(upload, 'broken.md'), 'no front matter')
    for (const [path, reason] of [
      [undefined, 'path'],
      ['skill.md', 'absolute'],
      [join(upload, 'missing.md'), 'No regular file'],
      [link, 'link'],
      [big, '10 MB'],
      [join(upload, 'notes.txt'), '.zip|ZIP'],
      [join(upload, 'broken.md'), '.']
    ] as const) {
      await expect(call({ action: 'install_file', path })).rejects.toThrow(new RegExp(reason))
    }
    expect(await skills()).toEqual(before)
  })

  it('finds and installs a skill of a GitHub repository without following other hosts', async () => {
    const revision = 'a'.repeat(40)
    const text = Buffer.from(document('invented-remote'))
    const urls: string[] = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      urls.push(input)
      expect(init?.redirect).toBe('error')
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      if (input.includes('/git/trees/')) {
        const entry = {
          path: 'skills/invented-remote/SKILL.md',
          type: 'blob',
          mode: '100644',
          size: text.length,
          sha: 'b'.repeat(40)
        }
        return Response.json({ sha: revision, truncated: false, tree: [entry] })
      }
      if (input.includes('/commits/')) {
        return Response.json({ sha: revision })
      }
      return input.startsWith('https://api.github.com/')
        ? Response.json({ default_branch: 'main' })
        : new Response(text)
    })
    const found = await call({
      action: 'find_github',
      url: 'https://github.com/example-owner/example-skills'
    })
    expect(found).toMatchObject({
      repository: 'example-owner/example-skills',
      revision
    })
    expect(JSON.stringify(found)).toContain('skills/invented-remote/SKILL.md')
    expect(await skills()).not.toContainEqual(expect.objectContaining({ name: 'invented-remote' }))
    const input = {
      action: 'install_github',
      repository: found.repository,
      revision: found.revision,
      path: 'skills/invented-remote/SKILL.md'
    }
    await expect(call(input, AbortSignal.abort())).rejects.toThrow()
    expect(await call(input)).toMatchObject({ installed: { name: 'invented-remote' } })
    expect(new Set(urls.map((url) => new URL(url).host))).toEqual(
      new Set(['api.github.com', 'raw.githubusercontent.com'])
    )
    const count = urls.length
    await expect(
      call({ action: 'find_github', url: 'https://github.example.test/a/b' })
    ).rejects.toThrow()
    await expect(call({ action: 'install_github', path: 'x' })).rejects.toThrow('find_github')
    expect(urls).toHaveLength(count)
  })

  it('copies a built-in skill with auto-run off and leaves the original', async () => {
    const original = await builtIn()
    await call({ action: 'set_auto_run', name: original.name, enabled: true })
    const { copy } = (await call({ action: 'customize', name: original.name })) as { copy: Skill }
    expect(copy.name).not.toBe(original.name)
    expect(copy).toMatchObject({ builtIn: false, autoRun: false })
    expect(await skills()).toContainEqual(
      expect.objectContaining({ name: original.name, builtIn: true })
    )
    await expect(call({ action: 'customize', name: copy.name })).rejects.toThrow('built-in')
    await expect(call({ action: 'folder', name: original.name })).rejects.toThrow('customize')
    expect(await call({ action: 'folder' })).toEqual({ folder: join(aiHost.root, 'skills') })
  })

  it('changes auto-run and the sidebar of a built-in skill without a copy', async () => {
    const { name } = await builtIn()
    const count = (await skills()).length
    for (const enabled of [true, false]) {
      expect(await call({ action: 'set_auto_run', name, enabled })).toMatchObject({
        skill: { name, autoRun: enabled }
      })
      aiHost.sent.length = 0
      expect(await call({ action: 'set_sidebar', name, enabled })).toMatchObject({
        skill: { name, showInSidebar: enabled }
      })
      expect(aiHost.sent).toContain('ai:settings-changed')
    }
    expect(await skills()).toHaveLength(count)
    await expect(call({ action: 'set_sidebar', name })).rejects.toThrow('enabled')
    await expect(
      call({ action: 'set_auto_run', name: 'no-such-skill', enabled: true })
    ).rejects.toThrow('Unknown skill')
  })
})

describe('built-in Agent approvals for AI settings', () => {
  const approval = (input: Record<string, unknown>) => requiredApproval('manage_ai_settings', input)

  it('asks before network actions and deletions, and names the right target', () => {
    for (const action of ['test_provider', 'list_remote_models', 'tubealfred_status']) {
      expect(approval({ action })).toMatchObject({ risk: 'network' })
    }
    expect(
      approval({ action: 'test_provider', id: 'one', baseUrl: 'https://ai.example.test' })?.summary
    ).toContain('https://ai.example.test')
    expect(approval({ action: 'remove_tubealfred_key' })).toMatchObject({ risk: 'destructive' })
    const prompt = approval({ action: 'delete_prompt', name: 'mine', id: 'harmless' })
    expect(prompt?.summary).toContain('mine')
    expect(prompt?.summary).not.toContain('harmless')
    expect(approval({ action: 'delete_provider', id: 'one', allModels: true })?.summary).toContain(
      'all models'
    )
    for (const action of ['save_provider', 'update_provider']) {
      const change = { action, id: 'one', presetId: 'cliproxy' }
      expect(approval({ ...change, confirm: true })).toMatchObject({
        risk: 'destructive',
        summary: expect.stringContaining('saved key of one')
      })
      // Without confirm the call itself refuses to delete a key.
      expect(approval(change)).toBeNull()
    }
  })

  it('does not ask for reads and ordinary edits', () => {
    for (const action of ['list', 'list_catalog_models', 'get_model_capabilities', 'add_model']) {
      expect(approval({ action })).toBeNull()
    }
  })
})
