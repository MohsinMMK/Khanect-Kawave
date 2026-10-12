import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { fetchParties } from "@/lib/api"
import { keys } from "@/lib/query-keys"

import {
  EMPTY_EXTRA_STOCK_COST,
  type ExtraStockCost,
  type ExtraStockItem,
} from "./extra-stock-cost"

/**
 * One cost row per item counted above what was expected. The cost is used
 * only when no stock is left to take the cost from; batch facts are needed
 * for items tracked by batch.
 */
export function ExtraStockCostEditor({
  items,
  value,
  onChange,
}: {
  items: ExtraStockItem[]
  value: Record<string, ExtraStockCost>
  onChange: (variantId: string, next: ExtraStockCost) => void
}) {
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: items.length > 0,
  })
  const supplierOptions = (parties.data ?? [])
    .filter((party) => party.is_supplier)
    .map((party) => ({ value: party.id, label: party.display_name }))
  if (items.length === 0) return null
  return (
    <section aria-label="Cost of extra stock" className="grid gap-3">
      <div>
        <h4 className="text-sm font-medium">Cost of extra stock</h4>
        <p className="text-xs text-muted-foreground">
          Only used when none of the item is left in stock to take the cost
          from. Items tracked by batch also need the batch number.
        </p>
      </div>
      {items.map((item, index) => {
        const entry = value[item.variantId] ?? EMPTY_EXTRA_STOCK_COST
        const update = (patch: Partial<ExtraStockCost>) =>
          onChange(item.variantId, { ...entry, ...patch })
        const idPrefix = `extra-stock-${index}`
        return (
          <RecordPanel
            key={item.variantId}
            render={<fieldset />}
            padding="sm"
            spacing="tight"
            className="grid sm:grid-cols-2"
          >
            <legend className="px-1 text-sm font-medium">{item.name}</legend>
            <Field>
              <FieldLabel htmlFor={`${idPrefix}-cost`}>
                Cost of each (optional)
              </FieldLabel>
              <Input
                id={`${idPrefix}-cost`}
                inputMode="decimal"
                value={entry.unit_cost}
                onChange={(event) => update({ unit_cost: event.target.value })}
                placeholder="e.g. 4.00"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${idPrefix}-batch`}>
                Batch number (optional)
              </FieldLabel>
              <Input
                id={`${idPrefix}-batch`}
                value={entry.supplier_lot_code}
                onChange={(event) =>
                  update({ supplier_lot_code: event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${idPrefix}-expiry`}>
                Expiry date (optional)
              </FieldLabel>
              <Input
                id={`${idPrefix}-expiry`}
                type="date"
                value={entry.expiry_date}
                onChange={(event) =>
                  update({ expiry_date: event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${idPrefix}-supplier`}>
                Supplier (optional)
              </FieldLabel>
              <AppSelect
                id={`${idPrefix}-supplier`}
                value={entry.supplier_id}
                onChange={(supplier_id) => update({ supplier_id })}
                placeholder="No supplier"
                clearLabel="No supplier"
                options={supplierOptions}
              />
              {parties.isError ? (
                <FieldDescription>
                  Suppliers could not be loaded. Reload the page to choose one.
                </FieldDescription>
              ) : null}
            </Field>
          </RecordPanel>
        )
      })}
    </section>
  )
}
