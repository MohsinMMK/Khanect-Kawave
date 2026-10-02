import { memo, useLayoutEffect, useRef } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Delete02Icon,
  Package01Icon,
  ServiceIcon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { MoneyText } from "@/components/money-text"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { ResolvedPrice } from "@/lib/types"

export type ConversionPreview = {
  pack_version_id: string
  transaction_quantity: string
  stock_quantity: string
  stock_precision_class: string
}

export type CartLine =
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
      quantity: string
      base_unit_symbol: string | null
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

export const SellCart = memo(function SellCart({
  lines,
  lineAmount,
  onRemove,
  onConfirm,
}: {
  lines: CartLine[]
  lineAmount: (line: CartLine) => string | null
  onRemove: (key: string) => void
  onConfirm: (key: string) => void
}) {
  const panelRef = useRef<HTMLElement | null>(null)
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
          <li
            key={line.key}
            className="sell-cart-line grid min-w-0 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg bg-muted/40 px-3 py-4 sm:grid-cols-[3rem_minmax(0,1fr)_auto]"
          >
            <div className="flex size-8 items-center justify-center rounded-lg bg-muted sm:size-12">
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
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold break-words sm:text-base">
                {line.label}
              </p>
              {line.kind === "device" ? (
                <p
                  className="mt-1 text-xs break-all text-foreground/70"
                  dir="auto"
                >
                  IMEI / serial: {line.identifier}
                </p>
              ) : (
                <p className="mt-1 text-xs text-foreground/70 capitalize">
                  {line.kind}
                </p>
              )}
              <p className="mt-1 text-xs text-foreground/65">
                {line.price_source.source_label}
                {line.price_overridden ? " · manual override" : ""}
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
                    size="sm"
                    variant="outline"
                    onClick={() => onConfirm(line.key)}
                  >
                    Confirm QAR {line.unit_price}
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="sell-cart-remove flex justify-end">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="min-w-10"
                aria-label={`Remove ${line.label}`}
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
              <span className="font-semibold sm:text-base">
                {lineAmount(line) ? (
                  <MoneyText value={lineAmount(line) ?? "0.00"} />
                ) : (
                  "Invalid amount"
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
})
