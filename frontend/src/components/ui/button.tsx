import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { useLeftOut, type Changes } from "@/contexts/read-only-area"
import { BRAND_GRADIENT, BRAND_GRADIENT_HOVER } from "@/lib/brand"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex touch-manipulation items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "interaction-button--primary bg-primary text-primary-foreground",
        /** The main action on marketing and sign-in pages, which never follow the user's theme colour. */
        brand: `interaction-button--primary ${BRAND_GRADIENT} ${BRAND_GRADIENT_HOVER} text-white`,
        destructive:
          "interaction-button--destructive bg-destructive text-destructive-foreground",
        destructiveGhost:
          "interaction-button--destructive-ghost text-destructive",
        destructiveOutline:
          "interaction-button--destructive-ghost border border-destructive bg-background text-destructive",
        outline:
          "interaction-button--neutral border border-input bg-background",
        secondary:
          "interaction-button--neutral border border-input bg-secondary text-secondary-foreground",
        accentGhost: "interaction-button--accent text-foreground",
        ghost: "interaction-button--neutral",
        link: "interaction-button--link text-primary underline-offset-4",
        toggle:
          "interaction-button--neutral border border-input bg-transparent aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary",
      },
      size: {
        default: "h-11 px-4 py-2",
        compact: "h-8 rounded-md px-2 text-xs",
        toolbar: "h-9 rounded-md px-3",
        sm: "h-10 rounded-md px-3",
        lg: "h-12 rounded-md px-8",
        icon: "h-11 w-11",
        iconCompact: "h-8 w-8",
        iconToolbar: "h-9 w-9",
        /** Dense rows only. Touch screens still get the 44px floor. */
        iconMini: "h-7 w-7",
        /** Actions beside the page title: icon only until there is room for the label. */
        header: "h-11 min-w-11 px-3",
        /** A text link inside a sentence or a row. */
        inline: "h-auto p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /** It changes something of the workspace, so it isn't there where nothing can be changed. See `ReadOnlyArea`. */
  changes?: Changes
}

// A touch press can end in a scroll. Keep its visual feedback independent of
// click handling and clear it on cancellation as well as release.
function touchFeedback(props: ButtonProps) {
  const handle = (listener?: React.PointerEventHandler<HTMLButtonElement>, pressed = false) =>
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === "touch" && event.isPrimary) {
        event.currentTarget.toggleAttribute("data-touch-pressed", pressed)
      }
      listener?.(event)
    }
  return {
    onPointerDown: handle(props.onPointerDown, true),
    onPointerUp: handle(props.onPointerUp),
    onPointerCancel: handle(props.onPointerCancel),
    onPointerLeave: handle(props.onPointerLeave),
  }
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, changes = false, ...props }, ref) => {
    const leftOut = useLeftOut(changes)
    if (leftOut) return null
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
        {...(variant === "accentGhost" && !props.disabled ? touchFeedback(props) : {})}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
