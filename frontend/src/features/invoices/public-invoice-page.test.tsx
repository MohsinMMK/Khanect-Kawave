import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { clearInvoiceToken } from "@/lib/public-invoice-link"
import { DEFAULT_SHOP_LOCATION, shopLocation } from "@/lib/shop-location"
import type { RenderDocument } from "@/lib/render-document"
import type { PublicInvoice, RenderLogo } from "@/lib/types"
import { publicInvoiceDocument } from "./public-invoice-model"
import { PublicInvoicePage } from "./public-invoice-page"

const createObjectURLDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  "createObjectURL"
)
afterEach(() => {
  cleanup()
  if (createObjectURLDescriptor)
    Object.defineProperty(URL, "createObjectURL", createObjectURLDescriptor)
  else Reflect.deleteProperty(URL, "createObjectURL")
  clearInvoiceToken()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function failure(status: number, code: string) {
  return json({ error: { code, message: code } }, status)
}

function snapshot(overrides: Partial<RenderDocument> = {}): RenderDocument {
  return {
    contract_version: 1,
    document_id: "invoice-1",
    document_type: "sale",
    document_number: "KW-SI-000042",
    snapshot_version: 1,
    identity_provenance: "recorded_at_issue",
    issuer: {
      name: "Pearl Mobiles",
      legal_name: "Pearl Mobiles W.L.L.",
      address: "Shop 4, Souq Waqif, Doha",
      phone: null,
      email: "sales@pearl.example",
    },
    party_id: "customer-1",
    customer: {
      name: "Maya Stores",
      address: null,
      phone: null,
      email: "maya@example.test",
    },
    currency: "QAR",
    issued_at: "2026-10-01T09:00:00Z",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [
      {
        line_no: 1,
        line_kind: "accessory",
        quantity: "1.0000",
        unit_price: "100.00",
        gross_amount: "100.00",
        net_amount: "100.00",
        identity: {
          recorded_at_posting: true,
          brand: null,
          product_name: "USB-C Cable",
          variant_name: null,
          sku: "CABLE-1",
          service_name: null,
          base_unit_name: null,
          base_unit_symbol: "pc",
          pack_name: null,
          pack_symbol: null,
          transaction_quantity: null,
          transaction_unit_price: null,
          imeis: [],
          serial: null,
        },
      },
    ],
    amounts: {
      subtotal: "100.00",
      discount: "0.00",
      tax: "0.00",
      total: "100.00",
    },
    original_on_account: "60.00",
    terms: { payment_terms_days: 14, due_on: "2026-10-15", provenance: "x" },
    references: { originating_document_id: null, linked_document_id: null },
    ...overrides,
  }
}

function publicInvoice(overrides: Partial<PublicInvoice> = {}): PublicInvoice {
  return {
    business_id: "business-1",
    invoice_id: "invoice-1",
    document_number: "KW-SI-000042",
    render_document: snapshot(),
    render_document_sha256: "a".repeat(64),
    payment_state: "partially_paid",
    outstanding_amount: "60.00",
    due_on: "2026-10-15",
    business_date: "2026-10-08",
    currency: "QAR",
    location: { ...DEFAULT_SHOP_LOCATION },
    link_expires_at: "2026-11-07T09:00:00Z",
    pdf: { template: "detailed", paper: "a4" },
    ...overrides,
  }
}

type Call = { url: string; init?: RequestInit }

function authorization(call: Call | undefined): string | undefined {
  const headers = call?.init?.headers as Record<string, string> | undefined
  return headers?.Authorization
}

const frozenLogo: RenderLogo = {
  asset_id: "logo-1",
  sha256: "b".repeat(64),
  mime: "image/png",
}

function stubPublicInvoice({
  view = () => json(publicInvoice()),
  pdf = () =>
    new Response(new Blob(["%PDF-1.7"]), {
      status: 200,
      headers: { "Content-Type": "application/pdf" },
    }),
  logo = () =>
    new Response(new Blob(["png"]), {
      status: 200,
      headers: { "Content-Type": "image/png" },
    }),
}: {
  view?: (attempt: number) => Response
  pdf?: (attempt: number) => Response
  logo?: () => Response
} = {}) {
  const calls: Call[] = []
  let views = 0
  let pdfs = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url === "/api/public/businesses/business-1/invoices/invoice-1/logo")
        return logo()
      if (url === "/api/public/businesses/business-1/invoices/invoice-1/pdf") {
        pdfs += 1
        return pdf(pdfs)
      }
      if (url === "/api/public/businesses/business-1/invoices/invoice-1") {
        views += 1
        return view(views)
      }
      return failure(404, "not_found")
    })
  )
  return { calls }
}

function renderPublicInvoice(fragment: string | null = "#token=link-token-1") {
  window.history.replaceState(
    null,
    "",
    `/i/business-1/invoice-1${fragment ?? ""}`
  )
  const rootRoute = createRootRoute()
  const invoiceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/i/$businessId/$invoiceId",
    component: () => (
      <PublicInvoicePage businessId="business-1" invoiceId="invoice-1" />
    ),
  })
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: () => <p>Login</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([invoiceRoute, loginRoute]),
    history: createMemoryHistory({
      initialEntries: ["/i/business-1/invoice-1"],
    }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

describe("PublicInvoicePage", () => {
  it("reads the fragment token once, keeps it out of history and sends it only as a bearer header", async () => {
    const { calls } = stubPublicInvoice()
    renderPublicInvoice()
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Invoice KW-SI-000042",
      })
    ).toBeInTheDocument()
    expect(window.location.hash).toBe("")
    expect(window.location.pathname).toBe("/i/business-1/invoice-1")
    const [view] = calls
    expect(view.url).toBe(
      "/api/public/businesses/business-1/invoices/invoice-1"
    )
    expect(view.url).not.toContain("link-token")
    expect(view.init).toMatchObject({ credentials: "omit" })
    expect(authorization(view)).toBe("Bearer link-token-1")
  })

  it("brands the page with the frozen issuer and shows the frozen paper with live payment state", async () => {
    stubPublicInvoice()
    renderPublicInvoice()
    const header = (await screen.findByRole("heading", { level: 1 })).closest(
      "header"
    ) as HTMLElement
    expect(within(header).getByText("Pearl Mobiles")).toBeInTheDocument()
    expect(within(header).getByText("Pearl Mobiles W.L.L.")).toBeInTheDocument()
    expect(
      within(header).getByText("Shop 4, Souq Waqif, Doha")
    ).toBeInTheDocument()
    const status = screen.getByRole("region", { name: "Payment status" })
    expect(within(status).getByText("Partly paid")).toBeInTheDocument()
    expect(status).toHaveTextContent(
      "QAR 60.00 still owed as of 8 Oct 2026. Due 15 Oct 2026."
    )
    const paper = screen.getByRole("region", { name: "Invoice" })
    expect(paper).toHaveClass("print:hidden")
    expect(
      within(paper).getByRole("heading", { level: 2, name: "Pearl Mobiles" })
    ).toBeInTheDocument()
    expect(within(paper).getByText("USB-C Cable")).toBeInTheDocument()
    // Settlement detail is not public: one derived row for what was settled at sale.
    expect(within(paper).getByText("Amount received")).toBeInTheDocument()
    expect(within(paper).getByText("On account at sale")).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(screen.getByText(/^Link valid until /)).toBeInTheDocument()
    // Browser print uses a dedicated print root with the same paper.
    expect(
      document.body.querySelector(":scope > .invoice-print-root")
    ).toHaveClass("invoice-paper-a4")
  })

  it("explains overdue and paid states as of the business date", async () => {
    stubPublicInvoice({
      view: () =>
        json(
          publicInvoice({
            payment_state: "overdue",
            due_on: "2026-10-01",
          })
        ),
    })
    const first = renderPublicInvoice()
    const status = await screen.findByRole("region", { name: "Payment status" })
    expect(within(status).getByText("Overdue")).toBeInTheDocument()
    expect(status).toHaveTextContent(
      "QAR 60.00 still owed as of 8 Oct 2026. It was due on 1 Oct 2026."
    )
    first.unmount()
    clearInvoiceToken()
    stubPublicInvoice({
      view: () =>
        json(
          publicInvoice({ payment_state: "paid", outstanding_amount: "0.00" })
        ),
    })
    renderPublicInvoice("#token=link-token-2")
    const paid = await screen.findByRole("region", { name: "Payment status" })
    expect(within(paid).getByText("Paid")).toBeInTheDocument()
    expect(paid).toHaveTextContent("Nothing is still owed as of 8 Oct 2026.")
  })

  it("shows amounts in the shop's own currency and stops when the page closes", async () => {
    stubPublicInvoice({
      view: () =>
        json(
          publicInvoice({
            outstanding_amount: "60.500",
            currency: "KWD",
            location: {
              country_code: "KW",
              time_zone: "Asia/Kuwait",
              base_currency: "KWD",
              money_scale: 3,
            },
          })
        ),
    })
    const page = renderPublicInvoice()
    const status = await screen.findByRole("region", { name: "Payment status" })
    expect(status).toHaveTextContent("KWD 60.500 still owed")
    page.unmount()
    expect(shopLocation()).toEqual(DEFAULT_SHOP_LOCATION)
  })

  it("shows the unavailable state for a 404 and without a token", async () => {
    const { calls } = stubPublicInvoice({
      view: () => failure(404, "invoice_link_unavailable"),
    })
    const first = renderPublicInvoice()
    expect(
      await screen.findByText("Invoice link unavailable")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull()
    first.unmount()
    calls.length = 0
    renderPublicInvoice(null)
    expect(
      await screen.findByText("Invoice link unavailable")
    ).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it("keeps the invoice when the same link is opened again and adopts a new token", async () => {
    const { calls } = stubPublicInvoice()
    renderPublicInvoice()
    expect(
      await screen.findByRole("heading", { name: "Invoice KW-SI-000042" })
    ).toBeInTheDocument()
    window.history.replaceState(
      null,
      "",
      "/i/business-1/invoice-1#token=link-token-1"
    )
    window.dispatchEvent(new HashChangeEvent("hashchange"))
    // The same token refreshes the invoice in place instead of clearing it.
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(authorization(calls[1])).toBe("Bearer link-token-1")
    expect(window.location.hash).toBe("")
    expect(
      await screen.findByRole("heading", { name: "Invoice KW-SI-000042" })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Loading invoice/)).not.toBeInTheDocument()

    // A new token opened in the same tab is adopted the same way.
    window.history.replaceState(
      null,
      "",
      "/i/business-1/invoice-1#token=link-token-fresh"
    )
    window.dispatchEvent(new HashChangeEvent("hashchange"))
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(authorization(calls[2])).toBe("Bearer link-token-fresh")
    expect(window.location.hash).toBe("")
    expect(
      await screen.findByRole("heading", { name: "Invoice KW-SI-000042" })
    ).toBeInTheDocument()
  })

  it("retries a failed load with the token kept in memory", async () => {
    const { calls } = stubPublicInvoice({
      view: (attempt) =>
        attempt === 1 ? failure(500, "internal") : json(publicInvoice()),
    })
    const user = userEvent.setup()
    renderPublicInvoice()
    expect(await screen.findByText("Invoice unavailable")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("heading", { name: "Invoice KW-SI-000042" })
    ).toBeInTheDocument()
    expect(authorization(calls[1])).toBe("Bearer link-token-1")
  })

  it("downloads the PDF with the bearer token and the document number as filename", async () => {
    const { calls } = stubPublicInvoice()
    const createObjectURL = vi.fn(() => "blob:invoice")
    URL.createObjectURL = createObjectURL
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("KW-SI-000042.pdf")
        expect(this.href).toBe("blob:invoice")
      })
    const user = userEvent.setup()
    renderPublicInvoice()
    await user.click(
      await screen.findByRole("button", { name: "Download PDF" })
    )
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    const pdf = calls.find((call) => call.url.endsWith("/pdf"))
    expect(pdf?.init).toMatchObject({ credentials: "omit" })
    expect(authorization(pdf)).toBe("Bearer link-token-1")
    expect(createObjectURL).toHaveBeenCalledTimes(1)
  })

  it("shows the frozen logo through the link's bearer token, revokes it on unmount and needs no logo to show the paper", async () => {
    const create = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:frozen-logo")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined)
    const { calls } = stubPublicInvoice({
      view: () =>
        json(
          publicInvoice({
            render_document: snapshot({
              issuer_presentation: {
                logo: frozenLogo,
                payment_details: "IBAN QA00 TEST",
              },
            }),
          })
        ),
    })
    const { unmount } = renderPublicInvoice()
    const paper = await screen.findByRole("region", { name: "Invoice" })
    await waitFor(() =>
      expect(paper.querySelector("img.invoice-paper-logo")).toHaveAttribute(
        "src",
        "blob:frozen-logo"
      )
    )
    // The print root carries the same frozen logo.
    expect(
      document.querySelector(".invoice-print-root img.invoice-paper-logo")
    ).toHaveAttribute("src", "blob:frozen-logo")
    // Never the staff-only asset URL.
    expect(
      document.querySelector('img[src*="/api/business-logos/"]')
    ).toBeNull()
    expect(within(paper).getByText("IBAN QA00 TEST")).toBeInTheDocument()
    const logoCalls = calls.filter((call) => call.url.endsWith("/logo"))
    expect(logoCalls).toHaveLength(1)
    expect(logoCalls[0].url).toBe(
      "/api/public/businesses/business-1/invoices/invoice-1/logo"
    )
    expect(logoCalls[0].url).not.toContain("link-token")
    expect(logoCalls[0].init).toMatchObject({
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    })
    expect(authorization(logoCalls[0])).toBe("Bearer link-token-1")
    expect(create).toHaveBeenCalledTimes(1)
    expect(revoke).not.toHaveBeenCalled()
    unmount()
    expect(revoke).toHaveBeenCalledWith("blob:frozen-logo")
    clearInvoiceToken()

    // No frozen logo means no request; an unavailable logo keeps the paper.
    const plain = stubPublicInvoice()
    renderPublicInvoice()
    const plainPaper = await screen.findByRole("region", { name: "Invoice" })
    expect(plain.calls.some((call) => call.url.endsWith("/logo"))).toBe(false)
    expect(plainPaper.querySelector("img")).toBeNull()
    cleanup()
    clearInvoiceToken()

    const unavailable = stubPublicInvoice({
      view: () =>
        json(
          publicInvoice({
            render_document: snapshot({
              issuer_presentation: { logo: frozenLogo },
            }),
          })
        ),
      logo: () => failure(404, "not_found"),
    })
    renderPublicInvoice()
    const branded = await screen.findByRole("region", { name: "Invoice" })
    await waitFor(() =>
      expect(unavailable.calls.some((call) => call.url.endsWith("/logo"))).toBe(
        true
      )
    )
    expect(branded.querySelector("img")).toBeNull()
    expect(
      document.querySelector('img[src*="/api/business-logos/"]')
    ).toBeNull()
    expect(screen.queryByText("Invoice link unavailable")).toBeNull()
  })

  it("explains an unavailable renderer and retires the link when the PDF answers 404", async () => {
    stubPublicInvoice({
      pdf: (attempt) =>
        attempt === 1
          ? failure(503, "document_delivery_unavailable")
          : failure(404, "invoice_link_unavailable"),
    })
    const user = userEvent.setup()
    renderPublicInvoice()
    await user.click(
      await screen.findByRole("button", { name: "Download PDF" })
    )
    expect(
      await screen.findByText(
        /The PDF cannot be prepared right now\. Try again later or print this page\./
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByText("Invoice link unavailable")
    ).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Invoice" })).toBeNull()
  })
})

describe("publicInvoiceDocument", () => {
  it("adapts the frozen snapshot, presentation included, without inventing settlement detail", () => {
    const fullyOnAccount = publicInvoiceDocument(
      publicInvoice({
        render_document: snapshot({ original_on_account: "100.00" }),
      })
    )
    expect(fullyOnAccount.settlements).toEqual([])
    expect(fullyOnAccount.status).toBe("posted")
    expect(fullyOnAccount.memo).toBe("")
    expect(fullyOnAccount.journal_lines).toEqual([])
    const paidAtSale = publicInvoiceDocument(
      publicInvoice({
        render_document: snapshot({ original_on_account: "0.00" }),
      })
    )
    expect(paidAtSale.settlements).toEqual([
      expect.objectContaining({ method: "Amount", amount: "100.00" }),
    ])
    const document = publicInvoiceDocument(
      publicInvoice({
        render_document: snapshot({
          issuer_presentation: {
            logo: frozenLogo,
            payment_details: "IBAN QA00 TEST",
          },
        }),
      })
    )
    expect(document.render_document?.issuer_presentation).toEqual({
      logo: frozenLogo,
      payment_details: "IBAN QA00 TEST",
    })
  })
})
