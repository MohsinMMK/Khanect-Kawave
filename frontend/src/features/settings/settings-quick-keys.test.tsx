import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test"

import type { PosQuickKeys } from "@/lib/types"

import { QuickKeysSection } from "./settings-quick-keys"

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function variant(id: string, sku: string, name: string, tracking = "quantity") {
  return {
    id,
    sku,
    name,
    tracking_mode: tracking,
    barcode: null,
    base_selling_price: null,
    base_unit_symbol: "ea",
    is_active: true,
    product_id: `${id}-product`,
    product_name: "",
    trim_name: null,
    brand_id: null,
    brand_name: "",
    brand_has_logo: false,
    category_name: null,
    attributes: [],
  }
}

const empty: PosQuickKeys = { pages: [], version: 0, can_edit: true }

const drinks: PosQuickKeys = {
  version: 3,
  can_edit: true,
  pages: [
    {
      name: "Drinks",
      keys: [
        { kind: "variant", id: "latte", name: "Latte", available: true },
        { kind: "service", id: "delivery", name: "Delivery", available: true },
        { kind: "variant", id: "old-tea", name: "Old tea", available: false },
      ],
    },
  ],
}

type Put = { pages: unknown; expected_version: number | null }

/** Serves the layout and the choices; `onPut` answers a save. */
function stubShop(
  layout: PosQuickKeys,
  onPut: (body: Put) => Response = (body) =>
    json({ ...layout, version: (body.expected_version ?? 0) + 1 })
) {
  const puts: Put[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/pos-quick-keys")) {
        if (init?.method === "PUT") {
          const body = JSON.parse(init.body as string) as Put
          puts.push(body)
          return onPut(body)
        }
        return json(layout)
      }
      if (input.endsWith("/api/pos/sell-variants"))
        return json([
          variant("latte", "LATTE", "Latte"),
          variant("cake", "CAKE", "Cake"),
          // Devices sell by IMEI, so they are never offered as keys.
          variant("phone", "PHONE", "Phone", "serialized"),
        ])
      if (input.endsWith("/api/services"))
        return json([{ id: "delivery", name: "Delivery", is_active: true }])
      return json([])
    })
  )
  return puts
}

function renderSection(canEdit = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <QuickKeysSection canEdit={canEdit} />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: "/" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  return userEvent.setup()
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("QuickKeysSection", () => {
  it("builds a first page from nothing and saves it as a first save", async () => {
    const puts = stubShop(empty)
    const user = renderSection()
    expect(await screen.findByText("No quick keys yet")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Add page" }))
    expect(screen.getByLabelText("Page name")).toHaveValue("Page 1")
    expect(screen.getByText("No keys on this page yet.")).toBeInTheDocument()

    await user.click(screen.getByLabelText("Add a key"))
    const listbox = await screen.findByRole("listbox")
    // Items sold by quantity and services are offered; devices are not.
    expect(within(listbox).queryByText("Phone")).toBeNull()
    await user.click(within(listbox).getByText("Cake"))
    await user.click(screen.getByLabelText("Add a key"))
    await user.click(
      within(await screen.findByRole("listbox")).getByText("Delivery")
    )

    const keys = screen.getByRole("list", { name: "Keys on Page 1" })
    expect(within(keys).getByText("Cake")).toBeInTheDocument()
    expect(within(keys).getByText("CAKE")).toBeInTheDocument()
    expect(within(keys).getByText("Service")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Save quick keys" }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toEqual({
      pages: [
        {
          name: "Page 1",
          keys: [
            { kind: "variant", id: "cake" },
            { kind: "service", id: "delivery" },
          ],
        },
      ],
      expected_version: null,
    })
  })

  it("reorders and removes keys, keeps an archived one, and saves over the version it read", async () => {
    const puts = stubShop(drinks)
    const user = renderSection()
    const keys = await screen.findByRole("list", { name: "Keys on Drinks" })
    expect(within(keys).getByText("Not selling")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Move Latte up" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Move Old tea down" })
    ).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Move Delivery up" }))
    await user.click(screen.getByRole("button", { name: "Remove Latte" }))
    await user.click(screen.getByRole("button", { name: "Save quick keys" }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toEqual({
      pages: [
        {
          name: "Drinks",
          keys: [
            { kind: "service", id: "delivery" },
            { kind: "variant", id: "old-tea" },
          ],
        },
      ],
      expected_version: 3,
    })
  })

  it("blocks a save while a page name is blank or taken", async () => {
    const puts = stubShop(drinks)
    const user = renderSection()
    const name = await screen.findByLabelText("Page name")
    await user.clear(name)
    expect(screen.getByText("Use 1 to 24 characters.")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save quick keys" })
    ).toBeDisabled()

    await user.type(name, "Food")
    await user.click(screen.getByRole("button", { name: "Add page" }))
    const names = screen.getAllByLabelText("Page name")
    await user.clear(names[1])
    await user.type(names[1], " food ")
    // Both pages with the name say so.
    expect(screen.getAllByText("Another page has this name.")).toHaveLength(2)
    expect(
      screen.getByRole("button", { name: "Save quick keys" })
    ).toBeDisabled()
    expect(puts).toHaveLength(0)
  })

  it("shows why a save was refused when another device changed the keys", async () => {
    stubShop(drinks, () =>
      json(
        {
          error: {
            code: "conflict",
            message:
              "The quick keys changed on another device. Reload to see them.",
          },
        },
        409
      )
    )
    const user = renderSection()
    await user.click(
      await screen.findByRole("button", { name: "Remove Latte" })
    )
    await user.click(screen.getByRole("button", { name: "Save quick keys" }))
    expect(
      await screen.findByText(
        "Not saved. The quick keys changed on another device. Reload to see them."
      )
    ).toBeInTheDocument()
  })

  it("shows the layout without editing controls to someone who cannot change the catalog", async () => {
    stubShop({ ...drinks, can_edit: false })
    renderSection(false)
    expect(
      await screen.findByRole("list", { name: "Keys on Drinks" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add page" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Remove Latte" })).toBeNull()
    expect(screen.queryByLabelText("Add a key")).toBeNull()
    expect(screen.getByLabelText("Page name")).toBeDisabled()
  })
})
