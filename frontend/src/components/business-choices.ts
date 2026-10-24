import { useQuery } from "@tanstack/react-query"
import { apiRequest } from "@/lib/http"
import type { MessageKey } from "@/lib/i18n/i18n"
import { businessQueryKey } from "@/lib/session-runtime"

export type BusinessChoice = {
  business_id: string
  display_name: string | null
  role: "admin" | "accountant" | "cashier"
  /** The shop is waiting for the product owner's approval. */
  access_pending?: boolean
  /** Paused by Khanect: opening it answers `shop_suspended`. */
  suspended?: boolean
}

/** A shop membership's role, named as the shell names a role. */
export const MEMBERSHIP_ROLE_LABELS: Record<
  BusinessChoice["role"],
  MessageKey
> = {
  admin: "shell.role.owner",
  accountant: "shell.role.accountant",
  cashier: "shell.role.cashier",
}

/** One of the person's shops' logo; 204 when the shop has none. */
export function businessLogoUrl(businessId: string) {
  return `/api/auth/businesses/${encodeURIComponent(businessId)}/logo`
}

/** The shops a managed sign-in can open, for the sidebar's shop menu. */
export function useBusinessChoices(enabled: boolean) {
  return useQuery({
    queryKey: businessQueryKey(["auth", "businesses"]),
    queryFn: ({ signal }) =>
      apiRequest<{ businesses: BusinessChoice[] }>(
        "GET",
        "/api/auth/businesses",
        { signal }
      ),
    enabled,
    staleTime: 60_000,
    retry: false,
  })
}
