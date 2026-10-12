import { AppSelect } from "@/components/app-select"
import { Field, FieldLabel } from "@/components/ui/field"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
} from "@/components/workspace-toolbar"

export type CatalogTab = "products" | "variants" | "services"

export type CatalogFilter = {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}

export type CatalogMoreAction = { label: string; onSelect: () => void }

/**
 * Catalog header and browse toolbar on the shared `WorkspaceToolbar`: the
 * Products / Items / Services view switch, catalog search, a Filters popover
 * with Brand and Category, the More menu and Add item. Applied brand and
 * category show as removable chips.
 */
export function CatalogToolbar({
  search,
  onSearchChange,
  onClearSearch,
  brand,
  category,
  moreActions,
  onAdd,
}: {
  search: string
  onSearchChange: (value: string) => void
  onClearSearch: () => void
  /** Null when the active tab has no brand filter. */
  brand: CatalogFilter | null
  /** Null when the active tab has no category filter or none exist. */
  category: CatalogFilter | null
  moreActions: CatalogMoreAction[]
  onAdd: (() => void) | null
}) {
  const appliedFilterCount = (brand?.value ? 1 : 0) + (category?.value ? 1 : 0)

  const chips: WorkspaceToolbarChip[] = [
    brand?.value
      ? {
          key: "brand",
          kind: "Brand",
          label: optionLabel(brand),
          clearLabel: "Clear brand filter",
          onClear: () => brand.onChange(""),
        }
      : null,
    category?.value
      ? {
          key: "category",
          kind: "Category",
          label: optionLabel(category),
          clearLabel: "Clear category filter",
          onClear: () => category.onChange(""),
        }
      : null,
  ].filter((chip) => chip !== null)

  return (
    <WorkspaceToolbar
      title="Catalog"
      view={
        <TabsList variant="toolbar" aria-label="Catalog view">
          <TabsTrigger value="products">Products</TabsTrigger>
          <TabsTrigger value="variants">Items</TabsTrigger>
          <TabsTrigger value="services">Services</TabsTrigger>
        </TabsList>
      }
      search={{
        id: "catalog-search",
        label: "Search catalog",
        placeholder: "Search catalog or item code",
        value: search,
        onValueChange: onSearchChange,
        onClear: onClearSearch,
      }}
      filters={
        brand || category
          ? {
              appliedCount: appliedFilterCount,
              onClear: () => {
                brand?.onChange("")
                category?.onChange("")
              },
              children: (
                <>
                  {brand ? (
                    <Field>
                      <FieldLabel htmlFor="catalog-brand-filter">
                        Brand
                      </FieldLabel>
                      <AppSelect
                        id="catalog-brand-filter"
                        value={brand.value}
                        onChange={brand.onChange}
                        placeholder="All brands"
                        clearLabel="All brands"
                        options={brand.options}
                      />
                    </Field>
                  ) : null}
                  {category ? (
                    <Field>
                      <FieldLabel htmlFor="catalog-category-filter">
                        Category
                      </FieldLabel>
                      <AppSelect
                        id="catalog-category-filter"
                        value={category.value}
                        onChange={category.onChange}
                        placeholder="All categories"
                        clearLabel="All categories"
                        options={category.options}
                      />
                    </Field>
                  ) : null}
                </>
              ),
            }
          : undefined
      }
      chips={chips}
      moreActions={moreActions}
      primaryAction={
        onAdd ? { label: "Add item", shortLabel: "Add", onClick: onAdd } : null
      }
    />
  )
}

function optionLabel(filter: CatalogFilter) {
  return (
    filter.options.find((option) => option.value === filter.value)?.label ??
    filter.value
  )
}
