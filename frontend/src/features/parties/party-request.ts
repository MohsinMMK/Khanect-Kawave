import {
  partyEntityType,
  partyProfile,
  partyProfilePatch,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import type { Party, PartyEntityType } from "@/lib/types"

export type PartyCreateInput = {
  displayName: string
  entityType: PartyEntityType
  isCustomer: boolean
  isSupplier: boolean
  phone: string
  email: string
  notes: string
  profile: PartyCommercialProfile
  books: boolean
  customerGroupId: string
  customerTermsDays: number | null
  supplierTermsDays: number | null
  /** Where the record was added; the Customers and Suppliers pages by default. */
  sourceContext?: "sale" | "purchase" | "trade_in"
}

/**
 * Builds the party create body. The shape is the posting contract: keep it
 * byte-identical for the same inputs (see party-request.test.ts).
 */
export function buildCreatePartyPayload(input: PartyCreateInput) {
  return {
    display_name: input.displayName.trim(),
    entity_type: input.entityType,
    is_customer: input.isCustomer,
    is_supplier: input.isSupplier,
    phone: input.phone.trim(),
    email: input.email.trim(),
    notes: input.notes.trim(),
    source_context: input.sourceContext ?? ("directory" as const),
    ...partyProfilePatch(input.profile),
    ...(input.books
      ? {
          customer_group_id:
            input.isCustomer && input.customerGroupId
              ? input.customerGroupId
              : null,
          customer_payment_terms_days: input.isCustomer
            ? input.customerTermsDays
            : null,
          supplier_payment_terms_days: input.isSupplier
            ? input.supplierTermsDays
            : null,
        }
      : {}),
  }
}

export type PartyUpdateInput = PartyCreateInput & {
  baselineEntityType: PartyEntityType
  baselineProfile: PartyCommercialProfile
}

/** Builds the party update body; same byte-identical contract as create. */
export function buildUpdatePartyPayload(input: PartyUpdateInput) {
  return {
    display_name: input.displayName.trim(),
    ...(input.entityType !== input.baselineEntityType
      ? { entity_type: input.entityType }
      : {}),
    is_customer: input.isCustomer,
    is_supplier: input.isSupplier,
    notes: input.notes,
    phone: input.phone.trim(),
    email: input.email.trim(),
    ...partyProfilePatch(input.profile, input.baselineProfile),
    ...(input.books
      ? {
          customer_group_id:
            input.isCustomer && input.customerGroupId
              ? input.customerGroupId
              : null,
          customer_payment_terms_days: input.isCustomer
            ? input.customerTermsDays
            : null,
          supplier_payment_terms_days: input.isSupplier
            ? input.supplierTermsDays
            : null,
        }
      : {}),
  }
}

/** The lists of more mobiles and emails beside the main ones. */
export type PartyExtraContactField =
  | "extra_phones"
  | "extra_emails"
  | "contact_extra_phones"
  | "contact_extra_emails"

/** One field changed in place on the customer or supplier sheet. */
export type PartyFieldEdit =
  | { field: "display_name" | "phone" | "email" | "notes"; value: string }
  | { field: keyof PartyCommercialProfile; value: string }
  | { field: "entity_type"; value: PartyEntityType }
  | { field: "customer_group_id"; value: string }
  | {
      field: "customer_payment_terms_days" | "supplier_payment_terms_days"
      value: number | null
    }
  /** Whether a supplier also buys from the shop. */
  | { field: "is_customer"; value: boolean }
  /** The whole list as it should be saved; blanks are dropped. */
  | { field: PartyExtraContactField; value: readonly string[] }

/**
 * Builds a party update that changes one field. The name and roles are
 * required by the update and are sent as saved; every other field is left
 * out, so the server keeps it as it is.
 */
export function buildPartyFieldPatch(
  party: Pick<
    Party,
    | "display_name"
    | "is_customer"
    | "is_supplier"
    | "entity_type"
    | keyof PartyCommercialProfile
  >,
  edit: PartyFieldEdit
) {
  const base = {
    display_name: party.display_name,
    is_customer: party.is_customer,
    is_supplier: party.is_supplier,
  }
  switch (edit.field) {
    case "display_name":
      return { ...base, display_name: edit.value.trim() }
    case "phone":
    case "email":
    case "notes":
      return { ...base, [edit.field]: edit.value.trim() }
    case "entity_type":
      return edit.value === partyEntityType(party)
        ? base
        : { ...base, entity_type: edit.value }
    case "customer_group_id":
      return { ...base, customer_group_id: edit.value || null }
    case "customer_payment_terms_days":
    case "supplier_payment_terms_days":
      return { ...base, [edit.field]: edit.value }
    case "is_customer":
      return { ...base, is_customer: edit.value }
    case "extra_phones":
    case "extra_emails":
    case "contact_extra_phones":
    case "contact_extra_emails":
      return {
        ...base,
        [edit.field]: edit.value
          .map((value) => value.trim())
          .filter((value) => value !== ""),
      }
    default: {
      const saved = partyProfile(party)
      return {
        ...base,
        ...partyProfilePatch({ ...saved, [edit.field]: edit.value }, saved),
      }
    }
  }
}
