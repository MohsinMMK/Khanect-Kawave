import { useEffect, useId, useRef, useState, type ReactNode } from "react"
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

import { displayQuantity } from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"

type LineItemKind = "device" | "variant" | "service"

export type LineDiscountMode = "amount" | "percent"

/** A line's staff discount as entered (invoice editor, 0081). */
type LineItemDiscount = {
  mode: LineDiscountMode
  /** Exactly as typed; "" means no discount. */
  value: string
  /** "−QAR 10.00 (10%)" for a valid discount, shown under the amount. */
  label: string | null
  error: string | null
}

/** Editor row model; callers derive it from their own draft lines. */
export type LineItemRow = {
  key: string
  kind: LineItemKind
  title: string
  /** Exact identifiers (SKU, IMEI, serial) shown left-to-right isolated. */
  identifiers: readonly string[]
  quantity: string
  /**
   * False shows the quantity read-only even when a quantity handler is set,
   * for example an invoice service sold once. Default: editable except for
   * devices.
   */
  quantityEditable?: boolean
  /** Base or selected transaction unit, e.g. "pc". */
  unitLabel: string | null
  /** Base unit named on the base choice of the pack select; defaults to `unitLabel`. */
  baseUnitLabel?: string | null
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
  /**
   * Staff line discount, when the document allows one (`amount` is then the
   * net after it). Omit for documents without line discounts.
   */
  discount?: LineItemDiscount
}

type LineItemsTableHandlers = {
  onQuantityChange?: (key: string, quantity: string) => void
  onPackChange?: (key: string, packVersionId: string) => void
  onUnitPriceChange?: (key: string, unitPrice: string) => void
  onConfirmPrice?: (key: string) => void
  onRemove?: (key: string) => void
  onDiscountChange?: (
    key: string,
    discount: { mode: LineDiscountMode; value: string }
  ) => void
}

/**
 * The optional line discount inside the item cell: a small “Add discount”
 * text button reveals an amount field with a currency / % choice and Remove, so
 * the compact two-row grid keeps its shape. Focus moves into the field when
 * it opens and back to Add discount when it is removed.
 */
function LineDiscountControl({
  title,
  discount,
  disabled,
  onChange,
}: {
  title: string
  discount: LineItemDiscount
  disabled: boolean
  onChange: (discount: { mode: LineDiscountMode; value: string }) => void
}) {
  const id = useId()
  const [adding, setAdding] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<"input" | "add" | null>(null)
  const open = adding || discount.value !== ""
  useEffect(() => {
    // The target may appear a render later (after the parent clears the value).
    const target =
      pendingFocus.current === "input"
        ? inputRef.current
        : pendingFocus.current === "add"
          ? addRef.current
          : null
    if (!target) return
    target.focus()
    pendingFocus.current = null
  })
  if (!open)
    return (
      <Button
        ref={addRef}
        type="button"
        variant="link"
        size="text-link"
        className="self-start"
        disabled={disabled}
        aria-label={`Add discount to ${title}`}
        onClick={() => {
          pendingFocus.current = "input"
          setAdding(true)
        }}
      >
        Add discount
      </Button>
    )
  const errorId = `${id}-error`
  return (
    <div data-slot="line-discount" className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={`${id}-value`} variant="line-item-caption">
        Line discount{" "}
        {discount.mode === "percent" ? "(%)" : `(${shopCurrency()})`}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={inputRef}
          id={`${id}-value`}
          className="w-28"
          inputMode="decimal"
          autoComplete="off"
          value={discount.value}
          disabled={disabled}
          aria-invalid={discount.error ? true : undefined}
          aria-describedby={discount.error ? errorId : undefined}
          onChange={(event) => {
            // Clearing the text keeps the field open until Remove.
            setAdding(true)
            onChange({ mode: discount.mode, value: event.target.value })
          }}
        />
        <ToggleGroup
          aria-label={`Discount type for ${title}`}
          value={[discount.mode]}
          variant="outline"
          spacing={0}
          disabled={disabled}
          onValueChange={(values) => {
            const mode = values[0]
            // Choosing the active type again keeps it.
            if (mode === "amount" || mode === "percent")
              onChange({ mode, value: discount.value })
          }}
        >
          <ToggleGroupItem value="amount">{shopCurrency()}</ToggleGroupItem>
          <ToggleGroupItem value="percent" aria-label="Percent">
            %
          </ToggleGroupItem>
        </ToggleGroup>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label={`Remove discount on ${title}`}
          onClick={() => {
            pendingFocus.current = "add"
            setAdding(false)
            onChange({ mode: discount.mode, value: "" })
          }}
        >
          Remove
        </Button>
      </div>
      {discount.error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {discount.error}
        </p>
      ) : null}
    </div>
  )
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
  const quantityEditable =
    (row.quantityEditable ?? row.kind !== "device") &&
    Boolean(handlers.onQuantityChange)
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
                  Confirm {shopCurrency()} {row.unitPrice}
                </Button>
              ) : null}
            </div>
          ) : null}
          {row.error ? (
            <p id={errorId} role="alert" className="text-sm text-destructive">
              {row.error}
            </p>
          ) : null}
          {row.discount && handlers.onDiscountChange ? (
            <LineDiscountControl
              title={row.title}
              discount={row.discount}
              disabled={disabled}
              onChange={(discount) =>
                handlers.onDiscountChange?.(row.key, discount)
              }
            />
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
            {displayQuantity(row.quantity)}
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
            placeholder={row.unitLabel ?? "Unit"}
            options={[
              {
                value: "",
                label: row.baseUnitLabel ?? row.unitLabel ?? "Unit",
              },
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
          Unit price ({shopCurrency()})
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
        {row.discount?.label ? (
          <span className="block text-xs text-muted-foreground" dir="ltr">
            {row.discount.label}
          </span>
        ) : null}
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
