import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Str from "effect/String";
import { HostFailure } from "../../src/Downloader.errors.js";
import { DownloadFiles } from "../../src/DownloadFiles.service.js";

/** One directory of text files in memory that counts its reads and finished writes. */
export const memoryFiles = (directory: string) => {
  const texts = MutableHashMap.empty<string, string>();
  const count = { reads: 0, renames: 0 };
  const absent = (operation: string) =>
    HostFailure.make({ operation, legacyMessage: "ENOENT", cause: { code: "ENOENT" } });
  const text = (file: string) =>
    Effect.fromOption(MutableHashMap.get(texts, file)).pipe(Effect.mapError(() => absent("read")));
  const layer = Layer.succeed(DownloadFiles, {
    read: Effect.fn("memory.read")((file) =>
      Effect.suspend(() => {
        count.reads += 1;
        return text(file);
      })
    ),
    exists: Effect.fn("memory.exists")((file) =>
      Effect.sync(() => file === directory || MutableHashMap.has(texts, file))
    ),
    stat: Effect.fn("memory.stat")((file) => Effect.map(text(file), (value) => ({ size: value.length, isFile: true }))),
    write: Effect.fn("memory.write")((file, value) =>
      Effect.sync(() => {
        MutableHashMap.set(texts, file, value);
      })
    ),
    makeDirectory: Effect.fn("memory.makeDirectory")(() => Effect.void),
    makeTempDirectory: Effect.fn("memory.makeTempDirectory")(() => Effect.succeed("/tmp/memory")),
    rename: Effect.fn("memory.rename")((from, to) =>
      Effect.map(text(from), (value) => {
        count.renames += 1;
        MutableHashMap.remove(texts, from);
        MutableHashMap.set(texts, to, value);
      })
    ),
    readDirectory: Effect.fn("memory.readDirectory")(() =>
      Effect.sync(() => Array.from(MutableHashMap.keys(texts), Str.slice(directory.length + 1)))
    ),
    remove: Effect.fn("memory.remove")((file) =>
      Effect.sync(() => {
        MutableHashMap.remove(texts, file);
      })
    ),
    chmod: Effect.fn("memory.chmod")(() => Effect.void),
  });
  return { count, layer, texts };
};
