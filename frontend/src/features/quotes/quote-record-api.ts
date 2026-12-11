import { useQuery } from "@tanstack/react-query"

import { ApiRequestError, apiRequest, isNotFound } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"
import type { SalesWorkItem } from "@/lib/types"
import type { QuoteDraftPayload } from "./quote-editor-model"

/** One sent version of a quote, newest first, as the Versions list shows it. */
export type QuoteVersionSummary = {
  revision_number: number
  total: string
  issued_at: string
  line_count: number
  /** "3 items · Tablet, Stand…", as the server words it. */
  line_summary?: string | null
  state: "pending" | "accepted" | "superseded" | "cancelled" | "declined"
  view_count?: number | null
}

/** Under the work item's key, so its refreshes also refresh the activity. */
export function quoteActivityQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "activity"] as const)
}

export function quoteVersionsQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "quote-revisions"] as const)
}

/**
 * Every sent version of a quote. Resolves to null when this server does not
 * list versions yet (404), so the page hides the list rather than failing.
 */
export async function fetchQuoteVersions(
  workId: string,
  signal?: AbortSignal
): Promise<QuoteVersionSummary[] | null> {
  try {
    return await apiRequest<QuoteVersionSummary[]>(
      "GET",
      `/api/sales-work/${encodeURIComponent(workId)}/quote-revisions`,
      { signal }
    )
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

export function useQuoteVersions(workId: string, enabled: boolean) {
  return useQuery({
    queryKey: quoteVersionsQueryKey(workId),
    queryFn: ({ signal }) => fetchQuoteVersions(workId, signal),
    enabled,
    retry: false,
  })
}

/**
 * Ends a sent, undecided quote's offer now: the customer link stops
 * accepting. Sends the version and revision on screen, so a newer version
 * is never ended (409 instead); a retry for the same revision is a no-op.
 */
export function markQuoteExpired(
  workId: string,
  seen: { expected_version: number; revision_id: string }
) {
  return apiRequest<unknown>(
    "POST",
    `/api/sales-work/${encodeURIComponent(workId)}/mark-expired`,
    {
      body: {
        expected_version: seen.expected_version,
        revision_id: seen.revision_id,
      },
    }
  )
}

/**
 * A draft save, and whether the server kept the title and look sent with
 * it. `lookSaved` is false when this server does not store them yet: the
 * draft itself saved, and the editor keeps the choice on screen.
 */
export type QuoteDraftSaveResult = {
  item: SalesWorkItem
  lookSaved: boolean
}

/** The title and look keys a draft body may carry beside its usual fields. */
const LOOK_KEYS = ["title", "appearance"] as const

function withoutLook<T extends Partial<QuoteDraftPayload>>(body: T): T {
  const rest = { ...body }
  for (const key of LOOK_KEYS) delete rest[key]
  return rest
}

function sendsLook(body: Partial<QuoteDraftPayload>): boolean {
  return LOOK_KEYS.some((key) => body[key] !== undefined)
}

/**
 * True when the server kept every look key it was sent: a server that does
 * not know them ignores them and answers without them.
 */
function keptLook(
  body: Partial<QuoteDraftPayload>,
  item: SalesWorkItem
): boolean {
  return LOOK_KEYS.every(
    (key) => body[key] === undefined || (item[key] ?? null) !== null
  )
}

/**
 * A refusal that names only the title or look: the server does not accept
 * them, so the same save is sent again without them. A version conflict or
 * a refusal about the lines is never retried here.
 */
function refusesOnlyLook(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return false
  if (error.status !== 400 && error.status !== 422) return false
  const fields = Object.keys(error.fieldErrors)
  return (
    fields.length > 0 &&
    fields.every((field) =>
      LOOK_KEYS.some((key) => field === key || field.startsWith(`${key}.`))
    )
  )
}

async function saveWithLook(
  body: Partial<QuoteDraftPayload>,
  send: (body: Partial<QuoteDraftPayload>) => Promise<SalesWorkItem>
): Promise<QuoteDraftSaveResult> {
  if (!sendsLook(body)) return { item: await send(body), lookSaved: true }
  try {
    const item = await send(body)
    return { item, lookSaved: keptLook(body, item) }
  } catch (error) {
    if (!refusesOnlyLook(error)) throw error
    return { item: await send(withoutLook(body)), lookSaved: false }
  }
}

/**
 * Saves a quote draft through the usual draft route (`PUT
 * /api/sales-work/{id}`) with its title and look (0136) when set.
 */
export function saveQuoteDraft(
  workId: string,
  body: QuoteDraftPayload & { expected_version: number }
): Promise<QuoteDraftSaveResult> {
  return saveWithLook(body, (sent) =>
    apiRequest<SalesWorkItem>(
      "PUT",
      `/api/sales-work/${encodeURIComponent(workId)}`,
      { body: sent }
    )
  )
}

/** First save of a new draft (`POST /api/sales-work`), title and look included. */
export function createQuoteDraft(
  body: QuoteDraftPayload & { idempotency_key: string }
): Promise<QuoteDraftSaveResult> {
  return saveWithLook(body, (sent) =>
    apiRequest<SalesWorkItem>("POST", "/api/sales-work", { body: sent })
  )
}
