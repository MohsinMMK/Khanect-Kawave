import { apiRequest, apiZip } from "./http"
import { shopToday } from "./shop-time"
import { businessQueryKey } from "./session-runtime"

/** What a support message is about, as the server accepts them. */
export const SUPPORT_TOPICS = [
  "question",
  "problem",
  "account",
  "idea",
] as const
export type SupportTopic = (typeof SUPPORT_TOPICS)[number]

/** The longest support message, in characters. */
export const SUPPORT_MESSAGE_MAX_CHARS = 2000

/** One message the signed-in person sent from this shop. */
export type MySupportRequest = {
  request_id: string
  topic: SupportTopic
  message: string
  created_at: string
  done_at: string | null
}

export const supportQueryKeys = {
  mine: () => businessQueryKey(["support", "mine"]),
}

export function fetchMySupportRequests(
  signal?: AbortSignal
): Promise<MySupportRequest[]> {
  return apiRequest<MySupportRequest[]>("GET", "/api/support/requests", {
    signal,
  })
}

export function sendSupportRequest(body: {
  topic: SupportTopic
  message: string
}): Promise<MySupportRequest> {
  return apiRequest<MySupportRequest>("POST", "/api/support/requests", {
    body: { ...body, page: window.location.pathname },
  })
}

/**
 * Builds the shop's records on the server (owners only) and saves the ZIP.
 * The server allows one download every 10 minutes per shop.
 */
export async function downloadShopRecords(): Promise<void> {
  const blob = await apiZip("/api/shop-data/export")
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = `kawave-records-${shopToday()}.zip`
  anchor.click()
  URL.revokeObjectURL(url)
}
