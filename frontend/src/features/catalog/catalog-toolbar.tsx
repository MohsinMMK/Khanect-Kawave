import { useEffect, useRef, useState, type FocusEvent } from "react"
import {
  Cancel01Icon,
  FilterHorizontalIcon,
  MoreVerticalIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { SearchField } from "@/components/search-field"
import { WorkspaceHeader, WorkspaceTitle } from "@/components/workspace-heading"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useElementWidth } from "@/hooks/use-element-width"
import { useIsMobile } from "@/hooks/use-mobile"

export type CatalogTab = "products" | "variants" | "services"

export type CatalogFilter = {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}

export type CatalogMoreAction = { label: string; onSelect: () => void }

/** Below this header width the title, view switch and actions cannot share one line. */
const ONE_LINE_MIN_WIDTH = 704
/** From this header width the Filters label and the full search hint fit. */
const ROOMY_MIN_WIDTH = 880

/**
 * Catalog header and browse toolbar. Wide: title, view tabs, search, Filters,
 * More and Add item on one line. Compact (phones, narrow tablet panes): the
 * header holds a search button that opens the field over the title, with the
 * view tabs and Filters on one row below. Applied scope shows as removable
 * chips under either layout.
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
  const [header, setHeader] = useState<HTMLElement | null>(null)
  const width = useElementWidth(header)
  const phone = useIsMobile()
  const oneLine = !phone && (width === null || width >= ONE_LINE_MIN_WIDTH)
  const roomy = oneLine && (width === null || width >= ROOMY_MIN_WIDTH)

  const [searchOpen, setSearchOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchTriggerRef = useRef<HTMLButtonElement>(null)
  const searchRowRef = useRef<HTMLDivElement>(null)
  const returnFocusToTrigger = useRef(false)
  const compactSearchOpen = searchOpen && !oneLine

  useEffect(() => {
    if (compactSearchOpen) {
      searchInputRef.current?.focus({ preventScroll: true })
    } else if (returnFocusToTrigger.current) {
      returnFocusToTrigger.current = false
      searchTriggerRef.current?.focus({ preventScroll: true })
    }
  }, [compactSearchOpen])

  function closeSearch(returnFocus: boolean) {
    returnFocusToTrigger.current = returnFocus
    setSearchOpen(false)
  }

  function closeEmptySearchOnBlur(event: FocusEvent<HTMLInputElement>) {
    if (search.trim()) return
    if (searchRowRef.current?.contains(event.relatedTarget as Node | null))
      return
    closeSearch(false)
  }

  const appliedSearch = search.trim()
  const appliedFilterCount = (brand?.value ? 1 : 0) + (category?.value ? 1 : 0)

  const tabs = (
    <TabsList
      variant="toolbar"
      aria-label="Catalog view"
      className={oneLine ? "shrink-0" : "w-full min-w-0 flex-1"}
    >
      <TabsTrigger value="products">Products</TabsTrigger>
      <TabsTrigger value="variants">Items</TabsTrigger>
      <TabsTrigger value="services">Services</TabsTrigger>
    </TabsList>
  )

  const filters =
    brand || category ? (
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size={roomy ? "default" : "icon"}
              className="relative"
              aria-label={
                appliedFilterCount
                  ? `Filters (${appliedFilterCount} applied)`
                  : "Filters"
              }
            />
          }
        >
          <HugeiconsIcon
            icon={FilterHorizontalIcon}
            data-icon={roomy ? "inline-start" : undefined}
            aria-hidden="true"
          />
          {roomy ? <span aria-hidden="true">Filters</span> : null}
          {appliedFilterCount ? (
            <Badge
              key={appliedFilterCount}
              variant="count"
              aria-hidden="true"
              className="absolute -end-1.5 -top-1.5"
            >
              {appliedFilterCount}
            </Badge>
          ) : null}
        </PopoverTrigger>
        <PopoverContent align="end">
          <PopoverHeader>
            <PopoverTitle>Filters</PopoverTitle>
          </PopoverHeader>
          <FieldGroup density="compact">
            {brand ? (
              <Field>
                <FieldLabel htmlFor="catalog-brand-filter">Brand</FieldLabel>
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
          </FieldGroup>
          {appliedFilterCount ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                brand?.onChange("")
                category?.onChange("")
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
    ) : null

  const more =
    moreActions.length > 0 ? (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="More"
                  />
                }
              />
            }
          >
            <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {moreActions.map((action) => (
              <DropdownMenuItem key={action.label} onClick={action.onSelect}>
                {action.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null

  const add = onAdd ? (
    <Button type="button" aria-label="Add item" onClick={onAdd}>
      <span className="md:hidden" aria-hidden="true">
        Add
      </span>
      <span className="hidden md:inline" aria-hidden="true">
        Add item
      </span>
    </Button>
  ) : null

  const chips = [
    !oneLine && !compactSearchOpen && appliedSearch
      ? {
          key: "search",
          kind: "Search",
          label: appliedSearch,
          clearLabel: "Clear search",
          onClear: onClearSearch,
        }
      : null,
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
    <>
      {oneLine ? (
        <WorkspaceHeader ref={setHeader} className="md:mb-2 md:flex-nowrap">
          <WorkspaceTitle className="shrink-0 whitespace-nowrap">
            Catalog
          </WorkspaceTitle>
          {tabs}
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <SearchField
              id="catalog-search"
              aria-label="Search catalog"
              className="max-w-80 min-w-36 flex-1"
              value={search}
              onValueChange={onSearchChange}
              onClear={onClearSearch}
              placeholder={roomy ? "Search catalog or item code" : "Search"}
              shortcut="/"
            />
            {filters}
            {more}
            {add}
          </div>
        </WorkspaceHeader>
      ) : (
        <>
          <WorkspaceHeader ref={setHeader}>
            {compactSearchOpen ? (
              <div
                ref={searchRowRef}
                data-search-reveal
                className="flex min-w-0 flex-1 items-center gap-2"
              >
                <SearchField
                  id="catalog-search"
                  aria-label="Search catalog"
                  className="min-w-0 flex-1"
                  inputRef={searchInputRef}
                  value={search}
                  onValueChange={onSearchChange}
                  onClear={onClearSearch}
                  placeholder="Search catalog or item code"
                  enterKeyHint="search"
                  onBlur={closeEmptySearchOnBlur}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" || event.key === "Enter") {
                      event.preventDefault()
                      closeSearch(true)
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => closeSearch(true)}
                >
                  Done
                </Button>
              </div>
            ) : (
              <>
                <SidebarTrigger className="size-11 shrink-0 md:hidden" />
                <WorkspaceTitle className="min-w-0 flex-1 truncate">
                  Catalog
                </WorkspaceTitle>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    ref={searchTriggerRef}
                    type="button"
                    variant="field"
                    size="icon"
                    className="relative"
                    aria-label={
                      appliedSearch
                        ? `Search catalog (searching for ${appliedSearch})`
                        : "Search catalog"
                    }
                    onClick={() => setSearchOpen(true)}
                  >
                    <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
                    {appliedSearch ? (
                      <span
                        aria-hidden="true"
                        className="absolute end-2 top-2 size-2 animate-in rounded-full bg-primary zoom-in-0"
                      />
                    ) : null}
                  </Button>
                  {more}
                  {add}
                </div>
              </>
            )}
          </WorkspaceHeader>
          <div className="mb-2 flex min-w-0 items-center gap-2">
            {tabs}
            {filters}
          </div>
        </>
      )}
      {chips.length > 0 ? (
        <div
          role="group"
          aria-label="Applied filters"
          className="mb-2 flex min-w-0 flex-wrap items-center gap-2"
        >
          {chips.map((chip) => (
            <Button
              key={chip.key}
              type="button"
              variant="filter-chip"
              size="sm"
              className="max-w-full min-w-0"
              aria-label={`${chip.clearLabel}: ${chip.label}`}
              onClick={chip.onClear}
            >
              <span className="text-muted-foreground">{chip.kind}</span>
              <bdi className="min-w-0 truncate">{chip.label}</bdi>
              <HugeiconsIcon
                icon={Cancel01Icon}
                data-icon="inline-end"
                aria-hidden="true"
              />
            </Button>
          ))}
        </div>
      ) : null}
    </>
  )
}

function optionLabel(filter: CatalogFilter) {
  return (
    filter.options.find((option) => option.value === filter.value)?.label ??
    filter.value
  )
}
