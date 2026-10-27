import { HugeiconsIcon } from "@hugeicons/react"
import { Delete02Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Variant, VariantUnitProfile } from "@/lib/types"

import { lineAmount, type DraftLine } from "./purchase-order-draft"
import { variantOptionLabel } from "./use-variant-title"

/**
 * The order's lines as one editable table: item, quantity, unit (for items
 * bought in packs), unit cost and amount. Below 42rem each line folds into
 * the shared line-item grid. Devices are ordered whole; their IMEI or serial
 * numbers are entered when they are received.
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
  onRemove,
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
  onRemove?: (localId: string) => void
}) {
  const itemOptions = variants.map((item) => ({
    value: item.id,
    label: variantOptionLabel(itemTitle(item), item),
  }))
  return (
    <div data-slot="purchase-order-lines" className="@container min-w-0">
      <Table grid>
        <caption className="sr-only">Order lines</caption>
        <TableHeader className="@max-2xl:sr-only">
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead>Quantity</TableHead>
            <TableHead>Unit</TableHead>
            <TableHead>Unit cost</TableHead>
            <TableHead variant="records" numeric>
              Amount
            </TableHead>
            {onRemove ? (
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => {
            const variant = variantById.get(line.variant_id)
            const problem = problems.get(line.local_id)
            const errorId = `order-line-${line.local_id}-error`
            const packs = variant
              ? (profileByVariantId.get(variant.id)?.packs ?? []).filter(
                  (pack) => pack.is_active || pack.id === line.pack_version_id
                )
              : []
            const packSymbol = line.pack_version_id
              ? (packs.find((pack) => pack.id === line.pack_version_id)
                  ?.symbol ?? "pack")
              : null
            const amount = lineAmount(line)
            return (
              <TableRow
                key={line.local_id}
                variant="line-item"
                aria-invalid={problem ? true : undefined}
              >
                <TableCell variant="line-item-identity">
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label
                      htmlFor={`order-variant-${line.local_id}`}
                      className="sr-only"
                    >
                      Item {index + 1}
                    </Label>
                    <AppSelect
                      id={`order-variant-${line.local_id}`}
                      value={line.variant_id}
                      onChange={(value) =>
                        onChange(line.local_id, {
                          variant_id: value,
                          pack_version_id: undefined,
                        })
                      }
                      placeholder="Select item"
                      options={itemOptions}
                      disabled={itemsDisabled}
                      aria-invalid={problem ? true : undefined}
                      aria-describedby={problem ? errorId : undefined}
                    />
                    {variant?.tracking_mode === "serialized" ? (
                      <span className="text-xs text-muted-foreground">
                        IMEI or serial numbers are entered when received.
                      </span>
                    ) : null}
                    {problem ? (
                      <p
                        id={errorId}
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {problem}
                      </p>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell variant="line-item-quantity">
                  <Label
                    htmlFor={`order-qty-${line.local_id}`}
                    variant="line-item"
                  >
                    Quantity{packSymbol ? ` (${packSymbol})` : ""}
                  </Label>
                  <Input
                    id={`order-qty-${line.local_id}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={line.quantity}
                    aria-invalid={problem ? true : undefined}
                    onChange={(event) =>
                      onChange(line.local_id, {
                        quantity: event.target.value,
                      })
                    }
                  />
                </TableCell>
                <TableCell variant="line-item-unit">
                  <Label
                    htmlFor={`order-unit-${line.local_id}`}
                    variant="line-item"
                  >
                    Unit
                  </Label>
                  {variant?.tracking_mode === "quantity" ? (
                    <AppSelect
                      id={`order-unit-${line.local_id}`}
                      value={line.pack_version_id ?? ""}
                      placeholder="Unit"
                      onChange={(pack_version_id) =>
                        onChange(line.local_id, {
                          pack_version_id: pack_version_id || undefined,
                        })
                      }
                      options={[
                        {
                          value: "",
                          label: variant.base_unit_symbol
                            ? `Unit (${variant.base_unit_symbol})`
                            : "Unit",
                        },
                        ...packs.map((pack) => ({
                          value: pack.id,
                          label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator}`,
                        })),
                      ]}
                    />
                  ) : (
                    <output id={`order-unit-${line.local_id}`}>
                      {variant ? "Device" : "—"}
                    </output>
                  )}
                </TableCell>
                <TableCell variant="line-item-price">
                  <Label
                    htmlFor={`order-cost-${line.local_id}`}
                    variant="line-item"
                  >
                    Unit cost
                  </Label>
                  <Input
                    id={`order-cost-${line.local_id}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={line.unit_cost}
                    aria-invalid={problem ? true : undefined}
                    onChange={(event) =>
                      onChange(line.local_id, {
                        unit_cost: event.target.value,
                      })
                    }
                  />
                </TableCell>
                <TableCell variant="line-item-amount">
                  <span className="sr-only @max-2xl:not-sr-only @max-2xl:mb-1 @max-2xl:text-xs @max-2xl:text-muted-foreground">
                    Amount{" "}
                  </span>
                  {amount ? <MoneyText value={amount} /> : "—"}
                </TableCell>
                {onRemove ? (
                  <TableCell variant="line-item-action">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove item ${index + 1}`}
                      disabled={lines.length < 2}
                      onClick={() => onRemove(line.local_id)}
                    >
                      <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
