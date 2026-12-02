import { queryOptions, useQuery } from "@tanstack/react-query"

import { fetchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import {
  BUSINESS_PROFILES,
  type RetailCapabilities,
  type ShopSettings,
} from "@/lib/types"
import { isRecord } from "@/lib/utils"

/** Largest warranty length the server stores (a 32-bit day count). */
export const MAX_WARRANTY_DAYS = 2_147_483_647

function isRetailCapabilities(value: unknown): value is RetailCapabilities {
  return (
    isRecord(value) &&
    typeof value.device_identity === "boolean" &&
    typeof value.trade_ins === "boolean" &&
    typeof value.warranties === "boolean" &&
    typeof value.immediate_services === "boolean"
  )
}

/**
 * Fails closed on a malformed `GET /api/settings` answer, so no screen saves
 * or shows a half-loaded shop policy.
 */
export function requireSettings(value: ShopSettings): ShopSettings {
  const candidate: unknown = value
  if (
    !isRecord(candidate) ||
    typeof candidate.shop_name !== "string" ||
    typeof candidate.warranty_terms_text !== "string" ||
    !(
      candidate.warranty_duration_days === null ||
      (typeof candidate.warranty_duration_days === "number" &&
        Number.isInteger(candidate.warranty_duration_days) &&
        candidate.warranty_duration_days >= 0 &&
        candidate.warranty_duration_days <= MAX_WARRANTY_DAYS)
    ) ||
    typeof candidate.tax_configured !== "boolean" ||
    typeof candidate.tax_applied !== "boolean" ||
    typeof candidate.tax_status !== "string" ||
    typeof candidate.compliance_certified !== "boolean" ||
    typeof candidate.not_legal_guidance !== "boolean" ||
    typeof candidate.accessory_cost_method !== "string" ||
    typeof candidate.accessory_cost_policy_status !== "string" ||
    !(BUSINESS_PROFILES as readonly string[]).includes(
      String(candidate.business_profile)
    ) ||
    !isRetailCapabilities(candidate.capabilities)
  ) {
    throw new Error(
      "Some shop settings did not load. Reload and try again; nothing was changed."
    )
  }
  return value
}

/** True when a settings answer passes `requireSettings`. */
export function isShopSettings(value: ShopSettings): boolean {
  try {
    requireSettings(value)
    return true
  } catch {
    return false
  }
}

/**
 * The one way to read shop settings. Every reader of `keys.settings` uses
 * it, so the cache never holds an unchecked answer.
 */
export function settingsQueryOptions() {
  return queryOptions({
    queryKey: keys.settings,
    queryFn: async () => requireSettings(await fetchSettings()),
    staleTime: STALE.reference,
  })
}

/**
 * The shop's feature switches (Settings, Features). Until settings load, the
 * switches read as their defaults so a screen never hides a tab the shop
 * uses; delivery is off by default. The server refuses anything switched off.
 */
export function useShopCapabilities(): RetailCapabilities {
  const settings = useQuery(settingsQueryOptions())
  const capabilities = settings.data?.capabilities
  return {
    device_identity: capabilities?.device_identity !== false,
    trade_ins: capabilities?.trade_ins !== false,
    warranties: capabilities?.warranties !== false,
    immediate_services: capabilities?.immediate_services !== false,
    delivery: capabilities?.delivery === true,
    table_service: capabilities?.table_service === true,
  }
}

/**
 * True for a restaurant or café (owner decision D5): menu items need no
 * brand, the catalog opens on menu sections and Sell shows menu facts.
 * False until settings load.
 */
export function useIsRestaurant(): boolean {
  const settings = useQuery(settingsQueryOptions())
  return settings.data?.business_profile === "restaurant"
}
