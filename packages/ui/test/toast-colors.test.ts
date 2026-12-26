import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ui = join(dirname(fileURLToPath(import.meta.url)), '..')
const sonner = readFileSync(
  join(dirname(createRequire(import.meta.url).resolve('sonner')), 'styles.css'),
  'utf8'
)
const base = readFileSync(join(ui, 'src/base.css'), 'utf8')

/** The color that a style sheet gives one property of the light toasts. */
const lightColor = (css: string, name: string): readonly [number, number, number] => {
  const start = css.search(/data-sonner-theme=["']?light["']?\]\s*\{/)
  assert.notEqual(start, -1)
  const block = css.slice(start, css.indexOf('}', start))
  const [, h, s, l] =
    block.match(new RegExp(`--${name}:\\s*hsl\\(([\\d.]+), ([\\d.]+)%, ([\\d.]+)%\\)`)) ?? []
  assert.ok(h && s && l, `${name} is missing`)
  return [Number(h), Number(s) / 100, Number(l) / 100]
}

const luminance = ([h, s, l]: readonly [number, number, number]): number => {
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12
    const value = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4)
}

const contrast = (
  one: readonly [number, number, number],
  two: readonly [number, number, number]
): number => {
  const [dark, light] = [luminance(one), luminance(two)].sort((a, b) => a - b)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

for (const kind of ['success', 'info', 'warning', 'error']) {
  test(`the text of a light ${kind} toast is readable`, () => {
    const paper = lightColor(sonner, `${kind}-bg`)
    assert.ok(contrast(lightColor(base, `${kind}-text`), paper) >= 4.5)
  })
}
