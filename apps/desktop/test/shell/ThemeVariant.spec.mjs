// The theme chosen in VidBee is a class on the document. Every `dark:` utility must follow that
// class and none may follow the system, so all four combinations of the two give the chosen theme.
import { readdirSync, readFileSync } from 'node:fs'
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

/** Relative luminance of a `#rrggbb` color (WCAG 2). */
const luminance = (hex) => {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255
    return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
const contrast = (one, other) => {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

it('keeps green text readable in both themes and leaves the green fills alone', {
  timeout: 60_000
}, async () => {
  const { css } = await build()
  /** Value of a property in the first rule with exactly this selector that sets it. */
  const declared = (selector, property) => {
    const found = []
    css.walkRules(selector, (rule) => {
      rule.walkDecls(property, (declaration) => {
        found.push(declaration.value)
      })
    })
    return found[0]
  }
  const text = /^var\((--[\w-]+)\)$/.exec(declared('.text-primary', 'color'))?.[1]
  expect(text).toBeDefined()
  for (const theme of [':root', '.dark']) {
    const color = declared(theme, text)
    for (const surface of ['--background', '--card', '--popover', '--muted', '--accent']) {
      const under = declared(theme, surface)
      expect({ theme, surface, readable: contrast(color, under) >= 4.5 }).toEqual({
        theme,
        surface,
        readable: true
      })
    }
  }
  expect(declared('.bg-primary', 'background-color')).toBe('var(--primary)')
  expect(declared('.text-primary-foreground', 'color')).toBe('var(--primary-foreground)')
})

it('gives the text color of a page that brings its own main color', () => {
  const sheets = ['apps/desktop/src/renderer/src', 'packages/ui/src'].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true })
      .filter((file) => file.endsWith('.css'))
      .map((file) => join(folder, file))
  )
  const scopes = []
  for (const sheet of sheets) {
    postcss.parse(readFileSync(join(root, sheet), 'utf8')).walkDecls('--primary', ({ parent }) => {
      const names = parent.nodes.map((node) => node.prop)
      scopes.push({ sheet, scope: parent.selector, text: names.includes('--primary-text') })
    })
  }
  // The two themes and the Parties pages
  expect(scopes.length).toBeGreaterThanOrEqual(3)
  expect(scopes.filter(({ text }) => !text)).toEqual([])
})
