import { useEffect, useMemo, useRef, useState } from "react"
import {
  DollarCircleIcon,
  FileImportIcon,
  FolderAddIcon,
  PackageAddIcon,
  PrinterIcon,
  RulerIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { useCustomProperties } from "@/components/database/database-custom-properties"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { servedColumnsCache } from "@/components/database/database-served-columns"
import {
  databaseExportColumns,
  viewColumns,
  type DatabasePanelAction,
  type DatabaseView,
} from "@/components/database/database-model"
import type {
  DatabaseClientSource,
  DatabaseLegacyLink,
  DatabaseRecordSlot,
} from "@/components/database/use-database-register-page"
import { HeldByAddress } from "@/components/held-by-address"
import { PermissionAlert } from "@/components/query-state"
import { useSheetLayout } from "@/components/record-sheet-model"
import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  fetchBrands,
  fetchCatalogBaseUnits,
  fetchCatalogCategories,
  fetchOptionGroups,
  fetchProducts,
  fetchServices,
  fetchVariantUnitProfiles,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { isBooksRole } from "@/lib/roles"
import type { Brand, Product } from "@/lib/types"

import { type AddItemRequest } from "./add-item-model"
import { CatalogBaseUnitsSheet } from "./catalog-base-units-sheet"
import {
  CATALOG_BRAND_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_BRAND_VIEWS,
  catalogBrandColumns,
  catalogBrandFace,
  catalogBrandFilters,
  catalogBrandGroups,
  catalogBrandMatch,
  catalogBrandMuted,
  catalogBrandRowId,
  catalogBrandRowLabel,
  catalogBrandRows,
  catalogBrandSearchText,
  type CatalogBrandRow,
} from "./catalog-brand-database"
import { brandTemplate } from "./catalog-brand-model"
import {
  BRAND_LAYOUT_STORAGE_KEY,
  CatalogBrandSheet,
} from "./catalog-brand-sheet"
import {
  CATALOG_CATEGORY_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_CATEGORY_VIEWS,
  catalogCategoryColumns,
  catalogCategoryFace,
  catalogCategoryFilters,
  catalogCategoryGroups,
  catalogCategoryMatch,
  catalogCategoryMuted,
  catalogCategoryRowId,
  catalogCategoryRowLabel,
  catalogCategoryRows,
  catalogCategorySearchText,
  type CatalogCategoryRow,
} from "./catalog-category-database"
import { CatalogCategorySheet } from "./catalog-category-sheet"
import {
  CATALOG_OPTION_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_OPTION_VIEWS,
  catalogOptionColumns,
  catalogOptionFace,
  catalogOptionRowId,
  catalogOptionRowLabel,
  catalogOptionRows,
  catalogOptionSearchText,
  type CatalogOptionRow,
} from "./catalog-option-database"
import { CatalogOptionGroupSheet } from "./catalog-option-group-sheet"
import { customQueryKey } from "@/components/database/database-custom-query"
import { useShop } from "@/lib/business-type"
import {
  CATALOG_LEGACY_FILTER_KEYS,
  CATALOG_REGISTER_WORDS,
  CATALOG_SEARCH_WORDS,
  catalogEmptyWords,
  catalogLegacyFilters,
  catalogRegisterOf,
  catalogViewParam,
  type CatalogRegister,
} from "./catalog-database-search"
import { CatalogEditionSheet } from "./catalog-edition-sheet"
import { CatalogImportSheet } from "./catalog-import-sheet"
import {
  CATALOG_ITEM_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_ITEM_VIEWS,
  catalogItemColumns,
  catalogItemFace,
  catalogItemFilters,
  catalogItemGroups,
  catalogItemMatch,
  catalogItemMuted,
  catalogItemRowId,
  catalogItemRowLabel,
  catalogItemRows,
  catalogItemSearchText,
  type CatalogItemRow,
} from "./catalog-item-database"
import { CatalogLabelPrint } from "./catalog-label-print-lazy"
import { useCatalogEditing } from "./catalog-editing"
import { CatalogPricingSheet } from "./catalog-pricing-sheet"
import {
  CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_PRODUCT_VIEWS,
  catalogProductColumns,
  catalogProductFace,
  catalogProductFilters,
  catalogProductGroups,
  catalogProductMatch,
  catalogProductMuted,
  catalogProductRowId,
  catalogProductRowLabel,
  catalogProductRows,
  catalogProductSearchText,
  catalogProductTree,
  catalogRowProduct,
  type CatalogProductRow,
} from "./catalog-product-database"
import {
  CatalogProductSheet,
  PRODUCT_LAYOUT_STORAGE_KEY,
} from "./catalog-product-sheet"
import { catalogCollator, summarizeProducts } from "./catalog-register-model"
import type { CatalogFilters, CatalogRecords } from "./catalog-search"
import {
  CATALOG_SERVICE_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_SERVICE_VIEWS,
  catalogServiceColumns,
  catalogServiceFace,
  catalogServiceFilters,
  catalogServiceGroups,
  catalogServiceMatch,
  catalogServiceMuted,
  catalogServiceRowId,
  catalogServiceRowLabel,
  catalogServiceRows,
  catalogServiceSearchText,
  type CatalogServiceRow,
} from "./catalog-service-database"
import {
  CatalogServiceSheet,
  SERVICE_LAYOUT_STORAGE_KEY,
} from "./catalog-service-sheet"
import {
  CATALOG_TREE_LAYOUTS,
  CATALOG_TREE_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_TREE_VIEWS,
  catalogTree,
  catalogTreeColumns,
  catalogTreeCustomColumns,
  catalogTreeFace,
  catalogTreeKey,
  catalogTreeMuted,
  CATALOG_TREE_FILTERS,
  catalogTreeQueryOf,
  catalogTreeRecordOf,
  catalogTreeRowId,
  catalogTreeRowLabel,
  catalogTreeScope,
  catalogTreeViewColumns,
  fetchCatalogTreePage,
  type CatalogTreeAdds,
  type CatalogTreeQuery,
  type CatalogTreeRow,
} from "./catalog-tree-database"
import { CATALOG_VIEWS, type CatalogPeekNav } from "./catalog-views"
import {
  CatalogItemSheet,
  ITEM_LAYOUT_STORAGE_KEY,
} from "./catalog-variant-details"
import { ModelFamilySheet } from "./model-family-sheet"

/**
 * The search a catalog register page reads and writes. `open` is the row
 * the register opened, in that register's row ids (`product:<id>` and
 * `item:<id>` on Products); the page turns it into the brand, product,
 * item or service records the catalog keeps in the URL.
 */
type CatalogPageSearch = CatalogFilters & {
  open?: string
  create?: boolean
}

/**
 * The address values that take each record sheet away, with its half-typed
 * form: its own record and the ones it opened over. New item (`create`)
 * starts the add form again.
 */
const BRAND_HELD_BY = ["brand"] as const
const PRODUCT_HELD_BY = ["brand", "product"] as const
const ITEM_HELD_BY = ["brand", "product", "item", "create"] as const
const SERVICE_HELD_BY = ["service"] as const

/** The register's records never use the shared Drawer or Full page choice. */
const CATALOG_OPEN_LAYOUT_KEY = "kawave.catalog.open.layout.v1"

const REGISTERS: readonly CatalogRegister[] = [
  "catalog",
  "products",
  "items",
  "brands",
  "categories",
  "options",
  "services",
]

function registerIcon(register: CatalogRegister) {
  const tab = register === "items" ? "variants" : register
  return (
    CATALOG_VIEWS.find((view) => view.value === tab)?.icon ??
    CATALOG_VIEWS[0].icon
  )
}

/** A Products row id back to the record it opens. */
function productRowRecord(rowId: string): Partial<CatalogRecords> {
  return rowId.startsWith("item:")
    ? { item: rowId.slice("item:".length) }
    : { product: rowId.replace(/^product:/, "") }
}

/**
 * Refreshes the Catalog tree when queries under `watched` are refreshed:
 * an item save refreshes the items list (`keys.variants`) and a brand save
 * the brands list, while the tree's own pages sit under `keys.products`.
 * A tiny query under `watched` changes its value on each refresh.
 */
function useTreeRefreshOn(watched: QueryKey, active: boolean) {
  const queryClient = useQueryClient()
  const watch = useQuery({
    queryKey: [...watched, "catalog-tree-watch"],
    queryFn: () => Date.now(),
    enabled: active,
    staleTime: Infinity,
  })
  const seen = useRef<number | undefined>(undefined)
  useEffect(() => {
    const stamp = watch.data
    if (stamp === undefined) return
    const before = seen.current
    seen.current = stamp
    if (before !== undefined && before !== stamp)
      void queryClient.invalidateQueries({ queryKey: catalogTreeKey() })
  }, [queryClient, watch.data])
}

/**
 * Old links kept `brands`, `category` and `status` in the URL; they become
 * the open view's filters once, then leave the URL.
 */
const CATALOG_LEGACY: readonly DatabaseLegacyLink<CatalogPageSearch>[] = [
  {
    when: (search) =>
      CATALOG_LEGACY_FILTER_KEYS.some((key) => search[key] !== undefined),
    filters: (search) => catalogLegacyFilters(search)?.filters ?? {},
    drop: { brands: undefined, category: undefined, status: undefined },
  },
]

function catalogStatus(
  queries: readonly {
    isPending: boolean
    isError: boolean
    error: unknown
    isFetching: boolean
    refetch: () => unknown
  }[]
): DatabaseClientSource<unknown>["status"] {
  return {
    isPending: queries.some((query) => query.isPending),
    isError: queries.some((query) => query.isError),
    error: queries.find((query) => query.error)?.error ?? null,
    isFetching: queries.some((query) => query.isFetching),
    refetch: () => {
      for (const query of queries) void query.refetch()
    },
  }
}

/** What a register tells its open record: the row and its neighbours. */
type RegisterSlot = Pick<DatabaseRecordSlot<never>, "id" | "ids" | "onSwitch">

/**
 * `/catalog`: the Catalog tree, products, items, brands, categories and
 * services, each a shared database register (`DatabaseRegisterPage`;
 * definitions in `catalog-*-database.tsx`). `view=` picks the register;
 * More → Show switches it. The Catalog tree (no `view`) loads brands by
 * page and unfolds brand → model → edition → item on demand; Products
 * unfold to their items. The catalog's own record
 * sheets stay: brand → product → item drawers nest, and the deepest record
 * set to Full page fills the page in place of the register.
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
  /** The register, search and older filters, from the URL. */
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
  const register = catalogRegisterOf(filters)
  // A restaurant's Catalog opens on its menu sections (owner decision D5),
  // once per visit: Show → Catalog still reaches the tree afterwards.
  const shop = useShop()
  const { menuCatalog } = shop.type
  const openedOnMenu = useRef(false)
  useEffect(() => {
    if (!menuCatalog || openedOnMenu.current) return
    openedOnMenu.current = true
    // One-time default on first visit; the filters may be owned by the parent,
    // so this cannot be an initial state.
    // oxlint-disable-next-line react/set-state-in-effect
    if (filters.view === undefined) changeFilters({ view: "categories" })
    // changeFilters is a fresh function each render; this runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuCatalog, filters.view])

  const [addRequest, setAddRequest] = useState<AddItemRequest>({ key: 0 })
  const [addingItem, setAddingItem] = useState(false)
  const [addedItemId, setAddedItemId] = useState<string | undefined>()
  const [addingBrand, setAddingBrand] = useState(false)
  const [addedBrandId, setAddedBrandId] = useState<string | undefined>()
  // An item or brand a link opened in place of the add form ends it, so
  // leaving that record does not bring the form back.
  const [seenItem, setSeenItem] = useState(records.item)
  if (records.item !== seenItem) {
    setSeenItem(records.item)
    if (records.item) setAddingItem(false)
  }
  const [seenBrand, setSeenBrand] = useState(records.brand)
  if (records.brand !== seenBrand) {
    setSeenBrand(records.brand)
    if (records.brand) setAddingBrand(false)
  }
  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  // A saved category has no record; its row stays marked instead.
  const [addedCategoryId, setAddedCategoryId] = useState<string | undefined>()
  // The option-group form (owner decision D3): a group's id, or null for a
  // new one; `key` starts each opening from that group.
  const [optionSheet, setOptionSheet] = useState<{
    id: string | null
    key: number
  } | null>(null)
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
  const [editionModel, setEditionModel] = useState<{
    id: string
    name: string
  } | null>(null)
  // The whole product, item, brand and category lists load for the flat
  // registers and for the record sheets and tools that read them; the
  // Catalog tree loads by page and by branch instead.
  const needsFullCatalog =
    register !== "catalog" ||
    Boolean(records.brand || records.product || records.item) ||
    addingItem ||
    addingBrand ||
    labelPrintOpen ||
    pricingSheetOpen ||
    baseUnitsSheetOpen ||
    importSheetOpen ||
    modelFamilyOpen
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: needsFullCatalog,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: needsFullCatalog,
  })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: needsFullCatalog,
  })
  const brands = useQuery({
    queryKey: keys.brands,
    queryFn: fetchBrands,
    enabled: needsFullCatalog,
  })
  const optionGroups = useQuery({
    queryKey: keys.optionGroups,
    queryFn: fetchOptionGroups,
    enabled: register === "options",
  })
  useTreeRefreshOn(keys.variants, register === "catalog")
  useTreeRefreshOn(keys.brands, register === "catalog")
  // Services, units and pack profiles load only where they are shown: the
  // Services register, Manage pricing and Manage units. Once loaded they
  // stay cached for the next visit.
  const services = useQuery({
    queryKey: keys.services,
    queryFn: fetchServices,
    enabled:
      register === "services" || pricingSheetOpen || Boolean(records.service),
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

  // The section menu's New (`create=true`) opens Add item, then leaves the URL.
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

  const productList = useMemo(() => products.data ?? [], [products.data])
  const variantList = useMemo(() => variants.data ?? [], [variants.data])
  const brandList = useMemo(() => brands.data ?? [], [brands.data])
  const categoryList = useMemo(() => categories.data ?? [], [categories.data])
  // In-place saves from the registers' cells (`catalog-editing.ts`).
  // Selling prices follow `catalog_write`, as Manage pricing does; the
  // reference cost is the owner's.
  const editing = useCatalogEditing({
    canWrite,
    canSetCost: user?.role === "owner",
    canPrice: canWrite,
    brands: brands.data,
    categories: categories.data,
  })
  const productSummaries = useMemo(
    () => summarizeProducts(productList, variantList),
    [productList, variantList]
  )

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
  function openService(serviceId: string) {
    openRecords({ service: serviceId }, serviceSheetLayout.fullPage)
  }
  function closeService() {
    changeRecords({ service: undefined })
  }
  /** A category row shows Products filtered to it, as before. */
  function showCategoryProducts(categoryId: string) {
    changeFilters({ view: "products", category: categoryId })
  }

  function openOptionGroup(id: string | null) {
    setOptionSheet((current) => ({ id, key: (current?.key ?? 0) + 1 }))
  }

  /** The register opened a row (`open` in its own row ids). */
  function openRow(rowId: string) {
    switch (register) {
      case "catalog": {
        const record = catalogTreeRecordOf(rowId)
        if (!record) return
        if ("brand" in record) return openBrand(record.brand)
        if ("product" in record) return openProduct(record.product)
        return openItem(record.item)
      }
      case "products": {
        const record = productRowRecord(rowId)
        if (record.item) openItem(record.item)
        else if (record.product) openProduct(record.product)
        return
      }
      case "items":
        return openItem(rowId)
      case "brands":
        return openBrand(rowId)
      case "services":
        return openService(rowId)
      case "categories":
        return showCategoryProducts(rowId)
      case "options":
        if (canWrite) openOptionGroup(rowId)
        return
    }
  }

  const itemSheetId = records.item ?? addedItemId
  const brandSheetId = records.brand ?? addedBrandId
  // The row the open record marks, in the register's row ids.
  const openId: string | undefined = (() => {
    switch (register) {
      case "catalog":
        return records.item
          ? `item:${records.item}`
          : records.product
            ? `model:${records.product}`
            : brandSheetId
              ? `brand:${brandSheetId}`
              : undefined
      case "products":
        return records.item
          ? `item:${records.item}`
          : records.product
            ? `product:${records.product}`
            : undefined
      case "items":
        return itemSheetId
      case "brands":
        return brandSheetId
      case "services":
        return records.service
      case "categories":
        return addedCategoryId
      case "options":
        return optionSheet?.id ?? undefined
    }
  })()

  const pageSearch: CatalogPageSearch = {
    view: filters.view,
    q: filters.q,
    brands: filters.brands,
    category: filters.category,
    status: filters.status,
    savedView: filters.savedView,
    open: openId,
    // `create` is handled above: Add item is the catalog's own flow.
    create: undefined,
  }
  function changePageSearch(patch: Partial<CatalogPageSearch>) {
    const { open, create: _create, ...rest } = patch
    if (Object.keys(rest).length) changeFilters(rest)
    if ("open" in patch && open) openRow(open)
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
  function showRegister(next: CatalogRegister) {
    changeFilters({ view: catalogViewParam(next) })
  }

  const moreActions: WorkspaceToolbarMoreAction[] = [
    {
      label: "Show",
      icon: ViewIcon,
      // Options are a restaurant's (owner decision D3).
      submenu: REGISTERS.filter(
        (choice) => choice !== "options" || menuCatalog
      ).map((choice) => ({
        label: CATALOG_REGISTER_WORDS[choice].title,
        disabled: choice === register,
        onSelect: () => showRegister(choice),
      })),
    },
    {
      label: "Print labels",
      icon: PrinterIcon,
      onSelect: () => openLabels({}),
    },
    ...(canWrite
      ? [
          {
            label: "Manage units",
            icon: RulerIcon,
            onSelect: () => setBaseUnitsSheetOpen(true),
          },
          {
            label: "Manage pricing",
            icon: DollarCircleIcon,
            onSelect: () => openPricing(null),
          },
          {
            label: "Import products",
            icon: FileImportIcon,
            onSelect: () => setImportSheetOpen(true),
          },
          {
            label: "Add several items",
            icon: PackageAddIcon,
            onSelect: () => setModelFamilyOpen(true),
          },
          {
            label: "Add category",
            icon: FolderAddIcon,
            onSelect: () => setCategorySheetOpen(true),
          },
        ]
      : []),
  ]

  // Rows, filters, boards and columns for each register.
  const catalogLoaded = Boolean(products.data && variants.data)
  const productRows = useMemo(
    () => catalogProductRows(productList, variantList),
    [productList, variantList]
  )
  const itemRows = useMemo(
    () => catalogItemRows(productList, variantList),
    [productList, variantList]
  )
  const brandRows = useMemo(
    () => catalogBrandRows(brandList, productList, variantList),
    [brandList, productList, variantList]
  )
  const categoryRows = useMemo(
    () =>
      catalogCategoryRows(categoryList, productList, variantList, menuCatalog),
    [categoryList, productList, variantList, menuCatalog]
  )
  const optionRows = useMemo(
    () =>
      optionGroups.data
        ? catalogOptionRows(optionGroups.data.groups, productList)
        : undefined,
    [optionGroups.data, productList]
  )
  const optionColumns = useMemo(() => catalogOptionColumns(), [])
  const productFilters = useMemo(
    () => catalogProductFilters(brandList, productList, categoryList),
    [brandList, productList, categoryList]
  )
  const productGroups = useMemo(
    () => catalogProductGroups(brandList, productList, categoryList, editing),
    [brandList, productList, categoryList, editing]
  )
  const itemFilters = useMemo(
    () => catalogItemFilters(brandList, productList, categoryList),
    [brandList, productList, categoryList]
  )
  const itemGroups = useMemo(
    () => catalogItemGroups(brandList, productList, categoryList),
    [brandList, productList, categoryList]
  )
  const devicesOn = shop.features.device_identity
  // Every role that sells may read the reference cost (owner decision,
  // 12 Nov 2026).
  const builtInProductColumns = useMemo(
    () => catalogProductColumns({ cost: true }, editing),
    [editing]
  )
  const builtInItemColumns = useMemo(
    () => catalogItemColumns({ cost: true, devices: devicesOn }, editing),
    [editing, devicesOn]
  )
  // The shop's own properties follow the built-in columns. These registers
  // load whole, so the engine filters and sorts their columns in the
  // browser; a Products item row has no product properties of its own.
  const customProducts = useCustomProperties({
    kind: "catalog_product",
    columns: builtInProductColumns,
    rowId: (row: CatalogProductRow) =>
      row.kind === "product" ? row.summary.id : "",
    canWrite,
    editable: (row) => row.kind === "product",
  })
  const productColumns = customProducts.columns
  const customItems = useCustomProperties({
    kind: "catalog_item",
    columns: builtInItemColumns,
    rowId: catalogItemRowId,
    canWrite,
  })
  const itemColumns = customItems.columns
  const builtInBrandColumns = useMemo(
    () => catalogBrandColumns(editing),
    [editing]
  )
  const customBrands = useCustomProperties({
    kind: "catalog_brand",
    columns: builtInBrandColumns,
    rowId: catalogBrandRowId,
    canWrite,
  })
  const brandColumns = customBrands.columns
  const builtInCategoryColumns = useMemo(
    () =>
      catalogCategoryColumns(
        editing,
        menuCatalog ? { categories: categoryList } : undefined
      ),
    [editing, menuCatalog, categoryList]
  )
  const customCategories = useCustomProperties({
    kind: "catalog_category",
    columns: builtInCategoryColumns,
    rowId: catalogCategoryRowId,
    canWrite,
  })
  const categoryColumns = customCategories.columns
  const builtInServiceColumns = useMemo(
    () => catalogServiceColumns(editing),
    [editing]
  )
  const customServices = useCustomProperties({
    kind: "catalog_service",
    columns: builtInServiceColumns,
    rowId: catalogServiceRowId,
    canWrite,
  })
  const serviceColumns = customServices.columns
  const serviceRows = useMemo(
    () => (services.data ? catalogServiceRows(services.data) : undefined),
    [services.data]
  )
  // What each register's search reads, with the shop's own properties.
  const productSearchText = useMemo(
    () => catalogProductSearchText(productColumns),
    [productColumns]
  )
  const itemSearchText = useMemo(
    () => catalogItemSearchText(itemColumns),
    [itemColumns]
  )
  const brandSearchText = useMemo(
    () => catalogBrandSearchText(brandColumns),
    [brandColumns]
  )
  const categorySearchText = useMemo(
    () => catalogCategorySearchText(categoryColumns),
    [categoryColumns]
  )
  const serviceSearchText = useMemo(
    () => catalogServiceSearchText(serviceColumns),
    [serviceColumns]
  )
  const productTree = useMemo(
    () =>
      catalogProductTree(
        canWrite
          ? {
              onNew: (parent) =>
                requestAdd({ productId: catalogRowProduct(parent).id }),
            }
          : {}
      ),
    // requestAdd only sets state and writes the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canWrite]
  )
  const builtInTreeColumns = useMemo(
    () => catalogTreeColumns({ cost: true }, editing),
    [editing]
  )
  // The tree shows the shop's brand properties on brand rows and its model
  // properties on model rows. Both registers are server-paged, so their
  // rules and first sort key go to the server (`cp_filter`, `cp_sort`).
  const brandTree = useCustomProperties({
    kind: "catalog_brand",
    columns: builtInTreeColumns,
    rowId: (row: CatalogTreeRow) => (row.kind === "brand" ? row.brand.id : ""),
    canWrite,
    editable: (row) => row.kind === "brand",
    addLabel: "New brand property",
  })
  const modelTree = useCustomProperties({
    kind: "catalog_product",
    columns: brandTree.columns,
    rowId: (row: CatalogTreeRow) => (row.kind === "model" ? row.model.id : ""),
    canWrite,
    editable: (row) => row.kind === "model",
    addLabel: "New model property",
  })
  const treeColumns = modelTree.columns
  const treeAddProperty = useMemo(
    () =>
      [brandTree.addNew, modelTree.addNew].filter(
        (action): action is DatabasePanelAction => action !== undefined
      ),
    [brandTree.addNew, modelTree.addNew]
  )
  const treeCustom = useMemo(
    () => catalogTreeCustomColumns(brandTree.columns, modelTree.columns),
    [brandTree.columns, modelTree.columns]
  )
  // Each view's tree columns, with `serverFilter` on the properties the
  // server applies; kept per set of served columns so they stay stable.
  const treeViewColumns = useMemo(
    () =>
      servedColumnsCache((view: DatabaseView) =>
        catalogTreeViewColumns(treeColumns, view, treeCustom)
      ),
    [treeColumns, treeCustom]
  )
  const treeAdds: CatalogTreeAdds = {
    newModel: (brand) =>
      requestAdd({
        brand: brand
          ? brandTemplate(brand)
          : {
              ...brandTemplate({
                id: "",
                name: "",
                has_logo: false,
                is_active: true,
              }),
              brand_id: null,
              brand_name: null,
            },
      }),
    newEdition: (model) => {
      closeAllRecords()
      setEditionModel({ id: model.id, name: model.name })
    },
    newItem: ({ model, trim, kind }) =>
      requestAdd({ productId: model.id, trimId: trim?.id, kind }),
  }

  const words = CATALOG_REGISTER_WORDS[register]
  const shared = {
    url: {
      search: pageSearch,
      onChange: changePageSearch,
      // Seven registers share this route; `view` chooses one.
      pin: { view: catalogViewParam(register) },
    },
    legacy: CATALOG_LEGACY,
    moreActions,
  }
  const base = {
    title: words.title,
    icon: registerIcon(register),
    moreLabel: "More catalog actions",
    noun: words.noun,
    label: () => words.title,
    search: CATALOG_SEARCH_WORDS,
    empty: {
      icon: registerIcon(register),
      words: (state: { searched: boolean; view: DatabaseView }) =>
        catalogEmptyWords(register, state),
    },
    loadError: words.loadError,
  }
  /**
   * The register's records: the catalog's own side peeks open them, with
   * the register's rows for previous and next.
   */
  function recordOf<R>(rowId: (row: R) => string) {
    return {
      key: "open" as const,
      layoutStorageKey: CATALOG_OPEN_LAYOUT_KEY,
      fullPage: { open: (row: R) => openRow(rowId(row)) },
      render: (slot: RegisterSlot) => recordDrawers(slot),
    }
  }
  function newRecordOf(start: () => void) {
    return {
      allowed: canWrite,
      label: words.newLabel ?? "Add item",
      start,
      inLanes: false,
      saved: "Saved.",
    }
  }
  const addItem = () => requestAdd({})

  const catalogQueries = [products, variants]
  const registerPage = (() => {
    switch (register) {
      case "catalog":
        return (
          <DatabaseRegisterPage<
            CatalogTreeRow,
            CatalogTreeQuery,
            CatalogPageSearch
          >
            key="catalog"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_TREE_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_TREE_VIEWS,
              },
              layouts: CATALOG_TREE_LAYOUTS,
              columns: treeColumns,
              filters: CATALOG_TREE_FILTERS,
              byView: (view) => ({ columns: treeViewColumns(view) }),
              // New property for each level of the tree: brands, then models.
              addProperty: treeAddProperty,
              tree: ({ search, view }) =>
                catalogTree({
                  search,
                  adds: canWrite ? treeAdds : undefined,
                  queryClient,
                  models: catalogTreeScope(
                    view,
                    treeViewColumns(view),
                    treeCustom
                  ),
                }),
              rowId: catalogTreeRowId,
              rowLabel: catalogTreeRowLabel,
              face: catalogTreeFace,
              rowMuted: catalogTreeMuted,
              source: {
                kind: "paged",
                queryOf: (view, search) =>
                  catalogTreeQueryOf(
                    view,
                    search,
                    treeViewColumns(view),
                    treeCustom
                  ),
                queryKey: (query, limit) =>
                  catalogTreeKey(
                    "brands",
                    query.search,
                    customQueryKey(query.filters ?? [], query.sort),
                    query.order,
                    query.status,
                    limit
                  ),
                fetchPage: fetchCatalogTreePage,
              },
            }}
            record={recordOf(catalogTreeRowId)}
            newRecord={newRecordOf(() => {
              closeAllRecords()
              setAddingBrand(true)
            })}
          />
        )
      case "products":
        return (
          <DatabaseRegisterPage<CatalogProductRow, unknown, CatalogPageSearch>
            key="products"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_PRODUCT_VIEWS,
                firstGroup: "brand",
              },
              columns: productColumns,
              addProperty: customProducts.addNew,
              filters: productFilters,
              groups: productGroups,
              tree: productTree,
              rowId: catalogProductRowId,
              rowLabel: catalogProductRowLabel,
              face: catalogProductFace,
              rowMuted: catalogProductMuted,
              source: {
                kind: "client",
                rows: catalogLoaded ? productRows : undefined,
                status: catalogStatus(catalogQueries),
                match: catalogProductMatch,
                searchText: productSearchText,
              },
            }}
            record={recordOf(catalogProductRowId)}
            newRecord={newRecordOf(addItem)}
          />
        )
      case "items":
        return (
          <DatabaseRegisterPage<CatalogItemRow, unknown, CatalogPageSearch>
            key="items"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_ITEM_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_ITEM_VIEWS,
                firstGroup: "brand",
              },
              columns: itemColumns,
              addProperty: customItems.addNew,
              filters: itemFilters,
              groups: itemGroups,
              rowId: catalogItemRowId,
              rowLabel: catalogItemRowLabel,
              face: catalogItemFace,
              rowMuted: catalogItemMuted,
              source: {
                kind: "client",
                rows: catalogLoaded ? itemRows : undefined,
                status: catalogStatus(catalogQueries),
                match: catalogItemMatch,
                searchText: itemSearchText,
              },
            }}
            record={recordOf(catalogItemRowId)}
            newRecord={newRecordOf(addItem)}
          />
        )
      case "brands":
        return (
          <DatabaseRegisterPage<CatalogBrandRow, unknown, CatalogPageSearch>
            key="brands"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_BRAND_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_BRAND_VIEWS,
                firstGroup: "status",
              },
              columns: brandColumns,
              addProperty: customBrands.addNew,
              filters: catalogBrandFilters(),
              groups: catalogBrandGroups(),
              rowId: catalogBrandRowId,
              rowLabel: catalogBrandRowLabel,
              face: catalogBrandFace,
              rowMuted: catalogBrandMuted,
              source: {
                kind: "client",
                rows: catalogLoaded && brands.data ? brandRows : undefined,
                status: catalogStatus([brands, ...catalogQueries]),
                match: catalogBrandMatch,
                searchText: brandSearchText,
              },
            }}
            record={recordOf(catalogBrandRowId)}
            newRecord={newRecordOf(() => {
              closeAllRecords()
              setAddingBrand(true)
            })}
          />
        )
      case "categories":
        return (
          <DatabaseRegisterPage<CatalogCategoryRow, unknown, CatalogPageSearch>
            key="categories"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_CATEGORY_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_CATEGORY_VIEWS,
                firstGroup: "status",
              },
              columns: categoryColumns,
              addProperty: customCategories.addNew,
              exportColumns: (view) =>
                databaseExportColumns(viewColumns(categoryColumns, view)),
              filters: catalogCategoryFilters(),
              groups: catalogCategoryGroups(),
              rowId: catalogCategoryRowId,
              rowLabel: catalogCategoryRowLabel,
              face: catalogCategoryFace,
              rowMuted: catalogCategoryMuted,
              source: {
                kind: "client",
                rows:
                  catalogLoaded && categories.data ? categoryRows : undefined,
                status: catalogStatus([categories, ...catalogQueries]),
                match: catalogCategoryMatch,
                searchText: categorySearchText,
              },
            }}
            record={recordOf(catalogCategoryRowId)}
            newRecord={newRecordOf(() => setCategorySheetOpen(true))}
          />
        )
      case "options":
        return (
          <DatabaseRegisterPage<CatalogOptionRow, unknown, CatalogPageSearch>
            key="options"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_OPTION_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_OPTION_VIEWS,
              },
              columns: optionColumns,
              exportColumns: (view) =>
                databaseExportColumns(viewColumns(optionColumns, view)),
              rowId: catalogOptionRowId,
              rowLabel: catalogOptionRowLabel,
              face: catalogOptionFace,
              source: {
                kind: "client",
                rows: products.data ? optionRows : undefined,
                status: catalogStatus([optionGroups, products]),
                match: () => true,
                searchText: catalogOptionSearchText,
              },
            }}
            record={recordOf(catalogOptionRowId)}
            newRecord={newRecordOf(() => openOptionGroup(null))}
          />
        )
      case "services":
        return (
          <DatabaseRegisterPage<CatalogServiceRow, unknown, CatalogPageSearch>
            key="services"
            {...shared}
            definition={{
              ...base,
              views: {
                storageKey: CATALOG_SERVICE_VIEWS_STORAGE_KEY,
                defaults: DEFAULT_CATALOG_SERVICE_VIEWS,
                firstGroup: "status",
              },
              columns: serviceColumns,
              addProperty: customServices.addNew,
              filters: catalogServiceFilters(),
              groups: catalogServiceGroups(),
              rowId: catalogServiceRowId,
              rowLabel: catalogServiceRowLabel,
              face: catalogServiceFace,
              rowMuted: catalogServiceMuted,
              source: {
                kind: "client",
                rows: serviceRows,
                status: catalogStatus([services]),
                match: catalogServiceMatch,
                searchText: serviceSearchText,
              },
            }}
            record={recordOf(catalogServiceRowId)}
            // Add item can save a service fee too (`onServiceAdded`).
            newRecord={newRecordOf(addItem)}
          />
        )
    }
  })()

  const catalogLoading = products.isPending || variants.isPending
  const brandHost = Boolean(brandSheetId)
  const productHost = Boolean(records.product)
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

  function closeItem() {
    setAddingItem(false)
    setAddedItemId(undefined)
    changeRecords({ item: undefined })
  }
  function closeProduct() {
    changeRecords({ product: undefined, item: undefined })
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

  // Previous and next: a record opened from another's table steps through
  // that table's rows; one opened from the register steps through the
  // register's (`registerNav`).
  const hostProduct = records.product
    ? productSummaries.find((entry) => entry.id === records.product)
    : undefined
  const itemNav = (registerNav?: CatalogPeekNav): CatalogPeekNav | undefined =>
    hostProduct && itemSheetId
      ? {
          ids: hostProduct.items.map((item) => item.id),
          currentId: itemSheetId,
          onSwitch: (id) => changeRecords({ item: id }),
        }
      : productHost || brandHost
        ? undefined
        : registerNav
  const productNav = (
    registerNav?: CatalogPeekNav
  ): CatalogPeekNav | undefined =>
    brandSheetId && records.product
      ? {
          ids: productSummaries
            .filter((entry) => entry.product.brand_id === brandSheetId)
            .sort((left, right) =>
              catalogCollator.compare(left.product.name, right.product.name)
            )
            .map((entry) => entry.id),
          currentId: records.product,
          onSwitch: (id) => changeRecords({ product: id, item: undefined }),
        }
      : itemSheetId
        ? undefined
        : registerNav

  const itemSheetOf = (registerNav?: CatalogPeekNav) => (
    <HeldByAddress keys={ITEM_HELD_BY}>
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
        canSetCost={user?.role === "owner"}
        canReceiveStock={canReceiveStock}
        onManagePricing={(variantId) => openPricing(variantId)}
        onAddVariant={(productId) => requestAdd({ productId })}
        onPrintLabels={(productId, variantId) =>
          openLabels({ productId, variantId })
        }
        sheetLayout={itemSheetLayout}
        presentation={pageLevel === "item" ? "page" : "drawer"}
        onBack={() => pageBack(closeItem)}
        nav={itemNav(registerNav)}
      />
    </HeldByAddress>
  )
  const productSheetOf = (registerNav?: CatalogPeekNav) => (
    <HeldByAddress keys={PRODUCT_HELD_BY}>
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
        nav={productNav(registerNav)}
        covered={Boolean(itemSheetId)}
        nested={
          productHost && pageLevel !== "item" ? itemSheetOf(registerNav) : null
        }
      />
    </HeldByAddress>
  )
  const brandSheetOf = (registerNav?: CatalogPeekNav) => (
    <HeldByAddress keys={BRAND_HELD_BY}>
      <CatalogBrandSheet
        brandId={brandSheetId}
        brands={brandList}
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
        nav={productHost || itemSheetId ? undefined : registerNav}
        covered={productHost || Boolean(itemSheetId)}
        nested={
          brandHost && pageLevel !== "product" && pageLevel !== "item" ? (
            <>
              {productSheetOf(registerNav)}
              {productHost ? null : itemSheetOf(registerNav)}
            </>
          ) : null
        }
      />
    </HeldByAddress>
  )
  /**
   * The open brand, product and item as side peeks beside the register,
   * each over the one it was opened from.
   */
  function recordDrawers(slot: RegisterSlot) {
    if (pageLevel !== null) return null
    const registerNav: CatalogPeekNav | undefined =
      slot.id === undefined
        ? undefined
        : { ids: slot.ids, currentId: slot.id, onSwitch: slot.onSwitch }
    // The Services register's rows are its service's previous and next.
    const ofServices = register === "services"
    const others = ofServices ? undefined : registerNav
    return (
      <>
        {brandSheetOf(others)}
        {brandHost ? null : productSheetOf(others)}
        {brandHost || productHost ? null : itemSheetOf(others)}
        {ofServices ? serviceSheetOf(registerNav) : null}
      </>
    )
  }
  const serviceSheetOf = (registerNav?: CatalogPeekNav) => (
    <HeldByAddress keys={SERVICE_HELD_BY}>
      <CatalogServiceSheet
        nav={registerNav}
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
    </HeldByAddress>
  )

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {pageLevel === "item"
        ? itemSheetOf()
        : pageLevel === "product"
          ? productSheetOf()
          : pageLevel === "brand"
            ? brandSheetOf()
            : pageLevel === "service"
              ? serviceSheetOf()
              : null}
      <div hidden={pageLevel !== null} className="flex min-w-0 flex-col gap-4">
        {registerPage}
        {register === "products" || register === "items" ? (
          <CategoriesAlert
            failed={Boolean(categories.error)}
            retrying={categories.isFetching}
            onRetry={() => void categories.refetch()}
          />
        ) : null}
        {canWrite ? null : <PermissionAlert action="write catalog" />}
      </div>
      {pageLevel === "service" || register === "services"
        ? null
        : serviceSheetOf()}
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
              showRegister("categories")
            }}
          />
          {optionSheet ? (
            <CatalogOptionGroupSheet
              key={optionSheet.key}
              open
              onOpenChange={(next) => {
                if (!next) setOptionSheet(null)
              }}
              group={
                optionSheet.id
                  ? optionGroups.data?.groups.find(
                      (group) => group.id === optionSheet.id
                    )
                  : undefined
              }
              products={productList}
              variants={variantList}
              onSaved={async () => {
                await queryClient.invalidateQueries({
                  queryKey: keys.optionGroups,
                })
              }}
              onDeleted={async () => {
                await queryClient.invalidateQueries({
                  queryKey: keys.optionGroups,
                })
              }}
            />
          ) : null}
          <CatalogEditionSheet
            key={editionModel?.id ?? "none"}
            open={editionModel !== null}
            onOpenChange={(next) => {
              if (!next) setEditionModel(null)
            }}
            model={editionModel}
            onSaved={async (trim) => {
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: keys.products }),
                queryClient.invalidateQueries({ queryKey: keys.sellVariants }),
                queryClient.invalidateQueries({
                  queryKey: businessQueryKey([
                    "catalog",
                    "trims",
                    trim.product_id,
                  ]),
                }),
              ])
            }}
          />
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
                queryClient.invalidateQueries({ queryKey: keys.sellVariants }),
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
                queryClient.invalidateQueries({ queryKey: keys.sellVariants }),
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
                queryClient.invalidateQueries({ queryKey: keys.sellVariants }),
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
