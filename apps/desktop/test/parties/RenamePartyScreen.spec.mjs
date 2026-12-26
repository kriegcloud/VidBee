// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { RenameParty } from '../../src/renderer/src/pages/parties/RenameParty.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const mocks = vi.hoisted(() => ({
  rename: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({ 'Parties.Rename': mocks.rename })
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('../../src/renderer/src/hooks/use-local-poster.js', () => ({ useLocalPoster: vi.fn() }))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))

const p = en.parties
const find = (selector) => document.querySelector(selector)
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const type = (value) => {
  const field = find('[role="dialog"] input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
const submit = () => find('[role="dialog"] button[type="submit"]')
const send = () =>
  find('[role="dialog"] form').dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true })
  )
const pressEscape = () =>
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  )

const screen = (check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.clearAllMocks()
          mocks.rename.mockReset()
        })
      )
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({
          lng: 'en',
          resources: { en: { translation: en } },
          interpolation: { escapeValue: false }
        })
        const onRenamed = vi.fn()
        const render = (name) =>
          root.render(
            createElement(
              I18nextProvider,
              { i18n },
              createElement(RenameParty, { party: { id: 'quartz', name }, onRenamed })
            )
          )
        render('Quartz')
        await wait(() => expect(find(`button[aria-label="${p.rename}"]`)).toBeTruthy())
        const pencil = find(`button[aria-label="${p.rename}"]`)
        pencil.focus()
        pencil.click()
        await wait(() => expect(document.activeElement).toBe(find('[role="dialog"] input')))
        await check({ onRenamed, pencil, render })
      })
    })
  )

it.live('sends the trimmed name with the name that was shown, and undoes it from the toast', () =>
  screen(async ({ onRenamed, pencil }) => {
    expect(find('[role="dialog"] input').value).toBe('Quartz')
    expect(submit().disabled).toBe(true)
    type('  ')
    await wait(() => expect(find('[role="dialog"] input').value).toBe('  '))
    expect(submit().disabled).toBe(true)
    type(' Quartz & Co ')
    await wait(() => expect(submit().disabled).toBe(false))

    let finish
    mocks.rename.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    send()
    await wait(() =>
      expect(mocks.rename).toHaveBeenCalledWith({
        partyId: 'quartz',
        name: 'Quartz & Co',
        expectedName: 'Quartz'
      })
    )
    await wait(() => expect(submit().disabled).toBe(true))
    pressEscape()
    send()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(find('[role="dialog"]')).toBeTruthy()
    expect(mocks.rename).toHaveBeenCalledTimes(1)

    finish({ id: 'quartz', name: 'Quartz & Co' })
    await wait(() => expect(find('[role="dialog"]')).toBeNull())
    await wait(() => expect(document.activeElement).toBe(pencil))
    expect(onRenamed).toHaveBeenCalledTimes(1)
    const [message, { action }] = mocks.toast.success.mock.calls[0]
    expect(message).toBe('Renamed to Quartz & Co.')

    mocks.rename.mockResolvedValueOnce({ id: 'quartz', name: 'Quartz' })
    action.onClick()
    await wait(() => expect(onRenamed).toHaveBeenCalledTimes(2))
    expect(mocks.rename).toHaveBeenLastCalledWith({
      partyId: 'quartz',
      name: 'Quartz',
      expectedName: 'Quartz & Co'
    })
    expect(mocks.toast.success).toHaveBeenLastCalledWith('The name is Quartz again.')

    mocks.rename.mockRejectedValueOnce(PartyFailure.make({ code: 'conflict' }))
    action.onClick()
    await wait(() => expect(mocks.toast.error).toHaveBeenCalledWith(p.error_conflict))
  })
)

it.live('does not overwrite a name that was changed elsewhere without saying so', () =>
  screen(async ({ render }) => {
    type('Mine')
    await wait(() => expect(submit().disabled).toBe(false))
    // The open page follows the change, but the dialog still stands for the name that was read.
    render('Theirs')
    mocks.rename.mockRejectedValueOnce(
      PartyFailure.make({
        code: 'conflict',
        holder: { id: 'quartz', name: 'Theirs', kind: 'person' }
      })
    )
    send()
    await wait(() => expect(find('[role="alert"]')?.textContent).toContain('Theirs'))
    expect(mocks.rename).toHaveBeenLastCalledWith({
      partyId: 'quartz',
      name: 'Mine',
      expectedName: 'Quartz'
    })
    const field = find('[role="dialog"] input')
    expect(field.value).toBe('Mine')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby')).textContent).toContain(
      'Theirs'
    )

    mocks.rename.mockRejectedValueOnce(PartyFailure.make({ code: 'missing' }))
    await wait(() => expect(submit().disabled).toBe(false))
    send()
    await wait(() => expect(find('[role="alert"]')?.textContent).toContain(p.error_missing))
    expect(mocks.rename).toHaveBeenLastCalledWith({
      partyId: 'quartz',
      name: 'Mine',
      expectedName: 'Theirs'
    })
    await wait(() => expect(submit().disabled).toBe(false))
    pressEscape()
    await wait(() => expect(find('[role="dialog"]')).toBeNull())
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })
)

it.live('keeps a name that is too long and says why it cannot be saved', () =>
  screen(async () => {
    const long = 'n'.repeat(161)
    type(long)
    const text = p.tooLong.replace('{{limit}}', '160').replace('{{length}}', '161')
    await wait(() => expect(find('[role="alert"]')?.textContent).toBe(text))
    const field = find('[role="dialog"] input')
    expect(field.value).toBe(long)
    expect(field.hasAttribute('maxlength')).toBe(false)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby')).textContent).toBe(text)
    expect(submit().disabled).toBe(true)
    send()
    type(long.slice(1))
    await wait(() => expect(submit().disabled).toBe(false))
    expect(find('[role="alert"]')).toBeNull()
    expect(mocks.rename).not.toHaveBeenCalled()
  })
)
