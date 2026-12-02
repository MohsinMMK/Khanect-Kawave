/**
 * Splitting one table's bill between guests (P4). The sale stays one sale:
 * a split only suggests the next payment amount, and each guest's payment
 * is added like any other. Shares are worked out from what is still due, so
 * removing a payment or changing the number of ways never loses a cent.
 */
import {
  addMoney,
  compareMoney,
  moneyPositive,
  shareOfMoney,
  splitMoneyEvenly,
  subMoney,
  zeroMoney,
} from "@/lib/money"

import { lineAmount, type CartLine } from "./sale-lines"

/** The most ways a bill can be split. */
export const SPLIT_MAX_WAYS = 20

/** Ways as typed: a whole number from 2 to 20, else null. */
export function parseSplitWays(text: string): number | null {
  if (!/^\d{1,2}$/.test(text.trim())) return null
  const ways = Number(text.trim())
  return ways >= 2 && ways <= SPLIT_MAX_WAYS ? ways : null
}

/**
 * The next even share: which share it is and what is left of it once the
 * payments already added are counted against the shares in order.
 */
export function nextEvenShare({
  amountDue,
  ways,
  remaining,
}: {
  amountDue: string
  ways: number
  remaining: string
}): { number: number; amount: string } | null {
  if (!moneyPositive(remaining) || !moneyPositive(amountDue)) return null
  const paid = subMoney(amountDue, remaining)
  let reached = zeroMoney()
  const shares = splitMoneyEvenly(amountDue, ways)
  for (const [index, share] of shares.entries()) {
    reached = addMoney(reached, share)
    if (compareMoney(reached, paid) > 0) {
      return { number: index + 1, amount: subMoney(reached, paid) }
    }
  }
  return null
}

/**
 * One guest's part by the items they had: the amount due (discount, service
 * charge and tip included) in proportion to those items. When the chosen
 * items finish the bill, the guest pays exactly what is left.
 */
export function itemsShare({
  amountDue,
  lines,
  chosen,
  settled,
  remaining,
}: {
  amountDue: string
  lines: readonly CartLine[]
  /** Items this guest had. */
  chosen: ReadonlySet<string>
  /** Items already paid for in this split. */
  settled: ReadonlySet<string>
  remaining: string
}): string | null {
  if (chosen.size === 0 || !moneyPositive(remaining)) return null
  const amounts = lines.map((line) => ({
    key: line.key,
    amount: lineAmount(line),
  }))
  if (amounts.some((line) => line.amount === null)) return null
  const sum = (keys: (key: string) => boolean) =>
    amounts
      .filter((line) => keys(line.key))
      .reduce(
        (total, line) => addMoney(total, line.amount as string),
        zeroMoney()
      )
  const whole = sum(() => true)
  if (!moneyPositive(whole)) return null
  const finishes = lines.every(
    (line) => chosen.has(line.key) || settled.has(line.key)
  )
  if (finishes) return remaining
  const share = shareOfMoney(
    amountDue,
    sum((key) => chosen.has(key)),
    whole
  )
  return compareMoney(share, remaining) > 0 ? remaining : share
}
