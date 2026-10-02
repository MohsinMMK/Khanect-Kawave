import type { TransactionDateReadiness } from "@/lib/transaction-date"

export function foundationDateReadiness(
  today: string
): TransactionDateReadiness {
  return {
    timezone: "Asia/Qatar",
    today,
    earliest_transaction_date: null,
    can_post_historical: false,
    historical_posting_enabled: false,
    reason_max_length: 500,
    reason_length_unit: "unicode_scalar_values",
    historical_money_operations: [
      "customer_receipt",
      "supplier_payment",
      "customer_deposit",
      "supplier_advance",
    ],
  }
}
