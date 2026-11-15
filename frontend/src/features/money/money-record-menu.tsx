import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import type { SheetLayout } from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { useIsMobile } from "@/hooks/use-mobile"

/**
 * The ⋯ menu of a saved payment's or expense's page, the same in the side
 * peek and on the full page, like the customer's: how the record opens
 * (Drawer or Full page), the page's own links (`children`, menu items), its
 * day on the calendar and its link. In the peek it is the band's own
 * button; on the full page it sits in the header beside Drawer or Full
 * page, which phones fold into this menu.
 */
export function MoneyRecordMenu({
  label,
  href,
  day,
  layout,
  showLayout,
  onLayoutChange,
  place,
  children,
}: {
  /** The menu button's name ("More for PAY-0004"). */
  label: string
  /** The record's own address, for Copy link. */
  href: string
  /** The record's business day, for Show on calendar. */
  day: string
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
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
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>{children}</DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <ShowOnCalendarItem day={day} />
            <DropdownMenuItem onClick={() => void copyRecordLink(href)}>
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
