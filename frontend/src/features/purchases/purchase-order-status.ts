export type StatusFilter =
  | "all"
  | "draft"
  | "confirmed"
  | "partial"
  | "received"
  | "cancelled"

export const ORDER_STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "draft", label: "Draft" },
  { value: "confirmed", label: "Confirmed" },
  { value: "partial", label: "Partially received" },
  { value: "received", label: "Fully received" },
  { value: "cancelled", label: "Cancelled" },
]
