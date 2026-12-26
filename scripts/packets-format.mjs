// How a packet document is read. The checker and the packet commands share it.
import { readFileSync } from "node:fs"

/** Blanks text without moving the line numbers of what follows. */
const blank = (value) => value.replace(/[^\n]/g, " ")

/**
 * Splits a document into its frontmatter (`data`) and its text (`body`). `prose` is the whole file with
 * the frontmatter and the fenced examples blanked, so its line numbers are those of the file.
 */
export const parseDocument = (raw) => {
  const source = raw.replaceAll("\r\n", "\n")
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source)
  if (!match) return { error: "missing YAML frontmatter" }
  try {
    const data = Bun.YAML.parse(match[1])
    const body = source.slice(match[0].length)
    const prose =
      blank(match[0]) + body.replace(/^ {0,3}(`{3,}|~{3,}).*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, blank)
    return { data, body, prose }
  } catch (error) {
    return { error: error.message }
  }
}

export const readDocument = (file) => parseDocument(readFileSync(file, "utf8"))

const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

/**
 * The rows of every table with a Status column. The first of these tables whose first column is `#` or
 * `Step` numbers the plan, and its rows carry the number as `step`.
 */
export const planRows = (prose) => {
  const lines = prose.split("\n")
  const rows = []
  let numbering = false
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].includes("|") || !cells(lines[i + 1]).every((cell) => /^:?-+:?$/.test(cell))) continue
    const header = cells(lines[i])
    const column = header.findIndex((cell) => /^status$/i.test(cell))
    if (column < 0) continue
    const numbered = !numbering && /^(#|step)$/i.test(header[0])
    numbering ||= numbered
    for (i += 2; i < lines.length && lines[i].includes("|"); i++) {
      const row = cells(lines[i])
      const step = numbered && /^\d+$/.test(row[0]) ? row[0] : undefined
      rows.push({ line: i + 1, step, status: row[column] ?? "", cells: row })
    }
    i--
  }
  return rows
}

/** The checkboxes under the Acceptance heading. Comments and quotations are not acceptance. */
export const acceptanceBoxes = (prose) => {
  const boxes = []
  let level = 0
  for (const [index, line] of prose.replace(/<!--[\s\S]*?-->/g, blank).split("\n").entries()) {
    const heading = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line)
    if (heading) {
      if (level && heading[1].length <= level) level = 0
      if (!level && /^acceptance\b/i.test(heading[2])) level = heading[1].length
      continue
    }
    const box = level ? /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\][ \t]+(.*)$/.exec(line) : null
    if (box) boxes.push({ line: index + 1, checked: box[1] !== " ", text: box[2].trim() })
  }
  return boxes
}

/** What a goal's own documents still leave open. Empty for a goal that may be called done. */
export const openWork = (spec, plan) => {
  const boxes = acceptanceBoxes(spec.prose)
  const steps = planRows(plan.prose).filter((row) => row.step)
  return [
    ...(boxes.length ? [] : ["SPEC.md has no checkbox under Acceptance"]),
    ...boxes.filter((box) => !box.checked).map((box) => `unchecked, SPEC.md:${box.line}: ${box.text}`),
    ...(steps.length ? [] : ["PLAN.md has no numbered step"]),
    ...steps
      .filter((row) => !/^(done|dropped)\b/.test(row.status))
      .map((row) => `step ${row.step} is ${row.status || "without a status"}`)
  ]
}

const paths = (value) => (Array.isArray(value) ? value : typeof value === "string" ? [value] : [])
const settled = (data) => data?.state === "answered" || data?.state === "superseded"
/** Files move, so a link may get a new target. Its words may not change. */
const wording = (body) =>
  body
    .replace(/\]\([^)\n]*\)/g, "]()")
    .replace(/^( {0,3}\[[^\]\n]+\]:).*$/gm, "$1")
    .trimEnd()

/**
 * Why the edit of a decision that is settled on main is refused, or undefined when it is allowed. Allowed
 * are link targets, `governs` and the marks a later decision leaves (`superseded_by`, `state: superseded`).
 */
export const frozenChange = (before, after) => {
  if (!settled(before.data)) return undefined
  const rule = "is settled on main. Write a new decision that supersedes it"
  if (after?.data === undefined || after.data === null) return `was removed or cannot be read, but it ${rule}`
  const keys = new Set([...Object.keys(before.data), ...Object.keys(after.data)])
  for (const key of ["governs", "superseded_by", "state"]) keys.delete(key)
  for (const key of keys) {
    if (JSON.stringify(before.data[key]) !== JSON.stringify(after.data[key])) return `changes ${key}, but it ${rule}`
  }
  if (!settled(after.data) || (before.data.state === "superseded" && after.data.state !== "superseded")) {
    return `changes state, but it ${rule}`
  }
  const marks = paths(after.data.superseded_by)
  if (paths(before.data.superseded_by).some((path) => !marks.includes(path))) {
    return `drops a superseded_by entry, but it ${rule}`
  }
  return wording(before.body) === wording(after.body) ? undefined : `changes its text, but it ${rule}`
}
