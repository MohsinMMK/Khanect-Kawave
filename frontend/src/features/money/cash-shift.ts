import {
  addMoney,
  isMoneyString,
  moneyEqual,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  sumMoney,
  zeroMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import type { ReconciliationSource } from "@/lib/types"

/**
 * Common notes and coins per shop currency (owner decision N5, 30 Oct 2026),
 * each written at that currency's minor units. Counts stay local and only
 * fill the counted amount. A currency without a list has no note counter.
 */
const TILL_NOTES: Readonly<Record<string, readonly string[]>> = {
  QAR: [
    "0.25",
    "0.50",
    "1.00",
    "5.00",
    "10.00",
    "50.00",
    "100.00",
    "200.00",
    "500.00",
  ],
  SAR: [
    "0.25",
    "0.50",
    "1.00",
    "2.00",
    "5.00",
    "10.00",
    "50.00",
    "100.00",
    "200.00",
    "500.00",
  ],
  AED: [
    "0.25",
    "0.50",
    "1.00",
    "5.00",
    "10.00",
    "20.00",
    "50.00",
    "100.00",
    "200.00",
    "500.00",
    "1000.00",
  ],
  KWD: [
    "0.005",
    "0.010",
    "0.020",
    "0.050",
    "0.100",
    "0.250",
    "0.500",
    "1.000",
    "5.000",
    "10.000",
    "20.000",
  ],
  BHD: [
    "0.005",
    "0.010",
    "0.025",
    "0.050",
    "0.100",
    "0.500",
    "1.000",
    "5.000",
    "10.000",
    "20.000",
  ],
  OMR: [
    "0.005",
    "0.010",
    "0.025",
    "0.050",
    "0.100",
    "0.500",
    "1.000",
    "5.000",
    "10.000",
    "20.000",
    "50.000",
  ],
  USD: [
    "0.01",
    "0.05",
    "0.10",
    "0.25",
    "1.00",
    "5.00",
    "10.00",
    "20.00",
    "50.00",
    "100.00",
  ],
  EUR: [
    "0.01",
    "0.02",
    "0.05",
    "0.10",
    "0.20",
    "0.50",
    "1.00",
    "2.00",
    "5.00",
    "10.00",
    "20.00",
    "50.00",
    "100.00",
    "200.00",
  ],
  GBP: [
    "0.01",
    "0.02",
    "0.05",
    "0.10",
    "0.20",
    "0.50",
    "1.00",
    "2.00",
    "5.00",
    "10.00",
    "20.00",
    "50.00",
  ],
  INR: [
    "1.00",
    "2.00",
    "5.00",
    "10.00",
    "20.00",
    "50.00",
    "100.00",
    "200.00",
    "500.00",
  ],
  PKR: [
    "1.00",
    "2.00",
    "5.00",
    "10.00",
    "20.00",
    "50.00",
    "100.00",
    "500.00",
    "1000.00",
    "5000.00",
  ],
  JPY: ["1", "5", "10", "50", "100", "500", "1000", "5000", "10000"],
}

/**
 * The shop currency's notes and coins, or null when it has no list or the
 * list does not fit the shop's minor units; staff then type the total.
 */
export function tillNoteValues(): readonly string[] | null {
  const values = TILL_NOTES[shopCurrency()]
  if (!values || values.some((value) => parseStaffMoney(value) !== value)) {
    return null
  }
  return values
}

/**
 * The five largest notes of the shop currency for Sell's quick cash buttons
 * (QAR 10, 50, 100, 200, 500), or none when the currency has no list.
 */
export function quickCashNotes(): readonly string[] {
  return tillNoteValues()?.slice(-5) ?? []
}

const METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  cash_movement: "Bank deposit or withdrawal",
  card: "Card",
  card_terminal: "Card",
  bank: "Bank transfer",
  bank_transfer: "Bank transfer",
  on_account: "On account",
  tip_payout: "Tips paid out",
}

/** Canonical shop-currency amount, zero or more. Empty, negative and partial amounts are rejected. */
export function nonnegativeMoney(value: string): string | null {
  const parsed = parseStaffMoney(value)
  if (!parsed || parsed.startsWith("-")) return null
  return parsed
}

type ClosedTillSummary = {
  expected: string
  counted: string
  difference: string
}

function moneyFigure(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return isMoneyString(trimmed) ? trimmed : null
}

/**
 * A close succeeded only when this session is closed and the three saved
 * figures are money. Anything else stays an uncertain result.
 */
export function closedTillSummary(
  session:
    | {
        id?: string
        status?: string
        expected_cash?: string | null
        counted_cash?: string | null
        variance_amount?: string | null
      }
    | null
    | undefined,
  sessionId: string
): ClosedTillSummary | null {
  if (!session || session.id !== sessionId || session.status !== "closed")
    return null
  const expected = moneyFigure(session.expected_cash)
  const counted = moneyFigure(session.counted_cash)
  const difference = moneyFigure(session.variance_amount)
  if (!expected || !counted || !difference) return null
  return { expected, counted, difference }
}

export function plainMethod(method: string): string {
  return METHOD_LABELS[method] ?? "Other"
}

function methodIsShopWide(method: string): boolean {
  return method === "card" || method === "card_terminal"
}

export function plainDirection(direction: string): string {
  if (direction === "in") return "In"
  if (direction === "out") return "Out"
  return "Other"
}

export function plainAvailability(status: string): string {
  if (status === "pending") return "Not available yet"
  if (status === "available") return "Available"
  return "Unavailable"
}

export function differenceKind(
  difference: string
): { tone: "none" } | { tone: "over" | "short"; amount: string } {
  if (moneyEqual(difference, zeroMoney())) return { tone: "none" }
  if (difference.startsWith("-")) {
    return { tone: "short", amount: difference.slice(1) }
  }
  return { tone: "over", amount: difference }
}

/** True when a note or coin count is filled in but is not a whole number. */
export function noteCountsInvalid(counts: Record<string, string>): boolean {
  return (tillNoteValues() ?? []).some((value) => {
    const trimmed = (counts[value] ?? "").trim()
    return trimmed.length > 0 && !/^\d{1,6}$/.test(trimmed)
  })
}

/**
 * Sum of note and coin counts. `null` when a count is not a whole number,
 * or when every field is still blank (so a typed total is left alone).
 */
export function noteTotal(counts: Record<string, string>): string | null {
  let touched = false
  const parts: string[] = []
  for (const value of tillNoteValues() ?? []) {
    const trimmed = (counts[value] ?? "").trim()
    if (!trimmed) continue
    if (!/^\d{1,6}$/.test(trimmed)) return null
    touched = true
    if (trimmed === "0") continue
    parts.push(multiplyMoneyByQuantity(value, trimmed))
  }
  if (!touched) return null
  return parts.length === 0 ? zeroMoney() : sumMoney(parts)
}

export function totalsByMethod(
  sources: ReconciliationSource[]
): { label: string; shopWide: boolean; cashIn: string; cashOut: string }[] {
  const groups = new Map<
    string,
    { shopWide: boolean; cashIn: string; cashOut: string }
  >()
  for (const source of sources) {
    if (!isMoneyString(source.amount)) continue
    const label = plainMethod(source.method)
    const current = groups.get(label) ?? {
      shopWide: false,
      cashIn: zeroMoney(),
      cashOut: zeroMoney(),
    }
    current.shopWide = current.shopWide || methodIsShopWide(source.method)
    if (source.direction === "in") {
      current.cashIn = addMoney(current.cashIn, source.amount)
    } else if (source.direction === "out") {
      current.cashOut = addMoney(current.cashOut, source.amount)
    }
    groups.set(label, current)
  }
  return [...groups.entries()].map(([label, totals]) => ({ label, ...totals }))
}
