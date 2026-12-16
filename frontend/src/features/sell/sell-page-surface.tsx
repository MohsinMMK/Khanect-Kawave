import type { ReactNode, Ref } from "react"
import { createPortal } from "react-dom"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"

import {
  WorkspaceToolbar,
  type WorkspaceToolbarMoreAction,
} from "@/components/workspace-toolbar"
import { cn } from "@/lib/utils"

import { useSellPageSlot } from "./sell-page-slot"

/**
 * The sale's page frame on the Sell page: the shared title band (the task's
 * name, its icon and the posted number) over a body that fills the rest of
 * the screen. The band never scrolls (owner direction, 4 Dec 2026). A
 * `scroll` body scrolls itself (held sales, loading); a `fill` body lays out
 * its own panes, as the sale does with its items and its cart. It draws into
 * the Sell page's body, so the sale keeps its state while staff visit other
 * pages and shows again when they come back.
 */
export function SellPageSurface({
  open,
  title,
  description,
  icon,
  actions,
  moreActions,
  body = "scroll",
  pending = false,
  label,
  onItems,
  itemsRef,
  children,
}: {
  open: boolean
  title: string
  /** The page's region name when it differs from the band's title. */
  label?: string
  /**
   * The narrow cart's band (owner direction, 11 Dec 2026): "‹ Items" at the
   * start, the title centred, and no other actions. Pressing Items runs this.
   */
  onItems?: () => void
  itemsRef?: Ref<HTMLButtonElement>
  description?: ReactNode
  icon: IconSvgElement
  actions?: ReactNode
  moreActions?: readonly WorkspaceToolbarMoreAction[]
  body?: "scroll" | "fill"
  pending?: boolean
  children: ReactNode
}) {
  const slot = useSellPageSlot()
  if (!open || slot === null) return null
  const page = (
    <section
      aria-label={label ?? title}
      aria-busy={pending || undefined}
      data-slot="sell-page"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-4"
    >
      <WorkspaceToolbar
        titleBand
        title={title}
        titleIcon={onItems ? undefined : icon}
        // A step change (Review, Sale complete) moves focus to the title.
        titleProps={{
          tabIndex: -1,
          className: onItems
            ? // Centred on the band, over the space the Items button leaves.
              "pointer-events-none absolute inset-x-0 text-center outline-none"
            : "outline-none",
        }}
        description={description}
        actions={onItems ? undefined : actions}
        moreActions={onItems ? [] : moreActions}
        leading={
          onItems ? (
            <Button
              ref={itemsRef}
              type="button"
              variant="outline"
              size="header-action"
              className="z-10"
              aria-label="Items"
              onClick={() => onItems()}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                aria-hidden="true"
                className="rtl:-scale-x-100"
              />
              Items
            </Button>
          ) : undefined
        }
        // Holds the centred title; the page frame's own offset is for a stuck
        // header, so it stays off here.
        className={onItems ? "md:relative md:top-auto!" : undefined}
        moreLabel="More sale actions"
        // On phones Ask is a row in More, so the title can be read.
        askOnPhone={false}
      />
      <div
        data-slot="sell-page-body"
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          body === "scroll" &&
            "no-scrollbar scroll-fade-y gap-4 overflow-y-auto overscroll-contain pb-6"
        )}
      >
        {children}
      </div>
    </section>
  )
  return slot === undefined ? page : createPortal(page, slot)
}
