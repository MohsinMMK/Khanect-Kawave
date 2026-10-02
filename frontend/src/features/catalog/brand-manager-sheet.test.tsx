import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vite-plus/test"

import type { Brand } from "@/lib/types"
import { BrandManagerSheet } from "./brand-manager-sheet"

afterEach(() => vi.unstubAllGlobals())

it("creates, filters, and deactivates a shop brand", async () => {
  const brands: Brand[] = [
    { id: "samsung", name: "Samsung", has_logo: false, is_active: true },
  ]
  const patches: unknown[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/brands" && init?.method === "POST") {
        const body = JSON.parse(init.body as string) as { name: string }
        const created = {
          id: "apple",
          name: body.name,
          has_logo: false,
          is_active: true,
        }
        brands.push(created)
        return new Response(JSON.stringify(created))
      }
      if (url === "/api/brands/apple" && init?.method === "PATCH") {
        const patch = JSON.parse(init.body as string) as { is_active: boolean }
        patches.push(patch)
        brands[1] = { ...brands[1]!, is_active: patch.is_active }
        return new Response(JSON.stringify(brands[1]))
      }
      if (url === "/api/brands") return new Response(JSON.stringify(brands))
      return new Response(null, { status: 404 })
    })
  )
  const user = userEvent.setup()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <BrandManagerSheet open onOpenChange={() => {}} products={[]} />
    </QueryClientProvider>
  )

  await screen.findByText("Samsung")
  await user.type(screen.getByLabelText("Add a brand"), "Apple")
  await user.click(screen.getByRole("button", { name: "Add brand" }))
  await screen.findByText("Apple")
  await user.type(screen.getByLabelText("Your brands"), "Apple")
  expect(screen.queryByText("Samsung")).toBeNull()
  await user.click(screen.getByRole("button", { name: "Deactivate" }))
  await waitFor(() => expect(patches).toEqual([{ is_active: false }]))
  expect(await screen.findByText("0 models · Inactive")).toBeInTheDocument()
})
