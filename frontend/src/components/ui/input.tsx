import * as React from "react"

import { useLockedField } from "@/contexts/read-only-area"
import { cn } from "@/lib/utils"

export interface InputProps extends React.ComponentProps<"input"> {
  controlSize?: "default" | "compact"
}

/** What these hold is picked, not typed, and `readOnly` doesn't stop that. */
const PICKED = new Set(["color", "file", "checkbox", "radio", "range"])

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, controlSize = "default", readOnly, disabled, placeholder, ...props }, ref) => {
    const locked = useLockedField()
    return (
      <input
        type={type}
        readOnly={locked || readOnly}
        disabled={disabled || (locked && PICKED.has(type ?? "text"))}
        placeholder={locked ? undefined : placeholder}
        className={cn(
          "interaction-field flex w-full rounded-md border border-input bg-background px-3 py-2 ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
          controlSize === "default" ? "h-11 text-base" : "h-9 text-sm",
          className,
          locked && "cursor-default bg-muted"
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
