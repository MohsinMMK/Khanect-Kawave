"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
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

type DialogContentVariant =
  | "default"
  | "workspace"
  | "print-preview"
  | "label-print"
  | "command"

/**
 * Header and footer read the popup's variant: the default variant lays them
 * out as coss does (padded header, footer band); the sized variants keep
 * their own padding and bare slots.
 */
const DialogVariantContext =
  React.createContext<DialogContentVariant>("default")

/**
 * The default variant takes coss's structure: the popup has no padding, the
 * leading `DialogHeader`s and trailing `DialogFooter`s stay fixed, and what
 * sits between them scrolls in a `DialogPanel`. Children that already include
 * a `DialogPanel`, or that hold no direct header or footer because a wrapper
 * (for example a `<form className="contents">`) renders them, are left as
 * written and place their own `DialogPanel`.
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
  // Without a direct header or footer the content is a wrapper (a form or a
  // component that renders its own slots), so it keeps its own layout.
  if (bodyStart === 0 && bodyEnd === items.length) return <>{items}</>
  const hasPanel = body.some((item) => isDialogSlot(item, DialogPanel))
  return (
    <>
      {items.slice(0, bodyStart)}
      {body.length === 0 ? null : hasPanel ? (
        body
      ) : (
        <DialogPanel className="grid gap-6">{body}</DialogPanel>
      )}
      {items.slice(bodyEnd)}
    </>
  )
}

function isDialogSlot(
  node: React.ReactNode,
  slot: typeof DialogHeader | typeof DialogFooter | typeof DialogPanel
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
  variant?: DialogContentVariant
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
            "relative row-start-2 flex min-h-0 w-full max-w-(--dialog-width-default) min-w-0 origin-center flex-col rounded-2xl border bg-popover text-sm text-popover-foreground opacity-[calc(1-var(--nested-dialogs))] shadow-lg/5 transition-[scale,opacity,translate] duration-(--duration-quick) ease-(--ease-enter) will-change-transform outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-2xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-starting-style:opacity-0 motion-reduce:duration-0 sm:scale-[calc(1-0.1*var(--nested-dialogs))] sm:data-ending-style:scale-98 sm:data-starting-style:scale-98 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            stickToBottom &&
              "max-sm:max-w-none max-sm:origin-bottom max-sm:rounded-none max-sm:border-x-0 max-sm:border-t max-sm:border-b-0 max-sm:before:hidden max-sm:before:rounded-none max-sm:data-ending-style:translate-y-4 max-sm:data-starting-style:translate-y-4",
            variant === "default" && "max-h-[calc(100dvh-2rem)]",
            variant === "default" &&
              stickToBottom &&
              "max-sm:max-h-[calc(100dvh-3rem)]",
            size === "lg" && "max-w-(--dialog-width-lg)",
            variant === "workspace" &&
              "h-[min(44rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-none overflow-hidden sm:max-w-[min(60rem,calc(100vw-3rem))]",
            // The print previews keep their own padded, gapped layout.
            variant === "print-preview" && "invoice-print-dialog gap-6 p-6",
            variant === "label-print" && "catalog-label-dialog gap-6 p-6",
            variant === "command" &&
              "max-h-[calc(100dvh-2rem)] overflow-hidden sm:max-h-[80dvh] sm:max-w-xl [&_[data-slot=command-list]]:min-h-0 [&_[data-slot=command-list]]:flex-1 [&_[data-slot=command-list]]:overflow-y-auto [&_[data-slot=command-list]]:overscroll-contain [&_[data-slot=command]]:flex [&_[data-slot=command]]:min-h-0 [&_[data-slot=command]]:flex-1 [&_[data-slot=command]]:flex-col",
            className
          )}
          {...props}
        >
          <DialogVariantContext.Provider value={variant}>
            {variant === "default" ? (
              <DialogSections>{children}</DialogSections>
            ) : (
              children
            )}
          </DialogVariantContext.Provider>
          {showCloseButton && (
            <DialogPrimitive.Close
              data-slot="dialog-close"
              render={
                <Button
                  variant="ghost"
                  className="absolute end-2 top-2"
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
  render,
  ...props
}: useRender.ComponentProps<"div"> & { variant?: "default" | "workspace" }) {
  const popupVariant = React.useContext(DialogVariantContext)
  const coss = variant === "default" && popupVariant === "default"
  const defaultProps = {
    className: cn(
      "flex flex-col gap-2",
      coss &&
        "p-6 in-[[data-slot=dialog-content]:has([data-slot=dialog-panel])]:pb-3 max-sm:pb-4",
      variant === "workspace" && "shrink-0 border-b px-4 py-4 sm:px-6",
      className
    ),
    "data-slot": "dialog-header",
    "data-variant": variant,
  }

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  })
}

function DialogFooter({
  className,
  variant = "default",
  showCloseButton = false,
  children,
  render,
  ...props
}: useRender.ComponentProps<"div"> & {
  /** `bare` drops the band and its border (coss). */
  variant?: "default" | "bare"
  showCloseButton?: boolean
}) {
  const coss = React.useContext(DialogVariantContext) === "default"
  const defaultProps = {
    className: cn(
      "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
      // The default dialog is bottom-stuck on phones, so its footer, the
      // bottom edge, clears the home indicator.
      coss && "px-6 sm:rounded-b-[calc(var(--radius-2xl)-1px)]",
      coss &&
        variant === "default" &&
        "border-t bg-muted/72 py-4 max-sm:pb-[max(--spacing(4),env(safe-area-inset-bottom,0px))]",
      coss &&
        variant === "bare" &&
        "pt-4 pb-6 in-[[data-slot=dialog-content]:has([data-slot=dialog-panel])]:pt-3 max-sm:pb-[max(--spacing(6),env(safe-area-inset-bottom,0px))]",
      className
    ),
    "data-slot": "dialog-footer",
    children: (
      <>
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close render={<Button variant="outline" />}>
            Close
          </DialogPrimitive.Close>
        )}
      </>
    ),
  }

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, props),
    render,
  })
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

/**
 * The scrolling middle of a default dialog (coss). `DialogContent` wraps loose
 * body content in one; use it directly when the header and footer sit inside a
 * `<form className="contents">`.
 */
function DialogPanel({
  className,
  scrollFade = true,
  render,
  ...props
}: useRender.ComponentProps<"div"> & {
  scrollFade?: boolean
}) {
  const defaultProps = {
    className: cn(
      // With no footer, the panel is the bottom edge of the phone sheet.
      "p-6 in-[[data-slot=dialog-content]:has([data-slot=dialog-footer]:not(.border-t))]:pb-1 in-[[data-slot=dialog-content]:has([data-slot=dialog-header])]:pt-1 in-[[data-slot=dialog-content]:not(:has([data-slot=dialog-footer]))]:max-sm:pb-[max(--spacing(6),env(safe-area-inset-bottom,0px))]",
      className
    ),
    "data-slot": "dialog-panel",
  }

  return (
    <ScrollArea overscrollContain scrollFade={scrollFade}>
      {useRender({
        defaultTagName: "div",
        props: mergeProps<"div">(defaultProps, props),
        render,
      })}
    </ScrollArea>
  )
}

export {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPanel,
  DialogPrimitive,
  DialogTitle,
  DialogTrigger,
  DialogViewport,
}
