import * as A from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MergeConflict, RegistrationShape } from "./Merge.model.js";
import type { RegistrationFile } from "./Merge.model.js";

type Token = { readonly text: string; readonly start: number; readonly end: number };
type Entry = { readonly before: string; readonly text: string; readonly after: string };
const lexeme = /"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[^\s{}[\],:"/]+|[^\s]/gu;
const isComment = (text: string): boolean => Str.startsWith("//")(text) || Str.startsWith("/*")(text);

const scan = (source: string): Array<Token> => {
  const found: Array<Token> = [];
  for (const match of Str.matchAll(lexeme)(source)) {
    const [text] = match;
    if (match.index !== undefined) found.push({ text, start: match.index, end: match.index + text.length });
  }
  return found;
};

const tokens = (source: string): ReadonlyArray<Token> => A.filter(scan(source), (token) => !isComment(token.text));

const jsonText = (source: string, jsonc: boolean): string => {
  if (!jsonc) return source;
  const all = scan(source);
  const significant = A.filter(all, (token) => !isComment(token.text));
  const trailingCommas = HashSet.fromIterable(
    A.filterMap(significant, (token, index) => {
      const previous = significant[index - 1]?.text;
      const next = significant[index + 1]?.text;
      return token.text === "," &&
        previous !== "[" &&
        previous !== "{" &&
        previous !== "," &&
        (next === "}" || next === "]")
        ? Result.succeed(token.start)
        : Result.fail(undefined);
    })
  );
  const pieces: Array<string> = [];
  let cursor = 0;
  for (const token of all) {
    if (isComment(token.text) || HashSet.has(trailingCommas, token.start)) {
      pieces.push(Str.slice(cursor, token.start)(source), Str.replace(/[^\r\n]/gu, " ")(token.text));
      cursor = token.end;
    }
  }
  pieces.push(Str.slice(cursor)(source));
  return A.join(pieces, "");
};

const decodeJson = S.decodeUnknownResult(S.fromJsonString(S.Json));
const decodeKey = S.decodeUnknownResult(S.fromJsonString(S.String));

/**
 * Parses JSON or JSONC and checks the resolver-owned registration shape.
 *
 * **Example** (Validate a script table)
 *
 * ```ts
 * import { validateSource } from "./Source.js";
 * validateSource({ file: "package.json", source: '{"scripts":{}}', stage: "ours" });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const validateSource = ({
  file,
  source,
  stage,
}: {
  file: RegistrationFile;
  source: string;
  stage: string;
}): void => {
  const parsed = decodeJson(jsonText(source, Str.endsWith(".jsonc")(file)));
  if (Result.isFailure(parsed))
    throw MergeConflict.make({ file, key: stage, message: `Invalid JSON: ${parsed.failure.message}` });
  if (!S.is(RegistrationShape[file])(parsed.success))
    throw MergeConflict.make({ file, key: stage, message: "Invalid registration structure" });
};

const splitContainer = (source: string) => {
  const lexemes = tokens(source);
  const entries: Array<Entry & { readonly start: number }> = [];
  const open = lexemes[0];
  const close = lexemes.at(-1);
  if (open === undefined || close === undefined) return { entries, tail: "", trailingComma: false };

  let depth = 0;
  let boundary = open.end;
  let first: Token | undefined;
  let last: Token | undefined;
  let trailingComma = false;
  for (const token of A.dropRight(A.drop(lexemes, 1), 1)) {
    if (token.text === "," && depth === 0 && first !== undefined && last !== undefined) {
      entries.push({
        start: first.start,
        before: Str.slice(boundary, first.start)(source),
        text: Str.slice(first.start, last.end)(source),
        after: Str.slice(last.end, token.start)(source),
      });
      boundary = token.end;
      first = undefined;
      last = undefined;
      trailingComma = true;
    } else {
      first ??= token;
      last = token;
      trailingComma = false;
      if (token.text === "{" || token.text === "[") depth++;
      if (token.text === "}" || token.text === "]") depth--;
    }
  }
  if (first !== undefined && last !== undefined) {
    entries.push({
      start: first.start,
      before: Str.slice(boundary, first.start)(source),
      text: Str.slice(first.start, last.end)(source),
      after: "",
    });
    boundary = last.end;
  }
  return { entries, tail: Str.slice(boundary, close.start)(source), trailingComma };
};

const member = (file: RegistrationFile, source: string) => {
  const lexemes = tokens(source);
  const name = lexemes[0];
  const value = lexemes[2];
  const key = decodeKey(name?.text);
  if (Result.isFailure(key) || value === undefined)
    throw MergeConflict.make({ file, key: "<document>", message: "Missing property name or value" });
  return { key: key.success, offset: value.start, value: Str.slice(value.start)(source) };
};

type Section = {
  readonly name: string;
  readonly before: string;
  readonly after: string;
  readonly open: string;
  readonly close: string;
  readonly tail: string;
  readonly trailingComma: boolean;
  readonly entries: ReadonlyArray<{
    readonly key: string;
    readonly value: S.Json;
    readonly valueOffset: number;
    readonly source: Entry;
  }>;
};

/**
 * Extracts indexed entries and the original source framing of a registration list.
 *
 * **Example** (Find the key and source of a script)
 *
 * ```ts
 * import { readSection } from "./Source.js";
 * const scripts = readSection({ file: "package.json", source: '{"scripts":{"test":"vitest"}}', path: ["scripts"] });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readSection = ({
  file,
  source,
  path,
  rowKey,
}: {
  file: RegistrationFile;
  source: string;
  path: ReadonlyArray<string>;
  rowKey?: string | undefined;
}): Section => {
  const name = A.join(path, ".");
  let before = "";
  let after = "";
  let region = source;
  for (const part of path) {
    const members = A.map(splitContainer(region).entries, (entry) => ({
      ...member(file, entry.text),
      start: entry.start,
    }));
    const candidates = A.filter(members, (property) => property.key === part);
    const candidate = candidates[0];
    if (candidates.length !== 1 || candidate === undefined)
      throw MergeConflict.make({ file, key: name, message: `Expected one property named ${part}` });
    const start = candidate.start + candidate.offset;
    before += Str.slice(0, start)(region);
    after = Str.slice(start + candidate.value.length)(region) + after;
    region = candidate.value;
  }
  const { entries, tail, trailingComma } = splitContainer(region);
  const isObject = Str.startsWith("{")(region);
  const keyed = A.map(entries, (entry) => {
    const property = isObject ? member(file, entry.text) : undefined;
    const parsed = decodeJson(jsonText(property?.value ?? entry.text, Str.endsWith(".jsonc")(file)));
    if (Result.isFailure(parsed)) throw MergeConflict.make({ file, key: name, message: parsed.failure.message });
    const value = parsed.success;
    const key = property?.key ?? (typeof value === "string" ? value : undefined);
    if (key !== undefined) return { key, value, valueOffset: property?.offset ?? 0, source: entry };
    if (rowKey !== undefined && S.is(S.JsonObject)(value)) {
      const field = value[rowKey];
      if (typeof field === "string") return { key: field, value, valueOffset: 0, source: entry };
    }
    throw MergeConflict.make({ file, key: name, message: "Entry has no string key" });
  });
  if (HashSet.size(HashSet.fromIterable(A.map(keyed, (entry) => entry.key))) !== keyed.length)
    throw MergeConflict.make({ file, key: name, message: "Duplicate entry key" });
  return {
    name,
    before,
    after,
    open: isObject ? "{" : "[",
    close: isObject ? "}" : "]",
    tail,
    trailingComma,
    entries: keyed,
  };
};

const hasComment = (source: string): boolean => A.some(scan(source), (token) => isComment(token.text));

/**
 * Reuses each selected entry's source spelling, including mixed row formatting.
 *
 * **Example** (Render an empty script object)
 *
 * ```ts
 * import { readSection, renderSection } from "./Source.js";
 * const section = readSection({ file: "package.json", source: '{"scripts":{}}', path: ["scripts"] });
 * const scripts = renderSection({ section, entries: [] });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const renderSection = ({ section, entries }: { section: Section; entries: ReadonlyArray<Entry> }): string => {
  const body = A.map(entries, (entry, index) => {
    // Compact arrays and objects conventionally omit the first separator's leading space.
    const firstPrefix = section.entries[0]?.source.before ?? entry.before;
    const firstWhitespace = hasComment(entry.before) || hasComment(firstPrefix) ? entry.before : firstPrefix;
    const space = entry.before === "" && firstPrefix === "" ? "" : " ";
    const before = index === 0 ? firstWhitespace : entry.before === "" ? space : entry.before;
    const comma = index < entries.length - 1 || section.trailingComma ? "," : "";
    return before + entry.text + entry.after + comma;
  });
  return section.open + A.join(body, "") + section.tail + section.close;
};
