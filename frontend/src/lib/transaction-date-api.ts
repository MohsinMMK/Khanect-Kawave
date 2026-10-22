import { apiRequest } from "@/lib/http"
import { shopTimeZone } from "./shop-location"
import {
  isTransactionDate,
  type TransactionDateReadiness,
} from "./transaction-date"

/**
 * Frozen S4 HTTP contract v1. Unknown admission metadata, or a zone other
 * than the signed-in shop's, fails closed.
 */
export async function fetchTransactionDateReadiness(): Promise<TransactionDateReadiness> {
  const value = await apiRequest<TransactionDateReadiness>(
    "GET",
    "/api/transaction-date"
  )
  const operations = [
    "customer_receipt",
    "supplier_payment",
    "customer_deposit",
    "supplier_advance",
  ]
  if (
    !value ||
    value.timezone !== shopTimeZone() ||
    !isTransactionDate(value.today) ||
    !(
      value.earliest_transaction_date === null ||
      isTransactionDate(value.earliest_transaction_date)
    ) ||
    typeof value.can_post_historical !== "boolean" ||
    typeof value.historical_posting_enabled !== "boolean" ||
    value.reason_max_length !== 500 ||
    value.reason_length_unit !== "unicode_scalar_values" ||
    !Array.isArray(value.historical_money_operations) ||
    value.historical_money_operations.some(
      (operation) => !operations.includes(operation)
    )
  ) {
    throw new Error("The date rules are unavailable. Reload and try again.")
  }
  return value
}
