import { retained, turns } from './harness.mjs'
import { reactHost } from './react-host.mjs'

const file = 'packages/ui/src/components/ui/subscription-virtual-grid.tsx'
export async function observe(mutation) {
  const trace = []
  let columns = 2,
    h
  const observers = []
  class ResizeObserver {
    constructor(fn) {
      this.fn = fn
      this.nodes = []
      observers.push(this)
    }
    observe(node) {
      this.nodes.push(node)
      trace.push(['observe', node.hasAttribute('data-subscription-grid') ? 'grid' : 'viewport'])
    }
    unobserve() {}
    disconnect() {
      trace.push(['disconnect', this.nodes.length])
      this.nodes = []
    }
  }
  h = await reactHost(mutation, {
    'grid-host': {
      ResizeObserver,
      getComputedStyle: () => ({ getPropertyValue: () => String(columns) })
    },
    $transform: (source, name) =>
      name === file
        ? `import {ResizeObserver,getComputedStyle} from 'grid-host';\n${source}`
        : source
  })
  try {
    const viewport = h.window.document.createElement('div')
    h.window.document.body.append(viewport)
    viewport.scrollTo = ({ top }) => {
      trace.push(['scrollTo', top])
      viewport.scrollTop = top
    }
    viewport.getBoundingClientRect = () => ({
      top: 10,
      left: 0,
      width: 800,
      height: 600,
      right: 800,
      bottom: 610
    })
    for (const key of ['clientHeight', 'offsetHeight']) {
      Object.defineProperty(viewport, key, { value: 600, configurable: true })
    }
    Object.defineProperty(viewport, 'clientWidth', { value: 800 })
    h.window.HTMLElement.prototype.getBoundingClientRect = () => ({
      top: 30,
      left: 0,
      width: 800,
      height: 220,
      right: 800,
      bottom: 250
    })
    const Component = h.load(file).SubscriptionVirtualGrid
    let entries = Array.from({ length: 12 }, (_v, i) => ({
      subscription: { id: `s${i % 2}` },
      item: { id: `item${i}` }
    }))
    const range = (x) => trace.push(['range', x])
    const element = () =>
      h.React.createElement(Component, {
        entries,
        viewport,
        onVisibleRangeChange: range,
        renderEntry: (entry) =>
          h.React.createElement(
            'span',
            { key: entry.item.id },
            `${entry.subscription.id}:${entry.item.id}`
          )
      })
    await h.render(element())
    await h.act(async () => {
      await turns(30)
    })
    const snapshot = () => ({
      text: h.container.textContent,
      rows: Array.from(h.container.querySelectorAll('[data-index]')).map((x) => ({
        index: x.getAttribute('data-index'),
        columns: x.style.gridTemplateColumns,
        transform: x.style.transform
      })),
      height: h.container.firstChild.style.height
    })
    trace.push(['opened', snapshot()])
    columns = 3
    await h.act(async () => {
      for (const o of observers) {
        if (o.nodes.length) {
          o.fn()
        }
      }
      await turns(20)
    })
    trace.push(['resized', snapshot()])
    entries = entries.slice(0, 4)
    await h.render(element())
    trace.push(['shorter', snapshot()])
    await h.remount(element())
    trace.push(['remount', snapshot()])
  } finally {
    await h.close()
  }
  return retained(trace)
}
