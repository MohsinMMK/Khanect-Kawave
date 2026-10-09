import { describe, expect, it } from "vite-plus/test"

import { emptyPartyProfile } from "@/lib/party-profile"
import {
  buildCreatePartyPayload,
  buildUpdatePartyPayload,
  type PartyCreateInput,
} from "./party-request"

const PROFILE = {
  ...emptyPartyProfile,
  legal_name: "Corner Store LLC",
  address: "Souq Street 4",
  contact_name: "Buyer",
}

// Frozen captures of the pre-split inline constructions from
// PartyCreateSheet.onSubmit. A second copy of the builder logic would stay
// green if both copies drifted; these strings fail on any byte change.
const CREATE_BASE =
  '{"display_name":"Corner Store","entity_type":"company","is_customer":true,"is_supplier":true,"phone":"5551234","email":"shop@example.com","notes":"Prefers morning delivery","source_context":"directory","legal_name":"Corner Store LLC","address":"Souq Street 4","contact_name":"Buyer","customer_group_id":"group-1","customer_payment_terms_days":30,"supplier_payment_terms_days":14}'

const UPDATE_BASE =
  '{"display_name":"Corner Store","is_customer":true,"is_supplier":false,"notes":"Keep as is","phone":"5551234","email":"","address":"New address 9","customer_group_id":null,"customer_payment_terms_days":null,"supplier_payment_terms_days":null}'

describe("party request builders", () => {
  it("builds a create body byte-identical to the captured base", () => {
    const input: PartyCreateInput = {
      displayName: "  Corner Store  ",
      entityType: "company",
      isCustomer: true,
      isSupplier: true,
      phone: " 5551234 ",
      email: " shop@example.com ",
      notes: " Prefers morning delivery ",
      profile: PROFILE,
      books: true,
      customerGroupId: "group-1",
      customerTermsDays: 30,
      supplierTermsDays: 14,
    }
    expect(JSON.stringify(buildCreatePartyPayload(input))).toBe(CREATE_BASE)
  })

  it("builds an update body byte-identical to the captured base", () => {
    const profile = { ...PROFILE, address: "New address 9" }
    const input = {
      displayName: "Corner Store",
      entityType: "company" as const,
      isCustomer: true,
      isSupplier: false,
      phone: "5551234",
      email: "",
      notes: "Keep as is",
      profile,
      books: true,
      customerGroupId: "",
      customerTermsDays: null,
      supplierTermsDays: null,
      baselineEntityType: "company" as const,
      baselineProfile: PROFILE,
    }
    expect(JSON.stringify(buildUpdatePartyPayload(input))).toBe(UPDATE_BASE)
  })
})
