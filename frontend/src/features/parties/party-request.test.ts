import { describe, expect, it } from "vite-plus/test"

import { emptyPartyProfile } from "@/lib/party-profile"
import {
  buildCreatePartyPayload,
  buildPartyFieldPatch,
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
  it("builds create and update bodies byte-identical to the captured base", () => {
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

    const profile = { ...PROFILE, address: "New address 9" }
    const updateInput = {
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
    expect(JSON.stringify(buildUpdatePartyPayload(updateInput))).toBe(
      UPDATE_BASE
    )
  })
})

describe("party field patch", () => {
  const party = {
    display_name: "Corner Store",
    is_customer: true,
    is_supplier: false,
    entity_type: "company" as const,
    legal_name: "Corner Store LLC",
    address: null,
    map_url: null,
    contact_name: "Buyer",
    contact_role: null,
    contact_phone: null,
    contact_email: null,
  }

  it("sends the saved name and roles with only the edited field and clears a fact with null while skipping an unchanged type", () => {
    expect(
      buildPartyFieldPatch(party, { field: "phone", value: " 5551234 " })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
      is_supplier: false,
      phone: "5551234",
    })
    expect(
      buildPartyFieldPatch(party, { field: "display_name", value: " Store " })
    ).toEqual({ display_name: "Store", is_customer: true, is_supplier: false })

    expect(
      buildPartyFieldPatch(party, { field: "contact_name", value: "  " })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
      is_supplier: false,
      contact_name: null,
    })
    expect(
      buildPartyFieldPatch(party, { field: "map_url", value: "maps.app/x" })
    ).toMatchObject({ map_url: "https://maps.app/x" })
    expect(
      buildPartyFieldPatch(party, { field: "entity_type", value: "company" })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
      is_supplier: false,
    })
    expect(
      buildPartyFieldPatch(party, { field: "customer_group_id", value: "" })
    ).toMatchObject({ customer_group_id: null })
  })

  it("changes a supplier's terms or customer role on its own and replaces an extra mobile or email list without blanks", () => {
    const supplier = { ...party, is_supplier: true }
    expect(
      buildPartyFieldPatch(supplier, {
        field: "supplier_payment_terms_days",
        value: 14,
      })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
      is_supplier: true,
      supplier_payment_terms_days: 14,
    })
    expect(
      buildPartyFieldPatch(supplier, { field: "is_customer", value: false })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: false,
      is_supplier: true,
    })

    expect(
      buildPartyFieldPatch(party, {
        field: "contact_extra_phones",
        value: [" +974 5555 1234 ", "  ", "+91 98765 43210"],
      })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
      is_supplier: false,
      contact_extra_phones: ["+974 5555 1234", "+91 98765 43210"],
    })
    expect(
      buildPartyFieldPatch(party, { field: "extra_emails", value: [""] })
    ).toMatchObject({ extra_emails: [] })
  })
})
