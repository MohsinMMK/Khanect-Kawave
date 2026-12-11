import { parseStaffMoney } from "@/lib/money"

/** The checkout's questions, in order; Done is the posted sale itself. */
export const CHECKOUT_STAGES = ["customer", "payment", "amount"] as const

export type CheckoutStage = (typeof CHECKOUT_STAGES)[number]

export const CHECKOUT_STEPS = [
  { id: "customer", label: "Customer" },
  { id: "payment", label: "Payment" },
  { id: "amount", label: "Amount" },
  { id: "done", label: "Done" },
] as const

/**
 * Where the checkout starts. A sale that already knows its customer, and an
 * order in a shop with tables or takeaway, has nothing to ask first: the
 * customer stays one tap away on the bill.
 */
export function checkoutFirstStage({
  customerChosen,
  tableService,
}: {
  customerChosen: boolean
  tableService: boolean
}): CheckoutStage {
  return customerChosen || tableService ? "payment" : "customer"
}

/** The question before this one, or null when Back leaves for the cart. */
export function checkoutStageBefore(
  stage: CheckoutStage,
  first: CheckoutStage
): CheckoutStage | null {
  const index = CHECKOUT_STAGES.indexOf(stage)
  return index > CHECKOUT_STAGES.indexOf(first)
    ? CHECKOUT_STAGES[index - 1]
    : null
}

/** The earlier of two questions. */
export function earlierCheckoutStage(
  left: CheckoutStage,
  right: CheckoutStage
): CheckoutStage {
  return CHECKOUT_STAGES.indexOf(left) <= CHECKOUT_STAGES.indexOf(right)
    ? left
    : right
}

/** How many round amounts the cash question offers besides Exact. */
const CASH_SUGGESTIONS = 3

/**
 * What a customer is likely to hand over for this amount: it rounded up to
 * each of the shop's notes, from the smallest, always with the largest note.
 * None when the shop's currency has no note list.
 */
export function suggestedCash(
  amount: string,
  notes: readonly string[]
): string[] {
  const exact = parseStaffMoney(amount)
  if (!exact || exact.startsWith("-")) return []
  const [whole, fraction = ""] = exact.split(".")
  const hasFraction = /[1-9]/.test(fraction)
  const due = BigInt(whole) + (hasFraction ? 1n : 0n)
  const rounded = new Set<bigint>()
  for (const note of notes) {
    const [size, part = ""] = note.split(".")
    // Coins and part notes are never what is handed over for a whole sale.
    if (/[1-9]/.test(part)) continue
    const value = BigInt(size)
    if (value <= 0n) continue
    const up = ((due + value - 1n) / value) * value
    // The amount itself is Exact's.
    if (up > BigInt(whole) || hasFraction) rounded.add(up)
  }
  const amounts = [...rounded].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const offered =
    amounts.length > CASH_SUGGESTIONS
      ? [...amounts.slice(0, CASH_SUGGESTIONS - 1), amounts[amounts.length - 1]]
      : amounts
  return offered.map((value) => value.toString())
}
