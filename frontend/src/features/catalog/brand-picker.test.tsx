import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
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

/** Opens the Brand list and chooses its last choice, New brand. */
async function chooseNewBrand(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: "Brand" }))
  await user.click(await screen.findByRole("option", { name: "New brand" }))
  // The panel opens just after the list has closed.
  await screen.findByRole("textbox", { name: "New brand name" })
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
    await user.click(screen.getByRole("combobox", { name: "Brand" }))
    const appleOption = await screen.findByRole("option", { name: "Apple" })
    expect(appleOption.querySelector("img")).toHaveAttribute(
      "src",
      "/api/brands/apple/logo"
    )
    await user.click(appleOption)
    expect(onChange).toHaveBeenCalledWith("apple", "Apple")
  })

  it("allows an accountant to create a brand with an uploaded logo and hides brand creation from a cashier", async () => {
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
    await chooseNewBrand(user)
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "New brand name" })
      ).toHaveFocus()
    )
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

    cleanup()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([])))
    )
    renderPicker(false)
    await userEvent
      .setup()
      .click(await screen.findByRole("combobox", { name: "Brand" }))
    await screen.findByRole("listbox")
    expect(
      screen.queryByRole("option", { name: "New brand" })
    ).not.toBeInTheDocument()
  })

  it("creates the brand on Enter without submitting the surrounding form", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Response(
              JSON.stringify({
                id: "nokia",
                name: "Nokia",
                has_logo: false,
                is_active: true,
              })
            )
          : new Response(JSON.stringify([]))
      )
    )
    const onChange = vi.fn()
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault()
    )
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <form onSubmit={onSubmit}>
          <BrandPicker
            id="brand-picker"
            brandId={null}
            brandName=""
            canWrite
            onChange={onChange}
          />
          <button type="submit">Save</button>
        </form>
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await chooseNewBrand(user)
    await user.type(
      screen.getByRole("textbox", { name: "New brand name" }),
      "Nokia{Enter}"
    )
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("nokia", "Nokia"))
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
