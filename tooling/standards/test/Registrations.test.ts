import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Rec from "effect/Record";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { resolveRegistration } from "../src/registrations/Merge.js";
import { RegistrationFile } from "../src/registrations/Merge.model.js";
import type { StageTexts } from "../src/registrations/Merge.model.js";

// These cases run git and Bun subprocesses; the 2-core CI replay runs every package suite on the same two cores.
const SUBPROCESS_TEST_TIMEOUT_MS = 60_000;
const Oid = S.String.check(S.isPattern(/^[a-f0-9]{40}$/u));
const BlobIds = S.Struct({ base: Oid, ours: Oid, theirs: Oid, merged: Oid });
const Replay = S.Struct({ revisions: BlobIds, files: S.Record(S.String, BlobIds) });
const Replays = S.Struct({ "88b25e7c": Replay, fac1b204: Replay });

const run = Effect.fnUntraced(function* (
  executable: string,
  args: ReadonlyArray<string>,
  cwd: string,
  input?: Uint8Array
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = ChildProcess.make(executable, args, {
    cwd,
    stdin: input === undefined ? "ignore" : Stream.make(input),
  });
  const handle = yield* spawner.spawn(command);
  const text = yield* handle.all.pipe(Stream.decodeText, Stream.mkString);
  const code = yield* handle.exitCode;
  return { text, code };
}, Effect.scoped);

const git = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>, input?: Uint8Array) {
  const { code, text } = yield* run("git", args, cwd, input);
  expect(code, text).toBe(0);
  return text;
});

const init = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scratch = path.resolve(import.meta.dirname, "../.cache/registration-fixtures");
  yield* fs.makeDirectory(scratch, { recursive: true });
  const root = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: "repo-" });
  yield* git(root, ["init", "--quiet"]);
  return root;
});

const encode = new TextEncoder();
const stage = Effect.fnUntraced(function* (root: string, file: string, texts: StageTexts) {
  const indexLines: Array<string> = [];
  for (const [index, content] of [texts.base, texts.ours, texts.theirs].entries()) {
    const hash = yield* git(root, ["hash-object", "-w", "--stdin"], encode.encode(content));
    indexLines.push(`100644 ${Str.trim(hash)} ${index + 1}\t${file}\n`);
  }
  yield* git(root, ["update-index", "--index-info"], encode.encode(A.join(indexLines, "")));
});

const scope = (classification: string) =>
  `{"version":1,"files":[{"file":"apps/desktop/src/shared/ai-types.ts","package":"vidbee","classification":"${classification}","reason":"Fixture","executable":true}]}\n`;
const emptyScope = '{"version":1,"files":[]}\n';
const scripts = (test: string) => `{"scripts":{"test":"${test}","one":"vitest","two":"vitest"}}\n`;
const biome = (patterns: string) =>
  `{\n  // keep this comment\n  "files": { "other": true, "includes": [${patterns}] },\n  "css": {}\n}\n`;
const emptyPortUnits = '{"version":1,"files":[],"renames":[]}\n';

it.layer(NodeServices.layer)("shared registration resolver", (it) => {
  it.effect(
    "replays the 88b25e7c and fac1b204 parent blobs byte for byte",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* init();
        const fixtures = path.join(import.meta.dirname, "fixtures/registration-replays");
        const pack = yield* fs.readFile(path.join(fixtures, "blobs.pack"));
        yield* git(root, ["index-pack", "--strict", "--stdin"], pack);
        const manifest = yield* fs.readFileString(path.join(fixtures, "manifest.json"));
        const replays = yield* S.decodeEffect(S.fromJsonString(Replays))(manifest);
        for (const [commit, replay] of Rec.toEntries(replays)) {
          for (const [file, ids] of Rec.toEntries(replay.files)) {
            if (!S.is(RegistrationFile)(file)) throw new Error(`Invalid fixture path: ${file}`);
            const blob = (oid: string) => git(root, ["cat-file", "blob", oid]);
            const base = yield* blob(ids.base);
            const ours = yield* blob(ids.ours);
            const theirs = yield* blob(ids.theirs);
            const expected = yield* blob(ids.merged);
            const result = resolveRegistration(file, { base, ours, theirs });
            if (result._tag === "Unresolved") throw result.conflict;
            expect(result.text === expected, `${commit} ${file}`).toBe(true);
            if (commit === "fac1b204" && file === "package.json") {
              const decoded = yield* S.decodeEffect(
                S.fromJsonString(
                  S.Struct({
                    scripts: S.Record(S.String, S.String),
                  })
                )
              )(result.text);
              const steps = Str.split(" && ")(decoded.scripts.test ?? "");
              expect(A.takeRight(steps, 2)).toEqual([
                "bun run test:desktop:ai-contracts",
                "bun run test:agent-ui-authoring",
              ]);
              expect(decoded.scripts["test:desktop:ai-contracts"]).toContain("Ai.rpc.spec.ts");
              expect(decoded.scripts["test:agent-ui-authoring"]).toContain("agent-ui-authoring.spec.ts");
            }
            if (commit === "fac1b204" && file === "standards/scope.json") {
              const decoded = yield* S.decodeEffect(
                S.fromJsonString(
                  S.Struct({
                    files: S.Array(S.Struct({ file: S.String, classification: S.String })),
                  })
                )
              )(result.text);
              const promotion = A.findFirst(decoded.files, (row) => row.file === "apps/desktop/src/shared/ai-types.ts");
              expect(promotion).toMatchObject({ value: { classification: "active" } });
            }
          }
        }
      }),
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
  );

  it("merges one-sided promotion, deletions and ordered insertions", () => {
    expect(
      resolveRegistration("standards/scope.json", {
        base: scope("pending-port"),
        ours: scope("active"),
        theirs: scope("pending-port"),
      })
    ).toEqual({ _tag: "Resolved", text: scope("active") });
    expect(
      resolveRegistration("standards/scope.json", {
        base: scope("active"),
        ours: emptyScope,
        theirs: scope("active"),
      })
    ).toEqual({ _tag: "Resolved", text: emptyScope });

    for (const file of [
      "apps/desktop/tsconfig.ported.node.json",
      "apps/desktop/tsconfig.ported.web.json",
      "apps/desktop/tsconfig.ported.test.json",
    ] satisfies ReadonlyArray<RegistrationFile>) {
      const roots = (list: string) => `{"files":[${list}],"include":[]}\n`;
      expect(
        resolveRegistration(file, {
          base: roots('"a.ts","b.ts"'),
          ours: roots('"a.ts","left.ts","b.ts"'),
          theirs: roots('"a.ts","right.ts","b.ts"'),
        })
      ).toEqual({ _tag: "Resolved", text: roots('"a.ts","left.ts","right.ts","b.ts"') });
    }

    const moved = '{"version":1,"files":[],"renames":[{"from":"a","to":"b"}]}\n';
    const unit =
      '{"version":1,"files":[{"file":"b","partition":"strict","capability":"9.4","environments":["node"]}],"renames":[]}\n';
    const merged =
      '{"version":1,"files":[{"file":"b","partition":"strict","capability":"9.4","environments":["node"]}],"renames":[{"from":"a","to":"b"}]}\n';
    for (const file of [
      "apps/desktop/port-units.json",
      "apps/desktop/port-units.baseline.json",
    ] satisfies ReadonlyArray<RegistrationFile>) {
      expect(resolveRegistration(file, { base: emptyPortUnits, ours: unit, theirs: moved })).toEqual({
        _tag: "Resolved",
        text: merged,
      });
    }
  });

  it("preserves Biome comments and rejects ambiguous anchors or changed negation", () => {
    const base = biome('"a","b"');
    const ours = biome('"a",/* left */"src/a","b"');
    const theirs = biome('"a","!packages/b","b",');
    expect(resolveRegistration("biome.jsonc", { base, ours, theirs })).toEqual({
      _tag: "Resolved",
      text: biome('"a",/* left */"src/a","!packages/b","b"'),
    });
    expect(
      resolveRegistration("biome.jsonc", {
        base,
        ours: biome('"a","src/**","b"'),
        theirs: biome('"a","!src/file.ts","b"'),
      })
    ).toMatchObject({ _tag: "Unresolved", conflict: { key: "files.includes" } });
    expect(resolveRegistration("biome.jsonc", { base, ours: biome('"a","!b"'), theirs: base })).toMatchObject({
      _tag: "Unresolved",
    });
    expect(
      resolveRegistration("biome.jsonc", { base, ours: biome('"a","x","b"'), theirs: biome('"a","b","x"') })
    ).toMatchObject({ _tag: "Unresolved", conflict: { key: "files.includes" } });
  });

  it("uses agreed insertions to anchor overlapping patterns and rejects malformed JSONC", () => {
    const base = biome('"a","b"');
    const ours = biome('"a","src/**","!src/file.ts","b"');
    const theirs = biome('"a","!src/file.ts","b"');
    expect(resolveRegistration("biome.jsonc", { base, ours, theirs })).toEqual({ _tag: "Resolved", text: ours });
    expect(resolveRegistration("biome.jsonc", { base, ours: biome(","), theirs: base })).toMatchObject({
      _tag: "Unresolved",
      conflict: { key: ":2" },
    });
  });

  it("merges path arguments and rejects missing references", () => {
    const original = scripts("bun run one src/base.ts");
    expect(
      resolveRegistration("package.json", {
        base: original,
        ours: scripts("bun run one src/base.ts src/left.ts"),
        theirs: scripts("bun run one src/base.ts src/right.ts"),
      })
    ).toEqual({ _tag: "Resolved", text: scripts("bun run one src/base.ts src/left.ts src/right.ts") });
    expect(
      resolveRegistration("package.json", {
        base: scripts("vitest"),
        ours: scripts("vitest && bun run one"),
        theirs: scripts("vitest && bun run absent"),
      })
    ).toMatchObject({ _tag: "Unresolved", conflict: { message: "Referenced root script does not exist: absent" } });
  });

  it.effect(
    "leaves all unresolved files and index stages byte-identical",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* init();
        const cli = path.resolve(import.meta.dirname, "../src/registrations/cli.ts");
        const head = yield* git(import.meta.dirname, ["rev-parse", "HEAD"]);
        yield* fs.writeFileString(path.join(root, ".git", "MERGE_HEAD"), head);
        yield* fs.makeDirectory(path.join(root, "standards"));
        const conflictText = "<<<<<<< ours\nunresolved\n>>>>>>> theirs\n";
        const scopeFile = "standards/scope.json";
        const files = [scopeFile, "biome.jsonc", "package.json"];
        for (const file of files) yield* fs.writeFileString(path.join(root, file), conflictText);
        yield* stage(root, scopeFile, { base: scope("pending-port"), ours: scope("active"), theirs: scope("data") });
        yield* stage(root, "biome.jsonc", { base: biome('"a","b"'), ours: biome('"b","a"'), theirs: biome('"a","b"') });
        yield* stage(root, "package.json", {
          base: scripts("vitest"),
          ours: scripts("bun run one"),
          theirs: scripts("bun run two"),
        });
        const before = yield* git(root, ["ls-files", "--unmerged", "-z"]);
        const all = yield* run("bun", [cli, "--", ...files], root);
        expect(all.code, all.text).toBe(1);
        for (const file of files) {
          expect(all.text).toContain(`UNRESOLVED ${file}`);
          const contents = yield* fs.readFileString(path.join(root, file));
          expect(contents).toBe(conflictText);
        }
        expect(all.text).toContain("[apps/desktop/src/shared/ai-types.ts]");
        expect(all.text).toContain('"classification":"active"');
        expect(all.text).toContain('"classification":"data"');
        const after = yield* git(root, ["ls-files", "--unmerged", "-z"]);
        expect(after).toBe(before);

        yield* stage(root, scopeFile, { base: scope("pending-port"), ours: emptyScope, theirs: scope("active") });
        const deletion = yield* run("bun", [cli, scopeFile], root);
        expect(deletion.code, deletion.text).toBe(1);
        expect(deletion.text).toContain("ours: <deleted>");
        expect(deletion.text).toContain('"classification":"active"');
        const contents = yield* fs.readFileString(path.join(root, scopeFile));
        expect(contents).toBe(conflictText);
      }),
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
  );

  it.effect(
    "runs through the Bun alias, recovers a conflict-marked manifest and reruns without rewriting",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* init();
        const cli = path.resolve(import.meta.dirname, "../src/registrations/cli.ts");
        const head = yield* git(import.meta.dirname, ["rev-parse", "HEAD"]);
        yield* fs.writeFileString(path.join(root, ".git", "MERGE_HEAD"), head);
        const subdir = path.join(root, "standards");
        yield* fs.makeDirectory(subdir);
        const scopePath = "standards/scope.json";
        const destination = path.join(root, scopePath);
        yield* fs.writeFileString(destination, "<<<<<<< scope conflict");
        yield* stage(root, scopePath, {
          base: scope("pending-port"),
          ours: scope("active"),
          theirs: scope("pending-port"),
        });

        const manifest = path.join(root, "package.json");
        const packageText = yield* S.encodeEffect(
          S.fromJsonString(S.Struct({ scripts: S.Record(S.String, S.String) }))
        )({
          scripts: { "registrations:merge": `bun "${cli}"` },
        });
        yield* fs.writeFileString(manifest, packageText);
        const clean = yield* run("bun", ["run", "registrations:merge", "--", scopePath], root);
        expect(clean.code, clean.text).toBe(0);
        const resolvedScope = yield* fs.readFileString(destination);
        expect(resolvedScope).toBe(scope("active"));
        const firstInfo = yield* fs.stat(destination);

        yield* fs.writeFileString(manifest, "<<<<<<< package conflict");
        yield* stage(root, "package.json", {
          base: scripts("vitest"),
          ours: scripts("vitest && bun run one"),
          theirs: scripts("vitest && bun run two"),
        });
        const before = yield* git(root, ["ls-files", "--unmerged", "-z"]);
        const direct = yield* run("bun", [cli, "package.json", scopePath], subdir);
        expect(direct.code, direct.text).toBe(0);
        const resolvedManifest = yield* fs.readFileString(manifest);
        expect(resolvedManifest).toBe(scripts("vitest && bun run one && bun run two"));
        const rerunScope = yield* fs.readFileString(destination);
        expect(rerunScope).toBe(scope("active"));
        const secondInfo = yield* fs.stat(destination);
        expect(secondInfo.ino).toEqual(firstInfo.ino);
        expect(secondInfo.mtime).toEqual(firstInfo.mtime);
        const after = yield* git(root, ["ls-files", "--unmerged", "-z"]);
        expect(after).toBe(before);
      }),
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
  );
});
