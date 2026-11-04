import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import { HugeiconsIcon } from "@hugeicons/react"
import { PinIcon } from "@hugeicons/core-free-icons"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  SheetMoreMenu,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import { type SheetLayout } from "@/components/record-sheet-model"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/hooks/use-mobile"
import { shopDay } from "@/lib/qatar"
import type { Party } from "@/lib/types"

/**
 * Header controls of a customer or supplier sheet, beside the close button:
 * the Drawer or Full page switch (its own button on tablets and desktops,
 * inside More on phones) and a More menu to pin it. Archive and Restore are
 * the Status row in Details. Opening the sheet remembers it in the sidebar's
 * Recent list, which reopens this same sheet on its register.
 */
export function PartySheetHeaderActions({
  party,
  kind,
  layout,
  showLayout,
  onLayoutChange,
}: {
  party: Party
  kind: "customer" | "supplier"
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const isMobile = useIsMobile()

  const navEntry = {
    href:
      kind === "customer"
        ? `/customers?customer=${encodeURIComponent(party.id)}`
        : `/suppliers?supplier=${encodeURIComponent(party.id)}`,
    label: party.display_name,
    kind,
  }
  useRecordRecent(navEntry)
  const navMemory = useNavMemory()
  const pinned = navMemory.isPinned(navEntry.href)

  return (
    <>
      {showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu label={`More ${kind} actions`}>
        {showLayout && isMobile ? (
          <>
            <SheetLayoutMenuItems
              layout={layout}
              onLayoutChange={onLayoutChange}
            />
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() =>
              pinned ? navMemory.unpin(navEntry.href) : navMemory.pin(navEntry)
            }
          >
            <HugeiconsIcon icon={PinIcon} aria-hidden="true" />
            {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
          </DropdownMenuItem>
          <ShowOnCalendarItem day={shopDay(party.created_at)} />
        </DropdownMenuGroup>
      </SheetMoreMenu>
    </>
  )
}
