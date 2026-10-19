import {
  addMoney,
  isMoneyString,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  sumMoney,
} from "@/lib/money"
import type { ReconciliationSource } from "@/lib/types"

/** Qatar notes and coins. Counts stay local and only fill the counted amount. */
export const TILL_NOTE_VALUES = [
  "0.25",
  "0.50",
  "1.00",
  "5.00",
  "10.00",
  "50.00",
  "100.00",
  "200.00",
  "500.00",
] as const

const METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  cash_movement: "Cash in or out",
  card: "Card",
  card_terminal: "Card",
  bank: "Bank transfer",
  on_account: "On account",
}

/** Canonical QAR, zero or more. Empty, negative and partial amounts are rejected. */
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
  if (difference === "0.00") return { tone: "none" }
  if (difference.startsWith("-")) {
    return { tone: "short", amount: difference.slice(1) }
  }
  return { tone: "over", amount: difference }
}

/** True when a note or coin count is filled in but is not a whole number. */
export function noteCountsInvalid(counts: Record<string, string>): boolean {
  return TILL_NOTE_VALUES.some((value) => {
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
  for (const value of TILL_NOTE_VALUES) {
    const trimmed = (counts[value] ?? "").trim()
    if (!trimmed) continue
    if (!/^\d{1,6}$/.test(trimmed)) return null
    touched = true
    if (trimmed === "0") continue
    parts.push(multiplyMoneyByQuantity(value, trimmed))
  }
  if (!touched) return null
  return parts.length === 0 ? "0.00" : sumMoney(parts)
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
      cashIn: "0.00",
      cashOut: "0.00",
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
