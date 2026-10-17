import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  Role,
  Variant,
  VariantStock,
  VariantUnitProfile,
} from "@/lib/types"

import { CatalogWorkspace } from "./catalog-workspace"

const authState = { role: "accountant" as Role }

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  authState.role = "accountant"
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** Brand and category live in the toolbar's Filters popover. */
async function openCatalogFilters(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole("dialog", { name: "Filters" })) return
  await user.click(screen.getByRole("button", { name: /^Filters/ }))
  await screen.findByRole("dialog", { name: "Filters" })
}

function renderCatalog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <CatalogWorkspace />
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

function stubCatalog({
  products = catalogProducts,
  variants = catalogVariants,
  units = catalogBaseUnits,
  brands = [],
  stock = emptyVariantStock,
  failWrite = () => null,
}: {
  products?: typeof catalogProducts
  variants?: typeof catalogVariants
  units?: typeof catalogBaseUnits
  brands?: { id: string; name: string; has_logo: boolean; is_active: boolean }[]
  stock?: VariantStock
  /** Returns a response to fail a write at this path, or null to accept it. */
  failWrite?: (path: string) => Response | null
} = {}) {
  const writes: CatalogWrite[] = []
  // Accepted writes show up in later reads, as they would from the API.
  const served = { products: [...products], variants: [...variants], brands }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      if (method !== "GET") {
        const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : null
        writes.push({ method, path, body })
        const failure = failWrite(path)
        if (failure) return failure
        return acceptCatalogWrite(served, path, body)
      }
      if (url.endsWith("/api/products")) return json(served.products)
      if (url.endsWith("/api/brands")) return json(brands)
      if (url.endsWith("/suppliers"))
        return json([
          {
            supplier_id: "supplier-1",
            supplier_name: "QA Supplier",
            receipt_count: 2,
            last_received_at: "2026-09-29T22:09:00Z",
          },
        ])
      if (url.endsWith("/images")) return json([])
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
      if (url.endsWith("/api/services")) return json([])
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
    brands: { id: string; name: string }[]
  },
  path: string,
  body: Record<string, unknown> | null
): Response {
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
  return json({ error: { code: "not_found", message: path } }, 404)
}

describe("CatalogWorkspace", () => {
  it("starts Add item by asking what is being added", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    expect(
      await screen.findByRole("heading", { name: "What are you adding?" })
    ).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: /^Device/ })).toBeChecked()
    expect(screen.getByRole("radio", { name: /^Service/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Add model and items" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("combobox", { name: "Product" }))
    await user.click(await screen.findByRole("option", { name: /iPhone 15/ }))
    expect(
      screen.getByText(/Already in the catalog: 128 GB Black/)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
  })

  it("creates a product, item, price and shop barcode, then prints its labels", async () => {
    const writes = stubCatalog({
      brands: [
        { id: "brand-apple", name: "Apple", has_logo: false, is_active: true },
      ],
    })
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.type(
      await screen.findByRole("combobox", { name: "Product" }),
      "iPhone 16"
    )
    await user.click(
      await screen.findByRole("option", { name: "Add new product “iPhone 16”" })
    )
    expect(screen.getByLabelText("Product name")).toHaveValue("iPhone 16")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))

    expect(
      await screen.findByRole("heading", { name: "Details and price" })
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Color"), "Black")
    await user.type(screen.getByLabelText("Storage"), "256")
    expect(screen.getByLabelText("Item name")).toHaveValue("256 GB · Black")
    await user.type(screen.getByLabelText("Selling price"), "3499")
    await user.click(screen.getByRole("button", { name: "Continue" }))

    expect(
      await screen.findByRole("heading", { name: "Barcode and label" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Item code")).toHaveValue("IP16-256-BLC")
    expect(
      screen.getByRole("radio", { name: /^Print a shop barcode/ })
    ).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Save item" }))

    expect(
      await screen.findByRole("heading", {
        name: "256 GB · Black is in the catalog",
      })
    ).toHaveFocus()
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
      barcode: "IP16-256-BLC",
      name: "256 GB · Black",
      tracking_mode: "serialized",
      required_identifier_kind: "imei",
      base_unit_id: null,
    })
    expect(writes[2].body).toEqual({
      base_selling_price: "3499.00",
      group_prices: [],
    })
    expect(
      screen.getByRole("button", { name: "Add another item to iPhone 16" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Print labels" }))
    expect(
      await screen.findByRole("dialog", { name: "Product label preview" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: "Include price" })
    ).toBeChecked()
    expect(
      screen.getAllByRole("img", { name: "Barcode IP16-256-BLC" }).length
    ).toBeGreaterThan(0)
  })

  it("opens contextual Add item at the details step", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "Add item to iPhone 15" })
    )
    expect(
      await screen.findByRole("heading", { name: "Details and price" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Add an item to Apple · iPhone 15.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.type(screen.getByLabelText("Item name"), "256 GB Blue")
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("Item name")).toHaveValue("256 GB Blue")

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("combobox", { name: "Product" })).toBeDisabled()
    expect(screen.getByRole("combobox", { name: "Product" })).toHaveValue(
      "Apple · iPhone 15"
    )
  })

  it("rejects invalid storage and an item code another item uses", async () => {
    const writes = stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", { name: "Add item to iPhone 15" })
    )
    await user.type(await screen.findByLabelText("Storage"), "-1")
    expect(
      screen.getByText("Enter the storage as a number, like 256.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(screen.getByLabelText("Storage"))
    await user.type(screen.getByLabelText("Storage"), "512")
    await user.click(screen.getByRole("button", { name: "Continue" }))

    const code = await screen.findByLabelText("Item code")
    await user.clear(code)
    await user.type(code, "ip15-128-blk")
    expect(
      screen.getByText(
        "Another item already uses this code (128 GB Black). Enter a different one."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save item" })).toBeDisabled()
    await user.clear(code)
    await user.type(code, "IP15-128-BLK-é")
    expect(
      screen.getByText(
        "Use English letters, numbers and dashes so the code prints as a barcode."
      )
    ).toBeInTheDocument()
    expect(writes).toHaveLength(0)
  })

  it("saves the barcode on the box with a trimmed value", async () => {
    const writes = stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", { name: "Add item to iPhone 15" })
    )
    await user.type(await screen.findByLabelText("Item name"), "256 GB Blue")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      await screen.findByRole("radio", { name: /^Use the barcode on the box/ })
    )
    expect(screen.getByRole("button", { name: "Save item" })).toBeDisabled()
    await user.type(
      screen.getByLabelText("Barcode on the box"),
      "0123456789012"
    )
    expect(
      screen.getByText(
        "This barcode already belongs to 128 GB Black (IP15-128-BLK)."
      )
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Barcode on the box"))
    await user.type(
      screen.getByLabelText("Barcode on the box"),
      " 0012345678906 {Enter}"
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))

    await screen.findByRole("heading", {
      name: "256 GB Blue is in the catalog",
    })
    expect(writes).toHaveLength(1)
    expect(writes[0].path).toBe("/api/products/product-iphone/variants")
    expect(writes[0].body).toMatchObject({
      barcode: "0012345678906",
      name: "256 GB Blue",
      tracking_mode: "serialized",
    })
  })

  it("adds an accessory with a unit to an existing product", async () => {
    const writes = stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.click(await screen.findByRole("radio", { name: /^Accessory/ }))
    await user.click(screen.getByRole("combobox", { name: "Product" }))
    await user.click(
      await screen.findByRole("option", { name: /Clear phone case/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Item name"), "Black")
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.click(screen.getByRole("combobox", { name: "Unit" }))
    await user.click(await screen.findByRole("option", { name: "Each (ea)" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("button", { name: "Save item" }))

    await screen.findByRole("heading", { name: "Black is in the catalog" })
    expect(writes[0].body).toMatchObject({
      name: "Black",
      tracking_mode: "quantity",
      required_identifier_kind: null,
      base_unit_id: "unit-each",
    })
  })

  it("keeps values after a failed save and reuses the new product on retry", async () => {
    let failVariant = true
    const writes = stubCatalog({
      brands: [
        { id: "brand-apple", name: "Apple", has_logo: false, is_active: true },
      ],
      failWrite: (path) => {
        if (!path.endsWith("/variants") || !failVariant) return null
        failVariant = false
        return json({ error: { code: "conflict", message: "Code taken" } }, 409)
      },
    })
    const user = userEvent.setup()
    renderCatalog()
    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.click(await screen.findByRole("combobox", { name: "Product" }))
    await user.click(
      await screen.findByRole("option", { name: "Add a new product" })
    )
    await user.type(screen.getByLabelText("Product name"), "Phone")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Color"), "Blue")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("button", { name: "Save item" }))

    expect(await screen.findByText("Code taken")).toBeInTheDocument()
    expect(screen.getByText("Not saved")).toBeInTheDocument()
    expect(screen.getByLabelText("Item code")).toHaveValue("PH-BLU")
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByRole("combobox", { name: "Product" })).toHaveValue(
      "Apple · Phone"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save item" }))
    await screen.findByRole("heading", { name: "Blue is in the catalog" })
    expect(writes.map((write) => `${write.method} ${write.path}`)).toEqual([
      "POST /api/products",
      "POST /api/products/product-new/variants",
      "POST /api/products/product-new/variants",
    ])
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
    await user.click(
      await screen.findByRole("button", { name: "Add item to iPhone 15" })
    )
    await user.type(await screen.findByLabelText("Item name"), "256 GB Blue")
    await user.type(screen.getByLabelText("Selling price"), "12.5")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("button", { name: "Save item" }))

    expect(
      await screen.findByText("The price wasn’t saved")
    ).toBeInTheDocument()
    expect(screen.getByText("Entered at each sale")).toBeInTheDocument()
  })

  it("adds a product with the selected brand prefilled without marking the untouched form dirty", async () => {
    stubCatalog({
      products: catalogProducts.map((product) =>
        product.id === "product-iphone"
          ? { ...product, brand_id: "brand-apple", brand_name: "Apple" }
          : product
      ),
      brands: [
        { id: "brand-apple", name: "Apple", has_logo: false, is_active: true },
      ],
    })
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", { name: "Actions for Apple brand" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Add product to this brand" })
    )
    await screen.findByRole("dialog", { name: "Add item" })
    expect(screen.getByLabelText("Product name")).toHaveValue("")
    expect(screen.getByRole("combobox", { name: "Brand" })).toHaveTextContent(
      "Apple"
    )
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })

  it("filters products and variants by the selected brand", async () => {
    stubCatalog({
      brands: [
        { id: "brand-apple", name: "Apple", has_logo: false, is_active: true },
        {
          id: "brand-samsung",
          name: "Samsung",
          has_logo: false,
          is_active: true,
        },
      ],
      products: catalogProducts.map((product) => ({
        ...product,
        brand_id:
          product.brand === "Apple"
            ? "brand-apple"
            : product.brand === "Samsung"
              ? "brand-samsung"
              : null,
      })),
    })
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByRole("heading", { name: /^Apple \(\d+\)$/ })
    await openCatalogFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    expect(
      screen.getByRole("button", { name: "Filters (1 applied)" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Clear brand filter: Apple" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Brand needed \(\d+\)$/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Items" }))
    expect(screen.getAllByText("IP15-128-BLK").length).toBeGreaterThan(0)
    expect(screen.queryByText("CASE-CLEAR")).not.toBeInTheDocument()
  })

  it("opens a selected variant in the right-side details sheet", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", {
        name: "View details for iPhone 15 128 GB Black",
      })
    )

    const details = await screen.findByRole("dialog")
    expect(details).toHaveAttribute("data-side", "right")
    expect(details).toHaveTextContent("IP15-128-BLK")
    expect(details).toHaveTextContent("0123456789012")
    expect(
      await screen.findByRole("link", { name: "QA Supplier" })
    ).toHaveAttribute("href", "/parties/supplier-1")
    expect(details).toHaveTextContent("2 purchases")
    expect(details).toHaveTextContent("Midnight")
    expect(screen.getByRole("link", { name: "View devices" })).toHaveAttribute(
      "href",
      "/devices"
    )
  })

  it("keeps status in row menus and puts icon actions beside product menus", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText("IP15-128-BLK")
    expect(screen.queryByText("Active")).not.toBeInTheDocument()
    const actions = screen.getByRole("button", {
      name: "Actions for iPhone 15 product",
    }).parentElement
    expect(actions).toContainElement(
      screen.getByRole("button", { name: "Edit iPhone 15 product" })
    )
    expect(actions).toContainElement(
      screen.getByRole("button", { name: "Add item to iPhone 15" })
    )
    await user.click(
      screen.getByRole("button", { name: "Actions for iPhone 15 product" })
    )
    expect(await screen.findByText("Status: Active")).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Archive product" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.click(
      screen.getByRole("button", { name: "Actions for IP15-128-BLK item" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Archive item" })
    ).toBeInTheDocument()
  })

  it("opens a nested variant editor and returns to the same profile", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "View details for iPhone 15 128 GB Black",
      })
    )
    await user.click(screen.getByRole("button", { name: "Edit item details" }))
    expect(
      await screen.findByRole("dialog", { name: "Edit item" })
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-variant="catalog-profile"]')
    ).toHaveAttribute("data-nested-dialog-open")
    expect(screen.getByRole("textbox", { name: "Item code" })).toHaveValue(
      "IP15-128-BLK"
    )
    await user.click(screen.getByRole("button", { name: "Back to profile" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit item" })
      ).not.toBeInTheDocument()
    )
    expect(screen.getByRole("dialog", { name: "Apple" })).toHaveTextContent(
      "IP15-128-BLK"
    )
  })

  it("denies write actions inside a cashier profile", async () => {
    authState.role = "cashier"
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "View details for iPhone 15 128 GB Black",
      })
    )
    expect(
      screen.queryByRole("button", { name: "Edit item" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Edit product information" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Browse devices" })
    ).toHaveAttribute("href", "/devices")
    await user.click(screen.getByRole("button", { name: "Profile actions" }))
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
    await user.click(
      await screen.findByRole("button", {
        name: "Expand items needing a brand",
      })
    )
    await user.click(
      await screen.findByRole("button", { name: "Expand Clear phone case" })
    )
    await user.click(
      await screen.findByRole("button", {
        name: "View details for Clear phone case Clear",
      })
    )
    const onHand = await screen.findByRole("group", { name: "On hand" })
    const rows = await within(onHand).findAllByRole("listitem")
    expect(rows.map((row) => row.textContent)).toEqual([
      "Doha shop · Main location3 ea",
      "Wakra branch1.5 ea",
      "All locations4 ea",
      "In transit · not for sale yet2 ea",
    ])
    expect(onHand).not.toHaveTextContent("QAR")
    // Accessories have no devices, so the cashier profile offers no footer link.
    expect(screen.queryByRole("link", { name: "Browse devices" })).toBeNull()
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) =>
          (url as string).endsWith("/api/variants/variant-case-clear/stock")
        )
    ).toBe(true)
  })

  it("says when an accessory has none in stock and skips stock for devices", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "View details for iPhone 15 128 GB Black",
      })
    )
    await screen.findByRole("dialog")
    expect(screen.queryByRole("group", { name: "On hand" })).toBeNull()
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => (url as string).endsWith("/stock"))
    ).toBe(false)
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(
      await screen.findByRole("button", {
        name: "Expand items needing a brand",
      })
    )
    await user.click(
      await screen.findByRole("button", { name: "Expand Clear phone case" })
    )
    await user.click(
      await screen.findByRole("button", {
        name: "View details for Clear phone case Clear",
      })
    )
    const onHand = await screen.findByRole("group", { name: "On hand" })
    expect(await within(onHand).findByText("None in stock")).toBeInTheDocument()
  })

  it("opens the same variant details in a bottom drawer on mobile", async () => {
    vi.stubGlobal("innerWidth", 390)
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", {
        name: "View details for iPhone 15 128 GB Black",
      })
    )

    const details = await screen.findByRole("dialog")
    expect(details).toHaveAttribute("data-slot", "drawer-popup")
    expect(details).toHaveTextContent("IP15-128-BLK")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })

  it("bulk disclosure from a brand menu preserves separate search and browse state", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText("IP15-128-BLK")
    await user.click(
      screen.getByRole("button", { name: "Actions for Apple brand" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Collapse all products" })
    )
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
    await user.type(
      screen.getByPlaceholderText("Search catalog or item code"),
      "Apple"
    )
    expect(await screen.findByText("IP15-128-BLK")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Actions for Apple brand" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Collapse all products" })
    )
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Actions for Apple brand" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Expand all products" })
    )
    expect(screen.getByText("IP15-128-BLK")).toBeInTheDocument()
    await user.clear(screen.getByPlaceholderText("Search catalog or item code"))
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
  })

  it("opens product editing with the exact record from its menu", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for iPhone 15 product",
      })
    )
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Edit product & information",
      })
    )
    expect(
      await screen.findByRole("dialog", { name: "Edit iPhone 15" })
    ).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
      "iPhone 15"
    )
  })

  it("keeps cashier row menus useful without exposing write controls", async () => {
    authState.role = "cashier"
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", { name: "Actions for Apple brand" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Show only this brand" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Manage brand & logo" })
    ).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.click(
      screen.getByRole("button", { name: "Actions for iPhone 15 product" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Print product labels" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Edit product & information" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Manage item pricing" })
    ).not.toBeInTheDocument()
  })

  it("scopes product label choices to the selected product", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for iPhone 15 product",
      })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Print product labels" })
    )
    await screen.findByRole("dialog", { name: "Product label preview" })
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    expect(
      await screen.findByRole("option", { name: /IP15-128-BLK/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /CASE-CLR/ })
    ).not.toBeInTheDocument()
  })

  it("groups products by brand and reveals real variant fields", async () => {
    stubCatalog({
      products: catalogProducts.map((product) =>
        product.id === "product-iphone"
          ? {
              ...product,
              brand_id: "brand-apple",
              brand_name: "Apple",
              brand_has_logo: true,
            }
          : product
      ),
    })
    const user = userEvent.setup()
    renderCatalog()

    expect(
      await screen.findByRole("table", { name: "Products grouped by brand" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen
        .getByRole("button", { name: "Collapse Apple brand" })
        .querySelector("img")
    ).toHaveAttribute("src", "/api/brands/brand-apple/logo")
    expect(
      screen.getByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: /^Brand needed \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(await screen.findByText("IP15-128-BLK")).toBeInTheDocument()
    expect(screen.getByText("Color: Midnight")).toBeInTheDocument()
    expect(screen.getByText("Device")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand Samsung brand" })
    ).toHaveAttribute("aria-expanded", "false")
    await user.click(
      screen.getByRole("button", { name: "Expand items needing a brand" })
    )
    await user.click(
      screen.getByRole("button", { name: "Expand Clear phone case" })
    )
    expect(screen.getAllByText(/Accessory.*ea/).length).toBeGreaterThan(0)

    await user.click(
      screen.getByRole("button", { name: "Collapse Apple brand" })
    )
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Expand Apple brand" }))
    await user.click(screen.getByRole("button", { name: "Collapse iPhone 15" }))
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand iPhone 15" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("keeps a real Unbranded brand separate from brandless products", async () => {
    stubCatalog({
      products: [
        ...catalogProducts,
        {
          id: "product-generic",
          name: "Generic cable",
          brand: "Unbranded",
          brand_id: "brand-unbranded",
          brand_name: "Unbranded",
          category_id: "category-accessories",
          category_name: "Accessories",
          attributes: [],
          notes: "",
          is_active: true,
        },
      ],
    })
    renderCatalog()
    expect(
      await screen.findByRole("heading", { name: /^Brand needed \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: /^Unbranded \(\d+\)$/ })
    ).toBeInTheDocument()
  })

  it("matches trim names when searching variants", async () => {
    stubCatalog({
      variants: catalogVariants.map((variant) =>
        variant.id === "variant-iphone-black"
          ? { ...variant, trim_id: "trim-pro-max", trim_name: "Pro Max" }
          : variant
      ),
    })
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByRole("table", { name: "Products grouped by brand" })
    await user.type(
      screen.getByRole("textbox", { name: "Search catalog" }),
      "Pro Max"
    )
    expect(await screen.findByText("IP15-128-BLK")).toBeInTheDocument()
    await user.clear(screen.getByRole("textbox", { name: "Search catalog" }))
    await user.type(
      screen.getByRole("textbox", { name: "Search catalog" }),
      "no-such-trim-xyz"
    )
    await waitFor(() =>
      expect(screen.getByText("No catalog matches")).toBeInTheDocument()
    )
  })

  it("keeps the complete pack equation LTR in RTL layouts", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "More" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Manage units" })
    )
    await user.click(screen.getByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", {
        name: "Clear phone case · Clear · CASE-CLEAR",
      })
    )

    expect(screen.getByText("1 box = 12/1 ea · version 1")).toHaveAttribute(
      "dir",
      "ltr"
    )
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

    await user.click(await screen.findByRole("button", { name: "More" }))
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

  it("searches variant SKUs inside product groups and clears the query", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    const search = await screen.findByRole("textbox", {
      name: "Search catalog",
    })

    await user.type(search, "CASE-CLEAR")
    expect(
      screen.getByRole("heading", { name: /^Brand needed \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(screen.getByText("CASE-CLEAR")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    expect(
      screen.getByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).toBeInTheDocument()
  })

  it("keeps search disclosure separate from normal product expansion", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    const search = await screen.findByRole("textbox", {
      name: "Search catalog",
    })

    await user.click(
      await screen.findByRole("button", { name: "Collapse iPhone 15" })
    )
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()

    await user.type(search, "IP15")
    expect(
      screen.getByRole("button", { name: "Collapse iPhone 15" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("IP15-128-BLK")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Collapse iPhone 15" }))
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand iPhone 15" })
    ).toHaveAttribute("aria-expanded", "false")

    await user.click(screen.getByRole("button", { name: "Expand iPhone 15" }))
    expect(screen.getByText("IP15-128-BLK")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand iPhone 15" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("does not initialize normal expansion from a search entered while loading", async () => {
    let releaseCatalogQueries = () => {}
    const catalogQueriesReady = new Promise<void>((resolve) => {
      releaseCatalogQueries = resolve
    })
    const products = [
      {
        id: "product-iphone-14",
        name: "iPhone 14",
        brand: "Apple",
        notes: "",
        is_active: true,
      },
      ...catalogProducts,
    ]
    const variants = [
      {
        id: "variant-iphone-14",
        product_id: "product-iphone-14",
        sku: "IP14-128",
        name: "128 GB",
        tracking_mode: "serialized",
        condition_default: "new",
        required_identifier_kind: "imei",
        is_active: true,
      },
      ...catalogVariants,
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/products")) {
          await catalogQueriesReady
          return json(products)
        }
        if (url.includes("/api/variants")) {
          await catalogQueriesReady
          return json(variants)
        }
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()
    const search = await screen.findByRole("textbox", {
      name: "Search catalog",
    })

    await user.type(search, "IP15")
    releaseCatalogQueries()
    expect(
      await screen.findByRole("button", { name: "Collapse iPhone 15" })
    ).toHaveAttribute("aria-expanded", "true")

    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(
      await screen.findByRole("button", { name: "Collapse iPhone 14" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("IP14-128")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand iPhone 15" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("IP15-128-BLK")).not.toBeInTheDocument()
  })

  it("provides variant-specific actions without exposing cashier writes", async () => {
    authState.role = "cashier"
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for IP15-128-BLK item",
      })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Copy item code" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "View item details" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Add another item" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Manage pricing" })
    ).not.toBeInTheDocument()
  })

  it("edits product metadata without changing variants", async () => {
    const patches: unknown[] = []
    const brandedProduct = {
      ...catalogProducts[0],
      brand_id: "brand-apple",
      brand_name: "Apple",
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (
          url.endsWith("/api/products/product-iphone") &&
          init?.method === "PATCH"
        ) {
          const body =
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          patches.push(body)
          return json({ ...brandedProduct, ...body })
        }
        if (url.endsWith("/api/products"))
          return json([brandedProduct, ...catalogProducts.slice(1)])
        if (url.endsWith("/api/brands"))
          return json([
            {
              id: "brand-apple",
              name: "Apple",
              has_logo: false,
              is_active: true,
            },
          ])
        if (url.includes("/api/variants")) return json(catalogVariants)
        if (url.endsWith("/api/services")) return json([])
        if (url.endsWith("/api/catalog/categories"))
          return json([
            { id: "category-phones", name: "Phones", is_active: true },
          ])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "Edit iPhone 15 product" })
    )
    await user.clear(await screen.findByLabelText("Value 1"))
    await user.type(screen.getByLabelText("Value 1"), "Blue")
    await user.click(screen.getByRole("button", { name: "Save changes" }))

    await waitFor(() => expect(patches).toHaveLength(1))
    expect(patches[0]).toMatchObject({
      name: "iPhone 15",
      category_id: "category-phones",
      attributes: [
        { name: "Color", value: "Blue" },
        { name: "Storage family", value: "Pro" },
      ],
    })
  })

  it("shows import row errors and keeps commit disabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (
          url.endsWith("/api/catalog/imports/preview") &&
          init?.method === "POST"
        ) {
          return json({
            preview_token: "token",
            row_count: 1,
            product_create_count: 1,
            variant_create_count: 1,
            error_count: 1,
            rows: [
              {
                row_number: 2,
                product_action: "create",
                variant_action: "create",
              },
            ],
            issues: [
              { row_number: 2, field: "sku", message: "SKU already exists" },
            ],
          })
        }
        if (url.endsWith("/api/products")) return json([])
        if (url.includes("/api/variants")) return json([])
        if (url.endsWith("/api/services")) return json([])
        if (url.endsWith("/api/catalog/categories")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "More" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Import products" })
    )
    const file = new File(
      [
        "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,attributes\n" +
          "Phone,Acme,,P-1,00123,Default,quantity,new,,Color=Black\n",
      ],
      "catalog.csv",
      { type: "text/csv" }
    )
    Object.defineProperty(file, "text", {
      value: async () =>
        await file
          .arrayBuffer()
          .then((buffer) => new TextDecoder().decode(buffer)),
    })
    await user.upload(screen.getByLabelText("Catalog CSV or Excel"), file)
    await user.click(screen.getByRole("button", { name: "Preview import" }))

    expect(await screen.findByText("SKU already exists")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled()
  })

  it("offers a retry when products fail to load", async () => {
    let productRequests = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/products")) {
          productRequests += 1
          return productRequests === 1
            ? json(
                { error: { code: "unavailable", message: "Try again" } },
                503
              )
            : json(catalogProducts)
        }
        if (url.includes("/api/variants")) return json(catalogVariants)
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t load products and items. Try again to continue."
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("table", { name: "Products grouped by brand" })
    ).toBeInTheDocument()
    expect(productRequests).toBe(2)
  })

  it("hides write actions for cashier", async () => {
    authState.role = "cashier"
    stubCatalog()
    renderCatalog()
    expect(
      await screen.findByRole("table", { name: "Products grouped by brand" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add item" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add item" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Your role can't write catalog. Ask the owner or an accountant."
      )
    ).toBeInTheDocument()
  })

  it("opens phone search from the header and keeps the query as a chip", async () => {
    const desktopWidth = window.innerWidth
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    try {
      stubCatalog()
      const user = userEvent.setup()
      renderCatalog()
      await screen.findByRole("heading", { name: /^Apple \(\d+\)$/ })
      expect(
        screen.queryByRole("textbox", { name: "Search catalog" })
      ).not.toBeInTheDocument()

      await user.click(screen.getByRole("button", { name: "Search catalog" }))
      const search = screen.getByRole("textbox", { name: "Search catalog" })
      expect(search).toHaveFocus()
      // The heading stays for screen readers while the field covers it.
      expect(
        screen.getByRole("heading", { level: 1, name: "Catalog" })
      ).toHaveClass("sr-only")

      await user.type(search, "Galaxy{Enter}")
      const trigger = screen.getByRole("button", {
        name: "Search catalog (searching for Galaxy)",
      })
      expect(trigger).toHaveFocus()
      expect(
        screen.getByRole("heading", { level: 1, name: "Catalog" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("heading", { name: /^Apple \(\d+\)$/ })
      ).not.toBeInTheDocument()

      await user.click(
        screen.getByRole("button", { name: "Clear search: Galaxy" })
      )
      expect(
        await screen.findByRole("heading", { name: /^Apple \(\d+\)$/ })
      ).toBeInTheDocument()

      await user.click(screen.getByRole("button", { name: "Search catalog" }))
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("button", { name: "Search catalog" })
      ).toHaveFocus()
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: desktopWidth,
      })
    }
  })

  it("brand-group menu keeps search and category as an intersection", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    const search = await screen.findByRole("textbox", {
      name: "Search catalog",
    })

    await user.type(search, "Galaxy")
    expect(
      await screen.findByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Actions for Samsung brand" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Show only this brand" })
    )
    expect(search).toHaveValue("Galaxy")
    expect(
      screen.getByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).not.toBeInTheDocument()

    await openCatalogFilters(user)
    await user.click(await screen.findByRole("combobox", { name: "Category" }))
    await user.click(await screen.findByRole("option", { name: "Phones" }))
    expect(
      screen.getByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "Category" }))
    await user.click(await screen.findByRole("option", { name: "Accessories" }))
    expect(await screen.findByText("No catalog matches")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", {
        name: "Clear category filter: Accessories",
      })
    )
    expect(
      await screen.findByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()

    await user.clear(search)
    expect(search).toHaveValue("")
    expect(
      screen.getByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).not.toBeInTheDocument()

    await user.type(search, "iPhone")
    expect(await screen.findByText("No catalog matches")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).not.toBeInTheDocument()
    const clearSearchButtons = screen.getAllByRole("button", {
      name: "Clear search",
    })
    const emptyClearSearch = clearSearchButtons.find((button) =>
      button.textContent?.includes("Clear search")
    )
    expect(emptyClearSearch).toBeDefined()
    await user.click(emptyClearSearch!)
    expect(search).toHaveValue("")
    expect(
      screen.getByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()

    await user.type(search, "Galaxy")
    await openCatalogFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "All brands" }))
    expect(search).toHaveValue("Galaxy")
    expect(
      await screen.findByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()

    const samsungTrigger = screen.getByRole("button", {
      name: "Actions for Samsung brand",
    })
    samsungTrigger.focus()
    await user.keyboard("{Enter}")
    expect(
      await screen.findByRole("menuitem", { name: "Show only this brand" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(samsungTrigger).toHaveFocus())
  })
})
