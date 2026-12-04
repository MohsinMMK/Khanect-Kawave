import { memo } from "react"
import { ArrowDown01Icon, PlusSignIcon } from "@hugeicons/core-free-icons"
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
import { brandLogoUrl, variantImageUrl } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import type { SellVariant } from "@/lib/types"

import {
  itemSpec,
  sizeLabel,
  sizePickerKind,
  stockNote,
  type SellProduct,
} from "./sell-catalog"

const STOCK_BADGE = {
  muted: "photo",
  warning: "photo-warning",
  destructive: "photo-destructive",
} as const

/**
 * The cover of a Sell card or row: the item's photo, else its brand's logo,
 * else its section's icon.
 */
export function SellItemPicture({ variant }: { variant: SellVariant }) {
  if (variant.image_id)
    return (
      <img
        src={variantImageUrl(variant.id, variant.image_id)}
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
      <HugeiconsIcon icon={menuSectionIcon(variant.category_icon)} />
    </IconTile>
  )
}

/**
 * How a product shows its sizes: equal segments with their names (or first
 * letters when names do not fit), a menu when there are many or long ones,
 * and a single size's own spec words.
 */
export function SellSizePicker({
  product,
  chosen,
  width,
  onChoose,
}: {
  product: SellProduct
  chosen: SellVariant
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
  const labels = product.sizes.map(sizeLabel)
  const kind = sizePickerKind(labels, width)
  if (kind === "menu")
    return (
      <Select
        items={product.sizes.map((size, index) => ({
          value: size.id,
          label: labels[index],
        }))}
        value={chosen.id}
        onValueChange={(value) => {
          if (typeof value === "string") onChoose(product.id, value)
        }}
      >
        <SelectTrigger
          size="md"
          aria-label={`Size of ${name}`}
          className="min-w-0"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {product.sizes.map((size, index) => (
            <SelectItem key={size.id} value={size.id}>
              {labels[index]}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    )
  return (
    <SegmentedChoice
      label={`Size of ${name}`}
      value={chosen.id}
      fill
      options={product.sizes.map((size, index) => ({
        value: size.id,
        text:
          kind === "initials"
            ? labels[index].trim().charAt(0).toLocaleUpperCase()
            : labels[index],
        name: kind === "initials" ? labels[index] : undefined,
      }))}
      onValueChange={(value) => onChoose(product.id, value)}
    />
  )
}

/** Whether a product has add-ons, and whether one must be chosen. */
export type SellAddons = "none" | "optional" | "required"

/**
 * One product on the Sell page (owner decision, 4 Dec 2026). Every card is
 * the same size, its parts always in the same place: a 4:3 cover with its
 * stock and "in sale" chips, one line for the second-language name or the
 * brand, a name two lines tall, the chosen size's price, the sizes, and Add,
 * which turns into a stepper once the size is in the sale. Tapping the
 * cover adds one, as Add does. A product with add-ons has a chevron beside
 * Add that opens its add-on panel under the card's row; when a choice is
 * required, Add opens the panel too.
 */
export const SellProductCard = memo(function SellProductCard({
  product,
  chosen,
  inSale,
  quantity,
  width,
  brandShown,
  addons = "none",
  open = false,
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
  /** The card's inner width, for the size picker. */
  width: number
  /** Whether the list mixes brands, so the brand says something. */
  brandShown: boolean
  addons?: SellAddons
  /** Whether the card's add-on panel is open under its row. */
  open?: boolean
  onChoose: (productId: string, variantId: string) => void
  onAdd: (variant: SellVariant) => void
  onStep: (variant: SellVariant, direction: 1 | -1) => void
  onAddons?: (productId: string) => void
}) {
  const stock = stockNote(chosen)
  const soldOut = Boolean(chosen.sold_out)
  const brand = brandShown ? chosen.brand_name.trim() : ""
  const meta = chosen.local_name?.trim() || brand
  const name = chosen.product_name
  const title = product.sizes.length > 1 ? `${name} ${sizeLabel(chosen)}` : name
  // A required choice cannot be skipped, so Add asks for it first.
  const add = () =>
    addons === "required" && onAddons ? onAddons(product.id) : onAdd(chosen)
  return (
    <RecordPanel
      variant="item"
      data-slot="sell-item-card"
      data-product={product.id}
      data-open={open || undefined}
      className="flex flex-col"
    >
      <div className="relative aspect-4/3 overflow-hidden bg-muted">
        {/* A tap on the photo adds one, as Add does; screen readers and
            keyboards use Add, so the photo is not a second control. */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          disabled={soldOut}
          onClick={add}
          className="flex size-full cursor-pointer items-center justify-center disabled:cursor-default"
        >
          <SellItemPicture variant={chosen} />
        </button>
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
        <span
          dir="auto"
          className="h-4 truncate text-xs leading-4 text-muted-foreground"
        >
          {meta}
        </span>
        <span className="mt-0.5 line-clamp-2 h-10 text-sm leading-5 font-medium break-words">
          {name}
        </span>
        <span className="mt-1 flex h-5 min-w-0 items-baseline gap-2 text-sm leading-5">
          <span className="shrink-0 font-semibold whitespace-nowrap tabular-nums">
            {chosen.base_selling_price
              ? formatMoney(chosen.base_selling_price)
              : null}
          </span>
          {stock?.tone === "muted" ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {stock.text}
            </span>
          ) : null}
        </span>
        <div className="mt-2 flex h-8 min-w-0 items-center md:h-7">
          <SellSizePicker
            product={product}
            chosen={chosen}
            width={width}
            onChoose={onChoose}
          />
        </div>
        <div className="mt-2 flex h-8 min-w-0 items-center gap-2 md:h-7">
          {addons !== "none" && onAddons ? (
            <Button
              type="button"
              variant={open ? "secondary" : "outline"}
              size="icon-sm"
              id={`sell-addons-toggle-${product.id}`}
              aria-label={`Add-ons for ${name}`}
              aria-expanded={open}
              aria-controls={open ? `sell-addons-${product.id}` : undefined}
              disabled={soldOut}
              onClick={() => onAddons(product.id)}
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
              label={title}
              count={quantity}
              onStep={(direction) => onStep(chosen, direction)}
            />
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-w-0 flex-1"
              aria-label={`Add ${title}`}
              disabled={soldOut}
              onClick={add}
            >
              <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
              {soldOut ? "Sold out" : "Add"}
            </Button>
          )}
        </div>
      </div>
    </RecordPanel>
  )
})
