import { useBusinessAction } from "@/lib/use-business-action"
import { businessQueryKey } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField } from "@/components/search-field"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { StepFlow, StepPanel } from "@/components/step-flow"
import {
  Add01Icon,
  ArrowDown01Icon,
  CircleQuestionMarkIcon,
  Edit02Icon,
  MoreVerticalIcon,
  Package01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useForm } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import {
  errorMessage,
  requiredTrimmed,
  toFieldErrors,
} from "@/components/form-utils"
import { PermissionAlert, QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { StatusBadge } from "@/components/staff-status"
import { staffLabel } from "@/lib/staff-labels"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  createProduct,
  createCatalogCategory,
  createService,
  createVariant,
  fetchCatalogCategories,
  fetchCatalogBaseUnits,
  fetchBrands,
  fetchProductTrims,
  fetchVariantUnitProfiles,
  fetchProducts,
  fetchServices,
  fetchVariants,
  brandLogoUrl,
  updateProduct,
  updateVariant,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { CatalogAttribute, Product, Service, Variant } from "@/lib/types"
import { cn } from "@/lib/utils"

import { CatalogImportSheet } from "./catalog-import-sheet"
import { ModelFamilySheet } from "./model-family-sheet"
import { CatalogBaseUnitsSheet } from "./catalog-base-units-sheet"
import { CatalogLabelPrint } from "./catalog-label-print"
import { CatalogPricingSheet } from "./catalog-pricing-sheet"
import { ProductEditSheet } from "./product-edit-sheet"
import { CatalogIconAction, CatalogRowMenu } from "./catalog-actions"
import { copyCatalogText, variantWrite } from "./catalog-utils"
import { CatalogVariantDetails } from "./catalog-variant-details"
import { attributeError } from "./catalog-attribute-validation"
import { ProductAttributesEditor } from "./product-attributes-editor"
import { BrandPicker } from "./brand-picker"
import { BrandManagerSheet } from "./brand-manager-sheet"
import { marketModelsForBrand } from "./market-models"

type ItemKind = "product" | "variant" | "service"
type CatalogTab = "products" | "variants" | "services"

type ProductWithVariants = {
  product: Product
  variants: Variant[]
}

type ProductBrandGroup = {
  id: string
  label: string
  logoId: string | null
  products: ProductWithVariants[]
}

type SearchDisclosureState = {
  revision: number
  collapsedIds: Set<string>
}

const catalogCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

function includesCatalogQuery(value: string | null | undefined, query: string) {
  return String(value ?? "")
    .toLocaleLowerCase()
    .includes(query)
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

function groupProductsByBrand(
  products: Product[],
  variants: Variant[],
  query: string
): ProductBrandGroup[] {
  const variantsByProduct = new Map<string, Variant[]>()
  for (const variant of variants) {
    const productVariants = variantsByProduct.get(variant.product_id) ?? []
    productVariants.push(variant)
    variantsByProduct.set(variant.product_id, productVariants)
  }

  const groups = new Map<string, ProductBrandGroup>()
  for (const product of products) {
    const productVariants = variantsByProduct.get(product.id) ?? []
    const productMatches = [
      product.name,
      product.brand_name ?? product.brand,
      ...(product.attributes ?? []).flatMap((attribute) => [
        attribute.name,
        attribute.value,
      ]),
    ].some((value) => includesCatalogQuery(value, query))
    const matchingVariants = query
      ? productVariants.filter((variant) => variantMatchesQuery(variant, query))
      : productVariants

    if (query && !productMatches && matchingVariants.length === 0) continue

    const brand = (product.brand_name ?? product.brand).trim()
    const groupId = brand ? `brand:${brand.toLocaleLowerCase()}` : "unbranded"
    const group = groups.get(groupId) ?? {
      id: groupId,
      label: brand || "Brand needed",
      logoId: null,
      products: [],
    }
    if (product.brand_id && product.brand_has_logo)
      group.logoId = product.brand_id
    group.products.push({
      product,
      variants: productMatches ? productVariants : matchingVariants,
    })
    groups.set(groupId, group)
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      products: group.products
        .map((entry) => ({
          ...entry,
          variants: [...entry.variants].sort((left, right) =>
            catalogCollator.compare(left.name, right.name)
          ),
        }))
        .sort((left, right) =>
          catalogCollator.compare(left.product.name, right.product.name)
        ),
    }))
    .sort((left, right) => {
      if (left.id === "unbranded") return 1
      if (right.id === "unbranded") return -1
      return catalogCollator.compare(left.label, right.label)
    })
}

export function CatalogWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const businessAction = useBusinessAction()

  const { user } = useAuth()
  const navigate = useNavigate()
  const canWrite = user ? isBooksRole(user.role) : false
  const queryClient = useQueryClient()
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const services = useQuery({ queryKey: keys.services, queryFn: fetchServices })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
  })
  const brands = useQuery({ queryKey: keys.brands, queryFn: fetchBrands })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("")
  const [brandFilter, setBrandFilter] = useState("")
  const [activeTab, setActiveTab] = useState<CatalogTab>("products")
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    null
  )
  const [searchRevision, setSearchRevision] = useState(0)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  const [brandContext, setBrandContext] = useState<Product | null>(null)
  const [brandManagerSearch, setBrandManagerSearch] = useState("")
  const [labelProductId, setLabelProductId] = useState<string | null>(null)
  const [brandManagerOpen, setBrandManagerOpen] = useState(false)
  const [baseUnitsSheetOpen, setBaseUnitsSheetOpen] = useState(false)
  const [importSheetOpen, setImportSheetOpen] = useState(false)
  const [modelFamilyOpen, setModelFamilyOpen] = useState(false)
  const [labelPrintOpen, setLabelPrintOpen] = useState(false)
  const [pricingSheetOpen, setPricingSheetOpen] = useState(false)
  const [pricingInitialVariantId, setPricingInitialVariantId] = useState<
    string | null
  >(null)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [productForVariant, setProductForVariant] = useState<
    string | undefined
  >()
  useEffect(() => {
    if (!createRequested || !canWrite) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setProductForVariant(undefined)
      setFormKey((value) => value + 1)
      setSheetOpen(true)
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
  const todayLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Qatar",
      }).format(new Date()),
    []
  )

  const query = search.trim().toLowerCase()

  const groupedProducts = useMemo(
    () =>
      groupProductsByBrand(
        (products.data ?? []).filter(
          (product) =>
            (!categoryFilter || product.category_id === categoryFilter) &&
            matchesBrandFilter(product, brandFilter)
        ),
        variants.data ?? [],
        query
      ),
    [brandFilter, categoryFilter, products.data, query, variants.data]
  )
  const productsById = useMemo(
    () =>
      new Map((products.data ?? []).map((product) => [product.id, product])),
    [products.data]
  )
  const selectedVariant =
    variants.data?.find((variant) => variant.id === selectedVariantId) ?? null
  const selectedProduct = selectedVariant
    ? (productsById.get(selectedVariant.product_id) ?? null)
    : null
  const variantRows = useMemo(
    () =>
      (variants.data ?? []).filter((row) => {
        const product = productsById.get(row.product_id)
        if (!matchesBrandFilter(product, brandFilter)) return false
        return [
          row.sku,
          row.barcode,
          row.name,
          row.trim_name,
          row.tracking_mode,
          row.required_identifier_kind,
          product?.name,
          product?.brand_name ?? product?.brand,
          ...(product?.attributes ?? []).flatMap((attribute) => [
            attribute.name,
            attribute.value,
          ]),
        ].some((value) => includesCatalogQuery(value, query))
      }),
    [brandFilter, productsById, query, variants.data]
  )
  const serviceRows = useMemo(
    () =>
      (services.data ?? []).filter((row) =>
        [row.name, row.notes].some((value) =>
          includesCatalogQuery(value, query)
        )
      ),
    [query, services.data]
  )

  const statusChangePending = useRef(false)
  async function changeProductStatus(product: Product) {
    if (!canWrite || statusChangePending.current) return
    statusChangePending.current = true
    try {
      await businessAction(() =>
        updateProduct(product.id, {
          name: product.name,
          is_active: !product.is_active,
        })
      )
      await queryClient.invalidateQueries({ queryKey: keys.products })
      toast.success(product.is_active ? "Product archived" : "Product restored")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      statusChangePending.current = false
    }
  }

  async function changeVariantStatus(variant: Variant) {
    if (!canWrite || statusChangePending.current) return
    statusChangePending.current = true
    try {
      await businessAction(() =>
        updateVariant(variant.id, {
          ...variantWrite(variant),
          is_active: !variant.is_active,
        })
      )
      await queryClient.invalidateQueries({ queryKey: keys.variants })
      toast.success(variant.is_active ? "Item archived" : "Item restored")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      statusChangePending.current = false
    }
  }

  const variantColumns = useMemo<RecordsTableColumn<Variant>[]>(
    () => [
      {
        id: "sku",
        header: "Item code",
        hideOnMobile: true,
        cell: (row) => row.sku,
      },
      {
        id: "name",
        header: "Name",
        wrap: true,
        cell: (row) => (
          <div className="flex min-w-0 items-center justify-between gap-2 md:block">
            <div className="min-w-0">
              <button
                type="button"
                className="text-start font-medium text-foreground hover:underline focus-visible:rounded-sm"
                aria-label={`View details for ${row.name}`}
                onClick={() => setSelectedVariantId(row.id)}
              >
                <bdi>{row.name}</bdi>
              </button>
              <div className="mt-1 text-xs text-muted-foreground md:hidden">
                <bdi>{row.sku}</bdi> · {staffLabel(row.tracking_mode)}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "product",
        header: "Product",
        hideOnMobile: true,
        cell: (row) => productsById.get(row.product_id)?.name ?? "—",
      },
      {
        id: "trim",
        header: "Edition",
        hideOnMobile: true,
        cell: (row) => row.trim_name ?? "—",
      },
      {
        id: "price",
        header: "Base price",
        hideOnMobile: true,
        cell: (row) =>
          row.base_selling_price ? (
            <MoneyText value={row.base_selling_price} />
          ) : (
            "Manual"
          ),
      },
      {
        id: "mode",
        header: "Tracking",
        kind: "status",
        hideOnMobile: true,
        cell: (row) => <StatusBadge value={row.tracking_mode} />,
      },
      {
        id: "unit",
        header: "Unit",
        hideOnMobile: true,
        cell: (row) =>
          row.tracking_mode === "quantity"
            ? row.base_unit_symbol || "Not recorded"
            : "One item",
      },
      {
        id: "ident",
        header: "IMEI or serial number",
        hideOnMobile: true,
        cell: (row) =>
          row.required_identifier_kind
            ? staffLabel(row.required_identifier_kind)
            : "—",
      },
      {
        id: "actions",
        header: "Actions",
        cell: (row) => (
          <CatalogRowMenu label={`Actions for ${row.sku} item`} title={row.sku}>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => setSelectedVariantId(row.id)}>
                View item details
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void copyCatalogText(row.sku)}>
                Copy item code
              </DropdownMenuItem>
              <DropdownMenuLabel>
                Status: {row.is_active ? "Active" : "Archived"}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
          </CatalogRowMenu>
        ),
      },
    ],
    [productsById]
  )
  const serviceColumns = useMemo<RecordsTableColumn<Service>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        wrap: true,
        cell: (row) => (
          <div className="flex items-center justify-between gap-2 md:block">
            <div className="min-w-0">
              <bdi className="font-medium">{row.name}</bdi>
              <span className="mt-1 block text-xs text-muted-foreground md:hidden">
                {row.base_selling_price ? (
                  <MoneyText value={row.base_selling_price} />
                ) : (
                  "Manual price"
                )}
              </span>
            </div>
            <span className="shrink-0 md:hidden">
              <StatusBadge value={row.is_active ? "active" : "inactive"} />
            </span>
          </div>
        ),
      },
      {
        id: "notes",
        header: "Notes",
        cell: (row) => row.notes || "—",
        hideOnMobile: true,
      },
      {
        id: "price",
        header: "Base price",
        hideOnMobile: true,
        cell: (row) =>
          row.base_selling_price ? (
            <MoneyText value={row.base_selling_price} />
          ) : (
            "Manual"
          ),
      },
      {
        id: "active",
        header: "Active",
        kind: "status",
        hideOnMobile: true,
        cell: (row) => (
          <StatusBadge value={row.is_active ? "active" : "inactive"} />
        ),
      },
    ],
    []
  )

  function openAdd() {
    setBrandContext(null)
    setProductForVariant(undefined)
    setFormKey((value) => value + 1)
    setSheetOpen(true)
  }

  function openAddVariant(productId: string) {
    setBrandContext(null)
    setProductForVariant(productId)
    setFormKey((value) => value + 1)
    setSheetOpen(true)
  }

  function closeAdd() {
    setSheetOpen(false)
    setFormKey((value) => value + 1)
  }

  function updateSearch(value: string) {
    setSearch(value)
    setSearchRevision((revision) => revision + 1)
  }

  const clearSearch = useCallback(() => {
    setSearch("")
    setSearchRevision((revision) => revision + 1)
  }, [])

  const addButton = canWrite ? (
    <Button
      type="button"
      className="relative z-10"
      aria-label="Add item"
      onClick={openAdd}
    >
      <span className="md:hidden" aria-hidden="true">
        Add
      </span>
      <span className="hidden md:inline" aria-hidden="true">
        Add item
      </span>
    </Button>
  ) : null

  const moreActions = [
    {
      label: "Print labels",
      onSelect: () => {
        setLabelProductId(null)
        setLabelPrintOpen(true)
      },
    },
    ...(canWrite
      ? [
          {
            label: "Manage brands",
            onSelect: () => {
              setBrandManagerSearch("")
              setBrandManagerOpen(true)
            },
          },
          {
            label: "Manage units",
            onSelect: () => setBaseUnitsSheetOpen(true),
          },
          {
            label: "Manage pricing",
            onSelect: () => {
              setPricingInitialVariantId(null)
              setPricingSheetOpen(true)
            },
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

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Catalog"
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
        }
        trailing={
          <div className="relative z-10 ms-auto flex shrink-0 items-center gap-2">
            <time
              dir="ltr"
              className="hidden text-sm text-foreground/70 md:inline"
            >
              {todayLabel}
            </time>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="More"
                    className="w-9 max-md:w-11 md:w-auto"
                  />
                }
              >
                <HugeiconsIcon
                  icon={MoreVerticalIcon}
                  className="size-5 md:hidden"
                  aria-hidden="true"
                />
                <span className="hidden md:inline">More</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  {moreActions.map((action) => (
                    <DropdownMenuItem
                      key={action.label}
                      onClick={action.onSelect}
                    >
                      {action.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {addButton}
          </div>
        }
      />
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as CatalogTab)}
      >
        <div className="flex min-w-0 flex-col gap-3 md:grid md:grid-cols-[minmax(0,1fr)_minmax(10rem,0.65fr)] lg:flex lg:flex-row lg:items-center">
          <Field className="min-w-0 md:col-start-1 md:row-start-1 lg:flex-1">
            <FieldLabel htmlFor="catalog-search" className="sr-only">
              Search catalog
            </FieldLabel>
            <SearchField
              id="catalog-search"
              value={search}
              onValueChange={updateSearch}
              onClear={clearSearch}
              placeholder="Search catalog or item code"
            />
          </Field>

          <TabsList className="w-full min-w-0 shrink-0 md:col-start-1 md:row-start-2 lg:w-auto">
            <TabsTrigger value="products">Products</TabsTrigger>
            <TabsTrigger value="variants">Items</TabsTrigger>
            <TabsTrigger value="services">Services</TabsTrigger>
          </TabsList>
          {activeTab !== "services" ? (
            <Field className="min-w-0 md:col-start-2 md:row-start-1 lg:w-44">
              <FieldLabel htmlFor="catalog-brand-filter" className="sr-only">
                Brand
              </FieldLabel>
              <AppSelect
                id="catalog-brand-filter"
                value={brandFilter}
                onChange={setBrandFilter}
                placeholder="All brands"
                clearLabel="All brands"
                options={[
                  ...(brands.data ?? []).map((brand) => ({
                    value: brand.id,
                    label: brand.name,
                  })),
                  ...groupProductsByBrand(
                    (products.data ?? []).filter(
                      (product) => !product.brand_id
                    ),
                    [],
                    ""
                  ).map((group) => ({ value: group.id, label: group.label })),
                  ...((products.data ?? []).some((product) => !product.brand_id)
                    ? [{ value: "__legacy__", label: "Needs brand" }]
                    : []),
                ]}
              />
            </Field>
          ) : null}
          {activeTab === "products" &&
          categories.data &&
          categories.data.length > 0 ? (
            <Field className="min-w-0 md:col-start-2 md:row-start-2 lg:w-48">
              <FieldLabel htmlFor="catalog-category-filter" className="sr-only">
                Category
              </FieldLabel>
              <AppSelect
                id="catalog-category-filter"
                value={categoryFilter}
                onChange={setCategoryFilter}
                placeholder="All categories"
                clearLabel="All categories"
                options={categories.data.map((category) => ({
                  value: category.id,
                  label: category.name,
                }))}
              />
            </Field>
          ) : null}
        </div>
        <TabsContent value="products">
          <div className="flex flex-col gap-4">
            {categories.error ? (
              <div
                role="status"
                className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
              >
                <span>Categories could not be loaded.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={categories.isFetching}
                  onClick={() => void categories.refetch()}
                >
                  Retry categories
                </Button>
              </div>
            ) : null}
            {categoryFilter ? (
              <Button
                type="button"
                variant="link"
                size="text-link"
                className="self-start"
                onClick={() => setCategoryFilter("")}
              >
                Clear category filter
              </Button>
            ) : null}
            <QueryGate
              isPending={products.isPending || variants.isPending}
              error={products.error ?? variants.error}
              onRetry={() => {
                void products.refetch()
                void variants.refetch()
              }}
              isRetrying={products.isFetching || variants.isFetching}
              errorTitle="Could not load catalog"
              recovery="We couldn’t load products and items. Try again to continue."
            >
              <ProductBrandGroups
                groups={groupedProducts}
                hasProducts={(products.data?.length ?? 0) > 0}
                query={query}
                searchRevision={searchRevision}
                canWrite={canWrite}
                onClearSearch={clearSearch}
                onAddVariant={openAddVariant}
                onEditProduct={setEditingProduct}
                onOpenVariant={setSelectedVariantId}
                onProductStatus={changeProductStatus}
                onVariantStatus={changeVariantStatus}
                onFilterBrand={(group) => {
                  const brandId = group.products[0]?.product.brand_id
                  setBrandFilter(brandId ?? group.id)
                }}
                onManageBrand={(group) => {
                  setBrandManagerSearch(
                    group.id === "unbranded" ? "" : group.label
                  )
                  setBrandManagerOpen(true)
                }}
                onAddProduct={(group) => {
                  setBrandContext(group.products[0]?.product ?? null)
                  setProductForVariant(undefined)
                  setFormKey((value) => value + 1)
                  setSheetOpen(true)
                }}
                onPrintLabels={(productId) => {
                  setLabelProductId(productId)
                  setLabelPrintOpen(true)
                }}
                onManagePricing={(variantId) => {
                  setPricingInitialVariantId(variantId)
                  setPricingSheetOpen(true)
                }}
              />
            </QueryGate>
            {canWrite ? null : <PermissionAlert action="write catalog" />}
          </div>
        </TabsContent>
        <TabsContent value="variants">
          <div className="flex flex-col gap-4">
            <QueryGate
              isPending={variants.isPending || products.isPending}
              error={variants.error ?? products.error}
              onRetry={() => {
                void variants.refetch()
                void products.refetch()
              }}
              isRetrying={variants.isFetching || products.isFetching}
              errorTitle="Could not load items"
              recovery="We couldn’t load items and their products. Try again to continue."
            >
              <RecordsTable
                rows={variantRows}
                fixedLayout
                emptyKind={query ? "no-results" : "nothing-yet"}
                emptyTitle={query ? "No matching items" : "No items"}
                emptyDescription={
                  query
                    ? "Try another item name, product, brand, item code or tracking type."
                    : "Phones need an IMEI or serial number. Accessories are counted by quantity."
                }
                emptyAction={
                  query ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={clearSearch}
                    >
                      Clear search
                    </Button>
                  ) : undefined
                }
                columns={variantColumns}
              />
            </QueryGate>
          </div>
        </TabsContent>
        <TabsContent value="services">
          <div className="flex flex-col gap-4">
            <QueryGate
              isPending={services.isPending}
              error={services.error}
              onRetry={() => void services.refetch()}
              isRetrying={services.isFetching}
              errorTitle="Could not load services"
              recovery="We couldn’t load service fees. Try again to continue."
            >
              <RecordsTable
                rows={serviceRows}
                fixedLayout
                emptyKind={query ? "no-results" : "nothing-yet"}
                emptyTitle={query ? "No matching services" : "No services"}
                emptyDescription={
                  query
                    ? "Try another service name or note."
                    : "Fees you charge for work such as repairs or setup."
                }
                emptyAction={
                  query ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={clearSearch}
                    >
                      Clear search
                    </Button>
                  ) : undefined
                }
                columns={serviceColumns}
              />
            </QueryGate>
          </div>
        </TabsContent>
      </Tabs>
      <CatalogVariantDetails
        variant={selectedVariant}
        product={selectedProduct}
        canWrite={canWrite}
        onAddVariant={openAddVariant}
        onPrintLabels={(productId) => {
          setLabelProductId(productId)
          setLabelPrintOpen(true)
        }}
        onClose={() => setSelectedVariantId(null)}
        onManagePricing={(variantId) => {
          setPricingInitialVariantId(variantId)
          setSelectedVariantId(null)
          setPricingSheetOpen(true)
        }}
      />
      <CatalogLabelPrint
        key={labelProductId ?? "all-labels"}
        open={labelPrintOpen}
        onOpenChange={setLabelPrintOpen}
        products={(products.data ?? []).filter(
          (product) => !labelProductId || product.id === labelProductId
        )}
        variants={(variants.data ?? []).filter(
          (variant) => !labelProductId || variant.product_id === labelProductId
        )}
      />
      {canWrite ? (
        <>
          <AddItemSheet
            key={formKey}
            open={sheetOpen}
            onOpenChange={(open) => {
              if (open) {
                setSheetOpen(true)
                return
              }
              closeAdd()
            }}
            productOptions={(products.data ?? []).map((product) => ({
              value: product.id,
              label: `${product.brand_name ?? product.brand} · ${product.name}`,
            }))}
            products={products.data ?? []}
            variants={variants.data ?? []}
            onOpenModelFamily={() => {
              closeAdd()
              setModelFamilyOpen(true)
            }}
            categoryOptions={(categories.data ?? []).map((category) => ({
              value: category.id,
              label: category.name,
            }))}
            unitOptions={(baseUnits.data ?? [])
              .filter((unit) => unit.is_active)
              .map((unit) => ({
                value: unit.id,
                label: `${unit.name} (${unit.symbol})`,
              }))}
            initialProductId={productForVariant}
            initialBrand={brandContext}
            canWrite={canWrite}
            onProductCreated={async (product) => {
              void queryClient.invalidateQueries({ queryKey: keys.products })
              setProductForVariant(product.id)
              setFormKey((value) => value + 1)
            }}
            onVariantCreated={async () => {
              void queryClient.invalidateQueries({ queryKey: keys.variants })
              closeAdd()
            }}
            onServiceCreated={async () => {
              void queryClient.invalidateQueries({ queryKey: keys.services })
              closeAdd()
            }}
          />
          <CategorySheet
            open={categorySheetOpen}
            onOpenChange={setCategorySheetOpen}
            onCreated={async () => {
              await queryClient.invalidateQueries({
                queryKey: keys.catalogCategories,
              })
            }}
          />
          <BrandManagerSheet
            key={brandManagerSearch}
            initialSearch={brandManagerSearch}
            open={brandManagerOpen}
            onOpenChange={setBrandManagerOpen}
            products={products.data ?? []}
          />
          <CatalogBaseUnitsSheet
            open={baseUnitsSheetOpen}
            onOpenChange={setBaseUnitsSheetOpen}
            units={baseUnits.data ?? []}
            products={products.data ?? []}
            variants={variants.data ?? []}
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
            onCommitted={async () => {
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: keys.products }),
                queryClient.invalidateQueries({ queryKey: keys.variants }),
              ])
            }}
          />
          <CatalogPricingSheet
            key={pricingInitialVariantId ?? "generic"}
            open={pricingSheetOpen}
            onOpenChange={setPricingSheetOpen}
            initialVariantId={pricingInitialVariantId}
            variants={variants.data ?? []}
            services={services.data ?? []}
          />
          <ProductEditSheet
            key={editingProduct?.id ?? "no-product"}
            product={editingProduct}
            canWrite={canWrite}
            categoryOptions={(categories.data ?? []).map((category) => ({
              value: category.id,
              label: category.name,
            }))}
            onOpenChange={(open) => {
              if (!open) setEditingProduct(null)
            }}
            onUpdated={async () => {
              await queryClient.invalidateQueries({ queryKey: keys.products })
            }}
          />
        </>
      ) : null}
    </div>
  )
}

function CategorySheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => Promise<void>
}) {
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const create = useMutation({
    mutationFn: () => createCatalogCategory({ name: name.trim() }),
    onSuccess: async (category) => {
      toast.success(`${category.name} category saved`)
      await onCreated()
      setName("")
      onOpenChange(false)
    },
    onError: (reason) => setError(errorMessage(reason)),
  })

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add category"
      description="Create a reusable category for products. Existing products remain unchanged until assigned."
      dirty={Boolean(name.trim())}
      pending={create.isPending}
      footer={null}
      onDiscard={() => {
        setName("")
        setError(null)
      }}
      form={{
        onSubmit: (event) => {
          event.preventDefault()
          if (name.trim()) create.mutate()
        },
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="catalog-category-name">Name</FieldLabel>
          <Input
            id="catalog-category-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          Save category
        </Button>
      </FieldGroup>
    </FormSheet>
  )
}

function ProductBrandGroups({
  groups,
  hasProducts,
  query,
  searchRevision,
  canWrite,
  onClearSearch,
  onAddVariant,
  onEditProduct,
  onOpenVariant,
  onFilterBrand,
  onManageBrand,
  onAddProduct,
  onPrintLabels,
  onManagePricing,
  onProductStatus,
  onVariantStatus,
}: {
  groups: ProductBrandGroup[]
  hasProducts: boolean
  query: string
  searchRevision: number
  canWrite: boolean
  onClearSearch: () => void
  onAddVariant: (productId: string) => void
  onEditProduct: (product: Product) => void
  onOpenVariant: (variantId: string) => void
  onFilterBrand: (group: ProductBrandGroup) => void
  onManageBrand: (group: ProductBrandGroup) => void
  onAddProduct: (group: ProductBrandGroup) => void
  onPrintLabels: (productId: string) => void
  onManagePricing: (variantId: string) => void
  onProductStatus: (product: Product) => Promise<void>
  onVariantStatus: (variant: Variant) => Promise<void>
}) {
  const [expandedProductIds, setExpandedProductIds] = useState<Set<string>>(
    () => new Set()
  )
  const [expandedBrandIds, setExpandedBrandIds] = useState<Set<string>>(
    () => new Set()
  )
  const [searchDisclosure, setSearchDisclosure] =
    useState<SearchDisclosureState>(() => ({
      revision: 0,
      collapsedIds: new Set(),
    }))
  const [searchBrandDisclosure, setSearchBrandDisclosure] =
    useState<SearchDisclosureState>(() => ({
      revision: 0,
      collapsedIds: new Set(),
    }))
  const initializedExpansion = useRef(false)
  const initializedBrandExpansion = useRef(false)
  const firstProductId = groups[0]?.products[0]?.product.id
  const firstBrandId = groups[0]?.id

  useEffect(() => {
    if (query || initializedExpansion.current || !firstProductId) return
    initializedExpansion.current = true
    setExpandedProductIds(new Set([firstProductId]))
  }, [firstProductId, query])

  useEffect(() => {
    if (query || initializedBrandExpansion.current || !firstBrandId) return
    initializedBrandExpansion.current = true
    setExpandedBrandIds(new Set([firstBrandId]))
  }, [firstBrandId, query])

  if (groups.length === 0) {
    return (
      <Empty className="min-h-64" kind={query ? "no-results" : "nothing-yet"}>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>
            {query ? "No catalog matches" : "No products"}
          </EmptyTitle>
          <EmptyDescription>
            {query
              ? "Try another product, brand, item, item code or tracking type."
              : "Add a product, then add an item before selling or buying it."}
          </EmptyDescription>
        </EmptyHeader>
        {query && hasProducts ? (
          <EmptyContent>
            <Button type="button" variant="outline" onClick={onClearSearch}>
              Clear search
            </Button>
          </EmptyContent>
        ) : null}
      </Empty>
    )
  }

  function toggleProduct(productId: string) {
    if (query) {
      setSearchDisclosure((current) => {
        const nextCollapsedProductIds = new Set(
          current.revision === searchRevision ? current.collapsedIds : []
        )
        if (nextCollapsedProductIds.has(productId)) {
          nextCollapsedProductIds.delete(productId)
        } else {
          nextCollapsedProductIds.add(productId)
        }
        return {
          revision: searchRevision,
          collapsedIds: nextCollapsedProductIds,
        }
      })
      return
    }

    setExpandedProductIds((current) => {
      const next = new Set(current)
      if (next.has(productId)) next.delete(productId)
      else next.add(productId)
      return next
    })
  }

  function toggleBrand(brandId: string) {
    if (query) {
      setSearchBrandDisclosure((current) => {
        const nextCollapsedBrandIds = new Set(
          current.revision === searchRevision ? current.collapsedIds : []
        )
        if (nextCollapsedBrandIds.has(brandId)) {
          nextCollapsedBrandIds.delete(brandId)
        } else {
          nextCollapsedBrandIds.add(brandId)
        }
        return {
          revision: searchRevision,
          collapsedIds: nextCollapsedBrandIds,
        }
      })
      return
    }

    setExpandedBrandIds((current) => {
      const next = new Set(current)
      if (next.has(brandId)) next.delete(brandId)
      else next.add(brandId)
      return next
    })
  }

  function setBrandProductsExpanded(
    group: ProductBrandGroup,
    expanded: boolean
  ) {
    if (query) {
      setSearchDisclosure((current) => {
        const collapsedIds = new Set(
          current.revision === searchRevision ? current.collapsedIds : []
        )
        for (const { product } of group.products) {
          if (expanded) collapsedIds.delete(product.id)
          else collapsedIds.add(product.id)
        }
        return { revision: searchRevision, collapsedIds }
      })
      setSearchBrandDisclosure((current) => {
        const collapsedIds = new Set(
          current.revision === searchRevision ? current.collapsedIds : []
        )
        collapsedIds.delete(group.id)
        return { revision: searchRevision, collapsedIds }
      })
    } else {
      setExpandedBrandIds((current) => new Set([...current, group.id]))
      setExpandedProductIds((current) => {
        const next = new Set(current)
        for (const { product } of group.products) {
          if (expanded) next.add(product.id)
          else next.delete(product.id)
        }
        return next
      })
    }
  }

  return (
    <RecordPanel>
      <Table aria-label="Products grouped by brand" className="lg:table-fixed">
        <TableHeader variant="grouped">
          <TableRow variant="column-heading">
            <TableHead>Product / item</TableHead>
            <TableHead className="w-28">Item code</TableHead>
            <TableHead className="w-32">Tracking</TableHead>
            <TableHead className="w-36">Category</TableHead>
            <TableHead className="w-40 md:w-36">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        {groups.map((group) => {
          const brandHeadingId = `catalog-brand-${encodeURIComponent(group.id)}`
          const isBrandCollapsedDuringSearch =
            searchBrandDisclosure.revision === searchRevision &&
            searchBrandDisclosure.collapsedIds.has(group.id)
          const isBrandExpanded = query
            ? !isBrandCollapsedDuringSearch
            : expandedBrandIds.has(group.id)
          return (
            <TableBody key={group.id} aria-labelledby={brandHeadingId}>
              <TableRow variant="group-heading">
                <TableCell colSpan={5} variant="group-heading">
                  <div className="flex items-center gap-3">
                    <h2
                      id={brandHeadingId}
                      className="min-w-0 flex-1 font-heading font-semibold"
                    >
                      <button
                        type="button"
                        className="flex min-h-11 items-center gap-2 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-expanded={isBrandExpanded}
                        aria-label={`${isBrandExpanded ? "Collapse" : "Expand"} ${group.id === "unbranded" ? "items needing a brand" : `${group.label} brand`}`}
                        onClick={() => toggleBrand(group.id)}
                      >
                        <HugeiconsIcon
                          icon={ArrowDown01Icon}
                          size={16}
                          className={cn(
                            "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                            !isBrandExpanded && "-rotate-90 rtl:rotate-90"
                          )}
                          aria-hidden="true"
                        />
                        {group.logoId ? (
                          <img
                            src={brandLogoUrl(group.logoId)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="size-6 shrink-0 object-contain"
                          />
                        ) : (
                          <Avatar size="sm" aria-hidden="true">
                            <AvatarFallback variant="brand-compact">
                              {group.id === "unbranded"
                                ? "?"
                                : group.label
                                    .split(/\s+/)
                                    .map((word) => word[0])
                                    .slice(0, 2)
                                    .join("")
                                    .toLocaleUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                        )}
                        <bdi className="[overflow-wrap:anywhere] whitespace-normal">
                          {group.label}{" "}
                          <span
                            className="font-normal whitespace-nowrap text-muted-foreground"
                            title={`${group.products.length} ${group.products.length === 1 ? "product" : "products"}`}
                          >
                            ({group.products.length})
                          </span>
                        </bdi>
                      </button>
                    </h2>
                    <CatalogRowMenu
                      label={`Actions for ${group.label} brand`}
                      title={group.label}
                    >
                      <DropdownMenuGroup>
                        <DropdownMenuItem
                          onClick={() => setBrandProductsExpanded(group, true)}
                        >
                          Expand all products
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => setBrandProductsExpanded(group, false)}
                        >
                          Collapse all products
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onFilterBrand(group)}>
                          Show only this brand
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => void copyCatalogText(group.label)}
                        >
                          Copy brand name
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                      {canWrite ? (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              onClick={() => onManageBrand(group)}
                            >
                              Manage brand & logo
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => onAddProduct(group)}
                            >
                              Add product to this brand
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </>
                      ) : null}
                    </CatalogRowMenu>
                  </div>
                </TableCell>
              </TableRow>
              {isBrandExpanded &&
                group.products.map(
                  ({ product, variants: productVariants }, productIndex) => {
                    const isCollapsedDuringSearch =
                      searchDisclosure.revision === searchRevision &&
                      searchDisclosure.collapsedIds.has(product.id)
                    const isExpanded = query
                      ? !isCollapsedDuringSearch
                      : expandedProductIds.has(product.id)
                    return (
                      <Fragment key={product.id}>
                        <TableRow variant="group-item">
                          <TableCell
                            variant="catalog-branch"
                            treeLevel={1}
                            treeLast={
                              productIndex === group.products.length - 1
                            }
                            className="w-full lg:w-2/5"
                          >
                            <button
                              type="button"
                              className="group flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? "Collapse" : "Expand"} ${product.name}`}
                              onClick={() => toggleProduct(product.id)}
                            >
                              <HugeiconsIcon
                                icon={ArrowDown01Icon}
                                size={17}
                                strokeWidth={2}
                                className={cn(
                                  "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                                  !isExpanded && "-rotate-90 rtl:rotate-90"
                                )}
                                aria-hidden="true"
                              />
                              <span className="min-w-0">
                                <span className="block font-medium [overflow-wrap:anywhere]">
                                  <bdi>{product.name}</bdi>
                                </span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">
                                  {productVariants.length}{" "}
                                  {productVariants.length === 1
                                    ? "variant"
                                    : "variants"}
                                </span>
                              </span>
                            </button>
                          </TableCell>
                          <TableCell
                            aria-label="Products do not have item codes"
                            className="hidden lg:table-cell"
                          >
                            <span className="text-muted-foreground">—</span>
                          </TableCell>
                          <TableCell
                            aria-label="Tracking is set on items"
                            className="hidden lg:table-cell"
                          >
                            <span className="text-muted-foreground">—</span>
                          </TableCell>
                          <TableCell className="hidden [overflow-wrap:anywhere] whitespace-normal lg:table-cell">
                            <bdi>{product.category_name || "—"}</bdi>
                          </TableCell>
                          <TableCell variant="catalog-actions">
                            <div className="flex items-center justify-end gap-0.5">
                              {canWrite ? (
                                <>
                                  <CatalogIconAction
                                    label={`Edit ${product.name} product`}
                                    icon={Edit02Icon}
                                    onClick={() => onEditProduct(product)}
                                  />
                                  <CatalogIconAction
                                    label={`Add item to ${product.name}`}
                                    icon={Add01Icon}
                                    onClick={() => onAddVariant(product.id)}
                                  />
                                </>
                              ) : null}
                              <CatalogRowMenu
                                label={`Actions for ${product.name} product`}
                                title={product.name}
                              >
                                <DropdownMenuGroup>
                                  <DropdownMenuItem
                                    onClick={() => toggleProduct(product.id)}
                                  >
                                    {isExpanded
                                      ? "Collapse items"
                                      : "Expand items"}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() =>
                                      void copyCatalogText(product.name)
                                    }
                                  >
                                    Copy product name
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!productVariants.length}
                                    onClick={() => onPrintLabels(product.id)}
                                  >
                                    Print product labels
                                  </DropdownMenuItem>
                                  {productVariants.length ? (
                                    <DropdownMenuSub>
                                      <DropdownMenuSubTrigger>
                                        View item details
                                      </DropdownMenuSubTrigger>
                                      <DropdownMenuSubContent>
                                        <DropdownMenuGroup>
                                          {productVariants.map((variant) => (
                                            <DropdownMenuItem
                                              key={variant.id}
                                              onClick={() =>
                                                onOpenVariant(variant.id)
                                              }
                                            >
                                              {variant.name} · {variant.sku}
                                            </DropdownMenuItem>
                                          ))}
                                        </DropdownMenuGroup>
                                      </DropdownMenuSubContent>
                                    </DropdownMenuSub>
                                  ) : null}
                                </DropdownMenuGroup>
                                {canWrite ? (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuGroup>
                                      <DropdownMenuItem
                                        onClick={() => onEditProduct(product)}
                                      >
                                        Edit product & information
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() => onAddVariant(product.id)}
                                      >
                                        Add item
                                      </DropdownMenuItem>
                                      {productVariants.length ? (
                                        <DropdownMenuSub>
                                          <DropdownMenuSubTrigger>
                                            Manage item pricing
                                          </DropdownMenuSubTrigger>
                                          <DropdownMenuSubContent>
                                            <DropdownMenuGroup>
                                              {productVariants.map(
                                                (variant) => (
                                                  <DropdownMenuItem
                                                    key={variant.id}
                                                    onClick={() =>
                                                      onManagePricing(
                                                        variant.id
                                                      )
                                                    }
                                                  >
                                                    {variant.name} ·{" "}
                                                    {variant.sku}
                                                  </DropdownMenuItem>
                                                )
                                              )}
                                            </DropdownMenuGroup>
                                          </DropdownMenuSubContent>
                                        </DropdownMenuSub>
                                      ) : null}
                                    </DropdownMenuGroup>
                                  </>
                                ) : null}
                                <DropdownMenuSeparator />
                                <DropdownMenuGroup>
                                  <DropdownMenuLabel>
                                    Status:{" "}
                                    {product.is_active ? "Active" : "Archived"}
                                  </DropdownMenuLabel>
                                  {canWrite ? (
                                    <DropdownMenuItem
                                      onClick={() =>
                                        void onProductStatus(product)
                                      }
                                    >
                                      {product.is_active
                                        ? "Archive product"
                                        : "Restore product"}
                                    </DropdownMenuItem>
                                  ) : null}
                                </DropdownMenuGroup>
                              </CatalogRowMenu>
                            </div>
                          </TableCell>
                        </TableRow>
                        {isExpanded ? (
                          <>
                            {product.category_name ||
                            product.attributes?.length ? (
                              <TableRow variant="group-detail">
                                <TableCell
                                  colSpan={5}
                                  variant="catalog-branch"
                                  treeLevel={2}
                                  branchHidden
                                  treeLast
                                  parentContinues={
                                    productIndex < group.products.length - 1
                                  }
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    {product.category_name ? (
                                      <span className="rounded-full border bg-background px-2.5 py-1 text-muted-foreground">
                                        <bdi>{product.category_name}</bdi>
                                      </span>
                                    ) : null}
                                    {(product.attributes ?? []).map(
                                      (attribute) => (
                                        <span
                                          key={attribute.name}
                                          className="rounded-full border bg-background px-2.5 py-1"
                                        >
                                          <bdi>
                                            {attribute.name}: {attribute.value}
                                          </bdi>
                                        </span>
                                      )
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            ) : null}
                            {productVariants.length > 0 ? (
                              productVariants.map((variant, variantIndex) => (
                                <TableRow key={variant.id} variant="tree-item">
                                  <TableCell
                                    variant="catalog-branch"
                                    treeLevel={2}
                                    treeLast={
                                      variantIndex ===
                                      productVariants.length - 1
                                    }
                                    parentContinues={
                                      productIndex < group.products.length - 1
                                    }
                                  >
                                    <button
                                      type="button"
                                      className="relative flex min-h-11 w-full min-w-0 flex-col justify-center rounded-md text-start outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                                      aria-label={`View details for ${product.name} ${variant.name}`}
                                      onClick={() => onOpenVariant(variant.id)}
                                    >
                                      <span className="block w-full font-medium [overflow-wrap:anywhere]">
                                        <bdi>{variant.name}</bdi>
                                      </span>
                                      {variant.trim_name ? (
                                        <span className="mt-0.5 block w-full text-xs [overflow-wrap:anywhere] text-muted-foreground">
                                          <bdi>{variant.trim_name}</bdi>
                                        </span>
                                      ) : null}
                                      <span className="mt-0.5 block w-full text-xs [overflow-wrap:anywhere] text-muted-foreground lg:hidden">
                                        <bdi>
                                          {variant.sku} ·{" "}
                                          {staffLabel(variant.tracking_mode)}
                                          {variant.base_unit_symbol
                                            ? ` · ${variant.base_unit_symbol}`
                                            : ""}
                                        </bdi>
                                      </span>
                                    </button>
                                  </TableCell>
                                  <TableCell className="hidden [overflow-wrap:anywhere] whitespace-normal lg:table-cell">
                                    <bdi>{variant.sku}</bdi>
                                  </TableCell>
                                  <TableCell className="hidden whitespace-normal lg:table-cell">
                                    {staffLabel(variant.tracking_mode)}
                                    {variant.base_unit_symbol
                                      ? ` · ${variant.base_unit_symbol}`
                                      : ""}
                                  </TableCell>
                                  <TableCell className="hidden [overflow-wrap:anywhere] whitespace-normal lg:table-cell">
                                    <bdi>{product.category_name || "—"}</bdi>
                                  </TableCell>
                                  <TableCell variant="catalog-actions">
                                    <CatalogRowMenu
                                      label={`Actions for ${variant.sku} item`}
                                      title={`${variant.name} · ${variant.sku}`}
                                    >
                                      <DropdownMenuGroup>
                                        <DropdownMenuItem
                                          onClick={() =>
                                            onOpenVariant(variant.id)
                                          }
                                        >
                                          View item details
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          onClick={() =>
                                            void copyCatalogText(variant.sku)
                                          }
                                        >
                                          Copy item code
                                        </DropdownMenuItem>
                                      </DropdownMenuGroup>
                                      {canWrite ? (
                                        <>
                                          <DropdownMenuSeparator />
                                          <DropdownMenuGroup>
                                            <DropdownMenuItem
                                              onClick={() =>
                                                onAddVariant(product.id)
                                              }
                                            >
                                              Add another item
                                            </DropdownMenuItem>
                                            <DropdownMenuItem
                                              onClick={() =>
                                                onManagePricing(variant.id)
                                              }
                                            >
                                              Manage pricing
                                            </DropdownMenuItem>
                                          </DropdownMenuGroup>
                                        </>
                                      ) : null}
                                      <DropdownMenuSeparator />
                                      <DropdownMenuGroup>
                                        <DropdownMenuLabel>
                                          Status:{" "}
                                          {variant.is_active
                                            ? "Active"
                                            : "Archived"}
                                        </DropdownMenuLabel>
                                        {canWrite ? (
                                          <DropdownMenuItem
                                            onClick={() =>
                                              void onVariantStatus(variant)
                                            }
                                          >
                                            {variant.is_active
                                              ? "Archive item"
                                              : "Restore item"}
                                          </DropdownMenuItem>
                                        ) : null}
                                      </DropdownMenuGroup>
                                    </CatalogRowMenu>
                                  </TableCell>
                                </TableRow>
                              ))
                            ) : (
                              <TableRow variant="group-item">
                                <TableCell
                                  colSpan={5}
                                  variant="catalog-branch"
                                  treeLevel={2}
                                  treeLast
                                  parentContinues={
                                    productIndex < group.products.length - 1
                                  }
                                >
                                  <span className="text-muted-foreground">
                                    No items yet. A product alone cannot be
                                    sold.
                                  </span>
                                </TableCell>
                              </TableRow>
                            )}
                          </>
                        ) : null}
                      </Fragment>
                    )
                  }
                )}
            </TableBody>
          )
        })}
      </Table>
    </RecordPanel>
  )
}

function CatalogHelpHint({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
    },
    []
  )

  return (
    <Tooltip
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && closeTimer.current) return
        setOpen(nextOpen)
      }}
    >
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label="Explain catalog item types"
            className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              if (closeTimer.current) clearTimeout(closeTimer.current)
              setOpen(true)
              closeTimer.current = setTimeout(() => {
                closeTimer.current = null
                setOpen(false)
              }, 4000)
            }}
          />
        }
      >
        <HugeiconsIcon
          icon={CircleQuestionMarkIcon}
          className="size-4"
          aria-hidden="true"
        />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64">
        {children}
      </TooltipContent>
    </Tooltip>
  )
}

function offersPhoneOptions(
  product: Product | undefined,
  variants: Variant[]
): boolean {
  if (!product) return false
  return (
    /\b(phone|phones|mobile|mobiles|iphone|smartphone|smartphones)\b/i.test(
      `${product.name} ${product.category_name ?? ""}`
    ) ||
    variants.some(
      (variant) =>
        variant.product_id === product.id &&
        variant.required_identifier_kind === "imei"
    )
  )
}

function AddItemSheet({
  open,
  onOpenChange,
  productOptions,
  products,
  variants,
  onOpenModelFamily,
  categoryOptions,
  unitOptions,
  initialProductId,
  initialBrand,
  onProductCreated,
  onVariantCreated,
  onServiceCreated,
  canWrite,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  productOptions: { value: string; label: string }[]
  products: Product[]
  variants: Variant[]
  onOpenModelFamily: () => void
  categoryOptions: { value: string; label: string }[]
  unitOptions: { value: string; label: string }[]
  initialProductId?: string
  initialBrand?: Product | null
  onProductCreated: (product: { id: string }) => Promise<void>
  onVariantCreated: () => Promise<void>
  onServiceCreated: () => Promise<void>
  canWrite: boolean
}) {
  const businessAction = useBusinessAction()

  const contextualVariant = Boolean(initialProductId)
  const [kind, setKind] = useState<ItemKind>(
    initialProductId ? "variant" : "product"
  )
  const [productId, setProductId] = useState(initialProductId ?? "")
  const [trimId, setTrimId] = useState("")
  const [brandId, setBrandId] = useState<string | null>(
    initialBrand?.brand_id ?? null
  )
  const [categoryId, setCategoryId] = useState("")
  const [attributes, setAttributes] = useState<CatalogAttribute[]>([])
  const [brand, setBrand] = useState(
    initialBrand?.brand_name ?? initialBrand?.brand ?? ""
  )
  const trimsQuery = useQuery({
    queryKey: businessQueryKey(["catalog", "trims", productId]),
    queryFn: () => fetchProductTrims(productId),
    enabled: kind === "variant" && productId !== "",
  })
  const [sku, setSku] = useState("")
  const [barcode, setBarcode] = useState("")
  const [variantName, setVariantName] = useState("")
  const [optionColor, setOptionColor] = useState("")
  const [optionStorage, setOptionStorage] = useState("")
  const [storageUnit, setStorageUnit] = useState("GB")
  const [showPhoneOptions, setShowPhoneOptions] = useState(false)
  const selectedOptionProduct = products.find(
    (product) => product.id === productId
  )
  const phoneOptions =
    offersPhoneOptions(selectedOptionProduct, variants) || showPhoneOptions
  const storageError =
    optionStorage.trim() &&
    (!/^\d+(\.\d+)?$/.test(optionStorage.trim()) || Number(optionStorage) <= 0)
      ? "Enter a positive storage capacity."
      : null
  const generatedVariantName = phoneOptions
    ? [
        optionStorage.trim() ? `${optionStorage.trim()} ${storageUnit}` : "",
        optionColor.trim(),
      ]
        .filter(Boolean)
        .join(" · ")
    : ""
  const resolvedVariantName = variantName.trim() || generatedVariantName
  const [mode, setMode] = useState("serialized")
  const [identKind, setIdentKind] = useState("imei")
  const [baseUnitId, setBaseUnitId] = useState("")
  const [error, setError] = useState<string | null>(null)

  const productForm = useForm({
    defaultValues: { name: "" },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        if (!brandId)
          throw new Error("Choose a brand before saving this model.")
        if (
          products.some(
            (product) =>
              product.brand_id === brandId &&
              product.name.toLocaleLowerCase() ===
                value.name.trim().toLocaleLowerCase()
          )
        ) {
          throw new Error(
            "This model is already in the catalog. Add an option to it instead."
          )
        }
        const product = await businessAction(() =>
          createProduct({
            name: value.name.trim(),
            brand_id: brandId,
            category_id: categoryId || null,
            attributes: attributes.map((attribute) => ({
              name: attribute.name.trim(),
              value: attribute.value.trim(),
            })),
          })
        )
        toast.success(`Product saved. Add an item for ${product.name}.`)
        await onProductCreated(product)
      } catch (err) {
        setError(errorMessage(err))
      }
    },
  })
  const existingProduct = products.find(
    (product) =>
      product.brand_id === brandId &&
      product.name.toLocaleLowerCase() ===
        productForm.state.values.name.trim().toLocaleLowerCase()
  )

  const variantMutation = useMutation({
    mutationFn: () =>
      createVariant(productId, {
        sku,
        barcode: barcode.trim() || null,
        name: resolvedVariantName,
        tracking_mode: mode,
        condition_default: "new",
        required_identifier_kind: mode === "serialized" ? identKind : null,
        base_unit_id: mode === "quantity" ? baseUnitId || null : null,
        trim_id: trimId || null,
      }),
    onSuccess: async () => {
      toast.success(
        "Item saved. Receive stock in Purchases, then set its selling price."
      )
      await onVariantCreated()
    },
    onError: (err) => setError(errorMessage(err)),
  })

  const serviceForm = useForm({
    defaultValues: { name: "" },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        await businessAction(() => createService({ name: value.name.trim() }))
        toast.success("Service saved")
        await onServiceCreated()
      } catch (err) {
        setError(errorMessage(err))
      }
    },
  })

  const pending =
    productForm.state.isSubmitting ||
    variantMutation.isPending ||
    serviceForm.state.isSubmitting
  const duplicateSku = variants.some(
    (variant) =>
      variant.sku.toLocaleLowerCase() === sku.trim().toLocaleLowerCase()
  )
  const variantReady = Boolean(
    productId &&
    sku.trim() &&
    resolvedVariantName &&
    !duplicateSku &&
    !storageError
  )
  const dirty =
    kind === "product"
      ? brand !== (initialBrand?.brand_name ?? initialBrand?.brand ?? "") ||
        brandId !== (initialBrand?.brand_id ?? null) ||
        categoryId !== "" ||
        attributes.length > 0 ||
        productForm.state.values.name.trim() !== ""
      : kind === "variant"
        ? Boolean(
            (!contextualVariant && productId) ||
            trimId ||
            mode !== "serialized" ||
            identKind !== "imei" ||
            sku.trim() ||
            barcode.trim() ||
            variantName.trim() ||
            optionColor.trim() ||
            optionStorage.trim() ||
            baseUnitId
          )
        : serviceForm.state.values.name.trim() !== ""

  const title =
    kind === "product"
      ? "Add model or accessory"
      : kind === "variant"
        ? "Add item"
        : "Add service"
  const submitLabel =
    kind === "product"
      ? "Save model"
      : kind === "variant"
        ? "Save item"
        : "Save service"
  const contextualProductName = products.find(
    (product) => product.id === initialProductId
  )?.name

  const itemDetails = (
    <FieldGroup>
      {kind === "product" ? (
        <>
          <BrandPicker
            id="product-brand"
            brandId={brandId}
            brandName={brand}
            canWrite={canWrite}
            requiredBrand
            onChange={(id, name) => {
              setBrandId(id)
              setBrand(name)
            }}
          />
          <productForm.Field
            name="name"
            validators={{
              onSubmit: ({ value }) => requiredTrimmed(value, "Name"),
            }}
          >
            {(field) => (
              <Field
                data-invalid={field.state.meta.errors.length > 0 || undefined}
              >
                <FieldLabel htmlFor="product-name">
                  Model or accessory name
                </FieldLabel>
                <Input
                  id="product-name"
                  aria-invalid={field.state.meta.errors.length > 0}
                  value={field.state.value}
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                  }}
                />
                <FieldError errors={toFieldErrors(field.state.meta.errors)} />
              </Field>
            )}
          </productForm.Field>
          {brandId ? (
            <div className="flex flex-col gap-3 text-sm">
              {products.some((product) => product.brand_id === brandId) ? (
                <div>
                  <p className="font-medium">Already in this shop</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {products
                      .filter((product) => product.brand_id === brandId)
                      .slice(0, 12)
                      .map((product) => (
                        <Button
                          key={product.id}
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setProductId(product.id)
                            setKind("variant")
                          }}
                        >
                          {product.name} · add option
                        </Button>
                      ))}
                  </div>
                </div>
              ) : null}
              {marketModelsForBrand(brand).length > 0 ? (
                <div>
                  <p className="font-medium">Manufacturer examples</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {marketModelsForBrand(brand).map((reference) => (
                      <Button
                        key={reference.name}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          productForm.setFieldValue("name", reference.name)
                        }
                      >
                        {reference.name}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Check regional availability and the exact device before
                    adding options.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
          {existingProduct ? (
            <p role="alert" className="text-sm text-destructive">
              This model already exists. Choose it above to add an option.
            </p>
          ) : null}
          <Field>
            <FieldLabel htmlFor="product-category">Category</FieldLabel>
            <AppSelect
              id="product-category"
              value={categoryId}
              onChange={setCategoryId}
              placeholder="No category"
              options={categoryOptions}
            />
            <FieldDescription>
              Optional. Categories make general retail catalog filtering faster.
            </FieldDescription>
            {categoryId ? (
              <Button
                type="button"
                variant="link"
                size="text-link"
                className="self-start"
                onClick={() => setCategoryId("")}
              >
                Remove category
              </Button>
            ) : null}
          </Field>
          <ProductAttributesEditor
            value={attributes}
            onChange={setAttributes}
          />
        </>
      ) : null}
      {kind === "variant" ? (
        <>
          <Field>
            <FieldLabel htmlFor="var-product">Product</FieldLabel>
            <AppSelect
              id="var-product"
              value={productId}
              onChange={(value) => {
                setProductId(value)
                setTrimId("")
                setOptionColor("")
                setOptionStorage("")
                setStorageUnit("GB")
                setShowPhoneOptions(false)
                setVariantName("")
              }}
              placeholder="Product"
              options={productOptions}
              disabled={contextualVariant}
            />
            {contextualVariant ? (
              <FieldDescription>
                Adding this variant to {contextualProductName ?? "the product"}.
              </FieldDescription>
            ) : (
              <FieldDescription>
                Choose its parent model. If it is missing, save a product first.
              </FieldDescription>
            )}
          </Field>
          {productId &&
          variants.some((variant) => variant.product_id === productId) ? (
            <p className="text-xs text-muted-foreground">
              Existing options:{" "}
              {variants
                .filter((variant) => variant.product_id === productId)
                .map((variant) => `${variant.name} (${variant.sku})`)
                .join(", ")}
            </p>
          ) : null}
          <Field>
            <FieldLabel htmlFor="var-trim">Edition</FieldLabel>
            <AppSelect
              id="var-trim"
              value={trimId}
              onChange={setTrimId}
              placeholder={productId ? "No edition" : "Select a product first"}
              options={(trimsQuery.data ?? []).map((trim) => ({
                value: trim.id,
                label: trim.name,
              }))}
              disabled={!productId || trimsQuery.isPending}
            />
            <FieldDescription>
              Optional. Groups items under an edition such as Pro or Pro Max.
            </FieldDescription>
            {trimId ? (
              <Button
                type="button"
                variant="link"
                size="text-link"
                className="self-start"
                onClick={() => setTrimId("")}
              >
                Remove edition
              </Button>
            ) : null}
          </Field>
          {phoneOptions ? (
            <FieldSet>
              <FieldLegend variant="label">Color & storage</FieldLegend>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="var-color">Color</FieldLabel>
                  <Input
                    id="var-color"
                    value={optionColor}
                    placeholder="Black"
                    onChange={(event) => setOptionColor(event.target.value)}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field data-invalid={Boolean(storageError)}>
                    <FieldLabel htmlFor="var-storage">
                      Storage capacity
                    </FieldLabel>
                    <Input
                      id="var-storage"
                      inputMode="decimal"
                      value={optionStorage}
                      placeholder="256"
                      aria-invalid={Boolean(storageError)}
                      onChange={(event) => setOptionStorage(event.target.value)}
                    />
                    {storageError ? (
                      <FieldError>{storageError}</FieldError>
                    ) : null}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="var-storage-unit">
                      Storage unit
                    </FieldLabel>
                    <AppSelect
                      id="var-storage-unit"
                      placeholder="GB"
                      value={storageUnit}
                      onChange={setStorageUnit}
                      options={[
                        { value: "GB", label: "GB" },
                        { value: "TB", label: "TB" },
                      ]}
                    />
                  </Field>
                </div>
                <FieldDescription>
                  Enter this item’s actual color and capacity. They form its
                  saved name.
                </FieldDescription>
              </FieldGroup>
            </FieldSet>
          ) : (
            <Button
              type="button"
              variant="link"
              size="text-link"
              className="self-start"
              onClick={() => setShowPhoneOptions(true)}
            >
              Add color & storage fields
            </Button>
          )}
          <Field>
            <FieldLabel htmlFor="var-sku">Item code</FieldLabel>
            <Input
              id="var-sku"
              value={sku}
              onChange={(event) => setSku(event.target.value)}
            />
            {duplicateSku ? (
              <FieldError>
                This item code already exists. Enter a unique item code.
              </FieldError>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="var-barcode">Barcode</FieldLabel>
            <Input
              id="var-barcode"
              value={barcode}
              onChange={(event) => setBarcode(event.target.value)}
            />
            <FieldDescription>
              Optional. Stored uniquely and matched exactly for scanner input.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="var-name">Name</FieldLabel>
            <Input
              id="var-name"
              value={variantName || generatedVariantName}
              onChange={(event) => setVariantName(event.target.value)}
            />
            {generatedVariantName ? (
              <FieldDescription>
                Suggested from color and storage. You can enter a custom name.
              </FieldDescription>
            ) : null}
          </Field>
          <FieldSet>
            <FieldLegend variant="label">Tracking</FieldLegend>
            <RadioGroup
              value={mode}
              onValueChange={(value) => {
                if (value === "serialized" || value === "quantity") {
                  setMode(value)
                }
              }}
            >
              <Field orientation="horizontal">
                <RadioGroupItem value="serialized" id="var-mode-serialized" />
                <FieldLabel htmlFor="var-mode-serialized">
                  Device (IMEI or serial)
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem value="quantity" id="var-mode-quantity" />
                <FieldLabel htmlFor="var-mode-quantity">
                  Accessory (counted by quantity)
                </FieldLabel>
              </Field>
            </RadioGroup>
            <FieldDescription>
              Devices need an IMEI or serial number. Accessories are counted by
              quantity and have none.
            </FieldDescription>
          </FieldSet>
          {mode === "serialized" ? (
            <FieldSet>
              <FieldLegend variant="label">
                IMEI or serial number needed
              </FieldLegend>
              <RadioGroup
                value={identKind}
                onValueChange={(value) => {
                  if (value === "imei" || value === "serial") {
                    setIdentKind(value)
                  }
                }}
              >
                <Field orientation="horizontal">
                  <RadioGroupItem value="imei" id="var-kind-imei" />
                  <FieldLabel htmlFor="var-kind-imei">IMEI</FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem value="serial" id="var-kind-serial" />
                  <FieldLabel htmlFor="var-kind-serial">Serial</FieldLabel>
                </Field>
              </RadioGroup>
            </FieldSet>
          ) : (
            <Field>
              <FieldLabel htmlFor="var-base-unit">Unit</FieldLabel>
              <AppSelect
                id="var-base-unit"
                value={baseUnitId}
                onChange={setBaseUnitId}
                placeholder="No unit set"
                options={unitOptions}
              />
              <FieldDescription>
                Optional. It does not change pack sizes or how many decimals are
                allowed.
              </FieldDescription>
              {baseUnitId ? (
                <Button
                  type="button"
                  variant="link"
                  size="text-link"
                  className="self-start"
                  onClick={() => setBaseUnitId("")}
                >
                  Leave the unit empty
                </Button>
              ) : null}
            </Field>
          )}
        </>
      ) : null}
      {kind === "service" ? (
        <serviceForm.Field
          name="name"
          validators={{
            onSubmit: ({ value }) => requiredTrimmed(value, "Name"),
          }}
        >
          {(field) => (
            <Field
              data-invalid={field.state.meta.errors.length > 0 || undefined}
            >
              <FieldLabel htmlFor="svc-name">Name</FieldLabel>
              <Input
                id="svc-name"
                aria-invalid={field.state.meta.errors.length > 0}
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value)
                }}
              />
              <FieldDescription>
                The fee you charge for this service.
              </FieldDescription>
              <FieldError errors={toFieldErrors(field.state.meta.errors)} />
            </Field>
          )}
        </serviceForm.Field>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </FieldGroup>
  )

  return (
    <FormSheet
      motion="layered"
      open={open}
      stepFooter
      onOpenChange={onOpenChange}
      title={title}
      description={
        contextualVariant
          ? `Add an item for ${contextualProductName ?? "this model"}.`
          : "Choose what you are adding to the catalog."
      }
      dirty={dirty}
      pending={pending}
      footer={null}
      form={
        kind === "variant"
          ? undefined
          : {
              onSubmit: (event) => {
                event.preventDefault()
                if (kind === "product") {
                  void productForm.handleSubmit()
                } else {
                  void serviceForm.handleSubmit()
                }
              },
            }
      }
    >
      <StepFlow
        pending={pending}
        fill
        finalAction={
          <Button
            type={kind === "variant" ? "button" : "submit"}
            disabled={
              pending ||
              (kind === "variant" && !variantReady) ||
              (kind === "product" &&
                (!brandId ||
                  Boolean(existingProduct) ||
                  Boolean(attributeError(attributes))))
            }
            onClick={
              kind === "variant" ? () => variantMutation.mutate() : undefined
            }
          >
            {submitLabel}
          </Button>
        }
        steps={
          contextualVariant
            ? [
                {
                  title: "Item details",
                  description:
                    "Add the item code, name, tracking type, and IMEI or serial rule.",
                },
              ]
            : [
                {
                  title: "Choose item type",
                  description: "Choose a model, item or service.",
                  titleAction: (
                    <CatalogHelpHint>
                      A model groups a device or accessory. Add at least one
                      item with its own item code before selling it. A service
                      is a fee with no stock.
                    </CatalogHelpHint>
                  ),
                },
                {
                  title: "Item details",
                  description:
                    "Complete the fields for the selected item, then save.",
                },
              ]
        }
      >
        {!contextualVariant ? (
          <StepPanel step={0}>
            <FieldGroup>
              <FieldSet>
                <FieldLegend className="sr-only">
                  Catalog item choices
                </FieldLegend>
                <RadioGroup
                  value={kind}
                  onValueChange={(value) => {
                    if (
                      value === "product" ||
                      value === "variant" ||
                      value === "service"
                    ) {
                      setKind(value)
                      setError(null)
                    }
                  }}
                >
                  <Field orientation="horizontal">
                    <RadioGroupItem value="product" id="kind-product" />
                    <FieldLabel htmlFor="kind-product">
                      Model or accessory{" "}
                      <span className="text-muted-foreground">
                        · group related items
                      </span>
                    </FieldLabel>
                  </Field>
                  <Field orientation="horizontal">
                    <RadioGroupItem value="variant" id="kind-variant" />
                    <FieldLabel htmlFor="kind-variant">
                      Item{" "}
                      <span className="text-muted-foreground">
                        · exact item and item code
                      </span>
                    </FieldLabel>
                  </Field>
                  <Field orientation="horizontal">
                    <RadioGroupItem value="service" id="kind-service" />
                    <FieldLabel htmlFor="kind-service">
                      Service{" "}
                      <span className="text-muted-foreground">
                        · a fee you charge
                      </span>
                    </FieldLabel>
                  </Field>
                </RadioGroup>
              </FieldSet>
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={onOpenModelFamily}
              >
                Add model with options together
              </Button>
            </FieldGroup>
          </StepPanel>
        ) : null}
        <StepPanel step={contextualVariant ? 0 : 1}>{itemDetails}</StepPanel>
      </StepFlow>
    </FormSheet>
  )
}
