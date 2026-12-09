import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArchiveIcon,
  Link01Icon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  RotateLeft01Icon,
} from "@hugeicons/core-free-icons"

import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import { type SheetLayout } from "@/components/record-sheet-model"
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
import { useIsMobile } from "@/hooks/use-mobile"
import { restoreParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { shopDay } from "@/lib/shop-time"
import { refreshPartyViews } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { useNavPinActions } from "@/components/nav-pin-actions"
import type { Party } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { copyRecordLink } from "../sales-documents/record-link"
import { PartyArchiveDialog } from "./party-archive-dialog"
import { partyNavHref } from "./party-nav-href"

type Kind = "customer" | "supplier"

/**
 * The sidebar entry of an open customer or supplier: opening it remembers
 * it in Recent, which reopens this same record on its register; it can be
 * pinned there too.
 */
function usePartyNavEntry(party: Party, kind: Kind) {
  const navEntry = {
    href: partyNavHref(kind, party.id),
    label: party.display_name,
    kind,
  }
  useRecordRecent(navEntry)
  const navMemory = useNavMemory()
  const pins = useNavPinActions()
  const pinned = navMemory.isPinned(navEntry.href)
  return {
    navEntry,
    pinned,
    // Says when Pinned is full, confirms a pin and offers Undo on unpin.
    togglePin: () => pins.toggle(navEntry, { announce: true }),
  }
}

function PinItem({
  pinned,
  onClick,
}: {
  pinned: boolean
  onClick: () => void
}) {
  return (
    <DropdownMenuItem onClick={onClick}>
      <HugeiconsIcon icon={pinned ? PinOffIcon : PinIcon} aria-hidden="true" />
      {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
    </DropdownMenuItem>
  )
}

/**
 * The ⋯ menu of a customer's or supplier's page, the same in the side peek
 * and on the full page, in the shared page-menu order: how the record opens,
 * pinning, the calendar and its link, then Archive or Restore for the
 * owner. In the peek it is the bar's own button; on the full page it sits
 * in the header band beside Drawer or Full page, which phones fold into
 * this menu.
 */
export function PartyActionsMenu({
  party,
  kind,
  layout,
  showLayout,
  onLayoutChange,
  place,
  onArchived,
}: {
  party: Party
  kind: Kind
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's bar or the full page's header band. */
  place: "peek" | "page"
  /**
   * After a successful archive, such as the peek moving on to the next
   * record. Without it the record stays open, marked Archived.
   */
  onArchived?: () => void
}) {
  const isMobile = useIsMobile()
  // The page header shows its own layout switch beside this menu on
  // tablets and desktops.
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const { navEntry, pinned, togglePin } = usePartyNavEntry(party, kind)
  const { user } = useAuth()
  const owner = user?.role === "owner" && can(user, "party_write")
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const [archiveOpen, setArchiveOpen] = useState(false)
  const name = party.display_name

  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={`More for ${name}`} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`More for ${name}`}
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
          <DropdownMenuGroup>
            <PinItem pinned={pinned} onClick={togglePin} />
            <ShowOnCalendarItem day={shopDay(party.created_at)} />
            <DropdownMenuItem
              onClick={() => void copyRecordLink(navEntry.href)}
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {owner ? (
            <>
              <DropdownMenuSeparator />
              {party.is_active ? (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setArchiveOpen(true)}
                >
                  <HugeiconsIcon icon={ArchiveIcon} aria-hidden="true" />
                  Archive
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onClick={async () => {
                    try {
                      await businessAction(() => restoreParty(party.id))
                    } catch (error) {
                      toast.error(
                        error instanceof Error
                          ? error.message
                          : `${name} could not be restored.`
                      )
                      return
                    }
                    toast.success(`${name} is active again.`)
                    await refreshPartyViews(queryClient, party.id)
                  }}
                >
                  <HugeiconsIcon icon={RotateLeft01Icon} aria-hidden="true" />
                  Restore
                </DropdownMenuItem>
              )}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {owner ? (
        <PartyArchiveDialog
          party={party}
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          onArchived={async () => {
            toast.success("Archived. Find it in the Archived view.")
            onArchived?.()
            await refreshPartyViews(queryClient, party.id)
          }}
        />
      ) : null}
    </>
  )
}
