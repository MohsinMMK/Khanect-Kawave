import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
} from "@/components/record-sheet-parts"
import type { SheetLayout } from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/hooks/use-mobile"

/**
 * A sales document's ⋯ menu, as the customer's (`PartyActionsMenu`): in the
 * database peek's bar it also holds the Drawer or Full page choice; on the
 * full page's header band that choice sits beside it on tablets and
 * desktops and inside it on phones. `children` are the record's own
 * `DropdownMenuGroup`s, destructive ones last.
 */
export function RecordActionsMenu({
  label,
  place,
  layout,
  showLayout,
  onLayoutChange,
  children,
}: {
  /** Accessible name, for example "More for INV-0012". */
  label: string
  /** The peek's bar or the full page's header band. */
  place: "peek" | "page"
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  children: ReactNode
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={label} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={label}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" width="content">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
