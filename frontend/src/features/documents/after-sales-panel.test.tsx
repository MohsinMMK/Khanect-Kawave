import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { useState } from "react"

import type { FulfillmentRecord, FulfillmentWorkspace } from "@/lib/types"
import { AfterSalesPanel } from "./after-sales-panel"

const identity = {
  recorded_at_posting: true,
  product_name: "Cable product",
  variant_name: "USB-C cable",
  sku: "CABLE-1",
  base_unit_name: "Piece",
  base_unit_symbol: "pc",
  imeis: [],
  serial: null,
  serial_manufacturer_scope: null,
  service_name: null,
}

function workspace(records: FulfillmentRecord[] = []): FulfillmentWorkspace {
  return {
    sale_document_id: "sale-1",
    sale_status: "posted",
    delivery_enabled: false,
    immediate_services_enabled: true,
    records,
    eligible_lines: [
      {
        document_line_id: "line-1",
        line_no: 1,
        line_kind: "accessory",
        sold_quantity: "2.0000",
        returned_quantity: "0.0000",
        assigned_quantity: records.length ? "1.0000" : "0.0000",
        remaining_quantity: records.length ? "1.0000" : "2.0000",
        device_id: null,
        variant_id: "variant-1",
        service_id: null,
        identity,
      },
    ],
  }
}

function pendingRecord(): FulfillmentRecord {
  return {
    id: "fulfillment-1",
    sale_document_id: "sale-1",
    mode: "pickup",
    status: "pending",
    version: 1,
    address_snapshot: "",
    notes: "Counter pickup",
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    lines: [
      {
        document_line_id: "line-1",
        line_no: 1,
        line_kind: "accessory",
        quantity: "1.0000",
        device_id: null,
        variant_id: "variant-1",
        service_id: null,
        identity,
      },
    ],
    events: [
      {
        from_status: null,
        to_status: "pending",
        note: "Counter pickup",
        actor_user_id: "owner-1",
        created_at: "2026-09-20T10:00:00Z",
      },
    ],
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** Stands in for the invoice header's Actions item that opens the form. */
function PanelHarness() {
  const [creating, setCreating] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setCreating(true)}>
        Add fulfillment record
      </button>
      <AfterSalesPanel
        documentId="sale-1"
        creating={creating}
        onCreatingChange={setCreating}
      />
    </>
  )
}

function renderPanel() {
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
  const document = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: PanelHarness,
  })
  const sales = createRoute({
    getParentRoute: () => root,
    path: "/invoices",
    component: () => <p>Invoices</p>,
  })
  const sell = createRoute({
    getParentRoute: () => root,
    path: "/sell",
    component: () => <p>Sell</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([document, sales, sell]),
    history: createMemoryHistory({ initialEntries: ["/documents/sale-1"] }),
  })
  return render(<RouterProvider router={router} />)
}

afterEach(() => vi.unstubAllGlobals())

describe("AfterSalesPanel", () => {
  it("keeps shipping controls hidden when delivery capability is disabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(workspace()))
    )
    const user = userEvent.setup()
    renderPanel()
    expect(await screen.findByText("Delivery controls are off")).toBeVisible()
    await user.click(
      screen.getByRole("button", { name: "Add fulfillment record" })
    )
    expect(
      screen.queryByRole("option", { name: "Delivery" })
    ).not.toBeInTheDocument()
    // Opening from the Actions menu focuses the form's first control.
    expect(document.activeElement?.id).toBe("fulfillment-mode")
    // Return and replacement sale live only in the header Actions menu.
    expect(screen.queryByText("Start return")).not.toBeInTheDocument()
    expect(screen.queryByText(/replacement sale/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close form" }))
    expect(
      screen.queryByRole("button", { name: "Create pending record" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Fulfillment and after-sales" })
    ).toHaveFocus()
  })

  it("does not open the form for a reversed sale", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ ...workspace(), sale_status: "reversed" }))
    )
    const user = userEvent.setup()
    renderPanel()
    expect(await screen.findByText("Sale reversed")).toBeVisible()
    await user.click(
      screen.getByRole("button", { name: "Add fulfillment record" })
    )
    expect(
      screen.queryByRole("button", { name: "Create pending record" })
    ).not.toBeInTheDocument()
  })

  it("creates, advances, and previews an operational record without a send action", async () => {
    let current = workspace()
    const requests: Array<{ url: string; method: string; body: unknown }> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? "GET"
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : null
        requests.push({ url, method, body })
        if (
          url.endsWith("/api/documents/sale-1/fulfillments") &&
          method === "POST"
        ) {
          const record = pendingRecord()
          current = workspace([record])
          return json(record, 201)
        }
        if (url.endsWith("/api/fulfillments/fulfillment-1/transition")) {
          const record = { ...pendingRecord(), status: "ready", version: 2 }
          current = workspace([record])
          return json(record)
        }
        if (url.endsWith("/api/fulfillments/fulfillment-1/preview")) {
          return json({
            document_title: "SI-1 · pickup",
            notification_subject: "Pickup update from Khanect",
            notification_body: "Local preview and has not been sent.",
            address: "",
            external_sending: false,
          })
        }
        return json(current)
      })
    )
    const user = userEvent.setup()
    renderPanel()
    await user.click(
      await screen.findByRole("button", { name: "Add fulfillment record" })
    )
    await user.type(screen.getByLabelText(/USB-C cable · up to 2.0000/), "1")
    await user.click(
      screen.getByRole("button", { name: "Create pending record" })
    )
    expect(await screen.findByText("Version 1")).toBeVisible()
    const createRequest = requests.find(
      (request) =>
        request.method === "POST" && request.url.includes("documents")
    )
    expect(createRequest?.body).toMatchObject({
      mode: "pickup",
      lines: [{ line_no: 1, quantity: "1" }],
    })
    await user.click(screen.getByRole("button", { name: "Mark Ready" }))
    expect(await screen.findByText("Version 2")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Local preview" }))
    expect(
      await screen.findByText("Preview only · nothing was sent")
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /send/i })
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(requests.some((request) => request.url.endsWith("/preview"))).toBe(
        true
      )
    )
  })

  it("retries an uncertain create with the exact same key and payload", async () => {
    let current = workspace()
    let postAttempts = 0
    let committedRecords = 0
    const requestBodies: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? "GET"
        if (
          url.endsWith("/api/documents/sale-1/fulfillments") &&
          method === "POST"
        ) {
          postAttempts += 1
          requestBodies.push(
            typeof init?.body === "string" ? JSON.parse(init.body) : null
          )
          const record = pendingRecord()
          if (postAttempts === 1) {
            committedRecords += 1
            current = workspace([record])
            return json(
              { error: { code: "response_lost", message: "Response lost" } },
              500
            )
          }
          return json(record, 201)
        }
        return json(current)
      })
    )
    const user = userEvent.setup()
    renderPanel()
    await user.click(
      await screen.findByRole("button", { name: "Add fulfillment record" })
    )
    await user.type(screen.getByLabelText(/USB-C cable · up to 2.0000/), "1")
    await user.click(
      screen.getByRole("button", { name: "Create pending record" })
    )
    await waitFor(() => expect(postAttempts).toBe(1))
    await user.click(
      screen.getByRole("button", { name: "Create pending record" })
    )
    expect(await screen.findByText("Version 1")).toBeVisible()
    expect(postAttempts).toBe(2)
    expect(requestBodies[1]).toEqual(requestBodies[0])
    expect(committedRecords).toBe(1)
  })

  it("offers serialized devices as a whole-device selection", async () => {
    const data = workspace()
    data.eligible_lines = [
      {
        ...data.eligible_lines[0],
        document_line_id: "device-line",
        line_kind: "device",
        sold_quantity: "1.0000",
        remaining_quantity: "1.0000",
        device_id: "device-1",
        variant_id: "device-variant",
        identity: { ...identity, imeis: ["990000000000001"] },
      },
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(data))
    )
    const user = userEvent.setup()
    renderPanel()
    await user.click(
      await screen.findByRole("button", { name: "Add fulfillment record" })
    )
    const device = screen.getByRole("button", {
      name: /USB-C cable · 990000000000001 · up to 1.0000/,
    })
    expect(device).toHaveAttribute("aria-pressed", "false")
    await user.click(device)
    expect(
      screen.getByRole("button", {
        name: /USB-C cable · 990000000000001 · up to 1.0000/,
      })
    ).toHaveAttribute("aria-pressed", "true")
  })
})
