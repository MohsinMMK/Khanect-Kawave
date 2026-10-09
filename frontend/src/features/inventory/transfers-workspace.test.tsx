import { SidebarProvider } from "@/components/ui/sidebar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, InventoryTransfer } from "@/lib/types"
import { TransfersWorkspace } from "./transfers-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "books", role: "accountant" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: authMock.user,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  authMock.user = { id: "u1", username: "books", role: "accountant" }
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function draftTransfer(): InventoryTransfer {
  return {
    id: "tr-1",
    source_location_id: "loc-main",
    dest_location_id: "loc-branch",
    status: "draft",
    note: "restock",
    lines: [
      {
        id: "line-1",
        variant_id: "variant-q",
        device_id: null,
        requested_quantity: "4.0000",
        dispatched_quantity: "0.0000",
        received_quantity: "0.0000",
        returned_quantity: "0.0000",
        lost_quantity: "0.0000",
        carried_unit_cost: "0.00",
        carried_value: "0.00",
      },
    ],
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    dispatched_at: null,
    completed_at: null,
  }
}

function renderWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/transfers",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <TransfersWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: ["/transfers"] }),
  })
  return render(<RouterProvider router={router} />)
}

const VARIANTS = [
  {
    id: "variant-q",
    product_id: "product-q",
    name: "Cable",
    sku: "CABLE",
    tracking_mode: "quantity",
    is_active: true,
    condition_default: "new",
    barcode: null,
    required_identifier_kind: null,
    base_selling_price: null,
  },
  {
    id: "variant-r",
    product_id: "product-r",
    name: "Charger",
    sku: "CHARGER",
    tracking_mode: "quantity",
    is_active: true,
    condition_default: "new",
    barcode: null,
    required_identifier_kind: null,
    base_selling_price: null,
  },
]

const LOCATIONS = [
  { id: "loc-main", code: "MAIN", name: "Current shop" },
  { id: "loc-branch", code: "DOHA-2", name: "Branch counter" },
]

describe("TransfersWorkspace", () => {
  it("cashiers see a restriction without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(await screen.findByText(/no transfer/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("excludes reserved transit ID but allows a user-owned TRANSIT code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations"))
          return json([
            ...LOCATIONS,
            { id: "loc_transit", code: "TRANSIT-1", name: "In transit" },
            { id: "user-transit", code: "TRANSIT", name: "User warehouse" },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("combobox", { name: /Source/ }))
    expect(
      await screen.findByRole("option", { name: /User warehouse/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /TRANSIT-1/ })).toBeNull()
  })

  it("creates a draft then dispatches the full draft", async () => {
    const posts: { url: string; body: string }[] = []
    let current = draftTransfer()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (
          input.endsWith("/api/inventory/transfers") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([current])
        }
        if (input.endsWith("/api/inventory/transfers/tr-1")) {
          return json(current)
        }
        if (
          input.endsWith("/api/inventory/transfers") &&
          init?.method === "POST"
        ) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          return json(current, 201)
        }
        if (input.endsWith("/api/inventory/transfers/tr-1/dispatch")) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          current = { ...current, status: "dispatched" }
          return json(current)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("restock")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Open" }))
    expect(
      await screen.findByText(
        "Dispatch moves the full requested quantity of every line from source into transit."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText("Move quantity for variant-q")
    ).not.toBeInTheDocument()
    const dispatchQuantity = screen.getByText("4.0000", { exact: true })
    expect(dispatchQuantity.tagName).toBe("BDI")
    expect(dispatchQuantity).toHaveAttribute("dir", "ltr")
    expect(
      screen.getByText(
        "requested 4.0000 · dispatched 0.0000 · received 0.0000 · returned 0.0000 · lost 0.0000"
      )
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: "Dispatch full draft" })
    )
    await waitFor(() => {
      expect(posts.some((request) => request.url.endsWith("/dispatch"))).toBe(
        true
      )
    })
    const dispatch = posts.find((request) => request.url.endsWith("/dispatch"))
    expect(JSON.parse(dispatch!.body)).toEqual({
      idempotency_key: expect.any(String),
    })
    expect(await screen.findAllByText("dispatched")).toHaveLength(2)
  })

  it("retry after a lost response reuses the idempotency key", async () => {
    const attempts: string[] = []
    let current = { ...draftTransfer(), status: "dispatched" }
    let failNext = true
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers")) return json([current])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        if (input.endsWith("/api/inventory/transfers/tr-1/receive")) {
          attempts.push((init?.body as string) ?? "")
          // The first attempt commits server-side but its response never
          // arrives; the retry must replay under the same key, not post
          // a second movement.
          if (failNext) {
            failNext = false
            throw new Error("response lost")
          }
          return json(current)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await user.type(
      await screen.findByLabelText("Move quantity for variant-q"),
      "1"
    )
    await user.click(screen.getByRole("button", { name: "Receive" }))
    expect(
      await screen.findByText("Transfer action failed")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Receive" }))
    await waitFor(() => expect(attempts).toHaveLength(2))
    const first = JSON.parse(attempts[0])
    const second = JSON.parse(attempts[1])
    expect(first.lines).toEqual(second.lines)
    expect(second.idempotency_key).toBe(first.idempotency_key)
  })

  it("a new operation after success gets a fresh key", async () => {
    const attempts: string[] = []
    let current = { ...draftTransfer(), status: "dispatched" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers")) return json([current])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        if (input.endsWith("/api/inventory/transfers/tr-1/receive")) {
          attempts.push((init?.body as string) ?? "")
          return json(current)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    const qty = await screen.findByLabelText("Move quantity for variant-q")
    await user.type(qty, "1")
    await user.click(screen.getByRole("button", { name: "Receive" }))
    await waitFor(() => expect(attempts).toHaveLength(1))
    // Success clears inputs and the key; the next attempt is a new operation.
    await user.type(
      await screen.findByLabelText("Move quantity for variant-q"),
      "0.5"
    )
    await user.click(screen.getByRole("button", { name: "Receive" }))
    await waitFor(() => expect(attempts).toHaveLength(2))
    expect(JSON.parse(attempts[1]).idempotency_key).not.toBe(
      JSON.parse(attempts[0]).idempotency_key
    )
  })

  it("rejects a partially completed draft row without sending any request", async () => {
    const posts: { url: string; body: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (
          input.endsWith("/api/inventory/transfers") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([])
        }
        if (
          input.endsWith("/api/inventory/transfers") &&
          init?.method === "POST"
        ) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          return json(draftTransfer(), 201)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("New draft transfer")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create draft" })).toBeNull()
    await user.click(screen.getByRole("combobox", { name: "Source" }))
    await user.click(await screen.findByRole("option", { name: /MAIN/ }))
    await user.click(screen.getByRole("combobox", { name: "Destination" }))
    await user.click(await screen.findByRole("option", { name: /DOHA-2/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("combobox", { name: "Item 1" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.type(screen.getByLabelText("Quantity row 1"), "2")
    await user.click(screen.getByRole("button", { name: "Add line" }))
    // Second row names a variant but no quantity: Lines stays invalid, so
    // review (and its Create draft) is unreachable and nothing posts.
    await user.click(screen.getByRole("combobox", { name: "Item 2" }))
    await user.click(
      await screen.findByRole("option", { name: "Charger · CHARGER" })
    )
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Create draft" })).toBeNull()
    expect(posts).toHaveLength(0)
  })

  it.each(["accountant", "owner"] as const)(
    "cancelled drafts have no movement controls or mutations for %s",
    async (role) => {
      authMock.user = { id: "u1", username: "books", role }
      const mutations: string[] = []
      const cancelled = { ...draftTransfer(), status: "cancelled" }
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if ((init?.method ?? "GET") !== "GET") mutations.push(input)
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers"))
            return json([cancelled])
          if (input.endsWith("/api/inventory/transfers/tr-1"))
            return json(cancelled)
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      expect(
        await screen.findByText("Cancelled draft. No stock was moved.")
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          "requested 4.0000 · dispatched 0.0000 · received 0.0000 · returned 0.0000 · lost 0.0000"
        )
      ).toBeInTheDocument()
      expect(screen.queryByLabelText(/Move quantity/)).not.toBeInTheDocument()
      for (const name of [
        "Dispatch full draft",
        "Cancel draft",
        "Receive",
        "Return remainder to source",
        "Post transit loss",
      ]) {
        expect(screen.queryByRole("button", { name })).not.toBeInTheDocument()
      }
      expect(
        screen.queryByRole("region", { name: "Transit loss" })
      ).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Note")).not.toBeInTheDocument()
      expect(screen.queryByText(/reverse-direction/)).not.toBeInTheDocument()
      expect(mutations).toEqual([])
    }
  )

  it.each([
    { status: "dispatched", role: "accountant" },
    { status: "dispatched", role: "owner" },
    { status: "partially_received", role: "accountant" },
    { status: "partially_received", role: "owner" },
  ] as const)(
    "$status preserves partial receive and return controls for $role",
    async ({ status, role }) => {
      authMock.user = { id: "u1", username: "books", role }
      const posts: { url: string; body: string }[] = []
      const current: InventoryTransfer = {
        ...draftTransfer(),
        status,
        lines: draftTransfer().lines.map((line) => ({
          ...line,
          dispatched_quantity: "4.0000",
          received_quantity:
            status === "partially_received" ? "2.7500" : "0.0000",
        })),
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (init?.method === "POST") {
            posts.push({ url: input, body: (init.body as string) ?? "" })
            return json(current)
          }
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers")) return json([current])
          if (input.endsWith("/api/inventory/transfers/tr-1"))
            return json(current)
          if (input.endsWith("/api/periods")) return json([])
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      const quantity = await screen.findByLabelText(
        "Move quantity for variant-q"
      )
      expect(quantity).toHaveAttribute(
        "placeholder",
        status === "partially_received" ? "1.2500" : "4.0000"
      )
      expect(
        screen.queryByRole("button", { name: "Dispatch full draft" })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Cancel draft" })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Post transit loss" }) !== null
      ).toBe(role === "owner")
      await user.type(quantity, "0.2500")
      await user.click(screen.getByRole("button", { name: "Receive" }))
      await waitFor(() => expect(posts).toHaveLength(1))
      await waitFor(() => expect(quantity).toHaveValue(""))
      await user.type(quantity, "0.1250")
      await user.click(
        screen.getByRole("button", { name: "Return remainder to source" })
      )
      await waitFor(() => expect(posts).toHaveLength(2))
      expect(posts[0].url).toMatch(/\/tr-1\/receive$/)
      expect(JSON.parse(posts[0].body)).toEqual({
        idempotency_key: expect.any(String),
        lines: [
          { variant_id: "variant-q", device_id: null, quantity: "0.2500" },
        ],
      })
      expect(posts[1].url).toMatch(/\/tr-1\/return$/)
      expect(JSON.parse(posts[1].body)).toEqual({
        idempotency_key: expect.any(String),
        lines: [
          { variant_id: "variant-q", device_id: null, quantity: "0.1250" },
        ],
      })
    }
  )

  it.each(["received", "closed"])(
    "%s transfers hide movement actions and explain finality",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers")) {
            return json([{ ...draftTransfer(), status }])
          }
          if (input.endsWith("/api/inventory/transfers/tr-1")) {
            return json({ ...draftTransfer(), status })
          }
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      expect(
        await screen.findByText(/reverse-direction transfer/)
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Receive" })
      ).not.toBeInTheDocument()
    }
  )
})
