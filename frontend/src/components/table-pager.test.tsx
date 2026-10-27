import { cleanup, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { pageWindow } from "@/lib/page-window"

import { TablePager, type TablePagerProps } from "./table-pager"

afterEach(cleanup)

function pager(overrides: Partial<TablePagerProps> = {}) {
  const props: TablePagerProps = {
    page: 2,
    pageSize: 25,
    sizeChoice: 25,
    rowCount: 25,
    total: 340,
    onPageChange: vi.fn(),
    onSizeChange: vi.fn(),
    ...overrides,
  }
  render(<TablePager {...props} />)
  return props
}

describe("pageWindow", () => {
  it("keeps the ends and the current page's neighbours, with gaps between", () => {
    expect(pageWindow(1, 3)).toEqual([1, 2, 3])
    expect(pageWindow(7, 14)).toEqual([1, null, 6, 7, 8, null, 14])
    expect(pageWindow(2, 14)).toEqual([1, 2, 3, null, 14])
  })
})

describe("TablePager with a total", () => {
  it("says which rows are shown, marks the current page and jumps to the first, previous, numbered, next and last page", async () => {
    const user = userEvent.setup()
    const props = pager()
    expect(screen.getByRole("status")).toHaveTextContent("26–50 of 340")
    const nav = screen.getByRole("navigation", { name: "Pages" })
    expect(within(nav).getByRole("button", { name: "Page 2" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(
      within(nav).getByRole("button", { name: "Page 14" })
    ).not.toHaveAttribute("aria-current")

    await user.click(within(nav).getByRole("button", { name: "First page" }))
    expect(props.onPageChange).toHaveBeenLastCalledWith(1)
    await user.click(within(nav).getByRole("button", { name: "Previous page" }))
    expect(props.onPageChange).toHaveBeenLastCalledWith(1)
    await user.click(within(nav).getByRole("button", { name: "Next page" }))
    expect(props.onPageChange).toHaveBeenLastCalledWith(3)
    await user.click(within(nav).getByRole("button", { name: "Page 14" }))
    expect(props.onPageChange).toHaveBeenLastCalledWith(14)
    await user.click(within(nav).getByRole("button", { name: "Last page" }))
    expect(props.onPageChange).toHaveBeenLastCalledWith(14)
  })

  it("disables First and Previous on the first page and Next and Last on the last", () => {
    pager({ page: 1, rowCount: 25 })
    expect(screen.getByRole("button", { name: "First page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(
      screen.getByRole("button", { name: "Previous page" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.getByRole("button", { name: "Next page" })
    ).not.toHaveAttribute("aria-disabled")
    cleanup()
    pager({ page: 14, rowCount: 15 })
    expect(screen.getByRole("status")).toHaveTextContent("326–340 of 340")
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getByRole("button", { name: "Last page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  it("keeps Next focused at the last page, where pressing it does nothing", async () => {
    const user = userEvent.setup()
    const props = pager({ page: 14, rowCount: 15 })
    const next = screen.getByRole("button", { name: "Next page" })
    next.focus()
    await user.keyboard("{Enter}")
    expect(props.onPageChange).not.toHaveBeenCalled()
    expect(next).toHaveFocus()
  })

  it("waits while a page loads: controls ignore presses but stay focusable", async () => {
    const user = userEvent.setup()
    const props = pager({ pending: true })
    for (const name of [
      "First page",
      "Previous page",
      "Next page",
      "Last page",
      "Page 3",
    ]) {
      const button = screen.getByRole("button", { name })
      expect(button).toHaveAttribute("aria-disabled", "true")
      expect(button).toBeEnabled()
      await user.click(button)
    }
    expect(props.onPageChange).not.toHaveBeenCalled()
  })

  it("keeps keyboard focus on the pressed control while the page loads", async () => {
    const user = userEvent.setup()
    function Harness() {
      const [pending, setPending] = useState(false)
      return (
        <TablePager
          page={2}
          pageSize={25}
          sizeChoice={25}
          rowCount={25}
          total={340}
          pending={pending}
          onPageChange={() => setPending(true)}
          onSizeChange={() => {}}
        />
      )
    }
    render(<Harness />)
    const next = screen.getByRole("button", { name: "Next page" })
    next.focus()
    await user.keyboard("{Enter}")
    expect(next).toHaveAttribute("aria-disabled", "true")
    expect(next).toHaveFocus()
    // A second press while loading does nothing and focus stays.
    await user.keyboard("{Enter}")
    expect(next).toHaveFocus()
  })

  it("names the rows on screen while another page loads, never past the total", () => {
    // Page 3 asked for, page 2's rows still shown.
    pager({ page: 3, pending: true, offset: 25, rowCount: 25, total: 340 })
    expect(screen.getByRole("status")).toHaveTextContent("26–50 of 340")
    cleanup()
    // Old rows beside a smaller total.
    pager({ page: 3, rowCount: 10, total: 25, pageSize: 10 })
    expect(screen.getByRole("status")).toHaveTextContent("21–25 of 25")
  })

  it("offers Try again beside the controls when the page failed", async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const props = pager({ failure: { onRetry } })
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This page could not be loaded."
    )
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    // Next would skip the failed page.
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    await user.click(screen.getByRole("button", { name: "Previous page" }))
    expect(props.onPageChange).toHaveBeenCalledWith(1)
  })

  it("keeps focus on Try again while the retry loads", async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    function Screen() {
      const [pending, setPending] = useState(false)
      return (
        <TablePager
          page={2}
          pageSize={25}
          sizeChoice={25}
          rowCount={25}
          total={340}
          onPageChange={() => {}}
          onSizeChange={() => {}}
          pending={pending}
          failure={{
            onRetry: () => {
              onRetry()
              setPending(true)
            },
          }}
        />
      )
    }
    render(<Screen />)
    const retry = screen.getByRole("button", { name: "Try again" })
    retry.focus()
    await user.keyboard("{Enter}")
    expect(retry).toHaveAttribute("aria-disabled", "true")
    expect(retry).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("offers Fit and the fixed sizes, and reports the viewer's choice", async () => {
    const user = userEvent.setup()
    const props = pager({ sizeChoice: "fit" })
    const trigger = screen.getByRole("combobox", { name: "Rows per page" })
    expect(trigger).toHaveTextContent("Fit")
    await user.click(trigger)
    expect(
      (await screen.findAllByRole("option")).map((option) => option.textContent)
    ).toEqual(["Fit", "10", "25", "50", "100"])
    await user.click(screen.getByRole("option", { name: "50" }))
    expect(props.onSizeChange).toHaveBeenCalledWith(50)
    await user.click(trigger)
    await user.click(await screen.findByRole("option", { name: "Fit" }))
    expect(props.onSizeChange).toHaveBeenLastCalledWith("fit")
  })

  it("shows a compact page count for phones next to the previous and next buttons", () => {
    pager()
    expect(screen.getByText("Page 2 of 14").closest("li")).toHaveClass(
      "md:hidden"
    )
    expect(
      screen.getByRole("button", { name: "First page" }).closest("li")
    ).toHaveClass("max-md:hidden")
  })
})

describe("TablePager without a total", () => {
  it("shows the range alone with First, Previous and Next, and Next only while more follows", async () => {
    const user = userEvent.setup()
    const props = pager({ total: undefined, page: 2, hasNext: true })
    expect(screen.getByRole("status")).toHaveTextContent(/^26–50$/)
    expect(screen.queryByRole("button", { name: "Last page" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Page 3" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(props.onPageChange).toHaveBeenCalledWith(3)
    cleanup()
    pager({ total: undefined, page: 2, hasNext: false })
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })
})

describe("TablePager on a cursor route", () => {
  it("shows Previous, Next and the size only: no First, Last or page numbers", async () => {
    const user = userEvent.setup()
    const props = pager({
      cursorOnly: true,
      total: undefined,
      page: 3,
      hasNext: true,
    })
    const nav = screen.getByRole("navigation", { name: "Pages" })
    expect(
      within(nav)
        .getAllByRole("button")
        .map((b) => b.ariaLabel ?? b.getAttribute("aria-label"))
    ).toEqual(["Previous page", "Next page"])
    expect(screen.getByRole("status")).toHaveTextContent("51–75")
    await user.click(screen.getByRole("button", { name: "Previous page" }))
    expect(props.onPageChange).toHaveBeenCalledWith(2)
    expect(
      screen.getByRole("combobox", { name: "Rows per page" })
    ).toBeVisible()
  })

  it("says there are no rows on an empty page", () => {
    pager({ rowCount: 0, total: 0, page: 1 })
    expect(screen.getByRole("status")).toHaveTextContent("No rows")
  })
})
