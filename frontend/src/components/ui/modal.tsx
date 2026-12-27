import * as React from 'react'
import type { LucideIcon } from 'lucide-react'

import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const modalWidths = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
  /** Previews and editors that need the whole screen. */
  studio: 'h-dvh max-h-dvh w-screen max-w-none rounded-none sm:h-[92dvh] sm:max-h-[92dvh] sm:w-[calc(100vw-2rem)] sm:max-w-[1500px] sm:rounded-lg',
} as const

type ModalContentProps = React.ComponentPropsWithoutRef<typeof DialogContent> & {
  size?: keyof typeof modalWidths
}

/**
 * While a menu or a window is open the page takes no clicks, and the last of them to go gives them back. A window taken
 * away while the menu it was opened from still fades out isn't the last, and that menu, closed already, doesn't do it.
 */
function useClicksBack() {
  React.useEffect(() => () => {
    if (!document.querySelector('[data-state="open"]:is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])')) {
      document.body.style.pointerEvents = ''
    }
  }, [])
}

/** Lets the header say whether it has a description, so the dialog never points at a missing one. */
const SetDescribed = React.createContext<((described: boolean) => void) | null>(null)

const ModalContent = React.forwardRef<
  React.ElementRef<typeof DialogContent>,
  ModalContentProps
>(({ className, size = 'md', ...props }, ref) => {
  const [described, setDescribed] = React.useState(true)
  useClicksBack()
  return (
    <SetDescribed.Provider value={setDescribed}>
      <DialogContent
        ref={ref}
        className={cn(
          'flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-h-[90dvh]',
          modalWidths[size],
          className,
        )}
        {...(described ? {} : { 'aria-describedby': undefined })}
        {...props}
      />
    </SetDescribed.Provider>
  )
})
ModalContent.displayName = 'ModalContent'

interface ModalHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: React.ReactNode
  /** Only for something the title and the form don't already say: a cost, a limit, a consequence, whose record it is. */
  description?: React.ReactNode
  icon?: LucideIcon
  leading?: React.ReactNode
  actions?: React.ReactNode
}

function ModalHeader({
  title,
  description,
  icon: Icon,
  leading,
  actions,
  className,
  ...props
}: ModalHeaderProps) {
  const setDescribed = React.useContext(SetDescribed)
  const described = Boolean(description)
  React.useLayoutEffect(() => setDescribed?.(described), [setDescribed, described])

  return (
    <DialogHeader
      className={cn('shrink-0 border-b px-6 py-4 pr-12 text-left', className)}
      {...props}
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <DialogTitle className="flex min-w-0 items-start gap-2 text-base leading-5">
            {leading}
            {Icon ? <Icon className="h-5 w-5 shrink-0 text-icon-accent" /> : null}
            <span className="min-w-0 break-words">{title}</span>
          </DialogTitle>
          {described ? <DialogDescription className="mt-1 break-words">{description}</DialogDescription> : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
    </DialogHeader>
  )
}

const ModalBody = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn('min-h-0 flex-1 overflow-y-auto px-6 py-5', className)}
    {...props}
  />
))
ModalBody.displayName = 'ModalBody'

function ModalFooter({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogFooter>) {
  return (
    <DialogFooter
      className={cn('shrink-0 border-t px-6 py-4', className)}
      {...props}
    />
  )
}

function ModalSection({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <section className={cn('space-y-4', className)} {...props} />
}

export { ModalBody, ModalContent, ModalFooter, ModalHeader, ModalSection }
