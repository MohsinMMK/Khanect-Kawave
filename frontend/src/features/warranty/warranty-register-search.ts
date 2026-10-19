/**
 * URL search contract for the Warranties page (`/warranties`). Defaults
 * (Claim notes, no search, every status, nothing open) stay out of the URL.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

import {
  CLAIM_STATUSES,
  WARRANTY_SNAPSHOT_STATUSES,
  type WarrantyTab,
} from "./warranty-shared-model"

/** Views that appear in the URL; Claim notes is the default and is left out. */
export const WARRANTY_URL_TABS = ["devices", "policies"] as const
export type WarrantyUrlTab = (typeof WARRANTY_URL_TABS)[number]

export const POLICY_STATUSES: { value: string; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
]

export type WarrantySearch = {
  tab?: WarrantyUrlTab
  q?: string
  /** A status of the open view; each view has its own list. */
  status?: string
  /** Shows this claim note in the record sheet. */
  claim?: string
  /** Shows this device warranty in the record sheet. */
  warranty?: string
}

/** The status choices of a view, in filter order. */
export function warrantyStatusOptions(
  tab: WarrantyTab
): readonly { value: string; label: string }[] {
  if (tab === "devices") return WARRANTY_SNAPSHOT_STATUSES
  if (tab === "policies") return POLICY_STATUSES
  return CLAIM_STATUSES
}

export function warrantyTab(search: WarrantySearch): WarrantyTab {
  return search.tab ?? "claims"
}

/**
 * The search text. A hand-typed `?q=` of digits (an IMEI) reaches the page as
 * a number, so it reads back as text.
 */
function searchQuery(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : optionalSearchText(value)
}

export function validateWarrantySearch(
  search: Record<string, unknown>
): WarrantySearch {
  const tab = optionalSearchChoice(search.tab, WARRANTY_URL_TABS)
  return {
    tab,
    q: searchQuery(search.q),
    status: optionalSearchChoice(
      search.status,
      warrantyStatusOptions(tab ?? "claims").map((option) => option.value)
    ),
    claim: optionalSearchText(search.claim),
    warranty: optionalSearchText(search.warranty),
  }
}
