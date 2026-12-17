import { queryOptions } from "@tanstack/react-query"

import { ApiRequestError, apiRequest } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { businessQueryKey } from "@/lib/session-runtime"

/**
 * Who pays for the shop's AI answers (`docs/specs/ai.md`, Owner settings).
 * Every route answers with the whole page. A key or a password is passed
 * straight to its call and kept nowhere, so these two calls are never the
 * variables of a mutation.
 */

export type AiPayer = "off" | "kawave" | "own_key"
export type AiProvider = "openai" | "deepseek"
export type AiMonths = 1 | 6 | 12

export type AiPlan = {
  name: string
  months: number
  starts_at: string
  ends_at: string
  resets_at: string
  questions: number
  used: number
  state: "active" | "ending" | "ended"
  /** The next paid term's start, when one is waiting. */
  next_starts_at: string | null
}

/** The AI questions in the shop's own Kawave plan, this month. */
export type AiIncluded = {
  plan_name: string
  questions: number
  used: number
  /** When new ones start; null when a trial ends with none after it. */
  resets_at: string | null
  ends_at: string
}

export type AiRequest = {
  id: string
  /** What the owner writes with the payment, such as `AI-1042`. */
  code: string
  kind: "plan" | "extra"
  plan_name: string
  months: number
  questions: number
  /** A decimal string in `currency`. */
  amount: string
  currency: string
  requested_at: string
}

export type AiKey = {
  provider: AiProvider
  last_four: string
  added_by: string
  added_at: string
  checked_at: string | null
  status: "ok" | "refused" | "no_credit"
}

/** A plan or a pack of extra questions; a null price is not offered. */
export type AiOffer = {
  id: string
  kind: "plan" | "extra"
  name: string
  questions: number
  currency: string
  price_1: string | null
  price_6: string | null
  price_12: string | null
}

export type AiPage = {
  version: number
  payer: AiPayer
  /** Most questions one person asks in a period; null for no limit. */
  person_limit: number | null
  /** Most questions the shop asks in a month with its own key. */
  month_limit: number | null
  available: { kawave: boolean; own_key: boolean; providers: AiProvider[] }
  /** Null when the shop's plan has none, or on an older server. */
  included?: AiIncluded | null
  /** A separate AI plan the shop pays for. */
  plan: AiPlan | null
  /** Extra questions and gifts together; `ends_at` is the soonest end. */
  extra: { left: number; ends_at: string | null }
  /** Every question left now on Kawave AI. */
  left: number
  request: AiRequest | null
  how_to_pay: string
  key: AiKey | null
  usage: {
    starts_at: string
    ends_at: string
    total: number
    people: { name: string; questions: number }[]
  }
  plans: AiOffer[]
}

/** Kept here, not in `lib/query-keys.ts`, so start-up stays small. */
export const aiPageKey = () => businessQueryKey(["ai-settings"] as const)

export const aiPageQueryOptions = () =>
  queryOptions({
    queryKey: aiPageKey(),
    queryFn: ({ signal }) => apiRequest<AiPage>("GET", "/api/ai", { signal }),
    // A missing or refused page is final until it is opened again.
    retry: (count, error) =>
      !(
        error instanceof ApiRequestError &&
        (error.status === 403 || error.status === 404)
      ) && count < 2,
  })

/** The current password, or nothing where the server does not ask for it. */
type Proof = { current_password?: string }

export function saveAiSettings(
  settings: Pick<AiPage, "payer" | "person_limit" | "month_limit">,
  expectedVersion: number,
  proof: Proof = {}
): Promise<AiPage> {
  return apiRequest<AiPage>("PUT", "/api/ai/settings", {
    body: {
      payer: settings.payer,
      person_limit: settings.person_limit,
      month_limit: settings.month_limit,
      expected_version: expectedVersion,
      ...proof,
    },
  })
}

export type AiRequestInput = { plan_id: string; months: AiMonths }

export function requestAiPlan(
  input: AiRequestInput,
  key: string = newIdempotencyKey("ai-request")
): Promise<AiPage> {
  return apiRequest<AiPage>("POST", "/api/ai/requests", {
    body: { ...input, idempotency_key: key },
  })
}

export function cancelAiRequest(id: string): Promise<AiPage> {
  return apiRequest<AiPage>(
    "POST",
    `/api/ai/requests/${encodeURIComponent(id)}/cancel`,
    { body: {} }
  )
}

/** Tries the key, saves it and lets it pay. The key goes nowhere else. */
export function saveAiKey(
  provider: AiProvider,
  key: string,
  proof: Proof
): Promise<AiPage> {
  return apiRequest<AiPage>("PUT", "/api/ai/key", {
    body: { provider, key, ...proof },
  })
}

export function checkAiKey(): Promise<AiPage> {
  return apiRequest<AiPage>("POST", "/api/ai/key/check", { body: {} })
}

export function removeAiKey(proof: Proof): Promise<AiPage> {
  return apiRequest<AiPage>("POST", "/api/ai/key/remove", { body: proof })
}
