import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { caseNames } from "./KernelOracle.entry.mjs";

const entry = fileURLToPath(new URL("./KernelOracle.entry.mjs", import.meta.url));
// Bun inserts its own node alias ahead of PATH. Admit the executable by the
// repository's pinned version, as the existing native-process oracle does.
const expected = `v${readFileSync(new URL("../../.node-version", import.meta.url), "utf8").trim()}`;
let node;
for (const directory of (process.env.PATH ?? "").split(path.delimiter)) {
  if (directory === "") continue;
  const candidate = path.resolve(directory, process.platform === "win32" ? "node.exe" : "node");
  if (!existsSync(candidate)) continue;
  const observed = spawnSync(candidate, ["--version"], { encoding: "utf8" });
  if (observed.status === 0 && observed.stdout.trim() === expected) {
    node = candidate;
    break;
  }
}
if (node === undefined) throw new Error(`K source oracle requires Node ${expected} on PATH`);
for (const name of caseNames) {
  it(name, () => {
    const result = spawnSync(node, ["--import", "tsx", entry, name], { encoding: "utf8", timeout: 30000 });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain(JSON.stringify({ case: name, passed: true }));
  }, 35000);
}
