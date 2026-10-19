import { moneyPositive, parseStaffMoney, sumMoney } from "@/lib/money"
import type { SettlementInput } from "@/lib/types"

export type SettlementDraft = {
  cash: string
  card: string
  terminal_reference: string
  bank: string
  on_account: string
  cash_session_id: string
}

export const EMPTY_SETTLEMENT: SettlementDraft = {
  cash: "",
  card: "",
  terminal_reference: "",
  bank: "",
  on_account: "",
  cash_session_id: "",
}

/**
 * Whether staff entered any payment. The till is left out because the
 * settlement fields pick the only open till by themselves, which is not an
 * edit a close guard should ask about.
 */
export function settlementEntered(draft: SettlementDraft): boolean {
  return [
    draft.cash,
    draft.card,
    draft.terminal_reference,
    draft.bank,
    draft.on_account,
  ].some((value) => value.trim() !== "")
}

export function buildSettlements(
  draft: SettlementDraft,
  allowOnAccount: boolean
): SettlementInput[] {
  const items: SettlementInput[] = []
  if (draft.cash.trim()) {
    items.push({
      method: "cash",
      amount: parseStaffMoney(draft.cash) ?? draft.cash.trim(),
      cash_session_id: draft.cash_session_id.trim() || null,
    })
  }
  if (draft.card.trim()) {
    items.push({
      method: "card_terminal",
      amount: parseStaffMoney(draft.card) ?? draft.card.trim(),
      terminal_reference: draft.terminal_reference.trim() || null,
    })
  }
  if (draft.bank.trim()) {
    items.push({
      method: "bank_transfer",
      amount: parseStaffMoney(draft.bank) ?? draft.bank.trim(),
    })
  }
  if (allowOnAccount && draft.on_account.trim()) {
    items.push({
      method: "on_account",
      amount: parseStaffMoney(draft.on_account) ?? draft.on_account.trim(),
    })
  }
  return items
}

export function hasValidSettlements(
  draft: SettlementDraft,
  allowOnAccount: boolean
): boolean {
  const entries = buildSettlements(draft, allowOnAccount)
  return (
    entries.length > 0 &&
    entries.every(
      (entry) =>
        moneyPositive(entry.amount) &&
        (entry.method !== "card_terminal" || Boolean(entry.terminal_reference))
    )
  )
}

export function settlementsDraftTotal(
  draft: SettlementDraft,
  allowOnAccount: boolean
) {
  const amounts = [draft.cash, draft.card, draft.bank]
  if (allowOnAccount) {
    amounts.push(draft.on_account)
  }
  const filled = amounts.map((value) => value.trim()).filter(Boolean)
  if (filled.length === 0) {
    return "0.00"
  }
  const canonical = filled.map((value) => parseStaffMoney(value))
  if (canonical.some((value) => value === null)) {
    return null
  }
  return sumMoney(canonical as string[])
}
