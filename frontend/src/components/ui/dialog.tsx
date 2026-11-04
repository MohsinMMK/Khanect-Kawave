"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

export const DialogCreateHandle: typeof DialogPrimitive.createHandle =
  DialogPrimitive.createHandle

export const Dialog: typeof DialogPrimitive.Root = DialogPrimitive.Root

export const DialogPortal: typeof DialogPrimitive.Portal =
  DialogPrimitive.Portal

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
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
        "fixed inset-0 z-50 bg-black/32 backdrop-blur-sm transition-all duration-(--duration-quick) ease-(--ease-standard) data-ending-style:opacity-0 data-starting-style:opacity-0 supports-[-webkit-touch-callout:none]:absolute motion-reduce:duration-0",
        className
      )}
      {...props}
    />
  )
}

function DialogViewport({
  className,
  ...props
}: DialogPrimitive.Viewport.Props) {
  return (
    <DialogPrimitive.Viewport
      data-slot="dialog-viewport"
      className={cn(
        "fixed inset-0 z-50 grid grid-rows-[1fr_auto_3fr] justify-items-center p-4",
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
  bottomStickOnMobile,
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
  /**
   * Coss's phone layout: the default dialog sits on the bottom edge as a
   * full-width panel. On by default for the default variant only; the sized
   * variants stay centred.
   */
  bottomStickOnMobile?: boolean
}) {
  const stickToBottom = bottomStickOnMobile ?? variant === "default"
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogViewport
        className={cn(
          stickToBottom &&
            "max-sm:grid-rows-[1fr_auto] max-sm:p-0 max-sm:pt-12",
          // The palette hangs from the top of the screen, not the middle.
          variant === "command" && "sm:grid-rows-[auto_auto_1fr] sm:pt-[10dvh]"
        )}
      >
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          data-variant={variant}
          data-size={size}
          className={cn(
            "relative row-start-2 grid min-h-0 w-full max-w-(--dialog-width-default) min-w-0 origin-center gap-6 rounded-2xl border bg-popover p-6 text-sm text-popover-foreground opacity-[calc(1-var(--nested-dialogs))] shadow-lg/5 transition-[scale,opacity,translate] duration-(--duration-quick) ease-(--ease-enter) will-change-transform outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-2xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-starting-style:opacity-0 motion-reduce:duration-0 sm:scale-[calc(1-0.1*var(--nested-dialogs))] sm:data-ending-style:scale-98 sm:data-starting-style:scale-98 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            stickToBottom &&
              "max-sm:max-w-none max-sm:origin-bottom max-sm:rounded-none max-sm:border-x-0 max-sm:border-t max-sm:border-b-0 max-sm:pb-[max(--spacing(6),env(safe-area-inset-bottom,0px))] max-sm:before:hidden max-sm:before:rounded-none max-sm:data-ending-style:translate-y-4 max-sm:data-starting-style:translate-y-4",
            variant === "default" &&
              "flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden",
            variant === "default" &&
              stickToBottom &&
              "max-sm:max-h-[calc(100dvh-3rem)]",
            size === "lg" && "max-w-(--dialog-width-lg)",
            variant === "workspace" &&
              "flex h-[min(44rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(60rem,calc(100vw-3rem))]",
            variant === "print-preview" && "invoice-print-dialog",
            variant === "label-print" && "catalog-label-dialog",
            variant === "command" &&
              "flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-h-[80dvh] sm:max-w-xl [&_[data-slot=command-list]]:min-h-0 [&_[data-slot=command-list]]:flex-1 [&_[data-slot=command-list]]:overflow-y-auto [&_[data-slot=command-list]]:overscroll-contain [&_[data-slot=command]]:flex [&_[data-slot=command]]:min-h-0 [&_[data-slot=command]]:flex-1 [&_[data-slot=command]]:flex-col",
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
                  className="absolute end-4 top-4"
                  size="icon"
                />
              }
              {...closeButtonProps}
            >
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Popup>
      </DialogViewport>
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
        "flex flex-col gap-2",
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
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPrimitive,
  DialogTitle,
  DialogTrigger,
  DialogViewport,
}
