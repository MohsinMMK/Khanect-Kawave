import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import {
  Add01Icon,
  ArrowDown01Icon,
  Edit02Icon,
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
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { errorMessage } from "@/components/form-utils"
import { PermissionAlert, QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { StatusBadge } from "@/components/staff-status"
import { staffLabel } from "@/lib/staff-labels"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  createCatalogCategory,
  fetchCatalogCategories,
  fetchCatalogBaseUnits,
  fetchBrands,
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
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type { Product, Service, Variant } from "@/lib/types"
import { cn } from "@/lib/utils"

import { CatalogImportSheet } from "./catalog-import-sheet"
import { ModelFamilySheet } from "./model-family-sheet"
import { CatalogBaseUnitsSheet } from "./catalog-base-units-sheet"
import { CatalogLabelPrint } from "./catalog-label-print"
import { CatalogPricingSheet } from "./catalog-pricing-sheet"
import { ProductEditSheet } from "./product-edit-sheet"
import { CatalogIconAction, CatalogRowMenu } from "./catalog-actions"
import { CatalogToolbar, type CatalogTab } from "./catalog-toolbar"
import { copyCatalogText, variantWrite } from "./catalog-utils"
import { CatalogVariantDetails } from "./catalog-variant-details"
import { AddItemSheet } from "./add-item-flow"
import { BrandManagerSheet } from "./brand-manager-sheet"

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
  const [labelVariantId, setLabelVariantId] = useState<string | null>(null)
  // Remounts the label dialog so each opening starts from its own item.
  const [labelKey, setLabelKey] = useState(0)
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
                className="text-start font-medium text-foreground hover:underline"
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

  const moreActions = [
    {
      label: "Print labels",
      onSelect: () => openLabels({}),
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

  const brandFilterOptions = [
    ...(brands.data ?? []).map((brand) => ({
      value: brand.id,
      label: brand.name,
    })),
    ...groupProductsByBrand(
      (products.data ?? []).filter((product) => !product.brand_id),
      [],
      ""
    ).map((group) => ({ value: group.id, label: group.label })),
    ...((products.data ?? []).some((product) => !product.brand_id)
      ? [{ value: "__legacy__", label: "Needs brand" }]
      : []),
  ]

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as CatalogTab)}
      >
        <CatalogToolbar
          search={search}
          onSearchChange={updateSearch}
          onClearSearch={clearSearch}
          brand={
            activeTab !== "services"
              ? {
                  value: brandFilter,
                  onChange: setBrandFilter,
                  options: brandFilterOptions,
                }
              : null
          }
          category={
            activeTab === "products" &&
            categories.data &&
            categories.data.length > 0
              ? {
                  value: categoryFilter,
                  onChange: setCategoryFilter,
                  options: categories.data.map((category) => ({
                    value: category.id,
                    label: category.name,
                  })),
                }
              : null
          }
          moreActions={moreActions}
          onAdd={canWrite ? openAdd : null}
        />
        <TabsContent value="products" motion="fade">
          <div className="flex flex-col gap-4">
            {categories.error ? (
              <Alert variant="destructive" role="status">
                <AlertDescription layout="inline-action">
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
                </AlertDescription>
              </Alert>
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
                onPrintLabels={(productId) => openLabels({ productId })}
                onManagePricing={(variantId) => {
                  setPricingInitialVariantId(variantId)
                  setPricingSheetOpen(true)
                }}
              />
            </QueryGate>
            {canWrite ? null : <PermissionAlert action="write catalog" />}
          </div>
        </TabsContent>
        <TabsContent value="variants" motion="fade">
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
        <TabsContent value="services" motion="fade">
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
        canViewSuppliers={books}
        canReceiveStock={canReceiveStock}
        onAddVariant={openAddVariant}
        onPrintLabels={(productId, variantId) =>
          openLabels({ productId, variantId })
        }
        onClose={() => setSelectedVariantId(null)}
        onManagePricing={(variantId) => {
          setPricingInitialVariantId(variantId)
          setSelectedVariantId(null)
          setPricingSheetOpen(true)
        }}
      />
      <CatalogLabelPrint
        key={labelKey}
        initialVariantId={labelVariantId ?? undefined}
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
            initialProductId={productForVariant}
            initialBrand={brandContext}
            onOpenModelFamily={() => {
              closeAdd()
              setModelFamilyOpen(true)
            }}
            onPrintLabels={(variant) => {
              closeAdd()
              openLabels({ variantId: variant.id })
            }}
            onAddAnother={openAddVariant}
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
                    <SectionTitle
                      level={2}
                      size="sm"
                      id={brandHeadingId}
                      className="min-w-0 flex-1"
                    >
                      <button
                        type="button"
                        className="flex min-h-11 items-center gap-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                    </SectionTitle>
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
                              className="group flex min-h-11 w-full min-w-0 items-center gap-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                                    ? "item"
                                    : "items"}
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
                            <div className="flex items-center justify-end gap-1">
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
                                      <span className="rounded-full border bg-background px-3 py-1 text-muted-foreground">
                                        <bdi>{product.category_name}</bdi>
                                      </span>
                                    ) : null}
                                    {(product.attributes ?? []).map(
                                      (attribute) => (
                                        <span
                                          key={attribute.name}
                                          className="rounded-full border bg-background px-3 py-1"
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
                                      className="relative flex min-h-11 w-full min-w-0 flex-col justify-center text-start outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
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
