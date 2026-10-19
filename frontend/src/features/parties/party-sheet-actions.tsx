import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { errorMessage } from "@/components/form-utils"
import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import { type SheetLayout } from "@/components/record-sheet-model"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/hooks/use-mobile"
import { restoreParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { refreshPartyViews } from "@/lib/query-keys"
import type { Party } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { PartyArchiveDialog } from "./party-archive-dialog"

/**
 * Header controls of a customer or supplier sheet, beside the close button:
 * the Drawer or Full page switch (its own button on tablets and desktops,
 * inside More on phones) and a More menu to pin, archive or restore. Opening the sheet remembers it in the sidebar's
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
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const owner = user?.role === "owner"
  const [archiveOpen, setArchiveOpen] = useState(false)
  const isMobile = useIsMobile()
  const restore = useMutation({
    mutationFn: () => restoreParty(party.id),
    onSuccess: async () => {
      toast.success("Restored. It appears in lists again.")
      await refreshPartyViews(queryClient, party.id)
    },
    onError: (error) => {
      toast.error(errorMessage(error))
    },
  })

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
            {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {owner ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {party.is_active ? (
                <DropdownMenuItem onClick={() => setArchiveOpen(true)}>
                  Archive
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  disabled={restore.isPending}
                  onClick={() => restore.mutate()}
                >
                  Restore
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </>
        ) : null}
      </SheetMoreMenu>
      {owner ? (
        <PartyArchiveDialog
          party={party}
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          onArchived={async () => {
            toast.success("Archived. Find it in the Archived view.")
            await refreshPartyViews(queryClient, party.id)
          }}
        />
      ) : null}
    </>
  )
}
