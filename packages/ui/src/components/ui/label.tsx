import * as LabelPrimitive from '@radix-ui/react-label'
import { cn } from '../../lib/cn'
import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'

// An inline label ignores the vertical margin that `space-y-*` puts between it and its field.
const labelVariants = cva(
  'block w-fit font-medium text-sm leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70'
)

const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root> & VariantProps<typeof labelVariants>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root className={cn(labelVariants(), className)} ref={ref} {...props} />
))
Label.displayName = LabelPrimitive.Root.displayName

export { Label }
