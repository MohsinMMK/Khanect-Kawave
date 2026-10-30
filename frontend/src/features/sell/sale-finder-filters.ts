/**
 * Search and filter helpers shared by the New sale finders (Find a device,
 * Find an accessory). Each finder owns its own state and rows.
 */
import { staffLabel } from "@/lib/staff-labels"

/** Items a finder's list holds at once; a narrower search finds the rest. */
export const LIST_LIMIT = 50

/**
 * The Type choice for items with no catalog category, so stock that came in
 * without one can still be found. Categories are names, never this value.
 */
export const NO_TYPE = "__no_type__"

type FinderOption = { value: string; label: string }

export function distinctOptions(values: readonly string[]): FinderOption[] {
  return [...new Set(values.filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: staffLabel(value) }))
}

/** Catalog categories in stock, then "No type" when some items have none. */
export function typeOptions(
  types: readonly (string | null | undefined)[]
): FinderOption[] {
  const options = distinctOptions(types.map((type) => type ?? ""))
  return types.some((type) => !type)
    ? [...options, { value: NO_TYPE, label: "No type" }]
    : options
}

export function typeMatches(
  type: string | null | undefined,
  filter: string
): boolean {
  if (!filter) return true
  return filter === NO_TYPE ? !type : type === filter
}

/** Lower-case words of a search; every word must appear in an item. */
export function searchTokens(query: string): string[] {
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
}

export function matchesTokens(
  tokens: readonly string[],
  fields: readonly (string | null | undefined)[]
): boolean {
  const haystack = fields.filter(Boolean).join(" ").toLocaleLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/** The finder's status line under its search once its items have loaded. */
export function finderSummary({
  total,
  narrowed,
  results,
  shown,
  noun,
  where = "",
}: {
  total: number
  narrowed: boolean
  results: number
  shown: number
  noun: [singular: string, plural: string]
  /** " in stock" when the items are counted stock. */
  where?: string
}): string {
  if (!results) return `No ${noun[0]}${where} matches.`
  if (results > shown)
    return `Showing ${shown} of ${results}. Search or choose a type or brand to see the rest.`
  if (!narrowed)
    return `${total} ${total === 1 ? noun[0] : noun[1]}${where}. Search, or open the list to choose.`
  return `${results} ${results === 1 ? "match" : "matches"}. Open the list to choose.`
}
