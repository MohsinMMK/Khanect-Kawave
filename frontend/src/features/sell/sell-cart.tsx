import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Delete02Icon,
  Package01Icon,
  PencilEdit02Icon,
  ServiceIcon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { Badge } from "@/components/ui/badge"
import { RecordPanel } from "@/components/ui/record-panel"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { isQuantityString, isWholeQuantity, parseStaffMoney } from "@/lib/money"
import type { ResolvedPrice } from "@/lib/types"

export type ConversionPreview = {
  pack_version_id: string
  transaction_quantity: string
  stock_quantity: string
  stock_precision_class: string
}

/**
 * Optional staff line discount carried by document-editor lines only (the
 * POS cart never sets it): money or a percent, never both. Absent fields keep
 * the sale command, preview key and request hash unchanged.
 */
export type CartLineDiscount = {
  discount_amount?: string
  discount_percent?: string
}

export type CartLine = CartLineDiscount & {
  attention?: string | null
  held_conversion_attention?: boolean
  /** Set on a restored held-cart line whose item appears more than once. */
  repeated_attention?: boolean
} & (
    | {
        key: string
        kind: "device"
        device_id: string
        identifier: string
        label: string
        unit_price: string
        variant_id: string
        price_source: ResolvedPrice
        price_overridden: boolean
        price_needs_confirmation: boolean
      }
    | {
        key: string
        kind: "accessory"
        variant_id: string
        label: string
        /** Secondary to the title; display only, never sent. */
        item_code?: string
        quantity: string
        base_unit_symbol: string | null
        stock_precision_class: "whole" | "measured" | null
        pack_version_id?: string
        transaction_unit_symbol?: string
        conversion?: ConversionPreview
        unit_price: string
        price_source: ResolvedPrice
        price_overridden: boolean
        price_needs_confirmation: boolean
      }
    | {
        key: string
        kind: "service"
        service_id: string
        label: string
        unit_price: string
        price_source: ResolvedPrice
        price_overridden: boolean
        price_needs_confirmation: boolean
      }
  )

export const SellCart = memo(function SellCart({
  lines,
  lineAmount,
  onRemove,
  onConfirm,
  onSaveAccessory,
  onSaveService,
  onSaveDevice,
  locked = false,
  onEditPendingChange,
}: {
  lines: CartLine[]
  lineAmount: (line: CartLine) => string | null
  onRemove: (key: string) => void
  onConfirm: (key: string) => void
  onSaveAccessory: (
    key: string,
    quantity: string,
    unitPrice: string
  ) => Promise<string | null>
  onSaveService: (key: string, unitPrice: string) => Promise<string | null>
  onSaveDevice: (key: string, unitPrice: string) => Promise<string | null>
  locked?: boolean
  onEditPendingChange?: (pending: boolean) => void
}) {
  const panelRef = useRef<HTMLElement | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [draftQuantity, setDraftQuantity] = useState("")
  const [draftPrice, setDraftPrice] = useState("")
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const editTriggerRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const firstEditFieldRef = useRef<HTMLInputElement | null>(null)
  const previousEditingKey = useRef<string | null>(null)
  const pendingFocusKey = useRef<string | null>(null)
  const refocusAfterFailure = useRef(false)
  useEffect(() => {
    // The cart fieldset is disabled while saving, so focus returns only once
    // the edit fields are enabled again.
    if (!refocusAfterFailure.current || editSaving || locked) return
    refocusAfterFailure.current = false
    firstEditFieldRef.current?.focus({ preventScroll: true })
  }, [editSaving, locked])
  useEffect(() => {
    if (editingKey) {
      if (previousEditingKey.current !== editingKey) {
        previousEditingKey.current = editingKey
        firstEditFieldRef.current?.focus({ preventScroll: true })
      }
      return
    }
    if (previousEditingKey.current) {
      pendingFocusKey.current = previousEditingKey.current
      previousEditingKey.current = null
    }
    const key = pendingFocusKey.current
    if (!key) return
    const target = editTriggerRefs.current.get(key)
    if (!target) {
      pendingFocusKey.current = null
    } else if (!locked && !target.disabled) {
      target.focus({ preventScroll: true })
      pendingFocusKey.current = null
    }
  }, [editingKey, locked])

  function startEdit(line: CartLine) {
    if (locked || editSaving) return
    setEditingKey(line.key)
    setDraftQuantity(line.kind === "accessory" ? line.quantity : "1")
    setDraftPrice(line.unit_price)
    setEditError(null)
  }

  function cancelEdit() {
    if (editSaving) return
    setEditingKey(null)
    setDraftQuantity("")
    setDraftPrice("")
    setEditError(null)
  }

  async function saveEdit(line: CartLine) {
    const quantity = draftQuantity.trim()
    const price = draftPrice.trim()
    if (line.kind === "accessory") {
      if (!isQuantityString(quantity) || Number(quantity) <= 0) {
        setEditError("Enter a positive quantity with up to 4 decimals")
        return
      }
      if (
        !line.pack_version_id &&
        line.stock_precision_class === "whole" &&
        !isWholeQuantity(quantity)
      ) {
        setEditError("Whole-unit stock needs an integer quantity")
        return
      }
    }
    if (!parseStaffMoney(price)) {
      setEditError("Enter a QAR price with no more than 2 decimal places")
      return
    }
    setEditError(null)
    setEditSaving(true)
    onEditPendingChange?.(true)
    try {
      const failure =
        line.kind === "accessory"
          ? await onSaveAccessory(line.key, quantity, price)
          : line.kind === "service"
            ? await onSaveService(line.key, price)
            : await onSaveDevice(line.key, price)
      if (failure) {
        setEditError(failure)
        refocusAfterFailure.current = true
        return
      }
      setEditingKey(null)
      setDraftQuantity("")
      setDraftPrice("")
    } finally {
      setEditSaving(false)
      onEditPendingChange?.(false)
    }
  }
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || lines.length === 0) return
    const list = panel.querySelector("ul")
    if (!list) return
    const entry = panel
      .closest('[data-slot="form-sheet-body"]')
      ?.querySelector('[aria-label="Add sale items"]')
    const overlay = panel.closest(
      '[data-slot="drawer-popup"], [data-slot="sheet-content"]'
    )
    const header = overlay?.querySelector(
      '[data-slot="drawer-header"], [data-slot="sheet-header"]'
    )
    const footer = overlay?.querySelector(
      '[data-slot="drawer-footer"], [data-slot="sheet-footer"]'
    )
    const updateHeight = () => {
      const rows = Array.from(list.children).slice(0, 3)
      const heights = rows.map((row) => row.getBoundingClientRect().height)
      const gap = Number.parseFloat(getComputedStyle(list).rowGap) || 8
      // Measure actual rows so long identifiers, packs and price confirmation
      // remain readable; the third row provides the scroll hint.
      const rowCap =
        heights.length >= 3
          ? heights[0]! + heights[1]! + heights[2]! / 2 + gap * 2
          : heights.reduce((total, height) => total + height, 0) +
            gap * Math.max(0, heights.length - 1)
      const cartHeading =
        panel.previousElementSibling?.getBoundingClientRect().height ?? 44
      const entryHeight =
        window.innerWidth < 1024
          ? (entry?.getBoundingClientRect().height ?? 0)
          : 0
      const available =
        window.innerHeight * 0.94 -
        (header?.getBoundingClientRect().height ?? 0) -
        (footer?.getBoundingClientRect().height ?? 0) -
        entryHeight -
        cartHeading -
        72
      // Short screens still allow one complete row; the form body remains
      // scrollable when even the entry form cannot fit above the footer.
      const cap = Math.min(rowCap, Math.max(heights[0] ?? 0, available))
      panel.style.setProperty("--sell-cart-max-height", `${Math.ceil(cap)}px`)
    }
    updateHeight()
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateHeight)
    Array.from(list.children)
      .slice(0, 3)
      .forEach((row) => observer?.observe(row))
    if (entry) observer?.observe(entry)
    if (header) observer?.observe(header)
    if (footer) observer?.observe(footer)
    window.addEventListener("resize", updateHeight)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", updateHeight)
    }
  }, [lines])

  if (lines.length === 0) return null

  return (
    <section
      ref={panelRef}
      tabIndex={0}
      aria-label="Cart contents"
      className="sell-cart-panel min-w-0"
    >
      <ul aria-label="Cart items" className="flex flex-col gap-2">
        {lines.map((line) => (
          <RecordPanel
            key={line.key}
            variant="muted"
            padding="sm"
            spacing="cartLine"
            render={<li />}
            className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center sm:grid-cols-[3rem_minmax(0,1fr)_auto]"
          >
            <IconTile size="lg" className="size-8 text-foreground sm:size-12">
              <HugeiconsIcon
                icon={
                  line.kind === "device"
                    ? SmartPhone01Icon
                    : line.kind === "accessory"
                      ? Package01Icon
                      : ServiceIcon
                }
                size={26}
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </IconTile>
            <div className="min-w-0">
              <p className="text-sm font-medium break-words sm:text-base">
                {line.label}
              </p>
              {line.attention ? (
                <p role="alert" className="text-sm text-destructive">
                  {line.attention}
                </p>
              ) : null}
              {line.kind === "device" ? (
                <p
                  className="mt-1 text-xs break-all text-foreground/70"
                  dir="auto"
                >
                  IMEI / serial: {line.identifier}
                </p>
              ) : (
                <p className="mt-1 text-xs text-foreground/70">
                  {line.kind === "accessory" ? "Accessory" : "Service"}
                  {line.kind === "accessory" && line.item_code
                    ? ` · Item code ${line.item_code}`
                    : ""}
                </p>
              )}
              <p className="mt-1 text-xs text-foreground/65">
                {line.price_source.source_label}
                {line.price_overridden ? " · price changed" : ""}
              </p>
              {line.kind === "accessory" && line.conversion ? (
                <p className="mt-1 text-xs text-foreground/65">
                  {line.conversion.transaction_quantity}{" "}
                  {line.transaction_unit_symbol} →{" "}
                  {line.conversion.stock_quantity}{" "}
                  {line.base_unit_symbol ?? "stock"}
                </p>
              ) : null}
              {line.price_needs_confirmation ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge variant="outline">Price needs confirmation</Badge>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={locked}
                    onClick={() => onConfirm(line.key)}
                  >
                    Confirm QAR {line.unit_price}
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="sell-cart-remove flex flex-col items-end justify-start gap-1">
              {editingKey !== line.key ? (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="min-w-10"
                  aria-label={`Edit ${line.label}`}
                  disabled={locked}
                  ref={(element) => {
                    editTriggerRefs.current.set(line.key, element)
                  }}
                  onClick={() => startEdit(line)}
                >
                  <HugeiconsIcon
                    icon={PencilEdit02Icon}
                    size={20}
                    aria-hidden="true"
                  />
                </Button>
              ) : null}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="min-w-10"
                aria-label={`Remove ${line.label}`}
                disabled={locked || editSaving}
                onClick={() => onRemove(line.key)}
              >
                <HugeiconsIcon
                  icon={Delete02Icon}
                  size={20}
                  aria-hidden="true"
                />
              </Button>
            </div>
            <div className="sell-cart-totals col-start-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
              <span className="sell-cart-quantity text-foreground/70">
                Qty{" "}
                <span className="ms-1 font-medium text-foreground">
                  {line.kind === "accessory"
                    ? `${line.quantity}${line.transaction_unit_symbol ? ` ${line.transaction_unit_symbol}` : line.base_unit_symbol ? ` ${line.base_unit_symbol}` : ""}`
                    : "1"}
                </span>
              </span>
              <span className="font-medium sm:text-base">
                {lineAmount(line) ? (
                  <MoneyText value={lineAmount(line) ?? "0.00"} />
                ) : (
                  "Invalid amount"
                )}
              </span>
            </div>
            {editingKey === line.key ? (
              <FieldGroup density="compact" className="col-span-full min-w-0">
                {line.kind === "accessory" ? (
                  <Field>
                    <FieldLabel htmlFor={`sell-cart-edit-qty-${line.key}`}>
                      Quantity
                      {(line.transaction_unit_symbol ?? line.base_unit_symbol)
                        ? ` (${line.transaction_unit_symbol ?? line.base_unit_symbol})`
                        : ""}
                    </FieldLabel>
                    <Input
                      id={`sell-cart-edit-qty-${line.key}`}
                      aria-label={`Quantity for ${line.label}`}
                      value={draftQuantity}
                      onChange={(event) => setDraftQuantity(event.target.value)}
                      disabled={editSaving}
                      inputMode="decimal"
                      autoComplete="off"
                      ref={firstEditFieldRef}
                    />
                  </Field>
                ) : null}
                <Field>
                  <FieldLabel htmlFor={`sell-cart-edit-price-${line.key}`}>
                    Unit price (QAR)
                  </FieldLabel>
                  <Input
                    id={`sell-cart-edit-price-${line.key}`}
                    aria-label={`Unit price for ${line.label}`}
                    value={draftPrice}
                    onChange={(event) => setDraftPrice(event.target.value)}
                    disabled={editSaving}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    ref={
                      line.kind === "accessory" ? undefined : firstEditFieldRef
                    }
                  />
                </Field>
                {line.kind === "accessory" && line.pack_version_id ? (
                  <p className="text-xs text-foreground/65">
                    The unit stays {line.transaction_unit_symbol ?? "pack"}; the
                    stock quantity is checked again before saving.
                  </p>
                ) : null}
                {editingKey === line.key && editError ? (
                  <p role="alert" className="text-sm text-destructive">
                    {editError}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    disabled={editSaving || locked}
                    onClick={() => void saveEdit(line)}
                  >
                    {editSaving ? "Saving…" : "Save changes"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={editSaving}
                    onClick={cancelEdit}
                  >
                    Cancel
                  </Button>
                </div>
              </FieldGroup>
            ) : null}
          </RecordPanel>
        ))}
      </ul>
    </section>
  )
})
