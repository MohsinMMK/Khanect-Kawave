import { memo, useLayoutEffect, useRef, type ReactNode } from "react"
import {
  ArrowDown01Icon,
  Package01Icon,
  PlusSignIcon,
  ServiceIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { IconTile } from "@/components/icon-tile"
import { CountStepper } from "@/components/quantity-stepper"
import { SegmentedChoice } from "@/components/segmented-choice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { menuSectionIcon } from "@/features/catalog/menu-sections"
import { brandLogoUrl, variantThumbnailUrl } from "@/lib/api"
import type { AppearanceLanguage } from "@/lib/appearance"
import { formatMoney } from "@/lib/money"
import type { PosQuickKey, SellVariant } from "@/lib/types"

import {
  itemSpec,
  sellCardNames,
  sizeLabel,
  sizePickerKind,
  stockNote,
  type SellProduct,
} from "./sell-catalog"
import { pickerShare, pickersFit, variationPickers } from "./sell-variations"

const STOCK_BADGE = {
  muted: "photo",
  warning: "photo-warning",
  destructive: "photo-destructive",
} as const

/**
 * The cover of a Sell card or row: the item's photo, else its brand's logo,
 * else its section's icon, else a package (a folder means a section).
 */
export function SellItemPicture({ variant }: { variant: SellVariant }) {
  if (variant.image_id)
    return (
      <img
        src={variantThumbnailUrl(variant.id, variant.image_id)}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
      />
    )
  if (variant.brand_has_logo && variant.brand_id)
    return (
      <img
        src={brandLogoUrl(variant.brand_id)}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-1/3 object-contain"
      />
    )
  return (
    <IconTile size="lg" aria-hidden="true" className="bg-background">
      <HugeiconsIcon
        icon={
          variant.category_icon
            ? menuSectionIcon(variant.category_icon)
            : Package01Icon
        }
      />
    </IconTile>
  )
}

/**
 * How a product shows its sizes: equal segments with their names (or first
 * letters when names do not fit), a menu when there are many or long ones,
 * and a single size's own spec words. A product with variations has one
 * picker for each (Size, then Color), side by side where they fit.
 */
export function SellSizePicker({
  product,
  chosen,
  width,
  layout = "gallery",
  onChoose,
}: {
  product: SellProduct
  chosen: SellVariant
  layout?: SellLayout
  /** The room the picker has, in pixels. */
  width: number
  onChoose: (productId: string, variantId: string) => void
}) {
  const name = chosen.product_name
  if (product.sizes.length < 2) {
    const spec = itemSpec(chosen)
    return (
      <span className="truncate text-xs text-muted-foreground">{spec}</span>
    )
  }
  const pickers = variationPickers(product, chosen)
  if (pickers?.length) {
    const beside = layout === "list" || pickersFit(pickers.length, width)
    const room = beside ? pickerShare(pickers.length, width) : width
    return (
      <div
        className={
          beside
            ? "flex w-full min-w-0 gap-2"
            : "flex w-full min-w-0 flex-col gap-2 self-start"
        }
      >
        {pickers.map((picker) => (
          <div
            key={picker.name}
            className={
              beside ? "flex min-w-0 flex-1 items-center" : "flex min-w-0"
            }
          >
            <CardPicker
              label={`${picker.name} of ${name}`}
              value={picker.value}
              options={picker.options.map(({ value }) => ({
                value,
                label: value,
              }))}
              width={room}
              onChoose={(value) => {
                const option = picker.options.find(
                  (found) => found.value === value
                )
                if (option) onChoose(product.id, option.itemId)
              }}
            />
          </div>
        ))}
      </div>
    )
  }
  return (
    <CardPicker
      label={`Size of ${name}`}
      value={chosen.id}
      options={product.sizes.map((size) => ({
        value: size.id,
        label: sizeLabel(size),
      }))}
      width={width}
      onChoose={(value) => onChoose(product.id, value)}
    />
  )
}

/** One choice on a card: segments when they fit, else a menu. */
function CardPicker({
  label,
  value,
  options,
  width,
  onChoose,
}: {
  label: string
  value: string
  options: readonly { value: string; label: string }[]
  width: number
  onChoose: (value: string) => void
}) {
  const kind = sizePickerKind(
    options.map((option) => option.label),
    width
  )
  if (kind === "menu")
    return (
      <Select
        items={[...options]}
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") onChoose(next)
        }}
      >
        <SelectTrigger size="md" aria-label={label} className="min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    )
  return (
    <SegmentedChoice
      label={label}
      value={value}
      fill
      options={options.map((option) => ({
        value: option.value,
        text:
          kind === "initials"
            ? option.label.trim().charAt(0).toLocaleUpperCase()
            : option.label,
        name: kind === "initials" ? option.label : undefined,
      }))}
      onValueChange={onChoose}
    />
  )
}

/** Whether a product has add-ons, and whether one must be chosen. */
export type SellAddons = "none" | "optional" | "required"

/** How Sell shows items: cards in a grid, or short rows (4 Dec 2026). */
export type SellLayout = "gallery" | "list"

/** A list row this wide or wider keeps its controls on its own line. */
export const SELL_ROW_WIDE = 640

/** A wide row's size and action rows (w-88), and the actions' own share (w-36 and a gap). */
const ROW_CONTROLS = 352
const ROW_ACTIONS = 152

/** The room a card's or row's size picker has, in pixels. */
function pickerWidth(layout: SellLayout, width: number): number {
  if (layout === "gallery") return width
  return (width >= SELL_ROW_WIDE ? ROW_CONTROLS : width) - ROW_ACTIONS
}

const STOCK_CHIP = {
  warning: "warning",
  destructive: "destructive",
} as const

/** How many picker lines a card keeps: one, or more when they stack. */
export type SellSizeRows = 1 | 2 | 3

const SIZE_ROWS: Record<SellSizeRows, string> = {
  1: "h-8 md:h-7",
  2: "h-18 md:h-16",
  3: "h-28 md:h-25",
}

/**
 * The fixed parts every Sell card keeps in the same place (owner decision,
 * 4 Dec 2026): a 4:3 cover with its stock and "in sale" chips, one quiet
 * line (see `sellCardNames`), a name two lines tall, the price, the size
 * row and the action row. A part with nothing to say keeps its room, so
 * every card in a row is the same height; the quiet line goes from every
 * card when none in the grid has one (5 Dec 2026). Tapping the cover does
 * what Add does; screen readers and keyboards use Add, so the cover is not
 * a second control.
 *
 * In List the same parts make a short row: a 48px thumbnail, the name on
 * one line with its "in sale" chip, then the price, stock and second name;
 * the size and action rows sit at the row's end, or on a line of their own
 * when the row is narrow (a phone), so nothing scrolls sideways.
 */
function SellCardFrame({
  layout = "gallery",
  width = 0,
  cardId,
  open,
  cover,
  onCover,
  coverDisabled,
  stock,
  inSale,
  meta,
  metaRow = true,
  name,
  price,
  sizeRow,
  sizeRows = 1,
  actions,
}: {
  /** The card's id, for the page's own lookups. */
  cardId: string
  open: boolean
  cover: ReactNode
  onCover: () => void
  coverDisabled: boolean
  stock: ReturnType<typeof stockNote>
  inSale: number
  meta: string
  /** Whether the card keeps a line for `meta`; false when no card in the grid has one. */
  metaRow?: boolean
  name: string
  price: string | null
  sizeRow: ReactNode
  /** The lines every card in the grid keeps for pickers. */
  sizeRows?: SellSizeRows
  actions: ReactNode
  layout?: SellLayout
  /** The row's inner width in List, for where its controls go. */
  width?: number
}) {
  const coverButton = (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      disabled={coverDisabled}
      onClick={onCover}
      className="flex size-full cursor-pointer items-center justify-center disabled:cursor-default"
    >
      {cover}
    </button>
  )
  if (layout === "list")
    return (
      <RecordPanel
        variant="item"
        data-slot="sell-item-row"
        data-card={cardId}
        data-open={open || undefined}
        padding="rowTight"
        spacing="cartLine"
        className="flex flex-wrap items-center"
      >
        <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden bg-muted [&_[data-slot=icon-tile]]:size-8">
          {coverButton}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2">
            <span dir="auto" className="truncate text-sm font-medium">
              {name}
            </span>
            {inSale > 0 ? (
              <Badge className="shrink-0">{inSale} in sale</Badge>
            ) : null}
          </span>
          <span className="flex h-5 min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0 text-sm font-medium whitespace-nowrap text-foreground tabular-nums">
              {price ? formatMoney(price) : null}
            </span>
            {stock && stock.tone !== "muted" ? (
              <Badge variant={STOCK_CHIP[stock.tone]} className="shrink-0">
                {stock.text}
              </Badge>
            ) : stock ? (
              <span className="shrink-0 whitespace-nowrap">{stock.text}</span>
            ) : null}
            <span dir="auto" className="min-w-0 truncate">
              {meta}
            </span>
          </span>
        </div>
        <div
          className={
            width >= SELL_ROW_WIDE
              ? "flex w-88 shrink-0 items-center gap-2"
              : "flex w-full min-w-0 items-center gap-2"
          }
        >
          <div className="flex h-8 min-w-0 flex-1 items-center md:h-7">
            {sizeRow}
          </div>
          <div className="flex h-8 w-36 shrink-0 items-center gap-2 md:h-7">
            {actions}
          </div>
        </div>
      </RecordPanel>
    )
  return (
    <RecordPanel
      variant="item"
      data-slot="sell-item-card"
      data-card={cardId}
      data-open={open || undefined}
      className="flex flex-col"
    >
      <div className="relative aspect-4/3 overflow-hidden bg-muted">
        {coverButton}
        {stock && stock.tone !== "muted" ? (
          <Badge
            variant={STOCK_BADGE[stock.tone]}
            className="pointer-events-none absolute start-2 top-2"
          >
            {stock.text}
          </Badge>
        ) : null}
        {inSale > 0 ? (
          <Badge className="pointer-events-none absolute end-2 top-2">
            {inSale} in sale
          </Badge>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col p-3">
        {metaRow ? (
          <span
            dir="auto"
            className="mb-1 h-4 truncate text-xs text-muted-foreground"
          >
            {meta}
          </span>
        ) : null}
        <span
          dir="auto"
          className="line-clamp-2 h-10 text-sm font-medium break-words"
        >
          {name}
        </span>
        <span className="mt-1 flex h-5 min-w-0 items-baseline gap-2 text-sm">
          <span className="shrink-0 font-medium whitespace-nowrap tabular-nums">
            {price ? formatMoney(price) : null}
          </span>
          {stock?.tone === "muted" ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {stock.text}
            </span>
          ) : null}
        </span>
        <div
          className={`mt-2 flex min-w-0 items-center ${SIZE_ROWS[sizeRows]}`}
        >
          {sizeRow}
        </div>
        <div className="mt-2 flex h-8 min-w-0 items-center gap-2 md:h-7">
          {actions}
        </div>
      </div>
    </RecordPanel>
  )
}

/**
 * A card's action row: the Add-ons chevron when the item has add-ons, then
 * Add, which turns into a stepper once the item's plain line is in the sale.
 */
function SellCardActions({
  cardId,
  name,
  title,
  addons,
  open,
  quantity,
  disabled,
  addText,
  onAdd,
  onStep,
  onAddons,
}: {
  cardId: string
  /** The name the chevron speaks of. */
  name: string
  /** The name with its size, for Add and the stepper. */
  title: string
  addons: SellAddons
  open: boolean
  quantity: string | null
  disabled: boolean
  /** Add's words: Add, or why it cannot. */
  addText: string
  onAdd: () => void
  onStep: (direction: 1 | -1) => void
  onAddons?: () => void
}) {
  const stepping = quantity !== null
  // Add turns into the stepper (and the last − back into Add) under the
  // pressed button, so its focus moves to the control now in its place.
  const refocus = useRef(false)
  const addRef = useRef<HTMLButtonElement>(null)
  const stepperRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    const active = document.activeElement
    if (active && active !== document.body) return
    if (stepping)
      // +, or − when a sold-out item turns + off.
      [
        ...(stepperRef.current?.querySelectorAll<HTMLButtonElement>(
          "button:enabled"
        ) ?? []),
      ]
        .at(-1)
        ?.focus()
    else addRef.current?.focus()
  }, [stepping])
  return (
    <>
      {addons !== "none" && onAddons ? (
        <Button
          type="button"
          variant={open ? "secondary" : "outline"}
          size="icon-sm"
          id={`sell-addons-toggle-${cardId}`}
          aria-label={`Add-ons for ${name}`}
          aria-expanded={open}
          aria-controls={open ? `sell-addons-${cardId}` : undefined}
          disabled={disabled}
          onClick={onAddons}
        >
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            aria-hidden="true"
            className={open ? "rotate-180" : undefined}
          />
        </Button>
      ) : null}
      {quantity !== null ? (
        <CountStepper
          ref={stepperRef}
          label={title}
          count={quantity}
          onStep={(direction) => {
            refocus.current = direction === -1 && Number(quantity) <= 1
            onStep(direction)
          }}
          addDisabled={disabled}
        />
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-w-0 flex-1"
          ref={addRef}
          aria-label={`Add ${title}`}
          disabled={disabled}
          onClick={() => {
            refocus.current = true
            onAdd()
          }}
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
          {addText}
        </Button>
      )}
    </>
  )
}

/**
 * One product on the Sell page (owner decision, 4 Dec 2026), on the shared
 * card frame: its sizes sit in the size row, and Add adds the chosen size.
 * A product with add-ons has a chevron beside Add that opens its add-on
 * panel under the card's row; when a choice is required, Add opens the
 * panel too.
 */
export const SellProductCard = memo(function SellProductCard({
  product,
  chosen,
  inSale,
  quantity,
  width,
  sizeRows = 1,
  brandShown,
  language,
  metaRow = true,
  addons = "none",
  open = false,
  layout = "gallery",
  onChoose,
  onAdd,
  onStep,
  onAddons,
}: {
  product: SellProduct
  /** The size the card shows. */
  chosen: SellVariant
  /** How much of the product the sale holds, all sizes together. */
  inSale: number
  /** The chosen size's quantity on its plain line, when it has one. */
  quantity: string | null
  /** The card's or row's inner width, for the size picker. */
  width: number
  sizeRows?: SellSizeRows
  /** Whether the list mixes brands, so the brand says something. */
  brandShown: boolean
  /** The app's language, for which name the card shows. */
  language: AppearanceLanguage
  /** Whether the grid keeps each card's quiet line. */
  metaRow?: boolean
  addons?: SellAddons
  /** Whether the card's add-on panel is open under its row. */
  open?: boolean
  layout?: SellLayout
  onChoose: (productId: string, variantId: string) => void
  onAdd: (variant: SellVariant) => void
  onStep: (variant: SellVariant, direction: 1 | -1) => void
  onAddons?: (productId: string) => void
}) {
  const soldOut = Boolean(chosen.sold_out)
  const brand = brandShown ? chosen.brand_name.trim() : ""
  const name = chosen.product_name
  const shown = sellCardNames({
    productName: name,
    localName: chosen.local_name,
    brand,
    language,
  })
  const title = product.sizes.length > 1 ? `${name} ${sizeLabel(chosen)}` : name
  // A required choice cannot be skipped, so Add asks for it first.
  const add = () =>
    addons === "required" && onAddons ? onAddons(product.id) : onAdd(chosen)
  return (
    <SellCardFrame
      layout={layout}
      width={width}
      cardId={product.id}
      open={open}
      cover={<SellItemPicture variant={chosen} />}
      onCover={add}
      coverDisabled={soldOut}
      stock={stockNote(chosen)}
      inSale={inSale}
      meta={shown.meta}
      metaRow={metaRow}
      name={shown.name}
      price={chosen.base_selling_price}
      sizeRows={sizeRows}
      sizeRow={
        <SellSizePicker
          product={product}
          chosen={chosen}
          width={pickerWidth(layout, width)}
          layout={layout}
          onChoose={onChoose}
        />
      }
      actions={
        <SellCardActions
          cardId={product.id}
          name={name}
          title={title}
          addons={addons}
          open={open}
          quantity={quantity}
          disabled={soldOut}
          addText={soldOut ? "Sold out" : "Add"}
          onAdd={add}
          onStep={(direction) => onStep(chosen, direction)}
          onAddons={onAddons ? () => onAddons(product.id) : undefined}
        />
      }
    />
  )
})

/**
 * A quick key on Sell (owner decision, 4 Dec 2026): the same card as a
 * product's, for one exact item or a service. Its size row names the key's
 * own size; Add adds one at the key's saved price. A sold-out key says so,
 * and an archived one reads Not selling; neither adds. A service has no
 * stepper, so a second tap hears that it sells once per sale.
 */
export const SellKeyCard = memo(function SellKeyCard({
  cardId,
  quickKey,
  item,
  title,
  inSale,
  quantity,
  available,
  soldOut,
  language,
  metaRow = true,
  addons = "none",
  open = false,
  layout = "gallery",
  width = 0,
  onAdd,
  onStep,
  onAddons,
}: {
  /** The key's card id, unique on its page. */
  cardId: string
  quickKey: PosQuickKey
  /** The key's item as Sell lists it, while it is on sale. */
  item: SellVariant | undefined
  /** The key's name in the cart, with its size. */
  title: string
  /** How much of the key's item the sale holds. */
  inSale: number
  /** The item's quantity on its plain line, when it has one. */
  quantity: string | null
  available: boolean
  soldOut: boolean
  /** The app's language, for which name the card shows. */
  language: AppearanceLanguage
  /** Whether the grid keeps each card's quiet line. */
  metaRow?: boolean
  addons?: SellAddons
  open?: boolean
  layout?: SellLayout
  /** The row's inner width in List. */
  width?: number
  onAdd: (key: PosQuickKey) => void
  onStep: (key: PosQuickKey, direction: 1 | -1) => void
  onAddons?: (key: PosQuickKey) => void
}) {
  const service = quickKey.kind === "service"
  const name = item?.product_name ?? quickKey.name
  const shown = sellCardNames({
    productName: name,
    localName: item?.local_name,
    brand: "",
    language,
  })
  const add = () =>
    addons === "required" && onAddons ? onAddons(quickKey) : onAdd(quickKey)
  const cover = item ? (
    <SellItemPicture variant={item} />
  ) : (
    <IconTile size="lg" aria-hidden="true" className="bg-background">
      <HugeiconsIcon icon={service ? ServiceIcon : Package01Icon} />
    </IconTile>
  )
  return (
    <SellCardFrame
      layout={layout}
      width={width}
      cardId={cardId}
      open={open}
      cover={cover}
      onCover={add}
      coverDisabled={!available}
      stock={item ? stockNote(item) : null}
      inSale={inSale}
      meta={shown.meta}
      metaRow={metaRow}
      name={shown.name}
      price={quickKey.price ?? item?.base_selling_price ?? null}
      sizeRow={
        <span className="truncate text-xs text-muted-foreground">
          {item ? itemSpec(item) : service ? "Service" : ""}
        </span>
      }
      actions={
        <SellCardActions
          cardId={cardId}
          name={title}
          title={title}
          addons={addons}
          open={open}
          quantity={service ? null : quantity}
          disabled={!available}
          addText={soldOut ? "Sold out" : available ? "Add" : "Not selling"}
          onAdd={add}
          onStep={(direction) => onStep(quickKey, direction)}
          onAddons={onAddons ? () => onAddons(quickKey) : undefined}
        />
      }
    />
  )
})
