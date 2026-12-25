// The theme chosen in VidBee is a class on the document. Every `dark:` utility must follow that
// class and none may follow the system, so all four combinations of the two give the chosen theme.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import postcss from 'postcss'

const root = join(import.meta.dirname, '../../../..')
const entry = join(root, 'apps/desktop/src/renderer/src/assets/global.css')

/** Compile the app stylesheet with the classes that its sources use. */
const build = async () => {
  const base = dirname(entry)
  const compiler = await compile(readFileSync(entry, 'utf8'), {
    base,
    from: entry,
    onDependency: () => {}
  })
  const sources = ['apps/desktop/src/renderer', 'packages/ui/src'].map((folder) => ({
    base: join(root, folder),
    negated: false,
    pattern: '**/*'
  }))
  const candidates = new Scanner({ sources: [...compiler.sources, ...sources] }).scan()
  return { candidates, css: postcss.parse(compiler.build(candidates)) }
}

it('ties every dark utility to the chosen theme and none to the system', {
  timeout: 60_000
}, async () => {
  const { candidates, css } = await build()
  const used = candidates.filter((name) => /(^|:)dark:/.test(name))
  // App code, shared UI and Streamdown's code blocks.
  expect(used).toEqual(
    expect.arrayContaining([
      'dark:text-amber-400',
      'dark:bg-destructive/60',
      'dark:border-white/12'
    ])
  )
  expect(used.some((name) => name.includes('--shiki-dark'))).toBe(true)

  const bySystem = []
  css.walkAtRules('media', (rule) => {
    if (rule.params.includes('prefers-color-scheme')) {
      bySystem.push(rule.toString())
    }
  })
  expect(bySystem).toEqual([])

  const dark = []
  css.walkRules((rule) => {
    if (rule.selector.includes('dark\\:')) {
      dark.push(rule)
    }
  })
  expect(dark.length).toBeGreaterThan(20)
  // Nested rules carry the class condition themselves or in a rule around or inside them.
  const needsClass = (rule) => {
    const inside = []
    rule.walkDecls((declaration) => {
      const selectors = []
      for (let parent = declaration.parent; parent; parent = parent.parent) {
        selectors.push(parent.selector ?? '')
      }
      inside.push(selectors.some((selector) => selector.includes(':where(.dark, .dark *)')))
    })
    return inside.length > 0 && inside.every(Boolean)
  }
  expect(dark.filter((rule) => !needsClass(rule)).map(({ selector }) => selector)).toEqual([])
})
