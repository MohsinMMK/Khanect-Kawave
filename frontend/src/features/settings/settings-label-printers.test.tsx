import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { LabelPrinter } from "@/lib/types"

import { LabelPrinterGroup } from "./settings-label-printers"

const auth = vi.hoisted(() => ({ role: "owner" as "owner" | "cashier" }))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => ({
    id: "u-owner",
    role: auth.role,
    current_business: null,
  }),
}))

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function renderGroup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <LabelPrinterGroup />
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

const saved: LabelPrinter = {
  id: "printer-1",
  brand: "Xprinter",
  model: null,
  print_width_mm: 54,
  rolls: [{ width_mm: 50, height_mm: 30, gap_mm: 2, across: 1 }],
  version: 1,
  created_at: "2026-11-12T08:00:00Z",
  updated_at: "2026-11-12T08:00:00Z",
}

afterEach(() => {
  auth.role = "owner"
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("LabelPrinterGroup", () => {
  it("adds a printer by brand and roll, refusing a row wider than its print head", async () => {
    let printers: LabelPrinter[] = []
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/label-printers") && init?.method === "POST") {
        printers = [saved]
        return json(saved, 201)
      }
      if (input.endsWith("/api/label-printers")) return json(printers)
      return json({ error: { message: "missing" } }, 404)
    })
    vi.stubGlobal("fetch", fetch)
    renderGroup()
    const user = userEvent.setup()

    expect(await screen.findByText("No label printers")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add printer" }))
    const sheet = await screen.findByRole("dialog", {
      name: "Add label printer",
    })

    await user.type(within(sheet).getByLabelText("Brand"), "Xprinter")
    await user.click(within(sheet).getByLabelText("Print width"))
    await user.click(
      await screen.findByRole("option", { name: "2 inch · 54 mm" })
    )

    // Three 32 mm labels across do not fit a 2-inch head.
    await user.click(within(sheet).getByRole("button", { name: "Add roll" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "32 × 25 mm, 3 across" })
    )
    await user.click(within(sheet).getByRole("button", { name: "Add printer" }))
    expect(
      await within(sheet).findByText(
        "This row is 100 mm; the printer prints up to 54 mm."
      )
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringMatching(/label-printers$/),
      expect.objectContaining({ method: "POST" })
    )

    await user.click(
      within(sheet).getByRole("button", { name: /Remove roll 1/ })
    )
    await user.click(within(sheet).getByRole("button", { name: "Add roll" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "50 × 30 mm" })
    )
    await user.click(within(sheet).getByRole("button", { name: "Add printer" }))

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/label-printers$/),
        expect.objectContaining({ method: "POST" })
      )
    )
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST")
    expect(JSON.parse(post?.[1]?.body as string)).toEqual({
      brand: "Xprinter",
      model: null,
      print_width_mm: 54,
      rolls: [{ width_mm: 50, height_mm: 30, gap_mm: 2, across: 1 }],
      idempotency_key: expect.stringMatching(/^label-printer-/),
    })
    const list = await screen.findByRole("list", { name: "Label printers" })
    expect(within(list).getByText("Xprinter")).toBeInTheDocument()
    expect(within(list).getByText("50 × 30 mm")).toBeInTheDocument()
  })

  it("shows the shop's printers without changes to someone who cannot edit the catalog", async () => {
    auth.role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([saved]))
    )
    renderGroup()

    expect(await screen.findByText("Xprinter")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add printer" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Actions for/ })
    ).not.toBeInTheDocument()
  })
})
