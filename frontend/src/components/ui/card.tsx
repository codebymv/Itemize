import * as React from "react"

import { cn } from "@/lib/utils"

export type CardSurface = "frame" | "inset"

const PAD = "p-[var(--card-pad,1.5rem)]"

/**
 * Card padding: 16px on phones and 24px from `sm`, or 12px and 16px when compact.
 * The parts read it from the card, so a class on one part can still change one side.
 */
const cardDensities = {
  default: "[--card-pad:1rem] sm:[--card-pad:1.5rem]",
  compact: "[--card-pad:0.75rem] sm:[--card-pad:1rem]",
} as const

export type CardDensity = keyof typeof cardDensities

const cardTitleSizes = {
  /** Sub-sections and small repeating cards. */
  sm: "text-sm font-medium leading-5",
  /** Every card and section title. */
  md: "text-base font-semibold leading-5 tracking-tight",
  /** The one title on a sign-in or confirmation screen. */
  lg: "text-2xl font-semibold leading-tight tracking-tight",
} as const

interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  size?: keyof typeof cardTitleSizes
  /** Heading level. Pick it from the page outline, not from the size. */
  as?: "h1" | "h2" | "h3" | "h4"
}

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: CardSurface
  density?: CardDensity
  interactive?: boolean
}

export type CardContentSurface = "plain" | "inset"

interface CardContentProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: CardContentSurface
  /** Lets tables, lists and media run to the card edge. */
  flush?: boolean
  /** Adds the top padding a card without a header needs. */
  padTop?: boolean
}

const Card = React.forwardRef<HTMLDivElement, CardProps>(({ className, surface = "frame", density = "default", interactive = false, ...props }, ref) => (
  <div
    ref={ref}
    data-card-surface={surface}
    data-interactive={interactive || undefined}
    className={cn(
      "min-w-0 rounded-lg border bg-card text-card-foreground shadow-sm",
      cardDensities[density],
      surface === "inset" && "bg-[hsl(var(--background-alt))]",
      interactive && "interaction-card cursor-pointer",
      className
    )}
    {...props}
  />
))
Card.displayName = "Card"

const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-1.5", PAD, className)}
    {...props}
  />
))
CardHeader.displayName = "CardHeader"

const CardTitle = React.forwardRef<HTMLHeadingElement, CardTitleProps>(
  ({ className, size = "md", as: Heading = "h3", ...props }, ref) => (
    <Heading ref={ref} className={cn(cardTitleSizes[size], className)} {...props} />
  )
)
CardTitle.displayName = "CardTitle"

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
CardDescription.displayName = "CardDescription"

const CardContent = React.forwardRef<HTMLDivElement, CardContentProps>(({ className, surface = "plain", flush = false, padTop = false, ...props }, ref) => (
  <div
    ref={ref}
    data-card-content-surface={surface}
    className={cn(
      surface === "inset"
        ? "mx-[var(--card-pad,1.5rem)] mb-[var(--card-pad,1.5rem)] min-w-0 rounded-lg border bg-[hsl(var(--background-alt))] p-4"
        : cn(PAD, !padTop && "pt-0", flush && "p-0"),
      className
    )}
    {...props}
  />
))
CardContent.displayName = "CardContent"

const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center", PAD, "pt-0", className)}
    {...props}
  />
))
CardFooter.displayName = "CardFooter"

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent }
