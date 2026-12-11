import type { AppearanceLanguage } from "@/lib/appearance"
import { compareMoney, isMoneyString, parseStaffMoney } from "@/lib/money"
import type { CategoryColour, SellVariant } from "@/lib/types"

/**
 * What the Sell page shows (owner decision, 3 Dec 2026): a section of the
 * shop's catalog as photo cards, narrowed by the filter row. The Sell page
 * keeps it in its address, so Home's sidebar links straight to a section.
 */
export type SellCatalogSort = "menu" | "name" | "price_asc" | "price_desc"

export type SellCatalogView = {
  /** A catalog section's id, `all`, `none` (no section), `keys` or `services`. */
  section?: string
  q?: string
  /** A brand's name, as the cards show it. */
  brand?: string
  /** Chosen variation values by lower-case name: {"size": "M"}. */
  options?: Record<string, string>
  /** Only items with stock on hand (made-to-order items always show). */
  stock?: boolean
  /** Hides items marked sold out. */
  available?: boolean
  min?: string
  max?: string
  sort?: SellCatalogSort
}

export const SELL_CATALOG_SORTS: readonly {
  value: SellCatalogSort
  label: string
}[] = [
  { value: "menu", label: "Menu order" },
  { value: "name", label: "Name" },
  { value: "price_asc", label: "Price, low to high" },
  { value: "price_desc", label: "Price, high to low" },
]

export const ALL_SECTION = "all"
export const NO_SECTION = "none"
export const KEYS_SECTION = "keys"
export const SERVICES_SECTION = "services"

export type SellCatalogSection = {
  id: string
  name: string
  icon: string | null
  colour: CategoryColour | null
  count: number
}

/**
 * The shop's catalog sections in menu order, each with how many product
 * cards it shows (a product's sizes share one card). Items without a
 * section gather under Other, after the rest.
 */
export function catalogSections(
  variants: readonly SellVariant[]
): SellCatalogSection[] {
  const sections = new Map<string, SellCatalogSection & { order: number }>()
  // Each product counts once in a section, however many sizes it has.
  const counted = new Set<string>()
  let unsorted = 0
  for (const variant of variants) {
    if (!variant.is_active) continue
    const place = variant.category_id ?? NO_SECTION
    const first = !counted.has(`${place}:${variant.product_id}`)
    counted.add(`${place}:${variant.product_id}`)
    if (!variant.category_id) {
      if (first) unsorted += 1
      continue
    }
    const found = sections.get(variant.category_id)
    if (found) {
      if (first) found.count += 1
      continue
    }
    sections.set(variant.category_id, {
      id: variant.category_id,
      name: variant.category_name ?? "Section",
      icon: variant.category_icon ?? null,
      colour: variant.category_colour ?? null,
      count: 1,
      order: variant.category_sort_order ?? Number.MAX_SAFE_INTEGER,
    })
  }
  const ordered = [...sections.values()]
    .sort(
      (left, right) =>
        left.order - right.order || left.name.localeCompare(right.name)
    )
    .map(({ order: _order, ...section }) => section)
  if (unsorted && ordered.length)
    ordered.push({
      id: NO_SECTION,
      name: "Other",
      icon: null,
      colour: null,
      count: unsorted,
    })
  return ordered
}

/** The section's name for the page title. */
export function catalogSectionName(
  sections: readonly SellCatalogSection[],
  section: string | undefined
): string {
  if (!section || section === ALL_SECTION) return "All items"
  return sections.find((found) => found.id === section)?.name ?? "All items"
}

function inSection(variant: SellVariant, section: string | undefined) {
  if (!section || section === ALL_SECTION) return true
  if (section === NO_SECTION) return !variant.category_id
  return variant.category_id === section
}

/** The words a search matches: names, brand, code and barcode. */
function searchText(variant: SellVariant): string {
  return [
    variant.product_name,
    variant.name,
    variant.trim_name,
    variant.local_name,
    variant.brand_name,
    variant.sku,
    variant.barcode,
    ...variant.attributes.map((attribute) => attribute.value),
    ...(variant.variation_values ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase()
}

/**
 * A typed amount as a comparable price at the shop's minor units, or null
 * while it is not one ("12." mid-typing, a word).
 */
function priceBound(value: string | undefined): string | null {
  if (!value?.trim()) return null
  return parseStaffMoney(value)
}

/** Whether an item has stock to sell now; made-to-order items always do. */
export function hasStock(variant: SellVariant): boolean {
  if (variant.stock_mode === "made_to_order") return true
  if (variant.on_hand === null || variant.on_hand === undefined) return true
  return Number(variant.on_hand) > 0
}

/** The section's items before brand, stock and price narrow them. */
export function sectionItems(
  variants: readonly SellVariant[],
  section: string | undefined
): SellVariant[] {
  return variants.filter(
    (variant) => variant.is_active && inSection(variant, section)
  )
}

/** The brands in a set of items, by name, most items first. */
export function catalogBrands(
  variants: readonly SellVariant[]
): { name: string; brandId: string | null; hasLogo: boolean }[] {
  const brands = new Map<
    string,
    { name: string; brandId: string | null; hasLogo: boolean; count: number }
  >()
  for (const variant of variants) {
    const name = variant.brand_name.trim()
    if (!name) continue
    const key = name.toLocaleLowerCase()
    const found = brands.get(key)
    if (found) found.count += 1
    else
      brands.set(key, {
        name,
        brandId: variant.brand_id,
        hasLogo: variant.brand_has_logo,
        count: 1,
      })
  }
  return [...brands.values()]
    .sort(
      (left, right) =>
        right.count - left.count || left.name.localeCompare(right.name)
    )
    .map(({ count: _count, ...brand }) => brand)
}

/** Whether an item has every variation value chosen in Filter. */
function hasOptions(
  variant: SellVariant,
  chosen: readonly (readonly [string, string])[]
): boolean {
  return chosen.every(([name, value]) =>
    (variant.variation_names ?? []).some(
      (own, index) =>
        own.trim().toLocaleLowerCase() === name &&
        variant.variation_values?.[index]?.trim().toLocaleLowerCase() ===
          value.trim().toLocaleLowerCase()
    )
  )
}

/** The section's items after the filter row, in the chosen order. */
export function filterCatalog(
  variants: readonly SellVariant[],
  view: SellCatalogView
): SellVariant[] {
  const tokens = (view.q ?? "").toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const brand = view.brand?.toLocaleLowerCase()
  const min = priceBound(view.min)
  const max = priceBound(view.max)
  const options = Object.entries(view.options ?? {})
  const shown = sectionItems(variants, view.section).filter((variant) => {
    if (brand && variant.brand_name.trim().toLocaleLowerCase() !== brand)
      return false
    if (!hasOptions(variant, options)) return false
    if (view.stock && !hasStock(variant)) return false
    if (view.available && variant.sold_out) return false
    if (min || max) {
      const price = variant.base_selling_price
      if (!price || !isMoneyString(price)) return false
      if (min && compareMoney(price, min) < 0) return false
      if (max && compareMoney(price, max) > 0) return false
    }
    if (tokens.length) {
      const text = searchText(variant)
      if (!tokens.every((token) => text.includes(token))) return false
    }
    return true
  })
  return sortCatalog(shown, view.sort ?? "menu")
}

function byMenu(left: SellVariant, right: SellVariant) {
  return (
    (left.category_sort_order ?? Number.MAX_SAFE_INTEGER) -
    (right.category_sort_order ?? Number.MAX_SAFE_INTEGER)
  )
}

function byName(left: SellVariant, right: SellVariant) {
  return (
    left.product_name.localeCompare(right.product_name) ||
    left.name.localeCompare(right.name)
  )
}

/** Items without a price sort last whichever way prices run. */
function byPrice(direction: 1 | -1) {
  return (left: SellVariant, right: SellVariant) => {
    const a = left.base_selling_price
    const b = right.base_selling_price
    const aPriced = Boolean(a && isMoneyString(a))
    const bPriced = Boolean(b && isMoneyString(b))
    if (!aPriced || !bPriced) return aPriced ? -1 : bPriced ? 1 : 0
    return direction * compareMoney(a!, b!)
  }
}

export function sortCatalog(
  variants: SellVariant[],
  sort: SellCatalogSort
): SellVariant[] {
  // The till's list comes in menu order, so a stable sort keeps it within
  // a section.
  if (sort === "price_asc" || sort === "price_desc") {
    // A product sorts by the price its card starts on, so a card's place
    // matches the price it shows; its sizes stay together.
    const compare = byPrice(sort === "price_asc" ? 1 : -1)
    return groupSellProducts(variants)
      .sort((left, right) => compare(defaultSize(left), defaultSize(right)))
      .flatMap((product) => product.sizes)
  }
  return [...variants].sort(sort === "name" ? byName : byMenu)
}

/** The filters typed letter by letter. */
const TYPED_FILTERS: ReadonlySet<string> = new Set(["q", "min", "max"])

/**
 * Whether a change to the view is only typing a search or a price, which
 * replaces the address entry; a new section, a chip or clearing the
 * filters is a step Back can return to.
 */
export function isTypedFilterChange(patch: Partial<SellCatalogView>): boolean {
  return Object.keys(patch).every((key) => TYPED_FILTERS.has(key))
}

/** How many filters the row has narrowing the section now. */
export function activeFilterCount(view: SellCatalogView): number {
  return [
    view.q?.trim(),
    view.brand,
    ...Object.values(view.options ?? {}),
    view.stock,
    view.available,
    priceBound(view.min),
    priceBound(view.max),
  ].filter(Boolean).length
}

/**
 * The card's second line: the item's own name when it says more than the
 * product's (a storage or colour), else its attributes.
 */
export function itemSpec(variant: SellVariant): string {
  const product = variant.product_name.trim().toLocaleLowerCase()
  const own = variant.name.trim()
  const parts: string[] = []
  if (variant.trim_name) parts.push(variant.trim_name)
  if (own && own.toLocaleLowerCase() !== product) {
    const lower = own.toLocaleLowerCase()
    parts.push(
      lower.startsWith(product) ? own.slice(product.length).trim() : own
    )
  }
  if (!parts.length)
    parts.push(...variant.attributes.map((attribute) => attribute.value))
  return parts.filter(Boolean).join(" · ")
}

/** The stock line: "4 in stock", "Last 1", "Sold out" or nothing. */
export function stockNote(
  variant: SellVariant
): { text: string; tone: "muted" | "warning" | "destructive" } | null {
  if (variant.sold_out) return { text: "Sold out", tone: "destructive" }
  if (variant.stock_mode === "made_to_order") return null
  if (variant.on_hand === null || variant.on_hand === undefined) return null
  const count = Number(variant.on_hand)
  if (!Number.isFinite(count)) return null
  if (count <= 0) return { text: "Out of stock", tone: "destructive" }
  const shown = Number.isInteger(count) ? String(count) : variant.on_hand
  if (count === 1) return { text: "Last 1", tone: "warning" }
  return { text: `${shown} in stock`, tone: "muted" }
}

/**
 * One product on the Sell page (owner decision, 4 Dec 2026): its sizes
 * share one card instead of a card each. `sizes` are the product's items
 * in this list, cheapest first.
 */
export type SellProduct = { id: string; sizes: readonly SellVariant[] }

/**
 * The list's items as products, in the order each product first appears,
 * so the section's sort still holds.
 */
export function groupSellProducts(
  items: readonly SellVariant[]
): SellProduct[] {
  const byProduct = new Map<string, SellVariant[]>()
  for (const item of items) {
    const sizes = byProduct.get(item.product_id)
    if (sizes) sizes.push(item)
    else byProduct.set(item.product_id, [item])
  }
  return Array.from(byProduct, ([id, sizes]) => ({
    id,
    sizes: sizes.length > 1 ? [...sizes].sort(byPrice(1)) : sizes,
  }))
}

/** Arabic letters, to tell an Arabic second name from any other. */
const ARABIC_SCRIPT = /[\u0600-\u06FF]/

/**
 * A card's name and the quiet line above it, in the app's language (owner
 * decision, 5 Dec 2026). English shows the product's own name with its
 * brand when the list mixes brands. Arabic shows the second-language name
 * when it is written in Arabic, with the product's own name above it, so
 * staff who know either can find it. The cart, receipts and screen-reader
 * names keep the product's own name.
 */
export function sellCardNames({
  productName,
  localName,
  brand,
  language,
}: {
  productName: string
  localName: string | null | undefined
  /** The brand, or "" when the list does not mix brands. */
  brand: string
  language: AppearanceLanguage
}): { name: string; meta: string } {
  const local = localName?.trim() ?? ""
  if (language === "ar" && ARABIC_SCRIPT.test(local))
    return { name: local, meta: productName }
  return { name: productName, meta: brand }
}

/** A size's name on its card: the item's own words, else its name. */
export function sizeLabel(variant: SellVariant): string {
  return itemSpec(variant) || variant.name.trim() || variant.product_name
}

/** The size a card starts on: the first that can still be sold. */
export function defaultSize(product: SellProduct): SellVariant {
  return (
    product.sizes.find(
      (size) => !size.sold_out && stockNote(size)?.tone !== "destructive"
    ) ?? product.sizes[0]
  )
}

/**
 * Widths for the fit estimate, measured at the segments' 14px: a narrow
 * letter, a capital, an m or w (the widest), and a segment's padding with
 * its border and the gap after it.
 */
const SEGMENT_CHAR = 7.5
const SEGMENT_CAPITAL = 9.5
const SEGMENT_WIDE_CHAR = 12
const SEGMENT_PAD = 18
const SEGMENT_FRAME = 4
const SEGMENTS_MAX = 4

/** About how wide a word is in a segment. */
function segmentTextWidth(word: string): number {
  let width = 0
  for (const char of word)
    width += /[mwMW]/.test(char)
      ? SEGMENT_WIDE_CHAR
      : char !== char.toLocaleLowerCase()
        ? SEGMENT_CAPITAL
        : SEGMENT_CHAR
  return width
}

/**
 * How a card shows its sizes in `width` pixels: every name in equal
 * segments, the names' first letters when each is one word with its own
 * letter (S · M · L on a phone), else a menu. Five or more always use the
 * menu.
 */
export function sizePickerKind(
  labels: readonly string[],
  width: number
): "names" | "initials" | "menu" {
  if (labels.length > SEGMENTS_MAX) return "menu"
  const fits = (words: readonly string[]) =>
    words.length * (Math.max(...words.map(segmentTextWidth)) + SEGMENT_PAD) +
      SEGMENT_FRAME <=
    width
  if (fits(labels)) return "names"
  const initials = labels.map((label) =>
    /\s/.test(label.trim()) ? "" : label.trim().charAt(0).toLocaleUpperCase()
  )
  if (
    initials.every(Boolean) &&
    new Set(initials).size === initials.length &&
    fits(initials)
  )
    return "initials"
  return "menu"
}

/**
 * The sale's lines by product, for the cards: how much of each product the
 * sale holds (every size and add-on together), and the quantity of each
 * item's plain line (counted, no add-ons, no pack), which the card's
 * stepper changes.
 */
export function productCounts(
  lines: readonly (
    | { kind: "device"; variant_id: string }
    | {
        kind: "accessory"
        variant_id: string
        quantity: string
        pack_version_id?: string | null
        options?: readonly unknown[]
      }
    | { kind: "service" }
  )[],
  productOf: (variantId: string) => string | undefined
): { inSale: Map<string, number>; plain: Map<string, string> } {
  const inSale = new Map<string, number>()
  const plain = new Map<string, string>()
  for (const line of lines) {
    if (line.kind === "service") continue
    let amount = 1
    if (line.kind === "accessory") {
      const quantity = Number(line.quantity)
      const whole = Number.isInteger(quantity) && quantity > 0
      amount = whole ? quantity : 1
      // A weighed line keeps its own quantity field in the cart.
      if (whole && !line.pack_version_id && !line.options?.length)
        plain.set(line.variant_id, String(quantity))
    }
    const product = productOf(line.variant_id) ?? line.variant_id
    inSale.set(product, (inSale.get(product) ?? 0) + amount)
  }
  return { inSale, plain }
}

/**
 * A Sell card's narrowest width (10.5rem) and the gap between cards
 * (gap-3). The grid shows two to six cards a row.
 */
export const SELL_CARD_MIN = 168
export const SELL_CARD_GAP = 12
export const SELL_MIN_COLUMNS = 2
const SELL_MAX_COLUMNS = 6

/** How many Sell cards fit a row in `width` pixels. */
export function sellGridColumns(width: number): number {
  return Math.min(
    SELL_MAX_COLUMNS,
    Math.max(
      SELL_MIN_COLUMNS,
      Math.floor((width + SELL_CARD_GAP) / (SELL_CARD_MIN + SELL_CARD_GAP))
    )
  )
}

/**
 * A quick key's card id: its kind and item, with no colon, so it can name
 * the card's toggle and panel ids.
 */
export function quickKeyCardId(key: { kind: string; id: string }): string {
  return `key-${key.kind}-${key.id}`
}

/** A list with one entry moved to a 0-based place, clamped to the list. */
export function movedTo<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  if (from < 0 || from >= next.length) return next
  const place = Math.min(Math.max(to, 0), next.length - 1)
  const [entry] = next.splice(from, 1)
  next.splice(place, 0, entry!)
  return next
}

/**
 * The shop's whole menu order after Home's Sell group rearranged the
 * sections it shows (owner decision, 4 Dec 2026). The shown sections take
 * the places they held, in their new order, so sections the group leaves
 * out (hidden by this person, or with nothing to sell) keep theirs. `full`
 * is every section id in menu order; ids not in it are ignored.
 */
export function arrangedMenuOrder(
  full: readonly string[],
  shown: readonly string[]
): string[] {
  const known = new Set(full)
  const moving = [...new Set(shown)].filter((id) => known.has(id))
  const moved = new Set(moving)
  let next = 0
  return full.map((id) => (moved.has(id) ? moving[next++]! : id))
}
