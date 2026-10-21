import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import { cva } from "class-variance-authority"

import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

const commandDialogVariants = cva("", {
  variants: {
    variant: {
      command:
        "flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:top-[10dvh] sm:max-h-[80dvh] sm:max-w-xl sm:-translate-y-0 [&_[data-slot=command-list]]:min-h-0 [&_[data-slot=command-list]]:flex-1 [&_[data-slot=command-list]]:overflow-y-auto [&_[data-slot=command-list]]:overscroll-contain [&_[data-slot=command]]:flex [&_[data-slot=command]]:min-h-0 [&_[data-slot=command]]:flex-1 [&_[data-slot=command]]:flex-col",
    },
  },
})

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/30 duration-(--duration-quick) ease-(--ease-standard) supports-backdrop-filter:backdrop-blur-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * The default variant keeps leading `DialogHeader`s and trailing
 * `DialogFooter`s fixed and scrolls only what sits between them, so the title,
 * actions and close button stay in view on short screens. Content that wraps
 * its own header (for example a `<form>`) scrolls as one body.
 */
function DialogSections({ children }: { children: React.ReactNode }) {
  const items = React.Children.toArray(children)
  let bodyStart = 0
  while (
    bodyStart < items.length &&
    isDialogSlot(items[bodyStart], DialogHeader)
  )
    bodyStart += 1
  let bodyEnd = items.length
  while (bodyEnd > bodyStart && isDialogSlot(items[bodyEnd - 1], DialogFooter))
    bodyEnd -= 1
  const body = items.slice(bodyStart, bodyEnd)
  return (
    <>
      {items.slice(0, bodyStart)}
      {body.length > 0 ? (
        // Negative margins give focus rings room inside the scroll clip.
        <div
          data-slot="dialog-body"
          className="-mx-6 -my-1 grid min-h-0 gap-6 overflow-y-auto overscroll-contain px-6 py-1"
        >
          {body}
        </div>
      ) : null}
      {items.slice(bodyEnd)}
    </>
  )
}

function isDialogSlot(
  node: React.ReactNode,
  slot: typeof DialogHeader | typeof DialogFooter
) {
  return React.isValidElement(node) && node.type === slot
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  closeButtonProps,
  variant = "default",
  size = "default",
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  closeButtonProps?: Pick<
    DialogPrimitive.Close.Props,
    "disabled" | "aria-describedby"
  >
  /** command bounds the popup; a data-slot="command-list" region scrolls internally. */
  variant?:
    | "default"
    | "workspace"
    | "print-preview"
    | "label-print"
    | "command"
  /** Width preset from DESIGN.md for the default variant. */
  size?: "default" | "lg"
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-variant={variant}
        data-size={size}
        className={cn(
          "fixed start-1/2 top-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-6 rounded-4xl bg-popover p-6 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/5 duration-(--duration-quick) ease-(--ease-enter) outline-none sm:max-w-(--dialog-width-default) rtl:translate-x-1/2 dark:ring-foreground/10 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:ease-(--ease-exit) data-closed:fade-out-0 data-closed:zoom-out-95",
          variant === "default" &&
            "flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden",
          size === "lg" && "sm:max-w-(--dialog-width-lg)",
          variant === "workspace" &&
            "flex h-[min(44rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(60rem,calc(100vw-3rem))]",
          variant === "print-preview" && "invoice-print-dialog",
          variant === "label-print" && "catalog-label-dialog",
          variant === "command" && commandDialogVariants({ variant }),
          className
        )}
        {...props}
      >
        {variant === "default" ? (
          <DialogSections>{children}</DialogSections>
        ) : (
          children
        )}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute end-4 top-4 bg-secondary"
                size="icon-sm"
              />
            }
            {...closeButtonProps}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & { variant?: "default" | "workspace" }) {
  return (
    <div
      data-slot="dialog-header"
      data-variant={variant}
      className={cn(
        "flex flex-col gap-1.5",
        variant === "workspace" && "shrink-0 border-b px-4 py-4 sm:px-6",
        className
      )}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  variant = "default",
  ...props
}: DialogPrimitive.Title.Props & { variant?: "default" | "workspace" }) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      data-variant={variant}
      className={cn(
        // pe-8 keeps a long title clear of the corner close button.
        "font-heading text-base leading-none font-medium",
        variant === "default" && "pe-8",
        variant === "workspace" && "text-lg font-medium outline-none",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
