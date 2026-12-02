import { MoneyText } from "@/components/money-text"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

import { plainPercent } from "./sale-lines"

/**
 * Sell › Payment for table service (owner decision D4): the items, the
 * shop's service charge when this order qualifies (on unless staff take it
 * off) and a tip. The amount due below adds them up.
 */
export function SaleChargeFields({
  itemsNet,
  serviceChargePercent,
  serviceChargeOn,
  onServiceChargeChange,
  serviceCharge,
  tip,
  onTipChange,
  tipError,
  disabled,
}: {
  itemsNet: string | null
  /** The shop's rate when this order qualifies, else null. */
  serviceChargePercent: string | null
  serviceChargeOn: boolean
  onServiceChargeChange: (on: boolean) => void
  /** The amount when it applies and is above zero. */
  serviceCharge: string | null
  tip: string
  onTipChange: (tip: string) => void
  tipError: string | null
  disabled: boolean
}) {
  return (
    <div className="flex flex-col gap-3 text-sm" data-slot="sale-charges">
      <div className="flex items-center justify-between gap-4">
        <span className="text-muted-foreground">Items</span>
        {itemsNet ? <MoneyText value={itemsNet} /> : "—"}
      </div>
      {serviceChargePercent ? (
        <div className="flex min-h-8 items-center justify-between gap-4">
          <Label htmlFor="sell-service-charge">
            <Checkbox
              id="sell-service-charge"
              checked={serviceChargeOn}
              disabled={disabled}
              onCheckedChange={(checked) => onServiceChargeChange(checked)}
            />
            Service charge {plainPercent(serviceChargePercent)}%
          </Label>
          {serviceChargeOn && serviceCharge ? (
            <MoneyText value={serviceCharge} />
          ) : (
            <span className="text-muted-foreground">Off</span>
          )}
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="sell-tip">Tip</Label>
          <Input
            id="sell-tip"
            className="w-28 text-end"
            value={tip}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            disabled={disabled}
            aria-invalid={tipError ? true : undefined}
            aria-describedby={tipError ? "sell-tip-error" : undefined}
            onChange={(event) => onTipChange(event.target.value)}
          />
        </div>
        {tipError ? (
          <FieldError id="sell-tip-error" className="text-end">
            {tipError}
          </FieldError>
        ) : null}
      </div>
    </div>
  )
}
