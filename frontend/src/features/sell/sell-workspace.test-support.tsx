import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, expect, vi } from "vite-plus/test"
import { AuthProvider, useAuth } from "@/lib/auth"
import { fetchPosHeldCartPage, previewPromotions } from "@/lib/api"
import { SellWorkspace } from "./sell-workspace"

// Shared harness for the sell-workspace.*.test.tsx files. Those files mock
// @/lib/api and the sidebar with ./sell-workspace.test-mocks.
/* oxlint-disable react/only-export-components -- test-only module; its local harness components are never hot reloaded */

type User = ReturnType<typeof userEvent.setup>

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })

/**
 * An item as the till's list (`/api/pos/sell-variants`) returns it, with its
 * product facts. A blank product name leaves the item name as its title.
 */
export function sellVariant<T extends { id: string }>(item: T) {
  return {
    barcode: null,
    base_selling_price: null,
    base_unit_symbol: null,
    is_active: true,
    product_id: `${item.id}-product`,
    product_name: "",
    trim_name: null,
    brand_id: null,
    brand_name: "",
    brand_has_logo: false,
    category_name: null,
    attributes: [],
    ...item,
  }
}

/** A `/api/pos/sell-variants` response holding these items. */
export function sellVariantList<T extends { id: string }>(items: T[]) {
  return json(items.map(sellVariant))
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

let measureSale: { mockRestore: () => void } | null = null

/**
 * Lays the sale out as a browser would at the window's width. jsdom lays
 * nothing out, so the sale measures the window: wide (cart beside the
 * items) unless a test sets a phone's width. The cart's resize handle sits
 * off to the side: at jsdom's 0×0 it would cover every pointer press, as
 * the panels library hit-tests by rect. `restoreSaleLayout` undoes it.
 */
export function layOutSale() {
  // jsdom has no ResizeObserver; the sale, the segmented controls (sizes,
  // the Gallery/List switch) and the panels observe their boxes.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  measureSale = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset.slot === "sell-sale")
        return new DOMRect(0, 0, window.innerWidth, 800)
      if (this.dataset.slot === "resizable-handle")
        return new DOMRect(-10_000, -10_000, 1, 1)
      // The spy shadows Element's own measure, which stays as jsdom has it.
      return Element.prototype.getBoundingClientRect.call(this)
    })
}

export function restoreSaleLayout() {
  measureSale?.mockRestore()
  measureSale = null
}

export function registerSellWorkspaceTestHooks() {
  const originalInnerWidth = Object.getOwnPropertyDescriptor(
    window,
    "innerWidth"
  )
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  beforeEach(() => layOutSale())
  afterEach(() => {
    restoreSaleLayout()
    vi.mocked(fetchPosHeldCartPage).mockReset()
    vi.mocked(fetchPosHeldCartPage).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    vi.unstubAllGlobals()
    vi.mocked(previewPromotions).mockReset()
    window.localStorage.clear()
    if (originalInnerWidth) {
      Object.defineProperty(window, "innerWidth", originalInnerWidth)
    } else {
      Reflect.deleteProperty(window, "innerWidth")
    }
  })
}

function SaleTestHarness() {
  const [generation, setGeneration] = useState(0)
  return (
    <SellWorkspace
      key={generation}
      open
      onCompleted={() => undefined}
      onStartAnother={() => setGeneration((current) => current + 1)}
    />
  )
}

function AuthenticatedSaleOutlet({ role }: { role: "cashier" | "owner" }) {
  const { user, isLoading } = useAuth()
  return !isLoading && user?.role === role ? <Outlet /> : null
}

export function renderSellWorkspace(requiredRole?: "cashier" | "owner") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          {requiredRole ? (
            <AuthenticatedSaleOutlet role={requiredRole} />
          ) : (
            <Outlet />
          )}
        </AuthProvider>
      </QueryClientProvider>
    ),
  })
  const sell = createRoute({
    getParentRoute: () => root,
    path: "/sell",
    component: SaleTestHarness,
  })
  const doc = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Posted sale</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([sell, doc]),
    history: createMemoryHistory({ initialEntries: ["/sell"] }),
  })
  render(<RouterProvider router={router} />)
  return queryClient
}

// Opens the cart with the header's Cart toggle, whatever it holds; on a
// phone's width the cart then takes the items' place.
export async function showCart(user: User) {
  // A narrow screen's open cart has Items in the band, not the toggle.
  if (screen.queryByRole("button", { name: "Items" })) return
  const toggle = await screen.findByRole("button", { name: /^Cart \d/ })
  if (toggle.getAttribute("aria-pressed") !== "true") await user.click(toggle)
}

// Closes the cart; on a phone's width the items come back. There the cart's
// own band has Items in place of the Cart toggle.
export async function showItems(user: User) {
  const toggle = screen.queryByRole("button", { name: /^Cart \d/ })
  if (!toggle) {
    const items = screen.queryByRole("button", { name: "Items" })
    if (items) await user.click(items)
    return
  }
  if (toggle.getAttribute("aria-pressed") === "true") await user.click(toggle)
}

/** Discards the sale draft from the cart header's menu, up to its confirm dialog. */
export async function discardSale(user: User) {
  await user.click(await screen.findByRole("button", { name: "Cart actions" }))
  await user.click(await screen.findByRole("menuitem", { name: "Discard" }))
}

/** Opens the cart header's popover: the order, the table and the customer. */
export async function openSaleOptions(user: User) {
  // The page settles while its settings load, which can close a popover
  // opened too early: press again until it is there.
  await screen
    .findByRole("button", { name: /^(Orders|Held) \(/ })
    .catch(() => null)
  await waitFor(async () => {
    const title = screen.getByRole("button", { name: /^Change / })
    if (title.getAttribute("aria-expanded") !== "true") await user.click(title)
    expect(
      screen.getByRole("dialog", { name: "Order and customer" })
    ).toBeInTheDocument()
  })
}

// Opens the cart with the header's Cart toggle; an open cart stays open.
export async function openCart(user: User, itemCount: number) {
  if (screen.queryByRole("button", { name: "Items" })) return
  const itemLabel = itemCount === 1 ? "item" : "items"
  const toggle = await screen.findByRole("button", {
    name: `Cart ${itemCount} ${itemLabel}`,
  })
  if (toggle.getAttribute("aria-pressed") !== "true") await user.click(toggle)
}

/**
 * Opens one of the cart's lines, where its fields are; an open one stays
 * open. `name` starts the line's name; `index` picks between alike lines.
 */
export async function openCartLine(user: User, name: string, index = 0) {
  const line = within(
    screen.getByRole("list", { name: "Cart items" })
  ).getAllByRole("button", {
    name: (spoken, element) =>
      element.hasAttribute("aria-expanded") &&
      !spoken.startsWith("Add-ons for") &&
      spoken.startsWith(name),
  })[index]
  if (line.getAttribute("aria-expanded") !== "true") await user.click(line)
}

/** The open cart, beside the items or in their place. */
export function cartPane() {
  return screen.getByRole("region", { name: "Cart" })
}

/** The checkout page: its bill on the left, one question on the right. */
export function checkoutPage() {
  return screen.getByRole("region", { name: "Checkout" })
}

/** The checkout's Back: the previous question, or the cart from the first. */
export function reviewBack() {
  return within(checkoutPage()).getByRole("button", { name: "Back" })
}

/** Presses Back until the cart is shown again. */
export async function backToCart(user: User) {
  for (let presses = 0; presses < 4; presses++) {
    if (screen.queryByRole("region", { name: "Checkout" }) === null) break
    await user.click(reviewBack())
  }
  await screen.findByRole("region", { name: "New sale" })
}

/** Waits for the checkout's next question or its settled summary. */
async function findCheckoutQuestion() {
  return waitFor(() => {
    const page = checkoutPage()
    const question = within(page).queryByRole("heading", {
      name: /^(Who is it for|How are they paying|Ready to complete|Nothing to pay|How much cash|Take the|Put it on)/,
    })
    expect(question).not.toBeNull()
    return question as HTMLElement
  })
}

/** Answers Customer with the chosen row, else Walk-in customer. */
async function answerCustomer(user: User) {
  const page = checkoutPage()
  if (!within(page).queryByRole("heading", { name: "Who is it for?" })) return
  const list = within(page).getByRole("list", { name: "Customers" })
  const chosen = within(list)
    .queryAllByRole("button")
    .find((row) => row.getAttribute("aria-current") === "true")
  await user.click(
    chosen ?? within(list).getByRole("button", { name: "Walk-in customer" })
  )
  await waitFor(() =>
    expect(
      within(checkoutPage()).queryByRole("heading", { name: "Who is it for?" })
    ).toBeNull()
  )
}

/** Opens the checkout's payment methods, wherever the sale is now. */
export async function openPaymentQuestion(user: User) {
  const page = checkoutPage()
  const other = within(page).queryByRole("button", { name: "Pay another way" })
  if (other) await user.click(other)
}

/** Taps a payment method's row, as named on the Payment question. */
export async function tapPaymentRow(user: User, name: string | RegExp) {
  const list = await screen.findByRole("list", { name: "Payment methods" })
  await user.click(
    within(list).getByRole("button", {
      name: typeof name === "string" ? new RegExp(`^${name}`) : name,
    })
  )
}

/** Continues from the cart and answers Customer (the chosen one, else Walk-in). */
async function openCheckout(user: User) {
  await showCart(user)
  // Continue waits for the cart's last save, as it does for a seller.
  const next = screen.getByRole("button", { name: "Continue to payment" })
  await waitFor(() => expect(next).toBeEnabled())
  await user.click(next)
  await findSalePage("Checkout")
  await findCheckoutQuestion()
  await waitFor(() => expect(document.body).not.toHaveFocus())
  await answerCustomer(user)
}

/**
 * Continues from the cart and answers the checkout's Customer and Payment
 * questions (the chosen customer, else Walk-in; `method` by its name), so the
 * sale lands on Amount. It stops early when nothing is left to pay.
 */
export async function continueToPayment(user: User, method = "Cash") {
  await openCheckout(user)
  const question = await findCheckoutQuestion()
  if (!question.textContent?.startsWith("How are they paying")) return
  await tapPaymentRow(user, method)
}

/**
 * Continues from the cart when the sale's saved payment already covers it.
 * Payment shows until the total is known, then the settled summary takes its
 * place and the focus, which closes a list opened before then.
 */
export async function continueToSettled(user: User) {
  await openCheckout(user)
  await waitFor(() =>
    expect(
      within(checkoutPage()).getByRole("heading", { name: "Ready to complete" })
    ).toHaveFocus()
  )
}

// Chooses an accessory in Find an accessory's list by its item code, which
// ends the option's details. A chosen accessory is changed first.
export async function pickAccessory(user: User, sku: string) {
  await changeAccessory(user)
  await user.click(
    await screen.findByRole("button", { name: "Show accessories" })
  )
  const list = await screen.findByRole("listbox", { name: "Accessories" })
  const option = within(list)
    .getAllByRole("option")
    .find((item) => item.textContent?.endsWith(sku))
  if (!option) throw new Error(`No accessory option for ${sku}`)
  await user.click(option)
}

// Puts a chosen accessory back, so the search and list show again.
export async function changeAccessory(user: User) {
  const change = screen.queryByRole("button", { name: /^Change accessory,/ })
  if (change) await user.click(change)
}

export async function openMoreDetails(user: User) {
  const trigger = screen.getByRole("button", { name: /^More details/ })
  if (trigger.getAttribute("aria-expanded") !== "true")
    await user.click(trigger)
}

/** The bill's More details row, whatever summary it carries. */
export function moreDetailsButton() {
  return screen.getByRole("button", { name: /^More details/ })
}

/** Chooses how the rest is paid, from Amount or Payment, ending on Amount. */
export async function choosePaymentMethod(user: User, name: string) {
  await openPaymentQuestion(user)
  await tapPaymentRow(user, name)
}

/**
 * Takes one part of a split: chooses the method, sets its amount and adds it.
 * Starts from Amount or Payment; leaves the sale on Payment for the rest.
 */
export async function addSplitPayment(
  user: User,
  method: string,
  amount: string,
  cashGiven?: string
) {
  await openPaymentQuestion(user)
  const split = screen.queryByRole("button", { name: "Split between payments" })
  if (split) await user.click(split)
  await tapPaymentRow(user, method)
  const field = await screen.findByLabelText("Amount paid")
  await user.clear(field)
  await user.type(field, amount)
  if (cashGiven)
    await user.click(
      within(screen.getByRole("group", { name: "Quick cash" })).getByRole(
        "button",
        { name: `QAR ${cashGiven}` }
      )
    )
  await user.click(screen.getByRole("button", { name: "Add payment" }))
}

/** Chooses a customer at the checkout by its row; the bill reopens the question. */
export async function chooseCheckoutCustomer(user: User, name: string) {
  if (
    !within(checkoutPage()).queryByRole("heading", { name: "Who is it for?" })
  )
    await user.click(
      within(screen.getByRole("region", { name: "Bill" })).getByRole("button", {
        name: /^Customer/,
      })
    )
  const list = await screen.findByRole("list", { name: "Customers" })
  await user.click(
    // A customer's picture may lead its name with initials.
    within(list).getByRole("button", { name: new RegExp(name) })
  )
}

export async function removePaymentIfApplied(user: User, name: string) {
  const remove = screen.queryByRole("button", {
    name: new RegExp(`^Remove ${name} payment`),
  })
  if (remove) await user.click(remove)
}

export function findSalePage(name: string | RegExp) {
  return screen.findByRole("region", { name })
}

/**
 * The ways into adding an item, named by what the seller means to do, so a
 * test does not depend on how the sale lays them out.
 */
export type SaleEntry = "device" | "item" | "service" | "keys" | "browse"

// Forms opened by hand are items of the + Item menu (one plain button when
// the shop sells stock items only); keys and cards are sections of the page.
const ENTRY_ITEMS: Partial<Record<SaleEntry, RegExp>> = {
  device: /^Device$/,
  item: /^(Accessory|Item)$/,
  service: /^Service$/,
}
const ENTRY_BUTTON = "Enter an item by hand"
const ENTRY_SECTIONS: Partial<Record<SaleEntry, string>> = {
  keys: "Keys",
  browse: "All items",
}
// The region each way in shows once open.
const ENTRY_REGIONS: [SaleEntry, RegExp][] = [
  ["keys", /^Quick keys$/],
  ["browse", /^Browse items$/],
  ["device", /^Enter a device$/],
  ["item", /^Enter an (accessory|item)$/],
  ["service", /^Enter a service$/],
]

/**
 * The scan field above the keys and cards, where the sale puts focus on
 * arrival: an IMEI, serial or barcode typed there and Enter adds the item.
 */
export function findPageScan() {
  return screen.findByRole("textbox", { name: "Search or scan" })
}

/**
 * The field a scanner types into on arrival: the page's scan field, or the
 * device form's when the shop has no items to show as cards.
 */
export async function findArrivalScanner() {
  return waitFor(() => {
    const scanner =
      screen.queryByRole("textbox", { name: "Search or scan" }) ??
      screen.queryByLabelText("IMEI or serial")
    expect(scanner).toHaveFocus()
    return scanner as HTMLElement
  })
}

/** Opens one way into adding an item: a device, a counted item, a service… */
export async function openEntry(user: User, entry: SaleEntry) {
  const item = ENTRY_ITEMS[entry]
  if (item) {
    const button = await screen.findByRole("button", { name: ENTRY_BUTTON })
    await user.click(button)
    if (button.getAttribute("aria-haspopup") === "menu")
      await user.click(await screen.findByRole("menuitem", { name: item }))
    return
  }
  const row = await screen.findByRole("group", { name: "Section" })
  await user.click(within(row).getByTitle(ENTRY_SECTIONS[entry] ?? ""))
}

/** Opens the service entry and chooses a service by name. */
export async function chooseService(user: User, name: string) {
  await openEntry(user, "service")
  await user.click(screen.getByRole("combobox", { name: "Service" }))
  await user.click(await screen.findByRole("option", { name }))
}

/** Which way into adding an item the sale shows now, if any. */
export function openedEntry(): SaleEntry | null {
  const shown = ENTRY_REGIONS.find(
    ([, name]) => screen.queryByRole("region", { name }) !== null
  )
  return shown ? shown[0] : null
}

/**
 * Whether the sale offers this way into adding an item: an item of the
 * + Item menu, read by opening and closing it, or for keys and cards, the
 * section showing.
 */
export async function entryOffered(entry: SaleEntry) {
  const item = ENTRY_ITEMS[entry]
  if (!item) return openedEntry() === entry
  const button = screen.queryByRole("button", { name: ENTRY_BUTTON })
  if (!button) return false
  if (button.getAttribute("aria-haspopup") !== "menu")
    return item.test(button.textContent?.trim() ?? "")
  const user = userEvent.setup()
  await user.click(button)
  const menu = await screen.findByRole("menu")
  const offered = within(menu).queryByRole("menuitem", { name: item }) !== null
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
  return offered
}

/** Waits until the sale offers this way into adding an item. */
export async function findEntryOffered(entry: SaleEntry) {
  if (ENTRY_ITEMS[entry])
    await screen.findByRole("button", { name: ENTRY_BUTTON })
  await waitFor(async () => expect(await entryOffered(entry)).toBe(true))
}
