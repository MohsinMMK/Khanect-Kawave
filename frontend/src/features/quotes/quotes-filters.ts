import type {
  SalesWorkKind,
  SalesWorkStage,
  SalesWorkSummary,
} from "@/lib/types"

/**
 * Stage filter values in the URL. `closed` keeps its value for saved links
 * and now holds only invoiced records; `declined` and `expired` are sent
 * quotes the customer turned down or let lapse. `waiting` (still pending,
 * not expired) and `expiring` (ending within 7 days) are the Overview's
 * waiting list and follow-up, with the same server rules as their counts.
 */
export const QUOTE_STAGE_VALUES = [
  "draft",
  "issued",
  "waiting",
  "expiring",
  "declined",
  "expired",
  "accepted",
  "partially_fulfilled",
  "closed",
  "cancelled",
] as const
export type QuoteStage = (typeof QUOTE_STAGE_VALUES)[number]

/** Stage label and the server stage it asks for. */
export const QUOTE_STAGES: readonly {
  value: QuoteStage
  label: string
  server: SalesWorkStage
}[] = [
  { value: "draft", label: "Draft", server: "draft" },
  { value: "issued", label: "Sent", server: "issued" },
  { value: "waiting", label: "Waiting on the customer", server: "waiting" },
  { value: "expiring", label: "Expiring this week", server: "expiring" },
  { value: "declined", label: "Declined", server: "declined" },
  { value: "expired", label: "Expired", server: "expired" },
  { value: "accepted", label: "Accepted", server: "accepted" },
  {
    value: "partially_fulfilled",
    label: "Partly invoiced",
    server: "partially_fulfilled",
  },
  { value: "closed", label: "Invoiced", server: "fulfilled" },
  { value: "cancelled", label: "Cancelled", server: "cancelled" },
]

/** Follow-up views of sent quotes; they are not lifecycle states. */
const FOLLOW_UP_STAGES: readonly QuoteStage[] = [
  "waiting",
  "expiring",
  "declined",
  "expired",
]

/** Board columns in order: one per lifecycle state. */
export const QUOTE_BOARD_STAGES = QUOTE_STAGES.filter(
  (stage) => !FOLLOW_UP_STAGES.includes(stage.value)
)

/** Stage choices for the page header's Filter; "all" is the cleared state. */
export const STAGE_OPTIONS: readonly { value: QuoteStage; label: string }[] =
  QUOTE_STAGES.map(({ value, label }) => ({ value, label }))

/** Type choices for the page header's Filter; "all" is the cleared state. */
export const TYPE_OPTIONS: readonly { value: SalesWorkKind; label: string }[] =
  [
    { value: "held_cart", label: "Held sales" },
    { value: "quotation", label: "Quotes" },
    { value: "sales_order", label: "Sales orders" },
  ]

export function quoteStageDefinition(stage: QuoteStage) {
  return QUOTE_STAGES.find((item) => item.value === stage) ?? QUOTE_STAGES[0]
}

export function salesWorkPartyName(row: Pick<SalesWorkSummary, "party_name">) {
  return row.party_name ?? "Walk-in customer"
}

/**
 * True when a sent quote is still waiting on the customer but its validity
 * has ended. Accepting it needs a new revision first (docs/specs/quotes.md).
 */
export function quoteExpired(
  row: Pick<SalesWorkSummary, "status" | "quote_state" | "expires_at">,
  now: Date = new Date()
): boolean {
  return (
    row.status === "issued" &&
    row.quote_state === "pending" &&
    row.expires_at !== null &&
    new Date(row.expires_at).getTime() <= now.getTime()
  )
}

/** Qatar calendar day of an instant, such as "18 Oct 2026"; "—" when absent. */
export function formatQuoteDay(instant: string | null | undefined): string {
  if (!instant || !Number.isFinite(Date.parse(instant))) return "—"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Qatar",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(instant))
}
