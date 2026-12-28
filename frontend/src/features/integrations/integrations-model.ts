import type { MessageKey, Translate } from "@/lib/i18n/i18n"
import { formatShop, formatShopDay } from "@/lib/shop-time"

import type {
  CheckKind,
  HeaderInput,
  IncomingHook,
  IncomingInput,
} from "./integrations-api"

export const NAME_MAX = 60

/** Everything an app can be let into, in the order to show it. */
export const SCOPES = [
  "sales.read",
  "stock.read",
  "customers.read",
  "customers.write",
  "payments.read",
  "purchases.read",
  "webhooks.manage",
  "incoming.read",
] as const

const KNOWN_EVENTS = [
  "sale.created",
  "sale.cancelled",
  "sale.returned",
  "quote.issued",
  "quote.approved",
  "quote.declined",
  "payment.received",
  "payment.cancelled",
  "purchase.created",
  "purchase.cancelled",
  "customer.created",
  "customer.updated",
  "item.created",
  "item.updated",
] as const

/** A code's label, or the code itself when this app is older than it. */
const labelOf =
  (prefix: string, known: readonly string[]) => (code: string, t: Translate) =>
    known.includes(code) ? t(`${prefix}.${code}` as MessageKey) : code

export const scopeLabel = labelOf("settings.integrations.access", SCOPES)
export const eventLabel = labelOf("settings.integrations.event", KNOWN_EVENTS)

/** Labels in one line, with the comma of the language they are in. */
export function listed(labels: readonly string[], t: Translate): string {
  return labels.join(t("settings.integrations.comma"))
}

/** Keeps a date in one piece inside a right-to-left sentence. */
const inOnePiece = (date: string) => `\u2068${date}\u2069`

export const shopMoment = (instant: string | null) =>
  inOnePiece(formatShop(instant))
export const shopDay = (instant: string) => inOnePiece(formatShopDay(instant))

export function scopeSummary(scopes: readonly string[], t: Translate): string {
  return listed(
    scopes.map((scope) => scopeLabel(scope, t)),
    t
  )
}

/** Adding customers includes seeing them, so both are chosen together. */
export function toggleScope(
  chosen: readonly string[],
  scope: string,
  on: boolean
): string[] {
  const next = new Set(chosen)
  if (on) next.add(scope)
  else next.delete(scope)
  if (scope === "customers.write" && on) next.add("customers.read")
  if (scope === "customers.read" && !on) next.delete("customers.write")
  return SCOPES.filter((one) => next.has(one))
}

/** The host alone: an address may carry the receiver's own secret. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host
  } catch {
    return address
  }
}

export function isWebAddress(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}

/** Non-blank lines, for a field with one address on each. */
export const linesOf = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)

// ---- what a receiver asks for ----

export type ReceiverSignIn = "saved" | "none" | "token" | "password" | "headers"

export type ReceiverDraft = {
  kind: ReceiverSignIn
  token: string
  username: string
  password: string
  headers: HeaderInput[]
}

export const emptyReceiver = (kind: ReceiverSignIn): ReceiverDraft => ({
  kind,
  token: "",
  username: "",
  password: "",
  headers: [{ name: "", value: "" }],
})

export function receiverComplete(draft: ReceiverDraft): boolean {
  switch (draft.kind) {
    case "token":
      return draft.token.trim() !== ""
    case "password":
      return draft.username.trim() !== "" && draft.password !== ""
    case "headers":
      return draft.headers.every(
        (header) => header.name.trim() !== "" && header.value.trim() !== ""
      )
    default:
      return true
  }
}

/** The headers to send; undefined keeps the saved ones. */
export function receiverHeaders(
  draft: ReceiverDraft
): HeaderInput[] | undefined {
  const authorization = (value: string) => [{ name: "Authorization", value }]
  switch (draft.kind) {
    case "saved":
      return undefined
    case "none":
      return []
    case "token":
      return authorization(`Bearer ${draft.token.trim()}`)
    case "password": {
      const pair = new TextEncoder().encode(
        `${draft.username.trim()}:${draft.password}`
      )
      return authorization(`Basic ${btoa(String.fromCharCode(...pair))}`)
    }
    case "headers":
      return draft.headers.map(({ name, value }) => ({
        name: name.trim(),
        value: value.trim(),
      }))
  }
}

// ---- how a sender proves itself ----

type Sender = {
  kind: CheckKind
  /** Fixed for a sender whose way is known; typed for the others. */
  header?: string
  encoding?: "hex" | "base64"
}

/**
 * How each sender signs, from its own documentation. GitHub and Meta sign
 * the same way.
 */
export const SENDERS = {
  standard: { kind: "standard" },
  stripe: { kind: "stripe" },
  github: {
    kind: "signed_body",
    header: "x-hub-signature-256",
    encoding: "hex",
  },
  shopify: {
    kind: "signed_body",
    header: "x-shopify-hmac-sha256",
    encoding: "base64",
  },
  woocommerce: {
    kind: "signed_body",
    header: "x-wc-webhook-signature",
    encoding: "base64",
  },
  typeform: {
    kind: "signed_body",
    header: "typeform-signature",
    encoding: "base64",
  },
  signed: { kind: "signed_body" },
  key: { kind: "header" },
  address: { kind: "address" },
} as const satisfies Record<string, Sender>

export type SenderId = keyof typeof SENDERS
export const SENDER_IDS = Object.keys(SENDERS) as SenderId[]

export function senderOf(
  hook: Pick<IncomingHook, "check_kind" | "check_header" | "check_encoding">
): SenderId {
  const known = SENDER_IDS.find((id) => {
    const sender: Sender = SENDERS[id]
    return (
      sender.kind === hook.check_kind &&
      sender.header !== undefined &&
      sender.header === hook.check_header &&
      sender.encoding === hook.check_encoding
    )
  })
  if (known) return known
  switch (hook.check_kind) {
    case "signed_body":
      return "signed"
    case "header":
      return "key"
    default:
      return hook.check_kind
  }
}

export const senderLabel = (id: SenderId, t: Translate) =>
  t(`settings.integrations.sender.${id}` as MessageKey)

/** Whether the owner types the header's name for this sender. */
export const typesHeader = (id: SenderId) => id === "signed" || id === "key"

export type IncomingDraft = {
  name: string
  sender: SenderId
  header: string
  encoding: "hex" | "base64"
  secret: string
}

export function incomingDraft(hook: IncomingHook | null): IncomingDraft {
  const sender = hook ? senderOf(hook) : "standard"
  return {
    name: hook?.name ?? "",
    sender,
    header: typesHeader(sender) ? (hook?.check_header ?? "") : "",
    encoding: hook?.check_encoding ?? "hex",
    secret: "",
  }
}

export function incomingInput(draft: IncomingDraft): IncomingInput {
  const sender: Sender = SENDERS[draft.sender]
  const secret = draft.secret.trim()
  return {
    name: draft.name.trim(),
    check: {
      kind: sender.kind,
      ...(sender.kind === "signed_body" || sender.kind === "header"
        ? { header: sender.header ?? draft.header.trim().toLowerCase() }
        : {}),
      ...(sender.kind === "signed_body"
        ? { encoding: sender.encoding ?? draft.encoding }
        : {}),
    },
    ...(secret && draft.sender !== "address" ? { secret } : {}),
  }
}

/** Whether a change alters what is believed, which needs the password. */
export function believesOther(
  hook: IncomingHook,
  input: IncomingInput
): boolean {
  return (
    input.secret !== undefined ||
    input.check.kind !== hook.check_kind ||
    (input.check.header ?? null) !== hook.check_header ||
    (input.check.encoding ?? null) !== hook.check_encoding
  )
}

const REFUSALS = [
  "no_secret",
  "no_signature",
  "wrong_signature",
  "wrong_time",
  "not_text",
]
const PROBLEMS = [
  "refused",
  "redirect",
  "gone",
  "timeout",
  "no_answer",
  "certificate",
  "not_public",
  "secret",
  "no_access",
  "turned_off",
]

const reasonLabel =
  (prefix: string, known: readonly string[]) =>
  (code: string | null, t: Translate) =>
    t(
      `${prefix}.${code && known.includes(code) ? code : "other"}` as MessageKey
    )

export const refusalLabel = reasonLabel(
  "settings.integrations.refusedFor",
  REFUSALS
)
export const problemLabel = reasonLabel(
  "settings.integrations.problem",
  PROBLEMS
)

/** JSON laid out over lines; anything else as it came. */
export function readableBody(body: unknown): string {
  if (typeof body !== "string") return JSON.stringify(body, null, 2)
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}
