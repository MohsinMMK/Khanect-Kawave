import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { fetchOperationalAlerts } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { settingsQueryOptions } from "@/lib/settings-query"
import type { OperationalAlert, RetailCapabilities, Role } from "@/lib/types"

const NO_ATTENTION: ReadonlySet<string> = new Set()

/**
 * The destination each alert points at. `open-till` and `fulfillment` are
 * not here on purpose: they never put a dot on the sidebar.
 */
const ALERT_DESTINATIONS: Record<string, string> = {
  "overdue-receivables": "/money",
  reorder: "/purchase-orders",
  "approved-quotes": "/quotes",
  kitchen: "/kitchen",
  warranty: "/warranties",
}

/**
 * The pages that need attention, from the shop's operational alerts. The
 * server already holds back books-only alerts (reorder, approved quotes) and
 * the kitchen unless table service is on; the overdue customer payments are
 * sent to cashiers too, so they are held back here, and warranty claims only
 * count while the shop uses warranties. The shell still shows a dot only
 * where the person can open the page.
 */
export function navAttentionPaths(
  alerts: readonly OperationalAlert[] | undefined,
  role: Role | undefined,
  capabilities: RetailCapabilities | undefined
): ReadonlySet<string> {
  if (!alerts || !role) return NO_ATTENTION
  const paths = new Set<string>()
  for (const alert of alerts) {
    const destination = ALERT_DESTINATIONS[alert.id]
    if (!destination || alert.count <= 0) continue
    if (alert.id === "overdue-receivables" && role === "cashier") continue
    if (alert.id === "warranty" && capabilities?.warranties === false) continue
    paths.add(destination)
  }
  return paths
}

/**
 * The sidebar's quiet attention dots (9 Dec 2026): the destination paths
 * that have something waiting. It reads the same
 * `GET /api/operational-alerts` query as Home's Things to do, so the shell
 * shares one cached read with Home and sets no polling interval of its own.
 * The shell keeps this observer mounted for the whole session, so the query
 * is always active: a posting that refreshes `keys.operationalAlerts`
 * (`postingRefreshKeys()`) refetches it at once rather than on the next
 * visit to Home. A failed read shows nothing.
 */
export function useNavAttention(): ReadonlySet<string> {
  const { user } = useAuth()
  const signedIn =
    Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user)
  const settings = useQuery({ ...settingsQueryOptions(), enabled: signedIn })
  const alerts = useQuery({
    queryKey: keys.operationalAlerts,
    queryFn: fetchOperationalAlerts,
    enabled: signedIn,
  })
  const role = user?.role
  const alertData = alerts.isError ? undefined : alerts.data
  const capabilities = settings.data?.capabilities
  return useMemo(
    () => navAttentionPaths(alertData, role, capabilities),
    [alertData, role, capabilities]
  )
}
