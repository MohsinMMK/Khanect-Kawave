import { useState, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  CatalogCodeLookup,
  DeviceView,
  LookedUpProduct,
  Role,
  Service,
  Variant,
  VariantImage,
  VariantStock,
  VariantUnitProfile,
} from "@/lib/types"

import type { CustomProperty } from "@/lib/custom-properties"

import type { CatalogFilters } from "./catalog-search"
import { CatalogWorkspace } from "./catalog-workspace"
import { openToolbarSearch } from "@/test/toolbar-search"

const authState = { role: "accountant" as Role }

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  message: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: toasts }))

// jsdom can't draw pictures, so a scan's photo compresses to fixed bytes.
const compress = vi.hoisted(() => ({
  compressProductPhoto: vi.fn(async () => ({
    bytes_base64: "cGhvdG8=",
    mime: "image/webp",
  })),
}))
vi.mock("@/lib/image-compress", () => compress)

// The camera reads a phone's box label: its barcode and IMEI 1.
vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onLabel,
    onOpenChange,
  }: {
    onLabel?: (codes: { kind: string; value: string }[]) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onLabel?.([
          { kind: "imei", value: "490154203237518" },
          { kind: "barcode", value: "8806095299525" },
        ])
        onOpenChange(false)
      }}
    >
      Read test box label
    </button>
  ),
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

// The item sheet's links are router links; render them as plain anchors
// whose address carries their search, without a router.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    to,
    search,
    ...props
  }: {
    children: ReactNode
    to: string
    search?: Record<string, string | boolean>
  } & Omit<ComponentPropsWithoutRef<"a">, "href">) => {
    const query = new URLSearchParams(
      Object.entries(search ?? {}).map(([key, value]) => [key, String(value)])
    ).toString()
    return (
      <a href={query ? `${to}?${query}` : to} {...props}>
        {children}
      </a>
    )
  },
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  authState.role = "accountant"
  for (const toast of Object.values(toasts)) toast.mockClear()
  compress.compressProductPhoto.mockClear()
  try {
    window.localStorage.clear()
  } catch {
    // Storage can be unavailable; the registers fall back to defaults.
  }
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** Opens another catalog register from More → Show in the title band. */
async function openView(
  user: ReturnType<typeof userEvent.setup>,
  name: "Products" | "Brands" | "Categories" | "Items" | "Services"
) {
  await user.click(
    await screen.findByRole("button", { name: "More catalog actions" })
  )
  const show = await screen.findByRole("menuitem", { name: "Show" })
  show.focus()
  await user.keyboard("{ArrowRight}")
  await user.click(await screen.findByRole("menuitem", { name }))
}

/** Add item, then its type (Device, Accessory or Service) in the Type row. */
async function startAddItem(
  user: ReturnType<typeof userEvent.setup>,
  kind: RegExp
) {
  await user.click(await screen.findByRole("button", { name: "Add item" }))
  const type = await screen.findByRole("combobox", { name: "Type" })
  if (kind.test(type.textContent ?? "")) return
  await user.click(type)
  await user.click(await screen.findByRole("option", { name: kind }))
}

async function chooseProduct(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp
) {
  // A new item starts as a new product; the search is one click away.
  if (!screen.queryByRole("combobox", { name: "Product" })) {
    await user.click(
      screen.getByRole("button", { name: "Choose an existing product" })
    )
    // The search takes the cursor, so typing goes there.
    expect(screen.getByRole("combobox", { name: "Product" })).toHaveFocus()
  }
  await user.click(screen.getByRole("combobox", { name: "Product" }))
  await user.click(await screen.findByRole("option", { name }))
}

/** The shop barcode Add item makes, as its row reads. */
function shopBarcodeLine() {
  return screen.getByLabelText("Shop barcode", { selector: "output" })
}

/** The item code Add item makes (the register's column shares the words). */
function itemCodeLine() {
  return screen.getByLabelText("Item code", { selector: "output" })
}

/** Adds one of Add item's rarely needed rows from "Add a property". */
async function addProperty(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  await user.click(screen.getByRole("button", { name: "Add a property" }))
  await user.click(await screen.findByRole("menuitem", { name }))
}

/**
 * The catalog on its Products register (`view=products`); the default
 * Catalog tree loads by page and is covered in `catalog-tree-database`.
 */
function ProductsCatalog() {
  const [filters, setFilters] = useState<CatalogFilters>({ view: "products" })
  return (
    <CatalogWorkspace
      filters={filters}
      onFiltersChange={(patch) =>
        setFilters((current) => ({ ...current, ...patch }))
      }
    />
  )
}

function renderCatalog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ProductsCatalog />
    </QueryClientProvider>
  )
}

type CatalogProductFixture = {
  id: string
  name: string
  brand: string
  brand_id?: string | null
  brand_name?: string | null
  brand_has_logo?: boolean
  category_id: string | null
  category_name: string | null
  attributes: { name: string; value: string }[]
  notes: string
  is_active: boolean
}

const catalogProducts: CatalogProductFixture[] = [
  {
    id: "product-iphone",
    name: "iPhone 15",
    brand: "Apple",
    category_id: "category-phones",
    category_name: "Phones",
    attributes: [
      { name: "Color", value: "Midnight" },
      { name: "Storage family", value: "Pro" },
    ],
    notes: "",
    is_active: true,
  },
  {
    id: "product-galaxy",
    name: "Galaxy S24",
    brand: "Samsung",
    category_id: "category-phones",
    category_name: "Phones",
    attributes: [],
    notes: "",
    is_active: false,
  },
  {
    id: "product-case",
    name: "Clear phone case",
    brand: "",
    category_id: "category-accessories",
    category_name: "Accessories",
    attributes: [{ name: "Material", value: "TPU" }],
    notes: "",
    is_active: true,
  },
]

const catalogVariants: Variant[] = [
  {
    id: "variant-iphone-black",
    product_id: "product-iphone",
    sku: "IP15-128-BLK",
    barcode: "0123456789012",
    name: "128 GB Black",
    tracking_mode: "serialized",
    condition_default: "new",
    required_identifier_kind: "imei",
    base_selling_price: null,
    trim_id: null,
    trim_name: null,
    is_active: true,
  },
  {
    id: "variant-case-clear",
    product_id: "product-case",
    sku: "CASE-CLEAR",
    barcode: null,
    name: "Clear",
    tracking_mode: "quantity",
    condition_default: "new",
    required_identifier_kind: null,
    base_unit_id: "unit-each",
    base_unit_name: "Each",
    base_unit_symbol: "ea",
    base_selling_price: null,
    trim_id: null,
    trim_name: null,
    is_active: true,
  },
]

const catalogBaseUnits = [
  { id: "unit-each", name: "Each", symbol: "ea", is_active: true },
]

const catalogUnitProfiles: VariantUnitProfile[] = catalogVariants.map(
  (variant) => ({
    variant_id: variant.id,
    tracking_mode: variant.tracking_mode,
    base_unit_id: variant.base_unit_id ?? null,
    base_unit_name: variant.base_unit_name ?? null,
    base_unit_symbol: variant.base_unit_symbol ?? null,
    stock_precision_class:
      variant.tracking_mode === "quantity" ? ("whole" as const) : null,
    configuration_version: variant.tracking_mode === "quantity" ? 1 : 0,
    status:
      variant.tracking_mode === "quantity"
        ? ("configured" as const)
        : ("legacy_unconfigured" as const),
    packs: [],
  })
)

catalogUnitProfiles.find(
  (profile) => profile.variant_id === "variant-case-clear"
)!.packs = [
  {
    id: "pack-box-v1",
    pack_key: "pack-box",
    variant_id: "variant-case-clear",
    version: 1,
    name: "Box",
    symbol: "box",
    stock_numerator: "12",
    stock_denominator: "1",
    is_active: true,
    superseded_by_id: null,
  },
]

const emptyVariantStock: VariantStock = {
  variant_id: "variant-case-clear",
  base_unit_symbol: "ea",
  total: "0.0000",
  in_transit: "0.0000",
  locations: [],
}

/** A look-up answer; the merge details default to none. */
type LookupReply = Omit<
  CatalogCodeLookup,
  "sources" | "filled" | "alternatives" | "photos"
> &
  Partial<CatalogCodeLookup>

const noMergeDetails = {
  sources: [],
  filled: [],
  alternatives: [],
  photos: [],
} satisfies Partial<CatalogCodeLookup>

/** An answer merged from Open Icecat and the TAC database, with a photo. */
const mergedGalaxyLookup: LookupReply = {
  source: "icecat",
  source_name: "Open Icecat",
  variant_ids: [],
  product: {
    brand: "Samsung",
    name: "Galaxy S25",
    title: "Samsung Galaxy S25",
    kind: "device",
    category: "Mobile Phones",
    color: "Navy",
    storage: "128 GB",
    memory: "12 GB",
    specifications: [
      { name: "Display", value: "6.2 in" },
      { name: "Bluetooth", value: "5.4" },
    ],
  },
  sources: [
    { id: "icecat", name: "Open Icecat" },
    { id: "tac_file", name: "the TAC database" },
  ],
  filled: [
    { field: "brand", source: "tac_file" },
    { field: "name", source: "icecat" },
    { field: "category", source: "icecat" },
    { field: "memory", source: "icecat" },
    { field: "storage", source: "icecat" },
    { field: "color", source: "icecat" },
    { field: "specification", name: "Display", source: "icecat" },
    { field: "specification", name: "Bluetooth", source: "tac_file" },
  ],
  alternatives: [
    { field: "color", value: "Icy Blue", source: "tac_file" },
    { field: "color", value: "navy", source: "tac_file" },
  ],
  photos: [{ url: "https://images.icecat.biz/img/s25.jpg", source: "icecat" }],
}

/** The scan result's rows as "Label: value · Source". */
function scanResultRows(panel: HTMLElement) {
  return [...panel.querySelectorAll("dt")].map(
    (term) =>
      `${term.textContent}: ${term.nextElementSibling?.firstElementChild?.textContent ?? ""}`
  )
}

function stubCatalog({
  products = catalogProducts,
  variants = catalogVariants,
  units = catalogBaseUnits,
  brands = [],
  stock = emptyVariantStock,
  devices = [],
  lookup = () => null,
  images = [],
  failWrite = () => null,
  itemProperties = [],
  productProperties = [],
}: {
  products?: typeof catalogProducts
  variants?: typeof catalogVariants
  units?: typeof catalogBaseUnits
  brands?: { id: string; name: string; has_logo: boolean; is_active: boolean }[]
  stock?: VariantStock
  /** The shop's devices, for scan to fill. */
  devices?: DeviceView[]
  /**
   * An outside source's answer to a code look-up, or null for none. Shop
   * matches by model code come from `devices`, as on the server.
   */
  lookup?: (body: { barcode?: string; tac?: string }) => LookupReply | null
  /** Every item's photos. */
  images?: VariantImage[]
  /** Returns a response to fail a write at this path, or null to accept it. */
  failWrite?: (path: string, body: unknown) => Response | null
  /** The shop's own item properties. */
  itemProperties?: CustomProperty[]
  /** The shop's own product properties. */
  productProperties?: CustomProperty[]
} = {}) {
  const writes: CatalogWrite[] = []
  // Accepted writes show up in later reads, as they would from the API.
  const served = {
    products: [...products],
    variants: [...variants],
    brands: [...brands],
    services: [] as Service[],
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      if (method === "POST" && url.endsWith("/api/catalog/lookup")) {
        const body = JSON.parse(
          typeof init?.body === "string" ? init.body : "{}"
        ) as {
          barcode?: string
          tac?: string
        }
        const tac = body.tac
        const sameModel = tac
          ? devices
              .filter((device) =>
                device.identifiers.some((entry) => entry.value.startsWith(tac))
              )
              .map((device) => device.variant_id)
          : []
        if (sameModel.length > 0)
          return json({
            source: "shop",
            source_name: "shop records",
            variant_ids: [...new Set(sameModel)],
            product: null,
            ...noMergeDetails,
          })
        return json({
          ...noMergeDetails,
          ...(lookup(body) ?? {
            source: null,
            source_name: null,
            variant_ids: [],
            product: null,
          }),
        })
      }
      if (url.includes("/api/catalog/lookup/photo"))
        return new Response(new Blob(["photo"], { type: "image/jpeg" }), {
          headers: { "Content-Type": "image/jpeg" },
        })
      if (method !== "GET") {
        const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : null
        writes.push({ method, path, body })
        const failure = failWrite(path, body)
        if (failure) return failure
        return acceptCatalogWrite(served, path, body)
      }
      // The shop has only the properties a test gives it.
      if (url.includes("/api/custom-properties?"))
        return json({
          properties: url.includes("record_kind=catalog_item")
            ? itemProperties
            : url.includes("record_kind=catalog_product")
              ? productProperties
              : [],
          values: {},
          records: {},
          back_links: [],
          system_links: [],
          stamps: {},
          labels: {},
        })
      if (url.endsWith("/api/products")) return json(served.products)
      if (url.endsWith("/api/brands")) return json(served.brands)
      if (url.endsWith("/suppliers"))
        return json([
          {
            supplier_id: "supplier-1",
            supplier_name: "QA Supplier",
            receipt_count: 2,
            last_received_at: "2026-09-29T22:09:00Z",
          },
        ])
      if (url.endsWith("/images"))
        return json(images.filter((image) => url.includes(image.variant_id)))
      if (url.endsWith("/trims")) return json([])
      if (url.endsWith("/stock")) return json(stock)
      if (url.includes("/api/variants")) return json(served.variants)
      if (url.endsWith("/api/catalog/categories"))
        return json([
          { id: "category-phones", name: "Phones", is_active: true },
          { id: "category-accessories", name: "Accessories", is_active: true },
        ])
      if (url.endsWith("/api/catalog/base-units")) return json(units)
      if (url.endsWith("/api/catalog/unit-profiles"))
        return json(catalogUnitProfiles)
      if (url.endsWith("/api/services")) return json(served.services)
      if (url.includes("/api/devices")) {
        const imei = new URL(url, "http://localhost").searchParams.get("imei")
        return json(
          devices.filter((device) =>
            device.identifiers.some((identifier) => identifier.value === imei)
          )
        )
      }
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return writes
}

type CatalogWrite = {
  method: string
  path: string
  body: Record<string, unknown> | null
}

function acceptCatalogWrite(
  served: {
    products: CatalogProductFixture[]
    variants: Variant[]
    brands: {
      id: string
      name: string
      has_logo: boolean
      is_active: boolean
    }[]
    services: Service[]
  },
  path: string,
  body: Record<string, unknown> | null
): Response {
  if (path === "/api/services") {
    const service: Service = {
      id: "service-new",
      name: typeof body?.name === "string" ? body.name : "",
      notes: "",
      base_selling_price: null,
      is_active: true,
    }
    served.services.push(service)
    return json(service, 201)
  }
  if (path === "/api/products") {
    const product: CatalogProductFixture = {
      id: "product-new",
      name: typeof body?.name === "string" ? body.name : "",
      brand: "",
      brand_id: typeof body?.brand_id === "string" ? body.brand_id : null,
      brand_name:
        served.brands.find((brand) => brand.id === body?.brand_id)?.name ??
        null,
      category_id: null,
      category_name: null,
      attributes: [],
      notes: "",
      is_active: true,
    }
    served.products.push(product)
    return json(product, 201)
  }
  const productPath = /^\/api\/products\/([^/]+)$/.exec(path)
  if (productPath) {
    const product = served.products.find((entry) => entry.id === productPath[1])
    if (!product)
      return json({ error: { code: "not_found", message: path } }, 404)
    const categoryId =
      typeof body?.category_id === "string" ? body.category_id : null
    Object.assign(product, {
      category_id: categoryId,
      category_name: categoryId === "category-phones" ? "Phones" : null,
    })
    return json(product)
  }
  const variantPath = /^\/api\/products\/([^/]+)\/variants$/.exec(path)
  if (variantPath) {
    const variant = {
      id: "variant-new",
      product_id: variantPath[1],
      base_selling_price: null,
      trim_id: null,
      trim_name: null,
      is_active: true,
      ...body,
    } as Variant
    served.variants.push(variant)
    return json(variant, 201)
  }
  const imagePath = /^\/api\/variants\/([^/]+)\/images$/.exec(path)
  if (imagePath)
    return json(
      {
        id: "image-new",
        variant_id: imagePath[1],
        mime: body?.mime,
        position: body?.position ?? 0,
        is_primary: body?.is_primary ?? false,
        is_active: true,
      },
      201
    )
  const pricingPath = /^\/api\/pricing\/items\/variant\/([^/]+)$/.exec(path)
  if (pricingPath) {
    served.variants = served.variants.map((variant) =>
      variant.id === pricingPath[1]
        ? {
            ...variant,
            base_selling_price:
              typeof body?.base_selling_price === "string"
                ? body.base_selling_price
                : null,
          }
        : variant
    )
    return json({})
  }
  const valuePath = /^\/api\/custom-properties\/([^/]+)\/values\/([^/]+)$/.exec(
    path
  )
  if (valuePath)
    return json({
      property_id: valuePath[1],
      record_id: valuePath[2],
      value: body?.value ?? null,
    })
  return json({ error: { code: "not_found", message: path } }, 404)
}

/** One of the shop's own item properties. */
function itemProperty(patch: Partial<CustomProperty>): CustomProperty {
  return {
    id: "property-warranty",
    record_kind: "catalog_item",
    name: "Under warranty",
    property_type: "checkbox",
    options: [],
    target_kind: null,
    position: 0,
    version: 1,
    access: { accountant: "edit", cashier: "edit" },
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...patch,
  }
}

const managedBrands = [
  { id: "brand-apple", name: "Apple", has_logo: false, is_active: true },
  { id: "brand-samsung", name: "Samsung", has_logo: false, is_active: true },
]

/** The fixtures with Apple and Samsung as managed brands. */
function withManagedBrands(products = catalogProducts) {
  return products.map((product) => ({
    ...product,
    brand_id:
      product.brand === "Apple"
        ? "brand-apple"
        : product.brand === "Samsung"
          ? "brand-samsung"
          : null,
    brand_name: product.brand || null,
  }))
}

describe("CatalogWorkspace", () => {
  it("lists products in a register and opens a product profile with its items", async () => {
    stubCatalog({
      products: withManagedBrands().map((product) =>
        product.id === "product-iphone"
          ? { ...product, brand_has_logo: true }
          : product
      ),
      brands: managedBrands,
      images: [
        {
          id: "image-back",
          variant_id: "variant-iphone-black",
          mime: "image/webp",
          position: 1,
          is_primary: false,
          is_active: true,
        },
        {
          id: "image-front",
          variant_id: "variant-iphone-black",
          mime: "image/webp",
          position: 0,
          is_primary: true,
          is_active: true,
        },
      ],
    })
    const user = userEvent.setup()
    renderCatalog()

    const table = await screen.findByRole("treegrid", { name: "All products" })
    const iphone = await within(table).findByRole("button", {
      name: /^Open iPhone 15,/,
    })
    expect(
      iphone.closest('[role="row"]')?.querySelector("img")
    ).toHaveAttribute("src", "/api/brands/brand-apple/logo")
    expect(
      within(table).getByRole("button", { name: /^Open Galaxy S24/ })
    ).toBeInTheDocument()
    expect(
      within(table).getByRole("button", { name: /^Open Clear phone case/ })
    ).toBeInTheDocument()

    // Without route filters the view tabs fall back to local state.
    await openView(user, "Items")
    const itemsRegister = await screen.findByRole("table", {
      name: "All items",
    })
    // The heading row, the two items, the New line and the footer.
    expect(within(itemsRegister).getAllByRole("row")).toHaveLength(5)
    await openView(user, "Products")
    await user.click(
      await screen.findByRole("button", { name: /^Open iPhone 15,/ })
    )
    const profile = await screen.findByRole("complementary", {
      name: "iPhone 15, product page",
    })
    const chips = within(profile).getByRole("navigation", {
      name: "Product actions",
    })
    expect(
      within(chips).getByRole("button", { name: "Add item to iPhone 15" })
    ).toBeInTheDocument()
    // The page is the shared side peek, like a customer's: one picture and
    // one name (the title, changed in place), then actions, details and the
    // items table; no tabs.
    expect(
      within(profile).getByRole("textbox", { name: "Product name" })
    ).toHaveValue("iPhone 15")
    expect(
      within(profile).queryByRole("button", { name: /^Name:/ })
    ).not.toBeInTheDocument()
    expect(
      within(profile).getByRole("button", { name: "Previous product" })
    ).toBeInTheDocument()
    expect(within(profile).queryByRole("tab")).not.toBeInTheDocument()
    // Product details are the shared property list: they read as text and
    // open in place when pressed; there is no separate edit sheet.
    expect(
      within(profile).getByRole("button", { name: "Brand: Apple" })
    ).toBeInTheDocument()
    const items = within(profile).getByRole("table", {
      name: "iPhone 15 items",
    })
    await user.click(
      within(items).getByRole("button", { name: "Open 128 GB Black" })
    )
    const item = await screen.findByRole("complementary", {
      name: "128 GB Black, item page",
    })
    // The item's page sits over the product's, which waits out of reach;
    // previous and next step through that product's items.
    expect(profile).toHaveAttribute("aria-hidden", "true")
    expect(
      within(item).getByRole("button", { name: "Next item" })
    ).toBeInTheDocument()
    // The sheet opens on a small photo with two lines beside it: the
    // product's name, then what tells this item apart.
    const photo = await within(item).findByRole("img", {
      name: "Apple iPhone 15 — 128 GB Black",
    })
    expect(photo).toHaveAttribute(
      "src",
      "/api/variants/variant-iphone-black/images/image-front"
    )
    const hero = photo.closest("[data-slot=record-photo-hero]") as HTMLElement
    expect(hero).toHaveTextContent("iPhone 15128 GB Black")
    // The photo itself opens its options; no words sit beside it.
    expect(hero).not.toHaveTextContent("Manage photos")
    await user.click(
      within(hero).getByRole("button", { name: "Photo options" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Change photo" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Remove photo" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    // The actions follow the photo, then the item's properties, and the
    // tabs come last.
    const actions = within(item).getByRole("navigation", {
      name: "Item actions",
    })
    expect(
      within(actions).getByRole("link", {
        name: "New invoice with 128 GB Black",
      })
    ).toHaveAttribute("href", "/invoices/new?item=IP15-128-BLK")
    const tabs = within(item).getByRole("tablist", { name: "Item sections" })
    expect(
      hero.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      within(item).getByText("IP15-128-BLK").compareDocumentPosition(tabs) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Stock", "Suppliers"])
  })

  it("adds a specification from the product's property list", async () => {
    const writes = stubCatalog({
      products: withManagedBrands(),
      brands: managedBrands,
    })
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", { name: /^Open iPhone 15,/ })
    )
    const profile = await screen.findByRole("complementary", {
      name: "iPhone 15, product page",
    })
    await user.click(
      within(profile).getByRole("button", { name: "Add a property" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "New specification" })
    )
    const name = await within(profile).findByRole("textbox", {
      name: "Specification name",
    })
    await waitFor(() => expect(name).toHaveFocus())
    await user.type(name, "Connector")
    await user.type(
      within(profile).getByRole("textbox", { name: "Specification value" }),
      "USB-C{Enter}"
    )
    await waitFor(() =>
      expect(
        writes.some(
          (write) =>
            write.method === "PATCH" &&
            write.path.startsWith("/api/products/") &&
            JSON.stringify(write.body).includes('"Connector"')
        )
      ).toBe(true)
    )
  })

  it("opens a product and a service on their full pages, and Back returns to the register", async () => {
    window.localStorage.setItem("kawave.catalog.product-sheet-layout", "page")
    stubCatalog({ products: withManagedBrands(), brands: managedBrands })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: /^Open iPhone 15,/ })
    )
    expect(
      await screen.findByRole("heading", { level: 1, name: "iPhone 15" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("treegrid", { name: "All products" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("navigation", { name: "Product actions" })
    ).toBeInTheDocument()
    // The details sit in the left column beside the fixed items table; the
    // page has no tabs.
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()

    const items = screen.getByRole("table", { name: "iPhone 15 items" })
    await user.click(
      within(items).getByRole("button", { name: "Open 128 GB Black" })
    )
    const item = await screen.findByRole("complementary", {
      name: "128 GB Black, item page",
    })
    expect(within(item).getByDisplayValue("IP15-128-BLK")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("complementary")).not.toBeInTheDocument()
    )

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("treegrid", { name: "All products" })
    ).toBeVisible()
    expect(
      screen.queryByRole("heading", { level: 1, name: "iPhone 15" })
    ).not.toBeInTheDocument()

    // A service opens on its full page the same way.
    cleanup()
    window.localStorage.setItem("kawave.catalog.service-sheet-layout", "page")
    stubCatalog()
    renderCatalog()

    await startAddItem(user, /Service/)
    await user.type(
      await screen.findByRole("textbox", { name: "Service name" }),
      "Screen fitting"
    )
    await user.click(screen.getByRole("button", { name: "Save service" }))
    expect(
      await screen.findByRole("heading", { level: 1, name: "Screen fitting" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(screen.getByRole("tab", { name: "Pricing" })).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
      "Screen fitting"
    )

    await user.click(screen.getByRole("button", { name: "Back" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { level: 1, name: "Screen fitting" })
      ).not.toBeInTheDocument()
    )
  })

  it("creates a product, item, price and shop barcode, then shows its profile", async () => {
    const writes = stubCatalog({ brands: [managedBrands[0]] })
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /^Device/)
    // The page's title is the new product's name.
    expect(screen.getByLabelText("Product name")).toHaveAttribute(
      "placeholder",
      "Untitled"
    )
    expect(
      screen.queryByRole("button", { name: "More details" })
    ).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("Product name"), "iPhone 16")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.type(screen.getByLabelText("Color"), "Black")
    await user.click(screen.getByLabelText("Storage"))
    await user.click(await screen.findByRole("option", { name: "256 GB" }))
    // The condition, item name and how it is recorded wait in
    // "Add a property".
    expect(screen.queryByLabelText("Condition")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Item name")).not.toBeInTheDocument()
    await addProperty(user, "Condition")
    expect(screen.getByLabelText("Condition")).toHaveTextContent("New")
    await addProperty(user, "Item name")
    expect(screen.getByLabelText("Item name")).toHaveFocus()
    expect(screen.getByLabelText("Item name")).toHaveAttribute(
      "placeholder",
      "Black · 256 GB"
    )
    await addProperty(user, "Recorded by")
    expect(screen.getByLabelText("Recorded by")).toHaveTextContent("IMEI")
    await user.type(screen.getByLabelText("Selling price"), "3499")
    // The shop barcode is made and saved without an item code to type.
    expect(
      screen.queryByRole("textbox", { name: "Item code" })
    ).not.toBeInTheDocument()
    expect(shopBarcodeLine()).toHaveTextContent("100001")
    expect(itemCodeLine()).toHaveTextContent("IP16-256-BLC")
    await user.click(screen.getByRole("button", { name: "Save item" }))

    const profile = await screen.findByRole("complementary", {
      name: "Black · 256 GB, item page",
    })
    expect(toasts.success).toHaveBeenCalledWith("Item saved.")
    expect(writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      "POST /api/products",
      "POST /api/products/product-new/variants",
      "PUT /api/pricing/items/variant/variant-new",
    ])
    expect(writes[0].body).toMatchObject({
      name: "iPhone 16",
      brand_id: "brand-apple",
      category_id: null,
    })
    expect(writes[1].body).toMatchObject({
      sku: "IP16-256-BLC",
      barcode: "100001",
      name: "Black · 256 GB",
      tracking_mode: "serialized",
      condition_default: "new",
      required_identifier_kind: "imei",
      base_unit_id: null,
    })
    expect(writes[2].body).toEqual({
      base_selling_price: "3499.00",
      group_prices: [],
    })
    expect(
      within(profile).getByRole("button", {
        name: "Add another item to iPhone 16",
      })
    ).toBeInTheDocument()

    await user.click(
      within(profile).getByRole("button", { name: "Print labels" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Product label preview" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: "Include price" })
    ).toBeChecked()
    expect(
      screen.getAllByRole("img", { name: "Barcode 100001" }).length
    ).toBeGreaterThan(0)
  })

  it("adds the shop's own item properties from Add a property and saves them with the item", async () => {
    const writes = stubCatalog({
      itemProperties: [
        itemProperty({}),
        itemProperty({
          id: "property-margin",
          name: "Margin note",
          property_type: "text",
          access: { accountant: "hidden", cashier: "edit" },
        }),
      ],
    })
    const user = userEvent.setup()
    renderCatalog()
    await startAddItem(user, /^Device/)
    await chooseProduct(user, /iPhone 15/)
    await user.type(screen.getByLabelText("Color"), "Navy")

    await user.click(screen.getByRole("button", { name: "Add a property" }))
    const menu = await screen.findByRole("menu")
    expect(within(menu).getByText("Item properties")).toBeInTheDocument()
    // A property hidden from this person isn't offered.
    expect(
      within(menu).queryByRole("menuitem", { name: /Margin note/ })
    ).not.toBeInTheDocument()
    await user.click(
      within(menu).getByRole("menuitem", { name: /Under warranty/ })
    )
    // The added row takes the cursor.
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: "Under warranty" })
      ).toHaveFocus()
    )
    await user.click(
      await screen.findByRole("checkbox", { name: "Under warranty" })
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))

    await screen.findByRole("complementary", { name: "Navy, item page" })
    expect(writes).toContainEqual({
      method: "PUT",
      path: "/api/custom-properties/property-warranty/values/variant-new",
      body: { value: true },
    })
  })

  it("lets only the owner set an item's cost price", async () => {
    const writes = stubCatalog()
    const user = userEvent.setup()
    const view = renderCatalog()
    await startAddItem(user, /^Device/)
    await chooseProduct(user, /iPhone 15/)
    expect(screen.queryByLabelText("Cost price")).not.toBeInTheDocument()
    view.unmount()

    authState.role = "owner"
    renderCatalog()
    await startAddItem(user, /^Device/)
    await chooseProduct(user, /iPhone 15/)
    await user.type(screen.getByLabelText("Color"), "Navy")
    await user.type(screen.getByLabelText("Cost price"), "0")
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(
      await screen.findByText(/Enter a cost above zero/)
    ).toBeInTheDocument()
    expect(writes).toHaveLength(0)
    await user.clear(screen.getByLabelText("Cost price"))
    await user.type(screen.getByLabelText("Cost price"), "2800")
    await user.type(screen.getByLabelText("Selling price"), "3499")
    await user.click(screen.getByRole("button", { name: "Save item" }))

    await screen.findByRole("complementary", { name: "Navy, item page" })
    expect(writes[0]).toMatchObject({
      path: "/api/products/product-iphone/variants",
      body: { name: "Navy", reference_cost: "2800.00" },
    })
  })

  it("shows problems after Save, offers storage sizes and rejects a used item code", async () => {
    const writes = stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await startAddItem(user, /^Device/)
    await chooseProduct(user, /iPhone 15/)

    // Storage is chosen from the usual sizes, smallest first.
    await user.click(screen.getByLabelText("Storage"))
    expect(
      within(await screen.findByRole("listbox"))
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual([
      "No storage",
      "8 GB",
      "16 GB",
      "32 GB",
      "64 GB",
      "128 GB",
      "256 GB",
      "512 GB",
      "1 TB",
      "2 TB",
      "4 TB",
    ])
    await user.click(screen.getByRole("option", { name: "1 TB" }))
    expect(itemCodeLine()).toHaveTextContent("IP15-1T")
    expect(shopBarcodeLine()).toHaveTextContent("100001")

    // Problems show only after Save.
    await user.click(
      screen.getByRole("button", { name: "Use the barcode on the box" })
    )
    expect(
      screen.queryByText("Scan or type the barcode on the box.")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(
      await screen.findByText("Scan or type the barcode on the box.")
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Barcode on the box"), "IP15-128-BLK")
    expect(
      screen.getByText(
        "This barcode already belongs to 128 GB Black (IP15-128-BLK)."
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(writes).toHaveLength(0)

    // Back to the shop barcode: the box's is dropped.
    await user.click(
      screen.getByRole("button", { name: "Print a shop barcode instead" })
    )
    expect(
      screen.queryByLabelText("Barcode on the box")
    ).not.toBeInTheDocument()
    expect(shopBarcodeLine()).toHaveTextContent("100001")
  })

  it("saves a used item with no color, and a category for a product without one", async () => {
    const products = catalogProducts.map((entry) =>
      entry.id === "product-iphone"
        ? { ...entry, category_id: null, category_name: null }
        : entry
    )
    const writes = stubCatalog({ products })
    const user = userEvent.setup()
    renderCatalog()
    await startAddItem(user, /^Device/)
    await chooseProduct(user, /iPhone 15/)

    // Category and condition wait in "Add a property".
    await addProperty(user, "Category")
    await user.click(screen.getByLabelText("Category"))
    await user.click(await screen.findByRole("option", { name: "Phones" }))
    await addProperty(user, "Condition")
    await user.click(screen.getByLabelText("Condition"))
    await user.click(await screen.findByRole("option", { name: "Used" }))
    // The condition stays out of the name: with nothing else, it is Standard.
    // With a product chosen, the page's title is the item's own name.
    expect(screen.getByLabelText("Item name")).toHaveAttribute(
      "placeholder",
      "Standard"
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))

    await screen.findByRole("complementary", { name: "Standard, item page" })
    expect(writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      "PATCH /api/products/product-iphone",
      "POST /api/products/product-iphone/variants",
    ])
    expect(writes[0].body).toEqual({ category_id: "category-phones" })
    expect(writes[1].body).toMatchObject({
      name: "Standard",
      condition_default: "used",
      sku: "APP-IP15-ST",
      barcode: "100001",
    })
  })

  it("fills the form from a scanned barcode, IMEI or new box code", async () => {
    const priced = catalogVariants.map((entry) =>
      entry.id === "variant-iphone-black"
        ? { ...entry, base_selling_price: "3499.00" }
        : entry
    )
    const shopPhone: DeviceView = {
      id: "device-1",
      variant_id: "variant-iphone-black",
      product_name: "Phone",
      product_brand: "",
      variant_name: "Black",
      sku: "PHONE-BLK",
      condition_at_acquisition: "new",
      status: "available",
      acquisition_cost: null,
      current_cost: null,
      notes: "",
      identifiers: [
        {
          id: "identifier-1",
          identifier_type: "imei",
          value: "490154203237518",
          manufacturer_scope: null,
        },
      ],
      warranties: [],
    }
    const writes = stubCatalog({ variants: priced, devices: [shopPhone] })
    const user = userEvent.setup()
    renderCatalog()

    // A catalog barcode, scanned before choosing the kind.
    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.type(
      await screen.findByLabelText("Scan to fill"),
      "0123456789012{Enter}"
    )
    expect(
      await screen.findByText(
        "Filled the product, storage, color and price from Apple · iPhone 15 128 GB Black (IP15-128-BLK). That item is already in the catalog, so change what differs."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Type")).toHaveTextContent("Device")
    expect(
      screen.getByText(/Already in the catalog: 128 GB Black/)
    ).toBeVisible()
    expect(screen.getByLabelText("Color")).toHaveValue("Black")
    // The title is the item's name; left alone it reads like the scanned one.
    expect(screen.getByLabelText("Item name")).toHaveAttribute(
      "placeholder",
      "Black · 128 GB"
    )
    expect(screen.getByLabelText("Selling price")).toHaveValue("3499")

    // Another phone of the same model: same first 8 digits.
    const scan = screen.getByLabelText("Scan to fill")
    await user.clear(scan)
    await user.type(scan, "490154201111111{Enter}")
    expect(
      await screen.findByText(
        "Filled the product, storage, color and price from another phone of this model (Apple · iPhone 15 128 GB Black). Check the storage and color. Record the IMEI itself when the phone is received."
      )
    ).toBeInTheDocument()
    // A scanned IMEI holds "Recorded by" in view.
    expect(screen.getByLabelText("Recorded by")).toHaveTextContent("IMEI")

    // An IMEI-shaped code with no valid check digit is never a box barcode.
    await user.clear(scan)
    await user.type(scan, "4901542032375180{Enter}")
    expect(
      await screen.findByText(
        "This looks like an IMEI. No phone with it is in the shop, so enter its details. Record the IMEI itself when the phone is received."
      )
    ).toBeInTheDocument()
    expect(shopBarcodeLine()).toBeInTheDocument()

    // A code the shop doesn't know becomes the barcode on the box.
    await user.clear(screen.getByLabelText("Scan to fill"))
    await user.type(screen.getByLabelText("Scan to fill"), "NEWBOX-1{Enter}")
    expect(screen.getByLabelText("Barcode on the box")).toHaveValue("NEWBOX-1")
    expect(
      screen.getByText(
        "No item in the catalog uses this code, so it is set as the barcode on the box. Enter the other details."
      )
    ).toBeInTheDocument()
    // Scanning never saves.
    expect(writes).toHaveLength(0)
  })

  it("fills a new product from an outside source, keeping what was typed", async () => {
    const galaxy: LookedUpProduct = {
      brand: "Samsung",
      name: "Galaxy S25",
      title: "Samsung Galaxy S25 5G 128GB Navy",
      kind: "device",
      category: "Mobile Phones",
      color: "Navy",
      storage: "128 GB",
      memory: "12 GB",
      specifications: [
        { name: "Display", value: "6.2 in Dynamic AMOLED 2X" },
        { name: "Operating system", value: "Android 15" },
        { name: "Bluetooth", value: "5.4" },
      ],
    }
    const asked: unknown[] = []
    const writes = stubCatalog({
      brands: managedBrands,
      lookup: (body) => {
        asked.push(body)
        return body.barcode === "8806095299525"
          ? {
              source: "upcitemdb",
              source_name: "UPCitemdb",
              variant_ids: [],
              product: galaxy,
            }
          : null
      },
    })
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /^Device/)
    await user.type(screen.getByLabelText("Color"), "Icy Blue")
    await user.type(
      screen.getByLabelText("Scan to fill"),
      "8806095299525{Enter}"
    )
    expect(
      await screen.findByText(
        "This code is set as the barcode on the box. Filled the brand, product name, category, memory, storage and 3 specifications from UPCitemdb. Check the details before you save."
      )
    ).toBeInTheDocument()
    expect(asked).toEqual([{ barcode: "8806095299525" }])
    expect(screen.getByLabelText("Product name")).toHaveValue("Galaxy S25")
    // Typed before the scan, so it stays.
    expect(screen.getByLabelText("Color")).toHaveValue("Icy Blue")
    // The filled category and specifications stay in view.
    expect(
      screen.getByRole("combobox", { name: "Category" })
    ).toHaveTextContent("Phones")
    expect(screen.getByLabelText("Display")).toHaveValue(
      "6.2 in Dynamic AMOLED 2X"
    )
    expect(screen.getByLabelText("Bluetooth")).toHaveValue("5.4")
    expect(screen.getByLabelText("Barcode on the box")).toHaveValue(
      "8806095299525"
    )
    // Scanning never saves.
    expect(writes).toHaveLength(0)

    await user.click(screen.getByRole("button", { name: "Save item" }))
    await screen.findByRole("complementary", {
      name: "Icy Blue · 12/128 GB, item page",
    })
    expect(writes[0]).toMatchObject({
      path: "/api/products",
      body: {
        name: "Galaxy S25",
        brand_id: "brand-samsung",
        category_id: "category-phones",
        attributes: [
          { name: "Display", value: "6.2 in Dynamic AMOLED 2X" },
          { name: "Operating system", value: "Android 15" },
          { name: "Bluetooth", value: "5.4" },
        ],
      },
    })
    expect(writes[1].body).toMatchObject({ barcode: "8806095299525" })
  })

  it("shows what the scan filled and from where, switches a value and saves the photo", async () => {
    const writes = stubCatalog({
      brands: managedBrands,
      lookup: (body) =>
        body.barcode === "8806095299525" ? mergedGalaxyLookup : null,
    })
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /^Device/)
    await user.type(
      screen.getByLabelText("Scan to fill"),
      "8806095299525{Enter}"
    )
    const panel = await screen.findByRole("group", { name: "Scan result" })
    expect(within(panel).getByText("Filled by the scan")).toBeInTheDocument()
    expect(scanResultRows(panel)).toEqual([
      "Brand: Samsung · The TAC database",
      "Product name: Galaxy S25 · Open Icecat",
      "Category: Phones · Open Icecat",
      "RAM: 12 GB · Open Icecat",
      "Storage: 128 GB · Open Icecat",
      "Color: Navy · Open Icecat",
      "Specifications: 2 · Open Icecat and the TAC database",
    ])
    // The same color in other words is no real alternative.
    expect(
      within(panel).queryByRole("button", { name: /^Use navy/ })
    ).not.toBeInTheDocument()

    await user.click(
      within(panel).getByRole("button", {
        name: "Use Icy Blue from the TAC database",
      })
    )
    expect(screen.getByLabelText("Color")).toHaveValue("Icy Blue")
    expect(scanResultRows(panel)).toContain(
      "Color: Icy Blue · The TAC database"
    )
    expect(
      within(panel).getByRole("button", { name: "Use Navy from Open Icecat" })
    ).toBeInTheDocument()

    await user.click(
      within(panel).getByRole("button", { name: "Selling price" })
    )
    expect(screen.getByLabelText("Selling price")).toHaveFocus()
    await user.type(screen.getByLabelText("Selling price"), "3200")
    expect(within(panel).queryByText(/Still to fill/)).not.toBeInTheDocument()

    const photos = within(panel).getByRole("group", {
      name: "Photo to save with the item",
    })
    expect(
      within(photos).getByRole("button", { name: "Photo 1 from Open Icecat" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      within(panel).getByText("Saved as the item’s photo. From Open Icecat.")
    ).toBeInTheDocument()
    expect(writes).toHaveLength(0)

    await user.click(screen.getByRole("button", { name: "Save item" }))
    await screen.findByRole("complementary", {
      name: "Icy Blue · 12/128 GB, item page",
    })
    expect(writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      "POST /api/products",
      "POST /api/products/product-new/variants",
      "PUT /api/pricing/items/variant/variant-new",
      "POST /api/variants/variant-new/images",
    ])
    expect(writes[3].body).toEqual({
      bytes_base64: "cGhvdG8=",
      mime: "image/webp",
      position: 0,
      is_primary: true,
    })
    // The source's photo is shrunk like a photo staff add.
    expect(compress.compressProductPhoto).toHaveBeenCalledTimes(1)
    expect(toasts.success).toHaveBeenCalledWith("Item saved.")
  })

  it("undoes what the scan filled but keeps what staff changed since", async () => {
    const writes = stubCatalog({
      brands: managedBrands,
      lookup: () => mergedGalaxyLookup,
    })
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /^Device/)
    await user.type(
      screen.getByLabelText("Scan to fill"),
      "8806095299525{Enter}"
    )
    const panel = await screen.findByRole("group", { name: "Scan result" })
    await user.clear(screen.getByLabelText("Color"))
    await user.type(screen.getByLabelText("Color"), "Black")
    expect(within(panel).getByText(/Still to fill/)).toHaveTextContent(
      "Still to fill: Selling price"
    )

    await user.click(within(panel).getByRole("button", { name: "Undo" }))
    expect(
      await screen.findByText(
        "Removed what the scan filled. The barcode on the box stays."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("group", { name: "Scan result" })
    ).not.toBeInTheDocument()
    // Back to an untitled new product, as before the scan.
    expect(screen.getByLabelText("Product name")).toHaveValue("")
    expect(screen.getByLabelText("RAM")).toHaveTextContent("Choose RAM")
    expect(screen.getByLabelText("Color")).toHaveValue("Black")
    expect(screen.getByLabelText("Barcode on the box")).toHaveValue(
      "8806095299525"
    )
    expect(writes).toHaveLength(0)
  })

  it("puts the first scan's values back before a second scan, keeping what staff changed", async () => {
    const iphone16: LookupReply = {
      source: "icecat",
      source_name: "Open Icecat",
      variant_ids: [],
      product: {
        brand: "Apple",
        name: "iPhone 16",
        title: "Apple iPhone 16",
        kind: "device",
        category: null,
        color: null,
        storage: null,
        memory: null,
        specifications: [],
      },
    }
    const writes = stubCatalog({
      brands: managedBrands,
      lookup: (body) =>
        body.barcode === "8806095299525"
          ? mergedGalaxyLookup
          : body.barcode === "4006381333931"
            ? iphone16
            : null,
    })
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /^Device/)
    const scan = screen.getByLabelText("Scan to fill")
    await user.type(scan, "8806095299525{Enter}")
    await screen.findByRole("group", { name: "Scan result" })
    expect(screen.getByLabelText("Product name")).toHaveValue("Galaxy S25")
    expect(screen.getByLabelText("Color")).toHaveValue("Navy")
    expect(screen.getByLabelText("Display")).toHaveValue("6.2 in")
    // A value staff change after the scan is theirs from then on.
    await user.clear(screen.getByLabelText("Color"))
    await user.type(screen.getByLabelText("Color"), "Black")

    // Another box, without undoing the first: nothing of the first is left.
    await user.clear(scan)
    await user.type(scan, "4006381333931{Enter}")
    await waitFor(() =>
      expect(screen.getByLabelText("Product name")).toHaveValue("iPhone 16")
    )
    expect(screen.getByRole("combobox", { name: "Brand" })).toHaveTextContent(
      "Apple"
    )
    expect(screen.getByLabelText("Color")).toHaveValue("Black")
    expect(screen.getByLabelText("RAM")).toHaveTextContent("Choose RAM")
    expect(screen.queryByLabelText("Display")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Barcode on the box")).toHaveValue(
      "4006381333931"
    )
    const panel = screen.getByRole("group", { name: "Scan result" })
    // Only the second box's details are listed.
    expect(scanResultRows(panel)).toEqual([
      "Brand: Apple",
      "Product name: iPhone 16",
      "Category: Phones",
    ])

    await user.clear(scan)
    await user.type(scan, "NEWBOX-1{Enter}")
    expect(await screen.findByText(/No item in the catalog/)).toBeVisible()
    // The scan's values are gone; staff's color is not.
    expect(screen.getByLabelText("Product name")).toHaveValue("")
    expect(screen.getByLabelText("Color")).toHaveValue("Black")
    expect(screen.getByLabelText("Barcode on the box")).toHaveValue("NEWBOX-1")
    expect(
      screen.queryByRole("group", { name: "Scan result" })
    ).not.toBeInTheDocument()
    expect(writes).toHaveLength(0)
  })

  it.each([
    {
      scanned: "a shop item's barcode",
      code: "0123456789012",
      lookup: undefined,
    },
    {
      scanned: "an IMEI",
      code: "490154203237518",
      lookup: (): LookupReply => ({
        source: "tac_file",
        source_name: "the TAC database",
        variant_ids: [],
        product: {
          brand: "Apple",
          name: "iPhone 15",
          title: "Apple iPhone 15",
          kind: "device",
          category: null,
          color: null,
          storage: null,
          memory: null,
          specifications: [],
        },
      }),
    },
  ])(
    "keeps the scan field focused when $scanned chooses the type",
    async ({ code, lookup }) => {
      stubCatalog(lookup ? { lookup } : undefined)
      const user = userEvent.setup()
      renderCatalog()

      await user.click(await screen.findByRole("button", { name: "Add item" }))
      await user.type(
        await screen.findByLabelText("Scan to fill"),
        `${code}{Enter}`
      )
      expect(await screen.findByText(/Filled the product/)).toBeVisible()
      expect(screen.getByLabelText("Type")).toHaveTextContent("Device")
      // The form was rebuilt around the chosen type; a scanner's next code
      // still lands in the field.
      expect(screen.getByLabelText("Scan to fill")).toHaveFocus()
    }
  )

  it("saves no photo once staff unchoose it, and says when a photo didn’t save", async () => {
    const writes = stubCatalog({
      brands: managedBrands,
      lookup: () => mergedGalaxyLookup,
      failWrite: (path) =>
        path.endsWith("/images")
          ? json({ error: { code: "internal", message: "Disk full" } }, 500)
          : null,
    })
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /^Device/)
    await user.type(
      screen.getByLabelText("Scan to fill"),
      "8806095299525{Enter}"
    )
    const panel = await screen.findByRole("group", { name: "Scan result" })
    const photo = within(panel).getByRole("button", {
      name: "Photo 1 from Open Icecat",
    })
    await user.click(photo)
    expect(photo).toHaveAttribute("aria-pressed", "false")
    expect(
      within(panel).getByText("No photo is saved. Choose one to add it.")
    ).toBeInTheDocument()
    await user.click(photo)
    expect(photo).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("button", { name: "Save item" }))
    await screen.findByRole("complementary", {
      name: "Navy · 12/128 GB, item page",
    })
    expect(writes.at(-1)?.path).toBe("/api/variants/variant-new/images")
    expect(toasts.warning).toHaveBeenCalledWith(
      "Item saved, but its photo wasn’t saved. Add it from the item."
    )
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it("chooses the shop's product for a phone model an outside source knows", async () => {
    const asked: unknown[] = []
    const writes = stubCatalog({
      lookup: (body) => {
        asked.push(body)
        return {
          source: "tac_file",
          source_name: "the TAC database",
          variant_ids: [],
          product: {
            brand: "Apple",
            name: "iPhone 15",
            title: "Apple iPhone 15",
            kind: "device",
            category: null,
            color: null,
            storage: null,
            memory: null,
            specifications: [],
          },
        }
      },
    })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.type(
      await screen.findByLabelText("Scan to fill"),
      "490154203237518{Enter}"
    )
    expect(
      await screen.findByText(
        "No phone of this model is in the shop yet. Filled the product from the TAC database. Check the details before you save. Record the IMEI itself when the phone is received."
      )
    ).toBeInTheDocument()
    // Only the model code leaves the shop, never the full IMEI.
    expect(asked).toEqual([{ tac: "49015420" }])
    expect(screen.getByLabelText("Type")).toHaveTextContent("Device")
    expect(screen.getByRole("combobox", { name: "Product" })).toHaveValue(
      "Apple · iPhone 15"
    )
    expect(screen.getByLabelText("Recorded by")).toHaveTextContent("IMEI")
    expect(writes).toHaveLength(0)
  })

  it("fills the model from a box label's IMEI when nobody knows its barcode", async () => {
    const asked: unknown[] = []
    const writes = stubCatalog({
      lookup: (body) => {
        asked.push(body)
        if (!body.tac) return null
        return {
          source: "tac_file",
          source_name: "the TAC database",
          variant_ids: [],
          product: {
            brand: "Apple",
            name: "iPhone 15",
            title: "Apple iPhone 15",
            kind: "device",
            category: null,
            color: null,
            storage: null,
            memory: null,
            specifications: [],
          },
        }
      },
    })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.click(
      await screen.findByRole("button", { name: "Scan with camera" })
    )
    await user.click(
      screen.getByRole("button", { name: "Read test box label" })
    )
    expect(
      await screen.findByText(
        "No phone of this model is in the shop yet. Filled the product from the TAC database. Check the details before you save. Record the IMEI itself when the phone is received."
      )
    ).toBeInTheDocument()
    // The barcode is asked first; only then the IMEI's model code.
    expect(asked).toEqual([{ barcode: "8806095299525" }, { tac: "49015420" }])
    expect(screen.getByLabelText("Scan to fill")).toHaveValue("8806095299525")
    expect(screen.getByLabelText("Barcode on the box")).toHaveValue(
      "8806095299525"
    )
    expect(screen.getByRole("combobox", { name: "Product" })).toHaveValue(
      "Apple · iPhone 15"
    )
    expect(writes).toHaveLength(0)
  })

  it("only suggests a scanned product's brand the shop doesn't have", async () => {
    const writes = stubCatalog({
      brands: managedBrands,
      lookup: () => ({
        source: "openproductsfacts",
        source_name: "Open Products Facts",
        variant_ids: [],
        product: {
          brand: "Nothing",
          name: "Ear (a)",
          title: "Nothing Ear (a)",
          kind: "accessory",
          category: "Earbuds",
          color: "Yellow",
          storage: null,
          memory: null,
          specifications: [],
        },
      }),
    })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.type(
      await screen.findByLabelText("Scan to fill"),
      "4006381333931{Enter}"
    )
    expect(
      await screen.findByText(
        "This code is set as the barcode on the box. Filled the product name and color from Open Products Facts. Check the details before you save. Nothing isn’t one of your brands yet; add it with New brand."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Type")).toHaveTextContent("Accessory")
    expect(screen.getByLabelText("Product name")).toHaveValue("Ear (a)")
    expect(screen.getByLabelText("Color")).toHaveValue("Yellow")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "New brand" }))
    expect(await screen.findByLabelText("New brand name")).toHaveValue(
      "Nothing"
    )
    expect(writes).toHaveLength(0)
  })

  it("never chooses an archived product from a scanned item", async () => {
    const archivedItem: Variant = {
      ...catalogVariants[0],
      id: "variant-galaxy-gray",
      product_id: "product-galaxy",
      sku: "S24-256-GRY",
      barcode: "8801643000000",
      name: "256 GB Gray",
      trim_id: "trim-galaxy-ultra",
    }
    stubCatalog({ variants: [...catalogVariants, archivedItem] })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.type(
      await screen.findByLabelText("Scan to fill"),
      "8801643000000{Enter}"
    )
    expect(
      await screen.findByText(
        "Filled the storage and color from Samsung · Galaxy S24 256 GB Gray (S24-256-GRY). That item is already in the catalog, so change what differs. Its product is archived; choose a product."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Color")).toHaveValue("Gray")
    expect(screen.getByLabelText("Product name")).toHaveValue("")
  })

  it("keeps values after a failed save and reuses the new product on retry", async () => {
    let failVariant = true
    const writes = stubCatalog({
      brands: [managedBrands[0]],
      failWrite: (path) => {
        if (!path.endsWith("/variants") || !failVariant) return null
        failVariant = false
        return json({ error: { code: "conflict", message: "Code taken" } }, 409)
      },
    })
    const user = userEvent.setup()
    renderCatalog()
    await startAddItem(user, /^Device/)
    await user.type(screen.getByLabelText("Product name"), "Phone")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.type(screen.getByLabelText("Color"), "Blue")
    await user.click(screen.getByRole("button", { name: "Save item" }))

    expect(await screen.findByText("Code taken")).toBeInTheDocument()
    expect(screen.getByText("Not saved")).toBeInTheDocument()
    expect(itemCodeLine()).toHaveTextContent("PH-BLU")
    expect(shopBarcodeLine()).toHaveTextContent("100001")
    expect(screen.getByRole("combobox", { name: "Product" })).toHaveValue(
      "Apple · Phone"
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))
    await screen.findByRole("complementary", { name: "Blue, item page" })
    expect(writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      "POST /api/products",
      "POST /api/products/product-new/variants",
      "POST /api/products/product-new/variants",
    ])
  })

  it("still saves the new product's own properties when the item is saved again", async () => {
    let failVariant = true
    const writes = stubCatalog({
      brands: [managedBrands[0]],
      productProperties: [
        itemProperty({
          id: "property-imported",
          record_kind: "catalog_product",
          name: "Imported",
        }),
      ],
      failWrite: (path) => {
        if (!path.endsWith("/variants") || !failVariant) return null
        failVariant = false
        return json({ error: { code: "conflict", message: "Code taken" } }, 409)
      },
    })
    const user = userEvent.setup()
    renderCatalog()
    await startAddItem(user, /^Device/)
    await user.type(screen.getByLabelText("Product name"), "Phone")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.type(screen.getByLabelText("Color"), "Blue")
    await user.click(screen.getByRole("button", { name: "Add a property" }))
    await user.click(await screen.findByRole("menuitem", { name: /Imported/ }))
    await user.click(await screen.findByRole("checkbox", { name: "Imported" }))
    await user.click(screen.getByRole("button", { name: "Save item" }))

    expect(await screen.findByText("Code taken")).toBeInTheDocument()
    // The product now exists and is chosen; its property stays on the page.
    expect(screen.getByRole("checkbox", { name: "Imported" })).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Save item" }))
    await screen.findByRole("complementary", { name: "Blue, item page" })
    expect(writes).toContainEqual({
      method: "PUT",
      path: "/api/custom-properties/property-imported/values/product-new",
      body: { value: true },
    })
  })

  it("says when the item saved but its price did not", async () => {
    stubCatalog({
      failWrite: (path) =>
        path.startsWith("/api/pricing/")
          ? json(
              {
                error: { code: "validation_error", message: "Price rejected" },
              },
              422
            )
          : null,
    })
    const user = userEvent.setup()
    renderCatalog()
    await startAddItem(user, /^Device/)
    await chooseProduct(user, /iPhone 15/)
    await user.type(screen.getByLabelText("Item name"), "256 GB Blue")
    await user.type(screen.getByLabelText("Selling price"), "12.5")
    await user.click(screen.getByRole("button", { name: "Save item" }))

    const profile = await screen.findByRole("complementary", {
      name: "256 GB Blue, item page",
    })
    expect(toasts.warning).toHaveBeenCalledWith(
      "Item saved, but its price wasn’t saved. Set it in Manage pricing."
    )
    expect(toasts.success).not.toHaveBeenCalled()
    expect(profile).toHaveTextContent("Selling priceManual")
  })

  it("searches item codes and edition names", async () => {
    stubCatalog({
      variants: catalogVariants.map((variant) =>
        variant.id === "variant-iphone-black"
          ? { ...variant, trim_id: "trim-pro-max", trim_name: "Pro Max" }
          : variant
      ),
    })
    const user = userEvent.setup()
    renderCatalog()
    const table = await screen.findByRole("treegrid", { name: "All products" })
    const search = await openToolbarSearch(user, "Search catalog")

    await user.type(search, "CASE-CLEAR")
    await waitFor(() =>
      expect(
        within(table).queryByRole("button", { name: /^Open iPhone 15,/ })
      ).not.toBeInTheDocument()
    )
    expect(
      within(table).getByRole("button", { name: /^Open Clear phone case/ })
    ).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "Pro Max")
    await waitFor(() =>
      expect(
        within(table).queryByRole("button", { name: /^Open Clear phone case/ })
      ).not.toBeInTheDocument()
    )
    expect(
      within(table).getByRole("button", { name: /^Open iPhone 15,/ })
    ).toBeInTheDocument()
  })

  it("hides write actions for a cashier in the register and item profile", async () => {
    authState.role = "cashier"
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    expect(
      await screen.findByRole("treegrid", { name: "All products" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add item" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "You can't write catalog. Ask the owner or an accountant."
      )
    ).toBeInTheDocument()

    await openView(user, "Items")
    await user.click(
      await screen.findByRole("button", { name: /^Open 128 GB Black/ })
    )
    const profile = await screen.findByRole("complementary", {
      name: "128 GB Black, item page",
    })
    // Without a photo the card shows a plain picture, with no way to add one
    // for a role that cannot write the catalog.
    await waitFor(() =>
      expect(
        profile.querySelector("[data-slot=record-photo-hero]")
      ).toHaveAttribute("data-state", "empty")
    )
    expect(
      within(profile).queryByRole("button", { name: "Add a photo" })
    ).not.toBeInTheDocument()
    expect(
      within(profile).queryByRole("button", { name: "Manage pricing" })
    ).not.toBeInTheDocument()
    expect(
      within(profile).queryByRole("button", {
        name: "Add another item to iPhone 15",
      })
    ).not.toBeInTheDocument()
    expect(
      within(profile).queryByRole("tab", { name: "Suppliers" })
    ).not.toBeInTheDocument()
    expect(
      within(profile).getByRole("link", { name: "Browse devices" })
    ).toHaveAttribute("href", "/devices?item=variant-iphone-black")
    await user.click(
      within(profile).getByRole("button", { name: "More item actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Copy item code" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", {
        name: "Edit item & IMEI or serial rule",
      })
    ).not.toBeInTheDocument()
  })

  it("shows accessory stock per location to a cashier without cost", async () => {
    authState.role = "cashier"
    stubCatalog({
      stock: {
        variant_id: "variant-case-clear",
        base_unit_symbol: "ea",
        total: "4.0000",
        in_transit: "2.0000",
        locations: [
          {
            location_id: "loc-main",
            location_name: "Doha shop",
            is_current: true,
            quantity: "3.0000",
          },
          {
            location_id: "loc-branch",
            location_name: "Wakra branch",
            is_current: false,
            quantity: "1.5000",
          },
        ],
      },
    })
    const user = userEvent.setup()
    renderCatalog()
    await openView(user, "Items")
    await user.click(
      await screen.findByRole("button", { name: /^Open Clear(,|$)/ })
    )
    const profile = await screen.findByRole("complementary", {
      name: "Clear, item page",
    })
    // Accessories have no devices, so the profile offers no devices link.
    expect(
      within(profile).queryByRole("link", { name: "Browse devices" })
    ).toBeNull()
    await user.click(within(profile).getByRole("tab", { name: "Stock" }))
    const onHand = await within(profile).findByRole("group", {
      name: "On hand",
    })
    const rows = await within(onHand).findAllByRole("listitem")
    expect(rows.map((row) => row.textContent)).toEqual([
      "Doha shop · Main location3 ea",
      "Wakra branch1.5 ea",
      "All locations4 ea",
      "In transit · not for sale yet2 ea",
    ])
    expect(onHand).not.toHaveTextContent("QAR")
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) =>
          (url as string).endsWith("/api/variants/variant-case-clear/stock")
        )
    ).toBe(true)
  })

  it("configures a stock unit and reuses the idempotency key on retry", async () => {
    const assignments: unknown[] = []
    let variants: Variant[] = catalogVariants.map((variant) =>
      variant.id === "variant-case-clear"
        ? {
            ...variant,
            base_unit_id: null,
            base_unit_name: null,
            base_unit_symbol: null,
          }
        : variant
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (
          url.endsWith("/api/variants/variant-case-clear/unit-profile") &&
          init?.method === "PUT"
        ) {
          assignments.push(
            typeof init.body === "string" ? JSON.parse(init.body) : null
          )
          if (assignments.length === 1) {
            return json(
              {
                error: {
                  code: "database_unavailable",
                  message: "database is not ready",
                },
              },
              503
            )
          }
          variants = variants.map((variant) =>
            variant.id === "variant-case-clear"
              ? {
                  ...variant,
                  base_unit_id: "unit-each",
                  base_unit_name: "Each",
                  base_unit_symbol: "ea",
                }
              : variant
          )
          return json({
            ...catalogUnitProfiles[1],
            base_unit_id: "unit-each",
            base_unit_name: "Each",
            base_unit_symbol: "ea",
            stock_precision_class: "whole",
            configuration_version: 1,
            status: "configured",
          })
        }
        if (url.endsWith("/api/products")) return json(catalogProducts)
        if (url.includes("/api/variants")) return json(variants)
        if (url.endsWith("/api/catalog/categories")) return json([])
        if (url.endsWith("/api/catalog/base-units"))
          return json(catalogBaseUnits)
        if (url.endsWith("/api/catalog/unit-profiles"))
          return json([
            catalogUnitProfiles[0],
            {
              ...catalogUnitProfiles[1],
              base_unit_id: null,
              base_unit_name: null,
              base_unit_symbol: null,
              stock_precision_class: null,
              configuration_version: 0,
              status: "legacy_unconfigured",
            },
          ])
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "More catalog actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Manage units" })
    )
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", {
        name: "Clear phone case · Clear · CASE-CLEAR",
      })
    )
    await user.click(screen.getByRole("combobox", { name: "Unit" }))
    await user.click(await screen.findByRole("option", { name: "Each (ea)" }))
    await user.click(screen.getByRole("button", { name: "Save unit" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable. Check connection and retry."
    )
    await user.click(screen.getByRole("button", { name: "Save unit" }))

    await waitFor(() =>
      expect(assignments).toEqual([
        expect.objectContaining({
          base_unit_id: "unit-each",
          stock_precision_class: "whole",
          expected_version: 0,
        }),
        expect.objectContaining({
          base_unit_id: "unit-each",
          stock_precision_class: "whole",
          expected_version: 0,
        }),
      ])
    )
    expect(
      (assignments[0] as { idempotency_key: string }).idempotency_key
    ).toBe((assignments[1] as { idempotency_key: string }).idempotency_key)
  })

  it("opens a new service's record sheet once it is saved", async () => {
    const writes = stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await startAddItem(user, /Service/)
    await user.type(
      await screen.findByRole("textbox", { name: "Service name" }),
      "Screen fitting"
    )
    await user.click(screen.getByRole("button", { name: "Save service" }))
    await waitFor(() =>
      expect(writes).toContainEqual({
        method: "POST",
        path: "/api/services",
        body: { name: "Screen fitting" },
      })
    )
    const sheet = await screen.findByRole("complementary", {
      name: "Screen fitting, service page",
    })
    expect(
      within(sheet).getByRole("textbox", { name: "Service name" })
    ).toHaveValue("Screen fitting")
  })

  it("renames a unit in place and shows why a unit in use cannot be turned off", async () => {
    const writes = stubCatalog({
      failWrite: (path, body) => {
        if (path !== "/api/catalog/base-units/unit-each") return null
        const patch = body as { name?: string; is_active?: boolean }
        return patch.is_active === false
          ? json(
              {
                error: {
                  code: "conflict",
                  message: "Items use this unit, so it cannot be turned off.",
                },
              },
              409
            )
          : json({ ...catalogBaseUnits[0], ...patch })
      },
    })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "More catalog actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Manage units" })
    )
    const each = await screen.findByRole("group", { name: "Each" })
    const unitName = within(each).getByRole("textbox", { name: "Name" })
    expect(unitName).toHaveValue("Each")
    await user.clear(unitName)
    await user.type(unitName, "Piece{Enter}")
    await waitFor(() =>
      expect(writes).toContainEqual({
        method: "PATCH",
        path: "/api/catalog/base-units/unit-each",
        body: { name: "Piece" },
      })
    )

    await user.click(within(each).getByRole("button", { name: "Deactivate" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Items use this unit, so it cannot be turned off."
    )
    expect(screen.getByRole("button", { name: "Add unit" })).toBeDisabled()
  })
})
