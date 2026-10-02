/** UI-only constraints supplied by the server adapter; this never advances chronology. */
export type TransactionDateRules = {
  businessToday: string
  period: { startsOn: string; endsOn: string; isOpen: boolean } | null
  earliestAllowedDate: string | null
  canBackdate: boolean
  historicalUnsupportedReason: string | null
  reasonCharacterLimit: number
}

export type TransactionDateDraft = { date: string; reason: string }
export const emptyTransactionDateDraft: TransactionDateDraft = {
  date: "",
  reason: "",
}

/** Calendar date only: no browser timezone or artificial posting timestamp. */
export function isTransactionDate(value: string): boolean {
  if (typeof value !== "string") return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= days[month - 1]!
}

export function transactionDateState(
  draft: TransactionDateDraft,
  rules: TransactionDateRules | null
) {
  const unavailable = {
    effectiveDate: null,
    historical: false,
    dateError: "Transaction date rules unavailable. Reload before posting.",
    reasonError: null,
    valid: false,
  } as const
  if (
    !rules ||
    !isTransactionDate(rules.businessToday) ||
    (rules.earliestAllowedDate !== null &&
      !isTransactionDate(rules.earliestAllowedDate)) ||
    !Number.isInteger(rules.reasonCharacterLimit) ||
    rules.reasonCharacterLimit <= 0
  )
    return unavailable
  const effectiveDate = draft.date || rules.businessToday
  const historical =
    isTransactionDate(effectiveDate) && effectiveDate < rules.businessToday
  let dateError: string | null = null
  let reasonError: string | null = null
  if (!isTransactionDate(effectiveDate))
    dateError = "Enter a valid transaction date."
  else if (!rules.period) dateError = "Choose an open period before posting."
  else if (
    !isTransactionDate(rules.period.startsOn) ||
    !isTransactionDate(rules.period.endsOn) ||
    rules.period.startsOn > rules.period.endsOn
  )
    return unavailable
  else if (!rules.period.isOpen)
    dateError = "The selected period is closed. Choose an open period."
  else if (effectiveDate > rules.businessToday)
    dateError = "The transaction date cannot be in the future."
  else if (
    effectiveDate < rules.period.startsOn ||
    effectiveDate > rules.period.endsOn
  )
    dateError = "The transaction date must be within the selected period."
  else if (
    rules.earliestAllowedDate !== null &&
    effectiveDate < rules.earliestAllowedDate
  )
    dateError = `The transaction date cannot be earlier than ${rules.earliestAllowedDate}.`
  else if (historical && rules.historicalUnsupportedReason)
    dateError = rules.historicalUnsupportedReason
  else if (historical && !rules.canBackdate)
    dateError =
      "You do not have permission to post an earlier transaction date."
  if (!historical && draft.reason !== "")
    reasonError =
      "Reasons are only valid for earlier transaction dates. Clear this retained reason or choose an eligible earlier date."
  else if (historical && !dateError) {
    if (!draft.reason.trim()) reasonError = "Explain why this date is earlier."
    else if (Array.from(draft.reason).length > rules.reasonCharacterLimit)
      reasonError = `The reason must be at most ${rules.reasonCharacterLimit} characters.`
  }
  return {
    effectiveDate,
    historical,
    dateError,
    reasonError,
    valid: !dateError && !reasonError,
  }
}

export type TransactionDateInput = {
  transaction_date?: string
  backdate_reason?: string
}

/** Never resolve an omitted date or trim the reason before hashing/replay. */
export function transactionDateInput(
  draft: TransactionDateDraft
): TransactionDateInput {
  return {
    ...(draft.date ? { transaction_date: draft.date } : {}),
    ...(draft.date && draft.reason ? { backdate_reason: draft.reason } : {}),
  }
}

export type HistoricalMoneyOperation =
  | "customer_receipt"
  | "supplier_payment"
  | "customer_deposit"
  | "supplier_advance"
export type TransactionDateWorkflow =
  | "sale"
  | "purchase"
  | "opening"
  | HistoricalMoneyOperation
export type TransactionDateReadiness = {
  timezone: "Asia/Qatar"
  today: string
  earliest_transaction_date: string | null
  can_post_historical: boolean
  historical_posting_enabled: boolean
  reason_max_length: 500
  reason_length_unit: "unicode_scalar_values"
  historical_money_operations: HistoricalMoneyOperation[]
}
