/**
 * URL search contract for the Warranties page (`/warranties`). Defaults
 * (Claim notes, no search, nothing open) stay out of the URL. Each
 * register's status filters are its saved views now; an older link's
 * `status` is still read once and opens the matching view.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

import {
  CLAIM_STATUSES,
  WARRANTY_SNAPSHOT_STATUSES,
  type WarrantyTab,
} from "./warranty-shared-model"

/** Registers that appear in the URL; Claim notes is the default and is left out. */
const WARRANTY_URL_TABS = ["devices", "policies"] as const
type WarrantyUrlTab = (typeof WARRANTY_URL_TABS)[number]

const POLICY_STATUSES: { value: string; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
]

export type WarrantySearch = {
  tab?: WarrantyUrlTab
  q?: string
  /**
   * An older link's status filter: opens the register's view for that
   * status once, then leaves the URL.
   */
  status?: string
  /** Shows this claim note in the side peek or its full page. */
  claim?: string
  /** Shows this device warranty in the side peek or its full page. */
  warranty?: string
  /** Shows these warranty terms in the side peek. */
  term?: string
}

/** The status choices of a register, in filter order. */
function warrantyStatusOptions(
  tab: WarrantyTab
): readonly { value: string; label: string }[] {
  if (tab === "devices") return WARRANTY_SNAPSHOT_STATUSES
  if (tab === "policies") return POLICY_STATUSES
  return CLAIM_STATUSES
}

export function warrantyTab(search: WarrantySearch): WarrantyTab {
  return search.tab ?? "claims"
}

export function validateWarrantySearch(
  search: Record<string, unknown>
): WarrantySearch {
  // Older links also asked for `tab=claims`; Claim notes is the default.
  const tab = optionalSearchChoice(search.tab, WARRANTY_URL_TABS)
  return {
    tab,
    q: optionalSearchText(search.q),
    status: optionalSearchChoice(
      search.status,
      warrantyStatusOptions(tab ?? "claims").map((option) => option.value)
    ),
    claim: optionalSearchText(search.claim),
    warranty: optionalSearchText(search.warranty),
    term: optionalSearchText(search.term),
  }
}
