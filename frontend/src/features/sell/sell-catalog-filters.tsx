import { useId } from "react"
import {
  ArrowUpDownIcon,
  FilterIcon,
  GridViewIcon,
  ListViewIcon,
  PackageIcon,
  SaleTag02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { BarTip } from "@/components/database/database-pills"
import { FilterChoice, FilterSection } from "@/components/filter-fields"
import { propertyIcon } from "@/components/property-icons"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { SellVariant } from "@/lib/types"

import { BrandMark } from "./sale-brand-mark"
import { useAddressField } from "./use-address-field"
import type { SellLayout } from "./sell-item-card"
import {
  activeFilterCount,
  catalogBrands,
  hasStock,
  SELL_CATALOG_SORTS,
  type SellCatalogSort,
  type SellCatalogView,
} from "./sell-catalog"
import { catalogVariations } from "./sell-variations"

const ALL_BRANDS = "__all_brands__"

/**
 * Sell's Gallery or List choice (owner decision, 4 Dec 2026), a bar button
 * at the end of the section tabs showing the open view's icon, with a dot
 * while it is List. Each device remembers the choice.
 */
export function SellViewMenu({
  value,
  onChange,
}: {
  value: SellLayout
  onChange: (view: SellLayout) => void
}) {
  return (
    <DropdownMenu>
      <BarTip
        label={value === "list" ? "View · List" : "View · Gallery"}
        trigger={
          <DropdownMenuTrigger
            render={
              <DatabaseBarButton aria-label="View" mark={value === "list"} />
            }
          />
        }
      >
        <HugeiconsIcon
          icon={value === "list" ? ListViewIcon : GridViewIcon}
          aria-hidden="true"
        />
      </BarTip>
      <DropdownMenuContent align="end" width="auto" className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>View</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(view: string) =>
              onChange(view === "list" ? "list" : "gallery")
            }
          >
            <DropdownMenuRadioItem value="gallery" closeOnClick>
              <HugeiconsIcon icon={GridViewIcon} aria-hidden="true" />
              Gallery
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="list" closeOnClick>
              <HugeiconsIcon icon={ListViewIcon} aria-hidden="true" />
              List
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Filter and Sort for the Sell cards (owner decision, 5 Dec 2026): bar
 * buttons at the end of the section tabs, each with a dot while it differs
 * from the default. Filter holds the section's variations
 * (Size, Color), In stock, Hide sold out and a price range;
 * Sort is menu order, name or price. Search is the field above the tabs.
 */
export function SellCatalogTools({
  view,
  sectionItems,
  onChange,
}: {
  view: SellCatalogView
  /** The section's items before the filters, for its stock. */
  sectionItems: readonly SellVariant[]
  /** Gets only the keys that changed. */
  onChange: (patch: Partial<SellCatalogView>) => void
}) {
  const minId = useId()
  const maxId = useId()
  const stockId = useId()
  const availableId = useId()
  const variationId = useId()
  const variations = catalogVariations(sectionItems)
  const counted = sectionItems.some(
    (variant) =>
      variant.stock_mode !== "made_to_order" &&
      variant.on_hand !== null &&
      variant.on_hand !== undefined
  )
  const anySoldOut = sectionItems.some((variant) => variant.sold_out)
  const anyOutOfStock = sectionItems.some((variant) => !hasStock(variant))
  // The popover's own filters; search and brand show elsewhere.
  const popoverCount = activeFilterCount({
    options: view.options,
    stock: view.stock,
    available: view.available,
    min: view.min,
    max: view.max,
  })
  const change = onChange
  const lowest = useAddressField(view.min, (min) => change({ min }))
  const highest = useAddressField(view.max, (max) => change({ max }))
  const sort = view.sort ?? "menu"
  const sortLabel =
    SELL_CATALOG_SORTS.find((option) => option.value === sort)?.label ??
    "Menu order"

  return (
    <>
      <Popover>
        <BarTip
          label={popoverCount ? `Filter · ${popoverCount} on` : "Filter"}
          trigger={
            <PopoverTrigger
              render={
                <DatabaseBarButton
                  mark={popoverCount > 0}
                  aria-label={
                    popoverCount ? `Filters, ${popoverCount} on` : "Filters"
                  }
                />
              }
            />
          }
        >
          <HugeiconsIcon icon={FilterIcon} aria-hidden="true" />
        </BarTip>
        <PopoverPopup align="end" className="w-72">
          <div className="flex flex-col gap-3">
            {variations.map(({ key, name, values }) => (
              <FilterChoice
                key={key}
                id={`${variationId}-${key}`}
                icon={propertyIcon(name)}
                label={name}
                anyLabel="Any"
                value={view.options?.[key] ?? ""}
                options={values.map((value) => ({ value, label: value }))}
                onChange={(value) => {
                  const { [key]: _old, ...rest } = view.options ?? {}
                  const options = value ? { ...rest, [key]: value } : rest
                  change({
                    options: Object.keys(options).length ? options : undefined,
                  })
                }}
              />
            ))}
            {counted || anyOutOfStock ? (
              <FilterSection
                icon={PackageIcon}
                label="In stock"
                labelFor={stockId}
                aside={
                  <Switch
                    id={stockId}
                    checked={Boolean(view.stock)}
                    onCheckedChange={(on) => change({ stock: on || undefined })}
                  />
                }
              />
            ) : null}
            {anySoldOut ? (
              <FilterSection
                icon={PackageIcon}
                label="Hide sold out"
                labelFor={availableId}
                aside={
                  <Switch
                    id={availableId}
                    checked={Boolean(view.available)}
                    onCheckedChange={(on) =>
                      change({ available: on || undefined })
                    }
                  />
                }
              />
            ) : null}
            <FilterSection icon={SaleTag02Icon} label="Price">
              <div className="grid grid-cols-2 gap-2">
                <Input
                  id={minId}
                  aria-label="Lowest price"
                  placeholder="Min"
                  inputMode="decimal"
                  value={lowest.value}
                  onFocus={lowest.onFocus}
                  onBlur={lowest.onBlur}
                  onChange={lowest.onChange}
                />
                <Input
                  id={maxId}
                  aria-label="Highest price"
                  placeholder="Max"
                  inputMode="decimal"
                  value={highest.value}
                  onFocus={highest.onFocus}
                  onBlur={highest.onBlur}
                  onChange={highest.onChange}
                />
              </div>
            </FilterSection>
            {popoverCount ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-end"
                onClick={() =>
                  change({
                    options: undefined,
                    stock: undefined,
                    available: undefined,
                    min: undefined,
                    max: undefined,
                  })
                }
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
      <DropdownMenu>
        <BarTip
          label={sort === "menu" ? "Sort" : `Sort · ${sortLabel}`}
          trigger={
            <DropdownMenuTrigger
              render={
                <DatabaseBarButton
                  mark={sort !== "menu"}
                  aria-label={sort === "menu" ? "Sort" : `Sort, ${sortLabel}`}
                />
              }
            />
          }
        >
          <HugeiconsIcon icon={ArrowUpDownIcon} aria-hidden="true" />
        </BarTip>
        <DropdownMenuContent align="end" width="auto" className="w-52">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Sort by</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(next: string) =>
                change({
                  sort: next === "menu" ? undefined : (next as SellCatalogSort),
                })
              }
            >
              {SELL_CATALOG_SORTS.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  closeOnClick
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/**
 * The line under the section tabs (owner decision, 5 Dec 2026): how many
 * cards show, then the section's brands as chips with their logos, one
 * sideways line at every width. A section of one brand has no line unless
 * a brand is chosen; its count is still heard.
 */
export function SellCatalogBrands({
  view,
  sectionItems,
  shown,
  onChange,
}: {
  view: SellCatalogView
  /** The section's items before the filters, for its brands. */
  sectionItems: readonly SellVariant[]
  /** How many cards the filters leave. */
  shown: number
  onChange: (patch: Partial<SellCatalogView>) => void
}) {
  const brands = catalogBrands(sectionItems)
  const count = `${shown} ${shown === 1 ? "item" : "items"}`
  // A brand still chosen (kept in the address, or from another section)
  // keeps the line, so All brands can clear it.
  if (brands.length < 2 && view.brand === undefined)
    return (
      <p aria-live="polite" className="sr-only">
        {count}
      </p>
    )
  return (
    <div className="flex min-w-0 items-center gap-3">
      <p
        aria-live="polite"
        className="shrink-0 text-xs text-muted-foreground tabular-nums"
      >
        {count}
      </p>
      <ToggleGroup
        aria-label="Brand"
        variant="choice-chip"
        size="choice-chip"
        scrollRow
        className="min-w-0"
        value={[view.brand ?? ALL_BRANDS]}
        onValueChange={(next: string[]) => {
          // Pressing the chosen brand again keeps it; All is how to clear.
          const chosen = next[0]
          if (chosen !== undefined)
            onChange({ brand: chosen === ALL_BRANDS ? undefined : chosen })
        }}
      >
        <ToggleGroupItem value={ALL_BRANDS}>All brands</ToggleGroupItem>
        {brands.map((brand) => (
          <ToggleGroupItem key={brand.name} value={brand.name}>
            {brand.hasLogo && brand.brandId ? (
              <BrandMark
                brand={{ id: brand.brandId, hasLogo: true }}
                name={brand.name}
              />
            ) : null}
            {brand.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
