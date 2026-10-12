import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import { SaleWorkspaceProvider } from "./sale-workspace-provider"
import { useNewSale } from "./use-new-sale"

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "owner", username: "owner", role: "owner" } }),
}))

const period = {
  id: "period",
  name: "September",
  starts_on: "2026-09-01",
  ends_on: "2026-09-30",
}
const service = { id: "setup", name: "Setup", is_active: true }
const bootstrap = {
  open_periods: [period],
  customers: [],
  variants: [],
  services: [service],
  cash_sessions: [],
}
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  })
let postedKeys: string[] = []
let holdPost: Promise<Response> | null = null

beforeEach(() => {
  postedKeys = []
  holdPost = null
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/pos/sell-bootstrap")) return json(bootstrap)
      if (input.endsWith("/api/periods/open")) return json([period])
      if (input.endsWith("/api/services")) return json([service])
      if (input.endsWith("/api/settings"))
        return json({ tax_status: "not_configured" })
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "50.00",
          source_type: "saved",
          source_label: "Saved price",
        })
      if (input.includes("/api/promotions/preview"))
        return json({ discount: "0.00", net: "50.00", token: "review-token" })
      if (input.endsWith("/api/sales") && init?.method === "POST") {
        const payload = JSON.parse(
          typeof init.body === "string" ? init.body : "{}"
        ) as {
          idempotency_key: string
        }
        postedKeys.push(payload.idempotency_key)
        if (holdPost) return holdPost
        return json({
          id: `sale-${postedKeys.length}`,
          doc_number: `SI-${postedKeys.length}`,
          party_id: null,
        })
      }
      if (input.includes("/api/pos-held-carts/page"))
        return json({ items: [], next_cursor: null })
      return json([])
    })
  )
})
afterEach(() => vi.unstubAllGlobals())

function BackgroundPage() {
  const { openSale, sellTo } = useNewSale()
  const navigate = useNavigate()
  const [filter, setFilter] = useState("Invoice 123")
  return (
    <main>
      <h1>Background register</h1>
      <input
        aria-label="Register search"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <button type="button" onClick={() => openSale()}>
        Launch sale
      </button>
      <button type="button" onClick={() => openSale("original-sale")}>
        Replacement sale
      </button>
      <button type="button" onClick={() => sellTo("maya")}>
        Sell to Maya
      </button>
      <button type="button" onClick={() => void navigate({ to: "/reports" })}>
        Other page
      </button>
    </main>
  )
}

function DirectSaleEntry() {
  const { openSale } = useNewSale()
  useEffect(() => {
    openSale()
  }, [openSale])
  return <BackgroundPage />
}

function renderWorkspace(path = "/invoices?q=keep-context") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(keys.homeSummary, { sales_total: "0.00" })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <SaleWorkspaceProvider>
          <Outlet />
        </SaleWorkspaceProvider>
      </QueryClientProvider>
    ),
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: BackgroundPage,
  })
  const direct = createRoute({
    getParentRoute: () => root,
    path: "/sell",
    component: DirectSaleEntry,
  })
  const sales = createRoute({
    getParentRoute: () => root,
    path: "/invoices",
    component: BackgroundPage,
  })
  const reports = createRoute({
    getParentRoute: () => root,
    path: "/reports",
    component: BackgroundPage,
  })
  const receipt = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Receipt page</p>,
  })
  const history = createMemoryHistory({ initialEntries: [path] })
  const router = createRouter({
    routeTree: root.addChildren([home, direct, sales, reports, receipt]),
    history,
  })
  render(<RouterProvider router={router} />)
  return { client, history }
}

async function startService(user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByRole("dialog", { name: "New sale" })) {
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
  }
  await user.click(await screen.findByRole("tab", { name: "Service" }))
  await user.click(screen.getByRole("combobox", { name: "Service" }))
  await user.click(await screen.findByRole("option", { name: "Setup" }))
  await waitFor(() =>
    expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
  )
  await user.click(screen.getByRole("button", { name: "Add service" }))
  await user.click(screen.getByRole("button", { name: "Continue to payment" }))
  await user.click(screen.getByRole("button", { name: "More details" }))
  await user.click(screen.getByRole("combobox", { name: "Accounting period" }))
  await user.click(await screen.findByRole("option", { name: "September" }))
  await user.click(screen.getByRole("combobox", { name: "Payment method" }))
  await user.click(await screen.findByRole("option", { name: "Bank transfer" }))
  await user.clear(screen.getByLabelText("Amount paid"))
  await user.type(screen.getByLabelText("Amount paid"), "50")
}

describe("global sale workspace", () => {
  it("starts a sale for a customer chosen first and keeps them on the draft", async () => {
    const baseFetch = fetch
    const maya = {
      id: "maya",
      display_name: "Maya Stores",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/pos/sell-bootstrap"))
          return json({ ...bootstrap, customers: [maya] })
        if (input.endsWith("/api/parties")) return json([maya])
        return baseFetch(input, init)
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Sell to Maya" })
    )
    // The lazy workspace replaces the loading sheet, so query the page.
    expect(
      await screen.findByText("Maya Stores", { selector: "bdi" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Launch sale" }))
    const reopened = await screen.findByRole("dialog", { name: "New sale" })
    expect(
      within(reopened).getByText("Maya Stores", { selector: "bdi" })
    ).toBeInTheDocument()
    await user.click(
      within(reopened).getByRole("button", { name: "Remove customer" })
    )
    await waitFor(() =>
      expect(
        within(reopened).queryByText("Maya Stores", { selector: "bdi" })
      ).not.toBeInTheDocument()
    )
  })

  it("keeps one cart and tender across pages without changing background filters or URL", async () => {
    const { history } = renderWorkspace()
    const user = userEvent.setup()
    await startService(user)
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(history.location.pathname).toBe("/invoices")
    expect(history.location.search).toBe("?q=keep-context")
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("textbox", { name: "Register search" })
    ).toHaveValue("Invoice 123")
    await user.click(screen.getByRole("button", { name: "Other page" }))
    await user.click(screen.getByRole("button", { name: "Launch sale" }))
    expect(
      await screen.findByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
    expect(screen.getByLabelText("Amount paid")).toHaveValue("50")
    expect(history.location.pathname).toBe("/reports")
    expect(postedKeys).toHaveLength(0)
  })

  it("focuses item entry, restores the trigger and ignores shortcuts while typing", async () => {
    renderWorkspace()
    const user = userEvent.setup()
    const launch = await screen.findByRole("button", { name: "Launch sale" })
    await user.click(launch)
    await waitFor(() =>
      expect(screen.getByLabelText("IMEI or serial")).toHaveFocus()
    )
    await user.keyboard("{Escape}")
    await waitFor(() => expect(launch).toHaveFocus())
    await user.click(screen.getByLabelText("Register search"))
    await user.keyboard("{Alt>}n{/Alt}")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: "n", altKey: true, repeat: true })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: "n", altKey: true })
    expect(
      await screen.findByRole("dialog", { name: "New sale" })
    ).toBeInTheDocument()
  })

  it("clears a draft only after explicit discard confirmation", async () => {
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    await user.type(
      await screen.findByLabelText("IMEI or serial"),
      "123456789012345"
    )
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("IMEI or serial")).toHaveValue(
      "123456789012345"
    )
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await user.click(screen.getByRole("button", { name: "Discard draft" }))
    expect(await screen.findByLabelText("IMEI or serial")).toHaveValue("")
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(postedKeys).toHaveLength(0)
  })

  it("protects a current draft when a different replacement sale is requested", async () => {
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    await user.type(
      await screen.findByLabelText("IMEI or serial"),
      "saved identifier"
    )
    await user.keyboard("{Escape}")
    await user.click(
      await screen.findByRole("button", { name: "Replacement sale" })
    )
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Start a replacement sale?"
    )
    await user.click(screen.getByRole("button", { name: "Keep draft" }))
    await user.click(screen.getByRole("button", { name: "Launch sale" }))
    expect(await screen.findByLabelText("IMEI or serial")).toHaveValue(
      "saved identifier"
    )
    await user.keyboard("{Escape}")
    await user.click(
      await screen.findByRole("button", { name: "Replacement sale" })
    )
    await user.click(
      screen.getByRole("button", { name: "Discard and start replacement" })
    )
    expect(
      await screen.findByText("Separate replacement sale")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("IMEI or serial")).toHaveValue("")
  })

  it("blocks closing while posting and starts a fresh draft only after the posted result", async () => {
    const { client, history } = renderWorkspace()
    const user = userEvent.setup()
    let finishPost!: (response: Response) => void
    holdPost = new Promise<Response>((resolve) => {
      finishPost = resolve
    })
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    expect(
      await screen.findByRole("button", { name: /Completing/ })
    ).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("dialog", { name: "Review sale" })
    ).toBeInTheDocument()
    expect(postedKeys).toHaveLength(1)
    finishPost(json({ id: "sale-1", doc_number: "SI-1", party_id: null }))
    expect(
      await screen.findByRole("heading", { name: "Sale complete" })
    ).toBeInTheDocument()
    expect(client.getQueryState(keys.homeSummary)?.isInvalidated).toBe(true)
    expect(history.location.pathname).toBe("/invoices")
    await user.click(
      await within(screen.getByRole("dialog")).findByRole("button", {
        name: "New sale",
      })
    )
    expect(
      await screen.findByRole("button", { name: "Open cart, 0 items" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(postedKeys).toHaveLength(1)
  })
  it("keeps direct sale links compatible and opens the committed receipt", async () => {
    const { history } = renderWorkspace("/sell")
    const user = userEvent.setup()
    await screen.findByLabelText("IMEI or serial")
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    await user.click(await screen.findByRole("link", { name: "View receipt" }))
    expect(await screen.findByText("Receipt page")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/documents/sale-1")
  })

  it("returns a closed direct sale link to Home and keeps its draft", async () => {
    const { history } = renderWorkspace("/sell")
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("IMEI or serial"),
      "draft from link"
    )
    await user.keyboard("{Escape}")
    await waitFor(() => expect(history.location.pathname).toBe("/"))
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    expect(await screen.findByLabelText("IMEI or serial")).toHaveValue(
      "draft from link"
    )
    expect(history.location.pathname).toBe("/")
  })
  it("blocks external replacement and reopening during pending and unknown sale outcomes", async () => {
    renderWorkspace()
    const user = userEvent.setup()
    let rejectPost!: (reason: Error) => void
    holdPost = new Promise<Response>((_resolve, reject) => {
      rejectPost = reject
    })
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    const replacement = screen.getByText("Replacement sale", {
      selector: "button",
    })
    const launch = screen.getByText("Launch sale", { selector: "button" })
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    const post = screen.getByRole("button", { name: "Complete sale" })
    act(() => {
      fireEvent.click(post)
      fireEvent.click(replacement)
      fireEvent.click(launch)
    })
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    await waitFor(() => expect(postedKeys).toHaveLength(1))
    await act(async () => {
      rejectPost(new TypeError("Lost response"))
    })
    await screen.findByText("We couldn’t confirm the sale was saved")
    fireEvent.click(replacement)
    fireEvent.click(launch)
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(
      screen.getByRole("dialog", { name: "Review sale" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    holdPost = null
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(postedKeys).toHaveLength(2)
    expect(postedKeys[1]).toBe(postedKeys[0])
  })

  it("retires sale response callbacks after the business/session epoch changes", async () => {
    const { client } = renderWorkspace()
    const user = userEvent.setup()
    let finishPost!: (response: Response) => void
    holdPost = new Promise<Response>((resolve) => {
      finishPost = resolve
    })
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await waitFor(() => expect(postedKeys).toHaveLength(1))
    act(() => {
      sessionRuntime.beginCheck()
    })
    await act(async () => {
      finishPost(json({ id: "retired-sale", doc_number: "SI-RETIRED" }))
      await holdPost
    })
    expect(
      screen.queryByRole("heading", { name: "Sale complete" })
    ).not.toBeInTheDocument()
    expect(client.getQueryData(keys.document("retired-sale"))).toBeUndefined()
    expect(
      screen.queryByText("We couldn’t confirm the sale was saved")
    ).not.toBeInTheDocument()
    expect(postedKeys).toHaveLength(1)
    act(() => {
      sessionRuntime.adopt(null)
    })
  })
})
