import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { SaleDeviceFinder } from "./sale-device-finder"
import { deviceLookupCode } from "./sale-item-lookup"
import { fetchAllDevices, fetchBrands } from "@/lib/api"
import type { DeviceView } from "@/lib/types"

vi.mock("@/lib/api", () => ({
  brandLogoUrl: (id: string) => `/api/brands/${id}/logo`,
  fetchAllDevices: vi.fn(),
  fetchBrands: vi.fn(),
}))

function device(
  id: string,
  overrides: Partial<DeviceView>,
  identifiers: Array<[string, string]>
): DeviceView {
  return {
    id,
    variant_id: `variant-${id}`,
    product_name: "iPhone 15",
    product_brand: "Apple",
    product_category: "Smartphones",
    variant_name: "128 GB · Blue",
    sku: `SKU-${id}`,
    condition_at_acquisition: "new",
    status: "available",
    acquisition_cost: null,
    current_cost: null,
    notes: "",
    identifiers: identifiers.map(([identifier_type, value], index) => ({
      id: `${id}-identifier-${index}`,
      identifier_type,
      value,
      manufacturer_scope: null,
    })),
    warranties: [],
    ...overrides,
  }
}

const iphone = device("iphone", {}, [["imei", "990000000000028"]])
const usedIphone = device("used-iphone", { condition_at_acquisition: "used" }, [
  ["imei", "990000000000036"],
])
const galaxy = device(
  "galaxy",
  {
    product_name: "Galaxy S24",
    product_brand: "Samsung",
    variant_name: "256 GB · Black",
  },
  [
    ["serial", "R5CW00001"],
    ["imei", "350000000000011"],
  ]
)
const laptop = device(
  "laptop",
  {
    product_name: "EliteBook 840 G10",
    product_brand: "HP",
    product_category: "Laptops",
    variant_name: "Core i7 / 16 GB",
  },
  [["serial", "5CG0000001"]]
)
const untyped = device(
  "untyped",
  {
    product_name: "Studio Speaker",
    product_brand: "Demo Audio",
    product_category: null,
  },
  [["serial", "DA0000001"]]
)
const inCart = device("in-cart", {}, [["imei", "990000000000044"]])

function renderFinder(
  identifier: string,
  onPick: (picked: DeviceView) => void = vi.fn()
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const finder = (code: string) => (
    <QueryClientProvider client={client}>
      <SaleDeviceFinder
        identifier={code}
        existingDeviceIds={["in-cart"]}
        onPick={onPick}
      />
    </QueryClientProvider>
  )
  const view = render(finder(identifier))
  return { rerender: (code: string) => view.rerender(finder(code)) }
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

beforeEach(() => {
  vi.mocked(fetchBrands).mockReset().mockResolvedValue([])
  vi.mocked(fetchAllDevices)
    .mockReset()
    .mockResolvedValue({
      devices: [iphone, usedIphone, galaxy, laptop, untyped, inCart],
      complete: true,
    })
})

// By label: an open list hides the rest of the page from role queries.
const search = () =>
  screen.getByLabelText("Find a device", { selector: "input" })

async function openList() {
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Show devices in stock" }))
  return within(
    await screen.findByRole("listbox", { name: "Devices in stock" })
  ).getAllByRole("option")
}

async function choose(label: string, option: string) {
  const user = userEvent.setup()
  await user.click(screen.getByLabelText(label))
  await user.click(await screen.findByRole("option", { name: option }))
}

describe("deviceLookupCode", () => {
  it("prefers the IMEI over other identifiers", () => {
    expect(deviceLookupCode(galaxy)).toBe("350000000000011")
    expect(
      deviceLookupCode(device("serial-only", {}, [["serial", "SN-1"]]))
    ).toBe("SN-1")
  })
})

describe("SaleDeviceFinder", () => {
  it("drops every device in stock down, leaving out devices in the cart", async () => {
    const user = userEvent.setup()
    renderFinder("")
    expect(
      await screen.findByText(
        "5 devices in stock. Search, or open the list to choose."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("option")).not.toBeInTheDocument()
    const options = await openList()
    expect(options).toHaveLength(5)
    expect(
      options.some((option) => option.textContent?.includes("990000000000044"))
    ).toBe(false)

    await user.type(search(), "iphone 0036")
    const matches = await screen.findAllByRole("option")
    expect(matches).toHaveLength(1)
    expect(matches[0]).toHaveTextContent("990000000000036")
  })

  it("says when the devices in stock were cut and points to an exact search", async () => {
    vi.mocked(fetchAllDevices).mockResolvedValue({
      devices: [iphone, galaxy],
      complete: false,
    })
    renderFinder("")
    expect(
      await screen.findByText(
        /Only the first 2 devices in stock are loaded; type the full IMEI or serial number to find another\./
      )
    ).toBeInTheDocument()
  })

  it("gives way to the device preview once an identifier matches", async () => {
    const { rerender } = renderFinder("")
    await screen.findByText(/5 devices in stock/)
    rerender("990000000000028")
    expect(
      screen.queryByLabelText("Find a device", { selector: "input" })
    ).not.toBeInTheDocument()
  })

  it("does not match a device that is already in the cart", async () => {
    renderFinder("990000000000044")
    expect(
      await screen.findByText(
        "5 devices in stock. Search, or open the list to choose."
      )
    ).toBeInTheDocument()
    expect(search()).toHaveValue("")
  })

  it("hands the picked device back and clears the search", async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    renderFinder("", onPick)
    await screen.findByText(/5 devices in stock/)

    await user.type(search(), "galaxy")
    await user.click(await screen.findByRole("option", { name: /Galaxy S24/ }))
    expect(onPick).toHaveBeenCalledWith(galaxy)
    expect(search()).toHaveValue("")
    expect(screen.queryByRole("option")).not.toBeInTheDocument()
  })

  it("narrows brands by type and drops a brand the new type has none of", async () => {
    const user = userEvent.setup()
    renderFinder("")
    await screen.findByText(/5 devices in stock/)

    await choose("Type", "Smartphones")
    expect(await openList()).toHaveLength(3)
    await user.keyboard("{Escape}")

    await user.click(screen.getByLabelText("Brand"))
    expect(
      await screen.findByRole("option", { name: /Samsung/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /HP/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole("option", { name: /Samsung/ }))

    await choose("Type", "Laptops")
    expect(screen.getByLabelText("Brand")).toHaveTextContent("All brands")
    const options = await openList()
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent("5CG0000001")
  })
})
