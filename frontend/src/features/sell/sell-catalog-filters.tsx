import { useId } from "react"
import {
  FilterIcon,
  PackageIcon,
  SaleTag02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { FilterSection } from "@/components/filter-fields"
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
import {
  activeFilterCount,
  ALL_SECTION,
  catalogBrands,
  hasStock,
  SELL_CATALOG_SORTS,
  type SellCatalogSection,
  type SellCatalogSort,
  type SellCatalogView,
} from "./sell-catalog"

const ALL_BRANDS = "__all_brands__"

/**
 * The Sell page's filter row (owner decision, 3 Dec 2026): search, the
 * section (for when the sidebar is closed), sort, then a Filters popover
 * with In stock, Available and a price range. A section selling two or
 * more brands shows them as chips with their logos under the row.
 */
export function SellCatalogFilters({
  view,
  sections,
  sectionItems,
  shown,
  onChange,
}: {
  view: SellCatalogView
  sections: readonly SellCatalogSection[]
  /** The section's items before the filters, for its brands and stock. */
  sectionItems: readonly SellVariant[]
  /** How many items the filters leave. */
  shown: number
  onChange: (next: SellCatalogView) => void
}) {
  const sectionId = useId()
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
  const change = (patch: Partial<SellCatalogView>) =>
    onChange({ ...view, ...patch })

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <DatabaseSearchInput
          className="min-w-40 flex-1 sm:w-auto"
          aria-label="Search items"
          placeholder="Search items"
          value={view.q ?? ""}
          onChange={(event) => change({ q: event.target.value || undefined })}
          onClear={() => change({ q: undefined })}
        />
        {sections.length ? (
          <AppSelect
            id={sectionId}
            aria-label="Section"
            width="fit"
            placeholder="All items"
            value={view.section ?? ALL_SECTION}
            onChange={(section) =>
              // A new section starts with its own brands.
              change({ section, brand: undefined })
            }
            options={[
              { value: ALL_SECTION, label: "All items" },
              ...sections.map((section) => ({
                value: section.id,
                label: `${section.name} (${section.count})`,
              })),
            ]}
          />
        ) : null}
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
                    value={view.min ?? ""}
                    onChange={(event) =>
                      change({ min: event.target.value || undefined })
                    }
                  />
                  <Input
                    id={maxId}
                    aria-label="Highest price"
                    placeholder="Max"
                    inputMode="decimal"
                    value={view.max ?? ""}
                    onChange={(event) =>
                      change({ max: event.target.value || undefined })
                    }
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
      </div>
      {brands.length >= 2 ? (
        <ToggleGroup
          aria-label="Brand"
          variant="choice-chip"
          size="choice-chip"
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
