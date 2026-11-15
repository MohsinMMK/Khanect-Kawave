import {
  HashtagIcon,
  Money03Icon,
  PackageIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseMoneyCell,
  DatabasePickerCell,
  DatabaseQuantityCell,
  DatabaseReadCell,
} from "@/components/database/database-cells"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import { moveLine } from "@/components/database/database-lines-model"
import type { DatabaseColumn } from "@/components/database/database-model"
import {
  lineQuantityValue,
  useVariantTitle,
  variantPickerOptions,
} from "@/features/purchases/use-variant-title"
import type { Variant } from "@/lib/types"
import { AdjustmentDevicePicker } from "./adjustment-device-picker"
import {
  emptyAdjustmentLine,
  withQuantity,
  type AdjustmentDraftLine,
} from "./adjustment-draft-model"

/**
 * New stock correction's lines on the shared lines table: item, quantity
 * change, and the unit cost (stock added) or device (items tracked one by
 * one). The sheet owns the lines; this only lays them out. `locked` (while
 * the correction saves or its outcome is unknown) shows them read only.
 */
export function AdjustmentDraftLinesTable({
  lines,
  variants,
  variantsPending,
  locationId,
  locked,
  onUpdate,
  onAdd,
  onRemove,
  onReorder,
}: {
  lines: readonly AdjustmentDraftLine[]
  variants: readonly Variant[]
  variantsPending: boolean
  /** The correction's location; devices are offered only from there. */
  locationId: string
  locked: boolean
  onUpdate: (
    id: string,
    next: (line: AdjustmentDraftLine) => AdjustmentDraftLine
  ) => void
  onAdd: () => void
  onRemove: (id: string) => void
  onReorder: (lines: AdjustmentDraftLine[]) => void
}) {
  const itemTitle = useVariantTitle()
  const items = variantPickerOptions(
    variants.filter((variant) => variant.is_active),
    itemTitle
  )
  const place = new Map(lines.map((line, index) => [line.id, index + 1]))
  const serializedIds = new Set(
    variants
      .filter((variant) => variant.tracking_mode === "serialized")
      .map((variant) => variant.id)
  )
  const isSerialized = (line: AdjustmentDraftLine) =>
    serializedIds.has(line.variant_id)

  const columns: DatabaseColumn<AdjustmentDraftLine>[] = [
    {
      id: "item",
      label: "Item",
      icon: PackageIcon,
      width: 300,
      title: true,
      // Lines being entered keep the document's order: no rules or sorts.
      type: "text",
      noRules: true,
      value: (line) => items.labelOf(line.variant_id),
      cell: (line) => (
        <DatabasePickerCell
          id={`variant-${(place.get(line.id) ?? 1) - 1}`}
          title
          label={`Item row ${place.get(line.id)}`}
          value={line.variant_id}
          options={items.options}
          placeholder={variantsPending ? "Loading items…" : "Choose item"}
          empty="No matching item"
          onChange={(value) =>
            onUpdate(line.id, (current) => ({
              ...emptyAdjustmentLine(),
              id: current.id,
              variant_id: value,
            }))
          }
        />
      ),
    },
    {
      id: "quantity",
      label: "Quantity change",
      // Where the line's required figure is entered: never hidden.
      locked: true,
      icon: HashtagIcon,
      width: 140,
      type: "quantity",
      noRules: true,
      numeric: true,
      value: (line) => lineQuantityValue(line.quantity_change),
      cell: (line) => (
        <DatabaseQuantityCell
          id={`quantity-${(place.get(line.id) ?? 1) - 1}`}
          label={`Quantity change row ${place.get(line.id)}`}
          placeholder="0"
          value={line.quantity_change}
          onChange={(quantity) =>
            onUpdate(line.id, (current) => withQuantity(current, quantity))
          }
        />
      ),
    },
    {
      id: "cost",
      label: "Cost or device",
      // Where the line's required figure is entered: never hidden.
      locked: true,
      icon: Money03Icon,
      width: 260,
      // A unit cost or a device code, by the item's tracking.
      type: "text",
      noRules: true,
      value: (line) =>
        isSerialized(line) ? line.device_id || null : line.unit_cost || null,
      cell: (line) =>
        isSerialized(line) ? (
          <AdjustmentDevicePicker
            id={`device-${(place.get(line.id) ?? 1) - 1}`}
            label={`Device row ${place.get(line.id)}`}
            variantId={line.variant_id}
            locationId={locationId}
            value={line.device_id}
            onChange={(device_id) =>
              onUpdate(line.id, (current) => ({ ...current, device_id }))
            }
          />
        ) : Number(line.quantity_change) > 0 ? (
          <DatabaseMoneyCell
            label={`Unit cost row ${place.get(line.id)}`}
            placeholder="Unit cost"
            value={line.unit_cost}
            onChange={(unit_cost) =>
              onUpdate(line.id, (current) => ({ ...current, unit_cost }))
            }
          />
        ) : (
          <DatabaseReadCell>
            <span className="text-muted-foreground">Not needed</span>
          </DatabaseReadCell>
        ),
    },
  ]

  return (
    <DatabaseLinesTable
      label="Items to correct"
      storageKey="adjustment-draft-lines"
      columns={columns}
      rows={lines}
      rowId={(line) => line.id}
      rowLabel={(_line, index) => `row ${index + 1}`}
      readOnly={locked}
      onAdd={onAdd}
      addLabel="Add another line"
      onRemove={onRemove}
      canRemove={() => lines.length > 1}
      onMove={(id, to) => onReorder(moveLine(lines, (line) => line.id, id, to))}
      empty="No items yet. Add an item to correct its stock."
    />
  )
}
