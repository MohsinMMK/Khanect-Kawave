import { describe, expect, it } from "vite-plus/test"

import { emptyPartyProfile } from "@/lib/party-profile"
import {
  buildCreatePartyPayload,
  buildPartyFieldPatch,
  type PartyCreateInput,
} from "./party-request"

const PROFILE = {
  ...emptyPartyProfile,
  legal_name: "Corner Store LLC",
  address: "Souq Street 4",
  contact_name: "Buyer",
}

// A frozen capture of the pre-split inline construction from
// PartyCreateSheet.onSubmit, with notes sent as typed (stored verbatim). A
// second copy of the builder logic would stay green if both copies drifted;
// this string fails on any byte change.
const CREATE_BASE =
  '{"display_name":"Corner Store","entity_type":"company","is_customer":true,"is_supplier":true,"phone":"5551234","email":"shop@example.com","notes":" Prefers morning delivery\\n","source_context":"directory","legal_name":"Corner Store LLC","address":"Souq Street 4","contact_name":"Buyer","customer_group_id":"group-1","customer_payment_terms_days":30,"supplier_payment_terms_days":14}'

describe("party request builders", () => {
  it("builds the create body byte-identical to the captured base", () => {
    const input: PartyCreateInput = {
      displayName: "  Corner Store  ",
      entityType: "company",
      isCustomer: true,
      isSupplier: true,
      phone: " 5551234 ",
      email: " shop@example.com ",
      notes: " Prefers morning delivery\n",
      profile: PROFILE,
      books: true,
      customerGroupId: "group-1",
      customerTermsDays: 30,
      supplierTermsDays: 14,
    }
    expect(JSON.stringify(buildCreatePartyPayload(input))).toBe(CREATE_BASE)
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
    // Notes are stored as typed: spaces and line breaks stay.
    expect(
      buildPartyFieldPatch(party, {
        field: "notes",
        value: "  Gate code 12\n  Ring twice ",
      })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
      is_supplier: false,
      notes: "  Gate code 12\n  Ring twice ",
    })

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
      buildPartyFieldPatch(party, { field: "is_supplier", value: true })
    ).toEqual({
      display_name: "Corner Store",
      is_customer: true,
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

  it("echoes the loaded version exactly, microseconds and offset included", () => {
    const version = "2026-10-20T10:00:00.123456+00:00"
    expect(
      buildPartyFieldPatch(
        { ...party, updated_at: version },
        { field: "phone", value: "5551234" }
      )
    ).toMatchObject({ expected_updated_at: version })
    expect(
      buildPartyFieldPatch(party, { field: "phone", value: "5551234" })
    ).not.toHaveProperty("expected_updated_at")
  })
})
