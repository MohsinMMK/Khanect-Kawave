import { useRef, useState } from "react"
import {
  type SalePaymentMethod,
  type SaleAppliedPayment,
} from "./sale-payments"

/** The payment being taken: its method and amount as typed, and the payments
 * already added to the sale. */
export function useSalePayment() {
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>("cash")
  const [nextPaymentAmount, setNextPaymentAmount] = useState<string | null>(
    null
  )
  const [cashReceived, setCashReceived] = useState("")
  const [appliedPayments, setAppliedPayments] = useState<SaleAppliedPayment[]>(
    []
  )
  const appliedPaymentSequence = useRef(0)

  return {
    paymentMethod,
    setPaymentMethod,
    nextPaymentAmount,
    setNextPaymentAmount,
    cashReceived,
    setCashReceived,
    appliedPayments,
    setAppliedPayments,
    appliedPaymentSequence,
  }
}

export type SalePayment = ReturnType<typeof useSalePayment>
