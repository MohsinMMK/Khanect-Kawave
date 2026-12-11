import type { IconSvgElement } from "@hugeicons/react"
import {
  BankIcon,
  Cash01Icon,
  CreditCardIcon,
  UserAccountIcon,
} from "@hugeicons/core-free-icons"

import type { SalePaymentMethod } from "./sale-payments"

export const SALE_PAYMENT_METHODS: readonly SalePaymentMethod[] = [
  "cash",
  "card",
  "bank",
  "on_account",
]

export const salePaymentIcons: Record<SalePaymentMethod, IconSvgElement> = {
  cash: Cash01Icon,
  card: CreditCardIcon,
  bank: BankIcon,
  on_account: UserAccountIcon,
}
