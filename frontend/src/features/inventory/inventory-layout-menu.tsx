import { HugeiconsIcon } from "@hugeicons/react"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import type { SheetLayout } from "@/components/record-sheet-model"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
} from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/hooks/use-mobile"

/**
 * The ⋯ menu of a read-only stock record that has no actions of its own: in
 * the database peek's bar it holds the Drawer or Full page choice; on the
 * full page's header band that choice sits on its own on tablets and
 * desktops and inside the menu on phones. Nothing shows when the viewer's
 * device offers no choice.
 */
export function InventoryLayoutMenu({
  label,
  place,
  layout,
  showLayout,
  onLayoutChange,
}: {
  /** Accessible name, for example "More for Damage". */
  label: string
  /** The peek's bar or the full page's header band. */
  place: "peek" | "page"
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const isMobile = useIsMobile()
  if (!showLayout) return null
  if (place === "page" && !isMobile)
    return <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
  return (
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
        <SheetLayoutMenuItems layout={layout} onLayoutChange={onLayoutChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
