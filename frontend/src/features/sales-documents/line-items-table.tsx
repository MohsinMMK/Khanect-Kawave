import { useId, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { BarcodeScanIcon, Delete02Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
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

export type LineItemKind = "device" | "variant" | "service"

/** Editor row model; callers derive it from their own draft lines. */
export type LineItemRow = {
  key: string
  kind: LineItemKind
  title: string
  /** Exact identifiers (SKU, IMEI, serial) shown left-to-right isolated. */
  identifiers: readonly string[]
  quantity: string
  /** Base or selected transaction unit, e.g. "pc". */
  unitLabel: string | null
  /** Active pack choices; empty when the item sells in its base unit only. */
  packOptions: readonly { value: string; label: string }[]
  /** Selected pack version id, or "" for the base unit. */
  packValue?: string
  unitPrice: string
  /**
   * False shows the price read-only even when a price handler is set, for
   * example a saved price the current role may not override. Default true.
   */
  priceEditable?: boolean
  /** Line amount, or null while quantity or price is invalid. */
  amount: string | null
  error: string | null
  needsConfirmation: boolean
}

export type LineItemsTableHandlers = {
  onQuantityChange?: (key: string, quantity: string) => void
  onPackChange?: (key: string, packVersionId: string) => void
  onUnitPriceChange?: (key: string, unitPrice: string) => void
  onConfirmPrice?: (key: string) => void
  onRemove?: (key: string) => void
}

function LineItemRowView({
  row,
  disabled,
  handlers,
}: {
  row: LineItemRow
  disabled: boolean
  handlers: LineItemsTableHandlers
}) {
  const id = useId()
  const errorId = `${id}-error`
  const quantityEditable = row.kind !== "device" && handlers.onQuantityChange
  return (
    <TableRow
      data-kind={row.kind}
      aria-invalid={row.error ? true : undefined}
      variant="line-item"
    >
      <TableCell variant="line-item-identity">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-medium" dir="auto">
            {row.title}
          </span>
          {row.identifiers.map((identifier) => (
            <span key={identifier} className="text-xs text-muted-foreground">
              <bdi dir="ltr">{identifier}</bdi>
            </span>
          ))}
          {row.needsConfirmation ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="warning">Price needs confirmation</Badge>
              {handlers.onConfirmPrice ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => handlers.onConfirmPrice?.(row.key)}
                >
                  Confirm QAR {row.unitPrice}
                </Button>
              ) : null}
            </div>
          ) : null}
          {row.error ? (
            <p id={errorId} role="alert" className="text-sm text-destructive">
              {row.error}
            </p>
          ) : null}
        </div>
      </TableCell>
      <TableCell variant="line-item-quantity">
        <Label htmlFor={`${id}-quantity`} variant="line-item">
          Quantity
        </Label>
        {quantityEditable ? (
          <Input
            id={`${id}-quantity`}
            inputMode="decimal"
            autoComplete="off"
            value={row.quantity}
            disabled={disabled}
            aria-invalid={row.error ? true : undefined}
            aria-describedby={row.error ? errorId : undefined}
            onChange={(event) =>
              handlers.onQuantityChange?.(row.key, event.target.value)
            }
          />
        ) : (
          <output id={`${id}-quantity`} className="tabular-nums" dir="ltr">
            {row.quantity}
          </output>
        )}
      </TableCell>
      <TableCell variant="line-item-unit">
        <Label htmlFor={`${id}-unit`} variant="line-item">
          Unit
        </Label>
        {row.packOptions.length > 0 && handlers.onPackChange ? (
          <AppSelect
            id={`${id}-unit`}
            value={row.packValue ?? ""}
            onChange={(value) => handlers.onPackChange?.(row.key, value)}
            placeholder={row.unitLabel ?? "Base unit"}
            options={[
              { value: "", label: row.unitLabel ?? "Base unit" },
              ...row.packOptions,
            ]}
            disabled={disabled}
          />
        ) : (
          <output id={`${id}-unit`}>{row.unitLabel ?? "—"}</output>
        )}
      </TableCell>
      <TableCell variant="line-item-price">
        <Label htmlFor={`${id}-price`} variant="line-item">
          Unit price (QAR)
        </Label>
        {handlers.onUnitPriceChange && row.priceEditable !== false ? (
          <Input
            id={`${id}-price`}
            inputMode="decimal"
            autoComplete="off"
            value={row.unitPrice}
            disabled={disabled}
            aria-invalid={row.error ? true : undefined}
            aria-describedby={row.error ? errorId : undefined}
            onChange={(event) =>
              handlers.onUnitPriceChange?.(row.key, event.target.value)
            }
          />
        ) : (
          <output id={`${id}-price`}>
            <MoneyText value={row.unitPrice} />
          </output>
        )}
      </TableCell>
      <TableCell variant="line-item-amount">
        <span className="sr-only @max-2xl:not-sr-only @max-2xl:mb-1 @max-2xl:text-xs @max-2xl:text-muted-foreground">
          Amount{" "}
        </span>
        {row.amount ? <MoneyText value={row.amount} /> : "—"}
      </TableCell>
      {handlers.onRemove ? (
        <TableCell variant="line-item-action">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={`Remove ${row.title}`}
            onClick={() => handlers.onRemove?.(row.key)}
          >
            <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
          </Button>
        </TableCell>
      ) : null}
    </TableRow>
  )
}

/**
 * Document line items. At wide container widths it is a table with item,
 * quantity, unit, price and amount columns. In narrower containers (such as
 * the editor form pane) each line is two compact grid rows with small visible
 * field labels, and three rows on phone-width containers. Identifiers are LTR-isolated so IMEIs
 * and SKUs read correctly in RTL layouts.
 */
export function LineItemsTable({
  rows,
  caption = "Line items",
  emptyTitle = "No items yet",
  emptyText = "Scan a barcode or IMEI, or search by name.",
  emptyHint,
  disabled = false,
  ...handlers
}: {
  rows: readonly LineItemRow[]
  caption?: string
  /** First-run placeholder shown instead of an empty table. */
  emptyTitle?: string
  emptyText?: string
  /** Optional extra guidance, for example the search shortcut. */
  emptyHint?: ReactNode
  disabled?: boolean
} & LineItemsTableHandlers) {
  if (rows.length === 0)
    return (
      <div data-slot="line-items-table" className="min-w-0">
        <Empty variant="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle role="heading" aria-level={3}>
              {emptyTitle}
            </EmptyTitle>
            <EmptyDescription>
              {emptyText}
              {emptyHint ? <> {emptyHint}</> : null}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  return (
    <div data-slot="line-items-table" className="@container min-w-0">
      <Table>
        <caption className="sr-only">{caption}</caption>
        <TableHeader className="@max-2xl:sr-only">
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead>Quantity</TableHead>
            <TableHead>Unit</TableHead>
            <TableHead>Unit price</TableHead>
            <TableHead variant="records" numeric>
              Amount
            </TableHead>
            {handlers.onRemove ? (
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <LineItemRowView
              key={row.key}
              row={row}
              disabled={disabled}
              handlers={handlers}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
