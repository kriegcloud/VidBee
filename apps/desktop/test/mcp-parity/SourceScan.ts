import { posix } from 'node:path'
import { parseSync } from 'vite'

export interface SourceFile {
  file: string
  text: string
}
export interface Finding {
  name: string
  at: string
}
export interface ScannedChannels {
  /** Requests of the window that the main process answers. */
  handled: Finding[]
  /** Every other name that crosses between the window and the main process. */
  bridge: Finding[]
  /** Places whose channel name the scan cannot read, as `file expression`. */
  computed: Finding[]
}

type Kind = 'handled' | 'bridge'
type Node = Record<string, unknown> & { type: string; start: number; end: number }
interface Scope {
  name: string | undefined
  params: (string | undefined)[]
}
interface Call {
  callee: string
  args: Node[]
  scopes: Scope[]
  source: Source
  start: number
}
/** A name that stands for `name` of the module `from`, or of the same file without `from`. */
interface Link {
  /** The local or exported name. `*` for `export * from`. */
  as: string
  /** `*` for the whole module. */
  name: string
  from?: string
}
interface Source extends SourceFile {
  calls: Call[]
  strings: Record<string, string[]>
  links: Link[]
  /** Names that other modules can use, without those of `export * from`. */
  exports: string[]
  /** Modules that are loaded in a way that does not show which names are used. */
  loaded: { from: string; start: number }[]
  passed: { text: string; start: number }[]
  /** Methods with decorators. Only the links of all files say which decorator is `IpcMethod`. */
  methods: { decorators: string[]; finding: Finding; readable: boolean }[]
}
interface Wrapper {
  file: string
  name: string
  index: number
  kind: Kind
}

/** A name in a module. It has no source when the module is not among the scanned files. */
interface Target {
  module: string
  name: string
  source?: Source
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
const nodes = (value: unknown): Node[] =>
  Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []
const nameOf = (value: unknown): string | undefined => {
  if (!isNode(value)) {
    return undefined
  }
  if (value.type === 'AssignmentPattern') {
    return nameOf(value.left)
  }
  const name = value.name ?? (value.type === 'Literal' ? value.value : undefined)
  return typeof name === 'string' ? name : undefined
}
const baseName = (path: string) => path.replace(/^.*\//, '')
/** The path of a module without its extension, and the folder for an index file. */
const moduleOf = (path: string) => path.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '')
const aliases: Record<string, string> = {
  '@main': 'src/main',
  '@renderer': 'src/renderer/src',
  '@shared': 'src/shared'
}
/** The module that an import names. The name of a package stays as it is. */
const resolveModule = (file: string, specifier: string) => {
  const [root = '', ...rest] = specifier.split('/')
  const path = root.startsWith('.')
    ? posix.join(posix.dirname(file), specifier)
    : [aliases[root] ?? root, ...rest].join('/')
  return moduleOf(path.replace(/\/$/, ''))
}
/** Electron has the same names in `electron`, `electron/main`, `electron/renderer` and `electron/common`. */
const isElectron = (from: string | undefined) =>
  /^electron(?:\/(?:main|renderer|common))?$/.test(from ?? '')
/** A link to all of a module. The default export of Electron is the whole module too. */
const isWhole = ({ from, name }: Link) => name === '*' || (name === 'default' && isElectron(from))
const isFunction = (node: Node | undefined): node is Node =>
  node !== undefined && /^(?:Arrow)?Function(?:Declaration|Expression)?$/.test(node.type)

const wrappings = [
  'ChainExpression',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion'
]
/** The expression inside casts, `satisfies`, `!` and parentheses, which change nothing at run time. */
const bare = (node: Node): Node =>
  wrappings.includes(node.type) && isNode(node.expression) ? bare(node.expression) : node

/** Plain strings of an expression, or undefined when one part of it is computed. */
const readStrings = (
  wrapped: Node,
  find: (path: string) => string[] | undefined
): string[] | undefined => {
  const node = bare(wrapped)
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [node.value] : undefined
    case 'TemplateLiteral': {
      const [part, ...more] = nodes(node.quasis)
      const cooked = part?.value
      return more.length === 0 &&
        typeof cooked === 'object' &&
        cooked !== null &&
        'cooked' in cooked
        ? [String(cooked.cooked)]
        : undefined
    }
    case 'ConditionalExpression': {
      const parts = nodes([node.consequent, node.alternate]).map((part) => readStrings(part, find))
      return parts.every((part) => part !== undefined) ? parts.flat() : undefined
    }
    case 'Identifier':
      return find(String(node.name))
    case 'MemberExpression': {
      const owner = nameOf(node.object)
      const key = nameOf(node.property)
      return owner && key && !node.computed ? find(`${owner}.${key}`) : undefined
    }
    default:
      return undefined
  }
}

const readSource = ({ file, text }: SourceFile): Source => {
  const source: Source = {
    calls: [],
    exports: [],
    file,
    links: [],
    loaded: [],
    methods: [],
    passed: [],
    strings: {},
    text
  }
  const parsed = parseSync(file, text)
  if (parsed.errors.length > 0) {
    throw new Error(`${file} cannot be parsed: ${parsed.errors[0]?.message}`)
  }
  const textOf = (node: Node) => text.slice(node.start, node.end).replace(/\s+/g, ' ')
  /** `(ipcMain as Bus)!['handle']` is read as `ipcMain.handle`. */
  const pathOf = (value: Node): string => {
    const node = bare(value)
    if (node.type === 'Identifier') {
      return String(node.name)
    }
    if (node.type === 'MemberExpression' && isNode(node.object) && isNode(node.property)) {
      const key = node.computed ? readStrings(node.property, () => undefined)?.[0] : undefined
      const owner = pathOf(node.object)
      return node.computed && key === undefined
        ? `${owner}[${textOf(node.property)}]`
        : `${owner}.${key ?? textOf(node.property)}`
    }
    return textOf(value)
  }
  const pass = (value: unknown) => {
    for (const node of nodes(value).map(bare)) {
      if (node.type === 'Identifier' || node.type === 'MemberExpression') {
        source.passed.push({ start: node.start, text: pathOf(node) })
      }
    }
  }
  const keepString = (name: string, value: Node) => {
    const strings = readStrings(value, () => undefined)
    if (strings) {
      source.strings[name] = [...(source.strings[name] ?? []), ...strings]
    }
  }
  const readClass = (node: Node) => {
    const members = isNode(node.body) ? nodes(node.body.body) : []
    const group = members.find((member) => nameOf(member.key) === 'groupName')?.value
    const groupName = isNode(group) ? readStrings(group, () => undefined)?.[0] : undefined
    for (const member of members) {
      const decorators = nodes(member.decorators)
        .flatMap((entry) => nodes(entry.expression))
        .map(bare)
        .flatMap((entry) => (entry.type === 'CallExpression' ? nodes(entry.callee) : [entry]))
        .map(pathOf)
      if (decorators.length === 0) {
        continue
      }
      const method = member.computed ? undefined : nameOf(member.key)
      const readable = Boolean(groupName && method)
      const name = readable
        ? `${groupName}.${method}`
        : `${file} @IpcMethod ${isNode(member.key) ? textOf(member.key) : ''}`
      const at = `${file}:${lineAt(text, member.start)}`
      source.methods.push({ decorators, finding: { at, name }, readable })
    }
  }
  const link = (as: string | undefined, name: string | undefined, from?: string) => {
    if (as && name) {
      source.links.push({ as, from, name })
    }
  }
  const exportName = (name: string | undefined) => {
    if (name) {
      source.exports.push(name)
    }
  }
  const moduleFrom = (value: unknown) => {
    const specifier = nameOf(value)
    return specifier === undefined ? undefined : resolveModule(file, specifier)
  }
  const linked: Node[] = []
  /** Reads `const { a } = await import('b')` and `const b = await import('b')` like an import. */
  const linkLoaded = (id: unknown, init: Node | undefined) => {
    const [loaded] = init?.type === 'AwaitExpression' ? nodes(init.argument) : []
    const from = loaded?.type === 'ImportExpression' ? moduleFrom(loaded.source) : undefined
    if (!(loaded && from && isNode(id))) {
      return
    }
    const entries = id.type === 'ObjectPattern' ? nodes(id.properties) : []
    if (id.type === 'Identifier') {
      link(nameOf(id), '*', from)
    } else if (entries.length > 0 && entries.every((entry) => nameOf(entry.value))) {
      for (const entry of entries) {
        link(nameOf(entry.value), nameOf(entry.key), from)
      }
    } else {
      return
    }
    linked.push(loaded)
  }
  const visit = (value: unknown, scopes: Scope[], name?: string): void => {
    if (Array.isArray(value)) {
      for (const entry of value) {
        visit(entry, scopes)
      }
      return
    }
    if (!isNode(value)) {
      return
    }
    const node = value
    let inner = scopes
    let functionName: string | undefined
    if (isFunction(node)) {
      const params = nodes(node.params).map(nameOf)
      inner = [{ name: nameOf(node.id) ?? name, params }, ...scopes]
    }
    switch (node.type) {
      case 'ImportDeclaration':
        for (const entry of nodes(node.specifiers)) {
          const whole = entry.type === 'ImportNamespaceSpecifier' ? '*' : 'default'
          link(nameOf(entry.local), nameOf(entry.imported) ?? whole, moduleFrom(node.source))
        }
        return
      case 'ExportAllDeclaration':
        exportName(nameOf(node.exported))
        link(nameOf(node.exported) ?? '*', '*', moduleFrom(node.source))
        return
      case 'ExportNamedDeclaration':
        for (const entry of nodes(node.specifiers)) {
          exportName(nameOf(entry.exported))
          link(nameOf(entry.exported), nameOf(entry.local), moduleFrom(node.source))
        }
        for (const entry of nodes(node.declaration)) {
          for (const { id } of [entry, ...nodes(entry.declarations)]) {
            exportName(nameOf(id))
          }
        }
        break
      case 'ExportDefaultDeclaration':
        exportName('default')
        if (isNode(node.declaration)) {
          link('default', nameOf(node.declaration) ?? nameOf(node.declaration.id))
        }
        break
      case 'ImportExpression': {
        const from = linked.includes(node) ? undefined : moduleFrom(node.source)
        if (from) {
          source.loaded.push({ from, start: node.start })
        }
        break
      }
      case 'ClassDeclaration':
      case 'ClassExpression':
        readClass(node)
        break
      case 'VariableDeclarator': {
        const [init] = nodes(node.init)
        const local = nameOf(node.id)
        functionName = local
        pass(init)
        linkLoaded(node.id, init)
        if (local && init) {
          keepString(local, init)
          const object = bare(init)
          for (const entry of object.type === 'ObjectExpression' ? nodes(object.properties) : []) {
            const key = nameOf(entry.key)
            if (key && isNode(entry.value)) {
              keepString(`${local}.${key}`, entry.value)
            }
          }
        }
        break
      }
      case 'ObjectExpression':
        pass(nodes(node.properties).map((entry) => entry.value))
        break
      case 'AssignmentExpression':
        pass([node.left, node.right])
        break
      case 'CallExpression':
      case 'NewExpression': {
        const args = nodes(node.arguments)
        pass(args)
        if (isNode(node.callee)) {
          source.calls.push({
            args,
            callee: pathOf(node.callee).replaceAll('?.', '.'),
            scopes,
            source,
            start: node.start
          })
        }
        break
      }
      default:
    }
    for (const key of Object.keys(node)) {
      if (key !== 'type' && key !== 'start' && key !== 'end') {
        visit(node[key], inner, key === 'init' ? functionName : undefined)
      }
    }
  }
  visit(parsed.program, [])
  // `import { ipcMain as main }`: the patterns below know only the names of Electron.
  const plain = (path: string) => {
    const [local, ...rest] = path.split('.')
    const alias = source.links.find((entry) => entry.as === local && isElectron(entry.from))
    return alias && !isWhole(alias) ? [alias.name, ...rest].join('.') : path
  }
  for (const call of source.calls) {
    call.callee = plain(call.callee)
  }
  for (const entry of source.passed) {
    entry.text = plain(entry.text)
  }
  return source
}

const lineAt = (text: string, start: number) => text.slice(0, start).split('\n').length

const listens =
  /(?:^|\.)(?:ipcMain|ipcRenderer|ipc|api|ipcEvents)\.(?:on|once|addListener|prependListener)$/
const handles = /(?:^|\.)(?:ipcMain|ipc)\.handle(?:Once)?$/
const sends = /\.(?:send|sendSync|sendToFrame|sendToHost)$/
const rendererSends =
  /(?:^|\.)(?:ipcRenderer|ipc|api|ipcEvents)\.(?:send|sendSync|sendToHost|postMessage)$/
const portSends = /(?:[wW]ebContents|[cC]ontents|[fF]rame|sender)\.postMessage$/
const exposes = /(?:^|\.)(?:exposeInMainWorld|exposeInIsolatedWorld)$/
const protocols = /(?:^|\.)protocol\.(?:handle|register\w+Protocol|intercept\w+Protocol)$/

const sinkOf = ({ callee, source, args }: Call): { kind: Kind; prefix?: string } | undefined => {
  if (args.length === 0) {
    return undefined
  }
  if (handles.test(callee)) {
    return { kind: 'handled' }
  }
  if (exposes.test(callee)) {
    return { kind: 'bridge', prefix: 'exposed ' }
  }
  if (protocols.test(callee)) {
    return { kind: 'bridge', prefix: 'protocol ' }
  }
  const inWindow = source.file.startsWith('src/renderer/')
  return listens.test(callee) ||
    portSends.test(callee) ||
    (inWindow ? rendererSends : sends).test(callee)
    ? { kind: 'bridge' }
    : undefined
}

/**
 * Reads every channel between the window and the main process from the source text. A function that
 * hands its own parameter on as the channel counts as a channel call too, so its callers are read.
 */
export const scanChannels = (files: SourceFile[]): ScannedChannels => {
  const found: ScannedChannels = { bridge: [], computed: [], handled: [] }
  const sources = files.map(readSource)
  const calls = sources.flatMap((source) => source.calls)
  const wrappers: Wrapper[] = []
  const modules: Record<string, Source[]> = {}
  for (const source of sources) {
    const path = moduleOf(source.file)
    modules[path] = [...(modules[path] ?? []), source]
  }
  /** Every definition that a name in a file can stand for, through imports and exports. */
  const targetsOf = (source: Source, path: string, depth = 0): Target[] => {
    const [local = '', ...rest] = path.split('.')
    const targets: Target[] = [{ module: moduleOf(source.file), name: path, source }]
    for (const { as, from, name } of depth < 9 ? source.links : []) {
      if (as !== local && as !== '*') {
        continue
      }
      const next = as === '*' ? path : (name === '*' ? rest : [name, ...rest]).join('.')
      const files = from === undefined ? [source] : modules[from]
      if (files) {
        targets.push(...files.flatMap((file) => targetsOf(file, next, depth + 1)))
      } else if (from) {
        targets.push({ module: from, name: next })
      }
    }
    return targets
  }
  const cache: Record<string, Target[]> = {}
  const targets = (source: Source, path: string) => {
    const key = `${source.file} ${path}`
    cache[key] ??= targetsOf(source, path)
    return cache[key]
  }
  // A decorator can have another name here, or in a file between here and its package.
  for (const source of sources) {
    for (const { decorators, finding, readable } of source.methods) {
      const names = decorators.flatMap((path) => targets(source, path)).map(({ name }) => name)
      if (names.some((name) => /(?:^|\.)IpcMethod$/.test(name))) {
        found[readable ? 'handled' : 'computed'].push(finding)
      }
    }
  }
  /** One function has several entries when it hands on several parameters or one in several ways. */
  const wrappersOf = (source: Source, path: string) =>
    wrappers.filter((wrapper) =>
      targets(source, path).some(
        (target) => target.name === wrapper.name && target.source?.file === wrapper.file
      )
    )
  const exportsOf = (source: Source, depth = 0): string[] => [
    ...source.exports,
    ...source.links
      .filter(({ as }) => as === '*' && depth < 9)
      .flatMap(({ from }) => modules[from ?? ''] ?? [])
      .flatMap((file) => exportsOf(file, depth + 1))
  ]
  const findStrings = (source: Source, path: string): string[] | undefined =>
    targets(source, path)
      .map((target) => target.source?.strings[target.name])
      .find((strings) => strings !== undefined)
  const seen: Record<string, number> = {}
  const addComputed = (source: Source, start: number, expression: string) => {
    const key = `${source.file} ${expression}`
    seen[key] = (seen[key] ?? 0) + 1
    found.computed.push({
      at: `${source.file}:${lineAt(source.text, start)}`,
      name: seen[key] === 1 ? key : `${key} #${seen[key]}`
    })
  }
  const read = (call: Call, arg: Node | undefined, kind: Kind, prefix = '') => {
    const { source } = call
    const at = `${source.file}:${lineAt(source.text, call.start)}`
    const plainArg = arg && bare(arg)
    const parameter = nameOf(plainArg)
    for (const scope of plainArg?.type === 'Identifier' ? call.scopes : []) {
      const index = scope.params.indexOf(parameter)
      if (index >= 0) {
        if (!scope.name) {
          break
        }
        const { name } = scope
        const known = wrappers.some(
          (entry) =>
            entry.file === source.file &&
            entry.name === name &&
            entry.index === index &&
            entry.kind === kind
        )
        if (!known) {
          wrappers.push({ file: source.file, index, kind, name })
        }
        return
      }
    }
    const names = arg && readStrings(arg, (path) => findStrings(source, path))
    if (names) {
      found[kind].push(...names.map((name) => ({ at, name: `${prefix}${name}` })))
    } else {
      const text = arg ? source.text.slice(arg.start, arg.end).replace(/\s+/g, ' ') : ''
      addComputed(source, call.start, `${call.callee}(${text})`)
    }
  }
  for (const call of calls) {
    const sink = sinkOf(call)
    if (sink) {
      read(call, call.args[0], sink.kind, sink.prefix)
    }
  }
  // The list grows while it is read: a caller can itself be such a function.
  for (const wrapper of wrappers) {
    for (const call of calls) {
      if (wrappersOf(call.source, call.callee).includes(wrapper)) {
        read(call, call.args[wrapper.index], wrapper.kind)
      }
    }
  }
  for (const source of sources) {
    for (const { start, text } of source.passed) {
      if (/(?:^|\.)ipcMain(?:\.handle)?$/.test(text) || wrappersOf(source, text).length > 0) {
        addComputed(source, start, `passes ${text}`)
      }
    }
    // Uses that may reach such a function, but do not say so in a way that the scan can follow.
    for (const { callee, start } of source.calls) {
      const lost = targets(source, callee).some(
        (target) =>
          !target.source &&
          wrappers.some(
            ({ file, name }) =>
              name === target.name && baseName(moduleOf(file)) === baseName(target.module)
          )
      )
      if (lost) {
        addComputed(source, start, `calls ${callee}`)
      }
    }
    const whole = source.passed.flatMap(({ start, text }) =>
      source.links
        .filter((entry) => entry.as === text && isWhole(entry))
        .map(({ from }) => ({ from, start }))
    )
    for (const { from, start } of [...source.loaded, ...whole]) {
      const reached =
        isElectron(from) ||
        modules[from ?? '']?.some((file) =>
          exportsOf(file).some((name) => wrappersOf(file, name).length > 0)
        )
      if (reached) {
        addComputed(source, start, `loads ${from}`)
      }
    }
  }
  return found
}
