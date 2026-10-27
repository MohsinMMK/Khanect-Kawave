import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { Package01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { PermissionAlert, QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { RegisterEmpty } from "@/components/register-empty"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { exportColumnsFromTable, type ExportColumn } from "@/lib/export-table"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  fetchCatalogCategories,
  fetchCatalogBaseUnits,
  fetchBrands,
  fetchVariantUnitProfiles,
  fetchProducts,
  fetchServices,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type { Brand, CatalogCategory, Product, Variant } from "@/lib/types"

import { type AddItemRequest } from "./add-item-model"
import { CatalogBaseUnitsSheet } from "./catalog-base-units-sheet"
import {
  BRAND_LAYOUT_STORAGE_KEY,
  CatalogBrandSheet,
} from "./catalog-brand-sheet"
import { CatalogCategorySheet } from "./catalog-category-sheet"
import { brandTemplate } from "./catalog-brand-model"
import { CatalogImportSheet } from "./catalog-import-sheet"
import { CatalogLabelPrint } from "./catalog-label-print"
import { CatalogPricingSheet } from "./catalog-pricing-sheet"
import {
  CatalogServiceSheet,
  SERVICE_LAYOUT_STORAGE_KEY,
} from "./catalog-service-sheet"
import {
  CatalogProductSheet,
  PRODUCT_LAYOUT_STORAGE_KEY,
} from "./catalog-product-sheet"
import {
  brandColumns,
  categoryColumns,
  itemColumns,
  productColumns,
  serviceColumns,
} from "./catalog-register-columns"
import { useRegisterLayout } from "./catalog-register-layout"
import {
  BRAND_REGISTER,
  BRAND_SORT,
  CATEGORY_REGISTER,
  CATEGORY_SORT,
  type CatalogStatusFilter,
  catalogCollator,
  includesCatalogQuery,
  ITEM_REGISTER,
  ITEM_SORT,
  type ItemRow,
  matchesStatus,
  PRODUCT_REGISTER,
  PRODUCT_SORT,
  SERVICE_REGISTER,
  SERVICE_SORT,
  sortRows,
  summarizeBrands,
  summarizeCategories,
  summarizeProducts,
} from "./catalog-register-model"
import type { CatalogFilters, CatalogRecords } from "./catalog-search"
import { CatalogToolbar } from "./catalog-toolbar"
import { CATALOG_VIEWS, type CatalogTab } from "./catalog-views"
import {
  CatalogItemSheet,
  ITEM_LAYOUT_STORAGE_KEY,
} from "./catalog-variant-details"
import { ModelFamilySheet } from "./model-family-sheet"

/** Brand filter value for a product, matching the Brand filter options. */
function matchesBrandFilter(
  product: Product | undefined,
  filter: string
): boolean {
  if (!filter) return true
  if (!product) return false
  if (filter === "__legacy__") return !product.brand_id
  if (filter === "unbranded" || filter.startsWith("brand:")) {
    const brand = (product.brand_name ?? product.brand)
      .trim()
      .toLocaleLowerCase()
    return (
      !product.brand_id && (brand ? `brand:${brand}` : "unbranded") === filter
    )
  }
  return product.brand_id === filter
}

function matchesBrandFilters(
  product: Product | undefined,
  filters: readonly string[]
) {
  return (
    filters.length === 0 ||
    filters.some((filter) => matchesBrandFilter(product, filter))
  )
}

/** Brand names typed on older products that have no managed brand yet. */
function legacyBrandOptions(products: readonly Product[]) {
  const options = new Map<string, string>()
  for (const product of products) {
    if (product.brand_id) continue
    const brand = (product.brand_name ?? product.brand).trim()
    const value = brand ? `brand:${brand.toLocaleLowerCase()}` : "unbranded"
    if (!options.has(value)) options.set(value, brand || "Brand needed")
  }
  return [...options.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => catalogCollator.compare(left.label, right.label))
}

function productMatchesQuery(product: Product, query: string) {
  return [
    product.name,
    product.brand_name ?? product.brand,
    product.category_name,
    ...(product.attributes ?? []).flatMap((attribute) => [
      attribute.name,
      attribute.value,
    ]),
  ].some((value) => includesCatalogQuery(value, query))
}

function variantMatchesQuery(variant: Variant, query: string) {
  return [
    variant.name,
    variant.sku,
    variant.barcode,
    variant.trim_name,
    variant.tracking_mode,
    variant.required_identifier_kind,
  ].some((value) => includesCatalogQuery(value, query))
}

const ACTIVE_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]
const ENABLED_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Inactive" },
]

function pick<C extends string, T>(
  ids: readonly C[],
  columns: Record<C, RecordsTableColumn<T>>
) {
  return ids.map((id) => columns[id])
}

/**
 * Catalog workspace on the Customers register pattern: Products (brand and
 * model, the default), Brands, Categories, Items and Services registers
 * with sort and columns from Display. A product, brand or item row opens
 * its record sheet. The view, search, filters and open record live in the
 * URL so they survive a reload. Add item and Add brand open the same
 * sheets in add mode.
 */
export function CatalogWorkspace({
  createRequested = false,
  records: linkedRecords,
  onRecordsChange,
  filters: linkedFilters,
  onFiltersChange,
}: {
  createRequested?: boolean
  /** The open record sheets, from the URL. */
  records?: CatalogRecords
  /** `push` adds a history entry, so browser Back leaves a full page. */
  onRecordsChange?: (
    patch: Partial<CatalogRecords>,
    options?: { push?: boolean }
  ) => void
  /** The view tab, search and filters, from the URL. */
  filters?: CatalogFilters
  onFiltersChange?: (patch: Partial<CatalogFilters>) => void
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  // Catalog and pricing edits follow the per-person catalog permission;
  // supplier history stays with the books roles.
  const canWrite = can(user, "catalog_write")
  const books = user ? isBooksRole(user.role) : false
  const canReceiveStock = can(user, "purchase_record")
  const queryClient = useQueryClient()
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })

  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
  })
  const brands = useQuery({ queryKey: keys.brands, queryFn: fetchBrands })

  // Without a route (tests, embedded use) the open records stay local.
  const [localRecords, setLocalRecords] = useState<CatalogRecords>({})
  const records = linkedRecords ?? localRecords
  function changeRecords(patch: Partial<CatalogRecords>) {
    if (onRecordsChange) onRecordsChange(patch)
    else setLocalRecords((current) => ({ ...current, ...patch }))
  }
  // Brand, product, item and service each open as a drawer or a full page,
  // the viewer's choice; phones offer both, like customers.
  const brandSheetLayout = useSheetLayout(BRAND_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const productSheetLayout = useSheetLayout(PRODUCT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const itemSheetLayout = useSheetLayout(ITEM_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const serviceSheetLayout = useSheetLayout(SERVICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  // The records each full page was opened with, as its own history entry:
  // its Back returns through history to where it was opened from.
  const [pushedRecords, setPushedRecords] = useState<readonly CatalogRecords[]>(
    []
  )
  /** Opens records; one opening on a full page gets its own history entry. */
  function openRecords(patch: Partial<CatalogRecords>, fullPage: boolean) {
    if (fullPage && onRecordsChange) {
      setPushedRecords((current) => [...current, { ...records, ...patch }])
      onRecordsChange(patch, { push: true })
    } else changeRecords(patch)
  }

  const [localFilters, setLocalFilters] = useState<CatalogFilters>({})
  const filters = linkedFilters ?? localFilters
  function changeFilters(patch: Partial<CatalogFilters>) {
    if (onFiltersChange) onFiltersChange(patch)
    else setLocalFilters((current) => ({ ...current, ...patch }))
  }
  const activeTab: CatalogTab = filters.view ?? "products"
  const categoryFilter = filters.category ?? ""
  const brandFilter = useMemo(() => filters.brands ?? [], [filters.brands])
  const statusFilter: CatalogStatusFilter = filters.status ?? ""

  // The register filters as the person types; the URL follows a beat later.
  const urlSearch = filters.q ?? ""
  const [search, setSearch] = useState(urlSearch)
  const latestFilters = useRef({ changeFilters, urlSearch })
  useEffect(() => {
    latestFilters.current = { changeFilters, urlSearch }
  })
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = search.trim()
      if (next !== latestFilters.current.urlSearch.trim())
        latestFilters.current.changeFilters({ q: next || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])
  // Adopt a search changed from outside the page, such as Back.
  const [previousUrlSearch, setPreviousUrlSearch] = useState(urlSearch)
  if (previousUrlSearch !== urlSearch) {
    setPreviousUrlSearch(urlSearch)
    if (urlSearch.trim() !== search.trim()) setSearch(urlSearch)
  }
  const [addRequest, setAddRequest] = useState<AddItemRequest>({ key: 0 })
  const [addingItem, setAddingItem] = useState(false)
  const [addedItemId, setAddedItemId] = useState<string | undefined>()
  const [addingBrand, setAddingBrand] = useState(false)
  const [addedBrandId, setAddedBrandId] = useState<string | undefined>()
  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  // A saved category has no profile; its row stays selected instead.
  const [addedCategoryId, setAddedCategoryId] = useState<string | undefined>()
  const [renamingCategory, setRenamingCategory] =
    useState<CatalogCategory | null>(null)
  const [labelProductId, setLabelProductId] = useState<string | null>(null)
  const [labelVariantId, setLabelVariantId] = useState<string | null>(null)
  // Remounts the label dialog so each opening starts from its own item.
  const [labelKey, setLabelKey] = useState(0)
  const [baseUnitsSheetOpen, setBaseUnitsSheetOpen] = useState(false)
  const [importSheetOpen, setImportSheetOpen] = useState(false)
  const [modelFamilyOpen, setModelFamilyOpen] = useState(false)
  const [labelPrintOpen, setLabelPrintOpen] = useState(false)
  const [pricingSheetOpen, setPricingSheetOpen] = useState(false)
  const [pricingInitialVariantId, setPricingInitialVariantId] = useState<
    string | null
  >(null)
  // Services, units and pack profiles load only where they are shown: the
  // Services view, Manage pricing and Manage units. Once loaded they stay
  // cached for the next visit.
  const services = useQuery({
    queryKey: keys.services,
    queryFn: fetchServices,
    enabled:
      activeTab === "services" || pricingSheetOpen || Boolean(records.service),
  })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
    enabled: canWrite && baseUnitsSheetOpen,
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
    enabled: canWrite && baseUnitsSheetOpen,
  })

  function requestAdd(request: Omit<AddItemRequest, "key">) {
    setAddedItemId(undefined)
    setAddRequest((current) => ({ ...request, key: current.key + 1 }))
    setAddingItem(true)
    changeRecords({ item: undefined })
  }

  useEffect(() => {
    if (!createRequested || !canWrite) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setAddedItemId(undefined)
      setAddRequest((current) => ({ key: current.key + 1 }))
      setAddingItem(true)
      void navigate({
        to: "/catalog",
        search: { create: undefined },
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [canWrite, createRequested, navigate])

  // Typing stays quick on a large catalog: the registers filter a beat later.
  const query = useDeferredValue(search).trim().toLowerCase()
  const productList = useMemo(() => products.data ?? [], [products.data])
  const variantList = useMemo(() => variants.data ?? [], [variants.data])
  const productsById = useMemo(
    () => new Map(productList.map((product) => [product.id, product])),
    [productList]
  )
  const productSummaries = useMemo(
    () => summarizeProducts(productList, variantList),
    [productList, variantList]
  )
  const brandSummaries = useMemo(
    () => summarizeBrands(brands.data ?? [], productSummaries),
    [brands.data, productSummaries]
  )
  const categorySummaries = useMemo(
    () => summarizeCategories(categories.data ?? [], productSummaries),
    [categories.data, productSummaries]
  )

  const productLayout = useRegisterLayout(PRODUCT_REGISTER)
  const brandLayout = useRegisterLayout(BRAND_REGISTER)
  const categoryLayout = useRegisterLayout(CATEGORY_REGISTER)
  const itemLayout = useRegisterLayout(ITEM_REGISTER)
  const serviceLayout = useRegisterLayout(SERVICE_REGISTER)

  const productRows = useMemo(
    () =>
      activeTab !== "products"
        ? []
        : sortRows(
            productSummaries.filter(
              (entry) =>
                (!categoryFilter ||
                  entry.product.category_id === categoryFilter) &&
                matchesBrandFilters(entry.product, brandFilter) &&
                matchesStatus(entry.product.is_active, statusFilter) &&
                (!query ||
                  productMatchesQuery(entry.product, query) ||
                  entry.items.some((item) => variantMatchesQuery(item, query)))
            ),
            productLayout.sort,
            PRODUCT_SORT
          ),
    [
      activeTab,
      brandFilter,
      categoryFilter,
      productLayout.sort,
      productSummaries,
      query,
      statusFilter,
    ]
  )
  const brandRows = useMemo(
    () =>
      activeTab !== "brands"
        ? []
        : sortRows(
            brandSummaries.filter(
              (entry) =>
                matchesStatus(entry.brand.is_active, statusFilter) &&
                includesCatalogQuery(entry.brand.name, query)
            ),
            brandLayout.sort,
            BRAND_SORT
          ),
    [activeTab, brandLayout.sort, brandSummaries, query, statusFilter]
  )
  const categoryRows = useMemo(
    () =>
      activeTab !== "categories"
        ? []
        : sortRows(
            categorySummaries.filter(
              (entry) =>
                matchesStatus(entry.category.is_active, statusFilter) &&
                includesCatalogQuery(entry.category.name, query)
            ),
            categoryLayout.sort,
            CATEGORY_SORT
          ),
    [activeTab, categoryLayout.sort, categorySummaries, query, statusFilter]
  )
  const itemRows = useMemo(
    () =>
      activeTab !== "variants"
        ? []
        : sortRows(
            variantList
              .map((variant): ItemRow => ({
                ...variant,
                product: productsById.get(variant.product_id),
              }))
              .filter(
                (row) =>
                  (!categoryFilter ||
                    row.product?.category_id === categoryFilter) &&
                  matchesBrandFilters(row.product, brandFilter) &&
                  matchesStatus(row.is_active, statusFilter) &&
                  (!query ||
                    variantMatchesQuery(row, query) ||
                    (row.product
                      ? productMatchesQuery(row.product, query)
                      : false))
              ),
            itemLayout.sort,
            ITEM_SORT
          ),
    [
      activeTab,
      brandFilter,
      categoryFilter,
      itemLayout.sort,
      productsById,
      query,
      statusFilter,
      variantList,
    ]
  )
  const serviceRows = useMemo(
    () =>
      activeTab !== "services"
        ? []
        : sortRows(
            (services.data ?? []).filter(
              (row) =>
                matchesStatus(row.is_active, statusFilter) &&
                [row.name, row.notes].some((value) =>
                  includesCatalogQuery(value, query)
                )
            ),
            serviceLayout.sort,
            SERVICE_SORT
          ),
    [activeTab, query, serviceLayout.sort, services.data, statusFilter]
  )

  // Numbered pages under each register; a new search or filter returns to
  // the first page.
  const pagingReset = `${query}|${statusFilter}|${categoryFilter}|${brandFilter.join(",")}`
  const productPaging = useTablePaging({
    rows: productRows,
    storageKey: "kawave.catalog.products",
    resetKey: pagingReset,
  })
  const { area: productPagingArea } = productPaging
  const brandPaging = useTablePaging({
    rows: brandRows,
    storageKey: "kawave.catalog.brands",
    resetKey: pagingReset,
  })
  const { area: brandPagingArea } = brandPaging
  const categoryPaging = useTablePaging({
    rows: categoryRows,
    storageKey: "kawave.catalog.categories",
    resetKey: pagingReset,
  })
  const { area: categoryPagingArea } = categoryPaging
  const itemPaging = useTablePaging({
    rows: itemRows,
    storageKey: "kawave.catalog.items",
    resetKey: pagingReset,
  })
  const { area: itemPagingArea } = itemPaging
  const servicePaging = useTablePaging({
    rows: serviceRows,
    storageKey: "kawave.catalog.services",
    resetKey: pagingReset,
  })
  const { area: servicePagingArea } = servicePaging

  function openProduct(productId: string) {
    setAddingItem(false)
    setAddedItemId(undefined)
    openRecords(
      { product: productId, item: undefined, brand: undefined },
      productSheetLayout.fullPage
    )
  }
  function openItem(itemId: string) {
    setAddingItem(false)
    setAddedItemId(undefined)
    openRecords(
      { item: itemId, product: undefined, brand: undefined },
      itemSheetLayout.fullPage
    )
  }
  function openBrand(brandId: string) {
    setAddingBrand(false)
    setAddedBrandId(undefined)
    setAddingItem(false)
    setAddedItemId(undefined)
    openRecords(
      { brand: brandId, product: undefined, item: undefined },
      brandSheetLayout.fullPage
    )
  }
  function closeAllRecords() {
    setAddingItem(false)
    setAddedItemId(undefined)
    setAddingBrand(false)
    setAddedBrandId(undefined)
    changeRecords({ brand: undefined, product: undefined, item: undefined })
  }

  // Rebuilt each render so the open handlers see the latest records.
  const productCols = productColumns((row) => openProduct(row.id))
  const brandCols = brandColumns((row) => openBrand(row.id))
  const categoryCols = categoryColumns((row) => showCategoryProducts(row.id))
  const itemCols = itemColumns((row) => openItem(row.id))
  const serviceCols = serviceColumns((row) => openService(row.id))

  // Download takes the open tab's rows in the columns it shows.
  const downloadSheet = (() => {
    const sheet = <T extends { id: string }>(
      name: string,
      columns: RecordsTableColumn<T>[],
      rows: readonly T[]
    ) => ({
      name,
      columns: exportColumnsFromTable(
        columns
      ) as unknown as ExportColumn<unknown>[],
      rows: rows as readonly unknown[],
    })
    switch (activeTab) {
      case "brands":
        return sheet("Brands", pick(brandLayout.shownIds, brandCols), brandRows)
      case "categories":
        return sheet(
          "Categories",
          pick(categoryLayout.shownIds, categoryCols),
          categoryRows
        )
      case "variants":
        return sheet("Items", pick(itemLayout.shownIds, itemCols), itemRows)
      case "services":
        return sheet(
          "Services",
          pick(serviceLayout.shownIds, serviceCols),
          serviceRows
        )
      default:
        return sheet(
          "Products",
          pick(productLayout.shownIds, productCols),
          productRows
        )
    }
  })()
  const download = useRegisterDownload(downloadSheet)

  function showCategoryProducts(categoryId: string) {
    changeFilters({ view: undefined, category: categoryId })
  }

  function openLabels({
    productId = null,
    variantId = null,
  }: {
    productId?: string | null
    variantId?: string | null
  }) {
    setLabelProductId(productId)
    setLabelVariantId(variantId)
    setLabelKey((value) => value + 1)
    setLabelPrintOpen(true)
  }

  function openPricing(variantId: string | null) {
    if (variantId) closeAllRecords()
    setPricingInitialVariantId(variantId)
    setPricingSheetOpen(true)
  }

  function clearSearch() {
    setSearch("")
    changeFilters({ q: undefined })
  }

  function changeTab(tab: CatalogTab) {
    changeFilters({
      view: tab === "products" ? undefined : tab,
      // Brand and category filter only the Products and Items registers.
      ...(tab !== "products" && tab !== "variants"
        ? { brands: undefined, category: undefined }
        : {}),
    })
  }

  const moreActions = [
    download,
    {
      label: "Print labels",
      onSelect: () => openLabels({}),
    },
    ...(canWrite
      ? [
          {
            label: "Manage units",
            onSelect: () => setBaseUnitsSheetOpen(true),
          },
          {
            label: "Manage pricing",
            onSelect: () => openPricing(null),
          },
          {
            label: "Import products",
            onSelect: () => setImportSheetOpen(true),
          },
          {
            label: "Add model and items",
            onSelect: () => setModelFamilyOpen(true),
          },
          { label: "Add category", onSelect: () => setCategorySheetOpen(true) },
        ]
      : []),
  ]

  const brandFilterOptions = [
    ...(brands.data ?? []).map((brand) => ({
      value: brand.id,
      label: brand.name,
    })),
    ...legacyBrandOptions(productList),
    ...(productList.some((product) => !product.brand_id)
      ? [{ value: "__legacy__", label: "Needs brand" }]
      : []),
  ]
  const filtersProducts = activeTab === "products" || activeTab === "variants"
  const statusOptions =
    activeTab === "products" || activeTab === "variants"
      ? ACTIVE_STATUS_OPTIONS
      : ENABLED_STATUS_OPTIONS

  const primaryAction = !canWrite
    ? null
    : activeTab === "brands"
      ? {
          label: "Add brand",
          onClick: () => {
            closeAllRecords()
            setAddingBrand(true)
          },
        }
      : activeTab === "categories"
        ? { label: "Add category", onClick: () => setCategorySheetOpen(true) }
        : { label: "Add item", onClick: () => requestAdd({}) }

  const display: Record<CatalogTab, ReactNode> = {
    products: productLayout.display,
    brands: brandLayout.display,
    categories: categoryLayout.display,
    variants: itemLayout.display,
    services: serviceLayout.display,
  }

  // Search and every filter on the view narrow the register; Clear filters
  // puts all of them back.
  const narrowed =
    Boolean(query) ||
    statusFilter !== "" ||
    (filtersProducts && (brandFilter.length > 0 || categoryFilter !== ""))
  function clearFilters() {
    setSearch("")
    changeFilters({
      q: undefined,
      brands: undefined,
      category: undefined,
      status: undefined,
    })
  }
  /** The view's empty state: first use (title only) or no matches. */
  function registerEmpty(
    tab: CatalogTab,
    total: number,
    titles: { none: string; noMatch: string },
    tryAnother: string
  ) {
    const filtered = narrowed && total > 0
    return (
      <RegisterEmpty
        icon={
          CATALOG_VIEWS.find((view) => view.value === tab)?.icon ??
          Package01Icon
        }
        title={filtered ? titles.noMatch : titles.none}
        description={filtered ? tryAnother : undefined}
        filtered={filtered}
        onClearFilters={clearFilters}
      />
    )
  }

  const catalogLoading = products.isPending || variants.isPending
  const brandSheetId = records.brand ?? addedBrandId
  const brandHost = Boolean(brandSheetId)
  const productHost = Boolean(records.product)
  const itemSheetId = records.item ?? addedItemId
  // The deepest open record whose layout is Full page fills the catalog in
  // place of the register; records above it close, deeper ones open as
  // drawers over it.
  const pageLevel =
    itemSheetId && itemSheetLayout.fullPage
      ? "item"
      : productHost && productSheetLayout.fullPage
        ? "product"
        : brandHost && brandSheetLayout.fullPage
          ? "brand"
          : // A service is a record of its own: its full page shows only
            // when no brand, product or item is open.
            records.service &&
              !brandHost &&
              !productHost &&
              !itemSheetId &&
              serviceSheetLayout.fullPage
            ? "service"
            : null
  const brandDrawer = brandHost && pageLevel === null
  const productDrawer =
    productHost && (pageLevel === null || pageLevel === "brand")

  function closeItem() {
    setAddingItem(false)
    setAddedItemId(undefined)
    changeRecords({ item: undefined })
  }
  function closeProduct() {
    changeRecords({ product: undefined, item: undefined })
  }
  function openService(serviceId: string) {
    openRecords({ service: serviceId }, serviceSheetLayout.fullPage)
  }
  function closeService() {
    changeRecords({ service: undefined })
  }
  /**
   * A full page's Back: through history when this page was opened as its
   * own entry, otherwise up to the record or register beneath it.
   */
  function pageBack(up: () => void) {
    const pushed = pushedRecords.at(-1)
    if (
      pushed &&
      pushed.brand === records.brand &&
      pushed.product === records.product &&
      pushed.item === records.item &&
      pushed.service === records.service
    ) {
      setPushedRecords((current) => current.slice(0, -1))
      window.history.back()
    } else up()
  }

  const itemSheet = (
    <CatalogItemSheet
      itemId={itemSheetId}
      variants={variantList}
      products={productList}
      loading={catalogLoading}
      onClose={closeItem}
      adding={canWrite && addingItem}
      addRequest={addRequest}
      onAdded={(saved) => {
        setAddingItem(false)
        setAddedItemId(saved.variant.id)
        changeRecords({ item: saved.variant.id })
      }}
      onServiceAdded={(serviceId) => changeRecords({ service: serviceId })}
      onOpenModelFamily={() => {
        setAddingItem(false)
        setModelFamilyOpen(true)
      }}
      canWrite={canWrite}
      canViewSuppliers={books}
      canReceiveStock={canReceiveStock}
      onManagePricing={(variantId) => openPricing(variantId)}
      onAddVariant={(productId) => requestAdd({ productId })}
      onPrintLabels={(productId, variantId) =>
        openLabels({ productId, variantId })
      }
      sheetLayout={itemSheetLayout}
      presentation={pageLevel === "item" ? "page" : "drawer"}
      onBack={() => pageBack(closeItem)}
      layered={productDrawer || brandDrawer}
    />
  )
  const productSheet = (
    <CatalogProductSheet
      productId={records.product}
      products={productSummaries}
      loading={catalogLoading}
      onClose={closeProduct}
      canWrite={canWrite}
      onOpenItem={(itemId) => {
        setAddingItem(false)
        setAddedItemId(undefined)
        openRecords({ item: itemId }, itemSheetLayout.fullPage)
      }}
      onAddItem={(productId) => requestAdd({ productId })}
      onPrintLabels={(productId) => openLabels({ productId })}
      sheetLayout={productSheetLayout}
      presentation={pageLevel === "product" ? "page" : "drawer"}
      onBack={() => pageBack(closeProduct)}
      layered={brandDrawer}
      nested={productHost && pageLevel !== "item" ? itemSheet : null}
    />
  )
  const brandSheet = (
    <CatalogBrandSheet
      brandId={brandSheetId}
      brands={brands.data ?? []}
      products={productSummaries}
      loading={brands.isPending || catalogLoading}
      onClose={closeAllRecords}
      adding={canWrite && addingBrand}
      onAdded={(brand: Brand) => {
        setAddingBrand(false)
        setAddedBrandId(brand.id)
        changeRecords({ brand: brand.id })
      }}
      canWrite={canWrite}
      onOpenProduct={(productId) => {
        setAddingItem(false)
        setAddedItemId(undefined)
        openRecords(
          { product: productId, item: undefined },
          productSheetLayout.fullPage
        )
      }}
      onAddProduct={(brand) => requestAdd({ brand: brandTemplate(brand) })}
      sheetLayout={brandSheetLayout}
      presentation={pageLevel === "brand" ? "page" : "drawer"}
      onBack={() => pageBack(closeAllRecords)}
      nested={
        brandHost && pageLevel !== "product" && pageLevel !== "item" ? (
          <>
            {productSheet}
            {productHost ? null : itemSheet}
          </>
        ) : null
      }
    />
  )

  const serviceSheet = (
    <CatalogServiceSheet
      serviceId={records.service}
      services={services.data ?? []}
      loading={services.isPending}
      loadError={services.error}
      onRetryLoad={() => void services.refetch()}
      retrying={services.isFetching}
      canWrite={canWrite}
      onClose={closeService}
      onManagePricing={() => {
        closeService()
        openPricing(null)
      }}
      sheetLayout={serviceSheetLayout}
      presentation={pageLevel === "service" ? "page" : "drawer"}
      onBack={() => pageBack(closeService)}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {pageLevel === "item"
        ? itemSheet
        : pageLevel === "product"
          ? productSheet
          : pageLevel === "brand"
            ? brandSheet
            : pageLevel === "service"
              ? serviceSheet
              : null}
      <Tabs
        hidden={pageLevel !== null}
        value={activeTab}
        onValueChange={(value) => changeTab(value as CatalogTab)}
      >
        <CatalogToolbar
          activeTab={activeTab}
          onTabChange={changeTab}
          search={search}
          onSearchChange={setSearch}
          onClearSearch={clearSearch}
          brand={
            filtersProducts
              ? {
                  value: brandFilter,
                  onChange: (value) =>
                    changeFilters({
                      brands: value.length ? [...value] : undefined,
                    }),
                  options: brandFilterOptions,
                }
              : null
          }
          category={
            filtersProducts && categories.data && categories.data.length > 0
              ? {
                  value: categoryFilter,
                  onChange: (value) =>
                    changeFilters({ category: value || undefined }),
                  options: categories.data.map((category) => ({
                    value: category.id,
                    label: category.name,
                  })),
                }
              : null
          }
          status={{
            value: statusFilter,
            onChange: (value) =>
              changeFilters({
                status:
                  value === "active" || value === "archived"
                    ? value
                    : undefined,
              }),
            options: statusOptions,
          }}
          actions={display[activeTab]}
          moreActions={moreActions}
          primaryAction={primaryAction}
        />
        <TabsContent value="products" motion="fade">
          <section
            ref={productPagingArea}
            aria-label="Products"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <CategoriesAlert
              failed={Boolean(categories.error)}
              retrying={categories.isFetching}
              onRetry={() => void categories.refetch()}
            />
            <QueryGate
              isPending={catalogLoading}
              error={products.error ?? variants.error}
              onRetry={() => {
                void products.refetch()
                void variants.refetch()
              }}
              isRetrying={products.isFetching || variants.isFetching}
              errorTitle="Could not load catalog"
              recovery="We couldn’t load products and items. Try again to continue."
            >
              {productRows.length === 0 ? (
                registerEmpty(
                  "products",
                  productList.length,
                  { none: "No products yet", noMatch: "No matching products" },
                  "Try another product, brand, item code or filter."
                )
              ) : (
                <RecordsTable
                  density="register"
                  columnFit
                  pinFirstColumn
                  caption="Products"
                  rows={productPaging.rows}
                  columns={pick(productLayout.shownIds, productCols)}
                  sort={productLayout.sort}
                  columnMenu={productLayout.columnMenu}
                  selectedRowId={records.product}
                  onRowClick={(row) => openProduct(row.id)}
                  pager={<TablePager {...productPaging.pager} />}
                />
              )}
            </QueryGate>
            {canWrite ? null : <PermissionAlert action="write catalog" />}
          </section>
        </TabsContent>
        <TabsContent value="brands" motion="fade">
          <section
            ref={brandPagingArea}
            aria-label="Brands"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={brands.isPending || catalogLoading}
              error={brands.error ?? products.error ?? variants.error}
              onRetry={() => {
                void brands.refetch()
                void products.refetch()
                void variants.refetch()
              }}
              isRetrying={brands.isFetching || products.isFetching}
              errorTitle="Could not load brands"
              recovery="We couldn’t load brands and their products. Try again to continue."
            >
              {brandRows.length === 0 ? (
                registerEmpty(
                  "brands",
                  (brands.data ?? []).length,
                  { none: "No brands yet", noMatch: "No matching brands" },
                  "Try another brand name or status."
                )
              ) : (
                <RecordsTable
                  density="register"
                  columnFit
                  pinFirstColumn
                  caption="Brands"
                  rows={brandPaging.rows}
                  columns={pick(brandLayout.shownIds, brandCols)}
                  sort={brandLayout.sort}
                  columnMenu={brandLayout.columnMenu}
                  selectedRowId={brandSheetId}
                  onRowClick={(row) => openBrand(row.id)}
                  pager={<TablePager {...brandPaging.pager} />}
                />
              )}
            </QueryGate>
          </section>
        </TabsContent>
        <TabsContent value="categories" motion="fade">
          <section
            ref={categoryPagingArea}
            aria-label="Categories"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={categories.isPending || catalogLoading}
              error={categories.error ?? products.error ?? variants.error}
              onRetry={() => {
                void categories.refetch()
                void products.refetch()
                void variants.refetch()
              }}
              isRetrying={categories.isFetching || products.isFetching}
              errorTitle="Could not load categories"
              recovery="We couldn’t load categories. Try again to continue."
            >
              {categoryRows.length === 0 ? (
                registerEmpty(
                  "categories",
                  (categories.data ?? []).length,
                  {
                    none: "No categories yet",
                    noMatch: "No matching categories",
                  },
                  "Try another category name or status."
                )
              ) : (
                <RecordsTable
                  density="register"
                  columnFit
                  pinFirstColumn
                  caption="Categories"
                  rows={categoryPaging.rows}
                  selectedRowId={addedCategoryId}
                  columns={[
                    ...pick(categoryLayout.shownIds, categoryCols),
                    ...(canWrite
                      ? [
                          {
                            id: "rename",
                            header: "Actions",
                            kind: "actions" as const,
                            cell: (row: (typeof categoryRows)[number]) => (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label={`Rename ${row.category.name}`}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  setRenamingCategory(row.category)
                                }}
                              >
                                Rename
                              </Button>
                            ),
                          },
                        ]
                      : []),
                  ]}
                  sort={categoryLayout.sort}
                  columnMenu={categoryLayout.columnMenu}
                  onRowClick={(row) => showCategoryProducts(row.id)}
                  pager={<TablePager {...categoryPaging.pager} />}
                />
              )}
            </QueryGate>
          </section>
        </TabsContent>
        <TabsContent value="variants" motion="fade">
          <section
            ref={itemPagingArea}
            aria-label="Items"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={catalogLoading}
              error={variants.error ?? products.error}
              onRetry={() => {
                void variants.refetch()
                void products.refetch()
              }}
              isRetrying={variants.isFetching || products.isFetching}
              errorTitle="Could not load items"
              recovery="We couldn’t load items and their products. Try again to continue."
            >
              {itemRows.length === 0 ? (
                registerEmpty(
                  "variants",
                  variantList.length,
                  { none: "No items yet", noMatch: "No matching items" },
                  "Try another item name, product, brand, item code or tracking type."
                )
              ) : (
                <RecordsTable
                  density="register"
                  columnFit
                  pinFirstColumn
                  caption="Items"
                  rows={itemPaging.rows}
                  columns={pick(itemLayout.shownIds, itemCols)}
                  sort={itemLayout.sort}
                  columnMenu={itemLayout.columnMenu}
                  selectedRowId={itemSheetId}
                  onRowClick={(row) => openItem(row.id)}
                  pager={<TablePager {...itemPaging.pager} />}
                />
              )}
            </QueryGate>
          </section>
        </TabsContent>
        <TabsContent value="services" motion="fade">
          <section
            ref={servicePagingArea}
            aria-label="Services"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={services.isPending}
              error={services.error}
              onRetry={() => void services.refetch()}
              isRetrying={services.isFetching}
              errorTitle="Could not load services"
              recovery="We couldn’t load service fees. Try again to continue."
            >
              {serviceRows.length === 0 ? (
                registerEmpty(
                  "services",
                  (services.data ?? []).length,
                  { none: "No services yet", noMatch: "No matching services" },
                  "Try another service name or note."
                )
              ) : (
                <RecordsTable
                  density="register"
                  columnFit
                  pinFirstColumn
                  caption="Services"
                  rows={servicePaging.rows}
                  selectedRowId={records.service}
                  onRowClick={(row) => openService(row.id)}
                  columns={pick(serviceLayout.shownIds, serviceCols)}
                  sort={serviceLayout.sort}
                  columnMenu={serviceLayout.columnMenu}
                  pager={<TablePager {...servicePaging.pager} />}
                />
              )}
            </QueryGate>
          </section>
        </TabsContent>
      </Tabs>
      {pageLevel === "service" ? null : serviceSheet}
      {pageLevel === null ? (
        <>
          {brandSheet}
          {brandHost ? null : productSheet}
          {brandHost || productHost ? null : itemSheet}
        </>
      ) : null}
      <CatalogLabelPrint
        key={labelKey}
        initialVariantId={labelVariantId ?? undefined}
        open={labelPrintOpen}
        onOpenChange={setLabelPrintOpen}
        products={productList.filter(
          (product) => !labelProductId || product.id === labelProductId
        )}
        variants={variantList.filter(
          (variant) => !labelProductId || variant.product_id === labelProductId
        )}
      />
      {canWrite ? (
        <>
          <CatalogCategorySheet
            open={categorySheetOpen}
            onOpenChange={setCategorySheetOpen}
            onSaved={async (category) => {
              await queryClient.invalidateQueries({
                queryKey: keys.catalogCategories,
              })
              setAddedCategoryId(category.id)
              changeTab("categories")
            }}
          />
          {renamingCategory ? (
            <CatalogCategorySheet
              key={renamingCategory.id}
              open
              onOpenChange={(next) => {
                if (!next) setRenamingCategory(null)
              }}
              category={renamingCategory}
              onSaved={async () => {
                await Promise.all([
                  queryClient.invalidateQueries({
                    queryKey: keys.catalogCategories,
                  }),
                  queryClient.invalidateQueries({ queryKey: keys.products }),
                ])
              }}
            />
          ) : null}
          <CatalogBaseUnitsSheet
            open={baseUnitsSheetOpen}
            onOpenChange={setBaseUnitsSheetOpen}
            units={baseUnits.data ?? []}
            loading={baseUnits.isPending}
            products={productList}
            variants={variantList}
            profiles={unitProfiles.data ?? []}
            onChanged={async () => {
              await Promise.all([
                queryClient.invalidateQueries({
                  queryKey: keys.catalogBaseUnits,
                }),
                queryClient.invalidateQueries({ queryKey: keys.variants }),
                queryClient.invalidateQueries({
                  queryKey: keys.catalogUnitProfiles,
                }),
              ])
            }}
          />
          <CatalogImportSheet
            open={importSheetOpen}
            onOpenChange={setImportSheetOpen}
            onCommitted={async () => {
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: keys.products }),
                queryClient.invalidateQueries({ queryKey: keys.variants }),
              ])
            }}
          />
          <ModelFamilySheet
            open={modelFamilyOpen}
            onOpenChange={setModelFamilyOpen}
            canWrite={canWrite}
            onCommitted={async ({ brandId, productName }) => {
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: keys.products }),
                queryClient.invalidateQueries({ queryKey: keys.variants }),
              ])
              // Opens the saved model, where Add item is the next step.
              const saved = queryClient
                .getQueryData<Product[]>(keys.products)
                ?.find(
                  (product) =>
                    product.brand_id === brandId &&
                    product.name.toLocaleLowerCase() ===
                      productName.toLocaleLowerCase()
                )
              if (saved) openProduct(saved.id)
            }}
          />
          <CatalogPricingSheet
            key={pricingInitialVariantId ?? "generic"}
            open={pricingSheetOpen}
            onOpenChange={setPricingSheetOpen}
            initialVariantId={pricingInitialVariantId}
            variants={variantList}
            services={services.data ?? []}
          />
        </>
      ) : null}
    </div>
  )
}

function CategoriesAlert({
  failed,
  retrying,
  onRetry,
}: {
  failed: boolean
  retrying: boolean
  onRetry: () => void
}) {
  if (!failed) return null
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription layout="inline-action">
        <span>Categories could not be loaded.</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={retrying}
          onClick={onRetry}
        >
          Retry categories
        </Button>
      </AlertDescription>
    </Alert>
  )
}
