import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'
import { cn } from '../../lib/cn'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium text-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
        outline: 'border bg-background hover:bg-accent hover:text-accent-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline'
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-xs',
        lg: 'h-10 rounded-md px-8',
        icon: 'h-9 w-9'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

type HeldFocusProps = Pick<ButtonProps, 'disabled' | 'onBlur' | 'onFocus'>

const activationKeys = ['Enter', ' ', 'ArrowDown', 'ArrowUp']
const refuse = (event: React.SyntheticEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Keep the focus on a button that is switched off while it has the focus, for example because its
 * own action has started.
 *
 * Browsers take the focus away from a disabled element, and a keyboard or screen reader user then
 * starts again at the top of the page. Such a button therefore only looks and acts disabled until
 * the focus moves on.
 */
const useHeldFocus = ({ disabled = false, onBlur, onFocus }: HeldFocusProps) => {
  const [focused, setFocused] = React.useState(false)
  const holds = disabled && focused
  return {
    holds,
    props: {
      disabled: disabled && !focused,
      onBlur: (event: React.FocusEvent<HTMLButtonElement>) => {
        // Another window took over; the button still has the focus when the user comes back.
        if (event.currentTarget.ownerDocument.activeElement !== event.currentTarget) {
          setFocused(false)
        }
        onBlur?.(event)
      },
      onFocus: (event: React.FocusEvent<HTMLButtonElement>) => {
        setFocused(true)
        onFocus?.(event)
      },
      ...(holds && {
        'aria-disabled': true,
        onClickCapture: refuse,
        onKeyDownCapture: (event: React.KeyboardEvent) => {
          if (activationKeys.includes(event.key)) {
            refuse(event)
          }
        }
      })
    }
  }
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    const focus = useHeldFocus(props)
    return (
      <Comp
        className={cn(
          buttonVariants({ variant, size }),
          className,
          !asChild && focus.holds && 'pointer-events-none opacity-50'
        )}
        ref={ref}
        {...props}
        {...(asChild ? undefined : focus.props)}
      />
    )
  }
)
Button.displayName = 'Button'

export { Button, buttonVariants }
