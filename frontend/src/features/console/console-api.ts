import { jobBusinessRole } from "@/lib/jobs"
import type { Job } from "@/lib/types"
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"

import { ApiRequestError, apiCsv, apiRequest } from "@/lib/http"
import { confirmOnce } from "@/lib/account-lifecycle"

import { consoleGone, consoleKeys } from "./console-me"
import type { ConsoleActivityFilter } from "./console-route-search"
import type { BusinessProfile } from "@/lib/types"

export {
  consoleGone,
  consoleKeys,
  consoleSignedOut,
  fetchConsoleMe,
} from "./console-me"
export {
  CONSOLE_ACTIVITY_KINDS,
  type ConsoleActivityFilter,
  type ConsoleActivityKind,
} from "./console-route-search"

/**
 * The Console: its own operator accounts, sessions and cookies, apart from
 * every shop. `GET /api/console/auth/me` answers 401 without a Console
 * session (the sign-in page shows); every other Console call answers 404
 * then, a shop session included, so a 404 rereads `me`.
 */

/** Creation only; suspension is `suspended_at`. */
type ConsoleShopStatus = "provisioning" | "ready" | "failed"
type ConsoleAccessStatus = "pending" | "approved" | "declined"
type ConsoleApprovedVia = "code" | "link" | "command" | "console" | "automatic"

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
  declined_at: string | null
  decline_reason: string | null
  /** How many times the owner asked again after a decline (at most 1). */
  rerequest_count: number
  info_requested_at: string | null
  suspended_at: string | null
  suspended_reason: string | null
  closed_at: string | null
  /** The owner's own test shop: tagged, and left out of counts. */
  internal: boolean
  /** The stage a failed creation stopped at; empty otherwise. */
  last_error: string
  setup_nudged_at: string | null
  /** When an owner last downloaded the shop's records. */
  last_export_at: string | null
}

export type ConsoleShopSetup = {
  business_profile: BusinessProfile
  base_currency: string
  tax_status: string
  business_address: string | null
  business_phone: string | null
  business_email: string | null
  onboarding_completed_at: string | null
}

export type ConsoleMemberRole = "admin" | "accountant" | "cashier"

type ConsolePermission = {
  key: string
  allowed: boolean
  default: boolean
  adjustable: boolean
}

export type ConsoleMember = {
  identity_id: string
  email: string
  display_name: string
  role: ConsoleMemberRole
  /** Older servers omit it. */
  job?: Job
  status: "active" | "suspended" | "revoked"
  joined_at: string
  last_seen_at: string | null
  membership_version: number
  /** The account can sign in at all; false after a Console suspension. */
  account_active: boolean
  two_factor_on: boolean
  /** Too many wrong authenticator codes. */
  two_factor_locked: boolean
  /** Too many wrong passwords. */
  sign_in_locked: boolean
  /** No password yet: setup was never finished. */
  setup_pending: boolean
  sessions_open: number
  /** What the person may do here; null while the shop cannot be read. */
  permissions: {
    permissions: ConsolePermission[]
    permissions_version: number
  } | null
}

export type ConsoleInvitation = {
  invitation_id: string
  email: string
  role: ConsoleMemberRole
  job?: Job
  status: string
  version: number
  expires_at: string
}

export type ConsoleShopDetail = {
  shop: ConsoleShop
  setup: ConsoleShopSetup | null
  members: ConsoleMember[]
  invitations: ConsoleInvitation[]
  limits: ConsoleShopLimits
}

/** Every limit a plan sets, in the order the Console lists them. */
export const CONSOLE_LIMITS = [
  "members",
  "owners",
  "accountants",
  "cashiers",
  "locations",
  "products",
  "document_emails",
] as const
export type ConsoleLimit = (typeof CONSOLE_LIMITS)[number]

/** Each limit's plan field; a null value is no limit. */
export const CONSOLE_LIMIT_FIELDS = {
  members: "max_members",
  owners: "max_owners",
  accountants: "max_accountants",
  cashiers: "max_cashiers",
  locations: "max_locations",
  products: "max_products",
  document_emails: "max_document_emails_per_day",
} as const satisfies Record<ConsoleLimit, string>
type ConsoleLimitField = (typeof CONSOLE_LIMIT_FIELDS)[ConsoleLimit]
type ConsolePlanLimits = Record<ConsoleLimitField, number | null>

/** Switches a plan can turn on, from the server's fixed list. */
export const CONSOLE_PLAN_FEATURES = ["document_email"] as const
export type ConsolePlanFeature = (typeof CONSOLE_PLAN_FEATURES)[number]

export type ConsolePlan = ConsolePlanLimits & {
  plan_id: string
  name: string
  /** Kawave AI questions a shop gets each month; 0 is none, never no limit. */
  ai_questions_per_month: number
  features: ConsolePlanFeature[]
  /** New shops start on it; a shop whose trial ends falls back to it. */
  is_default: boolean
  version: number
  shop_count: number
  updated_at: string
}

export type ConsolePlanWrite = ConsolePlanLimits & {
  name: string
  ai_questions_per_month: number
  features: ConsolePlanFeature[]
  is_default: boolean
}

/** One limit as the shop stands against it; `allowed` null is no limit. */
export type ConsoleLimitUse = {
  limit: ConsoleLimit
  allowed: number | null
  used: number
  extra: number | null
  extra_ends_at: string | null
}

export type ConsoleShopLimits = {
  /** The plan in force; null while the shop's database is not ready. */
  plan:
    | (ConsolePlanLimits & {
        plan_id: string
        name: string
        features: ConsolePlanFeature[]
        /** The plan the Console chose, when a trial on it has ended. */
        trial_plan_id: string | null
        trial_ends_at: string | null
        trial_ended: boolean
      })
    | null
  limits: ConsoleLimitUse[]
}

type ConsoleSummary = { waiting: number }

/** Shops that finished setup and wait for the owner. */
export function isWaitingForApproval(shop: ConsoleShop): boolean {
  return shop.access_status === "pending" && shop.setup_finished
}

const fetchConsoleSummary = (signal?: AbortSignal) =>
  apiRequest<ConsoleSummary>("GET", "/api/console/summary", { signal })

export const fetchConsoleShops = (signal?: AbortSignal) =>
  apiRequest<{ shops: ConsoleShop[] }>("GET", "/api/console/shops", { signal })

export const fetchConsoleShop = (businessId: string, signal?: AbortSignal) =>
  apiRequest<ConsoleShopDetail>(
    "GET",
    `/api/console/shops/${encodeURIComponent(businessId)}`,
    { signal }
  )

/** Why the shop is let in, and a key that makes a retry safe. */
export type ConsoleTableAction = { reason: string; idempotency_key: string }

/** Matches `TableAction::parse` in `auth/console/audit.rs`. */
export const CONSOLE_REASON_MAX_CHARS = 500

/** Approving needs a code within the last 10 minutes (`step_up_required`). */
export const approveConsoleShop = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ approved: boolean }>(
    "POST",
    `/api/console/shops/${encodeURIComponent(businessId)}/approve`,
    { body: action }
  )

const shopPath = (businessId: string, action: string) =>
  `/api/console/shops/${encodeURIComponent(businessId)}/${action}`

/** Needs a recent code. The owner reads the reason by email and on the waiting page. */
export const declineConsoleShop = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ declined: boolean; can_ask_again: boolean }>(
    "POST",
    shopPath(businessId, "decline"),
    { body: action }
  )

/** Emails the owner the question; the shop keeps waiting. */
export const askConsoleShopDetails = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ asked: boolean }>("POST", shopPath(businessId, "ask-details"), {
    body: action,
  })

/** A new link and code for the approver; the old ones stop working. */
export const resendConsoleApprover = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ sent: boolean }>(
    "POST",
    shopPath(businessId, "resend-approver"),
    { body: action }
  )

/** Needs a recent code. Ends every session in the shop. */
export const suspendConsoleShop = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ suspended: boolean; sessions_ended: number }>(
    "POST",
    shopPath(businessId, "suspend"),
    { body: action }
  )

/** Needs a recent code. */
export const reactivateConsoleShop = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ reactivated: boolean }>(
    "POST",
    shopPath(businessId, "reactivate"),
    { body: action }
  )

/** Reruns creation for a failed shop; no reason needed. */
export const retryConsoleShopCreation = (
  businessId: string,
  idempotencyKey: string
) =>
  apiRequest<{
    retried: boolean
    status: ConsoleShopStatus
    last_error: string
  }>("POST", shopPath(businessId, "retry-creation"), {
    body: { idempotency_key: idempotencyKey },
  })

/**
 * Needs a recent code and the shop's name typed again. The shop stays
 * suspended for good and every session ends; its records are kept.
 */
export const closeConsoleShop = (
  businessId: string,
  confirmName: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ closed: boolean; sessions_ended: number }>(
    "POST",
    shopPath(businessId, "close"),
    { body: { confirm_name: confirmName, ...action } }
  )

/** Emails the owners to download their records; the reason is the message. */
export const offerConsoleExport = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ sent: boolean; owners: number }>(
    "POST",
    shopPath(businessId, "offer-export"),
    { body: action }
  )

export const setConsoleShopInternal = (
  businessId: string,
  internal: boolean,
  action: ConsoleTableAction
) =>
  apiRequest<{ internal: boolean }>("POST", shopPath(businessId, "internal"), {
    body: { internal, ...action },
  })

export const fetchConsolePlans = (signal?: AbortSignal) =>
  apiRequest<{ plans: ConsolePlan[] }>("GET", "/api/console/plans", {
    signal,
  })

export const createConsolePlan = (
  plan: ConsolePlanWrite,
  action: ConsoleTableAction
) =>
  apiRequest<ConsolePlan>("POST", "/api/console/plans", {
    body: { ...plan, ...action },
  })

export const updateConsolePlan = (
  planId: string,
  plan: ConsolePlanWrite,
  expectedVersion: number,
  action: ConsoleTableAction
) =>
  apiRequest<ConsolePlan>(
    "PATCH",
    `/api/console/plans/${encodeURIComponent(planId)}`,
    { body: { ...plan, expected_version: expectedVersion, ...action } }
  )

/** Moves shops to a plan; a trial end makes it a trial. */
export const assignConsolePlan = (
  planId: string,
  businessIds: string[],
  trialEndsAt: string | null,
  action: ConsoleTableAction
) =>
  apiRequest<{ moved: number; plan_id: string }>(
    "POST",
    `/api/console/plans/${encodeURIComponent(planId)}/assign`,
    {
      body: {
        business_ids: businessIds,
        trial_ends_at: trialEndsAt,
        ...action,
      },
    }
  )

/** A shop's own extra on one limit; `extra` null removes it. */
export const setConsoleShopAllowance = (
  businessId: string,
  limit: ConsoleLimit,
  extra: number | null,
  endsAt: string | null,
  action: ConsoleTableAction
) =>
  apiRequest<{ limit: ConsoleLimit; extra: number | null }>(
    "PUT",
    shopPath(businessId, `allowances/${limit}`),
    { body: { extra, ends_at: endsAt, ...action } }
  )

/** A monthly plan, or a pack of questions bought once. */
export type ConsoleAiPlanKind = "plan" | "extra"

/**
 * What a shop can pay for. Prices are decimal strings; null is a length
 * that is not offered. A pack uses only `price_1`.
 */
export type ConsoleAiPlan = {
  id: string
  kind: ConsoleAiPlanKind
  name: string
  /** A month for a plan, once for a pack. */
  questions: number
  currency: string
  price_1: string | null
  price_6: string | null
  price_12: string | null
  /** Owners see it in their settings. */
  offered: boolean
  position: number
  version: number
}

export type ConsoleAiPlanWrite = Omit<ConsoleAiPlan, "id" | "version">

/** An owner's open request to pay; `code` is what they write on the payment. */
export type ConsoleAiRequest = {
  id: string
  business_id: string
  shop_name: string
  code: string
  plan_id: string
  kind: ConsoleAiPlanKind
  plan_name: string
  months: number
  questions: number
  amount: string
  currency: string
  requested_at: string
}

export type ConsoleAiPayer = "kawave" | "own_key" | "off"

export type ConsoleAiShopStatus =
  | "active"
  | "ending"
  | "ended"
  | "own_key"
  | "waiting"
  /** On the questions in its shop plan, with no AI plan paid for. */
  | "included"
  | "none"

/** A shop that uses, used or asked for AI. `ends_at` is the last paid term's. */
export type ConsoleAiShop = {
  business_id: string
  shop_name: string
  payer: ConsoleAiPayer
  plan_name: string | null
  months: number | null
  starts_at: string | null
  ends_at: string | null
  /** Questions left in the running plan month, and how many it gives. */
  left: number | null
  questions: number | null
  status: ConsoleAiShopStatus
}

export type ConsoleAiService = {
  paused: boolean
  how_to_pay: string
  /** Most questions a day for every shop on Kawave's key together. */
  daily_questions: number
  version: number
  kawave_key_set: boolean
  seal_key_set: boolean
  asked_today: number
}

export type ConsoleAiServiceWrite = Pick<
  ConsoleAiService,
  "paused" | "how_to_pay" | "daily_questions"
>

/**
 * Answered questions, and what they cost Kawave in millionths of a US
 * dollar; a shop's own key costs Kawave nothing.
 */
export type ConsoleAiMonth = { questions: number; cost_micros: number }

export type ConsoleAiView = {
  service: ConsoleAiService
  plans: ConsoleAiPlan[]
  requests: ConsoleAiRequest[]
  shops: ConsoleAiShop[]
  month: ConsoleAiMonth
}

/** Questions a shop may ask between two moments; `ends_at` is the first one after. */
export type ConsoleAiAllowance = {
  id: string
  source: "plan" | "extra" | "gift" | "included"
  plan_name: string | null
  questions: number
  used: number
  starts_at: string
  ends_at: string
  payment_id: string | null
  cancelled_at: string | null
}

export const CONSOLE_AI_METHODS = [
  "bank_transfer",
  "cash",
  "card",
  "other",
] as const
export type ConsoleAiMethod = (typeof CONSOLE_AI_METHODS)[number]

/**
 * Never changed or deleted: a mistake gets its own reversal, whose amount is
 * the payment's with a minus sign.
 */
export type ConsoleAiPayment = {
  id: string
  kind: ConsoleAiPlanKind | "reversal"
  plan_id: string
  plan_name: string
  months: number
  questions: number
  amount: string
  currency: string
  method: string
  reference: string
  received_on: string
  operator_name: string
  created_at: string
  reverses_payment_id: string | null
}

export type ConsoleShopAi = {
  payer: ConsoleAiPayer
  /** The shop's own, which its plan months follow; absent on an older server. */
  time_zone?: string
  /** The questions in the shop's plan and how many were used this month. */
  included?: { plan_name: string; questions: number; used: number } | null
  allowances: ConsoleAiAllowance[]
  payments: ConsoleAiPayment[]
  request: ConsoleAiRequest | null
  month: ConsoleAiMonth
}

export type ConsoleAiPaymentWrite = {
  plan_id: string
  months: number
  amount: string
  currency: string
  method: ConsoleAiMethod
  reference: string
  received_on: string
  request_id?: string
  start: "after_current" | "now"
}

export const fetchConsoleAi = (signal?: AbortSignal) =>
  apiRequest<ConsoleAiView>("GET", "/api/console/ai", { signal })

export const fetchConsoleShopAi = (businessId: string, signal?: AbortSignal) =>
  apiRequest<ConsoleShopAi>("GET", shopPath(businessId, "ai"), { signal })

export const updateConsoleAiService = (
  service: ConsoleAiServiceWrite,
  expectedVersion: number,
  action: ConsoleTableAction
) =>
  apiRequest<unknown>("PUT", "/api/console/ai/service", {
    body: { ...service, expected_version: expectedVersion, ...action },
  })

export const createConsoleAiPlan = (
  plan: ConsoleAiPlanWrite,
  action: ConsoleTableAction
) =>
  apiRequest<unknown>("POST", "/api/console/ai/plans", {
    body: { ...plan, ...action },
  })

/** Changes what is sold from now on, never what a shop already paid for. */
export const updateConsoleAiPlan = (
  planId: string,
  plan: ConsoleAiPlanWrite,
  expectedVersion: number,
  action: ConsoleTableAction
) =>
  apiRequest<unknown>(
    "PATCH",
    `/api/console/ai/plans/${encodeURIComponent(planId)}`,
    { body: { ...plan, expected_version: expectedVersion, ...action } }
  )

/** Records money received and gives the questions it paid for. */
export const recordConsoleAiPayment = (
  businessId: string,
  payment: ConsoleAiPaymentWrite,
  action: ConsoleTableAction
) =>
  apiRequest<unknown>("POST", shopPath(businessId, "ai/payments"), {
    body: { ...payment, ...action },
  })

/** A reversal, and the plans paid later that it moved, with their new dates. */
export type ConsoleAiReversed = {
  payment_id: string
  reverses_payment_id: string
  moved: { payment_id: string; starts_at: string; ends_at: string }[]
}

/** Cancels from now what the payment gave; the payment itself stays. */
export const reverseConsoleAiPayment = (
  businessId: string,
  paymentId: string,
  action: ConsoleTableAction
) =>
  apiRequest<ConsoleAiReversed>(
    "POST",
    shopPath(
      businessId,
      `ai/payments/${encodeURIComponent(paymentId)}/reverse`
    ),
    { body: action }
  )

export const giveConsoleAiQuestions = (
  businessId: string,
  questions: number,
  days: number,
  action: ConsoleTableAction
) =>
  apiRequest<unknown>("POST", shopPath(businessId, "ai/gift"), {
    body: { questions, days, ...action },
  })

export type ConsoleShopNote = {
  note_id: string
  body: string
  pinned: boolean
  author_name: string
  created_at: string
}

/** Matches the `console_shop_notes_body_valid` check. */
export const CONSOLE_NOTE_MAX_CHARS = 2000

export const fetchConsoleShopNotes = (
  businessId: string,
  signal?: AbortSignal
) =>
  apiRequest<{ notes: ConsoleShopNote[] }>(
    "GET",
    shopPath(businessId, "notes"),
    {
      signal,
    }
  ).then((result) => result.notes)

export const addConsoleShopNote = (
  businessId: string,
  body: string,
  idempotencyKey: string
) =>
  apiRequest<{ note_id: string }>("POST", shopPath(businessId, "notes"), {
    body: { body, idempotency_key: idempotencyKey },
  })

export const pinConsoleShopNote = (
  businessId: string,
  noteId: string,
  pinned: boolean,
  idempotencyKey: string
) =>
  apiRequest<{ pinned: boolean }>(
    "POST",
    shopPath(businessId, `notes/${encodeURIComponent(noteId)}/pin`),
    { body: { pinned, idempotency_key: idempotencyKey } }
  )

// ---------------------------------------------------------------------------
// People: one person's account everywhere, and their place in one shop

const personPath = (identityId: string, action: string) =>
  `/api/console/people/${encodeURIComponent(identityId)}/${action}`

const memberPath = (businessId: string, identityId: string, action: string) =>
  shopPath(businessId, `people/${encodeURIComponent(identityId)}/${action}`)

/** The account actions that take only a reason. */
export type ConsoleAccountAction =
  | "reset-password"
  | "resend-setup"
  | "unlock"
  | "sign-out"
  | "reset-authenticator"
  | "suspend"
  | "reactivate"

/**
 * Suspend, reactivate and resetting the authenticator need a recent code.
 * Reset password and resend setup email the person a link.
 */
export const runConsoleAccountAction = (
  identityId: string,
  action: ConsoleAccountAction,
  body: ConsoleTableAction
) =>
  apiRequest<Record<string, boolean | number>>(
    "POST",
    personPath(identityId, action),
    { body }
  )

/** Needs a recent code. The new address gets a link; it changes once opened. */
export const changeConsolePersonEmail = (
  identityId: string,
  newEmail: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ sent: boolean }>("POST", personPath(identityId, "email"), {
    body: { new_email: newEmail, ...action },
  })

/** Needs a recent code. A shop always keeps one active owner. */
export const changeConsoleMemberRole = (
  businessId: string,
  member: ConsoleMember,
  job: Job,
  action: ConsoleTableAction
) =>
  apiRequest<{ changed: boolean }>(
    "POST",
    memberPath(businessId, member.identity_id, "role"),
    {
      body: {
        role: jobBusinessRole(job),
        job,
        expected_membership_version: member.membership_version,
        ...action,
      },
    }
  )

/** Needs a recent code. Replaces the whole set of differences. */
export const setConsoleMemberPermissions = (
  businessId: string,
  identityId: string,
  overrides: Record<string, boolean>,
  expectedVersion: number,
  action: ConsoleTableAction
) =>
  apiRequest<unknown>(
    "POST",
    memberPath(businessId, identityId, "permissions"),
    {
      body: {
        overrides,
        expected_permissions_version: expectedVersion,
        ...action,
      },
    }
  )

/** Needs a recent code. Ends the person's sessions in this shop. */
export const removeConsoleMember = (
  businessId: string,
  member: ConsoleMember,
  action: ConsoleTableAction
) =>
  apiRequest<{ removed: boolean }>(
    "POST",
    memberPath(businessId, member.identity_id, "remove"),
    { body: { expected_version: member.membership_version, ...action } }
  )

/** Needs a recent code. An owner may step down in the same change. */
export const makeConsoleMemberOwner = (
  businessId: string,
  member: ConsoleMember,
  formerOwner: { member: ConsoleMember; job: Job } | null,
  action: ConsoleTableAction
) =>
  apiRequest<{ changed: boolean }>(
    "POST",
    memberPath(businessId, member.identity_id, "make-owner"),
    {
      body: {
        expected_membership_version: member.membership_version,
        former_owner: formerOwner
          ? {
              identity_id: formerOwner.member.identity_id,
              role: jobBusinessRole(formerOwner.job),
              job: formerOwner.job,
              expected_membership_version:
                formerOwner.member.membership_version,
            }
          : null,
        ...action,
      },
    }
  )

/** Resend emails a new link; revoke stops the old one. */
export const runConsoleInvitationAction = (
  businessId: string,
  invitation: ConsoleInvitation,
  action: "resend" | "revoke",
  body: ConsoleTableAction
) =>
  apiRequest<unknown>(
    "POST",
    shopPath(
      businessId,
      `invitations/${encodeURIComponent(invitation.invitation_id)}/${action}`
    ),
    { body: { expected_version: invitation.version, ...body } }
  )

/**
 * The same request key came back with a different body (409): nothing ran,
 * and the next send must be a new action with a new key.
 */
export function keyReused(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "idempotency_mismatch"
  )
}

/** Close was refused because the shop is not suspended (a stale sheet). */
export function shopNotSuspended(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "shop_not_suspended"
  )
}

/** The refusal that asks for a fresh code before the action is tried again. */
export function needsStepUp(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 403 &&
    error.code === "step_up_required"
  )
}

// ---------------------------------------------------------------------------
// Overview, Activity log and Sign-ins

/** How many days the Overview's trend covers. */
export const CONSOLE_TREND_DAYS = [30, 90] as const
export type ConsoleTrendDays = (typeof CONSOLE_TREND_DAYS)[number]

/** What needs someone now; each count opens a filtered list. */
export type ConsoleAttention = {
  waiting: number
  oldest_waiting_at: string | null
  failed_creation: number
  emails_failed_week: number
  people_locked: number
  invitations_expiring: number
  shops_at_member_limit: number
  stalled: number
  /** Support requests nobody has marked done. */
  support_open: number
}

/** One shop day; `active_shops` is null until the day is counted. */
export type ConsoleTrendDay = {
  day: string
  signups: number
  active_shops: number | null
}

/** One Console audit row with the names it points at. */
export type ConsoleActivityEntry = {
  audit_id: string
  occurred_at: string
  actor_kind: "operator" | "command" | "system"
  actor_id: string | null
  actor_name: string | null
  action: string
  target_kind: string | null
  target_id: string | null
  target_name: string | null
  business_id: string | null
  shop_name: string | null
  reason: string | null
  before: unknown
  after: unknown
  device_name: string | null
  client_ip: string | null
}

export type ConsoleOverview = {
  attention: ConsoleAttention
  shops: {
    waiting: number
    setup: number
    approved: number
    declined: number
    suspended: number
    failed: number
  }
  people: {
    active_day: number
    active_week: number
    active_month: number
    signed_in_now: number
  }
  signups: { this_week: number; last_week: number }
  trend: ConsoleTrendDay[]
  recent: ConsoleActivityEntry[]
  system: { backup: ConsoleBackupState; credentials_due: number }
}

export const fetchConsoleOverview = (
  days: ConsoleTrendDays,
  signal?: AbortSignal
) =>
  apiRequest<ConsoleOverview>("GET", `/api/console/overview?days=${days}`, {
    signal,
  })

function activityQuery(
  filter: ConsoleActivityFilter,
  cursor?: string,
  limit?: number
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filter))
    if (value) params.set(key, value)
  if (cursor) params.set("cursor", cursor)
  if (limit) params.set("limit", String(limit))
  const query = params.toString()
  return query ? `?${query}` : ""
}

/** Newest first, 50 at a time; `next_cursor` reads the next page. */
export const fetchConsoleActivity = (
  filter: ConsoleActivityFilter,
  cursor: string | undefined,
  limit?: number,
  signal?: AbortSignal
) =>
  apiRequest<{ entries: ConsoleActivityEntry[]; next_cursor: string | null }>(
    "GET",
    `/api/console/activity${activityQuery(filter, cursor, limit)}`,
    { signal }
  )

/**
 * The filtered Activity log as CSV text, at most 10,000 rows, with the
 * server's own columns. A failure, such as an ended session, rejects.
 */
export async function fetchConsoleActivityCsv(
  filter: ConsoleActivityFilter
): Promise<string> {
  const blob = await apiCsv(
    `/api/console/activity/export${activityQuery(filter)}`
  )
  return blob.text()
}

type ConsoleOperatorOption = {
  operator_id: string
  display_name: string
  email: string
}

export const fetchConsoleOperators = (signal?: AbortSignal) =>
  apiRequest<{ operators: ConsoleOperatorOption[] }>(
    "GET",
    "/api/console/operators",
    { signal }
  ).then((result) => result.operators)

/** Someone who cannot sign in until a wait ends or they are unlocked. */
export type ConsoleLockedPerson = {
  identity_id: string
  email: string
  display_name: string
  code_locked_until: string | null
  sign_in_blocked_until: string | null
  shops: string[]
}

export type ConsoleSignedInShop = {
  business_id: string
  shop_name: string
  internal: boolean
  people: number
  sessions: number
}

type ConsoleSignInWatch = {
  locked: ConsoleLockedPerson[]
  signed_in: ConsoleSignedInShop[]
  /** Wrong Console sign-ins in the last 24 hours. */
  console_failed_day: number
}

export const fetchConsoleSignIns = (signal?: AbortSignal) =>
  apiRequest<ConsoleSignInWatch>("GET", "/api/console/sign-ins", { signal })

/** Needs a recent code. Ends every session in the shop; the owners are told. */
export const signOutConsoleShop = (
  businessId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ sessions_ended: number }>(
    "POST",
    shopPath(businessId, "sign-out"),
    { body: action }
  )

// ---------------------------------------------------------------------------
// Email and System

export type ConsoleMailMode = "resend" | "local" | "off"
type ConsoleBudget = { used: number; limit: number }

/** One kind of email over the last 7 days. */
export type ConsoleEmailPurpose = {
  purpose: string
  sent: number
  waiting: number
  failed: number
}

/** An email that could not be sent; the shop is where to send a new link. */
export type ConsoleFailedEmail = {
  id: string
  purpose: string
  recipient: string
  status: "dead" | "expired"
  attempts: number
  last_error: string | null
  created_at: string
  business_id: string | null
  shop_name: string | null
}

export type ConsoleEmailView = {
  mail: ConsoleMailMode
  /** Every email sent in the last 24 hours, of the shared daily quota. */
  quota: ConsoleBudget
  /** Staff notices in the last 24 hours, of their own budget. */
  staff: ConsoleBudget
  shop_share: number
  pending: number
  oldest_pending_at: string | null
  by_purpose: ConsoleEmailPurpose[]
  staff_shops: { business_id: string; shop_name: string; used: number }[]
  failed: ConsoleFailedEmail[]
}

export const fetchConsoleEmail = (signal?: AbortSignal) =>
  apiRequest<ConsoleEmailView>("GET", "/api/console/email", { signal })

export const CONSOLE_SUPPORT_SHOWS = ["open", "done", "all"] as const
export type ConsoleSupportShow = (typeof CONSOLE_SUPPORT_SHOWS)[number]
export type ConsoleSupportTopic = "question" | "problem" | "account" | "idea"

/** One message a shop's person sent from Settings › Contact support. */
export type ConsoleSupportRequest = {
  request_id: string
  topic: ConsoleSupportTopic
  message: string
  page: string
  created_at: string
  done_at: string | null
  done_by_name: string | null
  business_id: string
  shop_name: string
  sender_name: string
  sender_email: string
}

/** Open requests first, newest first, at most 200. */
export const fetchConsoleSupport = (
  show: ConsoleSupportShow,
  signal?: AbortSignal
) =>
  apiRequest<{ requests: ConsoleSupportRequest[] }>(
    "GET",
    `/api/console/support?show=${show}`,
    { signal }
  ).then((result) => result.requests)

/** Marks a request answered; `done` is false when it already was. */
export const markConsoleSupportDone = (
  requestId: string,
  idempotencyKey: string
) =>
  apiRequest<{ done: boolean }>(
    "POST",
    `/api/console/support/${encodeURIComponent(requestId)}/done`,
    { body: { idempotency_key: idempotencyKey } }
  )

/** Sends a test email to the signed-in operator. */
export const sendConsoleTestEmail = (idempotencyKey: string) =>
  apiRequest<{ sent_to: string }>("POST", "/api/console/email/test", {
    body: { idempotency_key: idempotencyKey },
  })

export type ConsoleBackupState =
  | "not_set"
  | "missing"
  | "unreadable"
  | "failed"
  | "late"
  | "ok"

export type ConsoleCredentialLevel = "ok" | "soon" | "urgent" | "expired"

export type ConsoleSystemView = {
  /** Null outside a packaged release. */
  release: { name: string | null; commit: string | null }
  data: { control_applied: number; control_latest: number; shop_latest: number }
  database_bytes: number
  jobs: {
    email_pending: number
    email_oldest_pending_at: string | null
    totals_last_day: string | null
  }
  services: {
    mail: ConsoleMailMode
    google_sign_in: boolean
    registration_open: boolean
    approver_email: boolean
    document_renderer: boolean
  }
  backup: {
    state: ConsoleBackupState
    finished_at: string | null
    size_bytes: number | null
  }
  credentials: {
    key: string
    expires_on: string
    days_left: number
    level: ConsoleCredentialLevel
  }[]
}

export const fetchConsoleSystem = (signal?: AbortSignal) =>
  apiRequest<ConsoleSystemView>("GET", "/api/console/system", { signal })

// ---------------------------------------------------------------------------
// Sign-up and access, announcements and the team (CON-8)

type ConsoleSignupSettings = {
  signup_open: boolean
  google_signup_open: boolean
  approval_required: boolean
  /** Null: every country. */
  allowed_countries: string[] | null
  blocked_email_domains: string[]
  maintenance_starts_at: string | null
  maintenance_ends_at: string | null
  version: number
  updated_at: string | null
  updated_by_name: string | null
}

export type ConsoleSignupView = {
  settings: ConsoleSignupSettings
  /** What the server's own configuration allows. */
  server: {
    registration_enabled: boolean
    email_configured: boolean
    google_configured: boolean
  }
  /** Sign-up as people see it now: the server and these settings. */
  signup_open: boolean
  google_signup_open: boolean
  in_maintenance: boolean
}

export type ConsoleSignupWrite = Omit<
  ConsoleSignupSettings,
  "version" | "updated_at" | "updated_by_name"
>

/** Matches `BLOCKED_DOMAINS_LIMIT` in `auth/console/settings.rs`. */
export const CONSOLE_BLOCKED_DOMAINS_MAX = 500
/** Matches `MAINTENANCE_LIMIT_HOURS`. */
export const CONSOLE_MAINTENANCE_MAX_HOURS = 72

export const fetchConsoleSignup = (signal?: AbortSignal) =>
  apiRequest<ConsoleSignupView>("GET", "/api/console/settings", { signal })

/** Needs a recent code; a stale version answers 409. */
export const updateConsoleSignup = (
  settings: ConsoleSignupWrite,
  expectedVersion: number,
  action: ConsoleTableAction
) =>
  apiRequest<{ version: number }>("PUT", "/api/console/settings", {
    body: { ...settings, expected_version: expectedVersion, ...action },
  })

export const CONSOLE_NOTICE_KINDS = ["news", "maintenance", "problem"] as const
export type ConsoleNoticeKind = (typeof CONSOLE_NOTICE_KINDS)[number]
export const CONSOLE_NOTICE_AUDIENCES = ["all", "shops", "country"] as const
export type ConsoleNoticeAudience = (typeof CONSOLE_NOTICE_AUDIENCES)[number]
/** Matches `checked_title` and `checked_body` in `announcements.rs`. */
export const CONSOLE_NOTICE_TITLE_MAX_CHARS = 120
export const CONSOLE_NOTICE_BODY_MAX_CHARS = 1000

export type ConsoleAnnouncement = {
  announcement_id: string
  kind: ConsoleNoticeKind
  audience: ConsoleNoticeAudience
  business_ids: string[]
  country_code: string | null
  title_en: string
  body_en: string
  title_ar: string
  body_ar: string
  starts_at: string
  ends_at: string | null
  dismissible: boolean
  created_by_name: string | null
  created_at: string
  ended_at: string | null
  ended_by_name: string | null
  /** People who hid it. */
  dismissed: number
}

export type ConsoleAnnouncementWrite = {
  kind: ConsoleNoticeKind
  audience: ConsoleNoticeAudience
  business_ids: string[]
  country_code: string | null
  title_en: string
  body_en: string
  title_ar: string
  body_ar: string
  /** Null: now. */
  starts_at: string | null
  ends_at: string | null
  dismissible: boolean
}

export const fetchConsoleAnnouncements = (signal?: AbortSignal) =>
  apiRequest<{ announcements: ConsoleAnnouncement[] }>(
    "GET",
    "/api/console/announcements",
    { signal }
  )

/** Needs a recent code. */
export const createConsoleAnnouncement = (
  announcement: ConsoleAnnouncementWrite,
  action: ConsoleTableAction
) =>
  apiRequest<{ announcement_id: string }>(
    "POST",
    "/api/console/announcements",
    { body: { ...announcement, ...action } }
  )

/** Needs a recent code. The announcement stays in the list. */
export const endConsoleAnnouncement = (
  announcementId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ ended_at: string }>(
    "POST",
    `/api/console/announcements/${encodeURIComponent(announcementId)}/end`,
    { body: action }
  )

export type ConsoleRole = ConsoleOperator["role"]
export const CONSOLE_ROLES: readonly ConsoleRole[] = [
  "super_admin",
  "support",
  "viewer",
]

export type ConsoleTeamMember = {
  operator_id: string
  email: string
  display_name: string
  role: ConsoleRole
  status: "pending" | "active" | "disabled"
  has_authenticator: boolean
  created_at: string
  last_sign_in_at: string | null
}

export const fetchConsoleTeam = (signal?: AbortSignal) =>
  apiRequest<{ members: ConsoleTeamMember[] }>("GET", "/api/console/team", {
    signal,
  })

const teamPath = (operatorId: string, action: string) =>
  `/api/console/team/${encodeURIComponent(operatorId)}/${action}`

/** Needs a recent code. They get a setup link by email. */
export const inviteConsoleMember = (
  member: { email: string; display_name: string; role: ConsoleRole },
  action: ConsoleTableAction
) =>
  apiRequest<{ operator_id: string }>("POST", "/api/console/team", {
    body: { ...member, ...action },
  })

/** Needs a recent code. Never your own account. */
export const setConsoleMemberRole = (
  operatorId: string,
  role: ConsoleRole,
  action: ConsoleTableAction
) =>
  apiRequest<{ role: ConsoleRole }>("POST", teamPath(operatorId, "role"), {
    body: { role, ...action },
  })

/** Needs a recent code. Ends their sessions and open links. */
export const disableConsoleMember = (
  operatorId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ status: "disabled" }>("POST", teamPath(operatorId, "disable"), {
    body: action,
  })

/** Needs a recent code. Without a password and authenticator they get a new setup link. */
export const enableConsoleMember = (
  operatorId: string,
  action: ConsoleTableAction
) =>
  apiRequest<{ status: "active" | "pending" }>(
    "POST",
    teamPath(operatorId, "enable"),
    { body: action }
  )

// ---------------------------------------------------------------------------
// The operator's own account

export type ConsoleLocale = "en" | "ar"
export type ConsoleTheme = "system" | "light" | "dark"

export type ConsoleOperator = {
  operator_id: string
  email: string
  display_name: string
  role: "super_admin" | "support" | "viewer"
  locale: ConsoleLocale
  time_zone: string
  theme: ConsoleTheme
  /** Changes with the photo; null without one. */
  photo_version: string | null
  session_expires_at: string
  stepped_up_until: string | null
  /** Console email can send; changing the email needs it. */
  mail_available: boolean
  /** Which Console emails the operator gets. */
  notifications: ConsoleNotifications
}

export type ConsoleNotifications = {
  /** A shop asked for approval. */
  new_shop: boolean
  /** A shop has waited 24 hours. */
  long_wait: boolean
  /** Emails could not be sent. */
  failed_email: boolean
  /** A morning summary of the day before. */
  daily_summary: boolean
}

export const updateConsoleNotifications = (
  patch: Partial<ConsoleNotifications>
) =>
  apiRequest<ConsoleNotifications>(
    "PATCH",
    "/api/console/account/notifications",
    { body: patch }
  )

/** Matches the `console_operators_display_name_valid` check. */
export const CONSOLE_NAME_MAX_CHARS = 120

/** A right password without a code answers `two_factor_required`. */
export const signInToConsole = (body: {
  email: string
  password: string
  code?: string
}) =>
  apiRequest<void>("POST", "/api/console/auth/sign-in", {
    body,
    skipCsrf: true,
  })

export const signOutOfConsole = () =>
  apiRequest<void>("POST", "/api/console/auth/sign-out")

/** A fresh code; protected actions are open for 10 minutes after it. */
export const stepUpConsole = (code: string) =>
  apiRequest<{ stepped_up_until: string | null }>(
    "POST",
    "/api/console/auth/step-up",
    { body: { code } }
  )

export type ConsoleSetupView = {
  email: string
  display_name: string
  /** After an authenticator reset: enter the password, not a new one. */
  password_set: boolean
}

export type ConsoleNewAuthenticator = { secret: string; otpauth_uri: string }

// Setup and email links work signed out, so they send no CSRF token.
export const inspectConsoleSetup = (token: string) =>
  apiRequest<ConsoleSetupView>("POST", "/api/console/auth/setup/inspect", {
    body: { token },
    skipCsrf: true,
  })

export const chooseConsoleSetupPassword = (
  token: string,
  password: { password: string } | { current_password: string }
) =>
  apiRequest<ConsoleNewAuthenticator>(
    "POST",
    "/api/console/auth/setup/password",
    { body: { token, ...password }, skipCsrf: true }
  )

export const finishConsoleSetup = (token: string, code: string) =>
  apiRequest<{ recovery_codes: string[] }>(
    "POST",
    "/api/console/auth/setup/finish",
    { body: { token, code }, skipCsrf: true }
  )

export const confirmConsoleEmail = (token: string) =>
  confirmOnce(token, () =>
    apiRequest<void>("POST", "/api/console/auth/confirm-email", {
      body: { token },
      skipCsrf: true,
    })
  )

/** An expired or used setup or email link. */
export function consoleLinkInvalid(error: unknown): boolean {
  return (
    error instanceof ApiRequestError && error.code === "console_link_invalid"
  )
}

/** A wrong current password keeps the session (`422`). */
export function currentPasswordWrong(error: unknown): boolean {
  return (
    error instanceof ApiRequestError && error.code === "current_password_wrong"
  )
}

export type ConsoleProfilePatch = Partial<
  Pick<ConsoleOperator, "display_name" | "locale" | "time_zone" | "theme">
>

export const updateConsoleProfile = (patch: ConsoleProfilePatch) =>
  apiRequest<void>("PATCH", "/api/console/account/profile", { body: patch })

/** The photo's address; the version makes browsers fetch a new one. */
export function consolePhotoUrl(version: string | null): string | undefined {
  return version
    ? `/api/console/account/photo?v=${encodeURIComponent(version)}`
    : undefined
}

export const setConsolePhoto = (bytesBase64: string, mime: string) =>
  apiRequest<void>("PUT", "/api/console/account/photo", {
    body: { bytes_base64: bytesBase64, mime },
  })

export const removeConsolePhoto = () =>
  apiRequest<void>("DELETE", "/api/console/account/photo")

/** Sends a link to the new address; the email changes once it is opened. */
export const changeConsoleEmail = (newEmail: string, currentPassword: string) =>
  apiRequest<void>("POST", "/api/console/account/email", {
    body: { new_email: newEmail, current_password: currentPassword },
  })

type ConsoleDeviceSession = {
  session_id: string
  device_name: string | null
  client_ip: string | null
  created_at: string
  last_seen_at: string
  expires_at: string
  current: boolean
}

export type ConsoleSignInEvent = {
  action: "sign_in" | "sign_in.failed" | "sign_out"
  occurred_at: string
  device_name: string | null
  client_ip: string | null
}

export type ConsoleSecurity = {
  password_set_at: string | null
  authenticator: {
    enabled_at: string | null
    recovery_codes_left: number
    locked_until: string | null
    replacing: boolean
  }
  sessions: ConsoleDeviceSession[]
  history: ConsoleSignInEvent[]
  stepped_up_until: string | null
}

export const fetchConsoleSecurity = (signal?: AbortSignal) =>
  apiRequest<ConsoleSecurity>("GET", "/api/console/account/security", {
    signal,
  })

/** Ends every session, this one too. */
export const changeConsolePassword = (
  currentPassword: string,
  newPassword: string
) =>
  apiRequest<void>("POST", "/api/console/account/password", {
    body: { current_password: currentPassword, new_password: newPassword },
  })

/** Needs a recent code. The old app keeps working until the new one's code. */
export const startConsoleAuthenticator = () =>
  apiRequest<ConsoleNewAuthenticator>(
    "POST",
    "/api/console/account/authenticator/start"
  )

/** Ends every session, this one too. */
export const confirmConsoleAuthenticator = (code: string) =>
  apiRequest<void>("POST", "/api/console/account/authenticator/confirm", {
    body: { code },
  })

/** Needs a recent code. The old codes stop working. */
export const replaceConsoleRecoveryCodes = () =>
  apiRequest<{ recovery_codes: string[] }>(
    "POST",
    "/api/console/account/recovery-codes"
  )

export const signOutOtherConsoleSessions = () =>
  apiRequest<{ ended: number }>(
    "POST",
    "/api/console/account/sessions/sign-out-others"
  )

export const signOutConsoleSession = (sessionId: string) =>
  apiRequest<void>(
    "DELETE",
    `/api/console/account/sessions/${encodeURIComponent(sessionId)}`
  )

/** How often the Console pages reread the list or one shop. */
export const CONSOLE_PAGE_REFRESH_MS = 30_000
/** How often the Console rereads the waiting count while it is open. */
const CONSOLE_SUMMARY_REFRESH_MS = 60_000

function summaryQuery(enabled: boolean) {
  return queryOptions({
    queryKey: consoleKeys.summary,
    queryFn: ({ signal }) => fetchConsoleSummary(signal),
    enabled,
    retry: false,
  })
}

/**
 * Keeps the waiting count fresh. The Console frame mounts this once, so the
 * count on the sidebar's Approvals is reread every minute and on window
 * focus while the Console is open. The shop app never calls it. A 404 stops
 * the poll and rereads `me`, so an ended session shows sign-in.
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
    if (gone) void queryClient.invalidateQueries({ queryKey: consoleKeys.me })
  }, [gone, queryClient])
}

/**
 * The number of shops waiting, as the Console's poll last read it. Reading it
 * starts no poll of its own; it reads once only when nothing fresh is there.
 */
export function useConsoleWaiting(enabled: boolean): number {
  const summary = useQuery({
    ...summaryQuery(enabled),
    staleTime: CONSOLE_SUMMARY_REFRESH_MS,
    refetchOnWindowFocus: false,
  })
  // After a 404 the last count is stale: the session ended.
  if (!enabled || consoleGone(summary.error)) return 0
  return summary.data?.waiting ?? 0
}
