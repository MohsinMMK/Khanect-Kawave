import {
  registerRetainedPosting,
  useRetainedPostingBlocker,
} from "./retained-posting-guard"
import { toast } from "@/lib/toast"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { useEditorShortcuts } from "@/features/sales-documents/use-editor-shortcuts"
import { useAppearance } from "@/lib/appearance-context"
import { AuthProvider } from "@/lib/auth"
import { sessionRuntime } from "@/lib/session-runtime"
import type {
  AuthUser,
  DeviceView,
  DocumentSummary,
  RetailCapabilities,
  Role,
  SalesWorkSummary,
} from "@/lib/types"

import { CommandPalette } from "./command-palette"
import { CommandPaletteMount } from "./command-palette-mount"
import {
  holdShortcutKey,
  requestPaletteOpen,
  takeHeldShortcutKeys,
} from "./palette-bus"
import { endKeySequence } from "./sequence-guard"

const FULL_CAPABILITIES: RetailCapabilities = {
  device_identity: true,
  trade_ins: true,
  warranties: true,
  immediate_services: true,
  delivery: false,
  table_service: false,
  rooms: false,
}

const apiMock = vi.hoisted(() => ({
  fetchDocumentPage: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
    rows: [],
    has_more: false,
  })),
  fetchSalesWorkPage: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
    items: [],
    next_cursor: null,
  })),
  fetchDevices: vi.fn(async (..._args: unknown[]): Promise<unknown> => []),
  fetchParties: vi.fn(async (): Promise<unknown> => []),
  fetchProducts: vi.fn(async (): Promise<unknown> => []),
  fetchVariants: vi.fn(async (): Promise<unknown> => []),
  fetchSettings: vi.fn(async (): Promise<unknown> => {
    const { shopSettingsFixture } =
      await import("@/test/shop-settings-fixtures")
    return shopSettingsFixture()
  }),
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchDocumentPage: apiMock.fetchDocumentPage,
  fetchSalesWorkPage: apiMock.fetchSalesWorkPage,
  fetchDevices: apiMock.fetchDevices,
  fetchParties: apiMock.fetchParties,
  fetchProducts: apiMock.fetchProducts,
  fetchVariants: apiMock.fetchVariants,
  fetchSettings: apiMock.fetchSettings,
}))

function invoiceRow(overrides: Record<string, unknown>): DocumentSummary {
  return {
    id: "doc-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "INV-42",
    party_id: null,
    party_name: "Sara Ahmed",
    originating_document_id: null,
    total: "100.00",
    item_count: 1,
    posted_at: null,
    search_text: "",
    outstanding_amount: "0.00",
    due_on: null,
    payment_state: "paid",
    reversed: false,
    has_returns: false,
    ...overrides,
  } as unknown as DocumentSummary
}

function quoteRow(overrides: Record<string, unknown>): SalesWorkSummary {
  return {
    id: "work-1",
    work_number: "Q-7",
    kind: "quotation",
    status: "draft",
    version: 1,
    party_id: null,
    party_name: null,
    total: "50.00",
    line_count: 1,
    updated_at: "",
    ...overrides,
  } as unknown as SalesWorkSummary
}

function deviceRow(overrides: Record<string, unknown>): DeviceView {
  return {
    id: "device-1",
    variant_id: "variant-1",
    product_name: "",
    product_brand: "",
    variant_name: "",
    sku: "",
    condition_at_acquisition: "new",
    status: "available",
    acquisition_cost: null,
    current_cost: null,
    notes: "",
    identifiers: [],
    warranties: [],
    ...overrides,
  } as unknown as DeviceView
}

function ThemeProbe() {
  const { resolvedTheme } = useAppearance()
  return <p data-testid="theme">{resolvedTheme}</p>
}

function EditorProbe() {
  const region = useRef<HTMLDivElement | null>(null)
  useEditorShortcuts({
    searchRegion: region,
    onPrimary: () => undefined,
    primaryEnabled: false,
    onSave: () => undefined,
  })
  return (
    <div ref={region}>
      <input aria-label="Editor item search" />
    </div>
  )
}

const PAGE_PATHS = [
  "/",
  "/calendar",
  "/invoices",
  "/invoices/new",
  "/quotes",
  "/quotes/new",
  "/quotes/$workId",
  "/documents/$documentId",
  "/customers",
  "/suppliers",
  "/devices",
  "/devices/$deviceId",
  "/catalog",
  "/purchases",
  "/purchase-orders",
  "/trade-ins",
  "/stocktakes",
  "/adjustments",
  "/transfers",
  "/money",
  "/accounting",
  "/reports",
  "/settings",
  "/settings/$section",
] as const

// The shell mounts the navigation blocker beside the palette's slot.
function ShellBlocker() {
  useRetainedPostingBlocker()
  return null
}

async function renderPalette({
  role = "owner",
  capabilities = FULL_CAPABILITIES,
  path = "/",
  withEditor = false,
}: {
  role?: Role
  capabilities?: RetailCapabilities
  path?: string
  withEditor?: boolean
} = {}) {
  const openSale = vi.fn()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <NewSaleContext.Provider
            value={{
              openSale,
              sellTo: () => undefined,
              warmSale: () => undefined,
            }}
          >
            <ThemeProbe />
            <Outlet />
          </NewSaleContext.Provider>
        </ThemeProvider>
      </QueryClientProvider>
    ),
  })
  const routes = PAGE_PATHS.map((page) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: page,
      component: () => (
        <>
          <p>{`Body ${page}`}</p>
          {withEditor ? <EditorProbe /> : null}
          <button type="button" data-testid="palette-trigger">
            Open palette
          </button>
          <ShellBlocker />
          <CommandPalette role={role} features={capabilities} />
        </>
      ),
    })
  )
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const rendered = render(<RouterProvider router={router} />)
  // Wait until the shell, the palette listeners and the theme probe are
  // mounted before dispatching keys or bus events.
  await screen.findByTestId("theme")
  if (withEditor) await screen.findByLabelText("Editor item search")
  return { ...rendered, router, openSale }
}

function stubMatchMedia() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      media: "(max-width: 767px), (pointer: coarse)",
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }))
  )
}

beforeEach(() => {
  stubMatchMedia()
  // jsdom has no ResizeObserver (Base UI overlays observe their popup) and
  // no scrollIntoView (the list scrolls the active item into view).
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => undefined
  }
})

afterEach(async () => {
  endKeySequence()
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
  // Let a closing dialog finish its focus hand-off before the next test
  // mounts an editor that could receive that focus.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  vi.unstubAllGlobals()
  window.localStorage.clear()
  document.documentElement.classList.remove("light", "dark")
  for (const mock of Object.values(apiMock)) mock.mockClear()
})

function paletteInput(): HTMLElement {
  return screen.getByPlaceholderText(/Search actions/)
}

/**
 * jsdom does not carry `code` on synthetic keyboard events, while the
 * palette (like Sell's Alt+N) binds on `event.code`. Define it explicitly
 * so the dispatched event looks like a real layout-independent key press.
 */
function pressKey(options: {
  key: string
  code: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  repeat?: boolean
  isComposing?: boolean
  keyCode?: number
}) {
  const event = new KeyboardEvent("keydown", {
    key: options.key,
    ctrlKey: Boolean(options.ctrlKey),
    metaKey: Boolean(options.metaKey),
    altKey: Boolean(options.altKey),
    shiftKey: Boolean(options.shiftKey),
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, "code", { value: options.code })
  if (options.repeat !== undefined) {
    Object.defineProperty(event, "repeat", { value: options.repeat })
  }
  if (options.isComposing !== undefined) {
    Object.defineProperty(event, "isComposing", { value: options.isComposing })
  }
  if (options.keyCode !== undefined) {
    Object.defineProperty(event, "keyCode", { value: options.keyCode })
  }
  // Dispatch below window so window-capture listeners (the palette's ⌘K)
  // run before window-bubble listeners (the editors' item search), exactly
  // as a real key press does.
  const target =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : document.body
  target.dispatchEvent(event)
}

async function openPalette() {
  pressKey({ key: "k", code: "KeyK", ctrlKey: true })
  await screen.findByPlaceholderText(/Search actions/)
}

describe("opening", () => {
  it("opens on Ctrl+K and on Meta+K, and from the trigger bus", async () => {
    await renderPalette()
    expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    pressKey({ key: "k", code: "KeyK", ctrlKey: true })
    await screen.findByPlaceholderText(/Search actions/)
    pressKey({ key: "Escape", code: "Escape" })
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    )
    pressKey({ key: "k", code: "KeyK", metaKey: true })
    await screen.findByPlaceholderText(/Search actions/)
    pressKey({ key: "Escape", code: "Escape" })
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    )
    // requestPaletteOpen is what the sidebar trigger calls.
    requestPaletteOpen()
    await screen.findByPlaceholderText(/Search actions/)
    expect(screen.getByRole("option", { name: /New sale/ })).toBeInTheDocument()
  })

  it("opens on an invoice editor without focusing item search", async () => {
    await renderPalette({ path: "/invoices/new", withEditor: true })
    const editorInput = await screen.findByLabelText("Editor item search")
    editorInput.focus()
    expect(editorInput).toHaveFocus()
    pressKey({ key: "k", code: "KeyK", ctrlKey: true })
    const input = await screen.findByPlaceholderText(/Search actions/)
    await waitFor(() => expect(input).toHaveFocus())
    expect(editorInput).not.toHaveFocus()
  })

  it("closes on Escape and restores focus to the trigger", async () => {
    await renderPalette()
    const user = userEvent.setup()
    const trigger = screen.getByTestId("palette-trigger")
    trigger.focus()
    expect(trigger).toHaveFocus()
    requestPaletteOpen()
    await screen.findByPlaceholderText(/Search actions/)
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    )
    expect(trigger).toHaveFocus()

    // A drawer handoff names its trigger explicitly; focus returns there.
    document.body.focus()
    act(() => requestPaletteOpen(trigger))
    await screen.findByPlaceholderText(/Search actions/)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})

describe("role filtering", () => {
  it("hides books and owner rows from cashiers", async () => {
    await renderPalette({ role: "cashier" })
    await openPalette()
    expect(screen.getByRole("option", { name: /New sale/ })).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /Receive stock/ })).toBeNull()
    expect(
      screen.queryByRole("option", { name: /New purchase order/ })
    ).toBeNull()
    expect(screen.queryByRole("option", { name: /Start trade-in/ })).toBeNull()
    expect(
      screen.queryByRole("option", { name: /Add catalog item/ })
    ).toBeNull()
    expect(
      screen.queryByRole("option", { name: /Start stock count/ })
    ).toBeNull()
    expect(
      screen.queryByRole("option", { name: /New stock correction/ })
    ).toBeNull()
    expect(screen.queryByRole("option", { name: /Transfers/ })).toBeNull()
    expect(screen.queryByRole("option", { name: /Pay supplier/ })).toBeNull()
    expect(screen.queryByRole("option", { name: /Record expense/ })).toBeNull()
    expect(
      screen.queryByRole("option", { name: /New accounting period/ })
    ).toBeNull()
    expect(screen.queryByRole("option", { name: /Setup checklist/ })).toBeNull()
    expect(screen.queryByRole("option", { name: /Settings · Team/ })).toBeNull()
    expect(screen.queryByRole("option", { name: /Settings · Shop/ })).toBeNull()
    expect(
      screen.queryByRole("option", { name: /Settings · Warranty/ })
    ).toBeNull()
    expect(
      screen.getByRole("option", { name: /Settings · Appearance/ })
    ).toBeInTheDocument()
  })
})

describe("calendar row", () => {
  it("opens the calendar from Search & actions", async () => {
    const user = userEvent.setup()
    const { router } = await renderPalette({ path: "/reports" })
    await openPalette()
    await user.click(screen.getByRole("option", { name: /^Calendar/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/calendar")
    )
  })
})

describe("key sequences", () => {
  it("navigates on g + letter and skips roles without access", async () => {
    const { router } = await renderPalette({ role: "owner", path: "/reports" })
    pressKey({ key: "g", code: "KeyG" })
    pressKey({ key: "i", code: "KeyI" })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/invoices")
    )
  })

  it("opens the calendar on g l, for every staff role", async () => {
    const { router } = await renderPalette({
      role: "cashier",
      path: "/reports",
    })
    pressKey({ key: "g", code: "KeyG" })
    pressKey({ key: "l", code: "KeyL" })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/calendar")
    )
  })

  it("keeps cashiers on the page for g p", async () => {
    const { router } = await renderPalette({
      role: "cashier",
      path: "/reports",
    })
    pressKey({ key: "g", code: "KeyG" })
    pressKey({ key: "p", code: "KeyP" })
    await waitFor(() => expect(screen.getByTestId("theme")).toBeInTheDocument())
    expect(router.state.location.pathname).toBe("/reports")
  })

  it("never toggles the theme on g d, while plain d still does", async () => {
    await renderPalette()
    expect(screen.getByTestId("theme")).toHaveTextContent("light")
    pressKey({ key: "g", code: "KeyG" })
    pressKey({ key: "d", code: "KeyD" })
    expect(screen.getByTestId("theme")).toHaveTextContent("light")
    // The consumed sequence clears after the dispatch (microtask), so let
    // it settle before the next key — separate presses are separate tasks.
    await Promise.resolve()
    pressKey({ key: "d", code: "KeyD" })
    await waitFor(() =>
      expect(screen.getByTestId("theme")).toHaveTextContent("dark")
    )
  })

  it("keeps the letter after g from a page's own shortcut", async () => {
    const { router } = await renderPalette({ role: "owner", path: "/reports" })
    // The calendar listens on the document, which hears a press before the
    // window does, and skips one that is already used.
    const used: string[] = []
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key === "g") return
      used.push(event.key)
      event.preventDefault()
    }
    document.addEventListener("keydown", onKeyDown)
    try {
      pressKey({ key: "g", code: "KeyG" })
      pressKey({ key: "i", code: "KeyI" })
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/invoices")
      )
      expect(used).toEqual([])
      // On its own, D is the page's: it does not change the theme as well.
      pressKey({ key: "d", code: "KeyD" })
      expect(used).toEqual(["d"])
      expect(screen.getByTestId("theme")).toHaveTextContent("light")
    } finally {
      document.removeEventListener("keydown", onKeyDown)
    }
  })

  it("stays out of editable fields and open dialogs", async () => {
    const { router } = await renderPalette({ role: "owner", path: "/reports" })
    const field = document.createElement("input")
    field.setAttribute("aria-label", "Probe field")
    document.body.appendChild(field)
    try {
      field.focus()
      pressKey({ key: "g", code: "KeyG" })
      pressKey({ key: "i", code: "KeyI" })
      await waitFor(() =>
        expect(screen.getByTestId("theme")).toBeInTheDocument()
      )
      expect(router.state.location.pathname).toBe("/reports")
    } finally {
      field.remove()
    }

    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.setAttribute("data-open", "true")
    document.body.appendChild(dialog)
    try {
      pressKey({ key: "g", code: "KeyG" })
      pressKey({ key: "i", code: "KeyI" })
      await waitFor(() =>
        expect(screen.getByTestId("theme")).toBeInTheDocument()
      )
      expect(router.state.location.pathname).toBe("/reports")
    } finally {
      dialog.remove()
    }
  })

  it("leaves Alt+N, Ctrl+B and Ctrl+S to their owners", async () => {
    await renderPalette()
    const prevented: boolean[] = []
    const spy = (event: KeyboardEvent) => {
      if (
        (event.code === "KeyN" && event.altKey) ||
        (event.code === "KeyB" && event.ctrlKey) ||
        (event.code === "KeyS" && event.ctrlKey)
      ) {
        prevented.push(event.defaultPrevented)
      }
    }
    window.addEventListener("keydown", spy)
    try {
      pressKey({ key: "n", code: "KeyN", altKey: true })
      pressKey({ key: "b", code: "KeyB", ctrlKey: true })
      pressKey({ key: "s", code: "KeyS", ctrlKey: true })
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
      expect(prevented).toEqual([false, false, false])
    } finally {
      window.removeEventListener("keydown", spy)
    }
  })

  it("focuses the page search on /", async () => {
    await renderPalette({ path: "/invoices" })
    const page = document.createElement("main")
    page.innerHTML =
      '<div data-slot="input-group"><input aria-label="Page search" /></div>'
    document.body.appendChild(page)
    try {
      pressKey({ key: "/", code: "Slash" })
      expect(screen.getByRole("textbox", { name: "Page search" })).toHaveFocus()
    } finally {
      page.remove()
    }
  })

  it.each([
    [
      "textarea",
      '<textarea aria-label="Message Shop helper" aria-keyshortcuts="/"></textarea>',
    ],
    [
      "message box (Agents)",
      '<div role="textbox" contenteditable="true" tabindex="0" aria-label="Message Shop helper" aria-keyshortcuts="/"></div>',
    ],
  ])("focuses a page's %s that declares /", async (_kind, field) => {
    await renderPalette({ path: "/invoices" })
    const page = document.createElement("main")
    page.innerHTML =
      '<div data-slot="input-group"><input aria-label="Other field" /></div>' +
      field
    document.body.appendChild(page)
    try {
      pressKey({ key: "/", code: "Slash" })
      expect(
        screen.getByRole("textbox", { name: "Message Shop helper" })
      ).toHaveFocus()
    } finally {
      page.remove()
    }
  })

  it("leaves / to the agent's message box while the person types there", async () => {
    await renderPalette({ path: "/invoices" })
    const page = document.createElement("div")
    // The agent sits beside the page, outside its main region.
    page.innerHTML =
      '<main><div data-slot="input-group"><input aria-label="Page search" /></div></main>' +
      '<div role="textbox" contenteditable="true" tabindex="0" aria-label="Message Shop helper"></div>'
    document.body.appendChild(page)
    try {
      const box = screen.getByRole("textbox", { name: "Message Shop helper" })
      box.focus()
      // False when a listener stopped the key from being typed.
      expect(fireEvent.keyDown(box, { key: "/", code: "Slash" })).toBe(true)
      expect(box).toHaveFocus()
    } finally {
      page.remove()
    }
  })
})

describe("keys pressed while the palette loads", () => {
  /** Presses keys with only the mount's hold listener on the window. */
  function pressBeforeLoad(keys: Array<{ key: string; code: string }>) {
    window.addEventListener("keydown", holdShortcutKey)
    try {
      for (const key of keys) pressKey(key)
    } finally {
      window.removeEventListener("keydown", holdShortcutKey)
    }
  }

  it("replays g + letter once the palette arrives", async () => {
    pressBeforeLoad([
      { key: "g", code: "KeyG" },
      { key: "i", code: "KeyI" },
    ])
    const { router } = await renderPalette({ role: "owner", path: "/reports" })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/invoices")
    )
  })

  it("replays / into the page search once the palette arrives", async () => {
    const page = document.createElement("main")
    page.innerHTML =
      '<div data-slot="input-group"><input aria-label="Page search" /></div>'
    document.body.appendChild(page)
    try {
      pressBeforeLoad([{ key: "/", code: "Slash" }])
      await renderPalette({ path: "/invoices" })
      await waitFor(() =>
        expect(
          screen.getByRole("textbox", { name: "Page search" })
        ).toHaveFocus()
      )
    } finally {
      page.remove()
    }
  })

  it("drops held presses when focus moved into a field before it loads", async () => {
    const page = document.createElement("main")
    page.innerHTML =
      '<div data-slot="input-group"><input aria-label="Page search" /></div><input aria-label="Customer name" />'
    document.body.appendChild(page)
    try {
      pressBeforeLoad([{ key: "/", code: "Slash" }])
      const typing = screen.getByRole("textbox", { name: "Customer name" })
      typing.focus()
      await renderPalette({ path: "/invoices" })
      expect(typing).toHaveFocus()
      expect(takeHeldShortcutKeys()).toEqual([])
    } finally {
      page.remove()
    }
  })

  it("drops held presses when a dialog opened before it loads", async () => {
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.setAttribute("data-open", "")
    document.body.appendChild(dialog)
    try {
      pressBeforeLoad([
        { key: "g", code: "KeyG" },
        { key: "i", code: "KeyI" },
      ])
      const { router } = await renderPalette({
        role: "owner",
        path: "/reports",
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(router.state.location.pathname).toBe("/reports")
    } finally {
      dialog.remove()
    }
  })

  it("skips typing in fields, stale presses and presses after it listens", async () => {
    const field = document.createElement("input")
    document.body.appendChild(field)
    try {
      field.focus()
      pressBeforeLoad([{ key: "g", code: "KeyG" }])
      expect(takeHeldShortcutKeys()).toEqual([])
    } finally {
      field.remove()
    }

    pressBeforeLoad([{ key: "/", code: "Slash" }])
    expect(takeHeldShortcutKeys(Date.now() + 5_000)).toEqual([])
    endKeySequence()

    await renderPalette()
    pressBeforeLoad([{ key: "g", code: "KeyG" }])
    expect(takeHeldShortcutKeys()).toEqual([])
  })
})

describe("search groups", () => {
  it("queries invoices and quotes with debounce and skips devices for short input", async () => {
    await renderPalette()
    await openPalette()
    fireEvent.change(paletteInput(), { target: { value: "INV-4" } })
    expect(apiMock.fetchDocumentPage).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(apiMock.fetchDocumentPage).toHaveBeenCalledWith(
        {
          scope: "sale",
          search: "INV-4",
          limit: 5,
        },
        expect.any(AbortSignal)
      )
    )
    expect(apiMock.fetchSalesWorkPage).toHaveBeenCalledWith(
      {
        search: "INV-4",
        limit: 5,
      },
      expect.any(AbortSignal)
    )
    expect(apiMock.fetchDevices).not.toHaveBeenCalled()
    expect(await screen.findByText(/No matching invoices/)).toBeInTheDocument()
    // A status line is not a choice, so Enter still reaches the first result.
    expect(
      screen.queryByRole("option", { name: /No matching invoices/ })
    ).toBeNull()
  })

  it("looks devices up by IMEI or serial only with the device_identity capability", async () => {
    // A full 15-digit IMEI queries the IMEI index only.
    {
      const user = userEvent.setup()
      apiMock.fetchDevices.mockResolvedValue([
        // The result names the device by its item, its IMEI after.
        deviceRow({
          id: "device-9",
          product_name: "iPhone 16",
          product_brand: "Apple",
          variant_name: "256 GB · Black",
          sku: "IP16-256-BLC",
          identifiers: [
            {
              id: "i1",
              identifier_type: "imei",
              value: "355123456789012",
              manufacturer_scope: null,
            },
          ],
        }),
      ])
      const { router } = await renderPalette()
      await openPalette()
      fireEvent.change(paletteInput(), { target: { value: "355123456789012" } })
      await waitFor(() =>
        expect(apiMock.fetchDevices).toHaveBeenCalledWith(
          { imei: "355123456789012" },
          expect.any(AbortSignal)
        )
      )
      expect(apiMock.fetchDevices).toHaveBeenCalledTimes(1)
      await user.click(
        await screen.findByRole("option", {
          name: "Apple iPhone 16 256 GB · Black · 355123456789012",
        })
      )
      // The device opens the way the viewer chose: the register's sheet,
      // which becomes the full page when that is the choice.
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/devices")
      )
      expect(router.state.location.search).toEqual({ device: "device-9" })
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
      )
    }
    cleanup()
    apiMock.fetchDevices.mockClear()
    // Other identifiers query the serial index only.
    {
      await renderPalette()
      await openPalette()
      fireEvent.change(paletteInput(), { target: { value: "SN123456" } })
      await waitFor(() =>
        expect(apiMock.fetchDevices).toHaveBeenCalledWith(
          { serial: "SN123456" },
          expect.any(AbortSignal)
        )
      )
      expect(apiMock.fetchDevices).toHaveBeenCalledTimes(1)
    }
    cleanup()
    apiMock.fetchDevices.mockClear()
    // Without device_identity there is no device lookup.
    {
      await renderPalette({
        capabilities: { ...FULL_CAPABILITIES, device_identity: false },
      })
      await openPalette()
      fireEvent.change(paletteInput(), { target: { value: "355123456789012" } })
      await screen.findByText(/No matching invoices/)
      expect(apiMock.fetchDevices).not.toHaveBeenCalled()
      expect(screen.queryByText("Devices")).toBeNull()
    }
  })

  it("aborts the obsolete request when the query changes", async () => {
    const seen: unknown[] = []
    apiMock.fetchDocumentPage.mockImplementation(
      async (...args: unknown[]): Promise<unknown> => {
        seen.push(args[1])
        return { rows: [], has_more: false }
      }
    )
    try {
      await renderPalette()
      await openPalette()
      fireEvent.change(paletteInput(), { target: { value: "INV-1" } })
      await waitFor(() => expect(seen.length).toBeGreaterThan(0))
      fireEvent.change(paletteInput(), { target: { value: "INV-12" } })
      await waitFor(() => expect(seen.length).toBeGreaterThan(1))
      expect((seen[0] as AbortSignal).aborted).toBe(true)
    } finally {
      apiMock.fetchDocumentPage.mockImplementation(
        async (): Promise<unknown> => ({ rows: [], has_more: false })
      )
    }
  })

  it("keeps successful groups when one remote group fails", async () => {
    apiMock.fetchDocumentPage.mockRejectedValueOnce(new Error("offline"))
    apiMock.fetchSalesWorkPage.mockResolvedValueOnce({
      items: [quoteRow({ id: "work-9", work_number: "Q-9" })],
      next_cursor: null,
    })
    await renderPalette()
    await openPalette()
    fireEvent.change(paletteInput(), { target: { value: "Q-9" } })
    expect(
      await screen.findByText("Invoice search is unavailable.")
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("option", { name: /Q-9/ })
    ).toBeInTheDocument()
  })

  it("retries failed list queries as well as remote searches", async () => {
    const user = userEvent.setup()
    apiMock.fetchParties.mockRejectedValueOnce(new Error("offline"))
    apiMock.fetchDocumentPage.mockRejectedValueOnce(new Error("offline"))
    await renderPalette()
    await openPalette()
    fireEvent.change(paletteInput(), { target: { value: "sara" } })
    expect(
      await screen.findByText(
        "Customers are unavailable. Use Retry search below."
      )
    ).toBeInTheDocument()
    // Wait out the search debounce so the remote failure has settled too.
    expect(
      await screen.findByText("Invoice search is unavailable.")
    ).toBeInTheDocument()
    const partiesCalls = apiMock.fetchParties.mock.calls.length
    const remoteCalls = apiMock.fetchDocumentPage.mock.calls.length
    await user.click(screen.getByRole("button", { name: /Retry search/ }))
    await waitFor(() =>
      expect(apiMock.fetchParties.mock.calls.length).toBeGreaterThan(
        partiesCalls
      )
    )
    await waitFor(() =>
      expect(apiMock.fetchDocumentPage.mock.calls.length).toBeGreaterThan(
        remoteCalls
      )
    )
  })

  it("opens the invoice and quote record routes on selection", async () => {
    {
      const user = userEvent.setup()
      apiMock.fetchDocumentPage.mockResolvedValueOnce({
        rows: [invoiceRow({ id: "doc-9", doc_number: "INV-9" })],
        has_more: false,
      })
      const { router } = await renderPalette()
      await openPalette()
      fireEvent.change(paletteInput(), { target: { value: "INV-9" } })
      await user.click(await screen.findByRole("option", { name: /INV-9/ }))
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/documents/doc-9")
      )
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
      )
    }
    cleanup()
    {
      const user = userEvent.setup()
      apiMock.fetchSalesWorkPage.mockResolvedValueOnce({
        items: [quoteRow({ id: "work-9", work_number: "Q-9" })],
        next_cursor: null,
      })
      const { router } = await renderPalette()
      await openPalette()
      fireEvent.change(paletteInput(), { target: { value: "Q-9" } })
      await user.click(await screen.findByRole("option", { name: /Q-9/ }))
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/quotes/work-9")
      )
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
      )
    }
  })
})

describe("selection", () => {
  it("runs New sale only after the palette has closed", async () => {
    const user = userEvent.setup()
    const { openSale } = await renderPalette()
    // The sale workspace captures whatever holds focus as its return
    // focus: when the action runs, dismissal must have committed and focus
    // must already sit back on the trigger — never inside the palette.
    const focusedAtCall: (Element | null)[] = []
    openSale.mockImplementation(() => {
      focusedAtCall.push(document.activeElement)
    })
    const trigger = screen.getByTestId("palette-trigger")
    trigger.focus()
    await openPalette()
    await user.click(screen.getByRole("option", { name: /New sale/ }))
    await waitFor(() => expect(openSale).toHaveBeenCalledTimes(1))
    expect(focusedAtCall[0]).toBe(trigger)
    expect(trigger).toHaveFocus()
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    )
    trigger.focus()
    requestPaletteOpen()
    await screen.findByPlaceholderText(/Search actions/)
    await user.click(screen.getByRole("option", { name: /New sale/ }))
    await waitFor(() => expect(openSale).toHaveBeenCalledTimes(2))
    expect(focusedAtCall[1]).toBe(trigger)
    expect(trigger).toHaveFocus()
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    )
  })

  it("closes the palette before opening the Settings page and navigates to New invoice", async () => {
    {
      const user = userEvent.setup()
      const { router } = await renderPalette()
      const focusedAtNavigation: (Element | null)[] = []
      const unsubscribe = router.subscribe("onBeforeNavigate", () => {
        focusedAtNavigation.push(document.activeElement)
      })
      const trigger = screen.getByTestId("palette-trigger")
      trigger.focus()
      await openPalette()
      await user.click(
        screen.getByRole("option", { name: /Settings · Appearance/ })
      )
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/settings/appearance")
      )
      unsubscribe()
      expect(focusedAtNavigation[0]).toBe(trigger)
      expect(await screen.findByText("Body /settings/$section")).toBeVisible()
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
      )
    }
    cleanup()
    {
      const user = userEvent.setup()
      const { router } = await renderPalette()
      await openPalette()
      await user.click(screen.getByRole("option", { name: /New invoice/ }))
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/invoices/new")
      )
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
      )
    }
  })
})

describe("session epoch", () => {
  function sessionUser(id: string, businessId: string): AuthUser {
    return {
      id,
      role: "owner",
      current_business: { business_id: businessId },
      business_context: { context_key: `ctx-${id}` },
      capabilities: [],
    } as unknown as AuthUser
  }

  async function renderMount() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const rootRoute = createRootRoute({
      component: () => (
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <NewSaleContext.Provider
              value={{
                openSale: () => undefined,
                sellTo: () => undefined,
                warmSale: () => undefined,
              }}
            >
              <AuthProvider>
                <ThemeProbe />
                <Outlet />
              </AuthProvider>
            </NewSaleContext.Provider>
          </ThemeProvider>
        </QueryClientProvider>
      ),
    })
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => (
        <>
          <p>Body /</p>
          <CommandPaletteMount />
        </>
      ),
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    })
    const rendered = render(<RouterProvider router={router} />)
    await screen.findByTestId("theme")
    return { ...rendered, router }
  }

  it("clears the query and results when the epoch changes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(sessionUser("user-1", "biz-1")), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
      )
    )
    apiMock.fetchDocumentPage.mockResolvedValueOnce({
      rows: [invoiceRow({ id: "doc-9", doc_number: "INV-9" })],
      has_more: false,
    })
    await renderMount()
    requestPaletteOpen()
    await screen.findByPlaceholderText(/Search actions/)
    fireEvent.change(paletteInput(), { target: { value: "INV-9" } })
    await screen.findByRole("option", { name: /INV-9/ })
    // An /auth/me refresh adopting another business/session retires the
    // generation: the epoch-keyed palette remounts instead of keeping
    // the previous authority's results.
    await act(async () => {
      sessionRuntime.adopt(sessionUser("user-2", "biz-2"))
    })
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(/Search actions/)).toBeNull()
    )
    requestPaletteOpen()
    const input = await screen.findByPlaceholderText(/Search actions/)
    expect(input).toHaveValue("")
    expect(screen.queryByRole("option", { name: /INV-9/ })).toBeNull()
  })
})

describe("retained posting navigation", () => {
  it("blocks retained task navigation and New sale using live state", async () => {
    const user = userEvent.setup()
    const { router, openSale } = await renderPalette({ path: "/money" })
    let retained = false
    const unregister = registerRetainedPosting(() => retained)
    const toastSpy = vi.spyOn(toast, "error")
    try {
      // No render occurs between retaining the command and requesting navigation.
      retained = true
      await act(async () => {
        void router.navigate({
          to: "/money",
          search: { task: "expense", party: undefined },
        })
      })
      await waitFor(() => expect(toastSpy).toHaveBeenCalled())
      expect(router.state.location.searchStr).toBe("")
      await act(async () => {
        void router.navigate({ to: "/invoices" })
      })
      expect(router.state.location.pathname).toBe("/money")
      act(() => requestPaletteOpen())
      await user.click(await screen.findByRole("option", { name: /New sale/ }))
      expect(openSale).not.toHaveBeenCalled()
      expect(screen.getByPlaceholderText(/Search actions/)).toBeInTheDocument()
      retained = false
      await user.click(screen.getByRole("option", { name: /New sale/ }))
      await waitFor(() => expect(openSale).toHaveBeenCalledOnce())
      unregister()
      retained = true
      await act(async () => {
        await router.navigate({ to: "/invoices" })
      })
      expect(router.state.location.pathname).toBe("/invoices")
    } finally {
      unregister()
      toastSpy.mockRestore()
    }
  })
})
