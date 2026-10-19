import { RecordAddSheet } from "@/components/record-add-sheet"

import { usePartyAdd, type PartyOrigin } from "./party-add-form"
import type { ExistingParty, PartyKind } from "./party-matches"

/**
 * The form for adding a customer or supplier in the middle of a sale,
 * purchase or trade-in, laid over it: the Customers add form
 * (`usePartyAdd`) with the type already chosen, so the name can be typed at
 * once. Saving (or using a matching record) selects it and closes.
 */
export function PartyCreateSheet({
  open,
  onOpenChange,
  origin,
  kind,
  existingParties,
  onSelected,
  initialName = "",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where the form was opened. */
  origin: PartyOrigin
  kind: PartyKind
  existingParties: readonly ExistingParty[]
  onSelected: (partyId: string) => void | Promise<void>
  /**
   * Prefills the name, e.g. from a combobox search. Read when the sheet
   * mounts, so callers remount it (by key) for each new prefill.
   */
  initialName?: string
}) {
  const add = usePartyAdd({
    kind,
    active: open,
    origin,
    initialName,
    existingParties,
    onCreated: async (partyId) => {
      await onSelected(partyId)
      onOpenChange(false)
    },
  })
  return (
    <RecordAddSheet
      {...add.sheet}
      icon={add.icon}
      open={open}
      onOpenChange={onOpenChange}
      onDiscard={add.reset}
      initialFocusRef={add.nameRef}
      motion="layered"
    >
      {add.body}
    </RecordAddSheet>
  )
}
