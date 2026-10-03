import { describe, expect, it } from "vite-plus/test"
import {
  emptyPartyProfile,
  partyProfile,
  partyEntityType,
  partyProfileErrors,
  partyProfilePatch,
} from "./party-profile"
describe("S2 optional commercial profile", () => {
  it("omits untouched legacy values and clears only explicitly changed saved facts", () => {
    const saved = {
      ...emptyPartyProfile,
      legal_name: "Recorded WLL",
      address: "Original address",
      contact_name: "Original contact",
    }
    expect(partyProfilePatch({ ...saved })).toEqual({
      legal_name: saved.legal_name,
      address: saved.address,
      contact_name: saved.contact_name,
    })
    expect(partyProfilePatch({ ...saved }, saved)).toEqual({})
    expect(partyProfilePatch({ ...saved, address: "  " }, saved)).toEqual({
      address: null,
    })
    expect(
      partyProfilePatch({ ...saved, legal_name: "  Updated WLL  " }, saved)
    ).toEqual({ legal_name: "Updated WLL" })
    expect(partyProfilePatch(partyProfile({}))).toEqual({})
  })
  it("applies Unicode scalar limits rather than UTF16 input length", () => {
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        legal_name: "😀".repeat(200),
        contact_name: "😀".repeat(200),
        address: "😀".repeat(2000),
      })
    ).toEqual({})
    expect(
      partyProfileErrors({ ...emptyPartyProfile, legal_name: "😀".repeat(201) })
    ).toHaveProperty("legal_name")
    expect(
      partyProfileErrors({ ...emptyPartyProfile, address: "a".repeat(2001) })
    ).toHaveProperty("address")
  })
  it("allows optional blanks and multiline addresses while refusing interior controls", () => {
    expect(partyProfileErrors(emptyPartyProfile)).toEqual({})
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        address: "Building 10\r\nDoha",
      })
    ).toEqual({})
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        legal_name: "Company\u0000Name",
        contact_name: "Contact\tName",
        address: "Street\u0001Doha",
      })
    ).toEqual({
      legal_name: expect.any(String),
      contact_name: expect.any(String),
      address: expect.any(String),
    })
  })
})

describe("party entity classification", () => {
  it("preserves unknown legacy responses without guessing", () => {
    expect(partyEntityType({})).toBe("unknown")
    expect(partyEntityType({ entity_type: "unknown" })).toBe("unknown")
    expect(partyEntityType({ entity_type: "company" })).toBe("company")
    expect(partyEntityType({ entity_type: "person" })).toBe("person")
  })
})

describe("optional human contact facts", () => {
  it("preserves omitted contact facts, trims explicit edits and clears only selected fields", () => {
    const saved = partyProfile({
      contact_email: "contact@example.invalid",
      contact_role: "Purchasing manager",
    })
    expect(partyProfilePatch(saved, saved)).toEqual({})
    expect(
      partyProfilePatch(
        { ...saved, contact_email: "  next@example.invalid  " },
        saved
      )
    ).toEqual({ contact_email: "next@example.invalid" })
    expect(partyProfilePatch({ ...saved, contact_role: " " }, saved)).toEqual({
      contact_role: null,
    })
    expect(partyProfile({ contact_email: null, contact_role: null })).toEqual(
      emptyPartyProfile
    )
  })
  it("validates contact email in UTF-8 bytes and job title in Unicode scalars", () => {
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        contact_email: "  contact@example.invalid  ",
        contact_role: "😀".repeat(200),
      })
    ).toEqual({})
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        contact_email: "é".repeat(120) + "@example.invalid",
      })
    ).toHaveProperty("contact_email")
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        contact_role: "😀".repeat(201),
      })
    ).toHaveProperty("contact_role")
    expect(
      partyProfileErrors({
        ...emptyPartyProfile,
        contact_role: "Buyer\tManager",
      })
    ).toHaveProperty("contact_role")
    expect(
      partyProfileErrors({ ...emptyPartyProfile, contact_role: "owner" })
    ).toEqual({})
    for (const contact_email of [
      "missing-at.invalid",
      "@example.invalid",
      "contact@",
      "contact@example",
      "con tact@example.invalid",
      "contact\u0085@example.invalid",
    ]) {
      expect(
        partyProfileErrors({ ...emptyPartyProfile, contact_email })
      ).toHaveProperty("contact_email")
    }
  })
})
