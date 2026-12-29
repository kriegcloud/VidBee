import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import './mcp-parity/hostMocks'
import { desktopMcpTools } from '../src/main/mcp/server'
import type { ParityInput } from './mcp-parity/Parity.check'
import { parityHelp, parityProblems } from './mcp-parity/Parity.check'
import { internal, todo, tool, twin, windowOnly } from './mcp-parity/Parity.model'
import { knownComputed, openActions, parityTable, toolOnly } from './mcp-parity/Parity.table'
import type { SourceFile } from './mcp-parity/SourceScan'
import { scanChannels } from './mcp-parity/SourceScan'

const root = new URL('../src/', import.meta.url)
const sources = (): SourceFile[] =>
  readdirSync(root, { encoding: 'utf8', recursive: true })
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !file.endsWith('.d.ts'))
    .map((file) => ({ file: `src/${file}`, text: readFileSync(new URL(file, root), 'utf8') }))

const rpcTags = (): string[] => {
  const modules = import.meta.glob<Record<string, unknown>>('../src/shared/**/*.rpc.ts', {
    eager: true
  })
  return Object.values(modules)
    .flatMap((module) => Object.values(module))
    .flatMap((value) => {
      const isGroup = (typeof value === 'object' || typeof value === 'function') && value !== null
      return isGroup && 'requests' in value && value.requests instanceof Map
        ? [...value.requests.keys()].map(String)
        : []
    })
    .filter((tag, at, tags) => tags.indexOf(tag) === at)
}

it('gives an agent a tool for every action of the window, or says why not', () => {
  const problems = parityProblems({
    ...scanChannels(sources()),
    knownComputed,
    openActions,
    rpc: rpcTags(),
    table: parityTable,
    toolOnly,
    tools: desktopMcpTools.map(({ definition }) => definition)
  })
  expect(problems, `\n\n${[...problems, parityHelp].join('\n\n')}\n`).toEqual([])
})

/** A small app without problems. Each test changes one thing in it. */
const app: SourceFile[] = [
  {
    file: 'src/main/registrar.ts',
    text: `export const register = (channel: string, run: () => void) => {
      ipcMain.handle(channel, run)
    }`
  },
  {
    file: 'src/main/services.ts',
    text: `import { register as add } from './registrar'
    const STOP = 'jobs.stop' as const
    add('jobs.start', start)
    add(STOP, stop)
    class NoteService { static readonly groupName = 'notes'; @IpcMethod() read() {} }`
  },
  {
    file: 'src/main/events.ts',
    text: `const publish = (channel: string) => window.webContents.send(channel)
    publish('jobs:changed')`
  }
]
const definition = (name: string, properties: object) => ({
  inputSchema: { properties, type: 'object' },
  name
})
const check = (change: Partial<ParityInput> = {}, files = app) =>
  parityProblems({
    ...scanChannels(files),
    knownComputed: {},
    openActions: ['Jobs.Watch'],
    rpc: ['Jobs.Start', 'Jobs.Watch'],
    table: {
      'Jobs.Start': tool('manage_job action=start|again wait=true'),
      'Jobs.Watch': todo('events'),
      'jobs.stop': tool('manage_job action=stop'),
      'jobs:changed': twin('Jobs.Watch'),
      'notes.read': windowOnly('focus')
    },
    toolOnly: { count_jobs: 'only for agents' },
    tools: [
      definition('manage_job', {
        action: { enum: ['start', 'stop', 'again'] },
        id: { type: 'string' },
        wait: { type: 'boolean' }
      }),
      definition('count_jobs', {})
    ],
    ...change
  })
const changed = (name: string, text: string) =>
  app.map((file) => (file.file === name ? { ...file, text: `${file.text}\n${text}` } : file))
const table = (rows: ParityInput['table'], without = '') => {
  const base: ParityInput['table'] = {
    'Jobs.Start': tool('manage_job'),
    'Jobs.Watch': todo('events'),
    'jobs.stop': tool('manage_job'),
    'jobs:changed': twin('Jobs.Watch'),
    'notes.read': windowOnly('focus'),
    ...rows
  }
  return { table: Object.fromEntries(Object.entries(base).filter(([key]) => key !== without)) }
}

describe('the parity check', () => {
  it('accepts an app in which every action has a row', () => {
    expect(check()).toEqual([])
  })

  it('reports a new RPC and says what to do', () => {
    const problems = check({ rpc: ['Jobs.Start', 'Jobs.Watch', 'Jobs.Rename'] })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^Jobs\.Rename .*has no agent tool/)
    expect(problems[0]).toContain("Add a row 'Jobs.Rename'")
    expect(parityHelp).toContain('apps/desktop/test/mcp-parity/Parity.table.ts')
    expect(parityHelp).toContain(
      'clipboard, system share menu, navigation, playback surface, local face review, local originals review, sign-in or credentials'
    )
  })

  it.each([
    ['a new channel', 'src/main/services.ts', "add('jobs.rename', rename)", 'jobs.rename'],
    [
      'a new method of a service',
      'src/main/services.ts',
      "class More { static groupName = 'more'; @IpcMethod() async save() {} }",
      'more.save'
    ],
    ['a direct handler', 'src/main/events.ts', "ipcMain.handle('x.y', run)", 'x.y'],
    ['a new event', 'src/main/events.ts', "publish('jobs:lost')", 'jobs:lost'],
    ['a new message', 'src/renderer/page.ts', "window.api?.send('page:ready')", 'page:ready'],
    [
      'a new bridge',
      'src/preload/index.ts',
      "contextBridge.exposeInMainWorld('more', {})",
      'exposed more'
    ]
  ])('reports %s', (_name, file, text, key) => {
    const files = app.some((entry) => entry.file === file)
      ? changed(file, text)
      : [...app, { file, text }]
    const problems = check({}, files)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(`${key} (${file}:`)
    expect(problems[0]).toContain('has no agent tool')
  })

  it.each([
    ['a joined name', "add('jobs.' + name, run)", 'add('],
    ['a name from a list', "for (const name of ['a.b']) { add(name, run) }", 'add(name)'],
    ['a handler that is passed on', "['a.b'].forEach(add)", 'passes add'],
    ['an ipcMain that is passed on', 'install(ipcMain)', 'passes ipcMain'],
    ['a cast ipcMain that gets another name', 'const bus = ipcMain as Bus', 'passes ipcMain'],
    ['a cast ipcMain that is passed on', 'install((ipcMain satisfies Bus)!)', 'passes ipcMain'],
    ['a handler that is passed on with a cast', "['a.b'].forEach(add as Add)", 'passes add'],
    [
      'an Electron that is taken apart',
      "import * as electron from 'electron'\nconst { ipcMain: main } = electron\nmain.handle('x.y', run)",
      'loads electron'
    ],
    [
      'an Electron that is passed on',
      "import electron from 'electron/main'\ninstall(electron)",
      'loads electron'
    ],
    ['a method without a group', 'class Loose { @IpcMethod() run() {} }', '@IpcMethod run']
  ])('reports %s, which it cannot read', (_name, text, expression) => {
    const problems = check({}, changed('src/main/services.ts', text))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('src/main/services.ts:')
    expect(problems[0]).toContain('cannot read')
    expect(problems[0]).toContain(expression)
  })

  const wrapper = 'export const publish = (channel: string) => window.webContents.send(channel)'
  const page = 'src/main/page.ts'
  it.each([
    [
      'an ipcMain with another name',
      [[page, "import { ipcMain as main } from 'electron'\nmain.handle('x.y', run)"]],
      'x.y'
    ],
    [
      'an ipcMain of electron/main',
      [[page, "import { ipcMain as main } from 'electron/main'\nmain.handle('x.y', run)"]],
      'x.y'
    ],
    [
      'an ipcRenderer with another name',
      [[page, "import { ipcRenderer as bus } from 'electron'\nbus.on('x.y', run)"]],
      'x.y'
    ],
    [
      'a wrapper in an index file',
      [
        ['src/main/lib/bus/index.ts', wrapper],
        [page, "import { publish } from './lib/bus'\npublish('x.y')"]
      ],
      'x.y'
    ],
    [
      'a wrapper that another file exports again',
      [
        ['src/main/lib/pub.ts', wrapper],
        ['src/main/lib/all.ts', "export * from './pub'"],
        ['src/main/lib/named.ts', "export { publish as tell } from './all'"],
        [page, "import { tell } from '@main/lib/named'\ntell('x.y')"]
      ],
      'x.y'
    ],
    [
      'a wrapper of a whole module',
      [
        ['src/main/lib/pub.ts', wrapper],
        [page, "import * as pub from './lib/pub'\npub.publish('x.y')"]
      ],
      'x.y'
    ],
    [
      'a wrapper that is loaded later',
      [
        ['src/main/lib/pub.ts', wrapper],
        [
          page,
          "const run = async () => { const { publish: tell } = await import('./lib/pub'); tell('x.y') }"
        ]
      ],
      'x.y'
    ],
    [
      'a default export with another name',
      [
        ['src/main/lib/pub.ts', `${wrapper}\nexport default publish`],
        [page, "import tell from './lib/pub'\ntell('x.y')"]
      ],
      'x.y'
    ],
    ['a cast ipcMain', [[page, "(ipcMain as any).handle('x.y', run)"]], 'x.y'],
    ['an older kind of cast', [[page, "(<Bus>ipcMain).handle('x.y', run)"]], 'x.y'],
    ['an ipcMain with satisfies', [[page, "(ipcMain satisfies Bus).handle('x.y', run)"]], 'x.y'],
    ['an ipcMain with a non-null mark', [[page, "ipcMain!.handle('x.y', run)"]], 'x.y'],
    ['an ipcMain in parentheses', [[page, "((ipcMain).handle)('x.y', run)"]], 'x.y'],
    ['a method in brackets', [[page, "ipcMain['handle']('x.y', run)"]], 'x.y'],
    [
      'a wrapper that casts its parameter',
      [[page, "const tell = (name: Name) => ipcMain.handle(name as string, run)\ntell('x.y')"]],
      'x.y'
    ],
    [
      'an IpcMethod with another name',
      [
        [
          page,
          "import { IpcMethod as Handle } from 'electron-ipc-decorator'\nclass More { static groupName = 'x'; @Handle() y() {} }"
        ]
      ],
      'x.y'
    ],
    [
      'an IpcMethod that another file renames',
      [
        [
          'src/main/lib/decorators.ts',
          "export { IpcMethod as Handle } from 'electron-ipc-decorator'"
        ],
        [
          page,
          "import * as ipc from './lib/decorators'\nclass More { static groupName = 'x'; @ipc.Handle() y() {} }"
        ]
      ],
      'x.y'
    ],
    [
      'the second channel of a wrapper',
      [
        [
          page,
          "const both = (first: string, second: string) => { ipcMain.handle(first, run); ipcMain.handle(second, run) }\nboth('jobs.stop', 'x.y')"
        ]
      ],
      'x.y'
    ]
  ])('follows %s', (_name, files, key) => {
    const problems = check({}, [...app, ...files.map(([file = '', text = '']) => ({ file, text }))])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(`${key} (${page}:`)
    expect(problems[0]).toContain('has no agent tool')
  })

  it('reads a parameter that a wrapper uses for a request and for an event', () => {
    const text =
      "const both = (channel: string) => { ipcMain.handle(channel, run); window.webContents.send(channel) }\nboth('x.y')"
    const found = scanChannels([{ file: page, text }])
    const finding = { at: `${page}:2`, name: 'x.y' }
    expect(found).toEqual({ bridge: [finding], computed: [], handled: [finding] })
  })

  it('does not take another decorator for an IpcMethod', () => {
    const text =
      "import { Cached as Handle } from './cache'\nclass More { static groupName = 'x'; @Handle() y() {} }"
    expect(check({}, [...app, { file: page, text }])).toEqual([])
  })

  it.each([
    ['a loaded module', "(await import('./lib/pub')).publish('x.y')", 'loads src/main/lib/pub'],
    [
      'a module that is passed on',
      "import * as pub from './lib/pub'\nconst { publish } = pub",
      'loads src/main/lib/pub'
    ],
    [
      'a path that it does not know',
      "import { publish } from '~/lib/pub'\npublish('x.y')",
      'calls publish'
    ]
  ])('reports a wrapper behind %s, which it cannot follow', (_name, text, expression) => {
    const problems = check({}, [
      ...app,
      { file: 'src/main/lib/pub.ts', text: wrapper },
      { file: page, text }
    ])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('cannot read')
    expect(problems[0]).toContain(expression)
  })

  it('reports a tool that does not exist any more', () => {
    const problems = check(table({ 'jobs.stop': tool('stop_job') }))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('jobs.stop names the tool stop_job, which does not exist')
  })

  it('reports a field or value that the tool does not have', () => {
    expect(check(table({ 'jobs.stop': tool('manage_job action=pause') }))[0]).toContain(
      'does not list the value action=pause. It lists start, stop, again'
    )
    expect(check(table({ 'jobs.stop': tool('manage_job name') }))[0]).toContain(
      'has no field name. It has action, id, wait'
    )
    expect(check(table({ 'jobs.stop': tool('manage_job id=seven') }))[0]).toContain(
      'name the field alone'
    )
  })

  it('looks for fields together in one alternative of the schema', () => {
    const inputSchema = {
      $defs: { stop: { properties: { action: { const: 'stop' }, id: { type: 'string' } } } },
      anyOf: [
        { $ref: '#/$defs/stop' },
        { properties: { action: { const: 'start' }, wait: { type: 'boolean' } } }
      ],
      type: 'object'
    }
    const tools = [{ inputSchema, name: 'manage_job' }]
    const run = (uses: string) =>
      check({ ...table({ 'jobs.stop': tool(uses) }), toolOnly: {}, tools })
    expect(run('manage_job action=stop id')).toEqual([])
    expect(run('manage_job action=stop wait')).toHaveLength(1)
  })

  it('reads the values of a list whose schema has a slash in its name', () => {
    const inputSchema = {
      $defs: { 'jobs/Kind': { enum: ['started', 'stopped'] } },
      properties: { kinds: { items: { $ref: '#/$defs/jobs~1Kind' }, type: 'array' } },
      type: 'object'
    }
    const tools = [{ inputSchema, name: 'manage_job' }]
    const run = (uses: string) =>
      check({ ...table({ 'jobs.stop': tool(uses) }), toolOnly: {}, tools })
    expect(run('manage_job kinds=started|stopped')).toEqual([])
    expect(run('manage_job kinds=paused')).toHaveLength(1)
  })

  it('reports a tool that no row uses', () => {
    const problems = check({ toolOnly: {} })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('The tool count_jobs is in no row')
  })

  it('reports rows and notes that are out of date', () => {
    expect(check(table({ 'jobs.old': internal('gone') }))[0]).toContain('jobs.old is in the table')
    expect(check({ toolOnly: { count_jobs: 'x', old_tool: 'x' } })[0]).toContain('lists old_tool')
    expect(check({ toolOnly: { count_jobs: 'x', manage_job: 'x' } })[0]).toContain(
      'lists manage_job'
    )
    expect(check({ knownComputed: { 'src/gone.ts send(x)': 'x' } })[0]).toContain('which is gone')
    expect(check(table({ 'jobs:changed': twin('Jobs.Gone') }))[0]).toContain('repeats Jobs.Gone')
  })

  it('reserves local face review for the desktop recognition command', () => {
    expect(check(table({ 'Jobs.Start': windowOnly('local face review') }))).toContain(
      'Jobs.Start cannot use local face review. Only Parties.Faces owns that decision.'
    )
  })

  it('reserves local originals review for the desktop archive command', () => {
    expect(check(table({ 'Jobs.Start': windowOnly('local originals review') }))).toContain(
      'Jobs.Start cannot use local originals review. Only Parties.Originals owns that decision.'
    )
  })

  it('does not let a new action stay open, and drops a closed one from the list', () => {
    expect(check({ openActions: [] })[0]).toContain('new open actions are not allowed')
    expect(check(table({ 'Jobs.Watch': tool('manage_job') }))[0]).toContain(
      'Jobs.Watch is not open any more'
    )
  })
})
