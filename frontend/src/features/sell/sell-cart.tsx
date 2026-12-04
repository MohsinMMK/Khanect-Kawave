import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  Delete02Icon,
  Package01Icon,
  ServiceIcon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QuantityStepper } from "@/components/quantity-stepper"
import { Badge } from "@/components/ui/badge"
import { RecordPanel } from "@/components/ui/record-panel"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { variantImageUrl } from "@/lib/api"
import {
  isQuantityString,
  isWholeQuantity,
  moneyDecimalsRule,
  parseStaffMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import type { ResolvedPrice } from "@/lib/types"

import { optionsSummary, type CartLineOption } from "./item-options"
import { hasCardNumberRun, MAX_KITCHEN_NOTE_LENGTH } from "./kitchen-note"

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
  /** A note for the kitchen (table service); held, printed, never stored on the sale. */
  note?: string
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
        /** Chosen options of a made-to-order item; the price includes them. */
        options?: CartLineOption[]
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
  devicesShown = true,
  onSaveNote,
  onNoteInvalid,
  beside = false,
  images,
  addonItems,
  addonsOpenKey = null,
  addonPanel = null,
  onAddons,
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
  /** With device tracking off, stock lines read "Item", not "Accessory". */
  devicesShown?: boolean
  /** Table service: each line can carry a note for the kitchen. */
  onSaveNote?: (key: string, note: string) => void
  /** A line's note field holds a refused note (true) or no longer does. */
  onNoteInvalid?: (key: string, invalid: boolean) => void
  /**
   * The cart sits in a column beside the items, so its lines may take the
   * column's height instead of showing three and scrolling.
   */
  beside?: boolean
  /** Each item's photo, by item id, for the line's thumbnail. */
  images?: ReadonlyMap<string, string>
  /** Items with add-ons, whose lines can change them in place. */
  addonItems?: ReadonlySet<string>
  /** The line whose add-on panel is open, and the panel itself. */
  addonsOpenKey?: string | null
  addonPanel?: ReactNode
  onAddons?: (key: string) => void
}) {
  const panelRef = useRef<HTMLElement | null>(null)
  // Lines save on their own; checkout stays locked while any of them is
  // saving, and the cart's own lock does not take their fields away.
  const savingKeys = useRef(new Set<string>())
  const [savingCount, setSavingCount] = useState(0)
  const setLineSaving = useCallback(
    (key: string, saving: boolean) => {
      if (saving) savingKeys.current.add(key)
      else savingKeys.current.delete(key)
      setSavingCount(savingKeys.current.size)
      onEditPendingChange?.(savingKeys.current.size > 0)
    },
    [onEditPendingChange]
  )
  const fieldsLocked = locked && savingCount === 0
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
    const page = panel.closest('[data-slot="sell-page"]')
    const pageFooter = page?.querySelector('[data-slot="sell-page-footer"]')
    const pageBand = page?.firstElementChild
    const updateHeight = () => {
      if (beside) {
        // The column sticks under the page's band and above its footer; the
        // lines take what is left, keeping at least one whole line.
        const first = list.firstElementChild?.getBoundingClientRect().height
        const heading =
          panel.previousElementSibling?.getBoundingClientRect().height ?? 44
        const fill =
          window.innerHeight -
          (pageBand?.getBoundingClientRect().height ?? 0) -
          (pageFooter?.getBoundingClientRect().height ?? 0) -
          heading -
          64
        panel.style.setProperty(
          "--sell-cart-max-height",
          `${Math.ceil(Math.max(first ?? 0, fill))}px`
        )
        return
      }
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
    if (beside && pageFooter) observer?.observe(pageFooter)
    window.addEventListener("resize", updateHeight)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", updateHeight)
    }
  }, [lines, beside])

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
            className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center"
          >
            <CartLineThumbnail
              line={line}
              imageId={
                line.kind === "service"
                  ? undefined
                  : images?.get(line.variant_id)
              }
            />
            <div className="min-w-0">
              <p className="text-sm font-medium break-words">{line.label}</p>
              {line.kind === "accessory" && line.options?.length ? (
                <p className="text-sm break-words text-foreground/80">
                  {optionsSummary(line.options)}
                </p>
              ) : null}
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
                  {line.kind === "accessory"
                    ? devicesShown
                      ? "Accessory"
                      : "Item"
                    : "Service"}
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
                    Confirm {shopCurrency()} {line.unit_price}
                  </Button>
                </div>
              ) : null}
              {onSaveNote ? (
                <CartLineNote
                  line={line}
                  locked={fieldsLocked}
                  onSave={(note) => onSaveNote(line.key, note)}
                  onInvalidChange={(invalid) =>
                    onNoteInvalid?.(line.key, invalid)
                  }
                />
              ) : null}
            </div>
            <div className="flex items-start justify-end gap-1 self-start">
              {line.kind === "accessory" &&
              onAddons &&
              addonItems?.has(line.variant_id) ? (
                <Button
                  type="button"
                  size="icon-lg"
                  variant={addonsOpenKey === line.key ? "secondary" : "ghost"}
                  id={`sell-line-addons-toggle-${line.key}`}
                  aria-label={`Add-ons for ${line.label}`}
                  aria-expanded={addonsOpenKey === line.key}
                  aria-controls={
                    addonsOpenKey === line.key
                      ? `sell-line-addons-${line.key}`
                      : undefined
                  }
                  disabled={locked}
                  onClick={() => onAddons(line.key)}
                >
                  <HugeiconsIcon
                    icon={ArrowDown01Icon}
                    aria-hidden="true"
                    className={
                      addonsOpenKey === line.key ? "rotate-180" : undefined
                    }
                  />
                </Button>
              ) : null}
              <Button
                type="button"
                size="icon-lg"
                variant="ghost"
                aria-label={`Remove ${line.label}`}
                disabled={locked}
                onClick={() => onRemove(line.key)}
              >
                <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
              </Button>
            </div>
            <CartLineFields
              line={line}
              amount={lineAmount(line)}
              locked={fieldsLocked}
              onSave={(quantity, unitPrice) =>
                line.kind === "accessory"
                  ? onSaveAccessory(line.key, quantity, unitPrice)
                  : line.kind === "service"
                    ? onSaveService(line.key, unitPrice)
                    : onSaveDevice(line.key, unitPrice)
              }
              onSavingChange={(saving) => setLineSaving(line.key, saving)}
            />
            {addonsOpenKey === line.key && addonPanel ? (
              <div className="col-span-full">{addonPanel}</div>
            ) : null}
          </RecordPanel>
        ))}
      </ul>
    </section>
  )
})

/**
 * A line's 48px thumbnail (owner decision, 4 Dec 2026): the item's photo,
 * cropped to fill, else the icon of its kind.
 */
function CartLineThumbnail({
  line,
  imageId,
}: {
  line: CartLine
  imageId: string | undefined
}) {
  return (
    <IconTile size="lg" className="text-foreground">
      {imageId && line.kind !== "service" ? (
        <img
          src={variantImageUrl(line.variant_id, imageId)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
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
      )}
    </IconTile>
  )
}

/**
 * A line's kitchen note ("No onions"), an open field like every record
 * field: hidden behind "Add note" until wanted, saved on leave or Enter,
 * Escape puts the saved note back. It stays with the held order and the
 * kitchen ticket and never reaches the posted sale.
 */
function CartLineNote({
  line,
  locked,
  onSave,
  onInvalidChange,
}: {
  line: CartLine
  locked: boolean
  onSave: (note: string) => void
  onInvalidChange?: (invalid: boolean) => void
}) {
  const id = useId()
  const saved = line.note ?? ""
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(saved)
  const [error, setError] = useState<string | null>(null)
  // "Add note" moves focus into the field it reveals.
  const focusOnOpen = useRef(false)
  // A note restored with a held order shows its field straight away.
  const shown = open || saved !== ""
  const [lastSaved, setLastSaved] = useState(saved)
  if (lastSaved !== saved) {
    setLastSaved(saved)
    setDraft(saved)
  }

  function commit() {
    const next = draft.trim()
    if (hasCardNumberRun(next)) {
      setError("Leave card numbers out of kitchen notes.")
      onInvalidChange?.(true)
      return
    }
    setError(null)
    onInvalidChange?.(false)
    if (next !== saved) onSave(next)
    if (!next) setOpen(false)
  }

  if (!shown)
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ms-2 mt-1"
        disabled={locked}
        onClick={() => {
          focusOnOpen.current = true
          setOpen(true)
        }}
      >
        Add note
      </Button>
    )
  return (
    <Field className="mt-2" data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={`${id}-note`} className="sr-only">
        Kitchen note for {line.label}
      </FieldLabel>
      <Input
        ref={(node) => {
          if (node && focusOnOpen.current) {
            focusOnOpen.current = false
            node.focus()
          }
        }}
        id={`${id}-note`}
        value={draft}
        placeholder="Note for the kitchen"
        maxLength={MAX_KITCHEN_NOTE_LENGTH}
        autoComplete="off"
        disabled={locked}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-note-error` : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            commit()
          } else if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            setDraft(saved)
            setError(null)
            onInvalidChange?.(false)
            if (!saved) setOpen(false)
          }
        }}
      />
      {error ? (
        <p
          id={`${id}-note-error`}
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
    </Field>
  )
}

/** How long a run of quantity steps waits before it saves. */
const STEP_SAVE_DELAY_MS = 400

type LineDraft = { quantity: string; price: string }

function savedDraft(line: CartLine): LineDraft {
  return {
    quantity: line.kind === "accessory" ? line.quantity : "1",
    price: line.unit_price,
  }
}

/**
 * The typed values say the same as the saved ones ("5" and "5.00"), so
 * leaving the field again after a save does not save the same change twice.
 */
function sameAsSaved(draft: LineDraft, saved: LineDraft): boolean {
  const sameQuantity =
    draft.quantity === saved.quantity ||
    (isQuantityString(draft.quantity) &&
      isQuantityString(saved.quantity) &&
      Number(draft.quantity) === Number(saved.quantity))
  const typedPrice = parseStaffMoney(draft.price)
  const samePrice =
    draft.price === saved.price ||
    (typedPrice !== null && typedPrice === parseStaffMoney(saved.price))
  return sameQuantity && samePrice
}

function draftProblem(line: CartLine, draft: LineDraft): string | null {
  if (line.kind === "accessory") {
    if (!isQuantityString(draft.quantity) || Number(draft.quantity) <= 0)
      return "Enter a positive quantity with up to 4 decimals"
    if (
      !line.pack_version_id &&
      line.stock_precision_class === "whole" &&
      !isWholeQuantity(draft.quantity)
    )
      return "Whole-unit stock needs an integer quantity"
  }
  if (!parseStaffMoney(draft.price))
    return `Enter a ${shopCurrency()} price ${moneyDecimalsRule()}`
  return null
}

/**
 * A cart line's quantity (accessories, with decrease and increase buttons)
 * and unit price as open fields, the same in the cart as everywhere a
 * record is edited: leaving a field or Enter saves it, a quantity step
 * saves a moment after the last step, and Escape puts the saved value
 * back. Errors show under the fields and keep the typed value to fix.
 * Devices and services sell one at a time, so they show only the price.
 */
function CartLineFields({
  line,
  amount,
  locked,
  onSave,
  onSavingChange,
}: {
  line: CartLine
  amount: string | null
  locked: boolean
  onSave: (quantity: string, unitPrice: string) => Promise<string | null>
  onSavingChange: (saving: boolean) => void
}) {
  const id = useId()
  const errorId = `${id}-error`
  const saved = savedDraft(line)
  const [draft, setDraftState] = useState<LineDraft>(saved)
  const [error, setError] = useState<string | null>(null)
  const draftRef = useRef(draft)
  const latest = useRef({ line, onSave, onSavingChange })
  useLayoutEffect(() => {
    latest.current = { line, onSave, onSavingChange }
  })
  const saving = useRef(false)
  const [savingShown, setSavingShown] = useState(false)
  const queued = useRef<LineDraft | null>(null)
  const stepTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(stepTimer.current), [])
  // Mirrors the refs above for render: a change of the seller's is on its way.
  const [changePending, setChangePending] = useState(false)
  function syncChangePending() {
    setChangePending(
      saving.current ||
        queued.current !== null ||
        stepTimer.current !== undefined
    )
  }

  // The sale waits (Continue, Hold, changing customer) while a change of the
  // seller's is on its way, including a quantity step still in its delay.
  useEffect(() => {
    if (!changePending) return
    latest.current.onSavingChange(true)
    return () => latest.current.onSavingChange(false)
  }, [changePending])

  function setDraft(next: LineDraft) {
    draftRef.current = next
    setDraftState(next)
  }

  // A saved change (here, a price confirmation or a new customer's price)
  // shows in the fields unless a change of the seller's is still on its way.
  const [seen, setSeen] = useState(saved)
  if (seen.quantity !== saved.quantity || seen.price !== saved.price) {
    setSeen(saved)
    if (!changePending) setDraftState(saved)
  }
  // Handlers set the ref at once through setDraft; this catches the reset above.
  useLayoutEffect(() => {
    draftRef.current = draft
  })

  async function commit(next: LineDraft) {
    window.clearTimeout(stepTimer.current)
    stepTimer.current = undefined
    syncChangePending()
    const trimmed = { quantity: next.quantity.trim(), price: next.price.trim() }
    if (sameAsSaved(trimmed, savedDraft(latest.current.line))) {
      setError(null)
      return
    }
    const problem = draftProblem(latest.current.line, trimmed)
    if (problem) {
      setError(problem)
      return
    }
    if (saving.current) {
      queued.current = trimmed
      syncChangePending()
      return
    }
    saving.current = true
    syncChangePending()
    setSavingShown(true)
    setError(null)
    try {
      setError(await latest.current.onSave(trimmed.quantity, trimmed.price))
    } finally {
      saving.current = false
      setSavingShown(false)
      const again = queued.current
      queued.current = null
      syncChangePending()
      if (again) void commit(again)
    }
  }

  function restore() {
    window.clearTimeout(stepTimer.current)
    stepTimer.current = undefined
    queued.current = null
    syncChangePending()
    setDraft(savedDraft(latest.current.line))
    setError(null)
  }

  function onFieldKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === "Enter") {
      event.preventDefault()
      void commit(draftRef.current)
    } else if (event.key === "Escape") {
      // Escape here restores the field; it must not also close the sheet.
      event.preventDefault()
      event.stopPropagation()
      restore()
    }
  }

  const unit =
    line.kind === "accessory"
      ? (line.transaction_unit_symbol ?? line.base_unit_symbol)
      : null

  return (
    <div className="col-span-full flex min-w-0 flex-col gap-2 sm:col-start-2">
      <div className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2">
        {line.kind === "accessory" ? (
          <Field className="w-36 shrink-0">
            <FieldLabel htmlFor={`${id}-qty`}>
              Quantity in cart{unit ? ` (${unit})` : ""}
            </FieldLabel>
            <QuantityStepper
              id={`${id}-qty`}
              label={line.label}
              value={draft.quantity}
              onValueChange={(quantity) =>
                setDraft({ ...draftRef.current, quantity })
              }
              onStep={() => {
                window.clearTimeout(stepTimer.current)
                stepTimer.current = window.setTimeout(
                  () => void commit(draftRef.current),
                  STEP_SAVE_DELAY_MS
                )
                syncChangePending()
              }}
              onBlur={() => void commit(draftRef.current)}
              onKeyDown={onFieldKey}
              disabled={locked}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
          </Field>
        ) : null}
        <Field className="w-32 shrink-0">
          <FieldLabel htmlFor={`${id}-price`}>
            Price each ({shopCurrency()})
          </FieldLabel>
          <Input
            id={`${id}-price`}
            aria-label={`Unit price for ${line.label}`}
            value={draft.price}
            onChange={(event) =>
              setDraft({ ...draftRef.current, price: event.target.value })
            }
            onBlur={() => void commit(draftRef.current)}
            onKeyDown={onFieldKey}
            disabled={locked}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
          />
        </Field>
        <span className="ms-auto flex flex-col items-end pb-2 text-sm font-medium">
          {amount ? <MoneyText value={amount} /> : "Invalid amount"}
          <span
            role="status"
            className="text-xs font-normal text-foreground/65"
          >
            {savingShown ? "Saving…" : null}
          </span>
        </span>
      </div>
      {line.kind === "accessory" && line.pack_version_id ? (
        <p className="text-xs text-foreground/65">
          The unit stays {line.transaction_unit_symbol ?? "pack"}; the stock
          quantity is checked again before saving.
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
