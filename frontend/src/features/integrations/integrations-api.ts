import { queryOptions } from "@tanstack/react-query"

import { settingsDataRetry } from "@/features/settings/settings-states-model"
import { apiRequest } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"

import type { ConnectRequest } from "./connect-request"

/**
 * Settings › Integrations (`docs/specs/integrations.md`). A secret, an
 * incoming address and a password are passed straight between their call and
 * the open sheet: never a mutation's variables, never kept in a query.
 */

/** An API key, or an app with a client ID and secret. */
export type AppKind = "key" | "client"

export type IntegrationApp = {
  /** The client ID of a `client` app. */
  app_id: string
  kind: AppKind
  name: string
  scopes: string[]
  redirect_uris: string[]
  last4: string | null
  /** While the secret before the newest one still works. */
  previous_ends_at: string | null
  expires_at: string | null
  last_used_at: string | null
  created_by_name: string
  created_at: string
}

export type Webhook = {
  endpoint_id: string
  /** The connected app that asked for it, when one did. */
  app_name: string | null
  name: string
  url: string
  events: string[]
  header_names: string[]
  /** `stopped` when Kawave stopped it. */
  status: "on" | "off" | "stopped"
  stopped_reason: string | null
  failing_since: string | null
  last_success_at: string | null
  previous_ends_at: string | null
  created_at: string
}

export type CheckKind =
  | "standard"
  | "stripe"
  | "signed_body"
  | "header"
  | "address"

export type IncomingHook = {
  hook_id: string
  name: string
  address_last4: string
  check_kind: CheckKind
  check_header: string | null
  check_encoding: "hex" | "base64" | null
  /** Whether the secret the check needs is saved. */
  ready: boolean
  status: "on" | "off"
  last_received_at: string | null
  refused_count: number
  last_refused_at: string | null
  last_refused_for: string | null
  created_at: string
}

export type IntegrationsPage = {
  apps: IntegrationApp[]
  webhooks: Webhook[]
  incoming: IncomingHook[]
  /** What can be announced, in the order to show it. */
  events: { name: string; access: string }[]
  api_url: string
  /** Whether webhooks, both ways, can be used on this Kawave. */
  webhooks_ready: boolean
}

export type Delivery = {
  delivery_id: string
  event_id: string
  event_type: string
  status: "waiting" | "sending" | "sent" | "failed"
  attempts: number
  next_try_at: string | null
  last_tried_at: string | null
  response_status: number | null
  problem: string | null
  duration_ms: number | null
  created_at: string
}

export type DeliveryDetail = Delivery & {
  body: string | null
  response_text: string | null
}

export type IncomingEvent = {
  id: string
  address_id: string
  address_name: string
  type: string | null
  received_at: string
}

export type IncomingEventDetail = IncomingEvent & {
  content_type: string
  body: unknown
}

/** The current password, where a change needs it. */
export type Proof = { current_password: string }

const BASE = "/api/integrations"
const at = (...parts: string[]) =>
  [BASE, ...parts.map(encodeURIComponent)].join("/")
const send = <T>(path: string, body: object = {}) =>
  apiRequest<T>("POST", path, { body })

/** Kept here, not in `lib/query-keys.ts`, so start-up stays small. */
export const integrationsKey = () => businessQueryKey(["integrations"] as const)

export const integrationsQuery = () =>
  queryOptions({
    queryKey: [...integrationsKey(), "page"] as const,
    queryFn: ({ signal }) =>
      apiRequest<IntegrationsPage>("GET", BASE, { signal }),
    retry: settingsDataRetry,
  })

/** A try is on its way: the list reads itself again until it is settled. */
export const isMoving = (delivery: Delivery) =>
  delivery.status === "sending" ||
  (delivery.status === "waiting" &&
    Date.parse(delivery.next_try_at ?? "") <= Date.now())

export const deliveriesQuery = (webhookId: string) =>
  queryOptions({
    queryKey: [...integrationsKey(), "deliveries", webhookId] as const,
    queryFn: ({ signal }) =>
      apiRequest<Delivery[]>("GET", at("webhooks", webhookId, "deliveries"), {
        signal,
      }),
    refetchInterval: (query) =>
      query.state.data?.some(isMoving) ? 2_000 : 15_000,
  })

export const deliveryQuery = (delivery: Delivery) =>
  queryOptions({
    queryKey: [
      ...integrationsKey(),
      "delivery",
      delivery.delivery_id,
      delivery.status,
      delivery.attempts,
    ] as const,
    queryFn: ({ signal }) =>
      apiRequest<DeliveryDetail>(
        "GET",
        at("deliveries", delivery.delivery_id),
        { signal }
      ),
  })

export const incomingEventsQuery = (hookId: string) =>
  queryOptions({
    queryKey: [...integrationsKey(), "incoming", hookId] as const,
    queryFn: ({ signal }) =>
      apiRequest<IncomingEvent[]>("GET", at("incoming", hookId, "events"), {
        signal,
      }),
    refetchInterval: 15_000,
  })

export const incomingEventQuery = (eventId: string) =>
  queryOptions({
    queryKey: [...integrationsKey(), "incoming-event", eventId] as const,
    queryFn: ({ signal }) =>
      apiRequest<IncomingEventDetail>("GET", at("incoming-events", eventId), {
        signal,
      }),
    staleTime: Infinity,
  })

export type AppInput = {
  name: string
  scopes: string[]
  redirect_uris: string[]
}
type MadeApp = { app: IntegrationApp; secret: string }

export const createApp = (
  input: AppInput & { kind: AppKind; expires_in_days: number | null },
  proof: Proof
) => send<MadeApp>(at("apps"), { ...input, proof })

export const updateApp = (id: string, input: AppInput, proof?: Proof) =>
  send<IntegrationApp>(at("apps", id, "update"), { ...input, proof })

export const newAppSecret = (id: string, keep_earlier: boolean, proof: Proof) =>
  send<MadeApp>(at("apps", id, "new-secret"), { keep_earlier, proof })

export const removeApp = (id: string) =>
  send<IntegrationsPage>(at("apps", id, "remove"))

export type HeaderInput = { name: string; value: string }
export type WebhookInput = {
  name: string
  url: string
  events: string[]
  /** Left out, the saved headers stay as they are. */
  headers?: HeaderInput[]
}
type MadeWebhook = { webhook: Webhook; secret: string }

export const createWebhook = (input: WebhookInput, proof: Proof) =>
  send<MadeWebhook>(at("webhooks"), { ...input, proof })

export const updateWebhook = (id: string, input: WebhookInput, proof?: Proof) =>
  send<Webhook>(at("webhooks", id, "update"), { ...input, proof })

export const turnWebhook = (id: string, on: boolean) =>
  send<Webhook>(at("webhooks", id, "turn"), { on })

export const newWebhookSecret = (
  id: string,
  keep_earlier: boolean,
  proof: Proof
) =>
  send<MadeWebhook>(at("webhooks", id, "new-secret"), { keep_earlier, proof })

export const removeWebhook = (id: string) =>
  send<IntegrationsPage>(at("webhooks", id, "remove"))

export const testWebhook = (id: string, event?: string) =>
  send<DeliveryDetail>(at("webhooks", id, "test"), event ? { event } : {})

export const sendAgain = (deliveryId: string) =>
  send<DeliveryDetail>(at("deliveries", deliveryId, "send-again"))

export type IncomingInput = {
  name: string
  check: {
    kind: CheckKind
    header?: string
    encoding?: "hex" | "base64"
  }
  /** Left out: added later, or kept as it is. */
  secret?: string
}
type MadeIncoming = { incoming: IncomingHook; address: string }

export const createIncoming = (input: IncomingInput, proof: Proof) =>
  send<MadeIncoming>(at("incoming"), { ...input, proof })

export const updateIncoming = (
  id: string,
  input: IncomingInput,
  proof?: Proof
) => send<IncomingHook>(at("incoming", id, "update"), { ...input, proof })

export const turnIncoming = (id: string, on: boolean) =>
  send<IncomingHook>(at("incoming", id, "turn"), { on })

export const newIncomingAddress = (id: string, proof: Proof) =>
  send<MadeIncoming>(at("incoming", id, "new-address"), { proof })

export const removeIncoming = (id: string) =>
  send<IntegrationsPage>(at("incoming", id, "remove"))

export type ConnectQuestion = {
  name: string
  shop: string
  scopes: string[]
  /** The site the browser goes back to. */
  returns_to: string
  /** Set when the app asked for what it cannot have: go there at once. */
  refused: string | null
}

export const connectQuery = (asked: ConnectRequest) =>
  queryOptions({
    queryKey: [...integrationsKey(), "connect", asked] as const,
    queryFn: ({ signal }) =>
      apiRequest<ConnectQuestion>(
        "GET",
        `${at("connect")}?${new URLSearchParams(asked)}`,
        { signal }
      ),
    retry: settingsDataRetry,
    staleTime: 0,
  })

export const answerConnect = (asked: ConnectRequest, allow: boolean) =>
  send<{ address: string }>(at("connect"), { allow, asked })
