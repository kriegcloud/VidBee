import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { expect } from '@effect/vitest'

const base = '4fadbb4a'

const relativeImport = /(?<=from ['"])(\.{1,2}\/[^'"\n]+)(?=['"])/g

/** Load an independent Git base module through Vitest's JSX and alias pipeline. */
export async function loadBase(file) {
  const cache = resolve('.cache', 'i4c-base')
  mkdirSync(cache, { recursive: true })
  const directory = mkdtempSync(resolve(cache, 'source-'))
  const target = resolve(directory, basename(file))
  try {
    const source = execFileSync('git', ['show', `${base}:${file}`], { encoding: 'utf8' })
    const relocated = source.replace(relativeImport, (specifier) =>
      resolve(dirname(file), specifier)
    )
    writeFileSync(target, relocated)
    return await import(/* @vite-ignore */ target)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** Pin dependencies whose behavior is borrowed directly by the Git base. */
export function expectBaseBytes(files) {
  for (const file of files) {
    expect(readFileSync(file), file).toEqual(execFileSync('git', ['show', `${base}:${file}`]))
  }
}

export const renderer = 'apps/desktop/src/renderer/src'
export const main = 'apps/desktop/src/main'

/** Let the host and the renderer finish the currently scheduled work, without an arbitrary sleep. */
export const nextTask = () => new Promise((resolve) => setImmediate(resolve))

export async function waitFor(check) {
  for (let turn = 0; turn < 100; turn++) {
    if (check()) {
      return
    }
    await nextTask()
  }
  expect(check()).toBeTruthy()
}
