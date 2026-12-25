import type { Route, ToolUse } from './Parity.model'
import { parityTable } from './Parity.table'

const list = (values: string[]) => values.filter((value, at) => values.indexOf(value) === at)
const useText = ({ fields, tool }: ToolUse) =>
  [
    `\`${tool}\``,
    ...fields.map(({ name, values }) => [name, values.join('/')].filter(Boolean).join('='))
  ].join(' ')

/** The table as Markdown, one line for each group of actions. Run this file with Bun to print it. */
export const parityLedger = (table: Record<string, Route>): string => {
  const groups: Record<string, [string, Route][]> = {}
  for (const row of Object.entries(table)) {
    const group = /^(\w+)\.\w+$/.exec(row[0])?.[1] ?? 'bridge'
    groups[group] = [...(groups[group] ?? []), row]
  }
  const lines = Object.entries(groups).map(([group, rows]) => {
    const texts = (read: (key: string, route: Route) => string | false) =>
      list(rows.map(([key, route]) => read(key, route) || '').filter(Boolean)).join('; ')
    return [
      '',
      group,
      String(rows.length),
      list(rows.flatMap(([, route]) => ('uses' in route ? route.uses.map(useText) : []))).join(
        ', '
      ),
      texts((key, route) => route._tag === 'WindowOnly' && `${key}: ${route.reason}`),
      texts((key, route) => route._tag === 'Internal' && `${key}: ${route.note}`),
      texts((key, route) => route._tag === 'Todo' && `${key}: ${route.missing}`),
      ''
    ].join(' | ')
  })
  return [
    '| Group | Actions | Agent tools | Left to the person | Started by the app | Open |',
    '| --- | ---: | --- | --- | --- | --- |',
    ...lines.map((line) => line.trim())
  ].join('\n')
}

if (import.meta.main) {
  console.log(parityLedger(parityTable))
}
