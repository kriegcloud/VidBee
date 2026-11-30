import { isDeepStrictEqual } from "node:util";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MergeConflict } from "./Merge.model.js";
import { readSection, renderSection, validateSource } from "./Source.js";
import type { MergeResolution, RegistrationFile, StageTexts } from "./Merge.model.js";

type Section = ReturnType<typeof readSection>;
type Entry = Section["entries"][number];
type Order = ReadonlyArray<string>;
type Conflict = (key: string, message: string, ours?: Entry["value"], theirs?: Entry["value"]) => never;

const layout = {
  "standards/scope.json": [{ path: ["files"], key: "file" }],
  "biome.jsonc": [{ path: ["files", "includes"], key: undefined }],
  "biome.legacy.jsonc": [{ path: ["files", "includes"], key: undefined }],
  "package.json": [{ path: ["scripts"], key: undefined }],
  "apps/desktop/port-units.json": [
    { path: ["files"], key: "file" },
    { path: ["renames"], key: "from" },
  ],
  "apps/desktop/port-units.baseline.json": [
    { path: ["files"], key: "file" },
    { path: ["renames"], key: "from" },
  ],
  "apps/desktop/tsconfig.ported.node.json": [{ path: ["files"], key: undefined }],
  "apps/desktop/tsconfig.ported.web.json": [{ path: ["files"], key: undefined }],
  "apps/desktop/tsconfig.ported.test.json": [{ path: ["files"], key: undefined }],
};

const indexEntries = (section: Section) => HashMap.fromIterable(A.map(section.entries, (entry) => [entry.key, entry]));
const keys = (section: Section) => A.map(section.entries, (entry) => entry.key);

const insertionsByAnchor = (order: Order, common: HashSet.HashSet<string>) => {
  const groups = MutableHashMap.empty<string | undefined, Array<string>>();
  let anchor: string | undefined;
  for (const key of order) {
    if (HashSet.has(common, key)) {
      anchor = key;
    } else {
      const group = MutableHashMap.get(groups, anchor);
      if (Option.isSome(group)) group.value.push(key);
      else MutableHashMap.set(groups, anchor, [key]);
    }
  }
  return groups;
};

const beforeOrAfter = (base: string, ours: string, theirs: string, conflict: Conflict, key: string): string => {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  return conflict(key, "Both sides changed text outside the registration section");
};

const mergeOrder = (ours: Order, theirs: Order): Order => {
  const shared = HashSet.intersection(HashSet.fromIterable(ours), HashSet.fromIterable(theirs));
  const inserted = insertionsByAnchor(theirs, shared);
  const merged: Array<string> = [];
  let anchor: string | undefined;
  for (const key of ours) {
    if (HashSet.has(shared, key)) {
      merged.push(...Option.getOrElse(MutableHashMap.get(inserted, anchor), () => []));
      anchor = key;
    }
    merged.push(key);
  }
  merged.push(...Option.getOrElse(MutableHashMap.get(inserted, anchor), () => []));
  return merged;
};

const namedRun = /^bun run ([A-Za-z0-9_][A-Za-z0-9_.:-]*)$/u;
const safeCommand = /^[\w@./:+*=,%-]+(?: +[\w@./:+*=,%-]+)*$/u;
const shellReserved = HashSet.make(
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "case",
  "esac",
  "for",
  "select",
  "while",
  "until",
  "do",
  "done",
  "function",
  "in",
  "time",
  "coproc",
  "!"
);
const assignment = /^[A-Za-z_]\w*=/u;
const pathArgument = /^(?:\.{0,2}\/)?[\w@][\w@./-]*(?:\/|\.)[\w@./-]+$/u;

const appendScript = (base: string, ours: string, theirs: string): string | undefined => {
  if (!(Str.startsWith(base)(ours) && Str.startsWith(base)(theirs))) return undefined;
  const baseSteps = Str.split(" && ")(base);
  const last = baseSteps.at(-1);
  if (last === undefined || !A.every(baseSteps, (step) => safeCommand.test(step))) return undefined;
  const left = Str.slice(base.length)(ours);
  const right = Str.slice(base.length)(theirs);

  if (
    A.every(
      [left, right],
      (suffix) =>
        Str.startsWith(" && ")(suffix) &&
        A.every(Str.split(" && ")(Str.slice(4)(suffix)), (step) => namedRun.test(step))
    )
  )
    return base + left + right;

  const executable = A.findFirst(Str.split(" ")(last), (word) => word !== "" && !assignment.test(word));
  if (
    Option.isSome(executable) &&
    !HashSet.has(shellReserved, executable.value) &&
    A.every(
      [left, right],
      (suffix) =>
        Str.startsWith(" ")(suffix) &&
        A.every(Str.split(" ")(Str.slice(1)(suffix)), (argument) => pathArgument.test(argument))
    )
  )
    return base + left + right;

  return undefined;
};

const encodeString = S.encodeResult(S.fromJsonString(S.String));

const chooseEntry = (
  key: string,
  base: Entry | undefined,
  ours: Entry | undefined,
  theirs: Entry | undefined,
  conflict: Conflict,
  appendedScripts: Array<Entry> | undefined
): Entry | undefined => {
  if (isDeepStrictEqual(ours?.value, theirs?.value) || isDeepStrictEqual(theirs?.value, base?.value)) return ours;
  if (isDeepStrictEqual(ours?.value, base?.value)) return theirs;
  if (
    appendedScripts !== undefined &&
    typeof base?.value === "string" &&
    typeof ours?.value === "string" &&
    typeof theirs?.value === "string"
  ) {
    const value = appendScript(base.value, ours.value, theirs.value);
    if (value !== undefined) {
      const command = encodeString(value);
      if (Result.isFailure(command))
        return conflict(key, "Unable to encode the merged script", ours.value, theirs.value);
      const entry = {
        ...ours,
        value,
        source: { ...ours.source, text: Str.slice(0, ours.valueOffset)(ours.source.text) + command.success },
      };
      appendedScripts.push(entry);
      return entry;
    }
  }
  return conflict(key, "Both sides changed the entry differently", ours?.value, theirs?.value);
};

const verifyScriptReferences = (entries: ReadonlyArray<Entry>, appended: ReadonlyArray<Entry>, conflict: Conflict) => {
  const names = HashSet.fromIterable(A.map(entries, (entry) => entry.key));
  for (const { key, value } of appended) {
    if (typeof value !== "string") continue;
    for (const command of Str.split(" && ")(value)) {
      const name = /^bun run ([A-Za-z0-9_][A-Za-z0-9_.:-]*)(?: |$)/u.exec(command)?.[1];
      if (name !== undefined && !HashSet.has(names, name))
        conflict(key, `Referenced root script does not exist: ${name}`);
    }
  }
};

const polarity = (pattern: string): string => /^!*/u.exec(pattern)?.[0] ?? "";
const positive = (pattern: string): string => Str.slice(polarity(pattern).length)(pattern);

// A segment before the first wildcard must match literally. Two different
// literal segments at the same depth prove that the patterns cannot overlap.
const canOverlap = (left: string, right: string): boolean => {
  const segments = (pattern: string) => Str.split("/")(Str.replace(/^\.\//u, "")(positive(pattern)));
  const a = segments(left);
  const b = segments(right);
  if (a.length === 1 || b.length === 1) return true;
  for (const [index, x] of a.entries()) {
    const y = b[index];
    if (y === undefined || /[*?[\]{}\\]/u.test(x) || /[*?[\]{}\\]/u.test(y)) return true;
    if (x !== y) return false;
  }
  return true;
};

const verifyPatterns = (base: Order, ours: Order, theirs: Order, conflict: Conflict) => {
  const old = HashSet.fromIterable(base);
  const oldPatterns = HashSet.fromIterable(A.map(base, positive));
  for (const side of [ours, theirs]) {
    if (
      !isDeepStrictEqual(
        A.filter(side, (key) => HashSet.has(old, key)),
        base
      )
    )
      conflict("files.includes", "A base pattern was reordered, removed or changed", ours, theirs);
    for (const key of side) {
      if (!HashSet.has(old, key) && HashSet.has(oldPatterns, positive(key)))
        conflict(key, "Insertion changes the negation of an existing pattern", ours, theirs);
    }
  }

  const shared = HashSet.intersection(HashSet.fromIterable(ours), HashSet.fromIterable(theirs));
  if (
    !isDeepStrictEqual(
      A.filter(ours, (key) => HashSet.has(shared, key)),
      A.filter(theirs, (key) => HashSet.has(shared, key))
    )
  )
    conflict("files.includes", "Shared patterns have conflicting order or anchors", ours, theirs);

  const left = insertionsByAnchor(ours, shared);
  const right = insertionsByAnchor(theirs, shared);
  for (const [anchor, additions] of left) {
    const other = Option.getOrElse(MutableHashMap.get(right, anchor), () => []);
    for (const pattern of additions) {
      for (const candidate of other) {
        if (polarity(pattern) !== polarity(candidate) && canOverlap(pattern, candidate))
          conflict(
            "files.includes",
            "Overlapping insertions with different negations share an anchor",
            pattern,
            candidate
          );
      }
    }
  }
};

const mergeSection = (base: Section, ours: Section, theirs: Section, file: RegistrationFile, conflict: Conflict) => {
  const leftOrder = keys(ours);
  const rightOrder = keys(theirs);
  if (Str.endsWith(".jsonc")(file)) verifyPatterns(keys(base), leftOrder, rightOrder, conflict);
  const original = indexEntries(base);
  const left = indexEntries(ours);
  const right = indexEntries(theirs);
  const entries: Array<Entry> = [];
  const appendedScripts: Array<Entry> | undefined = file === "package.json" ? [] : undefined;
  for (const key of mergeOrder(leftOrder, rightOrder)) {
    const entry = chooseEntry(
      key,
      Option.getOrUndefined(HashMap.get(original, key)),
      Option.getOrUndefined(HashMap.get(left, key)),
      Option.getOrUndefined(HashMap.get(right, key)),
      conflict,
      appendedScripts
    );
    if (entry !== undefined) entries.push(entry);
  }
  if (appendedScripts !== undefined) verifyScriptReferences(entries, appendedScripts, conflict);
  const tail = beforeOrAfter(base.tail, ours.tail, theirs.tail, conflict, base.name);
  return renderSection({ section: { ...ours, tail }, entries: A.map(entries, (entry) => entry.source) });
};

/**
 * Resolves one supported file using only its index stage text.
 *
 * **Example** (Resolve an unchanged script table)
 *
 * ```ts
 * import { resolveRegistration } from "./Merge.js";
 * const text = '{"scripts":{"test":"vitest"}}';
 * const resolution = resolveRegistration("package.json", { base: text, ours: text, theirs: text });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveRegistration: {
  (file: RegistrationFile, stage: StageTexts): MergeResolution;
  (stage: StageTexts): (file: RegistrationFile) => MergeResolution;
} = dual(2, (file: RegistrationFile, stage: StageTexts): MergeResolution => {
  const conflict: Conflict = (key, message, ours, theirs) => {
    throw MergeConflict.make({
      file,
      key,
      message,
      ...(ours === undefined ? {} : { ours }),
      ...(theirs === undefined ? {} : { theirs }),
    });
  };
  try {
    validateSource({ file, source: stage.base, stage: ":1" });
    validateSource({ file, source: stage.ours, stage: ":2" });
    validateSource({ file, source: stage.theirs, stage: ":3" });
    let { base, ours, theirs } = stage;
    const replacements: Array<{ placeholder: string; text: string }> = [];
    for (const { path, key } of layout[file]) {
      const original = readSection({ file, source: base, path, rowKey: key });
      const left = readSection({ file, source: ours, path, rowKey: key });
      const right = readSection({ file, source: theirs, path, rowKey: key });
      const placeholder = `${original.open}\0${A.join(path, ".")}\0${original.close}`;
      replacements.push({ placeholder, text: mergeSection(original, left, right, file, conflict) });
      // Keep valid container delimiters while visiting a second list.
      base = original.before + placeholder + original.after;
      ours = left.before + placeholder + left.after;
      theirs = right.before + placeholder + right.after;
    }
    let text = beforeOrAfter(base, ours, theirs, conflict, "<document>");
    for (const { placeholder, text: section } of replacements) text = A.join(Str.split(placeholder)(text), section);
    validateSource({ file, source: text, stage: "<candidate>" });
    return { _tag: "Resolved", text };
  } catch (error) {
    if (S.is(MergeConflict)(error)) return { _tag: "Unresolved", conflict: error };
    throw error;
  }
});
