#!/usr/bin/env bun

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { file, TOML, write } from 'bun'
import { catalog, faceRuntime } from '../../../package.json'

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

const uv = process.env.UV?.trim() || 'uv'
if (process.argv.includes('--package')) {
  // Reuse the Linux interpreter staged by setup:faces, with a separate locked package tree.
  const version = faceRuntime.python.split('.').slice(0, 2).join('.')
  const python = join(cwd, `../../../scripts/face-recognition/runtime/bin/python${version}`)
  const target = join(cwd, '.packaged')
  execFileSync(uv, ['sync', '--locked', '--python', python, '--no-dev', '--link-mode', 'copy'], {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, UV_PROJECT_ENVIRONMENT: target }
  })
  const pins = Object.fromEntries(
    manifest.project.dependencies.map((name) => [name, catalog[name]])
  )
  await write(join(target, 'pins.json'), JSON.stringify(pins))
} else {
  execFileSync(uv, ['sync', '--locked'], { cwd, stdio: 'inherit' })
}
