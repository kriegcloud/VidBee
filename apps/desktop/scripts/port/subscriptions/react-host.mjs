import { Window } from 'happy-dom'
import * as React from 'react'
import * as Jsx from 'react/jsx-runtime'
import { sourceLoader, transformer } from './harness.mjs'

export async function reactHost(mutation, overrides = {}) {
  const window = new Window({ url: 'https://fixture.invalid/' })
  const names = [
    'window',
    'document',
    'navigator',
    'HTMLElement',
    'Node',
    'Event',
    'MouseEvent',
    'IS_REACT_ACT_ENVIRONMENT'
  ]
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  for (const name of names) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: name === 'IS_REACT_ACT_ENVIRONMENT' ? true : (window[name] ?? window)
    })
  }
  const { createRoot } = await import('react-dom/client')
  const container = window.document.createElement('div')
  window.document.body.append(container)
  let root = createRoot(container)
  const controls = { inputs: {}, buttons: {}, selects: {} }
  const text = (value) =>
    Array.isArray(value)
      ? value.map(text).join('')
      : typeof value === 'string'
        ? value
        : value?.props
          ? text(value.props.children)
          : ''
  const component = (name) => (props) => {
    if (name === 'Input') {
      const key = props['data-probe'] ?? (props.readOnly ? 'directory' : 'other')
      controls.inputs[key] = props
      const out = Object.fromEntries(
        Object.entries(props).filter(
          ([key]) =>
            ['id', 'value', 'readOnly', 'disabled', 'placeholder', 'onChange', 'type'].includes(
              key
            ) ||
            key.startsWith('data-') ||
            key.startsWith('aria-')
        )
      )
      return React.createElement('input', out)
    }
    if (name === 'Button') {
      controls.buttons[text(props.children)] = props
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: props.onClick,
          disabled: props.disabled,
          'aria-busy': props['aria-busy']
        },
        props.children
      )
    }
    if (name === 'Select') {
      controls.selects[props['data-probe'] ?? 'other'] = props
      return React.createElement(
        'div',
        { 'data-select': props['data-probe'], 'data-value': props.value },
        props.children
      )
    }
    if (name === 'Dialog') {
      return props.open
        ? React.createElement('section', { 'data-dialog': true }, props.children)
        : null
    }
    if (name === 'Checkbox' || name === 'Switch') {
      return React.createElement('input', {
        type: 'checkbox',
        checked: props.checked,
        onChange: (e) => props.onCheckedChange?.(e.target.checked)
      })
    }
    if (props.onClick) {
      controls.buttons[text(props.children)] = props
      return React.createElement(
        'button',
        { type: 'button', onClick: props.onClick, disabled: props.disabled },
        props.children
      )
    }
    return React.createElement(
      name === 'Label' ? 'label' : 'div',
      name === 'Label' ? { htmlFor: props.htmlFor } : {},
      props.children
    )
  }
  const ui = new Proxy(
    {},
    { get: (_target, name) => (name === '__esModule' ? true : component(name)) }
  )
  const transform = transformer(mutation)
  const load = sourceLoader({
    ...overrides,
    $window: window,
    $navigator: window.navigator,
    react: React,
    'react/jsx-runtime': Jsx,
    $transform: (source, file) => {
      const changed = transform(source, file)
      return overrides.$transform ? overrides.$transform(changed, file) : changed
    },
    $require: (id, file) => {
      const supplied = overrides.$require?.(id, file)
      if (supplied !== undefined) {
        return supplied
      }
      if (id.startsWith('../ui/') && file.includes('/components/subscription/')) {
        return ui
      }
      if (id === 'lucide-react') {
        return new Proxy({}, { get: () => () => null })
      }
      return undefined
    }
  })
  load.inRealm(
    'globalThis.document=window.document; globalThis.CustomEvent=window.CustomEvent; globalThis.Event=window.Event;'
  )
  return {
    React,
    window,
    container,
    controls,
    load,
    ui,
    act: React.act,
    render: async (element) => {
      await React.act(async () => {
        root.render(element)
      })
    },
    remount: async (element) => {
      await React.act(async () => root.unmount())
      root = createRoot(container)
      await React.act(async () => root.render(element))
    },
    close: async () => {
      await React.act(async () => root.unmount())
      await window.happyDOM.close()
      for (const [name, descriptor] of saved) {
        if (descriptor) {
          Object.defineProperty(globalThis, name, descriptor)
        } else {
          delete globalThis[name]
        }
      }
    }
  }
}
