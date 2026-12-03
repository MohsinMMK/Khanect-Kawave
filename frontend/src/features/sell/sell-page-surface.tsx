import type { ReactNode } from "react"
import { createPortal } from "react-dom"
import type { IconSvgElement } from "@hugeicons/react"

import {
  WorkspaceToolbar,
  type WorkspaceToolbarMoreAction,
} from "@/components/workspace-toolbar"
import { useSellPageSlot } from "./sell-page-slot"

/**
 * The sale's page frame on the Sell page: the shared title band (the task's
 * name, its icon and the posted number), the body, then the footer band with
 * the total and the sale's one main action. It draws into the Sell page's
 * body, so the sale keeps its state while staff visit other pages and shows
 * again when they come back.
 */
export function SellPageSurface({
  open,
  title,
  description,
  icon,
  actions,
  moreActions,
  footer,
  pending = false,
  children,
}: {
  open: boolean
  title: string
  description?: ReactNode
  icon: IconSvgElement
  actions?: ReactNode
  moreActions?: readonly WorkspaceToolbarMoreAction[]
  footer?: ReactNode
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
      className="flex min-w-0 flex-col gap-4"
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
      <div className="min-w-0">{children}</div>
      {footer ? (
        <div
          data-slot="sell-page-footer"
          className="sticky bottom-0 z-10 border-t border-border bg-background"
        >
          {footer}
        </div>
      ) : null}
    </section>
  )
  return slot === undefined ? page : createPortal(page, slot)
}
