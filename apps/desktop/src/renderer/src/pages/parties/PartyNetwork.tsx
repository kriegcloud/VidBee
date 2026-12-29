import { Button } from '@vidbee/ui/components/ui/button'
import { DirectedGraph } from 'graphology'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Connection } from '../../../../shared/PartyConnections.model'

interface Point {
  id: string
  kind: Connection['kind']
  label: string
  direction: Connection['direction']
}
interface Palette {
  ink: string
  line: string
  subtle: string
  accent: string
  background: string
}
interface Props {
  name: string
  points: Point[]
  selected?: string
  onInspect: (id: string) => void
}

const center = 'focus'
const short = (label: string) => {
  const characters = Array.from(label)
  return characters.length > 23 ? `${characters.slice(0, 21).join('')}…` : label
}

/** The graph is an ephemeral one-hop view of exactly the records on this list page. */
export function partyNetwork(name: string, points: Point[], colors: Palette) {
  const graph = new DirectedGraph()
  graph.addNode(center, { x: 0, y: 0, size: 15, label: short(name), color: colors.ink })
  const step = (2 * Math.PI) / Math.max(points.length, 1)
  for (const [index, point] of points.entries()) {
    const angle = step * index + Math.PI / 2
    const radius = points.length > 10 && index % 2 === 0 ? 0.68 : 1
    const major = point.kind === 'account'
    const tentative = point.kind === 'suggestion'
    graph.addNode(point.id, {
      x: Math.cos(angle) * radius * 1.42,
      y: Math.sin(angle) * radius,
      label: short(point.label),
      labelPosition: Math.cos(angle) < -0.2 ? 'left' : 'right',
      color: major ? colors.accent : tentative ? colors.subtle : colors.ink,
      size: major ? 9 : tentative ? 7 : 5
    })
    const incoming = point.direction === 'in'
    graph.addDirectedEdgeWithKey(
      point.id,
      incoming ? point.id : center,
      incoming ? center : point.id,
      {
        size: major ? 1.7 : 1.25,
        color: major ? colors.accent : colors.line,
        both: point.direction === 'both'
      }
    )
  }
  return graph
}

export default function PartyNetwork({ name, points, selected, onInspect }: Props) {
  const { t } = useTranslation()
  const container = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ name, points, selected, onInspect })
  const controller = useRef<
    | {
        reset: () => void
        update: () => void
      }
    | undefined
  >(undefined)
  useEffect(() => {
    callbacks.current = { name, points, selected, onInspect }
    controller.current?.update()
  }, [name, points, selected, onInspect])
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    const element = container.current
    if (!element || typeof WebGL2RenderingContext === 'undefined') {
      setUnavailable(true)
      return
    }
    let active = true
    let destroy: (() => void) | undefined
    const failed = () => {
      if (active) {
        setUnavailable(true)
      }
    }
    const start = async () => {
      const [{ Sigma, DEFAULT_STYLES }, { extremityArrow }] = await Promise.all([
        import('sigma'),
        import('sigma/rendering')
      ])
      if (!active) {
        return
      }
      const style = getComputedStyle(element)
      const token = (key: string) => style.getPropertyValue(`--party-${key}`).trim()
      const colors = {
        ink: token('ink'),
        line: token('control'),
        background: token('step'),
        subtle: token('field'),
        accent: token('good')
      }
      let current = callbacks.current
      let graph = partyNetwork(current.name, current.points, colors)
      const arrow = extremityArrow({ lengthRatio: 5, widthRatio: 4 })
      const renderer = new Sigma(graph, element, {
        settings: {
          // Sigma 4 otherwise measures the radii and stroke widths in graph coordinates.
          itemSizesReference: 'screen',
          stagePadding: 48,
          labelDensity: 1.3,
          labelRenderedSizeThreshold: 5,
          allowInvalidContainer: true,
          enableNodeDrag: false,
          minCameraRatio: 0.2,
          maxCameraRatio: 3
        },
        primitives: { edges: { extremities: [arrow], defaultHead: arrow.name } },
        styles: {
          nodes: {
            ...DEFAULT_STYLES.nodes,
            labelColor: colors.ink,
            labelPosition: { attribute: 'labelPosition', defaultValue: 'below' },
            labelSize: 12,
            backdropColor: colors.background,
            labelVisibility: {
              ...DEFAULT_STYLES.nodes.labelVisibility,
              whenState: ['isHovered', 'isHighlighted']
            },
            backdropVisibility: {
              ...DEFAULT_STYLES.nodes.backdropVisibility,
              whenState: ['isHovered', 'isHighlighted']
            },
            cursor: 'pointer'
          },
          edges: {
            ...DEFAULT_STYLES.edges,
            head: arrow.name,
            tail: (edge) => (edge.both ? arrow.name : 'none')
          }
        }
      })
      destroy = () => renderer.kill()
      renderer.on('clickNode', ({ node }) => {
        if (node !== center) {
          callbacks.current.onInspect(node)
        }
      })
      let prior: string | undefined
      const update = () => {
        const next = callbacks.current
        // A refresh returns new objects even when the visible page is identical.
        const changed =
          next.name !== current.name ||
          (next.points !== current.points &&
            JSON.stringify(next.points) !== JSON.stringify(current.points))
        current = next
        if (changed) {
          graph = partyNetwork(next.name, next.points, colors)
          // Swap the data without tearing down the WebGL context or resetting the camera.
          renderer.setGraph(graph)
        } else if (prior === next.selected) {
          return
        }
        if (prior && graph.hasNode(prior)) {
          renderer.setNodeState(prior, { isHighlighted: false })
        }
        if (next.selected && graph.hasNode(next.selected)) {
          renderer.setNodeState(next.selected, { isHighlighted: true })
        }
        prior = next.selected
      }
      controller.current = {
        reset: () => void renderer.getCamera().reset({ duration: 0 }),
        update
      }
      update()
      setUnavailable(false)
    }
    element.addEventListener('webglcontextlost', failed, true)
    void start().catch(failed)
    return () => {
      active = false
      element.removeEventListener('webglcontextlost', failed, true)
      controller.current = undefined
      destroy?.()
      element.replaceChildren()
    }
  }, [])
  return (
    <>
      <div aria-hidden="true" className="party-network" hidden={unavailable} ref={container} />
      <div className="party-row party-between">
        <small className="party-muted">
          {t(unavailable ? 'partyDiscovery.graphFallback' : 'partyDiscovery.graphPage')}
        </small>
        {!unavailable && (
          <Button onClick={() => controller.current?.reset()} size="sm" variant="ghost">
            {t('partyDiscovery.graphReset')}
          </Button>
        )}
      </div>
    </>
  )
}
