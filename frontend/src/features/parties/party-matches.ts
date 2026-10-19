import type { Party } from "@/lib/types"

/** Who is being added: a buyer, a seller, or a trade-in person who is both. */
export type PartyKind = "customer" | "supplier" | "both"
export type ExistingParty = Pick<
  Party,
  "id" | "display_name" | "is_customer" | "is_active"
> &
  Partial<Pick<Party, "is_supplier" | "phone" | "email">>

/** Whether an existing record already has the role being added. */
export function hasKind(party: ExistingParty, kind: PartyKind): boolean {
  const supplier = party.is_supplier === true
  if (kind === "both") return party.is_customer && supplier
  return kind === "customer" ? party.is_customer : supplier
}

/**
 * Existing records sharing the typed name, phone digits or email, so a
 * second profile is never created by accident.
 */
export function findPossibleMatches(
  existingParties: readonly ExistingParty[],
  typed: { name: string; phone: string; email: string }
): ExistingParty[] {
  const normalizedName = typed.name.trim().toLocaleLowerCase()
  const normalizedEmail = typed.email.trim().toLocaleLowerCase()
  const phoneDigits = typed.phone.replace(/\D/g, "")
  return existingParties.filter(
    (party) =>
      (normalizedName !== "" &&
        party.display_name.trim().toLocaleLowerCase() === normalizedName) ||
      (normalizedEmail !== "" &&
        party.email?.trim().toLocaleLowerCase() === normalizedEmail) ||
      (phoneDigits !== "" && party.phone?.replace(/\D/g, "") === phoneDigits)
  )
}
