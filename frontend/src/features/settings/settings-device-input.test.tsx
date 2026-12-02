import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"
import { SCALE_LABEL_STORAGE_KEY, ean13CheckDigit } from "@/lib/scale-label"

import { DeviceInputSection } from "./settings-device-input"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => ({ id: "u-owner", current_business: null }),
}))

// The Sell camera scanner needs a real camera; this stand-in reads one code.
vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    title,
    onOpenChange,
    onScan,
  }: {
    title?: string
    onOpenChange: (open: boolean) => void
    onScan: (identifier: string) => void
  }) => (
    <div role="dialog" aria-label={title}>
      <button
        type="button"
        onClick={() => {
          onScan("6291041500213")
          onOpenChange(false)
        }}
      >
        Read sample code
      </button>
    </div>
  ),
}))

const PRINT_PREFERENCE_KEY = `kawave:document-print:v1:${encodeURIComponent(
  "legacy-public:u-owner"
)}`

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <DeviceInputSection />
      </QueryClientProvider>
    ),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
}

function stubFetch() {
  const fetch = vi.fn(async (input: string) => {
    if (input.endsWith("/api/label-printers")) return json([])
    if (input.endsWith("/api/catalog/barcodes/001234")) {
      return json({
        id: "variant-1",
        sku: "CASE-001",
        name: "Clear case",
      })
    }
    return json({ error: { message: "missing" } }, 404)
  })
  vi.stubGlobal("fetch", fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe("DeviceInputSection", () => {
  it("stores only browser-local suffix and verifies a keyboard-wedge scan through exact barcode lookup, recovering from unknown codes", async () => {
    const fetch = stubFetch()
    renderSection()
    const user = userEvent.setup()

    await user.click(await screen.findByRole("radio", { name: "Tab" }))
    expect(
      JSON.parse(
        window.localStorage.getItem(KEYBOARD_WEDGE_STORAGE_KEY) ?? "{}"
      )
    ).toEqual({
      suffix: "tab",
    })

    const sample = screen.getByLabelText("Test scan")
    sample.focus()
    await user.tab()
    expect(screen.getByRole("button", { name: "Test scanner" })).toHaveFocus()
    await user.tab({ shift: true })
    expect(sample).toHaveFocus()
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/catalog/barcodes/"),
      expect.anything()
    )

    await user.type(sample, "001234")
    await user.tab()

    expect(
      await screen.findByText("Found: Clear case · Item code CASE-001")
    ).toHaveAttribute("role", "status")
    expect(sample).toHaveValue("")
    expect(sample).toHaveFocus()
    await user.tab()
    expect(screen.getByRole("button", { name: "Test scanner" })).toHaveFocus()
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/catalog/barcodes/001234",
        expect.anything()
      )
    )

    // An unknown code stays recoverable.
    await user.type(sample, "missing")
    await user.click(screen.getByRole("button", { name: "Test scanner" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Barcode not found"
    )
  })

  it("shows short connection steps for phones and computers on request", async () => {
    stubFetch()
    renderSection()
    const user = userEvent.setup()

    const [scannerGuide, printerGuide] = await screen.findAllByRole("button", {
      name: "How to connect",
    })
    expect(
      screen.queryByText("Pair the scanner in this phone's Bluetooth settings.")
    ).not.toBeInTheDocument()

    await user.click(scannerGuide)
    expect(scannerGuide).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText("Pair the scanner in this phone's Bluetooth settings.")
    ).toBeVisible()
    expect(
      screen.getByText(
        "Keep the scanner in keyboard (HID) mode, its usual setting."
      )
    ).toBeVisible()

    await user.click(printerGuide)
    expect(
      screen.getByText("Use an AirPrint printer on the same Wi-Fi.")
    ).toBeVisible()
    expect(
      screen.getByText("Install the printer maker's print app, or Mopria.")
    ).toBeVisible()
    expect(
      screen.getByText("For receipts, choose 80 mm paper and no margins.")
    ).toBeVisible()
    expect(screen.getByRole("link", { name: "Open Catalog" })).toHaveAttribute(
      "href",
      "/catalog"
    )
  })

  it("keeps the Print / PDF paper for this device and prints a test page on that paper", async () => {
    stubFetch()
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    renderSection()
    const user = userEvent.setup()

    expect(await screen.findByRole("radio", { name: "A4" })).toBeChecked()
    await user.click(screen.getByRole("radio", { name: "80 mm receipt" }))
    expect(
      JSON.parse(window.localStorage.getItem(PRINT_PREFERENCE_KEY) ?? "{}")
    ).toEqual({ template: "simple", paper: "thermal" })

    await user.click(screen.getByRole("button", { name: "Print test page" }))
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    const page = document.querySelector(".device-test-print-root")
    expect(page).toHaveClass("device-test-print-thermal")
    expect(page).toHaveTextContent("Paper: 80 mm receipt")
    expect(
      Array.from(document.querySelectorAll("style")).some((style) =>
        style.textContent?.includes("size: 80mm")
      )
    ).toBe(true)

    act(() => {
      window.dispatchEvent(new Event("afterprint"))
    })
    await waitFor(() =>
      expect(
        document.querySelector(".device-test-print-root")
      ).not.toBeInTheDocument()
    )
  })

  it("reports the code the camera read", async () => {
    stubFetch()
    renderSection()
    const user = userEvent.setup()

    await user.click(await screen.findByRole("button", { name: "Test camera" }))
    await user.click(
      within(screen.getByRole("dialog", { name: "Test camera" })).getByRole(
        "button",
        { name: "Read sample code" }
      )
    )
    expect(
      await screen.findByText("Camera read: 6291041500213")
    ).toHaveAttribute("role", "status")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("keeps scale label settings on this device and reads a test label", async () => {
    stubFetch()
    renderSection()
    const user = userEvent.setup()

    expect(screen.queryByLabelText("Label starts with")).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("switch", { name: "Read scale labels" })
    )
    const prefix = screen.getByLabelText("Label starts with")
    expect(prefix).toHaveValue("2")

    // A wrong prefix is refused and Escape puts the saved one back.
    await user.clear(prefix)
    await user.type(prefix, "x{Enter}")
    expect(
      screen.getByText(
        "Use 2, 20 to 29, 02 or 04, the in-store barcode ranges."
      )
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(prefix).toHaveValue("2")
    expect(
      screen.queryByText(
        "Use 2, 20 to 29, 02 or 04, the in-store barcode ranges."
      )
    ).toBeNull()

    await user.click(screen.getByRole("radio", { name: "Price" }))
    expect(
      screen.queryByRole("radio", { name: "0.000" })
    ).not.toBeInTheDocument()
    expect(
      JSON.parse(window.localStorage.getItem(SCALE_LABEL_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ enabled: true, prefix: "2", value: "price" })

    const first12 = "200123401250"
    const sample = screen.getByLabelText("Test label")
    await user.type(sample, `${first12}${ean13CheckDigit(first12)}{Enter}`)
    expect(
      await screen.findByText("Item code 001234 · Price 12.50")
    ).toHaveAttribute("role", "status")

    await user.clear(sample)
    await user.type(sample, "1234567890123")
    await user.click(screen.getByRole("button", { name: "Read label" }))
    expect(
      screen.getByText(/^Not a scale label with these settings\./)
    ).toBeInTheDocument()
  })
})
