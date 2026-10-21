import { useQuery } from "@tanstack/react-query"
import { apiRequest } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"

export type BusinessChoice = {
  business_id: string
  display_name: string | null
  role: "admin" | "accountant" | "cashier"
  /** The shop is waiting for the product owner's approval. */
  access_pending?: boolean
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
