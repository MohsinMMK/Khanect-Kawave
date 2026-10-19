import { useQueryClient } from "@tanstack/react-query"

import { updateParty } from "@/lib/api"
import {
  partyProfile,
  partyProfileErrors,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { refreshPartyViews } from "@/lib/query-keys"
import type { Party, PartyEntityType } from "@/lib/types"

import { buildPartyFieldPatch, type PartyFieldEdit } from "./party-request"

/** Where this browser keeps the customer record's Drawer or Full page choice. */
export const CUSTOMER_LAYOUT_STORAGE_KEY = "kawave.customers.sheet-layout"

/** Where this browser keeps the supplier record's Drawer or Full page choice. */
export const SUPPLIER_LAYOUT_STORAGE_KEY = "kawave.suppliers.sheet-layout"

/**
 * Saves one changed field through the party update and refreshes the
 * customer or supplier everywhere it shows (profile, lists and registers).
 */
export function usePartyFieldSave(party: Party) {
  const queryClient = useQueryClient()
  return async (edit: PartyFieldEdit) => {
    await updateParty(party.id, buildPartyFieldPatch(party, edit))
    await refreshPartyViews(queryClient, party.id)
  }
}

/** Why a commercial profile value cannot be saved as typed, if it cannot. */
export function profileProblem(
  party: Party,
  field: keyof PartyCommercialProfile,
  value: string
) {
  return partyProfileErrors({ ...partyProfile(party), [field]: value })[field]
}

export const ENTITY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "person", label: "Person" },
  { value: "company", label: "Company" },
]

/** The Type field's saved value: blank while the party is not classified. */
export function entityTypeValue(type: PartyEntityType): string {
  return type === "unknown" ? "" : type
}

/** Payment terms as shop words. */
export function termsLabel(days: number): string {
  return days === 0 ? "Due immediately" : `${days} days`
}

/**
 * Typed payment terms: whole days up to ten years, `null` for blank (the
 * default applies), `undefined` when it cannot be saved.
 */
export function parseTermsDays(value: string): number | null | undefined {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) return undefined
  const days = Number(trimmed)
  return days <= 3650 ? days : undefined
}
