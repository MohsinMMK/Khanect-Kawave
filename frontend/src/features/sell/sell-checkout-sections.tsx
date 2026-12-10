import type { ComponentProps } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldGroup } from "@/components/ui/field"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { shopCurrency } from "@/lib/shop-location"

import { SaleCustomerBalance } from "./sale-customer-balance"
import type { CartLine } from "./sell-cart"

/**
 * The checkout step's customer: the picker, the balance, and the prices to
 * confirm after a customer change. The Sell workspace owns every value.
 */
export function SellCheckoutCustomer({
  customerId,
  refreshing,
  pending,
  onCustomerChange,
  parties,
  canAddCustomer,
  lines,
  onConfirmPrice,
}: {
  /** The chosen customer, or the one whose prices are loading; "" for none. */
  customerId: string
  /** The new customer's prices are still loading. */
  refreshing: boolean
  /** A sale action is still running. */
  pending: boolean
  onCustomerChange: (partyId: string | null) => void
  parties: ComponentProps<typeof CustomerCombobox>["parties"]
  canAddCustomer: boolean
  lines: readonly CartLine[]
  /** Accept a line's price as shown. */
  onConfirmPrice: (lineKey: string) => void
}) {
  return (
    <FieldGroup density="form-compact">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <CustomerCombobox
              id="sell-customer"
              value={customerId || null}
              onChange={onCustomerChange}
              placeholder="Optional unless on account"
              parties={parties}
              disabled={refreshing || pending}
              canAdd={canAddCustomer}
            />
          </div>
          <SaleCustomerBalance partyId={customerId} />
        </div>
        <FieldDescription>
          {refreshing
            ? "Refreshing customer pricing…"
            : "Changing the customer refreshes saved prices. Prices you changed stay and may need confirmation."}
        </FieldDescription>
        {lines.some((line) => line.price_needs_confirmation) ? (
          <Alert variant="warning" layout="stacked" className="mt-2">
            <AlertTitle>Price needs confirmation</AlertTitle>
            <AlertDescription>
              Check prices you changed or entered when no saved price was
              available. Confirm each amount before completing the sale.
            </AlertDescription>
            {lines
              .filter((line) => line.price_needs_confirmation)
              .map((line) => (
                <Button
                  key={line.key}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="self-start"
                  onClick={() => onConfirmPrice(line.key)}
                >
                  Confirm {line.label} at {shopCurrency()} {line.unit_price}
                </Button>
              ))}
          </Alert>
        ) : null}
      </div>
    </FieldGroup>
  )
}
