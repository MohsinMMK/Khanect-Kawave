import type { ReactNode } from "react"
import { createPortal } from "react-dom"
import type { IconSvgElement } from "@hugeicons/react"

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
  children,
}: {
  open: boolean
  title: string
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
      aria-label={title}
      aria-busy={pending || undefined}
      data-slot="sell-page"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-4"
    >
      <WorkspaceToolbar
        titleBand
        title={title}
        titleIcon={icon}
        // A step change (Review, Sale complete) moves focus to the title.
        titleProps={{ tabIndex: -1, className: "outline-none" }}
        description={description}
        actions={actions}
        moreActions={moreActions}
        moreLabel="More sale actions"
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
