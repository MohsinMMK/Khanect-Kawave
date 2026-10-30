import { businessQueryKey } from "@/lib/session-runtime"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useQuery } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchLotBalances } from "@/lib/api"
import { quantityPositive } from "@/lib/money"
import { displayQuantity } from "@/lib/money"

export type ShortageLotRow = {
  /** Identified lot id; empty string names legacy unattributed stock. */
  lot_id: string
  quantity: string
}

function balanceLabel(row: {
  lot_id: string | null
  supplier_lot_code: string | null
  expiry_date: string | null
  quantity: string
}): string {
  const quantity = displayQuantity(row.quantity)
  if (row.lot_id === null) return `Batch not recorded · ${quantity}`
  const code = row.supplier_lot_code ?? "Batch without a number"
  const expiry = row.expiry_date ? ` · expires ${row.expiry_date}` : ""
  return `${code}${expiry} · ${quantity}`
}

/**
 * Explicit shortage-lot allocation editor. Shortages on lot-tracked
 * variants must reduce the lots staff actually counted missing, so the
 * server rejects shortages without allocations. Legacy selection names
 * genuine unattributed stock, never explicit quarantine receipts.
 */
export function ShortageLotEditor({
  idPrefix,
  variantId,
  locationId,
  value,
  onChange,
  disabled = false,
}: {
  idPrefix: string
  variantId: string
  locationId?: string
  value: ShortageLotRow[]
  onChange: (next: ShortageLotRow[]) => void
  /** Locks the batches while a save is pending or its outcome is unknown. */
  disabled?: boolean
}) {
  const trimmedVariant = variantId.trim()
  const selectedLocation = locationId || "loc_current_shop"
  const balances = useQuery({
    queryKey: businessQueryKey([
      "inventory",
      "lot-balances",
      trimmedVariant,
      selectedLocation,
    ]),
    queryFn: () => fetchLotBalances(trimmedVariant, selectedLocation),
    enabled: trimmedVariant !== "",
  })
  const options = (balances.data ?? []).filter(
    (row) =>
      row.lot_id !== null && !row.in_transit && quantityPositive(row.quantity)
  )
  return (
    <Field>
      <FieldLabel>Short batches</FieldLabel>
      {balances.isError ? (
        <p className="text-xs text-destructive">
          Could not load batches.{" "}
          <Button
            type="button"
            variant="link"
            size="inline-link"
            onClick={() => balances.refetch()}
          >
            Retry
          </Button>
        </p>
      ) : null}
      {value.map((row, rowIndex) => (
        <div key={rowIndex} className="flex gap-2">
          <NativeSelect
            aria-label={`${idPrefix} batch ${rowIndex + 1}`}
            className="min-w-0 flex-1"
            disabled={disabled}
            value={row.lot_id}
            onChange={(event) =>
              onChange(
                value.map((current, currentIndex) =>
                  currentIndex === rowIndex
                    ? { ...current, lot_id: event.target.value }
                    : current
                )
              )
            }
          >
            <NativeSelectOption value="">
              Older stock with no batch
            </NativeSelectOption>
            {options.map((option) => (
              <NativeSelectOption
                key={option.lot_id ?? "legacy"}
                value={option.lot_id ?? ""}
              >
                {balanceLabel(option)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Input
            aria-label={`${idPrefix} quantity ${rowIndex + 1}`}
            placeholder="Quantity"
            inputMode="decimal"
            className="w-24"
            disabled={disabled}
            value={row.quantity}
            onChange={(event) =>
              onChange(
                value.map((current, currentIndex) =>
                  currentIndex === rowIndex
                    ? { ...current, quantity: event.target.value }
                    : current
                )
              )
            }
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() =>
              onChange(
                value.filter((_, currentIndex) => currentIndex !== rowIndex)
              )
            }
          >
            Remove
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => onChange([...value, { lot_id: "", quantity: "" }])}
        >
          Add batch
        </Button>
      </div>
    </Field>
  )
}
