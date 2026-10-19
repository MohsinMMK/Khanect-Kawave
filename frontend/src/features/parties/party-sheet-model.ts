import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import {
  Call02Icon,
  Mail01Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"

import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { updateParty } from "@/lib/api"
import {
  partyProfile,
  partyProfileErrors,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { ApiRequestError } from "@/lib/http"
import { keys, refreshPartyViews } from "@/lib/query-keys"
import type { Party, PartyEntityType } from "@/lib/types"

import { buildPartyFieldPatch, type PartyFieldEdit } from "./party-request"

/** Which register a customer or supplier record was opened from. */
export type PartyRecordKind = "customer" | "supplier"

/** Shown when someone else saved the record after this screen loaded it. */
export function partyChangedMessage(kind: PartyRecordKind) {
  return `Someone else changed this ${kind}. Check and try again.`
}

/**
 * Saves one changed field and keeps the record current. The response's
 * `updated_at` goes into the cache at once, so the next field saved sends
 * it back. When someone else saved first (`409 version_conflict`), the
 * record reloads and the save fails with a plain message.
 */
export async function savePartyField(
  queryClient: QueryClient,
  party: Party,
  edit: PartyFieldEdit,
  kind: PartyRecordKind = party.is_customer ? "customer" : "supplier"
): Promise<Party> {
  let saved: Party
  try {
    saved = await updateParty(party.id, buildPartyFieldPatch(party, edit))
  } catch (error) {
    if (
      error instanceof ApiRequestError &&
      error.status === 409 &&
      error.code === "version_conflict"
    ) {
      await refreshPartyViews(queryClient, party.id)
      throw new Error(partyChangedMessage(kind), { cause: error })
    }
    throw error
  }
  queryClient.setQueryData(keys.party(party.id), saved)
  await refreshPartyViews(queryClient, party.id)
  return saved
}

/** The header actions every customer and supplier has: reaching them. */
export type PartyContactAction = "call" | "whatsapp" | "email"

/** The contact chips, in chip and + Action picker order. */
export const PARTY_CONTACT_ACTIONS: readonly RegisterViewDefinition<PartyContactAction>[] =
  [
    {
      value: "call",
      label: "Call",
      description: "Phone their mobile",
      icon: Call02Icon,
    },
    {
      value: "whatsapp",
      label: "WhatsApp",
      description: "Message them on WhatsApp",
      icon: WhatsappIcon,
    },
    {
      value: "email",
      label: "Email",
      description: "Write from your mail app or Gmail",
      icon: Mail01Icon,
    },
  ]

export function isPartyContactAction(
  action: string
): action is PartyContactAction {
  return action === "call" || action === "whatsapp" || action === "email"
}

/** Where this browser keeps the customer record's Drawer or Full page choice. */
export const CUSTOMER_LAYOUT_STORAGE_KEY = "kawave.customers.sheet-layout"

/** Where this browser keeps the supplier record's Drawer or Full page choice. */
export const SUPPLIER_LAYOUT_STORAGE_KEY = "kawave.suppliers.sheet-layout"

/**
 * Saves one changed field through the party update and refreshes the
 * customer or supplier everywhere it shows (profile, lists and registers).
 */
export function usePartyFieldSave(
  party: Party,
  kind: PartyRecordKind = party.is_customer ? "customer" : "supplier"
) {
  const queryClient = useQueryClient()
  return async (edit: PartyFieldEdit) => {
    await savePartyField(queryClient, party, edit, kind)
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

/**
 * The Type as shop words, the same on the record and in the registers:
 * an older party saved without one reads “Not classified”.
 */
export function entityTypeLabel(type: PartyEntityType): string {
  if (type === "company") return "Company"
  return type === "person" ? "Person" : "Not classified"
}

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
