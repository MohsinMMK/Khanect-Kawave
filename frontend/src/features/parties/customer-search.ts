import type { Party } from "@/lib/types"

/** Party facts a customer picker needs; satisfied by `Party` and `SellCustomer`. */
export type CustomerChoice = Pick<
  Party,
  "id" | "display_name" | "is_customer" | "is_active"
> &
  Partial<Pick<Party, "phone" | "email" | "has_overdue_receivables">>

/** Only active customers may be chosen for new documents. */
export function isSelectableCustomer(party: CustomerChoice): boolean {
  return party.is_customer && party.is_active
}

/**
 * Every whitespace-separated token must match the name, phone (digits only)
 * or email, case-insensitively.
 */
export function customerMatches(party: CustomerChoice, query: string): boolean {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const name = party.display_name.toLocaleLowerCase()
  const email = party.email?.toLocaleLowerCase() ?? ""
  const phone = party.phone?.replace(/\D/g, "") ?? ""
  return tokens.every((token) => {
    const digits = token.replace(/\D/g, "")
    const phoneToken = /^[\d+()-]+$/.test(token) && digits.length > 0
    return (
      name.includes(token) ||
      email.includes(token) ||
      (phoneToken && phone.includes(digits))
    )
  })
}

/**
 * Label for the selected customer. An inactive or no longer listed customer
 * stays visible with an explicit state instead of disappearing.
 */
export function selectedCustomerLabel(
  partyId: string,
  parties: readonly CustomerChoice[]
): string {
  const party = parties.find((item) => item.id === partyId)
  if (!party) return "Unavailable customer"
  if (!isSelectableCustomer(party))
    return `${party.display_name} · ${party.is_active ? "Not a customer" : "Inactive"}`
  return party.display_name
}
