import { DirectionProvider as BaseDirectionProvider } from '@base-ui/react/direction-provider'
import { DirectionProvider as RadixDirectionProvider, useDirection } from '@radix-ui/react-direction'
import type { ReactNode } from 'react'

/**
 * Give the reading direction to both primitive libraries. They do not read the
 * document's `dir`, so menus, tabs and sliders need it from React context.
 */
function DirectionProvider({
  children,
  direction
}: {
  children: ReactNode
  direction: 'ltr' | 'rtl'
}) {
  return (
    <RadixDirectionProvider dir={direction}>
      <BaseDirectionProvider direction={direction}>{children}</BaseDirectionProvider>
    </RadixDirectionProvider>
  )
}

export { DirectionProvider, useDirection }
