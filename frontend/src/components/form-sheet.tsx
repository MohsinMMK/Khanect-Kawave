import { StepSheetCloseContext } from "@/hooks/use-step-sheet-close"
import { HEADER_BAND_TITLE } from "@/components/header-band"
import { TaskActionBarContainedContext } from "@/components/task-action-bar-context"
import { useIsMobile } from "@/hooks/use-mobile"
import { useFitLabels } from "@/hooks/use-fit-labels"
import { useToastClearanceRegion } from "@/components/toast-clearance"
import {
  SheetStackContext,
  stopSheetStackClose,
  useSheetSaving,
} from "@/components/sheet-stack"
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
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react"

import { DiscardChangesDialog } from "@/components/leave-guard-dialog"
import { UnsavedLeaveGuard } from "@/components/unsaved-leave-guard"
import { useDirection } from "@/components/ui/direction"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useT } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

type FormSheetProps = {
  stepFooter?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  /**
   * A record header shaped like a register page header: the header band (64px
   * on phones) with the picture (`titleLeading`), the title at the page
   * title's size and any short description after it, then `headerRow` in a
   * 44px band below.
   */
  headerLayout?: "default" | "record"
  /** A picture or avatar shown before the title. */
  titleLeading?: ReactNode
  /**
   * When the record header is tight, `keep` (default) shows a short status
   * description whole and shortens the title; `yield` keeps the title (a
   * document number) and shortens the description (its party's name),
   * hiding it on phones, where the record's details already name the party.
   */
  descriptionFit?: "keep" | "yield"
  /** The record header's second band (one-tap actions and their + picker). */
  headerRow?: ReactNode
  children: ReactNode
  bodyClassName?: string
  footerClassName?: string
  /** `band` matches the record header band's height (with `headerLayout="record"`). */
  footerDensity?: "default" | "compact" | "band"
  /** Footer content, or a render function receiving the dirty-aware close. */
  footer: ReactNode | ((requestClose: () => void) => ReactNode)
  showMobileClose?: boolean
  mobileClosePlacement?: "footer" | "header"
  /** Small controls placed in the header beside the close button. */
  headerActions?: ReactNode
  hideMobileHeader?: boolean
  /**
   * The sheet holds typed values nothing has saved: closing it, or moving to
   * another page while it is open, asks before discarding them.
   */
  dirty?: boolean
  pending?: boolean
  /**
   * The save is on its way, so links beside the sheet wait for it. Defaults
   * to `pending`; differs where `pending` also holds an unconfirmed save.
   */
  saving?: boolean
  onDiscard?: () => void
  /** Runs once the close has finished animating, to clear what the task showed. */
  onCloseComplete?: () => void
  size?: "md" | "lg" | "xl" | "half" | "profile" | "full"
  /** Phone drawer height; defaults from size, presentation and sizing. */
  mobileDrawerSize?: "short" | "tall"
  motion?: "default" | "layered"
  presentation?: "default" | "sale"
  contentSizing?: "fill" | "content"
  desktopContentSizing?: "fill" | "content"
  printHidden?: boolean
  /** Keep the closed task mounted so its draft survives closing and reopening. */
  keepMounted?: boolean
  initialFocusRef?: RefObject<HTMLElement | null>
  returnFocusRef?: RefObject<HTMLElement | null>
  form?: {
    id?: string
    onSubmit: (event: FormEvent<HTMLFormElement>) => void
    /** The form shows its own field messages instead of the browser's. */
    noValidate?: boolean
  }
}

export function FormSheet({
  open,
  stepFooter = false,
  onOpenChange,
  title,
  description,
  headerLayout = "default",
  titleLeading,
  descriptionFit = "keep",
  headerRow,
  children,
  footer,
  bodyClassName,
  footerClassName,
  footerDensity = "default",
  showMobileClose = true,
  mobileClosePlacement = "footer",
  headerActions,
  hideMobileHeader = false,
  dirty = false,
  pending = false,
  saving = pending,
  onDiscard,
  onCloseComplete,
  size = "md",
  mobileDrawerSize,
  motion = "default",
  presentation = "default",
  contentSizing = "fill",
  desktopContentSizing = contentSizing,
  printHidden = false,
  keepMounted = false,
  initialFocusRef,
  returnFocusRef,
  form,
}: FormSheetProps) {
  const t = useT()
  useSheetSaving(open && saving)
  const viewportIsMobile = useIsMobile()
  // Drawer and Sheet are separate trees, so switching between them remounts
  // the children. An open task holds the presentation chosen when it opened,
  // so a rotate or resize across 768px never drops values or the step held
  // inside the sheet, and keeps it until its close transition ends, so it
  // still animates out and returns focus. A kept-mounted draft holds it for
  // as long as it stays mounted; any other task takes the current
  // presentation when next opened.
  const [heldIsMobile, setHeldIsMobile] = useState<boolean | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && !keepMounted) setHeldIsMobile(viewportIsMobile)
  }
  if (open && heldIsMobile === null) setHeldIsMobile(viewportIsMobile)
  const isMobile = heldIsMobile ?? viewportIsMobile
  const releasePresentation = (nextOpen: boolean) => {
    if (nextOpen) return
    if (!keepMounted) setHeldIsMobile(null)
    onCloseComplete?.()
  }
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
        // A shortcut selected inside the mobile sidebar outlives its trigger,
        // so focus the sidebar toggle the page shows (the shell's, or the one
        // in the page header that replaces it on phones).
        const toggle = isMobile
          ? Array.from(
              document.querySelectorAll<HTMLElement>(
                'main [data-slot="sidebar-trigger"]'
              )
            ).find((element) => element.getClientRects().length > 0)
          : undefined
        return toggle ?? document.getElementById("main")
      }
    : undefined
  const titleId = useId()
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // The header row's chips drop their labels only when they would not fit.
  const [headerRowElement, setHeaderRowElement] =
    useState<HTMLDivElement | null>(null)
  useFitLabels(headerRowElement)
  // Toasts start below an open sheet's header and header row.
  const [headerElement, setHeaderElement] = useState<HTMLDivElement | null>(
    null
  )
  useToastClearanceRegion(
    open && !(isMobile && hideMobileHeader) ? headerElement : null
  )
  useToastClearanceRegion(open ? headerRowElement : null)
  const [priorSheetFocus, setPriorSheetFocus] = useState<HTMLElement | null>(
    null
  )
  const skipDirtyRef = useRef(false)

  // A Discard skips the prompt for that one close; reopening by the parent
  // must ask again before the next edits are lost.
  useEffect(() => {
    if (open) skipDirtyRef.current = false
  }, [open])

  useEffect(() => {
    if (!presentationOpen) {
      return
    }
    const frame = window.requestAnimationFrame(() => {
      const titleElement = document.getElementById(titleId)
      // A saved record's open fields are for reading first, so opening one
      // starts at its title instead of raising the phone keyboard.
      const taskControl = Array.from(
        titleElement
          ?.closest('[role="dialog"]')
          ?.querySelectorAll<HTMLElement>(
            'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [role="combobox"]:not([aria-disabled="true"])'
          ) ?? []
      ).find((control) => !control.closest('[data-slot="record-field"]'))
      ;(initialFocusRef?.current ?? taskControl ?? titleElement)?.focus({
        preventScroll: true,
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [presentationOpen, titleId, initialFocusRef, isMobile])

  function keepEditing() {
    setConfirmDiscard(false)
    // Closing down a stack of sheets stops at the one kept.
    stopSheetStackClose()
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

  const record = headerLayout === "record"
  const body = (
    <>
      <Header
        ref={setHeaderElement}
        data-layout={record ? "record" : undefined}
        className={
          isMobile && hideMobileHeader
            ? "sr-only"
            : cn(
                "relative shrink-0 border-b border-border px-4 text-start sm:px-6",
                // The record band centres its row on the sheet's close button.
                // On a side sheet it is a pixel short of the header band, under
                // the sheet's 1px border, so its hairline lines up with the
                // page header's (both 8px in).
                record
                  ? "h-[calc(var(--header-band)-1px)] flex-row items-center gap-3 py-0"
                  : "py-6",
                (!isMobile || mobileClosePlacement === "header") &&
                  (headerActions ? "pe-36 sm:pe-36" : "pe-16 sm:pe-16")
              )
        }
      >
        {record ? (
          <>
            {titleLeading}
            <Title
              id={titleId}
              dir="auto"
              tabIndex={-1}
              className={cn("min-w-0 truncate outline-none", HEADER_BAND_TITLE)}
            >
              {title}
            </Title>
            {description ? (
              <Description
                dir="auto"
                className={
                  descriptionFit === "yield"
                    ? "min-w-0 shrink-[999] truncate max-sm:hidden"
                    : "shrink-0"
                }
              >
                {description}
              </Description>
            ) : null}
          </>
        ) : (
          <>
            <Title
              id={titleId}
              dir="auto"
              tabIndex={-1}
              className="outline-none"
            >
              {title}
            </Title>
            {description ? (
              <Description dir="auto">{description}</Description>
            ) : null}
          </>
        )}
        {headerActions ? (
          <div
            data-slot="form-sheet-header-actions"
            className={cn(
              "absolute flex items-center gap-1",
              record ? "top-1/2 -translate-y-1/2" : "top-4",
              isMobile ? "end-16" : "end-14"
            )}
          >
            {headerActions}
          </div>
        ) : null}
        {isMobile &&
        showMobileClose &&
        !stepFooter &&
        mobileClosePlacement === "header" ? (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className={cn(
              "absolute end-4",
              // Centred without a transform, so the press nudge stays 1px.
              record ? "inset-y-0 my-auto" : "top-4"
            )}
            aria-label={t("record.close")}
            disabled={pending}
            onClick={requestClose}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
          </Button>
        ) : null}
      </Header>
      {headerRow && !(isMobile && hideMobileHeader) ? (
        <div
          ref={setHeaderRowElement}
          data-slot="form-sheet-header-row"
          className="flex min-h-11 min-w-0 shrink-0 items-center gap-1 border-b border-border px-4 max-md:py-1.5 sm:px-6"
        >
          {headerRow}
        </div>
      ) : null}
      <div
        data-slot="form-sheet-body"
        className={cn(
          "@container/form-sheet min-h-0 flex-1 overflow-y-auto py-4",
          "px-4 sm:px-6",
          bodyClassName
        )}
      >
        <StepSheetCloseContext.Provider
          value={stepFooter ? requestClose : undefined}
        >
          <TaskActionBarContainedContext.Provider value>
            {children}
          </TaskActionBarContainedContext.Provider>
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
            // The sale presentation's footer sits on the body without a rule.
            presentation !== "sale" && "border-t border-border",
            footerClassName ??
              (footerDensity === "compact"
                ? "px-4 py-3 safe-area-footer-compact"
                : footerDensity === "band"
                  ? "safe-area-footer-band justify-center px-4 py-0 sm:px-6 md:min-h-[calc(var(--header-band)-1px)] md:pb-0"
                  : "px-4 pt-6 safe-area-footer-roomy sm:px-6")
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
              {t("record.close")}
            </Button>
          ) : null}
        </Footer>
      ) : null}
    </>
  )

  // Opened from inside another sheet, the discard prompt nests in this one:
  // as a sibling it would stand in for this sheet in the outer sheet's count
  // of what is open over it, and on phones the outer drawer would lose its
  // strip. On its own the prompt keeps its backdrop.
  const insideSheet = useContext(SheetStackContext) !== null

  const handleOpenChange = (next: boolean, details: { cancel: () => void }) => {
    if (next) {
      setConfirmDiscard(false)
      skipDirtyRef.current = false
      onOpenChange(true)
      return
    }
    if (pending) {
      details.cancel()
      stopSheetStackClose()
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
          noValidate={form.noValidate}
          onSubmit={form.onSubmit}
        >
          {body}
        </form>
      ) : (
        <div
          className={cn(
            "flex min-h-0 flex-col",
            activeContentSizing === "content"
              ? "max-h-(--drawer-height-tall)"
              : "h-full"
          )}
        >
          {body}
        </div>
      )}{" "}
    </>
  )

  const discardPrompt = (
    <>
      <DiscardChangesDialog
        open={confirmDiscard}
        onKeepEditing={keepEditing}
        onDiscard={discardAndClose}
        description="Your unsaved changes will be cleared."
      />
      {open && dirty ? (
        <UnsavedLeaveGuard
          unsaved={!pending}
          isDiscarded={() => skipDirtyRef.current}
        />
      ) : null}
    </>
  )

  return (
    <>
      {isMobile ? (
        <Drawer
          open={open}
          onOpenChange={handleOpenChange}
          onOpenChangeComplete={releasePresentation}
          showSwipeHandle
        >
          <DrawerContent
            printHidden={printHidden}
            keepMounted={keepMounted}
            finalFocus={finalFocus}
            size={
              mobileDrawerSize ??
              (presentation === "sale" ||
              size === "xl" ||
              size === "full" ||
              contentSizing === "content"
                ? "tall"
                : "short")
            }
            fill={contentSizing === "fill"}
            // A content-sized task fits its contents up to the tall cap.
            className={cn(contentSizing === "content" && "h-auto")}
          >
            {content}
          </DrawerContent>
          {insideSheet ? discardPrompt : null}
        </Drawer>
      ) : (
        <Sheet
          open={presentationOpen}
          onOpenChange={handleOpenChange}
          onOpenChangeComplete={releasePresentation}
        >
          <SheetContent
            motion={motion}
            printHidden={printHidden}
            keepMounted={keepMounted}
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
            closePlacement={record ? "band" : "default"}
            size={size}
            className={cn(desktopContentSizing === "fill" && "h-full")}
          >
            {content}
          </SheetContent>
          {insideSheet ? discardPrompt : null}
        </Sheet>
      )}
      {insideSheet ? null : discardPrompt}
    </>
  )
}
