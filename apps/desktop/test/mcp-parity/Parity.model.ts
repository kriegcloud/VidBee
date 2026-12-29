import { LiteralKit } from '@vidbee/schema/LiteralKit'
import * as S from 'effect/Schema'

/** The only reasons for which a person's action may stay in the window. The list is fixed. */
export const WindowReason = LiteralKit([
  'window chrome',
  'focus',
  'zoom',
  'theme preview',
  'drag and drop',
  'clipboard',
  'system share menu',
  'navigation',
  'playback surface',
  'local face review',
  'local originals review',
  'sign-in or credentials',
  'MCP server control'
])
type WindowReason = typeof WindowReason.Type

/** A tool with the fields, and the values of these fields, that do what the window does. */
const ToolUse = S.Struct({
  fields: S.Array(S.Struct({ name: S.NonEmptyString, values: S.Array(S.NonEmptyString) })),
  tool: S.String.check(S.isPattern(/^[a-z]+(?:_[a-z]+)+$/))
})
export type ToolUse = typeof ToolUse.Type

const Route = S.Union([
  S.TaggedStruct('Tool', { note: S.String, uses: S.NonEmptyArray(ToolUse) }),
  S.TaggedStruct('Argument', { note: S.NonEmptyString, uses: S.NonEmptyArray(ToolUse) }),
  S.TaggedStruct('Protocol', { note: S.NonEmptyString }),
  S.TaggedStruct('WindowOnly', { note: S.String, reason: WindowReason }),
  S.TaggedStruct('Internal', { note: S.NonEmptyString }),
  S.TaggedStruct('Twin', { action: S.NonEmptyString }),
  S.TaggedStruct('Todo', { missing: S.NonEmptyString, uses: S.Array(ToolUse) })
])
export type Route = typeof Route.Type
const decodeRoute = S.decodeUnknownSync(Route)

const parseUses = (text: string): ToolUse[] => {
  const uses: { fields: { name: string; values: string[] }[]; tool: string }[] = []
  for (const word of text.split(' ').filter(Boolean)) {
    const [name = '', values] = word.split('=')
    const last = uses.at(-1)
    if (last && !name.includes('_')) {
      last.fields.push({ name, values: values ? values.split('|') : [] })
    } else {
      uses.push({ fields: [], tool: word })
    }
  }
  return uses
}

/** Tools that do the same, each followed by its fields: `manage_task action=pause|resume get_task`. */
export const tool = (uses: string, note = '') =>
  decodeRoute({ _tag: 'Tool', note, uses: parseUses(uses) })
/** A dialog of the window whose result a tool takes as a field. */
export const argument = (uses: string, note: string) =>
  decodeRoute({ _tag: 'Argument', note, uses: parseUses(uses) })
/** Answered by the MCP protocol itself. */
export const protocol = (note: string) => decodeRoute({ _tag: 'Protocol', note })
/** Stays with the person, for one of the reasons of `WindowReason`. */
export const windowOnly = (reason: WindowReason, note = '') =>
  decodeRoute({ _tag: 'WindowOnly', note, reason })
/** No person starts it. The note says what does. */
export const internal = (note: string) => decodeRoute({ _tag: 'Internal', note })
/** The same as another row, over an older channel. */
export const twin = (action: string) => decodeRoute({ _tag: 'Twin', action })
/** An agent cannot do this, or only the part that `uses` names. */
export const todo = (missing: string, uses = '') =>
  decodeRoute({ _tag: 'Todo', missing, uses: parseUses(uses) })
