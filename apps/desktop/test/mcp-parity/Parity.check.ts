import type { Route, ToolUse } from './Parity.model'
import { WindowReason } from './Parity.model'
import type { Finding, ScannedChannels } from './SourceScan'

export interface ToolDefinition {
  name: string
  inputSchema: object
}
export interface ParityInput extends ScannedChannels {
  /** Tags of all RPC groups. */
  rpc: string[]
  tools: ToolDefinition[]
  table: Record<string, Route>
  toolOnly: Record<string, string>
  knownComputed: Record<string, string>
  openActions: string[]
}

const tableFile = 'apps/desktop/test/mcp-parity/Parity.table.ts'
const prefixes: Record<string, string> = { Downloads: 'download', Files: 'fs' }

/** The older channel of an RPC: `Files.OpenFile` was `fs.openFile`. */
export const legacyChannel = (tag: string) => {
  const [group = '', method = ''] = tag.split('.')
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
  return `${prefixes[group] ?? lower(group)}.${lower(method)}`
}

/** What to do about a missing or open row. The guard prints it once below the problems. */
export const parityHelp = [
  `What to write in ${tableFile} for an action without a tool:`,
  "  tool('tool_name field=value')  An agent can do the same. Add or extend the tool in apps/desktop/src/main/mcp first.",
  '  argument(uses, note)           The action is a dialog, and a tool takes its result as a field.',
  '  internal(note)                 No person starts it. The note says what does.',
  '  windowOnly(reason)             It must stay with the person. The only reasons are:',
  `                                 ${WindowReason.literals.join(', ')}.`
].join('\n')

type Json = Record<string, unknown>
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : [])

/** The alternatives of a JSON schema, each with the properties of all its parts. */
const branches = (schema: Json, root: Json): Json[] => {
  if (typeof schema.$ref === 'string') {
    let target: unknown = root
    for (const part of schema.$ref.split('/').slice(1)) {
      const name = part.replaceAll('~1', '/').replaceAll('~0', '~')
      target = isJson(target) ? target[name] : undefined
    }
    return isJson(target) ? branches(target, root) : []
  }
  const { allOf, anyOf, oneOf, ...own } = schema
  const join = (left: Json, right: Json): Json => ({
    ...left,
    ...right,
    properties: {
      ...(isJson(left.properties) ? left.properties : {}),
      ...(isJson(right.properties) ? right.properties : {})
    }
  })
  const choices = [
    ...list(allOf).map((part) => [part]),
    ...[list(anyOf), list(oneOf)].filter((part) => part.length > 0)
  ]
  return choices.reduce<Json[]>(
    (all, choice) =>
      all.flatMap((left) =>
        choice.flatMap((part) => branches(part, root)).map((right) => join(left, right))
      ),
    [own]
  )
}

const allowedValues = (schema: Json, root: Json): string[] =>
  branches(schema, root).flatMap((branch) => {
    if (Array.isArray(branch.enum)) {
      return branch.enum.map(String)
    }
    if ('const' in branch) {
      return [String(branch.const)]
    }
    if (branch.type === 'boolean') {
      return ['true', 'false']
    }
    return isJson(branch.items) ? allowedValues(branch.items, root) : []
  })

const problemsOfUse = (action: string, use: ToolUse, tools: ToolDefinition[]): string[] => {
  const definition = tools.find((entry) => entry.name === use.tool)
  if (!definition) {
    return [
      `${action} names the tool ${use.tool}, which does not exist. Name the tool that replaced it in ${tableFile}, or, if none did, bring the action back to agents.`
    ]
  }
  const root: Json = { ...definition.inputSchema }
  const checked = branches(root, root).map((branch) => {
    const properties = isJson(branch.properties) ? branch.properties : {}
    return use.fields.flatMap(({ name, values }) => {
      const field = properties[name]
      if (!isJson(field)) {
        return [`has no field ${name}. It has ${Object.keys(properties).join(', ') || 'none'}`]
      }
      const allowed = allowedValues(field, root)
      return values
        .filter((value) => !allowed.includes(value))
        .map(
          (value) =>
            `does not list the value ${name}=${value}. It lists ${allowed.join(', ') || 'none: name the field alone'}`
        )
    })
  })
  const best = checked.toSorted((left, right) => left.length - right.length)[0] ?? []
  return best.map(
    (problem) =>
      `${action} needs ${use.tool} with other fields than it has: the tool ${problem}. Correct the row in ${tableFile} or the tool.`
  )
}

const firstOfEach = (findings: Finding[]): Record<string, string> => {
  const places: Record<string, string> = {}
  for (const { at, name } of findings) {
    places[name] ??= at
  }
  return places
}

/**
 * Compares the table with the code and returns one text for each thing the next developer has to do.
 * It proves that the named tools and fields exist. It cannot prove that a tool means the same as the
 * action: a row can still be wrong, so a person reads each new one.
 */
export const parityProblems = (input: ParityInput): string[] => {
  const { knownComputed, openActions, rpc, table, toolOnly, tools } = input
  const problems: string[] = []
  const twins = rpc.map(legacyChannel)
  const handled = firstOfEach(input.handled.filter(({ name }) => !twins.includes(name)))
  const bridge = firstOfEach(input.bridge)
  const actions: Record<string, string> = {
    ...bridge,
    ...handled,
    ...Object.fromEntries(rpc.map((tag) => [tag, 'an RPC of src/shared']))
  }

  for (const [key, place] of Object.entries(actions)) {
    if (!Object.hasOwn(table, key)) {
      problems.push(
        `${key} (${place}) has no agent tool and no reason why not. Add a row '${key}'.`
      )
    }
  }
  const used: string[] = []
  for (const [key, route] of Object.entries(table)) {
    if (!Object.hasOwn(actions, key)) {
      problems.push(
        `${key} is in the table but no longer in the code. Delete its row in ${tableFile}, or correct the name.`
      )
    }
    if (
      route._tag === 'WindowOnly' &&
      route.reason === 'local face review' &&
      key !== 'Parties.Faces'
    ) {
      problems.push(`${key} cannot use local face review. Only Parties.Faces owns that decision.`)
    }
    if (
      route._tag === 'WindowOnly' &&
      route.reason === 'local originals review' &&
      key !== 'Parties.Originals'
    ) {
      problems.push(
        `${key} cannot use local originals review. Only Parties.Originals owns that decision.`
      )
    }
    if (route._tag === 'Twin' && !Object.hasOwn(table, route.action)) {
      problems.push(`${key} repeats ${route.action}, which has no row in ${tableFile}.`)
    }
    if (route._tag === 'Todo' && !openActions.includes(key)) {
      problems.push(
        `${key} is open (${route.missing}), and new open actions are not allowed: add the tool or a reason.`
      )
    }
    for (const use of 'uses' in route ? route.uses : []) {
      used.push(use.tool)
      problems.push(...problemsOfUse(key, use, tools))
    }
  }
  for (const key of openActions) {
    if (table[key]?._tag !== 'Todo') {
      problems.push(`${key} is not open any more. Delete it from openActions in ${tableFile}.`)
    }
  }
  for (const { name } of tools) {
    if (!(used.includes(name) || Object.hasOwn(toolOnly, name))) {
      problems.push(
        `The tool ${name} is in no row. Add it to the row of the window action it does in ${tableFile}, or to toolOnly with a reason if the window has no such action.`
      )
    }
  }
  for (const name of Object.keys(toolOnly)) {
    if (used.includes(name) || !tools.some((entry) => entry.name === name)) {
      problems.push(
        `toolOnly in ${tableFile} lists ${name}, which a row uses or which does not exist. Delete it there.`
      )
    }
  }
  const computed = firstOfEach(input.computed)
  for (const [key, place] of Object.entries(computed)) {
    if (!Object.hasOwn(knownComputed, key)) {
      problems.push(
        `${place} uses a channel whose name this test cannot read: ${key}\n  Write the name as plain text or as a constant. If that is impossible, add the line above to knownComputed in ${tableFile} with a note, and give each channel it can carry a row.`
      )
    }
  }
  for (const key of Object.keys(knownComputed)) {
    if (!Object.hasOwn(computed, key)) {
      problems.push(`knownComputed in ${tableFile} lists "${key}", which is gone. Delete it there.`)
    }
  }
  return problems
}
