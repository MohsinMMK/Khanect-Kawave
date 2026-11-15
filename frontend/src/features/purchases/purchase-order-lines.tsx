import {
  HashtagIcon,
  Layers01Icon,
  Money03Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseMoneyCell,
  DatabasePickerCell,
  DatabaseQuantityCell,
  DatabaseReadCell,
  DatabaseSelectCell,
} from "@/components/database/database-cells"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import type { Variant, VariantUnitProfile } from "@/lib/types"

import { lineAmount, type DraftLine } from "./purchase-order-draft"
import { lineQuantityValue, variantPickerOptions } from "./use-variant-title"

/** The unit choice that stands for the item's own unit (no pack). */
const BASE_UNIT_CHOICE = "base-unit"

/**
 * The order's lines on the shared lines table: item, quantity, unit (for
 * items bought in packs), unit cost and amount. Below 36rem each line
 * stacks, its item first. Devices are ordered whole; their IMEI or serial
 * numbers are entered when they are received. The sheet owns the lines and
 * their checks; this only lays them out.
 */
export function PurchaseOrderLinesTable({
  lines,
  variants,
  itemTitle,
  variantById,
  profileByVariantId,
  problems,
  itemsDisabled,
  onChange,
  onAdd,
  onRemove,
  onMove,
}: {
  lines: readonly DraftLine[]
  variants: readonly Variant[]
  /** A variant's name with its product. */
  itemTitle: (variant: Variant) => string
  variantById: ReadonlyMap<string, Variant>
  profileByVariantId: ReadonlyMap<string, VariantUnitProfile>
  /** A shown problem per line, keyed by `local_id`. */
  problems: ReadonlyMap<string, string>
  itemsDisabled: boolean
  onChange: (localId: string, patch: Partial<DraftLine>) => void
  /** "Add line" under the rows. */
  onAdd?: () => void
  onRemove?: (localId: string) => void
  /** The handle's drag or ↑/↓: put line `localId` at `to`. */
  onMove?: (localId: string, to: number) => void
}) {
  const items = variantPickerOptions(variants, itemTitle)
  const place = new Map(lines.map((line, index) => [line.local_id, index + 1]))

  /** The packs a line may use: active ones and the one already chosen. */
  const packsOf = (line: DraftLine) => {
    const variant = variantById.get(line.variant_id)
    return variant
      ? (profileByVariantId.get(variant.id)?.packs ?? []).filter(
          (pack) => pack.is_active || pack.id === line.pack_version_id
        )
      : []
  }
  const packSymbolOf = (line: DraftLine): string | null =>
    line.pack_version_id
      ? (packsOf(line).find((pack) => pack.id === line.pack_version_id)
          ?.symbol ?? "pack")
      : null

  const columns: DatabaseColumn<DraftLine>[] = [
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
        <div className="flex min-w-0 flex-1 flex-col">
          <DatabasePickerCell
            id={`order-variant-${line.local_id}`}
            title
            label={`Item ${place.get(line.local_id)}`}
            value={line.variant_id}
            options={items.options}
            placeholder="Select item"
            empty="No matching item"
            disabled={itemsDisabled}
            onChange={(value) =>
              onChange(line.local_id, {
                variant_id: value,
                pack_version_id: undefined,
              })
            }
          />
          {variantById.get(line.variant_id)?.tracking_mode === "serialized" ? (
            <p className="px-2 pb-2 text-xs text-muted-foreground">
              IMEI or serial numbers are entered when received.
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "quantity",
      label: "Quantity",
      icon: HashtagIcon,
      width: 120,
      type: "quantity",
      noRules: true,
      numeric: true,
      value: (line) => lineQuantityValue(line.quantity),
      cell: (line) => {
        const packSymbol = packSymbolOf(line)
        return (
          <DatabaseQuantityCell
            id={`order-qty-${line.local_id}`}
            label={`Quantity${packSymbol ? ` (${packSymbol})` : ""}`}
            value={line.quantity}
            onChange={(quantity) => onChange(line.local_id, { quantity })}
          />
        )
      },
    },
    {
      id: "unit",
      label: "Unit",
      icon: Layers01Icon,
      width: 200,
      type: "select",
      noRules: true,
      value: (line) => {
        const variant = variantById.get(line.variant_id)
        if (!variant) return null
        if (variant.tracking_mode !== "quantity") return "Device"
        return packSymbolOf(line) ?? (variant.base_unit_symbol || "Unit")
      },
      cell: (line) => {
        const variant = variantById.get(line.variant_id)
        if (variant?.tracking_mode !== "quantity") {
          return (
            <DatabaseReadCell>{variant ? "Device" : null}</DatabaseReadCell>
          )
        }
        return (
          <DatabaseSelectCell
            label="Unit"
            value={line.pack_version_id ?? BASE_UNIT_CHOICE}
            options={[
              {
                value: BASE_UNIT_CHOICE,
                label: variant.base_unit_symbol
                  ? `Unit (${variant.base_unit_symbol})`
                  : "Unit",
              },
              ...packsOf(line).map((pack) => ({
                value: pack.id,
                label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator}`,
              })),
            ]}
            onSave={(choice) =>
              onChange(line.local_id, {
                pack_version_id:
                  choice === BASE_UNIT_CHOICE ? undefined : choice,
              })
            }
          />
        )
      },
    },
    {
      id: "unit_cost",
      label: "Unit cost",
      icon: Tag01Icon,
      width: 140,
      type: "money",
      noRules: true,
      numeric: true,
      money: true,
      value: (line) => {
        const cost = Number(line.unit_cost)
        return line.unit_cost.trim() && Number.isFinite(cost) ? cost : null
      },
      cell: (line) => (
        <DatabaseMoneyCell
          id={`order-cost-${line.local_id}`}
          label="Unit cost"
          placeholder="0.00"
          value={line.unit_cost}
          onChange={(unit_cost) => onChange(line.local_id, { unit_cost })}
        />
      ),
    },
    {
      id: "amount",
      label: "Amount",
      icon: Money03Icon,
      width: 140,
      type: "money",
      noRules: true,
      numeric: true,
      money: true,
      value: (line) => {
        const amount = lineAmount(line)
        return amount === null ? null : Number(amount)
      },
      cell: (line) => {
        const amount = lineAmount(line)
        return (
          <DatabaseReadCell numeric>
            {amount ? <MoneyText value={amount} /> : null}
          </DatabaseReadCell>
        )
      },
    },
  ]

  return (
    <div data-slot="purchase-order-lines" className="min-w-0">
      <DatabaseLinesTable
        label="Order lines"
        storageKey="purchase-order-lines"
        columns={columns}
        rows={lines}
        rowId={(line) => line.local_id}
        rowLabel={(_line, index) => `item ${index + 1}`}
        errors={(line) => ({ item: problems.get(line.local_id) })}
        onAdd={onAdd}
        onRemove={onRemove}
        canRemove={() => lines.length > 1}
        onMove={onMove}
      />
    </div>
  )
}
