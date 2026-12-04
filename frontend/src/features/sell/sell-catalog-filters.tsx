import { type ChangeEvent, type ReactNode, useId, useState } from "react"
import {
  FilterIcon,
  GridViewIcon,
  ListViewIcon,
  PackageIcon,
  SaleTag02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { FilterSection } from "@/components/filter-fields"
import { SegmentedChoice } from "@/components/segmented-choice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DatabaseBarButton,
  DatabaseSearchInput,
} from "@/components/ui/database"
import { Input } from "@/components/ui/input"
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { SellVariant } from "@/lib/types"

import { BrandMark } from "./sale-brand-mark"
import type { SellLayout } from "./sell-item-card"
import {
  activeFilterCount,
  ALL_SECTION,
  catalogBrands,
  hasStock,
  KEYS_SECTION,
  SERVICES_SECTION,
  SELL_CATALOG_SORTS,
  type SellCatalogSection,
  type SellCatalogSort,
  type SellCatalogView,
} from "./sell-catalog"

const ALL_BRANDS = "__all_brands__"

/**
 * A filter typed into the address. While it has focus it shows what staff
 * type, because the address catches up a moment later and would otherwise
 * drop keys typed in between; without focus it shows the address, so Back
 * and Clear filters still reach it.
 */
function useAddressField(
  value: string | undefined,
  commit: (next: string | undefined) => void
) {
  const [draft, setDraft] = useState<string | null>(null)
  const type = (next: string) => {
    setDraft((typing) => (typing === null ? null : next))
    commit(next || undefined)
  }
  return {
    value: draft ?? value ?? "",
    onFocus: () => setDraft(value ?? ""),
    onBlur: () => setDraft(null),
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      type(event.target.value),
    /** Sets the field from a control beside it, such as its clear button. */
    type,
  }
}

/**
 * The Sell page's section, for when Home's sidebar is closed: the shop's
 * quick keys, all items, each section of the menu, then services. `value`
 * is the section shown, which may be the page's default rather than one
 * in the address.
 */
export function SellSectionSelect({
  value,
  sections,
  keys,
  services,
  onChange,
}: {
  value: string | undefined
  sections: readonly SellCatalogSection[]
  /** Whether the shop has quick keys to offer as a section. */
  keys: boolean
  /** Whether services are sold, so they show as a section. */
  services: boolean
  onChange: (section: string) => void
}) {
  const id = useId()
  return (
    <AppSelect
      id={id}
      aria-label="Section"
      width="fit"
      placeholder="Choose a section"
      value={value ?? ""}
      onChange={onChange}
      options={[
        ...(keys ? [{ value: KEYS_SECTION, label: "Keys" }] : []),
        { value: ALL_SECTION, label: "All items" },
        ...sections.map((section) => ({
          value: section.id,
          label: `${section.name} (${section.count})`,
        })),
        ...(services ? [{ value: SERVICES_SECTION, label: "Services" }] : []),
      ]}
    />
  )
}

/**
 * Sell's Gallery or List switch (owner decision, 4 Dec 2026): the database
 * standard's gallery and list icons, each named on hover and to screen
 * readers. Each device remembers the choice.
 */
export function SellViewSwitch({
  value,
  onChange,
}: {
  value: SellLayout
  onChange: (view: SellLayout) => void
}) {
  return (
    <SegmentedChoice
      label="View"
      value={value}
      options={[
        { value: "gallery", text: "Gallery", icon: GridViewIcon },
        { value: "list", text: "List", icon: ListViewIcon },
      ]}
      onValueChange={(view) => onChange(view === "list" ? "list" : "gallery")}
    />
  )
}

/**
 * The Sell page's filter row (owner decision, 3 Dec 2026): search, sort,
 * then a Filters popover with In stock, Hide sold out and a price range. A
 * section selling two or more brands shows them as chips with their logos
 * under the row. The Gallery/List switch ends the row.
 */
export function SellCatalogFilters({
  view,
  sectionItems,
  shown,
  viewSwitch,
  onChange,
}: {
  view: SellCatalogView
  /** The section's items before the filters, for its brands and stock. */
  sectionItems: readonly SellVariant[]
  /** How many items the filters leave. */
  shown: number
  /** The Gallery/List switch, at the row's end. */
  viewSwitch?: ReactNode
  /** Gets only the keys that changed. */
  onChange: (patch: Partial<SellCatalogView>) => void
}) {
  const sortId = useId()
  const minId = useId()
  const maxId = useId()
  const stockId = useId()
  const availableId = useId()
  const brands = catalogBrands(sectionItems)
  const counted = sectionItems.some(
    (variant) =>
      variant.stock_mode !== "made_to_order" &&
      variant.on_hand !== null &&
      variant.on_hand !== undefined
  )
  const anySoldOut = sectionItems.some((variant) => variant.sold_out)
  const anyOutOfStock = sectionItems.some((variant) => !hasStock(variant))
  // The popover's own filters; search and brand show on the row itself.
  const popoverCount = activeFilterCount({
    stock: view.stock,
    available: view.available,
    min: view.min,
    max: view.max,
  })
  const change = onChange
  const search = useAddressField(view.q, (q) => change({ q }))
  const lowest = useAddressField(view.min, (min) => change({ min }))
  const highest = useAddressField(view.max, (max) => change({ max }))

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <DatabaseSearchInput
          className="min-w-40 flex-1 sm:w-auto"
          aria-label="Search items"
          placeholder="Search items"
          value={search.value}
          onFocus={search.onFocus}
          onBlur={search.onBlur}
          onChange={search.onChange}
          onClear={() => search.type("")}
        />
        <AppSelect
          id={sortId}
          aria-label="Sort"
          width="fit"
          placeholder="Menu order"
          value={view.sort ?? "menu"}
          onChange={(sort) =>
            change({
              sort: sort === "menu" ? undefined : (sort as SellCatalogSort),
            })
          }
          options={SELL_CATALOG_SORTS.map((sort) => ({ ...sort }))}
        />
        <Popover>
          <PopoverTrigger
            render={
              <DatabaseBarButton
                active={popoverCount > 0}
                aria-label={
                  popoverCount ? `Filters, ${popoverCount} on` : "Filters"
                }
              />
            }
          >
            <HugeiconsIcon icon={FilterIcon} aria-hidden="true" />
          </PopoverTrigger>
          <PopoverPopup align="end" className="w-72">
            <div className="flex flex-col gap-3">
              {counted || anyOutOfStock ? (
                <FilterSection
                  icon={PackageIcon}
                  label="In stock"
                  labelFor={stockId}
                  aside={
                    <Switch
                      id={stockId}
                      checked={Boolean(view.stock)}
                      onCheckedChange={(on) =>
                        change({ stock: on || undefined })
                      }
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
        <Badge variant="secondary" aria-live="polite">
          {shown} {shown === 1 ? "item" : "items"}
        </Badge>
        {viewSwitch ? <div className="ms-auto">{viewSwitch}</div> : null}
      </div>
      {brands.length >= 2 ? (
        <ToggleGroup
          aria-label="Brand"
          variant="choice-chip"
          size="choice-chip"
          scrollOnPhone
          value={[view.brand ?? ALL_BRANDS]}
          onValueChange={(next: string[]) => {
            // Pressing the chosen brand again keeps it; All is how to clear.
            const chosen = next[0]
            if (chosen !== undefined)
              change({ brand: chosen === ALL_BRANDS ? undefined : chosen })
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
      ) : null}
    </div>
  )
}
