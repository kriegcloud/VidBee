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
interface Source extends SourceFile {
  calls: Call[]
  strings: Record<string, string[]>
  imports: Record<string, { name: string; from: string }>
  passed: { text: string; start: number }[]
}
interface Wrapper {
  file: string
  name: string
  index: number
  kind: Kind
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
const baseName = (path: string) => path.replace(/^.*\//, '').replace(/\.[cm]?[jt]sx?$/, '')
const isFunction = (node: Node | undefined): node is Node =>
  node !== undefined && /^(?:Arrow)?Function(?:Declaration|Expression)?$/.test(node.type)

/** Plain strings of an expression, or undefined when one part of it is computed. */
const readStrings = (
  node: Node,
  find: (path: string) => string[] | undefined
): string[] | undefined => {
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
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      return isNode(node.expression) ? readStrings(node.expression, find) : undefined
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

const readSource = (
  { file, text }: SourceFile,
  decorated: Finding[],
  computed: Finding[]
): Source => {
  const source: Source = { calls: [], file, imports: {}, passed: [], strings: {}, text }
  const parsed = parseSync(file, text)
  if (parsed.errors.length > 0) {
    throw new Error(`${file} cannot be parsed: ${parsed.errors[0]?.message}`)
  }
  const textOf = (node: Node) => text.slice(node.start, node.end).replace(/\s+/g, ' ')
  const pass = (value: unknown) => {
    for (const node of nodes(value)) {
      if (node.type === 'Identifier' || node.type === 'MemberExpression') {
        source.passed.push({ start: node.start, text: textOf(node) })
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
      if (
        !nodes(member.decorators).some((entry) => /^@(?:\w+\.)?IpcMethod\b/.test(textOf(entry)))
      ) {
        continue
      }
      const method = member.computed ? undefined : nameOf(member.key)
      const at = `${file}:${lineAt(text, member.start)}`
      if (groupName && method) {
        decorated.push({ at, name: `${groupName}.${method}` })
      } else {
        computed.push({
          at,
          name: `${file} @IpcMethod ${isNode(member.key) ? textOf(member.key) : ''}`
        })
      }
    }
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
          const local = nameOf(entry.local)
          if (local) {
            const from = isNode(node.source) ? String(node.source.value) : ''
            source.imports[local] = { from: baseName(from), name: nameOf(entry.imported) ?? local }
          }
        }
        return
      case 'ClassDeclaration':
      case 'ClassExpression':
        readClass(node)
        break
      case 'VariableDeclarator': {
        const [init] = nodes(node.init)
        const local = nameOf(node.id)
        functionName = local
        pass(init)
        if (local && init) {
          keepString(local, init)
          const [object] = init.type === 'TSAsExpression' ? nodes(init.expression) : [init]
          for (const entry of object?.type === 'ObjectExpression' ? nodes(object.properties) : []) {
            const key = nameOf(entry.key)
            if (key && isNode(entry.value)) {
              keepString(`${local}.${key}`, entry.value)
            }
          }
        }
        break
      }
      case 'Property':
        pass(node.value)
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
            callee: textOf(node.callee).replaceAll('?.', '.'),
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
  const sources = files.map((file) => readSource(file, found.handled, found.computed))
  const calls = sources.flatMap((source) => source.calls)
  const wrappers: Wrapper[] = []
  const wrapperOf = (source: Source, name: string) => {
    const imported = source.imports[name]
    return wrappers.find((wrapper) =>
      imported
        ? wrapper.name === imported.name && baseName(wrapper.file) === imported.from
        : wrapper.name === name && wrapper.file === source.file
    )
  }
  const findStrings = (source: Source, path: string): string[] | undefined => {
    const own = source.strings[path]
    if (own) {
      return own
    }
    const [local = '', ...rest] = path.split('.')
    const imported = source.imports[local]
    const target = imported && [imported.name, ...rest].join('.')
    return target === undefined
      ? undefined
      : sources.find((entry) => baseName(entry.file) === imported?.from && entry.strings[target])
          ?.strings[target]
  }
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
    const parameter = nameOf(arg)
    for (const scope of arg?.type === 'Identifier' ? call.scopes : []) {
      const index = scope.params.indexOf(parameter)
      if (index >= 0) {
        if (!scope.name) {
          break
        }
        const { name } = scope
        if (!wrappers.some((entry) => entry.file === source.file && entry.name === name)) {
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
      if (wrapperOf(call.source, call.callee) === wrapper) {
        read(call, call.args[wrapper.index], wrapper.kind)
      }
    }
  }
  for (const source of sources) {
    for (const { start, text } of source.passed) {
      if (/(?:^|\.)ipcMain(?:\.handle)?$/.test(text) || wrapperOf(source, text)) {
        addComputed(source, start, `passes ${text}`)
      }
    }
  }
  return found
}
