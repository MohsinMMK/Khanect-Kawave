import { useState } from "react"
import { zeroMoney } from "@/lib/money"

/** What sits behind More details: warranty, discount, memo and the reasons
 * asked for. */
export function useSaleDetails() {
  const [warrantyId, setWarrantyId] = useState("")
  const [discount, setDiscount] = useState(zeroMoney)
  const [manualDiscountReason, setManualDiscountReason] = useState("")
  const [memo, setMemo] = useState("")
  const [creditOverrideReason, setCreditOverrideReason] = useState("")
  // Set when a sale comes back over the customer's credit limit, so the
  // owner's "Reason for extra credit" field is shown open.
  const [creditReasonRequested, setCreditReasonRequested] = useState(false)

  return {
    warrantyId,
    setWarrantyId,
    discount,
    setDiscount,
    manualDiscountReason,
    setManualDiscountReason,
    memo,
    setMemo,
    creditOverrideReason,
    setCreditOverrideReason,
    creditReasonRequested,
    setCreditReasonRequested,
  }
}

export type SaleDetails = ReturnType<typeof useSaleDetails>
