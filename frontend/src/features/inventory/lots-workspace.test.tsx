import { SidebarProvider } from "@/components/ui/sidebar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import { LotsWorkspace } from "./lots-workspace"

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "owner", role: "owner" } as AuthUser,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function client() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
}

describe("lots workspace", () => {
  it("hydrates settings controls and preserves flags on alert-only edits", async () => {
    const user = (await import("@testing-library/user-event")).default.setup()
    const requests: { url: string; method: string; body: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined
        requests.push({ url, method: init?.method ?? "GET", body })
        if (url.endsWith("/api/variants"))
          return new Response(
            JSON.stringify([
              {
                id: "v-1",
                name: "Cable",
                sku: "CABLE",
                tracking_mode: "quantity",
                is_active: true,
              },
            ]),
            { status: 200 }
          )
        if (url.includes("/lot-settings")) {
          if ((init?.method ?? "GET") !== "GET") {
            return new Response(
              JSON.stringify({ ...body, variant_id: "v-1" }),
              {
                status: 200,
              }
            )
          }
          return new Response(
            JSON.stringify({
              variant_id: "v-1",
              lot_tracking: true,
              expiry_tracking: true,
              alert_window_days: 30,
            }),
            { status: 200 }
          )
        }
        if (url.includes("/lot-balances")) {
          return new Response(JSON.stringify([]), { status: 200 })
        }
        return new Response(JSON.stringify([]), { status: 200 })
      })
    )
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.click(screen.getByRole("button", { name: "Load" }))
    // Controls hydrate from fetched settings: expiry stays checked.
    const expiry = await screen.findByRole("checkbox", {
      name: "Expiry tracking",
    })
    await waitFor(() => expect(expiry).toBeChecked())
    const window = screen.getByLabelText("Alert window (days)")
    await user.clear(window)
    await user.type(window, "45")
    await user.click(screen.getByRole("button", { name: "Save settings" }))
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === "PUT" &&
            request.url.includes("/lot-settings") &&
            (request.body as Record<string, unknown>).expiry_tracking ===
              true &&
            (request.body as Record<string, unknown>).alert_window_days === 45
        )
      ).toBe(true)
    )
  })
  it("renders settings, attribution, and alert sections", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              {
                lot_id: "lot-1",
                variant_id: "v-1",
                variant_sku: "SKU-1",
                location_id: "loc-1",
                supplier_lot_code: "SUP-1",
                expiry_date: "2026-10-01",
                quantity: "5.0000",
                status: "expiring",
              },
            ]),
            { status: 200 }
          )
      )
    )
    render(
      <QueryClientProvider client={client()}>
        <SidebarProvider>
          <LotsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    )
    expect(screen.getByRole("heading", { name: "Lots & expiry" })).toBeTruthy()
    expect(screen.getByRole("combobox", { name: "Item" })).toBeTruthy()
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Expiry alerts" })
      ).toBeTruthy()
    )
  })
})
