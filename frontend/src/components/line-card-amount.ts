import { formatMoney, isMoneyString } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"

/** An amount for a line's end, without the currency ("1,136.00"); only the subtotal carries it. */
export function lineCardAmount(value: string): string {
  if (!isMoneyString(value)) return value
  return formatMoney(value).replace(`${shopCurrency()} `, "")
}
