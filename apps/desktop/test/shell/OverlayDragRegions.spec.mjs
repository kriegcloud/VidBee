// A window drag region swallows clicks on everything drawn above it, so base.css opts every
// overlay of packages/ui out by its data-slot. This finds overlays that the rule misses.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from '@babel/parser'
import { expect, it } from '@effect/vitest'
import postcss from 'postcss'

const packageRoot = join(import.meta.dirname, '../../../../packages/ui/src')
const uiRoot = join(packageRoot, 'components/ui')
const overlayPackage =
  /^@(radix-ui|base-ui)\/.*(alert-dialog|combobox|context-menu|dialog|dropdown-menu|hover-card|menu|popover|preview-card|select|toast|tooltip)$/
const surfaces = new Set(['Backdrop', 'Content', 'Overlay', 'Popup', 'Positioner', 'SubContent'])
/** Portals without a primitive. The drop hint ignores the pointer. */
const inertPortals = ['ingest-drop-overlay.tsx']

const rules = []
postcss.parse(readFileSync(join(packageRoot, 'base.css'), 'utf8')).walkRules((rule) => {
  rule.walkDecls('app-region', ({ value }) => {
    rules.push(...rule.selectors.map((selector) => ({ selector, value })))
  })
})
const optedOut = (slot) =>
  rules.some(({ selector, value }) => value === 'no-drag' && selector === `[data-slot="${slot}"]`)

const slotOf = (element) =>
  element.attributes.find((item) => item.type === 'JSXAttribute' && item.name.name === 'data-slot')
    ?.value?.value

/** List the overlay surfaces of a component with the slot that names each one. */
const overlaysOf = (text) => {
  const { program } = parse(text, { plugins: ['jsx', 'typescript'], sourceType: 'module' })
  const primitives = new Set(
    program.body
      .filter((item) => item.type === 'ImportDeclaration' && overlayPackage.test(item.source.value))
      .flatMap((item) => item.specifiers.map(({ local }) => local.name))
  )
  const found = []
  const visit = (node, inside) => {
    if (!node || typeof node !== 'object') {
      return
    }
    let covered = inside
    const element = node.type === 'JSXElement' ? node.openingElement : undefined
    if (element?.name.type === 'JSXMemberExpression') {
      const { object, property } = element.name
      if (primitives.has(object.name) && surfaces.has(property.name)) {
        const slot = slotOf(element)
        covered ||= slot !== undefined && optedOut(slot)
        found.push({ covered, name: `${object.name}.${property.name}`, slot })
      }
    }
    for (const child of Object.values(node)) {
      visit(child, covered)
    }
  }
  visit(program, false)
  return found
}

const files = readdirSync(uiRoot).filter((file) => file.endsWith('.tsx'))

it('lets every overlay of packages/ui take clicks above a drag region', () => {
  const overlays = files.flatMap((file) =>
    overlaysOf(readFileSync(join(uiRoot, file), 'utf8')).map((overlay) => ({ file, ...overlay }))
  )
  expect(overlays.filter(({ covered }) => !covered)).toEqual([])
  expect([...new Set(overlays.map(({ file }) => file))].sort()).toEqual([
    'combobox.tsx',
    'context-menu.tsx',
    'dialog.tsx',
    'dropdown-menu.tsx',
    'hover-card.tsx',
    'popover.tsx',
    'select.tsx',
    'sheet.tsx',
    'tooltip.tsx'
  ])
})

it('covers toasts and has no other portal', () => {
  const selectors = rules.filter(({ value }) => value === 'no-drag').map(({ selector }) => selector)
  expect(selectors).toContain('[data-sonner-toast]')
  expect(selectors).toContain('[data-sonner-toast] [data-close-button]')
  expect(
    files.filter((file) => readFileSync(join(uiRoot, file), 'utf8').includes('createPortal('))
  ).toEqual(inertPortals)
  expect(readFileSync(join(uiRoot, inertPortals[0]), 'utf8')).toContain('pointer-events-none')
})

it('keeps a strip of each backdrop for moving the window', () => {
  const strips = rules.filter(
    ({ selector, value }) => value === 'drag' && selector.includes('::before')
  )
  expect(strips.map(({ selector }) => selector)).toEqual([
    '[data-slot="dialog-overlay"]::before',
    '[data-slot="sheet-overlay"]::before'
  ])
})

it('reports an overlay whose slot is missing from the rule', () => {
  const component = (slot) => `
    import * as MenuPrimitive from '@radix-ui/react-dropdown-menu'
    export const Menu = () => <MenuPrimitive.Portal><MenuPrimitive.Content ${slot} /></MenuPrimitive.Portal>`
  expect(overlaysOf(component(''))[0].covered).toBe(false)
  expect(overlaysOf(component('data-slot="new-menu"'))[0].covered).toBe(false)
  expect(overlaysOf(component('data-slot="popover-content"'))[0].covered).toBe(true)
})
