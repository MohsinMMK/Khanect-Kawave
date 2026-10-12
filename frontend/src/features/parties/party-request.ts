import {
  partyProfilePatch,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import type { PartyEntityType } from "@/lib/types"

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
