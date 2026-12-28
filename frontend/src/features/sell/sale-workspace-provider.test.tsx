import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useSearch,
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
import { SellPage } from "./sell-page"
import { useNewSale } from "./use-new-sale"
import {
  choosePaymentMethod,
  chooseService,
  continueToPayment,
  findEntryOffered,
  openMoreDetails,
  layOutSale,
  restoreSaleLayout,
  reviewBack,
  openSaleOptions,
  discardSale,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

// The first load of the lazy workspace waits, as a first download does, so
// the loading sheet shows before the sale. The test support imports the
// workspace up front, so the module itself is already loaded; the first
// render suspends instead. The first test lets it through once it has seen
// the sheet; a run of any other test alone waits a second.
const workspaceGate = vi.hoisted(() => {
  let release = () => {}
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  let firstLoad: Promise<unknown> | undefined
  return {
    release: () => release(),
    firstLoad: () =>
      (firstLoad ??= Promise.race([
        opened,
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ])),
  }
})
vi.mock("@/features/sell/sell-workspace", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/sell/sell-workspace")>()
  const { use } = await import("react")
  function SellWorkspace(
    props: React.ComponentProps<typeof actual.SellWorkspace>
  ) {
    use(workspaceGate.firstLoad())
    return <actual.SellWorkspace {...props} />
  }
  return { ...actual, SellWorkspace }
})

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => ({
    id: "owner",
    username: "owner",
    role: "owner",
  }),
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
  layOutSale()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/pos/sell-bootstrap")) return json(bootstrap)
      if (input.endsWith("/api/periods/open")) return json([period])
      if (input.endsWith("/api/services")) return json([service])
      if (input.endsWith("/api/settings")) return json(shopSettingsFixture())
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
afterEach(() => {
  restoreSaleLayout()
  vi.unstubAllGlobals()
})

function SaleControls() {
  const { openSale, sellTo } = useNewSale()
  const navigate = useNavigate()
  return (
    <nav aria-label="Test pages">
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
      <button
        type="button"
        onClick={() => void navigate({ to: "/your-shops" })}
      >
        Your shops
      </button>
    </nav>
  )
}

function BackgroundPage() {
  return (
    <main>
      <h1>Background register</h1>
      <SaleControls />
    </main>
  )
}

// The Sell route as the app has it: links pass a customer or a replaced sale
// once, then the page takes them out of the address.
function SellRoutePage() {
  const search = useSearch({ strict: false }) as {
    customer?: string
    replacementFor?: string
  }
  const navigate = useNavigate()
  return (
    <main>
      <SaleControls />
      <SellPage
        customer={search.customer}
        replacementFor={search.replacementFor}
        onArrived={() => void navigate({ to: "/sell", replace: true })}
      />
    </main>
  )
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
  const sell = createRoute({
    getParentRoute: () => root,
    path: "/sell",
    component: SellRoutePage,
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
  const yourShops = createRoute({
    getParentRoute: () => root,
    path: "/your-shops",
    component: () => <p>Your shops page</p>,
  })
  const receipt = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Receipt page</p>,
  })
  const history = createMemoryHistory({ initialEntries: [path] })
  const router = createRouter({
    routeTree: root.addChildren([
      home,
      sell,
      sales,
      reports,
      yourShops,
      receipt,
    ]),
    history,
  })
  render(<RouterProvider router={router} />)
  return { client, history }
}

async function startService(user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByRole("region", { name: "New sale" })) {
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
  }
  await chooseService(user, "Setup")
  await waitFor(() =>
    expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
  )
  await user.click(screen.getByRole("button", { name: "Add service" }))
  await continueToPayment(user)
  await openMoreDetails(user)
  await user.click(screen.getByRole("combobox", { name: "Accounting period" }))
  await user.click(await screen.findByRole("option", { name: "September" }))
  await choosePaymentMethod(user, "Bank transfer")
}

describe("global sale workspace", () => {
  // First in the file, so the lazy workspace is still loading when it opens.
  it("opens the Sell page with its loading frame, then the sale", async () => {
    const { history } = renderWorkspace()
    const user = userEvent.setup()
    const launch = await screen.findByRole("button", { name: "Launch sale" })
    // The loading frame can come and go within one update, so record what
    // the DOM shows rather than polling for it.
    let sawLoading = false
    const observer = new MutationObserver(() => {
      if (
        document.querySelector(
          '[data-slot="sell-page"] [aria-label="Preparing new sale"]'
        )
      ) {
        sawLoading = true
        workspaceGate.release()
      }
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    })
    await user.click(launch)
    await findEntryOffered("service")
    observer.disconnect()
    expect(sawLoading).toBe(true)
    expect(history.location.pathname).toBe("/sell")
    expect(screen.getByRole("region", { name: "New sale" })).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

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
        if (input.endsWith("/api/pos/sell-customers")) return json([maya])
        return baseFetch(input, init)
      })
    )
    const { history } = renderWorkspace()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Sell to Maya" })
    )
    expect(
      await screen.findByRole("button", { name: "Change Maya Stores" })
    ).toBeInTheDocument()
    expect(history.location.pathname).toBe("/sell")
    await user.click(screen.getByRole("button", { name: "Other page" }))
    await waitFor(() => expect(history.location.pathname).toBe("/reports"))
    expect(
      screen.queryByRole("region", { name: "New sale" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Launch sale" }))
    const reopened = await screen.findByRole("region", { name: "New sale" })
    expect(
      await within(reopened).findByRole("button", {
        name: "Change Maya Stores",
      })
    ).toBeInTheDocument()
    await openSaleOptions(user)
    await user.click(
      await screen.findByRole("button", { name: "Remove customer" })
    )
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        within(reopened).queryByRole("button", { name: "Change Maya Stores" })
      ).not.toBeInTheDocument()
    )
  })

  it("applies Sell to once the item being added has finished", async () => {
    const baseFetch = fetch
    const maya = {
      id: "maya",
      display_name: "Maya Stores",
      is_customer: true,
      is_active: true,
    }
    let adding = false
    let finishAdd: (() => void) | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/pos/sell-bootstrap"))
          return json({ ...bootstrap, customers: [maya] })
        if (input.endsWith("/api/pos/sell-customers")) return json([maya])
        if (adding && input.includes("/api/pricing/resolve")) {
          adding = false
          await new Promise<void>((resolve) => {
            finishAdd = resolve
          })
        }
        return baseFetch(input, init)
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    await chooseService(user, "Setup")
    adding = true
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await waitFor(() => expect(finishAdd).toBeDefined())
    await user.click(screen.getByRole("button", { name: "Sell to Maya" }))
    expect(
      screen.queryByRole("button", { name: "Change Maya Stores" })
    ).toBeNull()
    finishAdd?.()
    expect(
      await screen.findByRole("button", { name: "Change Maya Stores" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Cart 1 item" })
    ).toBeInTheDocument()
  })

  it("uses a customer link once and takes it out of the address", async () => {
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
        if (input.endsWith("/api/pos/sell-customers")) return json([maya])
        return baseFetch(input, init)
      })
    )
    const { history } = renderWorkspace("/sell?customer=maya")
    expect(
      await screen.findByRole("button", { name: "Change Maya Stores" })
    ).toBeInTheDocument()
    await waitFor(() => expect(history.location.search).toBe(""))
    expect(history.location.pathname).toBe("/sell")
  })

  it("keeps one cart and tender while staff visit other pages", async () => {
    const { history } = renderWorkspace()
    const user = userEvent.setup()
    await startService(user)
    expect(history.location.pathname).toBe("/sell")
    await user.click(screen.getByRole("button", { name: "Other page" }))
    await waitFor(() => expect(history.location.pathname).toBe("/reports"))
    expect(
      screen.getByRole("heading", { name: "Background register" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Launch sale" }))
    // The sale comes back where staff left it: at the checkout, tender kept.
    expect(
      await screen.findByRole("region", { name: "Checkout" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Take the bank transfer" })
    ).toBeInTheDocument()
    expect(history.location.pathname).toBe("/sell")
    expect(postedKeys).toHaveLength(0)
  })

  it("asks before Your shops closes a sale with items in it", async () => {
    const { history } = renderWorkspace()
    const user = userEvent.setup()
    await startService(user)
    await user.click(screen.getByRole("button", { name: "Other page" }))
    await user.click(await screen.findByRole("button", { name: "Your shops" }))
    const ask = () =>
      screen.findByRole("alertdialog", { name: "Leave this sale?" })
    await user.click(within(await ask()).getByRole("button", { name: "Stay" }))
    expect(history.location.pathname).toBe("/reports")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await user.click(screen.getByRole("button", { name: "Your shops" }))
    await user.click(
      within(await ask()).getByRole("button", { name: "Leave sale" })
    )
    expect(await screen.findByText("Your shops page")).toBeInTheDocument()
  })

  it("leaves an empty sale for Your shops without asking", async () => {
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    await findEntryOffered("service")
    await user.click(screen.getByRole("button", { name: "Your shops" }))
    expect(await screen.findByText("Your shops page")).toBeInTheDocument()
  })

  it("clears a draft only after explicit discard confirmation and protects it from a replacement sale", async () => {
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    await user.type(
      await screen.findByLabelText("IMEI or serial"),
      "123456789012345"
    )
    await discardSale(user)
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("IMEI or serial")).toHaveValue(
      "123456789012345"
    )
    await discardSale(user)
    await user.click(screen.getByRole("button", { name: "Discard draft" }))
    expect(await screen.findByLabelText("IMEI or serial")).toHaveValue("")
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(postedKeys).toHaveLength(0)
    await user.type(
      await screen.findByLabelText("IMEI or serial"),
      "saved identifier"
    )
    await user.click(screen.getByRole("button", { name: "Other page" }))
    await user.click(
      await screen.findByRole("button", { name: "Replacement sale" })
    )
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Start a replacement sale?"
    )
    await user.click(screen.getByRole("button", { name: "Keep draft" }))
    expect(await screen.findByLabelText("IMEI or serial")).toHaveValue(
      "saved identifier"
    )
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

  it("keeps staff on the Sell page while posting and starts a fresh draft only after the posted result", async () => {
    const { client, history } = renderWorkspace()
    const user = userEvent.setup()
    let finishPost!: (response: Response) => void
    holdPost = new Promise<Response>((resolve) => {
      finishPost = resolve
    })
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    expect(
      await screen.findByRole("button", { name: /Completing/ })
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Other page" }))
    expect(history.location.pathname).toBe("/sell")
    expect(screen.getByRole("region", { name: "Checkout" })).toBeInTheDocument()
    expect(postedKeys).toHaveLength(1)
    finishPost(json({ id: "sale-1", doc_number: "SI-1", party_id: null }))
    expect(
      await screen.findByRole("heading", { name: "Sale complete" })
    ).toBeInTheDocument()
    expect(client.getQueryState(keys.homeSummary)?.isInvalidated).toBe(true)
    expect(history.location.pathname).toBe("/sell")
    await user.click(
      await within(
        screen.getByRole("region", { name: "Sale complete" })
      ).findByRole("button", { name: "New sale" })
    )
    expect(
      await screen.findByRole("button", { name: "Cart 0 items" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
    expect(postedKeys).toHaveLength(1)
  })

  it("keeps a direct Sell link's draft across pages and opens the committed receipt", async () => {
    const { history } = renderWorkspace("/sell")
    const user = userEvent.setup()
    await user.type(
      await screen.findByLabelText("IMEI or serial"),
      "draft from link"
    )
    await user.click(screen.getByRole("button", { name: "Other page" }))
    await waitFor(() => expect(history.location.pathname).toBe("/reports"))
    await user.click(await screen.findByRole("button", { name: "Launch sale" }))
    expect(await screen.findByLabelText("IMEI or serial")).toHaveValue(
      "draft from link"
    )
    expect(history.location.pathname).toBe("/sell")
    await user.clear(screen.getByLabelText("IMEI or serial"))
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    await user.click(
      await screen.findByRole("link", { name: "See the invoice" })
    )
    expect(await screen.findByText("Receipt page")).toBeInTheDocument()
    expect(history.location.pathname).toBe("/documents/sale-1")
  })

  it("blocks replacement, reopening and leaving during pending and unknown sale outcomes", async () => {
    const { history } = renderWorkspace()
    const user = userEvent.setup()
    let rejectPost!: (reason: Error) => void
    holdPost = new Promise<Response>((_resolve, reject) => {
      rejectPost = reject
    })
    await startService(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    const replacement = screen.getByText("Replacement sale", {
      selector: "button",
    })
    const launch = screen.getByText("Launch sale", { selector: "button" })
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
    await user.click(screen.getByRole("button", { name: "Other page" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(history.location.pathname).toBe("/sell")
    expect(screen.getByRole("region", { name: "Checkout" })).toBeInTheDocument()
    expect(reviewBack()).toBeDisabled()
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
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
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
