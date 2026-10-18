import type { Party } from "@/lib/types"

/** Directory lookup covers recorded identity, primary contact, and rich facts. No AR/AP merge. */
export function partySearchFields(party: Party): string[] {
  const values: Array<string | null | undefined> = [
    party.display_name,
    party.phone,
    party.email,
    party.legal_name,
    party.address,
    party.contact_name,
    party.contact_email,
    party.contact_role,
    party.contact_phone,
  ]
  const fields: string[] = []
  for (const value of values) {
    if (value == null) continue
    const normalized = value.toLocaleLowerCase()
    if (normalized.trim() !== "") fields.push(normalized)
  }
  return fields
}

/** Case/whitespace-normalized multi-token query. Empty query matches all. */
export function tokenizeSearch(query: string): string[] {
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token !== "")
}

/** Every token must appear in at least one searchable field. */
export function matchesPartySearch(
  party: Party,
  queryOrTokens: string | readonly string[]
): boolean {
  const tokens =
    typeof queryOrTokens === "string"
      ? tokenizeSearch(queryOrTokens)
      : queryOrTokens
  if (tokens.length === 0) return true
  const fields = partySearchFields(party)
  return tokens.every((token) => fields.some((field) => field.includes(token)))
}
