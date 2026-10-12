import { businessQueryKey } from "@/lib/session-runtime"
import { SidebarProvider } from "@/components/ui/sidebar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import { roleCapabilities } from "@/test/permission-fixtures"

import { TradeInWorkspace } from "./trade-in-workspace"

const authState = vi.hoisted(() => ({
  user: {
    id: "books",
    username: "books",
    role: "accountant",
  } as { id: string; username: string; role: string; capabilities?: string[] },
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authState.user }),
}))

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })

function installTradeFixture({
  removeDeviceAfterPost = false,
}: {
  removeDeviceAfterPost?: boolean
} = {}) {
  let posts = 0
  let payload: unknown
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = input
      if (url.endsWith("/api/periods/open"))
        return json([
          {
            id: "per",
            name: "September 2026",
            starts_on: "2026-09-01",
            ends_on: "2026-09-30",
          },
        ])
      if (url.endsWith("/api/parties"))
        return json([
          {
            id: "ahmed",
            display_name: "Ahmed Hassan",
            is_active: true,
            is_customer: true,
            is_supplier: true,
            notes: "",
          },
          {
            id: "omar",
            display_name: "Omar Ali",
            is_active: true,
            is_customer: true,
            is_supplier: true,
            notes: "",
          },
          {
            id: "customer-only",
            display_name: "Customer Only",
            is_active: true,
            is_customer: true,
            is_supplier: false,
            notes: "",
          },
          {
            id: "inactive",
            display_name: "Inactive Dual",
            is_active: false,
            is_customer: true,
            is_supplier: true,
            notes: "",
          },
        ])
      if (url.endsWith("/api/variants"))
        return json([
          {
            id: "serial-variant",
            product_id: "product-1",
            sku: "SER",
            name: "Serial Phone",
            is_active: true,
            tracking_mode: "serialized",
            required_identifier_kind: "serial",
          },
          {
            id: "imei-variant",
            product_id: "product-2",
            sku: "IMEI",
            name: "Dual SIM Phone",
            is_active: true,
            tracking_mode: "serialized",
            required_identifier_kind: "imei",
          },
        ])
      if (url.includes("/api/devices"))
        return json(
          removeDeviceAfterPost && posts > 0
            ? []
            : [
                {
                  id: "device",
                  variant_id: "imei-variant",
                  status: "available",
                  identifiers: [
                    {
                      identifier_type: "imei",
                      value: "OUT-1",
                      manufacturer_scope: null,
                    },
                    {
                      identifier_type: "imei",
                      value: "OUT-2",
                      manufacturer_scope: null,
                    },
                  ],
                },
              ]
        )
      if (url.endsWith("/api/cash-sessions")) return json([])
      if (url.endsWith("/api/trade-ins") && init?.method === "POST") {
        posts += 1
        payload = typeof init.body === "string" ? JSON.parse(init.body) : null
        return json(
          {
            offset_amount: "50.00",
            sale: { id: "sale-doc", doc_number: "SI-9", party_id: "ahmed" },
            purchase: {
              id: "purchase-doc",
              doc_number: "PO-9",
              party_id: "ahmed",
            },
          },
          201
        )
      }
      return json({ error: { message: url } }, 404)
    })
  )
  return {
    getPayload: () => payload,
    getPosts: () => posts,
  }
}

function renderTrade() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const trade = createRoute({
    getParentRoute: () => root,
    path: "/trade-ins",
    component: TradeInWorkspace,
  })
  const document = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Document detail</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([trade, document]),
    history: createMemoryHistory({ initialEntries: ["/trade-ins"] }),
  })
  return {
    queryClient,
    ...render(
      <SidebarProvider>
        <RouterProvider router={router} />
      </SidebarProvider>
    ),
  }
}

async function chooseCustomerAndPeriod(
  user: ReturnType<typeof userEvent.setup>
) {
  await user.click(await screen.findByRole("radio", { name: /Ahmed Hassan/ }))
  await user.click(screen.getByRole("button", { name: "Continue" }))
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "When should this be recorded?" })
    ).toHaveFocus()
  )
  await user.click(await screen.findByLabelText("Accounting period"))
  await user.click(
    await screen.findByRole("option", { name: /September 2026/ })
  )
  await user.click(screen.getByRole("button", { name: "Continue" }))
}

async function chooseOutgoingDevice(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Continue" }))
  await user.click(
    await screen.findByRole("radio", { name: /IMEI OUT-1 \/ IMEI OUT-2/ })
  )
  await user.type(screen.getByLabelText("Sale price"), "200")
  await user.click(screen.getByRole("button", { name: "Continue" }))
}

async function completePayments(
  user: ReturnType<typeof userEvent.setup>,
  offset = "50"
) {
  await user.click(screen.getAllByRole("button", { name: "Set payment" })[0])
  await user.type(await screen.findByLabelText("On account QAR"), "100")
  await user.click(screen.getByRole("button", { name: "Done" }))
  await user.click(screen.getByRole("button", { name: "Set payment" }))
  await user.type(await screen.findByLabelText("On account QAR"), "200")
  await user.click(screen.getByRole("button", { name: "Done" }))
  await user.type(screen.getByLabelText("Applied amount"), offset)
}

async function completeSplitPayments(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getAllByRole("button", { name: "Set payment" })[0])
  await user.type(await screen.findByLabelText("Cash QAR"), "20")
  await user.type(screen.getByLabelText("Card terminal QAR"), "30")
  await user.type(screen.getByLabelText("Terminal reference"), "PUR-TERM")
  await user.type(screen.getByLabelText("On account QAR"), "50")
  await user.click(screen.getByRole("button", { name: "Done" }))

  await user.click(screen.getByRole("button", { name: "Set payment" }))
  await user.type(await screen.findByLabelText("Card terminal QAR"), "20")
  await user.type(screen.getByLabelText("Terminal reference"), "SALE-TERM")
  await user.type(screen.getByLabelText("Bank transfer QAR"), "80")
  await user.type(screen.getByLabelText("On account QAR"), "100")
  await user.click(screen.getByRole("button", { name: "Done" }))
  await user.type(screen.getByLabelText("Applied amount"), "40")
}

describe("TradeInWorkspace", () => {
  it("asks for the purchase permission when the owner turned it off", async () => {
    installTradeFixture()
    const previous = authState.user
    authState.user = {
      ...previous,
      capabilities: roleCapabilities("accountant", { purchase_record: false }),
    }
    try {
      renderTrade()
      expect(await screen.findByText("Not permitted")).toBeVisible()
      expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    } finally {
      authState.user = previous
    }
  })

  it("posts a contract-valid serial trade-in and exposes both documents", async () => {
    const fixture = installTradeFixture({ removeDeviceAfterPost: true })
    const { queryClient } = renderTrade()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const user = userEvent.setup()

    await chooseCustomerAndPeriod(user)
    await user.click(await screen.findByLabelText("Incoming model"))
    await user.click(
      await screen.findByRole("option", { name: /SER · Serial Phone/ })
    )
    await user.type(screen.getByLabelText("Agreed purchase value"), "100")
    await user.type(screen.getByLabelText("Serial number"), "SER-1")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.type(screen.getByLabelText("Brand"), "Acme")
    await chooseOutgoingDevice(user)
    await completePayments(user)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      screen.getByText(
        /Stock and accounts only change once saving is confirmed/
      )
    ).toBeVisible()
    expect(screen.getByText(/saved twice/)).toBeVisible()
    expect(screen.queryByText(/Server confirmation/)).not.toBeInTheDocument()
    expect(screen.queryByText(/server confirms/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))

    await waitFor(() => expect(fixture.getPosts()).toBe(1))
    expect(fixture.getPayload()).toMatchObject({
      idempotency_key: expect.stringMatching(/^ti-/),
      period_id: "per",
      party_id: "ahmed",
      offset_amount: "50.00",
      purchase: {
        idempotency_key: expect.stringMatching(/^ti-p-/),
        period_id: "per",
        party_id: "ahmed",
        source: "individual",
        devices: [
          {
            variant_id: "serial-variant",
            identifiers: [
              {
                identifier_type: "serial",
                value: "SER-1",
                manufacturer_scope: "Acme",
              },
            ],
          },
        ],
        settlements: [{ method: "on_account", amount: "100.00" }],
      },
      sale: {
        idempotency_key: expect.stringMatching(/^ti-s-/),
        period_id: "per",
        party_id: "ahmed",
        lines: [{ kind: "device", device_id: "device" }],
        settlements: [{ method: "on_account", amount: "200.00" }],
      },
    })
    expect(
      await screen.findByRole("heading", { name: "Trade-in saved" })
    ).toBeInTheDocument()
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: businessQueryKey(["documents"]),
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: businessQueryKey(["devices"]),
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: businessQueryKey(["reports"]),
    })
    expect(screen.getByRole("link", { name: "View sale" })).toHaveAttribute(
      "href",
      "/documents/sale-doc"
    )
    expect(screen.getByRole("link", { name: "View purchase" })).toHaveAttribute(
      "href",
      "/documents/purchase-doc"
    )
    expect(
      screen.queryByRole("button", { name: "Save trade-in" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Back" })
    ).not.toBeInTheDocument()
    expect(fixture.getPosts()).toBe(1)

    await user.click(
      screen.getByRole("button", { name: "Start another trade-in" })
    )
    expect(
      await screen.findByRole("heading", { name: "Who is trading in?" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "View sale" })
    ).not.toBeInTheDocument()
    expect(fixture.getPosts()).toBe(1)
  })

  it("shows only eligible customers and retains the selected draft on Back", async () => {
    installTradeFixture()
    renderTrade()
    const user = userEvent.setup()

    expect(
      await screen.findByRole("heading", { name: "Who is trading in?" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Accounting period")).not.toBeInTheDocument()
    expect(screen.queryByText("Customer Only")).not.toBeInTheDocument()
    expect(screen.queryByText("Inactive Dual")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.type(
      screen.getByLabelText("Search eligible customers by name"),
      "omar"
    )
    expect(
      screen.queryByRole("radio", { name: /Ahmed Hassan/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /Omar Ali/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Back" }))

    const heading = screen.getByRole("heading", { name: "Who is trading in?" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByRole("radio", { name: /Omar Ali/ })).toBeChecked()
    expect(
      screen.getByLabelText("Search eligible customers by name")
    ).toHaveValue("omar")
  })

  it("preserves dual IMEI and blocks an offset above either on-account amount", async () => {
    const fixture = installTradeFixture()
    renderTrade()
    const user = userEvent.setup()

    await chooseCustomerAndPeriod(user)
    await user.click(await screen.findByLabelText("Incoming model"))
    await user.click(
      await screen.findByRole("option", { name: /IMEI · Dual SIM Phone/ })
    )
    await user.type(screen.getByLabelText("Agreed purchase value"), "100")
    await user.type(screen.getByLabelText("IMEI 1"), "IN-1")
    await user.type(screen.getByLabelText("IMEI 2"), "IN-2")
    await chooseOutgoingDevice(user)
    await completePayments(user, "150")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.clear(screen.getByLabelText("Applied amount"))
    await user.type(screen.getByLabelText("Applied amount"), "50")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      screen.getByRole("heading", { name: "Ready to save this trade-in?" })
    ).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Save trade-in" }))

    await waitFor(() => expect(fixture.getPosts()).toBe(1))
    expect(fixture.getPayload()).toMatchObject({
      purchase: {
        devices: [
          {
            identifiers: [
              { identifier_type: "imei", value: "IN-1" },
              { identifier_type: "imei", value: "IN-2" },
            ],
          },
        ],
      },
    })
  })

  it("shows every split-payment amount, terminal reference, total, and transaction-specific remainder", async () => {
    installTradeFixture()
    renderTrade()
    const user = userEvent.setup()

    await chooseCustomerAndPeriod(user)
    await user.click(await screen.findByLabelText("Incoming model"))
    await user.click(
      await screen.findByRole("option", { name: /SER · Serial Phone/ })
    )
    await user.type(screen.getByLabelText("Agreed purchase value"), "100")
    await user.type(screen.getByLabelText("Serial number"), "SPLIT-1")
    await user.type(screen.getByLabelText("Brand"), "Acme")
    await chooseOutgoingDevice(user)
    await completeSplitPayments(user)
    await user.click(screen.getByRole("button", { name: "Continue" }))

    const incoming = within(
      screen.getByRole("group", { name: "Incoming payment details" })
    )
    expect(incoming.getByText("Cash")).toBeInTheDocument()
    expect(incoming.getByText("QAR 20.00")).toBeInTheDocument()
    expect(incoming.getByText(/Ref PUR-TERM/)).toBeInTheDocument()
    expect(incoming.getByText("QAR 100.00")).toBeInTheDocument()
    expect(
      incoming.getByText(
        /Left on account for this trade-in after the applied amount/
      )
    ).toHaveTextContent("QAR 10.00")
    expect(
      incoming.getByText(/not the customer's current balance/)
    ).toBeInTheDocument()

    const outgoing = within(
      screen.getByRole("group", { name: "Outgoing payment details" })
    )
    expect(outgoing.getByText("Bank transfer")).toBeInTheDocument()
    expect(outgoing.getByText("QAR 80.00")).toBeInTheDocument()
    expect(outgoing.getByText(/Ref SALE-TERM/)).toBeInTheDocument()
    expect(outgoing.getByText("QAR 200.00")).toBeInTheDocument()
    expect(
      outgoing.getByText(
        /Left on account for this trade-in after the applied amount/
      )
    ).toHaveTextContent("QAR 60.00")
  })

  it("fails closed when a selected period, variant, or outgoing device disappears", async () => {
    installTradeFixture()
    const { queryClient } = renderTrade()
    const user = userEvent.setup()

    await chooseCustomerAndPeriod(user)
    await act(async () => {
      queryClient.setQueryData(keys.openPeriods, [])
      await Promise.resolve()
    })
    expect(
      await screen.findByRole("heading", {
        name: "When should this be recorded?",
      })
    ).toHaveFocus()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: keys.openPeriods })
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByLabelText("Incoming model"))
    await user.click(
      await screen.findByRole("option", { name: /IMEI · Dual SIM Phone/ })
    )
    await user.type(screen.getByLabelText("Agreed purchase value"), "100")
    await user.type(screen.getByLabelText("IMEI 1"), "STALE-IN")
    await user.click(screen.getByRole("button", { name: "Continue" }))

    await act(async () => {
      queryClient.setQueryData(keys.variants, [])
      await Promise.resolve()
    })
    expect(
      await screen.findByRole("heading", { name: "What are they trading in?" })
    ).toHaveFocus()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: keys.variants })
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      await screen.findByRole("radio", { name: /IMEI OUT-1 \/ IMEI OUT-2/ })
    )
    await user.type(screen.getByLabelText("Sale price"), "200")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await completePayments(user)
    await user.click(screen.getByRole("button", { name: "Continue" }))

    await act(async () => {
      queryClient.setQueryData(keys.devices("available"), [])
      await Promise.resolve()
    })
    expect(
      await screen.findByRole("heading", {
        name: "Which device are they taking?",
      })
    ).toHaveFocus()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Save trade-in" })
    ).not.toBeInTheDocument()
  })
})
