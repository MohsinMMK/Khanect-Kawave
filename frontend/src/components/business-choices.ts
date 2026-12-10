import { useQuery } from "@tanstack/react-query"

import { jobLabel, jobOf } from "@/lib/jobs"
import type { MessageKey, useT } from "@/lib/i18n/i18n"
import {
  fetchMyBusinesses,
  profileQueryKeys,
  type MyBusiness,
} from "@/lib/profile-api"

/** How far a shop has got for this person, in every list of their shops. */
export type ShopState = "open" | "setup" | "waiting" | "declined" | "paused"

export const SHOP_STATE_LABELS: Record<ShopState, MessageKey> = {
  open: "shell.shopStatus.open",
  setup: "shell.shopStatus.setup",
  waiting: "shell.shopStatus.waiting",
  declined: "shell.shopStatus.declined",
  paused: "shell.shopStatus.paused",
}

export function shopState(shop: MyBusiness): ShopState {
  if (shop.suspended) return "paused"
  // Older servers send no status.
  const status = shop.status ?? (shop.access_pending ? "waiting" : "open")
  // Only its owner sets a shop up; to everyone else it is not open yet.
  return status === "setup" && shop.role !== "admin" ? "waiting" : status
}

/** The person's role in a shop, marked when the shop is not open. */
export function shopRoleLabel(
  shop: MyBusiness,
  t: ReturnType<typeof useT>
): string {
  const role = t(jobLabel(jobOf(shop)))
  const state = shopState(shop)
  return state === "open"
    ? role
    : t("shell.shopRoleStatus", { role, status: t(SHOP_STATE_LABELS[state]) })
}

/** One of the person's shops' logo; 204 when the shop has none. */
export function businessLogoUrl(businessId: string) {
  return `/api/auth/businesses/${encodeURIComponent(businessId)}/logo`
}

/** The shops a managed sign-in belongs to, read once for every list of them. */
export function useBusinessChoices(
  enabled: boolean,
  { staleTime = 60_000 }: { staleTime?: number } = {}
) {
  return useQuery({
    queryKey: profileQueryKeys.businesses(),
    queryFn: ({ signal }) => fetchMyBusinesses(signal),
    enabled,
    staleTime,
    retry: false,
  })
}
