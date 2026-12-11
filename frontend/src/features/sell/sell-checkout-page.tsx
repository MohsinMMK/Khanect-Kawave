import type { ReactNode, Ref } from "react"
import { createPortal } from "react-dom"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { ArrowLeft01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import { HEADER_BAND_TITLE, HeaderBand } from "@/components/header-band"
import { PAGE_BLEED } from "@/components/page-bleed"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

import { useSellPageSlot } from "./sell-page-slot"

export type CheckoutAction = {
  label: string
  icon: IconSvgElement
  onSelect: () => void
  disabled?: boolean
  destructive?: boolean
}

/** The page's bands and the line between its sides, as on a record's page. */
const RULE = "border-sidebar dark:border-border"

/**
 * The checkout's page (owner decision, 11 Dec 2026): the whole content area,
 * with the bill on the left and one question at a time on the right, under
 * the steps. A narrow page stacks them and scrolls as one. It draws into the
 * Sell page's body like the sale it finishes.
 */
export function SellCheckoutPage({
  open,
  label,
  pending,
  frameRef,
  onBack,
  backDisabled,
  actions,
  steps,
  bill,
  footer,
  children,
}: {
  open: boolean
  /** The page's region name: "Checkout", then "Sale complete". */
  label: string
  pending: boolean
  frameRef?: Ref<HTMLElement>
  /** Left out once the sale is complete: there is nothing to go back to. */
  onBack?: () => void
  backDisabled?: boolean
  actions: readonly CheckoutAction[]
  steps: ReactNode
  bill: ReactNode
  /** The question's main button, at the foot of its column. */
  footer?: ReactNode
  children: ReactNode
}) {
  const slot = useSellPageSlot()
  if (!open || slot === null) return null
  const page = (
    <section
      ref={frameRef}
      aria-label={label}
      aria-busy={pending || undefined}
      data-slot="sell-page"
      data-view="checkout"
      className={cn(
        PAGE_BLEED,
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain @3xl/page-frame:grid @3xl/page-frame:grid-cols-[minmax(22.5rem,36%)_minmax(0,1fr)] @3xl/page-frame:grid-rows-[auto_minmax(0,1fr)] @3xl/page-frame:overflow-hidden"
      )}
    >
      <div className="sticky top-0 z-10 bg-background @3xl/page-frame:contents">
        <HeaderBand
          className={cn(
            "relative justify-between gap-3 px-4 sm:px-6 @3xl/page-frame:justify-start @3xl/page-frame:border-e",
            RULE
          )}
        >
          {onBack ? (
            <Button
              type="button"
              variant="outline"
              size="header-action"
              className="z-10"
              disabled={backDisabled}
              onClick={() => onBack()}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                aria-hidden="true"
                className="rtl:-scale-x-100"
              />
              Back
            </Button>
          ) : null}
          <h1
            data-slot="workspace-title"
            tabIndex={-1}
            className={cn(
              HEADER_BAND_TITLE,
              "pointer-events-none absolute inset-x-0 text-center outline-none @3xl/page-frame:static @3xl/page-frame:text-start"
            )}
          >
            Checkout
          </h1>
          {actions.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-header"
                    className="z-10 ms-auto -me-2"
                    aria-label="Checkout actions"
                  />
                }
              >
                <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  {actions.map((action) => (
                    <DropdownMenuItem
                      key={action.label}
                      variant={action.destructive ? "destructive" : "default"}
                      disabled={action.disabled}
                      onClick={() => action.onSelect()}
                    >
                      <HugeiconsIcon icon={action.icon} aria-hidden="true" />
                      {action.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </HeaderBand>
        <HeaderBand className={cn("px-4 sm:px-6", RULE)}>{steps}</HeaderBand>
      </div>
      <div
        data-slot="checkout-bill"
        className={cn(
          "min-w-0 px-4 pt-4 empty:hidden sm:px-6 @3xl/page-frame:flex @3xl/page-frame:min-h-0 @3xl/page-frame:flex-col @3xl/page-frame:overflow-y-auto @3xl/page-frame:overscroll-contain @3xl/page-frame:border-e @3xl/page-frame:pb-6",
          RULE
        )}
      >
        {bill}
      </div>
      <div
        data-slot="checkout-question-pane"
        className="flex min-w-0 flex-1 flex-col px-4 sm:px-6 @3xl/page-frame:min-h-0 @3xl/page-frame:overflow-y-auto @3xl/page-frame:overscroll-contain"
      >
        <div className="mx-auto flex w-full max-w-[32.5rem] flex-1 flex-col">
          <div className="flex flex-1 flex-col gap-4 py-6">{children}</div>
          {footer ? (
            <div className="fade-bar sticky bottom-0 bg-background pt-2 safe-area-footer-roomy">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
  return slot === undefined ? page : createPortal(page, slot)
}
