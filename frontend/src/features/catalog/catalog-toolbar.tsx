import type { ReactNode } from "react"
import { useId } from "react"
import { GridViewIcon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
  type WorkspaceToolbarMoreAction,
} from "@/components/workspace-toolbar"
import { useRegisterTabs } from "@/lib/register-preferences"

import { CATALOG_VIEWS, type CatalogTab } from "./catalog-views"

type CatalogFilter = {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}

/** Brands chosen in Filters; none chosen means every brand. */
type CatalogMultiFilter = {
  value: readonly string[]
  onChange: (value: string[]) => void
  options: { value: string; label: string }[]
}

type CatalogMoreAction = WorkspaceToolbarMoreAction

const DEFAULT_CATALOG_TABS: readonly CatalogTab[] = [
  "products",
  "brands",
  "categories",
  "variants",
  "services",
]

/**
 * Catalog header and browse toolbar on the shared `WorkspaceToolbar`, like
 * the Customers register: the title with its sidebar icon and More menu,
 * Add item (Add brand on Brands), the Products / Brands / Categories /
 * Items / Services view tabs, catalog search, a Filters popover with Brand,
 * Category and Status and the register's Display menu. Applied filters show
 * as removable chips, one per brand. Render inside the page's `Tabs` root.
 */
export function CatalogToolbar({
  activeTab,
  onTabChange,
  search,
  onSearchChange,
  onClearSearch,
  brand,
  category,
  status,
  actions,
  moreActions,
  primaryAction,
}: {
  activeTab: CatalogTab
  onTabChange: (tab: CatalogTab) => void
  search: string
  onSearchChange: (value: string) => void
  onClearSearch: () => void
  /** Null when the active tab has no brand filter. */
  brand: CatalogMultiFilter | null
  /** Null when the active tab has no category filter or none exist. */
  category: CatalogFilter | null
  /** Active or archived; null when the active tab has no status. */
  status: CatalogFilter | null
  /** The Display menu (sort and columns) of the open register. */
  actions?: ReactNode
  moreActions: CatalogMoreAction[]
  /** Add item, or Add brand on the Brands view; null without permission. */
  primaryAction: { label: string; onClick: () => void } | null
}) {
  const brandFieldId = useId()
  const tabs = useRegisterTabs(
    "kawave.catalog.tabs",
    CATALOG_VIEWS,
    DEFAULT_CATALOG_TABS
  )
  const appliedFilterCount =
    (brand?.value.length ? 1 : 0) +
    (category?.value ? 1 : 0) +
    (status?.value ? 1 : 0)

  const chips: WorkspaceToolbarChip[] = [
    ...(brand?.value ?? []).map((value) => ({
      key: `brand-${value}`,
      kind: "Brand",
      label:
        brand?.options.find((option) => option.value === value)?.label ?? value,
      clearLabel: "Clear brand filter",
      onClear: () =>
        brand?.onChange(brand.value.filter((item) => item !== value)),
    })),
    category?.value
      ? {
          key: "category",
          kind: "Category",
          label: optionLabel(category),
          clearLabel: "Clear category filter",
          onClear: () => category.onChange(""),
        }
      : null,
    status?.value
      ? {
          key: "status",
          kind: "Status",
          label: optionLabel(status),
          clearLabel: "Clear status filter",
          onClear: () => status.onChange(""),
        }
      : null,
  ].filter((chip) => chip !== null)

  return (
    <WorkspaceToolbar
      title="Catalog"
      titleIcon={GridViewIcon}
      viewRow
      view={
        <RegisterViewTabs
          label="Catalog views"
          views={CATALOG_VIEWS}
          tabs={tabs.tabs}
          active={activeTab}
          onOpen={onTabChange}
          // The tabs open the added view, and the neighbour of a removed open
          // view, themselves.
          onAdd={tabs.add}
          onRemove={tabs.remove}
        />
      }
      search={{
        id: "catalog-search",
        label: "Search catalog",
        placeholder: "Search catalog or item code",
        shortPlaceholder: "Search",
        value: search,
        onValueChange: onSearchChange,
        onClear: onClearSearch,
      }}
      actions={actions}
      filters={
        brand || category || status
          ? {
              appliedCount: appliedFilterCount,
              onClear: () => {
                brand?.onChange([])
                category?.onChange("")
                status?.onChange("")
              },
              children: (
                <FieldGroup>
                  {brand && brand.options.length ? (
                    <FieldSet>
                      <FieldLegend variant="label">Brand</FieldLegend>
                      {brand.options.map((option, index) => (
                        <Field key={option.value} orientation="horizontal">
                          <Checkbox
                            id={`${brandFieldId}-${index}`}
                            checked={brand.value.includes(option.value)}
                            onCheckedChange={(next) =>
                              brand.onChange(
                                next === true
                                  ? [...brand.value, option.value]
                                  : brand.value.filter(
                                      (item) => item !== option.value
                                    )
                              )
                            }
                          />
                          <FieldLabel
                            htmlFor={`${brandFieldId}-${index}`}
                            className="flex-1"
                          >
                            {option.label}
                          </FieldLabel>
                        </Field>
                      ))}
                    </FieldSet>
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
                  {status ? (
                    <Field>
                      <FieldLabel htmlFor="catalog-status-filter">
                        Status
                      </FieldLabel>
                      <AppSelect
                        id="catalog-status-filter"
                        value={status.value}
                        onChange={status.onChange}
                        placeholder="Active and archived"
                        clearLabel="Active and archived"
                        options={status.options}
                      />
                    </Field>
                  ) : null}
                </FieldGroup>
              ),
            }
          : undefined
      }
      chips={chips}
      moreLabel="More catalog actions"
      moreActions={moreActions}
      primaryAction={
        primaryAction ? { ...primaryAction, shortLabel: "Add" } : null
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
