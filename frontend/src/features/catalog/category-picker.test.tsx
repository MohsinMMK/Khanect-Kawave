import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { CategoryPicker } from "./category-picker"

afterEach(() => vi.unstubAllGlobals())

function renderPicker() {
  const onChange = vi.fn()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CategoryPicker
        id="category-picker"
        categoryId=""
        canWrite
        onChange={onChange}
      />
    </QueryClientProvider>
  )
  return onChange
}

/** Opens the Category list and chooses its last choice, New category. */
async function chooseNewCategory(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: "Category" }))
  await user.click(await screen.findByRole("option", { name: "New category" }))
}

describe("CategoryPicker", () => {
  it("creates a category from New category with Enter and chooses it", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posts.push(JSON.parse(init.body as string))
          return new Response(
            JSON.stringify({ id: "laptops", name: "Laptops", is_active: true })
          )
        }
        return new Response(
          JSON.stringify([{ id: "phones", name: "Phones", is_active: true }])
        )
      })
    )
    const onChange = renderPicker()
    const user = userEvent.setup()

    await chooseNewCategory(user)
    // The cursor starts in the name, so the shop can type right away.
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "New category name" })
      ).toHaveFocus()
    )
    await user.keyboard("Laptops{Enter}")

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith("laptops", "Laptops")
    )
    expect(posts).toEqual([{ name: "Laptops" }])
  })

  it("chooses an existing category instead of adding it twice", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify([{ id: "phones", name: "Phones", is_active: true }])
        )
    )
    vi.stubGlobal("fetch", fetchMock)
    const onChange = renderPicker()
    const user = userEvent.setup()

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await chooseNewCategory(user)
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "New category name" })
      ).toHaveFocus()
    )
    await user.keyboard("phones{Enter}")

    expect(onChange).toHaveBeenCalledWith("phones", "Phones")
    expect(
      fetchMock.mock.calls.some(
        (call) =>
          (call as unknown[] as [string, RequestInit?])[1]?.method === "POST"
      )
    ).toBe(false)
  })
})
