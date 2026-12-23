import { useEffect, useRef, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  CancelCircleIcon,
  ChefHatIcon,
  CookingPotIcon,
  Note01Icon,
  StarIcon,
  TextIcon,
  TranslateIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseCheckboxCell,
  DatabaseMoneyCell,
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { useCustomProperties } from "@/components/database/database-custom-properties"
import type { DatabaseColumn } from "@/components/database/database-model"
import { DatabaseProperties } from "@/components/database/database-page"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { errorMessage } from "@/components/form-utils"
import { propertyIcon } from "@/components/property-icons"
import { RecordStatusCell } from "@/components/record-status-field"
import { ScanCameraButton } from "@/components/scan-camera-button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  fetchBrands,
  fetchCatalogBaseUnits,
  fetchCatalogCategories,
  updateVariant,
} from "@/lib/api"
import { isValidImei } from "@/lib/label-codes"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import { toast } from "@/lib/toast"
import type {
  Brand,
  Product,
  ProductStation,
  Service,
  Variant,
} from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"
import { useShop } from "@/lib/business-type"

import {
  CATALOG_BRAND_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_BRAND_VIEWS,
  catalogBrandColumns,
  type CatalogBrandRow,
} from "./catalog-brand-database"
import {
  CATALOG_ITEM_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_ITEM_VIEWS,
  catalogItemColumns,
  catalogItemRowId,
  type CatalogItemRow,
} from "./catalog-item-database"
import {
  CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_PRODUCT_VIEWS,
  catalogProductColumns,
  productRowOf,
  type CatalogProductRow,
} from "./catalog-product-database"
import { productBrandName, type ProductSummary } from "./catalog-register-model"
import {
  CATALOG_SERVICE_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_SERVICE_VIEWS,
  catalogServiceColumns,
  type CatalogServiceRow,
} from "./catalog-service-database"
import { itemSaveError, shopPriceRule } from "./catalog-utils"
import { ProductSpecificationAdd } from "./product-detail-fields"
import {
  MAX_SPECIFICATIONS,
  useProductSave,
  useProductSpecificationSave,
} from "./product-save"

/*
 * A brand's, product's and item's details as the shared database property
 * list (`DatabaseProperties`), like a customer's: the register's own
 * columns, each read as text until it is pressed, held and moved, renamed
 * or hidden, in the register's own views, so a change here is the table's
 * too. The record's cells save in place where the person may change them
 * (`canWrite`, and `canSetCost` for the owner's cost price); a product's
 * specifications are its own added properties ("Add a property").
 */

type Cell<R> = DatabaseColumn<R>["cell"]

/** The register's columns with this record's own cells in place. */
function withCells<R>(
  columns: readonly DatabaseColumn<R>[],
  cells: Partial<Record<string, Cell<R>>>
): DatabaseColumn<R>[] {
  return columns.map((column) => {
    const cell = cells[column.id]
    return cell ? { ...column, cell } : column
  })
}

/** A property the register has no column for. */
function ownColumn<R>(
  id: string,
  label: string,
  icon: DatabaseColumn<R>["icon"],
  cell: Cell<R>
): DatabaseColumn<R> {
  return { id, label, icon, width: 160, value: () => null, cell }
}

function required(value: string, problem: string) {
  if (!value) throw new Error(problem)
  return value
}

/** A brand typed before brands were managed: shown until one is chosen. */
const LEGACY_BRAND = "__legacy__"

/** Where a menu item is made, in the shop's words (owner decision D5). */
const STATION_OPTIONS: readonly { value: ProductStation; label: string }[] = [
  { value: "none", label: "None" },
  { value: "bar", label: "Bar" },
  { value: "kitchen", label: "Kitchen" },
  { value: "counter", label: "Counter" },
]

/**
 * What a product shares with its items, as cells and added properties:
 * brand, category, one property per specification and the notes.
 */
function useProductProperties<R>(
  product: Product | undefined,
  canWrite: boolean
): {
  cells: Partial<Record<string, Cell<R>>>
  columns: DatabaseColumn<R>[]
  addNew: { label: string; onSelect: () => void } | undefined
  adding: ReactNode
} {
  const save = useProductSave(product?.id)
  const saveSpecifications = useProductSpecificationSave(product)
  const [adding, setAdding] = useState(false)
  // A café's menu item may have no brand, and has an Arabic name, a
  // station and Sold out (owner decision D5).
  const { brandOptional, menuCatalog } = useShop().type
  const brands = useQuery({
    queryKey: keys.brands,
    queryFn: fetchBrands,
    enabled: canWrite && Boolean(product),
  })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: canWrite && Boolean(product),
  })
  if (!product)
    return { cells: {}, columns: [], addNew: undefined, adding: null }

  const brandId = product.brand_id ?? ""
  const brandName = productBrandName(product)
  // An archived brand stays a choice while this product still uses it.
  const brandOptions = [
    ...(brandOptional ? [{ value: "", label: "No brand" }] : []),
    ...(!brandId && brandName
      ? [{ value: LEGACY_BRAND, label: brandName }]
      : []),
    ...(brands.data ?? [])
      .filter((brand) => brand.is_active || brand.id === brandId)
      .map((brand) => ({ value: brand.id, label: brand.name })),
    ...(brandId && !brands.data ? [{ value: brandId, label: brandName }] : []),
  ]
  const categoryId = product.category_id ?? ""
  const categoryOptions = [
    { value: "", label: "No category" },
    ...(categories.data ?? [])
      .filter((category) => category.is_active || category.id === categoryId)
      .map((category) => ({ value: category.id, label: category.name })),
    ...(categoryId && !categories.data
      ? [{ value: categoryId, label: product.category_name ?? "" }]
      : []),
  ]
  const attributes = product.attributes

  return {
    cells: {
      brand: (_row, wrapped) => (
        <DatabaseSelectCell
          value={brandId || (brandName ? LEGACY_BRAND : "")}
          label="Brand"
          options={brandOptions}
          wrapped={wrapped}
          onSave={
            canWrite
              ? (next) =>
                  next === LEGACY_BRAND
                    ? undefined
                    : save({ brand_id: next || null })
              : undefined
          }
        />
      ),
      category: (_row, wrapped) => (
        <DatabaseSelectCell
          value={categoryId}
          label="Category"
          options={categoryOptions}
          wrapped={wrapped}
          onSave={
            canWrite ? (next) => save({ category_id: next || null }) : undefined
          }
        />
      ),
    },
    columns: [
      ...attributes.map((attribute) =>
        ownColumn<R>(
          `spec:${attribute.name}`,
          attribute.name,
          propertyIcon(attribute.name),
          (_row, wrapped) => (
            <DatabaseTextCell
              value={attribute.value}
              label={attribute.name}
              wrapped={wrapped}
              placeholder="Clear to remove"
              // Cleared, the specification leaves the product. The change
              // is applied by name to the latest saved list at send time,
              // so a quick edit to another specification is never lost.
              onSave={
                canWrite
                  ? (next) =>
                      saveSpecifications((current) =>
                        next
                          ? current.map((entry) =>
                              entry.name === attribute.name
                                ? { ...entry, value: next }
                                : entry
                            )
                          : current.filter(
                              (entry) => entry.name !== attribute.name
                            )
                      )
                  : undefined
              }
            />
          )
        )
      ),
      ...(menuCatalog
        ? [
            ownColumn<R>(
              "local_name",
              "Arabic name",
              TranslateIcon,
              (_row, wrapped) => (
                <DatabaseTextCell
                  value={product.local_name ?? ""}
                  label="Arabic name"
                  wrapped={wrapped}
                  onSave={
                    canWrite
                      ? (next) => {
                          if (next.length > 200)
                            throw new Error(
                              "A name can have at most 200 characters."
                            )
                          return save({ local_name: next || null })
                        }
                      : undefined
                  }
                />
              )
            ),
            ownColumn<R>("station", "Station", ChefHatIcon, (_row, wrapped) => (
              <DatabaseSelectCell
                value={product.station ?? "none"}
                label="Station"
                options={STATION_OPTIONS}
                wrapped={wrapped}
                onSave={
                  canWrite
                    ? (next) => save({ station: next as ProductStation })
                    : undefined
                }
              />
            )),
            ownColumn<R>("sold_out", "Sold out", CancelCircleIcon, () => (
              <DatabaseCheckboxCell
                value={product.sold_out ?? false}
                label="Sold out"
                onSave={
                  canWrite ? (next) => save({ sold_out: next }) : undefined
                }
              />
            )),
          ]
        : []),
      ownColumn<R>("notes", "Notes", Note01Icon, () => (
        <DatabaseTextCell
          value={product.notes}
          label="Notes"
          wrapped
          onSave={
            canWrite
              ? (next) => {
                  if (next.length > 2000)
                    throw new Error("Notes can have at most 2000 characters.")
                  return save({ notes: next })
                }
              : undefined
          }
        />
      )),
    ],
    addNew:
      canWrite && attributes.length < MAX_SPECIFICATIONS
        ? { label: "New specification", onSelect: () => setAdding(true) }
        : undefined,
    adding: adding ? (
      <ProductSpecificationAdd
        product={product}
        onDone={() => setAdding(false)}
      />
    ) : null,
  }
}

// ---------------------------------------------------------------------------
// Item

/** Saves only the changed item field; the server keeps the rest. */
function useItemFieldSave(variant: Variant) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  return async (patch: Parameters<typeof updateVariant>[1]) => {
    try {
      await businessAction(() => updateVariant(variant.id, patch))
    } catch (error) {
      throw itemSaveError(error)
    }
    // The till keeps its own copy of the items (name, price, barcode).
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.variants }),
      client.invalidateQueries({ queryKey: keys.sellVariants }),
      // A lookup on another record may show the item's name.
      client.invalidateQueries({ queryKey: keys.allCustomProperties }),
    ])
  }
}

/** An empty cost clears it; otherwise a shop amount above zero. */
function costProblem(value: string): string | undefined {
  if (!value.trim()) return undefined
  const amount = parseStaffMoney(value)
  return amount && moneyPositive(amount)
    ? undefined
    : `Enter a cost above zero, ${shopPriceRule()}.`
}

/** Matches the backend barcode rule: 1–80 characters, no control characters. */
function barcodeProblem(value: string): string | undefined {
  if (value.length > 80) return "A barcode can have at most 80 characters."
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what the rule rejects
  if (/[\u0000-\u001f\u007f]/.test(value))
    return "This barcode has characters a scanner can’t send. Scan it again."
  return undefined
}

/**
 * An item's properties: its name, codes, cost, unit and status change in
 * place; its product's brand, category, specifications and notes change
 * the product for every item of it. Selling price is managed under
 * pricing, and tracking is fixed once the item exists.
 */
export function ItemProperties({
  variant,
  product,
  canWrite,
  canSetCost,
}: {
  variant: Variant
  product: Product | undefined
  canWrite: boolean
  canSetCost: boolean
}) {
  const client = useQueryClient()
  const views = useDatabaseViews(
    CATALOG_ITEM_VIEWS_STORAGE_KEY,
    DEFAULT_CATALOG_ITEM_VIEWS,
    "brand"
  )
  const save = useItemFieldSave(variant)
  const shared = useProductProperties<CatalogItemRow>(product, canWrite)
  const counted = variant.tracking_mode === "quantity"
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
    enabled: canWrite && counted,
  })
  const unitId = variant.base_unit_id ?? ""
  const unitOptions = [
    ...(baseUnits.data ?? [])
      .filter((unit) => unit.is_active || unit.id === unitId)
      .map((unit) => ({ value: unit.id, label: unit.name })),
    ...(unitId && !baseUnits.data
      ? [{ value: unitId, label: variant.base_unit_name || "Unit" }]
      : []),
  ]

  async function saveBarcode(next: string) {
    const problem = barcodeProblem(next)
    if (problem) throw new Error(problem)
    return save({ barcode: next || null })
  }

  const barcodeNow = useRef(variant.barcode)
  useEffect(() => {
    barcodeNow.current = variant.barcode
  }, [variant.barcode])

  /** The camera saves at once, so it says so and offers the old one back. */
  async function scanBarcode(code: string, before: string | null) {
    if (isValidImei(code)) {
      toast.error("That is one device’s IMEI, not the item’s barcode.")
      return
    }
    const failed = (error: unknown) => toast.error(errorMessage(error))
    try {
      await saveBarcode(code)
      toast.success(`Barcode ${code} saved.`, {
        action: {
          label: "Undo",
          onClick: () => {
            // Never puts the old one over a barcode changed since.
            if (barcodeNow.current === code)
              void saveBarcode(before ?? "").catch(failed)
          },
        },
      })
    } catch (error) {
      failed(error)
    }
  }

  const shop = useShop()
  const devices = shop.features.device_identity
  const [title, ...rest] = catalogItemColumns({ cost: true, devices })
  const columns: DatabaseColumn<CatalogItemRow>[] = [
    title,
    ownColumn("item_name", "Name", TextIcon, (row, wrapped) => (
      <DatabaseTextCell
        value={row.name}
        label="Name"
        wrapped={wrapped}
        onSave={
          canWrite
            ? (next) => save({ name: required(next, "Enter the item name.") })
            : undefined
        }
      />
    )),
    // What sets this item apart from the product's others: Size, Color.
    ...(variant.variation_values ?? []).map((value, index, values) => {
      const name = product?.variation_names?.[index] ?? `Variation ${index + 1}`
      return ownColumn<CatalogItemRow>(
        `variation:${index}`,
        name,
        propertyIcon(name),
        (_row, wrapped) => (
          <DatabaseTextCell
            value={value}
            label={name}
            wrapped={wrapped}
            onSave={
              canWrite
                ? (next) =>
                    save({
                      variation_values: values.with(
                        index,
                        required(next, `Enter the ${name.toLowerCase()}.`)
                      ),
                    })
                : undefined
            }
          />
        )
      )
    }),
    ...withCells(rest, {
      ...shared.cells,
      sku: (row, wrapped) => (
        <DatabaseTextCell
          value={row.sku}
          label="Item code"
          wrapped={wrapped}
          onSave={
            canWrite
              ? (next) => save({ sku: required(next, "Enter an item code.") })
              : undefined
          }
        />
      ),
      barcode: (row, wrapped) => (
        <div className="flex min-w-0 flex-1 items-center">
          <DatabaseTextCell
            value={row.barcode ?? ""}
            label="Barcode"
            scanned
            wrapped={wrapped}
            onSave={canWrite ? saveBarcode : undefined}
          />
          {canWrite ? (
            <ScanCameraButton
              label="Scan barcode with camera"
              title="Scan barcode"
              description="Point the camera at the barcode on the box. It is saved to this item."
              onScan={(code) => void scanBarcode(code, row.barcode)}
              button={<DatabaseBarButton />}
            />
          ) : null}
        </div>
      ),
      // The owner's reference cost: every role sees it, only the owner
      // changes it, and the books keep the real purchase cost.
      cost: (row) => (
        <DatabaseMoneyCell
          value={row.reference_cost ?? ""}
          label="Cost price"
          onSave={
            canSetCost
              ? (next) => {
                  const problem = costProblem(next)
                  if (problem) throw new Error(problem)
                  return save({
                    reference_cost: next ? parseStaffMoney(next) : null,
                  })
                }
              : undefined
          }
        />
      ),
      // Once the item has stock or sales history the server keeps the
      // unit and says why.
      ...(counted
        ? {
            unit: (row: CatalogItemRow, wrapped: boolean) => (
              <DatabaseSelectCell
                value={row.base_unit_id ?? ""}
                label="Unit"
                options={unitOptions}
                wrapped={wrapped}
                onSave={
                  canWrite
                    ? async (next) => {
                        await save({ base_unit_id: next })
                        await client.invalidateQueries({
                          queryKey: keys.catalogUnitProfiles,
                        })
                      }
                    : undefined
                }
              />
            ),
          }
        : {}),
      status: (row, wrapped) => (
        <RecordStatusCell
          active={row.is_active}
          canEdit={canWrite}
          name={row.name}
          archiveEffect="It leaves Sell and the catalog lists. Its history stays."
          wrapped={wrapped}
          onChange={(active) => save({ is_active: active })}
        />
      ),
    }),
    ownColumn("condition", "Condition", StarIcon, (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {staffLabel(row.condition_default)}
      </DatabaseReadCell>
    )),
    // A menu item made when it sells holds no stock (owner decision D1).
    // The server refuses the switch while stock, holds or batches remain.
    // "Made fresh": two words fit the 120px phone label column (DESIGN.md).
    ...(shop.type.menuCatalog && counted
      ? [
          ownColumn<CatalogItemRow>(
            "made_to_order",
            "Made fresh",
            CookingPotIcon,
            () => (
              <DatabaseCheckboxCell
                value={variant.stock_mode === "made_to_order"}
                label="Made fresh"
                onSave={
                  canWrite
                    ? (next) =>
                        save({ stock_mode: next ? "made_to_order" : "counted" })
                    : undefined
                }
              />
            )
          ),
        ]
      : []),
    ...shared.columns,
  ]
  // The shop's own item properties follow the built-in ones.
  const custom = useCustomProperties({
    kind: "catalog_item",
    columns,
    rowId: catalogItemRowId,
    canWrite,
  })

  return (
    <div className="flex flex-col gap-2">
      <DatabaseProperties
        row={{ ...variant, product }}
        columns={custom.columns}
        views={views}
        label="Item details"
        idPrefix="item-properties"
        addNew={[shared.addNew, custom.addNew]}
      />
      {shared.adding}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Product

/** The Products columns that only an item row fills. */
const ITEM_ONLY_COLUMNS = ["code", "barcode", "cost"]

/** A product's properties: name, brand, category, status, specifications. */
export function ProductProperties({
  summary,
  canWrite,
  nameInTitle = false,
}: {
  summary: ProductSummary
  canWrite: boolean
  /** The page's large title already shows and changes the name. */
  nameInTitle?: boolean
}) {
  const product = summary.product
  const views = useDatabaseViews(
    CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
    DEFAULT_CATALOG_PRODUCT_VIEWS,
    "brand"
  )
  const save = useProductSave(product.id)
  const shared = useProductProperties<CatalogProductRow>(product, canWrite)
  const [title, ...rest] = catalogProductColumns({ cost: false }).filter(
    (column) => !ITEM_ONLY_COLUMNS.includes(column.id)
  )
  const name = nameInTitle
    ? []
    : [
        ownColumn<CatalogProductRow>(
          "product_name",
          "Name",
          TextIcon,
          (_row, wrapped) => (
            <DatabaseTextCell
              value={product.name}
              label="Name"
              wrapped={wrapped}
              onSave={
                canWrite
                  ? (next) =>
                      save({
                        name: required(next, "Enter the product name."),
                      })
                  : undefined
              }
            />
          )
        ),
      ]
  const columns: DatabaseColumn<CatalogProductRow>[] = [
    title,
    ...name,
    ...withCells(rest, {
      ...shared.cells,
      status: (_row, wrapped) => (
        <RecordStatusCell
          active={product.is_active}
          canEdit={canWrite}
          name={product.name}
          archiveEffect="Its items leave Sell and the catalog lists. Their stock and history stay."
          wrapped={wrapped}
          onChange={(active) => save({ is_active: active })}
        />
      ),
    }),
    ...shared.columns,
  ]
  // The shop's own product properties follow the built-in ones, as on the
  // register and an item's page.
  const custom = useCustomProperties({
    kind: "catalog_product",
    columns,
    rowId: (row: CatalogProductRow) =>
      row.kind === "product" ? row.summary.id : "",
    canWrite,
    editable: (row) => row.kind === "product",
  })
  return (
    <div className="flex flex-col gap-2">
      <DatabaseProperties
        row={productRowOf(summary)}
        columns={custom.columns}
        views={views}
        label="Product details"
        idPrefix="product-properties"
        addNew={[shared.addNew, custom.addNew]}
      />
      {shared.adding}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Brand

/** A brand's properties: its name and status change in place. */
export function BrandProperties({
  row,
  canWrite,
  save,
  nameInTitle = false,
}: {
  row: CatalogBrandRow
  canWrite: boolean
  /** The page's large title already shows and changes the name. */
  nameInTitle?: boolean
  save: (
    brand: Brand,
    patch: { name?: string; is_active?: boolean }
  ) => Promise<unknown>
}) {
  const brand = row.brand
  const views = useDatabaseViews(
    CATALOG_BRAND_VIEWS_STORAGE_KEY,
    DEFAULT_CATALOG_BRAND_VIEWS,
    "status"
  )
  const [title, ...rest] = catalogBrandColumns()
  const name = nameInTitle
    ? []
    : [
        ownColumn<CatalogBrandRow>(
          "brand_name",
          "Name",
          TextIcon,
          (_row, wrapped) => (
            <DatabaseTextCell
              value={brand.name}
              label="Name"
              wrapped={wrapped}
              onSave={
                canWrite
                  ? (next) =>
                      save(brand, {
                        name: required(next, "Enter the brand name."),
                      })
                  : undefined
              }
            />
          )
        ),
      ]
  const columns: DatabaseColumn<CatalogBrandRow>[] = [
    title,
    ...name,
    ...withCells(rest, {
      status: (_row, wrapped) => (
        <RecordStatusCell
          active={brand.is_active}
          canEdit={canWrite}
          name={brand.name}
          archiveEffect="New products can’t choose it. Its products stay as they are."
          inactiveLabel="Inactive"
          wrapped={wrapped}
          onChange={(active) => save(brand, { is_active: active })}
        />
      ),
    }),
  ]
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Brand details"
      idPrefix="brand-properties"
    />
  )
}

// ---------------------------------------------------------------------------
// Service

/**
 * A service fee's details: the Services register's columns. Its name,
 * notes and status save in place; its price only shows and is set in
 * Pricing. `omit` leaves out columns the page shows elsewhere.
 */
export function ServiceProperties({
  service,
  canWrite,
  save,
  nameInTitle = false,
  omit = [],
}: {
  service: Service
  canWrite: boolean
  /** The page's large title already shows and changes the name. */
  nameInTitle?: boolean
  omit?: readonly string[]
  save: (patch: {
    name?: string
    notes?: string
    is_active?: boolean
  }) => Promise<unknown>
}) {
  const views = useDatabaseViews(
    CATALOG_SERVICE_VIEWS_STORAGE_KEY,
    DEFAULT_CATALOG_SERVICE_VIEWS,
    "status"
  )
  const [title, ...rest] = catalogServiceColumns()
  const name = nameInTitle
    ? []
    : [
        ownColumn<CatalogServiceRow>(
          "service_name",
          "Name",
          TextIcon,
          (_row, wrapped) => (
            <DatabaseTextCell
              value={service.name}
              label="Name"
              wrapped={wrapped}
              onSave={
                canWrite
                  ? (next) =>
                      save({
                        name: required(next, "Enter the service name."),
                      })
                  : undefined
              }
            />
          )
        ),
      ]
  const columns: DatabaseColumn<CatalogServiceRow>[] = [
    title,
    ...name,
    ...withCells(
      rest.filter((column) => !omit.includes(column.id)),
      {
        notes: () => (
          <DatabaseTextCell
            value={service.notes}
            label="Notes"
            wrapped
            onSave={
              canWrite
                ? (next) => {
                    if (next.length > 2000)
                      throw new Error("Notes can have at most 2000 characters.")
                    return save({ notes: next })
                  }
                : undefined
            }
          />
        ),
        status: (_row, wrapped) => (
          <RecordStatusCell
            active={service.is_active}
            canEdit={canWrite}
            name={service.name}
            archiveEffect="It leaves Sell. Its past sales stay."
            inactiveLabel="Inactive"
            wrapped={wrapped}
            onChange={(active) => save({ is_active: active })}
          />
        ),
      }
    ),
  ]
  return (
    <DatabaseProperties
      row={service}
      columns={columns}
      views={views}
      label="Service details"
      idPrefix="service-properties"
    />
  )
}
