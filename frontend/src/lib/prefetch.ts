import type { QueryClient } from "@tanstack/react-query"

import {
  fetchAccounts,
  fetchCashSessions,
  fetchDevice,
  fetchDocument,
  fetchInventoryLocations,
  fetchOpenPeriods,
  fetchParties,
  fetchParty,
  fetchPeriods,
  fetchPosBootstrap,
  fetchPosQuickKeys,
  fetchSellBootstrap,
  fetchProducts,
  fetchServices,
  fetchVariants,
  fetchWarrantyPolicies,
} from "@/lib/api"
import { keys, sellChangesSoFar } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import { isShopSettings, settingsQueryOptions } from "@/lib/settings-query"
import type { PosBootstrap } from "@/lib/types"

function hydratePosBootstrap(queryClient: QueryClient, boot: PosBootstrap) {
  // A malformed settings answer is left out, so screens fetch and fail closed.
  if (isShopSettings(boot.settings)) {
    queryClient.setQueryData(keys.settings, boot.settings)
  }
  queryClient.setQueryData(keys.openPeriods, boot.open_periods)
  queryClient.setQueryData(keys.parties, boot.parties)
  queryClient.setQueryData(keys.variants, boot.variants)
  queryClient.setQueryData(keys.services, boot.services)
  queryClient.setQueryData(keys.cash, boot.cash_sessions)
  queryClient.setQueryData(keys.warranties, boot.warranty_policies)
  queryClient.setQueryData(keys.products, boot.products)
}

function isFresh(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const state = queryClient.getQueryState(queryKey)
  if (!state || state.status !== "success" || state.isInvalidated) {
    return false
  }
  return Date.now() - state.dataUpdatedAt < STALE.reference
}

const POS_KEYS = [
  keys.settings,
  keys.openPeriods,
  keys.parties,
  keys.variants,
  keys.services,
  keys.cash,
  keys.warranties,
  keys.products,
] as const

async function prefetchPosPieces(queryClient: QueryClient) {
  await Promise.all([
    queryClient.ensureQueryData(settingsQueryOptions()),
    queryClient.ensureQueryData({
      queryKey: keys.openPeriods,
      queryFn: fetchOpenPeriods,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.parties,
      queryFn: fetchParties,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.variants,
      queryFn: () => fetchVariants(),
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.services,
      queryFn: fetchServices,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.cash,
      queryFn: fetchCashSessions,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.warranties,
      queryFn: fetchWarrantyPolicies,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.products,
      queryFn: fetchProducts,
      staleTime: STALE.reference,
    }),
  ])
}

// One warm-up at a time per client: Home's Sell group and the sale's own
// warm-up can both ask while the first read is still on its way.
const sellWarming = new WeakMap<QueryClient, Promise<void>>()

export function prefetchSell(queryClient: QueryClient): Promise<void> {
  const running = sellWarming.get(queryClient)
  if (running) return running
  const warming = warmSell(queryClient).finally(() => {
    sellWarming.delete(queryClient)
  })
  sellWarming.set(queryClient, warming)
  return warming
}

async function warmSell(queryClient: QueryClient) {
  // Read beside the till's lists so Sell opens on Keys without a jump; a
  // failure only leaves the Keys tab out.
  const quickKeys = queryClient.prefetchQuery({
    queryKey: keys.posQuickKeys,
    queryFn: fetchPosQuickKeys,
    staleTime: STALE.reference,
  })
  const lists = [
    keys.sellCustomers,
    keys.sellVariants,
    keys.sellServices,
    keys.openPeriods,
    keys.sellCash,
  ]
  if (lists.every((key) => isFresh(queryClient, key))) return quickKeys
  const before = sellChangesSoFar()
  try {
    const boot = await fetchSellBootstrap()
    queryClient.setQueryData(keys.sellCustomers, boot.customers)
    queryClient.setQueryData(keys.sellVariants, boot.variants)
    queryClient.setQueryData(keys.sellServices, boot.services)
    queryClient.setQueryData(keys.openPeriods, boot.open_periods)
    queryClient.setQueryData(keys.sellCash, boot.cash_sessions)
    // Something changed meanwhile: this answer may not have it yet.
    if (sellChangesSoFar() !== before)
      for (const queryKey of [
        keys.sellCustomers,
        keys.sellVariants,
        keys.sellCash,
      ])
        void queryClient.invalidateQueries({ queryKey })
  } catch {
    // The sell screen falls back to the existing list endpoints. A sale that
    // is already open reads the marked ones there now, and shows any error.
    for (const queryKey of lists)
      void queryClient.refetchQueries({
        queryKey,
        type: "active",
        predicate: (query) => query.state.isInvalidated,
      })
  }
  await quickKeys
}

export async function prefetchPosWorkspace(queryClient: QueryClient) {
  const missing = POS_KEYS.filter((key) => !isFresh(queryClient, key)).length
  if (missing === 0) {
    return
  }
  if (missing >= 3) {
    try {
      const boot = await fetchPosBootstrap()
      hydratePosBootstrap(queryClient, boot)
      return
    } catch {
      // Keep till usable if bootstrap is down; fall back to existing GETs.
    }
  }
  await prefetchPosPieces(queryClient)
}

/** Home reads only the shop settings, open periods and cash sessions. */
export async function prefetchHome(queryClient: QueryClient) {
  await Promise.allSettled([
    queryClient.ensureQueryData(settingsQueryOptions()),
    queryClient.ensureQueryData({
      queryKey: keys.openPeriods,
      queryFn: fetchOpenPeriods,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.cash,
      queryFn: fetchCashSessions,
      staleTime: STALE.reference,
    }),
  ])
}

/** Money adds customers and suppliers for its payment forms. */
export async function prefetchMoney(queryClient: QueryClient) {
  await Promise.allSettled([
    prefetchHome(queryClient),
    queryClient.ensureQueryData({
      queryKey: keys.parties,
      queryFn: fetchParties,
      staleTime: STALE.reference,
    }),
  ])
}

export function prefetchDocumentRegisters(queryClient: QueryClient) {
  return queryClient.ensureQueryData({
    queryKey: keys.parties,
    queryFn: fetchParties,
    staleTime: STALE.reference,
  })
}

export async function prefetchCatalog(queryClient: QueryClient) {
  await Promise.all([
    queryClient.ensureQueryData({
      queryKey: keys.products,
      queryFn: fetchProducts,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.variants,
      queryFn: () => fetchVariants(),
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.services,
      queryFn: fetchServices,
      staleTime: STALE.reference,
    }),
  ])
}

export async function prefetchAccounting(queryClient: QueryClient) {
  await Promise.allSettled([
    queryClient.ensureQueryData({
      queryKey: keys.accounts,
      queryFn: fetchAccounts,
      staleTime: STALE.reference,
    }),
    queryClient.ensureQueryData({
      queryKey: keys.periods,
      queryFn: fetchPeriods,
      staleTime: STALE.reference,
    }),
  ])
}

export async function prefetchSettings(queryClient: QueryClient) {
  await Promise.allSettled([
    queryClient.ensureQueryData(settingsQueryOptions()),
    // The staff list is owner-only (GET /api/users answers 403 to everyone
    // else); the Settings Team section loads it when an owner opens it.
    queryClient.ensureQueryData({
      queryKey: keys.inventoryLocations,
      queryFn: fetchInventoryLocations,
      staleTime: STALE.reference,
    }),
  ])
}

export async function prefetchWarranties(queryClient: QueryClient) {
  await queryClient.ensureQueryData({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
    staleTime: STALE.reference,
  })
}

export function prefetchDocument(queryClient: QueryClient, documentId: string) {
  return queryClient.ensureQueryData({
    queryKey: keys.document(documentId),
    queryFn: () => fetchDocument(documentId),
    staleTime: 5_000,
  })
}

export function prefetchDevice(queryClient: QueryClient, deviceId: string) {
  return queryClient.ensureQueryData({
    queryKey: keys.device(deviceId),
    queryFn: () => fetchDevice(deviceId),
    staleTime: 5_000,
  })
}

export function prefetchParty(queryClient: QueryClient, partyId: string) {
  return queryClient.ensureQueryData({
    queryKey: keys.party(partyId),
    queryFn: () => fetchParty(partyId),
    staleTime: STALE.reference,
  })
}
