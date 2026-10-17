import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"

import { needsFirstPassword } from "@/features/auth/first-password"
import { useAuth } from "@/lib/auth"
import { stepUpBody, type StepUpProof } from "@/lib/google-sign-in"
import { ApiRequestError, apiRequest } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { AuthUser } from "@/lib/types"

/**
 * The product owner's Console. Every call is refused with 404 for anyone
 * else, so nothing here is requested unless the signed-in session says
 * `identity.console`.
 */

export type ConsoleShopStatus =
  | "provisioning"
  | "ready"
  | "suspended"
  | "failed"
export type ConsoleAccessStatus = "pending" | "approved"
export type ConsoleApprovedVia = "code" | "link" | "command"

export type ConsoleShop = {
  business_id: string
  shop_name: string
  status: ConsoleShopStatus
  access_status: ConsoleAccessStatus
  setup_finished: boolean
  owner_email: string
  owner_name: string
  members_active: number
  members_total: number
  created_at: string
  requested_at: string | null
  approved_at: string | null
  approved_via: ConsoleApprovedVia | null
  last_seen_at: string | null
}

export type ConsoleShopSetup = {
  business_profile: "electronics" | "general_retail"
  base_currency: string
  tax_status: string
  business_address: string | null
  business_phone: string | null
  business_email: string | null
  onboarding_completed_at: string | null
}

export type ConsoleMember = {
  identity_id: string
  email: string
  display_name: string
  role: "admin" | "accountant" | "cashier"
  status: "active" | "suspended" | "revoked"
  joined_at: string
  last_seen_at: string | null
}

export type ConsoleShopDetail = {
  shop: ConsoleShop
  setup: ConsoleShopSetup | null
  members: ConsoleMember[]
}

export type ConsoleSummary = { waiting: number }

/** Shops that finished setup and wait for the owner. */
export function isWaitingForApproval(shop: ConsoleShop): boolean {
  return shop.access_status === "pending" && shop.setup_finished
}

/**
 * The Console endpoints answer 404 to anyone who is not the product owner,
 * so a 404 on a reread means this person no longer has the Console (the
 * owner email was changed, say). Retrying cannot help, and polling stops.
 */
export function consoleGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

export const consoleKeys = {
  get summary() {
    return businessQueryKey(["console", "summary"] as const)
  },
  get shops() {
    return businessQueryKey(["console", "shops"] as const)
  },
  shop: (businessId: string) =>
    businessQueryKey(["console", "shops", businessId] as const),
}

export const fetchConsoleSummary = (signal?: AbortSignal) =>
  apiRequest<ConsoleSummary>("GET", "/api/console/summary", { signal })

export const fetchConsoleShops = (signal?: AbortSignal) =>
  apiRequest<{ shops: ConsoleShop[] }>("GET", "/api/console/shops", { signal })

export const fetchConsoleShop = (businessId: string, signal?: AbortSignal) =>
  apiRequest<ConsoleShopDetail>(
    "GET",
    `/api/console/shops/${encodeURIComponent(businessId)}`,
    { signal }
  )

/** Approving needs the owner's password or a Google confirmation. */
export const approveConsoleShop = (businessId: string, proof: StepUpProof) =>
  apiRequest<{ approved: boolean }>(
    "POST",
    `/api/console/shops/${encodeURIComponent(businessId)}/approve`,
    { body: stepUpBody(proof) }
  )

/**
 * Only the product owner has a Console; nobody else calls its endpoints. A
 * person who still has to create a first password is refused everywhere
 * until they do, so the Console waits for that too.
 */
export function hasConsole(user: AuthUser | null | undefined): boolean {
  return user?.identity?.console === true && !needsFirstPassword(user ?? null)
}

export function useHasConsole(): boolean {
  return hasConsole(useAuth().user)
}

/** How often the Console pages reread the list or one shop. */
export const CONSOLE_PAGE_REFRESH_MS = 30_000
/** How often the shell rereads the waiting count while the owner is signed in. */
export const CONSOLE_SUMMARY_REFRESH_MS = 60_000

function summaryQuery(enabled: boolean) {
  return queryOptions({
    queryKey: consoleKeys.summary,
    queryFn: ({ signal }) => fetchConsoleSummary(signal),
    enabled,
    retry: false,
  })
}

/**
 * Keeps the waiting count fresh. `AppShell` mounts this once, so the count
 * is reread every minute and on window focus on every page, the Console
 * included, while the owner is signed in, whether or not the account menu
 * is open. It stays off, and never calls the server, for anyone else. A 404
 * stops the poll and rereads the session, so `identity.console` follows.
 */
export function useConsoleSummaryPolling(enabled: boolean) {
  const queryClient = useQueryClient()
  const summary = useQuery({
    ...summaryQuery(enabled),
    refetchInterval: (query) =>
      consoleGone(query.state.error) ? false : CONSOLE_SUMMARY_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: (query) => !consoleGone(query.state.error),
    staleTime: 0,
  })
  const gone = enabled && consoleGone(summary.error)
  useEffect(() => {
    if (gone) void queryClient.invalidateQueries({ queryKey: keys.me })
  }, [gone, queryClient])
}

/**
 * The number of shops waiting, as the shell's poll last read it. Reading it
 * starts no poll of its own; it reads once only when nothing fresh is there.
 */
export function useConsoleWaiting(enabled: boolean): number {
  const summary = useQuery({
    ...summaryQuery(enabled),
    staleTime: CONSOLE_SUMMARY_REFRESH_MS,
    refetchOnWindowFocus: false,
  })
  // After a 404 the last count is stale: the Console is gone.
  if (!enabled || consoleGone(summary.error)) return 0
  return summary.data?.waiting ?? 0
}
