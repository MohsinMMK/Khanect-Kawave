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
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  AddCircleIcon,
  BarCode01Icon,
  Calendar03Icon,
  HashtagIcon,
  Note01Icon,
  Package01Icon,
  ServiceIcon,
  Shield01Icon,
  SmartPhone01Icon,
  Tag01Icon,
  Tag02Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import {
  LineCard,
  LineCardActionBar,
  LineCardActionRow,
  LineCardAside,
  LineCardList,
  LineCardNotes,
  LineCardPanel,
  LineCardRow,
  LineCardTile,
  LineCardTop,
} from "@/components/line-card"
import { lineCardAmount } from "@/components/line-card-amount"
import { QuantityStepper } from "@/components/quantity-stepper"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { variantThumbnailUrl } from "@/lib/api"
import {
  displayQuantity,
  formatMoney,
  isQuantityString,
  isWholeQuantity,
  moneyDecimalsRule,
  parseStaffMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
import type { ResolvedPrice } from "@/lib/types"

import { cartLineId } from "./sale-lines"
import type { CartLineFacts } from "./cart-line-facts"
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
  onSaveNote,
  onNoteInvalid,
  images,
  addonItems,
  addonsOpenKey = null,
  addonPanel = null,
  onAddons,
  facts,
  onChangeItem,
  warranty,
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
  /** Table service: each line can carry a note for the kitchen. */
  onSaveNote?: (key: string, note: string) => void
  /** A line's note field holds a refused note (true) or no longer does. */
  onNoteInvalid?: (key: string, invalid: boolean) => void
  /** Each item's photo, by item id, for the line's thumbnail. */
  images?: ReadonlyMap<string, string>
  /** Items with add-ons, whose lines can change them in place. */
  addonItems?: ReadonlySet<string>
  /** The line whose add-on panel is open, and the panel itself. */
  addonsOpenKey?: string | null
  addonPanel?: ReactNode
  onAddons?: (key: string) => void
  /** What the shop knows about each line (size, status, stay), by line key. */
  facts?: ReadonlyMap<string, CartLineFacts>
  /** A line's size or colour is another item: change it, get a message or null. */
  onChangeItem?: (key: string, variantId: string) => Promise<string | null>
  /** The sale's warranty terms, one choice for every device in it. */
  warranty?: {
    value: string
    options: readonly { value: string; label: string }[]
    onChange: (id: string) => void
  }
}) {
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

  // One line is open at a time (owner direction, 11 Dec 2026). A removed
  // line takes its open state with it; nothing else opens in its place.
  const [openKey, setOpenKey] = useState<string | null>(null)
  if (openKey !== null && !lines.some((line) => line.key === openKey))
    setOpenKey(null)

  if (lines.length === 0) return null

  const deviceCount = lines.filter((line) => line.kind === "device").length

  return (
    <section aria-label="Cart contents" className="min-w-0">
      <LineCardList label="Cart items">
        {lines.map((line) => (
          <CartLineCard
            key={line.key}
            line={line}
            facts={facts?.get(line.key)}
            amount={lineAmount(line)}
            imageId={
              line.kind === "service" ? undefined : images?.get(line.variant_id)
            }
            requestedOpen={openKey === line.key || addonsOpenKey === line.key}
            onSetOpen={(next) => {
              // Opening a line closes another line's add-ons with it.
              if (next && addonsOpenKey !== null && addonsOpenKey !== line.key)
                onAddons?.(addonsOpenKey)
              setOpenKey((current) =>
                next ? line.key : current === line.key ? null : current
              )
            }}
            locked={locked}
            fieldsLocked={fieldsLocked}
            onRemove={() => onRemove(line.key)}
            onConfirm={() => onConfirm(line.key)}
            onSave={(quantity, unitPrice) =>
              line.kind === "accessory"
                ? onSaveAccessory(line.key, quantity, unitPrice)
                : line.kind === "service"
                  ? onSaveService(line.key, unitPrice)
                  : onSaveDevice(line.key, unitPrice)
            }
            onSavingChange={(saving) => setLineSaving(line.key, saving)}
            onSaveNote={
              onSaveNote ? (note) => onSaveNote(line.key, note) : undefined
            }
            onNoteInvalid={(invalid) => onNoteInvalid?.(line.key, invalid)}
            addons={
              line.kind === "accessory" &&
              onAddons &&
              addonItems?.has(line.variant_id)
                ? {
                    open: addonsOpenKey === line.key,
                    panel: addonPanel,
                    onToggle: () => onAddons(line.key),
                  }
                : undefined
            }
            onChangeItem={onChangeItem}
            warranty={line.kind === "device" ? warranty : undefined}
            warrantyShared={deviceCount > 1}
          />
        ))}
      </LineCardList>
    </section>
  )
})

/**
 * A line's 44px picture (owner decision, 4 Dec 2026; size 11 Dec 2026): the
 * item's photo, cropped to fill, else the icon of its kind.
 */
function CartLineThumbnail({
  line,
  icon,
  imageId,
}: {
  line: CartLine
  /** The item's own icon, its section's on the cards. */
  icon: IconSvgElement | undefined
  imageId: string | undefined
}) {
  return imageId && line.kind !== "service" ? (
    <img
      src={variantThumbnailUrl(line.variant_id, imageId)}
      alt=""
      loading="lazy"
      decoding="async"
      className="size-full object-cover"
    />
  ) : (
    <HugeiconsIcon
      icon={
        icon ??
        (line.kind === "device"
          ? SmartPhone01Icon
          : line.kind === "accessory"
            ? Package01Icon
            : ServiceIcon)
      }
      size={20}
      strokeWidth={1.6}
      aria-hidden="true"
    />
  )
}

/**
 * A line's kitchen note ("No onions"), an open field like every record
 * field: always there as "Add a note", saved on leave or Enter, Escape puts
 * the saved note back. It stays with the held order and the kitchen ticket
 * and never reaches the posted sale.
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
  const [draft, setDraft] = useState(saved)
  const [error, setError] = useState<string | null>(null)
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
  }

  return (
    <>
      <LineCardRow icon={Note01Icon} label="Note" field>
        <Input
          id={`${id}-note`}
          aria-label={`Kitchen note for ${line.label}`}
          className="w-full text-end"
          value={draft}
          placeholder="Add a note"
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
            }
          }}
        />
      </LineCardRow>
      {error ? (
        <p
          id={`${id}-note-error`}
          role="alert"
          className="pb-2 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
    </>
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
 * One cart line as a card that opens in place (owner direction, 11 Dec 2026).
 * Its quantity and unit price are open fields, the same in the cart as
 * everywhere a record is edited: leaving a field or Enter saves it, a
 * quantity step saves a moment after the last step, and Escape puts the
 * saved value back (and does not close the card). Errors show under the
 * line and keep the typed value to fix. Devices and services sell one at a
 * time, so they show only the price.
 *
 * The fields stay mounted while the card is closed (the rows are only
 * hidden), so closing it right after a step never drops the pending save.
 * A line with an error, a refused note or a failed change opens by itself
 * so the message is seen.
 */
function CartLineCard({
  line,
  facts,
  amount,
  imageId,
  requestedOpen,
  onSetOpen,
  locked,
  fieldsLocked: cartFieldsLocked,
  onRemove,
  onConfirm,
  onSave,
  onSavingChange,
  onSaveNote,
  onNoteInvalid,
  addons,
  onChangeItem,
  warranty,
  warrantyShared,
}: {
  line: CartLine
  facts: CartLineFacts | undefined
  amount: string | null
  imageId: string | undefined
  /** Opened by the person (or by its add-ons panel). */
  requestedOpen: boolean
  onSetOpen: (open: boolean) => void
  /** The cart's own lock: Remove, Add-ons, Stay, Confirm. */
  locked: boolean
  /** The lock for the fields, which a line's own save does not take away. */
  fieldsLocked: boolean
  onRemove: () => void
  onConfirm: () => void
  onSave: (quantity: string, unitPrice: string) => Promise<string | null>
  onSavingChange: (saving: boolean) => void
  onSaveNote?: (note: string) => void
  onNoteInvalid: (invalid: boolean) => void
  addons?: { open: boolean; panel: ReactNode; onToggle: () => void }
  onChangeItem?: (key: string, variantId: string) => Promise<string | null>
  warranty?: {
    value: string
    options: readonly { value: string; label: string }[]
    onChange: (id: string) => void
  }
  warrantyShared: boolean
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
  // Changing the line's item (its size) waits for that item's price the same.
  const [changing, setChanging] = useState(false)
  const busy = changePending || changing
  // Its own fields wait too: an amount typed now would be the old item's.
  const fieldsLocked = cartFieldsLocked || changing
  useEffect(() => {
    if (!busy) return
    latest.current.onSavingChange(true)
    return () => latest.current.onSavingChange(false)
  }, [busy])

  function setDraft(next: LineDraft) {
    draftRef.current = next
    setDraftState(next)
  }

  // A saved change (here, a price confirmation or a new customer's price)
  // shows in the fields unless a change of the seller's is still on its way.
  // Another size shows its own at once: what was typed was for the old one.
  const item = line.kind === "accessory" ? line.variant_id : ""
  const [seen, setSeen] = useState({ ...saved, item })
  if (
    seen.quantity !== saved.quantity ||
    seen.price !== saved.price ||
    seen.item !== item
  ) {
    setSeen({ ...saved, item })
    if (!changePending || seen.item !== item) setDraftState(saved)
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
      ? // Whole pieces need no unit; a pack or a weight does.
        (line.transaction_unit_symbol ??
        (line.stock_precision_class === "whole" ? null : line.base_unit_symbol))
      : null

  const [noteInvalid, setNoteInvalid] = useState(false)
  const [changeError, setChangeError] = useState<string | null>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panelId = `${id}-panel`
  const stay = facts?.stay
  const open =
    requestedOpen || Boolean(error) || noteInvalid || Boolean(changeError)
  const setOpen = (next: boolean) => {
    // Closing the line closes its add-ons panel with it.
    if (!next && addons?.open) addons.onToggle()
    if (!next) setChangeError(null)
    onSetOpen(next)
  }

  const quantityBadge =
    line.kind === "accessory" && !stay && !unit && Number(line.quantity) > 1
      ? displayQuantity(line.quantity)
      : null
  const optionsText =
    line.kind === "accessory" ? optionsSummary(line.options) : ""
  const detailParts = [
    // A pack or a weight reads with its unit; whole pieces by the badge.
    ...(line.kind === "accessory" && !stay && unit
      ? [`${displayQuantity(line.quantity)} ${unit}`]
      : []),
    ...(facts?.details ?? []),
    ...(optionsText ? [optionsText] : []),
    ...(line.note ? [line.note] : []),
  ]
  if (detailParts.length === 0 && !facts?.details?.length) {
    if (line.kind === "device") detailParts.push(line.identifier)
    else if (line.kind === "service") detailParts.push("Service")
  }
  if (line.price_overridden) detailParts.push("Price changed")
  const details = detailParts.join(" · ")
  const amountText = amount ? lineCardAmount(amount) : "Invalid amount"
  const spokenName = [
    line.label,
    ...(quantityBadge ? [quantityBadge] : []),
    amount ? formatMoney(amount) : "Invalid amount",
    ...(facts?.status ? [facts.status.text] : []),
    ...(details ? [details] : []),
  ].join(", ")

  const quantityLabel = stay ? "Nights" : `Quantity${unit ? ` (${unit})` : ""}`
  const priceLabel = stay
    ? "Price a night"
    : line.kind === "accessory"
      ? "Price each"
      : "Price"
  const addonNames =
    line.kind === "accessory" ? (line.options ?? []).map((o) => o.name) : []

  return (
    <LineCard open={open}>
      <LineCardTop
        ref={toggleRef}
        id={cartLineId(line.key)}
        tile={
          <LineCardTile badge={quantityBadge}>
            <CartLineThumbnail
              line={line}
              icon={facts?.icon}
              imageId={imageId}
            />
          </LineCardTile>
        }
        name={facts?.title ?? line.label}
        amount={amountText}
        status={facts?.status}
        details={details}
        open={open}
        controls={panelId}
        spokenName={spokenName}
        onToggle={() => setOpen(!open)}
      />
      <LineCardAside>
        <p role="status" className="text-xs text-muted-foreground">
          {savingShown || changing ? "Saving…" : null}
        </p>
        {line.attention ? (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {line.attention}
          </p>
        ) : null}
        {line.price_needs_confirmation ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant="outline">Price needs confirmation</Badge>
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={onConfirm}
            >
              Confirm {shopCurrency()} {line.unit_price}
            </Button>
          </div>
        ) : null}
        {error ? (
          <p
            id={errorId}
            role="alert"
            className="mt-1 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        {changeError ? (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {changeError}
          </p>
        ) : null}
      </LineCardAside>
      <LineCardPanel id={panelId} hidden={!open}>
        {line.kind === "accessory" ? (
          <LineCardRow icon={HashtagIcon} label={quantityLabel}>
            <QuantityStepper
              size="compact"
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
              disabled={fieldsLocked}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
          </LineCardRow>
        ) : null}
        {facts?.choices?.map((choice) => (
          <LineCardRow
            key={choice.name}
            icon={Tag02Icon}
            label={choice.name}
            field
          >
            <AppSelect
              id={`${id}-choice-${choice.name}`}
              aria-label={`${choice.name} of ${line.label}`}
              value={choice.value}
              placeholder={choice.name}
              options={[...choice.options]}
              width="fit"
              disabled={locked || !onChangeItem}
              readOnly={changing}
              onChange={(variantId) => {
                if (!onChangeItem || variantId === choice.value) return
                // Anything still waiting to save was typed for this size.
                restore()
                setChanging(true)
                setChangeError(null)
                void onChangeItem(line.key, variantId)
                  .then(setChangeError)
                  .finally(() => setChanging(false))
              }}
            />
          </LineCardRow>
        ))}
        {line.kind === "device" ? (
          <LineCardRow icon={BarCode01Icon} label="IMEI / serial">
            <span className="min-w-0 text-end break-all" dir="auto">
              {line.identifier}
            </span>
          </LineCardRow>
        ) : null}
        {stay ? (
          <LineCardActionRow
            icon={Calendar03Icon}
            label="Stay"
            value={stay.text}
            disabled={locked}
            onClick={stay.onOpen}
          />
        ) : null}
        <LineCardRow icon={Tag01Icon} label={priceLabel} field>
          <Input
            id={`${id}-price`}
            aria-label={`Unit price for ${line.label}`}
            className="w-32 text-end"
            value={draft.price}
            onChange={(event) =>
              setDraft({ ...draftRef.current, price: event.target.value })
            }
            onBlur={() => void commit(draftRef.current)}
            onKeyDown={onFieldKey}
            disabled={fieldsLocked}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
          />
        </LineCardRow>
        {addons ? (
          <>
            <LineCardActionRow
              icon={AddCircleIcon}
              label="Add-ons"
              id={`sell-line-addons-toggle-${line.key}`}
              aria-label={`Add-ons for ${line.label}`}
              aria-expanded={addons.open}
              aria-controls={
                addons.open ? `sell-line-addons-${line.key}` : undefined
              }
              disabled={locked}
              onClick={addons.onToggle}
              value={
                addonNames.length === 0 ? (
                  <span className="font-normal text-muted-foreground">
                    None
                  </span>
                ) : addonNames.length === 1 ? (
                  addonNames[0]
                ) : (
                  `${addonNames.length} chosen`
                )
              }
            />
            {addons.open && addons.panel ? (
              <div className="pb-2">{addons.panel}</div>
            ) : null}
          </>
        ) : null}
        {warranty ? (
          <LineCardRow
            icon={Shield01Icon}
            label="Warranty"
            hint={warrantyShared ? "For every device in this sale" : undefined}
            field
          >
            <AppSelect
              id={`${id}-warranty`}
              aria-label={`Warranty for ${line.label}`}
              value={warranty.value}
              placeholder="Default terms"
              options={[...warranty.options]}
              width="fit"
              disabled={locked}
              onChange={warranty.onChange}
            />
          </LineCardRow>
        ) : null}
        {onSaveNote ? (
          <CartLineNote
            line={line}
            locked={fieldsLocked}
            onSave={onSaveNote}
            onInvalidChange={(invalid) => {
              setNoteInvalid(invalid)
              onNoteInvalid(invalid)
            }}
          />
        ) : null}
        {(line.kind === "accessory" && line.conversion) ||
        (line.kind === "accessory" && line.pack_version_id) ? (
          <LineCardNotes>
            {line.kind === "accessory" && line.conversion ? (
              <p>
                {line.conversion.transaction_quantity}{" "}
                {line.transaction_unit_symbol} →{" "}
                {line.conversion.stock_quantity}{" "}
                {line.base_unit_symbol ?? "stock"}
              </p>
            ) : null}
            {line.kind === "accessory" && line.pack_version_id ? (
              <p>
                The unit stays {line.transaction_unit_symbol ?? "pack"}; the
                stock quantity is checked again before saving.
              </p>
            ) : null}
          </LineCardNotes>
        ) : null}
        <LineCardActionBar
          removeLabel={`Remove ${line.label}`}
          closeLabel={`Close ${line.label}`}
          disabled={locked}
          onRemove={onRemove}
          onClose={() => {
            setOpen(false)
            toggleRef.current?.focus()
          }}
        />
      </LineCardPanel>
    </LineCard>
  )
}
