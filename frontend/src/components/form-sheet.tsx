import { StepSheetCloseContext } from "@/hooks/use-step-sheet-close"
import { useIsMobile } from "@/hooks/use-mobile"
import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useDirection } from "@/components/ui/direction"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { cn } from "@/lib/utils"

type FormSheetProps = {
  stepFooter?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  bodyClassName?: string
  footerClassName?: string
  footerDensity?: "default" | "compact"
  footerPresentation?: "divided" | "seamless"
  /** Footer content, or a render function receiving the dirty-aware close. */
  footer: ReactNode | ((requestClose: () => void) => ReactNode)
  showMobileClose?: boolean
  mobileClosePlacement?: "footer" | "header"
  hideMobileHeader?: boolean
  dirty?: boolean
  pending?: boolean
  onDiscard?: () => void
  size?: "md" | "lg" | "xl" | "half"
  motion?: "default" | "layered"
  presentation?: "default" | "sale"
  contentSizing?: "fill" | "content"
  desktopContentSizing?: "fill" | "content"
  printHidden?: boolean
  initialFocusRef?: RefObject<HTMLElement | null>
  returnFocusRef?: RefObject<HTMLElement | null>
  form?: {
    id?: string
    onSubmit: (event: FormEvent<HTMLFormElement>) => void
  }
}

export function FormSheet({
  open,
  stepFooter = false,
  onOpenChange,
  title,
  description,
  children,
  footer,
  bodyClassName,
  footerClassName,
  footerDensity = "default",
  footerPresentation,
  showMobileClose = true,
  mobileClosePlacement = "footer",
  hideMobileHeader = false,
  dirty = false,
  pending = false,
  onDiscard,
  size = "md",
  motion = "default",
  presentation = "default",
  contentSizing = "fill",
  desktopContentSizing = contentSizing,
  printHidden = false,
  initialFocusRef,
  returnFocusRef,
  form,
}: FormSheetProps) {
  const isMobile = useIsMobile()
  // Base UI skips its starting phase when a dialog first mounts already open.
  // Layered editors mount on demand, so give the desktop root a closed frame
  // before opening it through the primitive's normal transition lifecycle.
  const [desktopEntranceReady, setDesktopEntranceReady] = useState(
    motion !== "layered"
  )
  useEffect(() => {
    if (motion !== "layered") return
    const frame = window.requestAnimationFrame(() => {
      setDesktopEntranceReady(true)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [motion])
  const presentationOpen = open && (isMobile || desktopEntranceReady)
  const activeContentSizing = isMobile ? contentSizing : desktopContentSizing
  const direction = useDirection()
  const side = direction === "rtl" ? "left" : "right"
  const finalFocus = returnFocusRef
    ? () => {
        if (returnFocusRef.current?.isConnected) return returnFocusRef.current
        // A shortcut selected inside the mobile sidebar outlives its trigger.
        return (
          (isMobile
            ? document.querySelector<HTMLElement>(
                'main [aria-label="Toggle Sidebar"]'
              )
            : null) ?? document.getElementById("main")
        )
      }
    : undefined
  const titleId = useId()
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [priorSheetFocus, setPriorSheetFocus] = useState<HTMLElement | null>(
    null
  )
  const skipDirtyRef = useRef(false)

  useEffect(() => {
    if (!presentationOpen) {
      return
    }
    const frame = window.requestAnimationFrame(() => {
      const titleElement = document.getElementById(titleId)
      const taskControl = titleElement
        ?.closest('[role="dialog"]')
        ?.querySelector<HTMLElement>(
          'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [role="combobox"]:not([aria-disabled="true"])'
        )
      ;(initialFocusRef?.current ?? taskControl ?? titleElement)?.focus({
        preventScroll: true,
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [presentationOpen, titleId, initialFocusRef, isMobile])

  function keepEditing() {
    setConfirmDiscard(false)
    ;(
      priorSheetFocus ??
      initialFocusRef?.current ??
      document.getElementById(titleId)
    )?.focus()
  }

  function discardAndClose() {
    skipDirtyRef.current = true
    setConfirmDiscard(false)
    onDiscard?.()
    onOpenChange(false)
  }

  const requestClose = () => {
    if (pending) return
    if (dirty) {
      setPriorSheetFocus(document.activeElement as HTMLElement)
      setConfirmDiscard(true)
    } else onOpenChange(false)
  }

  const Header = isMobile ? DrawerHeader : SheetHeader
  const Title = isMobile ? DrawerTitle : SheetTitle
  const Description = isMobile ? DrawerDescription : SheetDescription
  const Footer = isMobile ? DrawerFooter : SheetFooter

  const body = (
    <>
      <Header
        className={
          isMobile && hideMobileHeader
            ? "sr-only"
            : cn(
                "relative shrink-0 border-b border-border p-6 text-start",
                (!isMobile || mobileClosePlacement === "header") && "pe-16"
              )
        }
      >
        <Title id={titleId} dir="auto" tabIndex={-1} className="outline-none">
          {title}
        </Title>
        {description ? (
          <Description dir="auto">{description}</Description>
        ) : null}
        {isMobile &&
        showMobileClose &&
        !stepFooter &&
        mobileClosePlacement === "header" ? (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="absolute end-4 top-4"
            aria-label="Close"
            disabled={pending}
            onClick={requestClose}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
          </Button>
        ) : null}
      </Header>
      <div
        data-slot="form-sheet-body"
        className={cn(
          "min-h-0 flex-1 overflow-y-auto py-4",
          presentation === "sale" ? "px-4 sm:px-6" : "px-6",
          bodyClassName
        )}
      >
        <StepSheetCloseContext.Provider
          value={stepFooter ? requestClose : undefined}
        >
          {children}
        </StepSheetCloseContext.Provider>
      </div>
      {footer ||
      (isMobile &&
        showMobileClose &&
        !stepFooter &&
        mobileClosePlacement === "footer") ? (
        <Footer
          className={cn(
            "sticky bottom-0 shrink-0 bg-popover",
            (footerPresentation ??
              (presentation === "sale" ? "seamless" : "divided")) ===
              "divided" && "border-t border-border",
            footerClassName ??
              (footerDensity === "compact"
                ? "px-4 py-3 safe-area-footer-compact"
                : "p-6 safe-area-footer-roomy")
          )}
        >
          {typeof footer === "function" ? footer(requestClose) : footer}
          {isMobile &&
          showMobileClose &&
          !stepFooter &&
          mobileClosePlacement === "footer" ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                if (dirty) {
                  setPriorSheetFocus(document.activeElement as HTMLElement)
                  setConfirmDiscard(true)
                } else onOpenChange(false)
              }}
            >
              Close
            </Button>
          ) : null}
        </Footer>
      ) : null}
    </>
  )

  const handleOpenChange = (next: boolean, details: { cancel: () => void }) => {
    if (next) {
      setConfirmDiscard(false)
      skipDirtyRef.current = false
      onOpenChange(true)
      return
    }
    if (pending) {
      details.cancel()
      return
    }
    if (confirmDiscard) {
      details.cancel()
      keepEditing()
      return
    }
    if (dirty && !skipDirtyRef.current) {
      details.cancel()
      setPriorSheetFocus(document.activeElement as HTMLElement)
      setConfirmDiscard(true)
      return
    }
    skipDirtyRef.current = false
    onOpenChange(false)
  }

  const content = (
    <>
      {" "}
      {form ? (
        <form
          id={form.id}
          className="flex h-full min-h-0 flex-col"
          onSubmit={form.onSubmit}
        >
          {body}
        </form>
      ) : (
        <div
          className={cn(
            "flex min-h-0 flex-col",
            activeContentSizing === "content" ? "max-h-[94dvh]" : "h-full"
          )}
        >
          {body}
        </div>
      )}{" "}
    </>
  )

  return (
    <>
      {isMobile ? (
        <Drawer open={open} onOpenChange={handleOpenChange} showSwipeHandle>
          <DrawerContent
            printHidden={printHidden}
            finalFocus={finalFocus}
            className={cn(
              "[--drawer-inset:0px]",
              presentation === "sale"
                ? cn(
                    "data-[swipe-axis=y]:[--drawer-content-max-height:94dvh]",
                    contentSizing === "content" ? "h-auto" : "h-[94dvh]"
                  )
                : contentSizing === "content"
                  ? "h-auto data-[swipe-axis=y]:[--drawer-content-max-height:94dvh]"
                  : "h-[68dvh] data-[swipe-axis=y]:[--drawer-content-max-height:68dvh]"
            )}
          >
            {content}
          </DrawerContent>
        </Drawer>
      ) : (
        <Sheet open={presentationOpen} onOpenChange={handleOpenChange}>
          <SheetContent
            motion={motion}
            printHidden={printHidden}
            variant={
              desktopContentSizing === "content"
                ? "content-height"
                : presentation === "sale"
                  ? "adaptive-width"
                  : "default"
            }
            side={side}
            finalFocus={finalFocus}
            showCloseButton={!pending && !stepFooter}
            className={cn(
              "w-full",
              desktopContentSizing === "fill" && "h-full",
              size === "half"
                ? "data-[side=left]:w-[max(50vw,32rem)] data-[side=right]:w-[max(50vw,32rem)] data-[side=left]:sm:max-w-[calc(100vw-1rem)] data-[side=right]:sm:max-w-[calc(100vw-1rem)]"
                : size === "xl"
                  ? "data-[side=left]:sm:max-w-3xl data-[side=right]:sm:max-w-3xl data-[side=left]:lg:max-w-5xl data-[side=right]:lg:max-w-5xl"
                  : size === "lg"
                    ? "data-[side=left]:sm:max-w-lg data-[side=right]:sm:max-w-lg"
                    : "sm:max-w-md"
            )}
          >
            {content}
          </SheetContent>
        </Sheet>
      )}
      <AlertDialog
        open={confirmDiscard}
        onOpenChange={(next) => !next && keepEditing()}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your unsaved changes will be cleared.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="outline"
              onClick={discardAndClose}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export const CreateSheet = FormSheet
