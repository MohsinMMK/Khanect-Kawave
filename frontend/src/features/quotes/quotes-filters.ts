import type { SalesWorkKind, SalesWorkStatus } from "@/lib/types"

export type PlanningView = "table" | "board"
export type StageFilter =
  | "all"
  | "draft"
  | "issued"
  | "accepted"
  | "partially_fulfilled"
  | "closed"
  | "cancelled"

/** Board columns in order; each stage's label and the statuses it holds. */
export const QUOTE_STAGES: readonly {
  value: Exclude<StageFilter, "all">
  label: string
  statuses: SalesWorkStatus[]
}[] = [
  { value: "draft", label: "Draft", statuses: ["draft"] },
  { value: "issued", label: "Sent", statuses: ["issued"] },
  {
    value: "accepted",
    label: "Accepted",
    statuses: ["accepted"],
  },
  {
    value: "partially_fulfilled",
    label: "Partly invoiced",
    statuses: ["partially_fulfilled"],
  },
  // "closed" keeps its URL value for saved links; it now holds only
  // invoiced records, and cancelled records get their own stage.
  {
    value: "closed",
    label: "Invoiced",
    statuses: ["fulfilled"],
  },
  {
    value: "cancelled",
    label: "Cancelled",
    statuses: ["cancelled"],
  },
]

/** Stage choices for the page header's Filters; "all" is the cleared state. */
export const STAGE_OPTIONS: readonly {
  value: Exclude<StageFilter, "all">
  label: string
}[] = QUOTE_STAGES.map(({ value, label }) => ({ value, label }))

/** Type choices for the page header's Filters; "all" is the cleared state. */
export const TYPE_OPTIONS: readonly { value: SalesWorkKind; label: string }[] =
  [
    { value: "held_cart", label: "Held sales" },
    { value: "quotation", label: "Quotes" },
    { value: "sales_order", label: "Sales orders" },
  ]

export function stageMatches(
  status: SalesWorkStatus,
  stage: StageFilter
): boolean {
  if (stage === "all") return true
  if (stage === "closed") return status === "fulfilled"
  return status === stage
}
