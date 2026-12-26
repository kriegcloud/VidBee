#!/usr/bin/env bun

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { file, TOML } from 'bun'
import { catalog } from '../../../package.json'

// Use yt-dlp's locked uv workflow in a separate environment. These Python
// distributions must never be resolved as JavaScript packages by Bun.
const cwd = join(import.meta.dir, '..', 'party-sidecars')
const manifest = TOML.parse(await file(join(cwd, 'pyproject.toml')).text())
const lock = TOML.parse(await file(join(cwd, 'uv.lock')).text())
const overrides = manifest.tool.uv['override-dependencies'] ?? []
for (const name of [...manifest.project.dependencies, ...overrides]) {
  const versions = lock.package.filter((pkg) => pkg.name === name)
  if (versions.length !== 1 || versions[0].version !== catalog[name]) {
    throw new Error(`Expected ${name}==${catalog[name]} in the desktop sidecar lock`)
  }
}

execFileSync(process.env.UV?.trim() || 'uv', ['sync', '--locked'], { cwd, stdio: 'inherit' })
