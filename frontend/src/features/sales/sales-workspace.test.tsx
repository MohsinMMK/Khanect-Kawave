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

import { SalesWorkspace } from "./sales-workspace"
import type { DocumentListRow } from "@/lib/types"

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: saleAction.open, warmSale: vi.fn() }),
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "cashier", role: "cashier" },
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
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const sale = {
  id: "a764a92c-142b-45f0-84f1-7ab53003c381",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: "per1",
  party_id: "cust1",
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-09-01T00:00:00Z",
  journal_id: "j1",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [
    {
      line_no: 1,
      line_kind: "device",
      variant_id: "v-phone",
      device_id: "dev1",
      service_id: null,
      quantity: "1",
      unit_price: "1500.00",
      unit_cost: null,
      line_amount: "1500.00",
      memo: "",
    },
    {
      line_no: 2,
      line_kind: "service",
      variant_id: null,
      device_id: null,
      service_id: "svc1",
      quantity: "1",
      unit_price: "50.00",
      unit_cost: null,
      line_amount: "50.00",
      memo: "",
    },
  ],
  journal_lines: [],
  settlements: [],
}

function renderSales() {
  const legacyFetch = globalThis.fetch
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (url.includes("/api/documents/page?")) {
        const params = new URL(url, "http://localhost").searchParams
        const scope = params.get("scope") ?? "sale"
        const response = await legacyFetch(
          `/api/documents?doc_type=${scope}`,
          init
        )
        const rows = (await response.json()) as DocumentListRow[]
        const search = (params.get("search") ?? "").toLowerCase()
        const matched = rows.filter((row) =>
          [
            row.doc_number,
            row.party_name ??
              (row.party_id ? "QA Customer" : "Walk-in customer"),
            row.search_text ?? "",
          ]
            .join(" ")
            .toLowerCase()
            .includes(search)
        )
        matched.sort((left, right) =>
          (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
        )
        const offset = Number(params.get("offset") ?? 0)
        const limit = Number(params.get("limit") ?? 50)
        return json({
          rows: matched.slice(offset, offset + limit),
          has_more: matched.length > offset + limit,
        })
      }
      const originMatch = url.match(/\/api\/documents\/([^/]+)\/returns$/)
      if (originMatch) {
        const response = await legacyFetch(
          "/api/documents?doc_type=sale_return",
          init
        )
        const rows = (await response.json()) as DocumentListRow[]
        return json(
          rows.filter((row) => row.originating_document_id === originMatch[1])
        )
      }
      return legacyFetch(url, init)
    })
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const salesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/sales",
    component: SalesWorkspace,
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Document page</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([salesRoute, documentRoute]),
    history: createMemoryHistory({ initialEntries: ["/sales"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("SalesWorkspace", () => {
  it("loads invoices past the first document page", async () => {
    const invoices = Array.from({ length: 55 }, (_, index) => ({
      ...sale,
      id: `sale-${index + 1}`,
      doc_number: `SI-${String(index + 1).padStart(3, "0")}`,
      posted_at: new Date(Date.UTC(2026, 8, 1, 0, 0, index + 1)).toISOString(),
    }))
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/documents?doc_type=sale")) return json(invoices)
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      })
    )
    renderSales()
    expect(
      await screen.findByRole("button", { name: "View SI-055" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "View SI-001" })
    ).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByRole("button", { name: "View SI-001" })
    ).toBeInTheDocument()
  })

  it("searches customers, opens receipts on demand, and keeps return steps in a drawer", async () => {
    const second = {
      ...sale,
      id: "sale-two",
      doc_number: "SI-2",
      party_id: null,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("doc_type=sale_return")) return json([])
        if (url.includes("doc_type=sale")) return json([sale, second])
        if (url.endsWith("/parties"))
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              is_active: true,
              notes: "",
            },
          ])
        if (url.endsWith(`/documents/${sale.id}`)) return json(sale)
        return json([])
      })
    )
    renderSales()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "View SI-1" }))
    expect(
      screen.getByRole("region", { name: "Receipt SI-1" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.type(
      screen.getByRole("textbox", { name: "Search invoices or customers" }),
      "walk-in"
    )
    expect(
      screen.queryByRole("button", { name: "View SI-1" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Receipt SI-2" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "View SI-2" }))
    expect(
      screen.getByRole("region", { name: "Receipt SI-2" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.clear(
      screen.getByRole("textbox", { name: "Search invoices or customers" })
    )
    await user.type(
      screen.getByRole("textbox", { name: "Search invoices or customers" }),
      "missing"
    )
    expect(screen.getByText("No matching records")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Start return" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    await user.click(screen.getByRole("button", { name: "View SI-1" }))
    await user.click(screen.getByRole("button", { name: "Start return" }))
    expect(
      screen.getByRole("region", { name: "Invoice list", hidden: true })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("dialog", { name: "Return for SI-1" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose return items" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Choose return items" })
      ).toHaveFocus()
    )
    expect(
      screen.queryByRole("heading", { name: "Refund details" })
    ).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("textbox", { name: "Search invoices or customers" })
    ).toBeInTheDocument()
  })

  it("picks original invoice labels and retries the same return key", async () => {
    const keys: string[] = []
    let posts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale")) return json([sale])
        if (url.endsWith(`/api/documents/${sale.id}`)) return json(sale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-phone",
              product_id: "p1",
              sku: "QA-PHONE",
              name: "QA Phone 128GB",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) {
          return json([
            { id: "svc1", name: "QA Setup", notes: "", is_active: true },
          ])
        }
        if (url.includes("/api/devices")) {
          return json([
            {
              id: "dev1",
              variant_id: "v-phone",
              condition_at_acquisition: "new",
              status: "sold",
              acquisition_cost: null,
              current_cost: null,
              notes: "",
              identifiers: [
                {
                  id: "i1",
                  identifier_type: "imei",
                  value: "111111111111111",
                  manufacturer_scope: null,
                },
              ],
              warranties: [],
            },
          ])
        }
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "QA September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
          posts += 1
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as {
            idempotency_key: string
            original_sale_id: string
            devices: { device_id: string }[]
            services: { service_id: string }[]
          }
          keys.push(body.idempotency_key)
          if (posts === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderSales()
    await user.click(await screen.findByRole("button", { name: "View SI-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Start return" })
    )
    expect(
      screen.queryByRole("button", { name: /Post.*return/ })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(keys).toHaveLength(0)
    const origin = await screen.findByLabelText("Original invoice")
    await user.click(origin)
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · QA Customer/ })
    )
    expect(origin).toHaveTextContent("SI-1 · QA Customer")
    expect(origin).not.toHaveTextContent(sale.id)
    await user.click(await screen.findByLabelText("Period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: /QA-PHONE QA Phone 128GB/ })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: /QA Setup remaining/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "1550")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getAllByRole("button", { name: "Post return" })[0]
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[0]).toBe(keys[1])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })

  it("posts remaining service quantity on a partial return", async () => {
    const posts: { quantity?: string; service_id: string }[] = []
    const prior = {
      ...sale,
      id: "sr-prior",
      doc_type: "sale_return",
      doc_number: "SR-0",
      originating_document_id: sale.id,
      lines: [
        {
          line_no: 1,
          line_kind: "service",
          variant_id: null,
          device_id: null,
          service_id: "svc1",
          quantity: "0.2500",
          unit_price: "50.00",
          unit_cost: null,
          line_amount: "12.50",
          memo: "",
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) {
          return json([prior])
        }
        if (url.includes("/api/documents?doc_type=sale")) return json([sale])
        if (url.endsWith(`/api/documents/${sale.id}`)) return json(sale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/services")) {
          return json([
            { id: "svc1", name: "QA Setup", notes: "", is_active: true },
          ])
        }
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "QA September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { services: { service_id: string; quantity?: string }[] }
          posts.push(...body.services)
          return json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderSales()
    await user.click(await screen.findByRole("button", { name: "View SI-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Start return" })
    )
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    expect(
      await screen.findByRole("checkbox", {
        name: /QA Setup remaining 0.7500/,
      })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("checkbox", { name: /QA Setup remaining 0.7500/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "37.50")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getAllByRole("button", { name: "Post return" })[0])
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ service_id: "svc1", quantity: "0.7500" })
  })

  it("clears settlement when original invoice changes", async () => {
    const sale2 = { ...sale, id: "sale-2", doc_number: "SI-2" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([sale, sale2])
        if (url.endsWith(`/api/documents/${sale.id}`)) return json(sale)
        if (url.endsWith(`/api/documents/${sale2.id}`)) return json(sale2)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "QA September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderSales()
    await user.click(await screen.findByRole("button", { name: "View SI-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Start return" })
    )
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: /Service remaining/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const cash = await screen.findByLabelText("Cash QAR")
    await user.type(cash, "50")
    expect(cash).toHaveValue("50")
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-2 · QA Customer/ })
    )
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("checkbox", { name: /Service remaining/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByLabelText("Cash QAR")).toHaveValue("")
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("")
    expect(screen.getByLabelText("On account QAR")).toHaveValue("")
  })

  it("associates invalid accessory quantities inline and blocks Continue", async () => {
    const accessorySale = {
      ...sale,
      id: "sale-acc",
      doc_number: "SI-ACC",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc1",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: null,
          line_amount: "20.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Case",
            variant_name: "QA Case",
            sku: "QA-CASE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "whole",
          },
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([accessorySale])
        if (url.endsWith(`/api/documents/${accessorySale.id}`))
          return json(accessorySale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc1",
              product_id: "p1",
              sku: "QA-CASE",
              name: "QA Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "QA September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderSales()
    await user.click(await screen.findByRole("button", { name: "View SI-ACC" }))
    await user.click(
      await screen.findByRole("button", { name: "Start return" })
    )
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ACC · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    const input = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    expect(input).toHaveAttribute("inputmode", "decimal")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.type(input, "1.5")
    const wholeError = await screen.findByText(
      /QA-CASE QA Case: Original whole-stock sale requires an integer accessory qty/
    )
    expect(wholeError).toHaveAttribute("id", "sr-acc-v-acc1-error")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input.getAttribute("aria-describedby") ?? "").toContain(
      "sr-acc-v-acc1-error"
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(input)
    await user.type(input, "1.23456")
    expect(
      await screen.findByText(
        /QA-CASE QA Case: Accessory qty must be a decimal up to 4 places/
      )
    ).toBeInTheDocument()
    expect(input).toHaveAttribute("aria-invalid", "true")
    await user.clear(input)
    await user.type(input, "5")
    expect(
      await screen.findByText(
        /QA-CASE QA Case: Qty exceeds remaining 2.0000 for that accessory/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(input)
    await user.type(input, "1")
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    )
    expect(input).not.toHaveAttribute("aria-invalid")
    expect(screen.getByRole("button", { name: "Continue" })).not.toBeDisabled()
  })

  it("keeps blank accessory quantities unselected with partial selection", async () => {
    const accessorySale = {
      ...sale,
      id: "sale-acc2",
      doc_number: "SI-ACC2",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc1",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: null,
          line_amount: "20.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Case",
            variant_name: "QA Case",
            sku: "QA-CASE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "measured",
          },
        },
        {
          line_no: 2,
          line_kind: "accessory",
          variant_id: "v-acc2",
          device_id: null,
          service_id: null,
          quantity: "1.5000",
          unit_price: "4.00",
          unit_cost: null,
          line_amount: "6.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Cable",
            variant_name: "QA Cable",
            sku: "QA-CABLE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "measured",
          },
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([accessorySale])
        if (url.endsWith(`/api/documents/${accessorySale.id}`))
          return json(accessorySale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc1",
              product_id: "p1",
              sku: "QA-CASE",
              name: "QA Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
            {
              id: "v-acc2",
              product_id: "p2",
              sku: "QA-CABLE",
              name: "QA Cable",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "QA September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderSales()
    await user.click(
      await screen.findByRole("button", { name: "View SI-ACC2" })
    )
    await user.click(
      await screen.findByRole("button", { name: "Start return" })
    )
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ACC2 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    const first = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    const second = await screen.findByLabelText(/QA-CABLE QA Cable remaining/)
    expect(second).toHaveValue("")
    expect(second).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await user.type(first, "1.25")
    expect(first).not.toHaveAttribute("aria-invalid")
    expect(second).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByText("Selected 1 accessory.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).not.toBeDisabled()
  })

  it("preserves accessory quantities across a rejected post with the same key", async () => {
    const accessorySale = {
      ...sale,
      id: "sale-acc3",
      doc_number: "SI-ACC3",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc1",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: null,
          line_amount: "20.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Case",
            variant_name: "QA Case",
            sku: "QA-CASE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "measured",
          },
        },
      ],
    }
    const keys: string[] = []
    let posts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([accessorySale])
        if (url.endsWith(`/api/documents/${accessorySale.id}`))
          return json(accessorySale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc1",
              product_id: "p1",
              sku: "QA-CASE",
              name: "QA Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "QA September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
              status: "open",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
          posts += 1
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { idempotency_key: string }
          keys.push(body.idempotency_key)
          if (posts === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderSales()
    await user.click(
      await screen.findByRole("button", { name: "View SI-ACC3" })
    )
    await user.click(
      await screen.findByRole("button", { name: "Start return" })
    )
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ACC3 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    const input = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    await user.type(input, "1")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "10")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getAllByRole("button", { name: "Post return" })[0]
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Back" }))
    const retained = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    expect(retained).toHaveValue("1")
    expect(retained).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByLabelText("Cash QAR")).toHaveValue("10")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getAllByRole("button", { name: "Post return" })[0])
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[0]).toBe(keys[1])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })
})
