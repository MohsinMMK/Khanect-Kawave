import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { Role, Variant, VariantUnitProfile } from "@/lib/types"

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

function stubCatalog({
  products = catalogProducts,
  variants = catalogVariants,
  units = catalogBaseUnits,
  brands = [],
}: {
  products?: typeof catalogProducts
  variants?: typeof catalogVariants
  units?: typeof catalogBaseUnits
  brands?: { id: string; name: string; has_logo: boolean; is_active: boolean }[]
} = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input)
      if (url.endsWith("/api/products")) return json(products)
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
      if (url.includes("/api/variants")) return json(variants)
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
}

describe("CatalogWorkspace", () => {
  it("keeps item-type help beside the step title without a duplicate row", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    const title = await screen.findByRole("heading", {
      name: "Choose item type",
    })
    const help = screen.getByRole("button", {
      name: "Explain catalog item types",
    })
    expect(title.parentElement).toContainElement(help)
    expect(screen.queryByText("Item type", { exact: true })).toBeNull()
    expect(screen.queryByText(/A model needs at least one/)).toBeNull()

    await user.click(help)
    expect(
      await screen.findByText(/Add at least one sellable option/)
    ).toBeInTheDocument()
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
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    expect(
      screen.getByRole("heading", { name: /^Apple \(\d+\)$/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /^Brand needed \(\d+\)$/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Variants" }))
    expect(screen.getAllByText("IP15-128-BLK").length).toBeGreaterThan(0)
    expect(screen.queryByText("CASE-CLEAR")).not.toBeInTheDocument()
  })

  it("sends selected brand_id when creating product", async () => {
    const posts: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/api/brands"))
          return json([
            {
              id: "brand-apple",
              name: "Apple",
              has_logo: true,
              is_active: true,
            },
          ])
        if (url.endsWith("/api/products") && init?.method === "POST") {
          const body = JSON.parse(init.body as string) as Record<
            string,
            unknown
          >
          posts.push(body)
          return json(
            {
              id: "p1",
              ...body,
              brand: "Apple",
              attributes: [],
              notes: "",
              is_active: true,
            },
            201
          )
        }
        if (url.endsWith("/api/products")) return json([])
        if (url.includes("/api/variants")) return json([])
        if (
          url.endsWith("/api/services") ||
          url.endsWith("/api/catalog/categories") ||
          url.endsWith("/api/catalog/base-units") ||
          url.endsWith("/api/catalog/unit-profiles")
        )
          return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()
    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.click(await screen.findByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Model or accessory name"), "iPhone")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: "Save model" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ name: "iPhone", brand_id: "brand-apple" })
    expect(posts[0]).not.toHaveProperty("brand")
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
    expect(
      screen.getByRole("link", { name: "View individual devices" })
    ).toHaveAttribute("href", "/devices")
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
      screen.getByRole("button", { name: "Add variant to iPhone 15" })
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
      screen.getByRole("button", { name: "Actions for IP15-128-BLK variant" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Archive variant" })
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
    await user.click(
      screen.getByRole("button", { name: "Edit variant details" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Edit variant" })
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-variant="catalog-profile"]')
    ).toHaveAttribute("data-nested-dialog-open")
    expect(screen.getByRole("textbox", { name: "SKU" })).toHaveValue(
      "IP15-128-BLK"
    )
    await user.click(screen.getByRole("button", { name: "Back to profile" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit variant" })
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
      screen.queryByRole("button", { name: "Edit variant" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Edit product information" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Profile actions" }))
    expect(
      await screen.findByRole("menuitem", { name: "Copy SKU" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Edit variant & identifiers" })
    ).not.toBeInTheDocument()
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
      screen.getByPlaceholderText("Search catalog or SKU"),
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
    await user.clear(screen.getByPlaceholderText("Search catalog or SKU"))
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
      screen.queryByRole("menuitem", { name: "Manage variant pricing" })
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
    await user.click(screen.getByRole("combobox", { name: "Variant" }))
    expect(
      await screen.findByRole("option", { name: /IP15-128-BLK/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("option", { name: /CASE-CLR/ })
    ).not.toBeInTheDocument()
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
    await screen.findByRole("dialog", { name: "Add model or accessory" })
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("combobox", { name: "Brand" })
    ).toHaveTextContent("Apple")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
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
    expect(screen.getByText("Serialized")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand Samsung brand" })
    ).toHaveAttribute("aria-expanded", "false")
    await user.click(
      screen.getByRole("button", { name: "Expand items needing a brand" })
    )
    await user.click(
      screen.getByRole("button", { name: "Expand Clear phone case" })
    )
    expect(screen.getAllByText(/Quantity.*ea/).length).toBeGreaterThan(0)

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
      await screen.findByRole("menuitem", { name: "Manage base units" })
    )
    await user.click(screen.getByRole("combobox", { name: "Quantity variant" }))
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
      await screen.findByRole("menuitem", { name: "Manage base units" })
    )
    await user.click(screen.getByRole("combobox", { name: "Quantity variant" }))
    await user.click(
      await screen.findByRole("option", {
        name: "Clear phone case · Clear · CASE-CLEAR",
      })
    )
    await user.click(screen.getByRole("combobox", { name: "Base unit" }))
    await user.click(await screen.findByRole("option", { name: "Each (ea)" }))
    await user.click(
      screen.getByRole("button", { name: "Save stock configuration" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable. Check connection and retry."
    )
    await user.click(
      screen.getByRole("button", { name: "Save stock configuration" })
    )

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

  it("opens contextual Add variant at the details step", async () => {
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "Add variant to iPhone 15" })
    )
    expect(
      await screen.findByRole("heading", { name: "Add variant" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Variant details" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Choose item type" })
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Product")).toBeDisabled()
    expect(
      screen.getByText(/adding this variant to iPhone 15/i)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save variant" })).toBeDisabled()

    await user.type(screen.getByLabelText("SKU"), "IP15-256-BLU")
    await user.type(screen.getByLabelText("Barcode"), "0123456789013")
    await user.type(screen.getByLabelText("Name"), "256 GB Blue")
    expect(screen.getByRole("button", { name: "Save variant" })).toBeEnabled()

    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("SKU")).toHaveValue("IP15-256-BLU")
    expect(screen.getByLabelText("Barcode")).toHaveValue("0123456789013")
    await user.clear(screen.getByLabelText("SKU"))
    await user.clear(screen.getByLabelText("Name"))
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      screen.queryByRole("heading", { name: "Add variant" })
    ).not.toBeInTheDocument()
  })

  it("saves phone color and storage in the generated variant name and rejects invalid capacity", async () => {
    const variantWrites: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.includes("/variants") && init?.method === "POST") {
          variantWrites.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          return json({ ...catalogVariants[0], id: "variant-new" }, 201)
        }
        if (url.endsWith("/api/products")) return json(catalogProducts)
        if (url.includes("/api/variants")) return json(catalogVariants)
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", { name: "Add variant to iPhone 15" })
    )
    await user.type(screen.getByLabelText("Color"), "Black")
    await user.type(screen.getByLabelText("Storage capacity"), "-1")
    await user.type(screen.getByLabelText("SKU"), "IP15-512-BLK")
    expect(screen.getByRole("button", { name: "Save variant" })).toBeDisabled()
    expect(
      screen.getByText("Enter a positive storage capacity.")
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("Storage capacity"))
    await user.type(screen.getByLabelText("Storage capacity"), "512")
    expect(screen.getByLabelText("Name")).toHaveValue("512 GB · Black")
    await user.click(screen.getByRole("button", { name: "Save variant" }))
    await waitFor(() => expect(variantWrites).toHaveLength(1))
    expect(variantWrites[0]).toMatchObject({
      name: "512 GB · Black",
      sku: "IP15-512-BLK",
    })
  })

  it("provides variant-specific actions without exposing cashier writes", async () => {
    authState.role = "cashier"
    stubCatalog()
    const user = userEvent.setup()
    renderCatalog()
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for IP15-128-BLK variant",
      })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Copy SKU" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "View variant details" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Add another variant" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Manage pricing" })
    ).not.toBeInTheDocument()
  })

  it("submits an optional barcode with the new variant", async () => {
    const variantWrites: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.includes("/variants") && init?.method === "POST") {
          variantWrites.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          return json({ ...catalogVariants[0], id: "variant-new" }, 201)
        }
        if (url.endsWith("/api/products")) return json(catalogProducts)
        if (url.includes("/api/variants")) return json(catalogVariants)
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "Add variant to iPhone 15" })
    )
    await user.type(screen.getByLabelText("SKU"), "IP15-256-BLU")
    await user.type(screen.getByLabelText("Barcode"), " 0012345678906 ")
    await user.type(screen.getByLabelText("Name"), "256 GB Blue")
    await user.click(screen.getByRole("button", { name: "Save variant" }))

    await waitFor(() => expect(variantWrites).toHaveLength(1))
    expect(variantWrites[0]).toMatchObject({
      sku: "IP15-256-BLU",
      barcode: "0012345678906",
      name: "256 GB Blue",
      tracking_mode: "serialized",
      required_identifier_kind: "imei",
    })
  })

  it("assigns an active base unit while creating a quantity variant", async () => {
    const variantWrites: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.includes("/variants") && init?.method === "POST") {
          variantWrites.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          return json({ ...catalogVariants[1], id: "variant-bulk" }, 201)
        }
        if (url.endsWith("/api/products")) return json(catalogProducts)
        if (url.includes("/api/variants")) return json(catalogVariants)
        if (url.endsWith("/api/catalog/base-units"))
          return json(catalogBaseUnits)
        if (url.endsWith("/api/catalog/categories")) return json([])
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()

    await user.click(
      await screen.findByRole("button", { name: "Add variant to iPhone 15" })
    )
    await user.click(screen.getByRole("radio", { name: "Quantity accessory" }))
    await user.type(screen.getByLabelText("SKU"), "RICE-BULK")
    await user.type(screen.getByLabelText("Name"), "Bulk")
    await user.click(screen.getByRole("combobox", { name: "Base unit" }))
    await user.click(await screen.findByRole("option", { name: "Each (ea)" }))
    await user.click(screen.getByRole("button", { name: "Save variant" }))

    await waitFor(() => expect(variantWrites).toHaveLength(1))
    expect(variantWrites[0]).toMatchObject({
      sku: "RICE-BULK",
      tracking_mode: "quantity",
      required_identifier_kind: null,
      base_unit_id: "unit-each",
    })
  })

  it("opens Add item sheet and keeps values after a failed save", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/api/brands"))
          return json([
            {
              id: "brand-apple",
              name: "Apple",
              has_logo: false,
              is_active: true,
            },
          ])
        if (url.endsWith("/api/products") && init?.method === "POST") {
          posts.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
          return json(
            { error: { code: "conflict", message: "Name taken" } },
            409
          )
        }
        if (url.endsWith("/api/products")) return json([])
        if (url.includes("/api/variants")) return json([])
        if (url.endsWith("/api/services")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderCatalog()
    await user.click(await screen.findByRole("button", { name: "Add item" }))
    expect(
      await screen.findByText("Add model or accessory")
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText("Model or accessory name")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Model or accessory name"), "Phone")
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: "Save model" }))
    expect(await screen.findByText("Name taken")).toHaveAttribute(
      "role",
      "alert"
    )
    expect(screen.getByLabelText("Model or accessory name")).toHaveValue(
      "Phone"
    )
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      name: "Phone",
      brand_id: "brand-apple",
      category_id: null,
      attributes: [],
    })
  })

  it("creates a product with multiple searchable attributes", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/api/brands"))
          return json([
            {
              id: "brand-apple",
              name: "Apple",
              has_logo: false,
              is_active: true,
            },
          ])
        if (url.endsWith("/api/products") && init?.method === "POST") {
          const body =
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          posts.push(body)
          return json(
            {
              id: "product-new",
              ...body,
              brand: body.brand ?? "",
              category_name: null,
              notes: "",
              is_active: true,
            },
            201
          )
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

    await user.click(await screen.findByRole("button", { name: "Add item" }))
    await user.click(await screen.findByRole("button", { name: "Continue" }))
    await user.type(
      screen.getByLabelText("Model or accessory name"),
      "Desk chair"
    )
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    await user.click(await screen.findByRole("option", { name: "Apple" }))
    await user.click(screen.getByRole("button", { name: "Add attribute" }))
    await user.type(screen.getByLabelText("Name 1"), "Color")
    await user.type(screen.getByLabelText("Value 1"), "Black")
    await user.click(screen.getByRole("button", { name: "Add attribute" }))
    await user.type(screen.getByLabelText("Name 2"), "Material")
    await user.type(screen.getByLabelText("Value 2"), "Mesh")
    await user.click(screen.getByRole("button", { name: "Save model" }))

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      name: "Desk chair",
      attributes: [
        { name: "Color", value: "Black" },
        { name: "Material", value: "Mesh" },
      ],
    })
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
    await user.clear(screen.getByLabelText("Value 1"))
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
      await screen.findByRole("menuitem", { name: "Import catalog" })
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
    expect(screen.getByRole("button", { name: "Commit import" })).toBeDisabled()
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
      "We couldn’t load products and variants. Try again to continue."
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
      screen.queryByRole("button", { name: "Add variant" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Your role can't write catalog. Ask the owner or an accountant."
      )
    ).toBeInTheDocument()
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

    await user.click(await screen.findByRole("combobox", { name: "Category" }))
    await user.click(await screen.findByRole("option", { name: "Phones" }))
    expect(
      screen.getByRole("heading", { name: /^Samsung \(\d+\)$/ })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "Category" }))
    await user.click(await screen.findByRole("option", { name: "Accessories" }))
    expect(await screen.findByText("No catalog matches")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Clear category filter" })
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
