import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { BrandPicker } from "./brand-picker"

afterEach(() => vi.unstubAllGlobals())

function renderPicker(canWrite = true) {
  const onChange = vi.fn()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <BrandPicker
        id="brand-picker"
        brandId={null}
        brandName=""
        canWrite={canWrite}
        onChange={onChange}
      />
    </QueryClientProvider>
  )
  return onChange
}

describe("BrandPicker", () => {
  it("selects logo brand by ID, not legacy text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              { id: "apple", name: "Apple", has_logo: true, is_active: true },
            ]),
            { status: 200 }
          )
      )
    )
    const onChange = renderPicker()
    const user = userEvent.setup()
    await screen.findByRole("button", { name: "New brand" })
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    const appleOption = await screen.findByRole("option", { name: "Apple" })
    expect(appleOption.querySelector("img")).toHaveAttribute(
      "src",
      "/api/brands/apple/logo"
    )
    await user.click(appleOption)
    expect(onChange).toHaveBeenCalledWith("apple", "Apple")
  })

  it("allows accountant to create brand with uploaded logo and selects it", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(
            JSON.stringify({
              id: "new",
              name: "New brand",
              has_logo: true,
              is_active: true,
            })
          )
        : new Response(JSON.stringify([]))
    )
    vi.stubGlobal("fetch", fetchMock)
    const onChange = renderPicker()
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "New brand" }))
    await user.type(
      screen.getByRole("textbox", { name: "New brand name" }),
      "New brand"
    )
    await user.upload(
      screen.getByLabelText(/Logo \(optional/),
      new File(["x"], "logo.png", { type: "image/png" })
    )
    await user.click(screen.getByRole("button", { name: "Create brand" }))
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith("new", "New brand")
    )
    expect(
      JSON.parse(
        fetchMock.mock.calls.find((call) => call[1]?.method === "POST")?.[1]
          ?.body as string
      )
    ).toEqual({
      name: "New brand",
      logo_base64: "eA==",
      logo_mime: "image/png",
    })
  })

  it("hides brand creation from cashier", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([])))
    )
    renderPicker(false)
    await screen.findByRole("combobox", { name: "Brand" })
    expect(
      screen.queryByRole("button", { name: "New brand" })
    ).not.toBeInTheDocument()
  })
})
