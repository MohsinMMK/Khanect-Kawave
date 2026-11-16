import { render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { DeviceSalePreview } from "./device-sale-preview"
import {
  fetchDevices,
  fetchSellVariants,
  fetchVariantImages,
  fetchVariantSuppliers,
} from "@/lib/api"
import type { DeviceView } from "@/lib/types"

vi.mock("@/lib/api", () => ({
  fetchDevices: vi.fn(),
  fetchSellVariants: vi.fn(),
  fetchVariantImages: vi.fn(),
  fetchVariantSuppliers: vi.fn(),
  brandLogoUrl: (id: string) => `/brand/${id}`,
  variantImageUrl: (variant: string, image: string) =>
    `/image/${variant}/${image}`,
}))
const device: DeviceView = {
  id: "device-1",
  variant_id: "variant-1",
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
      value: "990000000000010",
      manufacturer_scope: null,
    },
  ],
  warranties: [],
}
function Preview({
  identifier,
  canViewSuppliers = false,
}: {
  identifier: string
  canViewSuppliers?: boolean
}) {
  return (
    <DeviceSalePreview
      identifier={identifier}
      canViewSuppliers={canViewSuppliers}
    />
  )
}
function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchDevices).mockResolvedValue([device])
  vi.mocked(fetchSellVariants).mockResolvedValue([
    {
      id: "variant-1",
      sku: "PHONE-1",
      barcode: null,
      name: "256 GB Black",
      tracking_mode: "serialized",
      base_selling_price: "500.00",
      base_unit_symbol: null,
      is_active: true,
      product_id: "product-1",
      product_name: "Phone",
      trim_name: "Pro",
      brand_id: "brand-1",
      brand_name: "Demo",
      brand_has_logo: true,
      category_name: null,
      attributes: [{ name: "Color", value: "Black" }],
    },
  ])
  vi.mocked(fetchVariantImages).mockResolvedValue([
    {
      id: "image-1",
      variant_id: "variant-1",
      mime: "image/webp",
      position: 0,
      is_primary: true,
      is_active: true,
    },
  ])
  vi.mocked(fetchVariantSuppliers).mockResolvedValue([
    {
      supplier_id: "party-1",
      supplier_name: "Supplier A",
      receipt_count: 1,
      last_received_at: "2026-09-30",
    },
  ])
})
describe("DeviceSalePreview", () => {
  it("shows recorded identity and hides stale results immediately when the identifier changes", async () => {
    const queryClient = client()
    const view = render(
      <QueryClientProvider client={queryClient}>
        <Preview identifier="990000000000010" />
      </QueryClientProvider>
    )
    expect(
      await screen.findByRole("region", { name: "Device preview" })
    ).toBeInTheDocument()
    expect(await screen.findByText("Phone · 256 GB Black")).toBeInTheDocument()
    expect(screen.getByText("990000000000010")).toBeInTheDocument()
    expect(await screen.findByRole("img", { name: "Phone" })).toHaveAttribute(
      "src",
      "/image/variant-1/image-1"
    )
    expect(fetchVariantSuppliers).not.toHaveBeenCalled()
    view.rerender(
      <QueryClientProvider client={queryClient}>
        <Preview identifier="different" />
      </QueryClientProvider>
    )
    expect(
      screen.queryByRole("region", { name: "Device preview" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Looking up device")
  })
  it("reports ambiguous serials rather than choosing a device", async () => {
    vi.mocked(fetchDevices).mockImplementation(async (params) =>
      params?.imei ? [] : [device, { ...device, id: "device-2" }]
    )
    render(
      <QueryClientProvider client={client()}>
        <Preview identifier="SERIAL" />
      </QueryClientProvider>
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "More than one device has this serial"
    )
    expect(
      screen.queryByRole("region", { name: "Device preview" })
    ).not.toBeInTheDocument()
  })
  it("shows unavailable status and permitted SKU supplier history", async () => {
    vi.mocked(fetchDevices).mockResolvedValue([{ ...device, status: "sold" }])
    render(
      <QueryClientProvider client={client()}>
        <Preview identifier="990000000000010" canViewSuppliers />
      </QueryClientProvider>
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "cannot be added"
    )
    await waitFor(() =>
      expect(screen.getByText("Supplier A")).toBeInTheDocument()
    )
    expect(screen.getByText("Suppliers")).toBeInTheDocument()
  })
})
