import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BarcodeScanIcon,
  HashtagIcon,
  Layers01Icon,
  Money03Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseNumberCell,
  DatabasePickerCell,
  DatabaseReadCell,
} from "@/components/database/database-cells"
import { DatabaseCellContext } from "@/components/database/database-lines-model"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DatabaseCellBox } from "@/components/ui/database"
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

import { displayQuantity, formatMoney } from "@/lib/money"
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
 * the discount adds no column. Focus moves into the field when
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

/**
 * The item cell: name, LTR-isolated identifiers, the price confirmation,
 * the line's problem (which also describes the quantity and price fields)
 * and the optional line discount.
 */
function LineItemIdentity({
  row,
  errorId,
  disabled,
  handlers,
}: {
  row: LineItemRow
  errorId: string
  disabled: boolean
  handlers: LineItemsTableHandlers
}) {
  return (
    <DatabaseCellBox wrapped>
      <div data-kind={row.kind} className="flex w-full min-w-0 flex-col gap-1">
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
    </DatabaseCellBox>
  )
}

/**
 * A figure typed on the line (quantity, unit price): the shared number cell,
 * live (`onChange`), so the editor totals as typed. A plain Enter saves the
 * editor's form, Ctrl/Cmd+Enter reaches its primary action, Escape puts back
 * the figure. The line's problem, shown under its name, also describes the
 * figure: the shared `lineError` only describes the name cell.
 */
function LineFigureInput({
  label,
  value,
  errorId,
  disabled,
  onChange,
}: {
  label: string
  value: string
  /** The line's problem, when it has one. */
  errorId: string | undefined
  disabled: boolean
  onChange: (next: string) => void
}) {
  return (
    <DatabaseCellContext.Provider
      value={{
        readOnly: false,
        invalid: Boolean(errorId),
        describedBy: errorId,
      }}
    >
      <DatabaseNumberCell
        label={label}
        value={value}
        placeholder=""
        disabled={disabled}
        onChange={onChange}
      />
    </DatabaseCellContext.Provider>
  )
}

/** The base unit's choice in the unit picker ("" is the picker's none). */
const BASE_UNIT = "__base"

/**
 * Document line items on the shared lines table (`DatabaseLinesTable`):
 * item, quantity, unit, unit price and amount. The editor owns the lines,
 * their maths and their problems; this only lays them out. In narrow
 * containers each line stacks into labelled rows. Identifiers are
 * LTR-isolated so IMEIs and SKUs read correctly in RTL layouts.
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
  const base = useId()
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

  const place = new Map(rows.map((row, index) => [row.key, index]))
  const errorIdOf = (row: LineItemRow) => `${base}-${place.get(row.key)}-error`
  const shownErrorId = (row: LineItemRow) =>
    row.error ? errorIdOf(row) : undefined
  const priceLabel = `Unit price (${shopCurrency()})`

  const columns: DatabaseColumn<LineItemRow>[] = [
    {
      id: "item",
      type: "text",
      label: "Item",
      icon: PackageIcon,
      width: 320,
      title: true,
      value: (row) => row.title,
      // Always wrapped: the cell holds the identifiers and the discount.
      cell: (row) => (
        <LineItemIdentity
          row={row}
          errorId={errorIdOf(row)}
          disabled={disabled}
          handlers={handlers}
        />
      ),
    },
    {
      id: "quantity",
      type: "quantity",
      label: "Quantity",
      icon: HashtagIcon,
      width: 110,
      numeric: true,
      value: (row) => Number(row.quantity) || null,
      cell: (row) => {
        const editable =
          (row.quantityEditable ?? row.kind !== "device") &&
          Boolean(handlers.onQuantityChange)
        return editable ? (
          <LineFigureInput
            label="Quantity"
            value={row.quantity}
            errorId={shownErrorId(row)}
            disabled={disabled}
            onChange={(next) => handlers.onQuantityChange?.(row.key, next)}
          />
        ) : (
          <DatabaseReadCell numeric>
            <output aria-label="Quantity" className="tabular-nums" dir="ltr">
              {displayQuantity(row.quantity)}
            </output>
          </DatabaseReadCell>
        )
      },
    },
    {
      id: "unit",
      type: "text",
      label: "Unit",
      icon: Layers01Icon,
      width: 150,
      value: (row) => row.unitLabel,
      cell: (row) =>
        row.packOptions.length > 0 && handlers.onPackChange ? (
          <DatabasePickerCell
            label="Unit"
            value={row.packValue || BASE_UNIT}
            options={[
              {
                value: BASE_UNIT,
                label: row.baseUnitLabel ?? row.unitLabel ?? "Unit",
              },
              ...row.packOptions,
            ]}
            placeholder={row.unitLabel ?? "Unit"}
            disabled={disabled}
            onChange={(next) =>
              handlers.onPackChange?.(row.key, next === BASE_UNIT ? "" : next)
            }
          />
        ) : (
          <DatabaseReadCell>
            {row.unitLabel ? (
              <output aria-label="Unit">{row.unitLabel}</output>
            ) : null}
          </DatabaseReadCell>
        ),
    },
    {
      id: "price",
      type: "money",
      label: "Unit price",
      icon: Tag01Icon,
      width: 150,
      numeric: true,
      money: true,
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.unitPrice) || null,
      cell: (row) =>
        handlers.onUnitPriceChange && row.priceEditable !== false ? (
          <LineFigureInput
            label={priceLabel}
            value={row.unitPrice}
            errorId={shownErrorId(row)}
            disabled={disabled}
            onChange={(next) => handlers.onUnitPriceChange?.(row.key, next)}
          />
        ) : (
          <DatabaseReadCell numeric>
            <output aria-label={priceLabel}>
              <MoneyText value={row.unitPrice} />
            </output>
          </DatabaseReadCell>
        ),
    },
    {
      id: "amount",
      type: "money",
      label: "Amount",
      icon: Money03Icon,
      width: 160,
      numeric: true,
      money: true,
      format: (value) => formatMoney(String(value)),
      value: (row) => (row.amount === null ? null : Number(row.amount)),
      cell: (row) =>
        row.discount?.label ? (
          <DatabaseCellBox wrapped numeric>
            <span className="flex flex-col items-end">
              {row.amount ? <MoneyText value={row.amount} /> : "—"}
              <span className="text-xs text-muted-foreground" dir="ltr">
                {row.discount.label}
              </span>
            </span>
          </DatabaseCellBox>
        ) : (
          <DatabaseReadCell numeric>
            {row.amount ? <MoneyText value={row.amount} /> : null}
          </DatabaseReadCell>
        ),
    },
  ]

  return (
    <div data-slot="line-items-table" className="min-w-0">
      <DatabaseLinesTable
        label={caption}
        storageKey="kawave.sales-documents.line-items.views.v1"
        columns={columns}
        rows={rows}
        rowId={(row) => row.key}
        rowLabel={(row) => row.title}
        onRemove={handlers.onRemove}
        canRemove={() => !disabled}
      />
    </div>
  )
}
