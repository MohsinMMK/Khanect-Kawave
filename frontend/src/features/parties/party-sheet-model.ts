import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import {
  Call02Icon,
  Mail01Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"

import type { RecordActionDefinition } from "@/components/record-sheet-parts"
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
function partyChangedMessage(kind: PartyRecordKind) {
  return `Someone else changed this ${kind}. Check and try again.`
}

/** Each record's save in flight, so the next one waits for it. */
const savesInFlight = new Map<string, Promise<void>>()

/** Milliseconds of a record's `updated_at`, or 0 when it has none. */
function editedTime(party: Party): number {
  const time = party.updated_at ? Date.parse(party.updated_at) : Number.NaN
  return Number.isFinite(time) ? time : 0
}

/**
 * The newest copy of the record this screen knows: the one passed in (the
 * register row or the shown profile) or the profile cache, which every
 * save updates at once. Saving from a stale copy would be refused as
 * someone else's change and would put back older values.
 */
function newestParty(queryClient: QueryClient, party: Party): Party {
  const cached = queryClient.getQueryData<Party>(keys.party(party.id))
  return cached && editedTime(cached) >= editedTime(party) ? cached : party
}

/**
 * Saves one changed field and keeps the record current. Saves of one
 * record run one after another, and each starts from the newest copy, so
 * quick edits of two fields both keep. The response's `updated_at` goes
 * into the cache at once, so the next field saved sends it back. When
 * someone else saved first (`409 version_conflict`), the record reloads
 * and the save fails with a plain message.
 */
export function savePartyField(
  queryClient: QueryClient,
  party: Party,
  edit: PartyFieldEdit,
  kind: PartyRecordKind = party.is_customer ? "customer" : "supplier"
): Promise<Party> {
  const before = savesInFlight.get(party.id) ?? Promise.resolve()
  const save = before.then(() =>
    saveFieldNow(queryClient, newestParty(queryClient, party), edit, kind)
  )
  const settled = save.then(
    () => undefined,
    () => undefined
  )
  savesInFlight.set(party.id, settled)
  void settled.then(() => {
    if (savesInFlight.get(party.id) === settled) savesInFlight.delete(party.id)
  })
  return save
}

async function saveFieldNow(
  queryClient: QueryClient,
  party: Party,
  edit: PartyFieldEdit,
  kind: PartyRecordKind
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
export const PARTY_CONTACT_ACTIONS: readonly RecordActionDefinition<PartyContactAction>[] =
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
